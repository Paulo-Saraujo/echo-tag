import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Partida, type Evento } from './partida.ts';
import { criarMapa } from './mapa.ts';
import { PLANTA } from './planta.ts';
import { CONFIG } from '../config.ts';
import { validarMsgCliente } from '../rede/mensagens.ts';

const mapa = criarMapa(PLANTA);

function partidaCom3(rodadas = 1) {
  const p = new Partida(mapa, false, () => 0.5);
  p.entrar('a', 'Ana');
  p.entrar('b', 'Bia');
  p.entrar('c', 'Caio');
  p.definirRodadas(rodadas);
  assert.equal(p.iniciar(), true);
  const todos = [...p.jogadores.values()];
  return { p, peg: todos.find((j) => j.papel === 'pegador')!, fugs: todos.filter((j) => j.papel === 'fugitivo') };
}

// Simula o cliente mandando a posição a cada tick de rede.
function andar(p: Partida, id: string, dx: number, dy: number, vel: number, segundos: number, devagar = false) {
  const eventos: Evento[] = [];
  for (let t = 0; t < segundos; t += CONFIG.tickRede) {
    p.atualizar(CONFIG.tickRede);
    const j = p.jogadores.get(id)!;
    p.mover(id, j.x + dx * vel * CONFIG.tickRede, j.y + dy * vel * CONFIG.tickRede, devagar, j.teleporte);
    eventos.push(...p.tirarEventos());
  }
  return eventos;
}

test('precisa de 3 jogadores; começa com 1 pegador congelado no nascimento de pegador', () => {
  const p = new Partida(mapa);
  p.entrar('a', 'Ana');
  p.entrar('b', 'Bia');
  assert.equal(p.iniciar(), false);
  const { peg, fugs } = partidaCom3();
  assert.equal(fugs.length, 2);
  assert.ok(mapa.pontos('P').some((q) => q.x === peg.x && q.y === peg.y));
  assert.ok(peg.congeladoAte >= CONFIG.congelamentoInicial);
});

test('anti-trapaça: o pegador não recebe a posição dos fugitivos', () => {
  const { p, peg, fugs } = partidaCom3();
  assert.deepEqual(p.visaoDe(peg.id)!.outros, []);
  Object.assign(fugs[0], { x: peg.x + 2, y: peg.y }); // o fugitivo vê o pegador que está na mesma sala
  assert.deepEqual(p.visaoDe(fugs[0].id)!.outros.map((o) => o.id), [peg.id]);
});

test('velocidade é limitada e paredes não são atravessadas', () => {
  const { p, fugs } = partidaCom3();
  const f = fugs[0];
  f.x = 25.5; f.y = 34.5;
  p.atualizar(0.05);
  p.mover(f.id, f.x + 3, f.y, false, f.teleporte);
  assert.ok(f.x - 25.5 <= CONFIG.velCorrida * CONFIG.folgaVelocidade * 0.05 + 1e-9);
  assert.equal(p.visaoDe(f.id)!.eu.corrigir, true);

  f.x = 1.5; f.y = 15.5;
  p.atualizar(1);
  p.mover(f.id, -1, 15.5, false, f.teleporte);
  assert.ok(f.x >= 1 + CONFIG.raioJogador);
});

test('posição de antes de um teleporte é ignorada', () => {
  const { p, fugs } = partidaCom3();
  const f = fugs[0];
  const antes = { x: f.x, y: f.y };
  p.atualizar(0.5);
  p.mover(f.id, f.x + 0.5, f.y, false, f.teleporte - 1);
  assert.deepEqual({ x: f.x, y: f.y }, antes);
});

test('passos: correr faz onda grande, andar devagar faz pequena, fingir devagar não engana', () => {
  const { p, fugs } = partidaCom3();
  const f = fugs[0];
  const ecosDe = (ev: Evento[]) => ev.filter((e) => e.t === 'eco' && e.origem === f.id).map((e) => (e as { alcance: number }).alcance);

  f.x = 2.5; f.y = 15.5; // corredor comprido
  assert.ok(ecosDe(andar(p, f.id, 1, 0, CONFIG.velCorrida, 0.6)).includes(CONFIG.passoCorrida.alcance));
  assert.deepEqual([...new Set(ecosDe(andar(p, f.id, 1, 0, CONFIG.velDevagar, 1.6, true)))], [CONFIG.passoDevagar.alcance]);
  assert.ok(ecosDe(andar(p, f.id, 1, 0, CONFIG.velCorrida, 0.6, true)).includes(CONFIG.passoCorrida.alcance));
});

test('infecção: pego vira pegador; sem fugitivos os pegadores vencem e todos voltam ao lobby', () => {
  const { p, peg, fugs } = partidaCom3();
  p.atualizar(CONFIG.congelamentoInicial + 0.1);
  fugs[0].x = peg.x + 0.4; fugs[0].y = peg.y;
  p.atualizar(0.05);
  assert.equal(fugs[0].papel, 'pegador');
  assert.ok(p.tirarEventos().some((e) => e.t === 'pego' && e.id === fugs[0].id));
  fugs[1].x = peg.x - 0.4; fugs[1].y = peg.y;
  p.atualizar(0.05);
  assert.equal(p.fase, 'fim');
  assert.ok(p.tirarEventos().some((e) => e.t === 'fim' && e.vencedor === 'pegadores'));
  p.atualizar(CONFIG.telaFinal);
  assert.equal(p.fase, 'lobby');
});

test('tempo esgotado: fugitivos vencem', () => {
  const { p } = partidaCom3();
  p.atualizar(CONFIG.duracaoRodada + 1);
  assert.ok(p.tirarEventos().some((e) => e.t === 'fim' && e.vencedor === 'fugitivos'));
});

test('se o pegador sair, um fugitivo vira pegador', () => {
  const { p, peg } = partidaCom3();
  p.sair(peg.id);
  assert.equal([...p.jogadores.values()].filter((j) => j.papel === 'pegador').length, 1);
});

test('pontos: captura vale para quem pegou; sobreviver vale para os fugitivos vivos', () => {
  const { p, peg, fugs } = partidaCom3();
  p.atualizar(CONFIG.congelamentoInicial + 0.1);
  fugs[0].x = peg.x + 0.4; fugs[0].y = peg.y;
  p.atualizar(0.05);
  p.atualizar(CONFIG.duracaoRodada);
  const fim = p.tirarEventos().find((e) => e.t === 'fim');
  assert.ok(fim && fim.t === 'fim' && fim.final);
  assert.equal(peg.pontos, CONFIG.pontosCaptura);
  assert.equal(fugs[0].pontos, 0);
  assert.equal(fugs[1].pontos, CONFIG.pontosSobreviver);
  assert.deepEqual(fim.placar.map((l) => l.id), [fugs[1].id, peg.id, fugs[0].id]);
});

test('partida de 3 rodadas: placar entre rodadas, papéis sorteados de novo e lobby no fim', () => {
  const { p } = partidaCom3(3);
  const pegadoresIniciais: string[] = [];
  for (let r = 1; r <= 3; r++) {
    assert.equal(p.fase, 'jogando');
    assert.equal(p.rodada, r);
    pegadoresIniciais.push([...p.jogadores.values()].find((j) => j.papel === 'pegador')!.id);
    p.atualizar(CONFIG.duracaoRodada + 0.1);
    const fim = p.tirarEventos().find((e) => e.t === 'fim');
    assert.ok(fim && fim.t === 'fim');
    assert.equal(fim.final, r === 3);
    p.atualizar(r === 3 ? CONFIG.telaFinal : CONFIG.telaFim);
  }
  assert.equal(p.fase, 'lobby');
  assert.equal(new Set(pegadoresIniciais).size, 3); // cada um começou pegando uma vez
  // Nova partida zera os pontos.
  p.iniciar();
  assert.ok([...p.jogadores.values()].every((j) => j.pontos === 0));
});

test('número de rodadas: limitado e só muda no lobby; sem gente suficiente volta ao lobby', () => {
  const { p } = partidaCom3(99);
  assert.equal(p.totalRodadas, CONFIG.maxRodadas);
  p.definirRodadas(2);
  assert.equal(p.totalRodadas, CONFIG.maxRodadas);
  p.sair('c');
  p.atualizar(CONFIG.duracaoRodada + 0.1);
  const fim = p.tirarEventos().find((e) => e.t === 'fim');
  assert.ok(fim && fim.t === 'fim' && fim.final);
  p.atualizar(CONFIG.telaFinal);
  assert.equal(p.fase, 'lobby');
});

test('reconexão: quem cai no meio da partida guarda papel e pontos até o prazo acabar', () => {
  const { p, fugs } = partidaCom3(2);
  const f = fugs[0];
  f.pontos = 99;
  p.desconectar(f.id);
  p.atualizar(CONFIG.tempoReconexao - 1);
  p.reconectar(f.id);
  p.atualizar(5);
  assert.equal(p.jogadores.get(f.id)?.papel, 'fugitivo');
  assert.equal(f.pontos, 99);
  assert.equal(p.visaoDe(f.id)?.eu.corrigir, true); // o cliente novo pula para a posição certa
  p.desconectar(f.id);
  p.atualizar(CONFIG.tempoReconexao + 0.1);
  assert.equal(p.jogadores.has(f.id), false);
});

test('reconexão: no lobby sai na hora; desconectado não começa pegando e não volta ao lobby', () => {
  const p = new Partida(mapa, false, () => 0.5);
  p.entrar('d', 'Davi');
  p.desconectar('d');
  assert.equal(p.jogadores.has('d'), false);
  const { p: q, peg, fugs } = partidaCom3(2);
  for (const f of fugs) q.desconectar(f.id);
  q.fimRodada = q.tempo + 1;
  q.atualizar(1.1);
  q.atualizar(CONFIG.telaFim);
  assert.equal(q.rodada, 2);
  assert.equal(peg.papel, 'pegador'); // único conectado, mesmo já tendo começado pegando
  assert.ok(fugs.every((f) => f.papel === 'fugitivo'));
  q.fimRodada = q.tempo + 0.1;
  q.atualizar(0.2);
  q.atualizar(CONFIG.telaFinal);
  assert.equal(q.fase, 'lobby');
  assert.deepEqual([...q.jogadores.keys()], [peg.id]);
});

test('anti-trapaça do fugitivo: recebe só quem está na linha de visão, e nenhum eco', () => {
  const { p, peg, fugs } = partidaCom3();
  Object.assign(fugs[0], { x: 7.5, y: 7.5 });
  Object.assign(fugs[1], { x: 3.5, y: 7.5 }); // mesmo quarto
  Object.assign(peg, { x: 20.5, y: 7.5 }); // atrás da parede
  assert.deepEqual(p.visaoDe(fugs[0].id)?.outros.map((o) => o.id), [fugs[1].id]);
  const eco: Evento = { t: 'eco', origem: fugs[1].id, ox: 3.5, oy: 7.5, dir: 0, cor: 0, alcance: 7, raios: 48, palma: false, tocados: [] };
  assert.equal(p.recebe(fugs[0].id, eco), false);
  assert.equal(p.recebe(peg.id, eco), true);
  assert.equal(p.recebe(fugs[0].id, { t: 'pego', id: fugs[1].id, por: peg.id }), true);
});

test('cor no lobby: só da paleta e sem repetir; chat só fora da rodada', () => {
  const p = new Partida(mapa, false, () => 0.5);
  const a = p.entrar('a', 'Ana')!;
  const b = p.entrar('b', 'Bia')!;
  p.entrar('c', 'Caio');
  assert.equal(p.escolherCor('a', b.cor), false); // já é da Bia
  assert.equal(p.escolherCor('a', 0x123456), false); // fora da paleta
  const livre = CONFIG.cores.find((c) => ![...p.jogadores.values()].some((j) => j.cor === c))!;
  assert.equal(p.escolherCor('a', livre), true);
  assert.equal(a.cor, livre);
  p.falar('a', '  oi  ');
  p.falar('b', '   ');
  assert.deepEqual(p.tirarEventos(), [{ t: 'chat', nome: 'Ana', cor: livre, texto: 'oi' }]);
  p.iniciar();
  assert.equal(p.escolherCor('a', a.cor === CONFIG.cores[9] ? CONFIG.cores[8] : CONFIG.cores[9]), false); // só no lobby
  p.falar('a', 'durante a rodada');
  assert.equal(p.tirarEventos().some((e) => e.t === 'chat'), false);
  p.fimRodada = p.tempo + 0.1;
  p.atualizar(0.2); // placar entre rodadas
  p.falar('b', 'gg');
  assert.ok(p.tirarEventos().some((e) => e.t === 'chat' && e.texto === 'gg'));
});

test('som: passo e palma do pegador chegam só aos fugitivos perto o bastante para ouvir', () => {
  const { p, peg, fugs } = partidaCom3();
  p.atualizar(CONFIG.congelamentoInicial + 0.1);
  p.tirarEventos();
  const eventos = andar(p, peg.id, 1, 0, CONFIG.velPegador, 1);
  assert.equal(eventos.some((e) => e.t === 'eco'), false); // o passo do pegador não acende nada
  const passos = eventos.filter((e) => e.t === 'som');
  assert.ok(passos.length >= 3 && passos.every((e) => e.t === 'som' && e.tipo === 'passo'));
  p.palma(peg.id);
  const palma = p.tirarEventos().find((e) => e.t === 'som');
  assert.ok(palma && palma.t === 'som' && palma.tipo === 'palma');
  Object.assign(fugs[0], { x: peg.x + 3, y: peg.y });
  Object.assign(fugs[1], { x: peg.x + CONFIG.alcanceAudicao + 1, y: peg.y });
  assert.equal(p.recebe(fugs[0].id, palma), true);
  assert.equal(p.recebe(fugs[1].id, palma), false); // longe demais
  assert.equal(p.recebe(peg.id, palma), false); // o pegador ouve pelo eco
});

test('eco leva para onde o fugitivo tocado está virado, para o contorno sair certo', () => {
  const { p, peg, fugs } = partidaCom3();
  p.atualizar(CONFIG.congelamentoInicial + 0.1);
  Object.assign(fugs[1], { x: peg.x, y: peg.y + 2 });
  andar(p, fugs[1].id, -1, 0, CONFIG.velDevagar, 0.2, true); // vira para a esquerda sem fazer barulho
  Object.assign(fugs[0], { x: peg.x + 2, y: peg.y });
  Object.assign(fugs[1], { x: peg.x - 2, y: peg.y });
  p.tirarEventos();
  p.palma(peg.id);
  const eco = p.tirarEventos().find((e) => e.t === 'eco');
  assert.ok(eco && eco.t === 'eco');
  const dirDe = (id: string) => eco.tocados.find((t) => t.id === id)?.dir;
  assert.equal(dirDe(fugs[1].id), 1); // esquerda
  assert.equal(dirDe(fugs[0].id), 0); // nunca andou: de frente
});

test('fugitivo parado: aviso com contagem, palma obrigatória no fim, e só se livra saindo do lugar', () => {
  const { limite, aviso, raio, alcance } = CONFIG.parado;
  const { p, peg, fugs } = partidaCom3();
  const [f, outro] = fugs;
  Object.assign(peg, { x: f.x > 30 ? 5.5 : 54.5, y: f.y }); // longe: perto, a contagem para
  const palmas = () => p.tirarEventos().filter((e) => e.t === 'eco' && e.palma).map((e) => (e as { origem: string }).origem);
  const passar = (s: number) => { Object.assign(outro.canto, { desde: p.tempo + s }); p.atualizar(s); }; // o outro não conta

  passar(limite - aviso - 0.5);
  assert.equal(p.visaoDe(f.id)!.eu.parado, 0); // ainda sem aviso
  f.x += 1; // passinho para o lado não zera o tempo
  passar(1.5);
  assert.ok(Math.abs(p.visaoDe(f.id)!.eu.parado - (aviso - 1)) < 1e-6);
  assert.equal(p.visaoDe(peg.id)!.eu.parado, 0); // pegador nunca é cobrado
  assert.deepEqual(palmas(), []);

  passar(aviso);
  const eventos = p.tirarEventos();
  const eco = eventos.find((e) => e.t === 'eco')!;
  assert.ok(eco.t === 'eco' && eco.palma && eco.origem === f.id && eco.alcance === alcance);
  assert.equal(p.recebe(peg.id, eco), true);
  // Quem bateu ouve a própria palma; o outro fugitivo não, para não achar que foi o pegador.
  const som = eventos.find((e) => e.t === 'som')!;
  Object.assign(outro, { x: f.x + 1, y: f.y });
  assert.deepEqual([f, outro, peg].map((j) => p.recebe(j.id, som)), [true, false, false]);

  passar(limite + 0.1);
  assert.deepEqual(palmas(), [f.id]); // continua ali: bate de novo
  passar(limite - 1);
  f.x = f.canto.x + (raio + 0.1) * (f.x > 30 ? -1 : 1); // saiu do lugar na contagem
  passar(1.5);
  assert.equal(p.visaoDe(f.id)!.eu.parado, 0);
  assert.deepEqual(palmas(), []);

  p.desconectar(f.id); // quem caiu não consegue se mexer: não é cobrado
  passar(limite + 0.1);
  assert.deepEqual(palmas(), []);
});

test('palma obrigatória: a contagem para com pegador perto e recomeça com o aviso inteiro quando ele se afasta', () => {
  const { limite, aviso, pausa } = CONFIG.parado;
  const { p, peg, fugs } = partidaCom3();
  const [f, outro] = fugs;
  p.sair(outro.id); // só um fugitivo em jogo
  const lado = f.x > 30 ? -1 : 1;
  const pegadorA = (d: number) => Object.assign(peg, { x: f.x + d * lado, y: f.y });
  const palmas = () => p.tirarEventos().filter((e) => e.t === 'eco' && e.palma).length;
  const passar = (s: number) => { for (let t = 0; t < s - 1e-9; t += 0.05) p.atualizar(0.05); };

  pegadorA(pausa + 10);
  passar(5);
  pegadorA(pausa - 1); // de tocaia perto dele
  passar(limite * 2);
  assert.equal(palmas(), 0);
  pegadorA(pausa + 10);
  passar(limite - 5 - 1); // os 5 s de antes continuam valendo
  assert.ok(Math.abs(p.visaoDe(f.id)!.eu.parado - 1) < 0.1);

  pegadorA(pausa - 1); // voltou quando faltava 1 s
  passar(3);
  assert.equal(p.visaoDe(f.id)!.eu.parado, 0); // o aviso some
  pegadorA(pausa + 1); // e se afasta só um pouco
  passar(1);
  assert.ok(Math.abs(p.visaoDe(f.id)!.eu.parado - (aviso - 1)) < 0.1); // contagem inteira de novo
  assert.equal(palmas(), 0);
  passar(aviso);
  assert.equal(palmas(), 1);
});

test('visual: aceita só opções que existem, a qualquer hora, e a rede recusa lixo', () => {
  const { p, fugs } = partidaCom3();
  const [f] = fugs;
  const padrao = { cabelo: 0, venda: 0, corte: 0, roupa: 0, acessorio: 0 };
  const novo = { cabelo: 2, venda: 1, corte: 3, roupa: 1, acessorio: 3 };
  assert.deepEqual(f.visual, padrao);
  assert.equal(p.mudarVisual(f.id, novo), true); // no meio da rodada
  for (const parte of Object.keys(padrao))
    for (const ruim of [-1, 1.5, 999]) assert.equal(p.mudarVisual(f.id, { ...padrao, [parte]: ruim }), false);
  assert.deepEqual(f.visual, novo);
  assert.equal(p.mudarVisual('ninguem', padrao), false);
  for (const visual of [undefined, null, 'x', { cabelo: 1, venda: 0 }, { ...padrao, roupa: '1' }]) assert.equal(validarMsgCliente({ t: 'visual', visual }), null);
  assert.deepEqual(validarMsgCliente({ t: 'visual', visual: { ...novo, extra: 3 } }), { t: 'visual', visual: novo });
});
