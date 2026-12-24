// A partida, do jeito que o dono da sala a enxerga: estado completo, regras e anti-trapaça.
// Sem Phaser e sem rede. Quem chama entrega as mensagens dos jogadores e distribui visaoDe() e os eventos.
import { CONFIG } from '../config.ts';
import { direcao, moverComColisao, type Mapa } from './mapa.ts';
import { lancarEco, jogadoresTocados, type ToqueJogador } from './eco.ts';
import { jogadorVisivel } from './visao.ts';

export type Papel = 'fugitivo' | 'pegador' | 'espectador';
export type Fase = 'lobby' | 'jogando' | 'fim';
export type Visual = Record<keyof typeof CONFIG.visual, number>; // posição escolhida em cada lista de CONFIG.visual
export const PARTES_VISUAL = Object.keys(CONFIG.visual) as (keyof Visual)[];
export const criarVisual = (valor: (parte: keyof Visual) => number) => Object.fromEntries(PARTES_VISUAL.map((p) => [p, valor(p)])) as Visual;

export interface Jogador {
  id: string; nome: string; cor: number; bot: boolean;
  papel: Papel; x: number; y: number; pontos: number;
  congeladoAte: number; proximaPalma: number;
  andado: number; inicioPasso: number; credito: number; ultimoMov: number;
  teleporte: number; corrigir: boolean; // corrigir = o cliente precisa pular para a posição do dono da sala
  voltaAte: number; // caiu e tem até este instante para voltar; 0 = conectado
  botDir: { x: number; y: number; devagar: boolean; troca: number };
  dir: number; // para onde está virado (ver direcao): o contorno no eco do pegador sai virado certo
  visual: Visual;
  canto: { x: number; y: number; desde: number }; // lugar de onde não se afastou, para a palma obrigatória
}

export type Evento =
  | { t: 'eco'; origem: string; ox: number; oy: number; dir: number; cor: number; alcance: number; raios: number; palma: boolean; tocados: (ToqueJogador & { cor: number; dir: number })[] }
  | { t: 'pego'; id: string; por: string }
  | { t: 'fim'; vencedor: 'pegadores' | 'fugitivos'; rodada: number; total: number; final: boolean; placar: Placar }
  | { t: 'chat'; nome: string; cor: number; texto: string }
  // Barulho do pegador, para os fugitivos ouvirem. Com de: palma obrigatória, que só o próprio fugitivo recebe.
  | { t: 'som'; tipo: 'passo' | 'palma'; x: number; y: number; de?: string };

export type Placar = { id: string; nome: string; cor: number; pontos: number }[];

export interface Visao {
  t: 'estado';
  fase: Fase;
  rodada: number;
  total: number;
  restante: number | null; // segundos de rodada; null no treino
  fugitivos: number;
  eu: { papel: Papel; x: number; y: number; congelado: number; palma: number; parado: number; corrigir: boolean; teleporte: number }; // parado: segundos até a palma obrigatória; 0 = sem aviso
  outros: { id: string; nome: string; cor: number; papel: Papel; x: number; y: number }[];
}

export class Partida {
  fase: Fase = 'lobby';
  tempo = 0;
  fimRodada = 0;
  fimTela = 0;
  rodada = 0;
  totalRodadas = CONFIG.rodadasPadrao;
  jogadores = new Map<string, Jogador>();
  eventos: Evento[] = [];
  private jaComecouPegando = new Set<string>();
  private mapa: Mapa;
  treino: boolean;
  private aleatorio: () => number;

  constructor(mapa: Mapa, treino = false, aleatorio = Math.random) {
    this.mapa = mapa;
    this.treino = treino;
    this.aleatorio = aleatorio;
  }

  entrar(id: string, nome: string, bot = false): Jogador | null {
    if (this.jogadores.size >= CONFIG.maxJogadores) return null;
    const usadas = new Set([...this.jogadores.values()].map((j) => j.cor));
    const p = this.mapa.pontos('f')[this.jogadores.size % 10];
    const j: Jogador = {
      id, nome, bot, cor: CONFIG.cores.find((c) => !usadas.has(c))!,
      papel: this.fase === 'lobby' ? 'fugitivo' : 'espectador', x: p.x, y: p.y, pontos: 0,
      congeladoAte: 0, proximaPalma: 0, andado: 0, inicioPasso: this.tempo, credito: 0, ultimoMov: this.tempo,
      teleporte: 0, corrigir: true, voltaAte: 0, botDir: { x: 0, y: 0, devagar: false, troca: 0 }, dir: 0, visual: criarVisual(() => 0),
      canto: { x: p.x, y: p.y, desde: this.tempo },
    };
    this.jogadores.set(id, j);
    return j;
  }

  sair(id: string) {
    this.jogadores.delete(id);
    this.jaComecouPegando.delete(id);
    if (this.fase === 'jogando') this.garantirPegador();
  }

  // Quem cai no meio da partida fica parado no mapa, guardando papel e pontos, até voltar ou acabar o prazo.
  desconectar(id: string) {
    const j = this.jogadores.get(id);
    if (!j) return;
    if (this.fase === 'lobby') this.sair(id);
    else j.voltaAte = this.tempo + CONFIG.tempoReconexao;
  }

  reconectar(id: string) {
    const j = this.jogadores.get(id);
    if (!j) return;
    j.voltaAte = 0;
    j.corrigir = true; // o cliente novo começa sem saber onde está
  }

  // Cor escolhida no lobby: só da paleta e sem repetir.
  escolherCor(id: string, cor: number): boolean {
    const j = this.jogadores.get(id);
    if (!j || this.fase !== 'lobby' || !CONFIG.cores.includes(cor)) return false;
    for (const o of this.jogadores.values()) if (o !== j && o.cor === cor) return false;
    j.cor = cor;
    return true;
  }

  // Só aparência, então vale a qualquer hora: quem entra no meio da partida também chega com o visual dele.
  mudarVisual(id: string, visual: Visual): boolean {
    const j = this.jogadores.get(id);
    if (!j || !PARTES_VISUAL.every((p) => visual[p] in CONFIG.visual[p])) return false;
    j.visual = criarVisual((p) => visual[p]);
    return true;
  }

  // Chat só no lobby e no placar entre rodadas.
  falar(id: string, texto: string) {
    const j = this.jogadores.get(id);
    texto = texto.trim();
    if (j && texto && this.fase !== 'jogando') this.eventos.push({ t: 'chat', nome: j.nome, cor: j.cor, texto });
  }

  definirRodadas(n: number) {
    if (this.fase === 'lobby') this.totalRodadas = Math.max(1, Math.min(CONFIG.maxRodadas, Math.round(n)));
  }

  // Começa a partida (só do lobby): zera os pontos e abre a primeira rodada.
  iniciar(): boolean {
    if (this.fase !== 'lobby' || (!this.treino && this.jogadores.size < CONFIG.minJogadores)) return false;
    for (const j of this.jogadores.values()) j.pontos = 0;
    this.rodada = 0;
    this.iniciarRodada();
    return true;
  }

  private iniciarRodada() {
    this.rodada++;
    const todos = this.embaralhar([...this.jogadores.values()]);
    const nPegadores = this.treino ? 0 : todos.length >= CONFIG.segundoPegadorCom ? 2 : 1;
    // Pegador inicial sorteado sem repetir, até todo mundo ter começado pegando uma vez.
    // Bots e quem está desconectado não começam pegando.
    const podem = todos.filter((j) => !j.bot && !j.voltaAte);
    let candidatos = podem.filter((j) => !this.jaComecouPegando.has(j.id));
    if (candidatos.length < nPegadores) {
      this.jaComecouPegando.clear();
      candidatos = podem;
    }
    const pegadores = new Set(candidatos.slice(0, nPegadores).map((j) => j.id));
    const nascP = this.mapa.pontos('P');
    const nascF = this.embaralhar(this.mapa.pontos('f'));
    let iP = 0;
    let iF = 0;
    for (const j of todos) {
      const pegador = pegadores.has(j.id);
      if (pegador) this.jaComecouPegando.add(j.id);
      j.papel = pegador ? 'pegador' : 'fugitivo';
      j.congeladoAte = pegador ? this.tempo + CONFIG.congelamentoInicial : 0;
      j.proximaPalma = 0;
      this.teleportar(j, pegador ? nascP[iP++ % nascP.length] : nascF[iF++ % nascF.length]);
    }
    this.fase = 'jogando';
    this.fimRodada = this.treino ? Infinity : this.tempo + CONFIG.duracaoRodada;
  }

  // Posição informada pelo cliente. O dono da sala só aceita o que dá para andar no tempo que passou, sem atravessar paredes.
  mover(id: string, x: number, y: number, devagar: boolean, teleporte: number) {
    const j = this.jogadores.get(id);
    if (!j || j.bot || teleporte !== j.teleporte) return; // posição antiga, de antes de um teleporte
    if (this.fase !== 'jogando' || j.papel === 'espectador' || j.congeladoAte > this.tempo) {
      if (Math.hypot(x - j.x, y - j.y) > 0.05) j.corrigir = true;
      return;
    }
    const velMax = (j.papel === 'pegador' ? CONFIG.velPegador : CONFIG.velCorrida) * CONFIG.folgaVelocidade;
    j.credito = Math.min(velMax * 0.5, j.credito + (this.tempo - j.ultimoMov) * velMax);
    j.ultimoMov = this.tempo;
    let dx = x - j.x;
    let dy = y - j.y;
    const pedido = Math.hypot(dx, dy);
    if (pedido > j.credito) {
      dx *= j.credito / pedido;
      dy *= j.credito / pedido;
    }
    const antes = { x: j.x, y: j.y };
    this.andar(j, dx, dy);
    const andou = Math.hypot(j.x - antes.x, j.y - antes.y);
    j.credito -= andou;
    if (Math.hypot(x - j.x, y - j.y) > 0.05) j.corrigir = true;
    this.passo(j, andou, devagar);
  }

  palma(id: string) {
    const j = this.jogadores.get(id);
    if (!j || this.fase !== 'jogando' || j.papel !== 'pegador' || j.congeladoAte > this.tempo || j.proximaPalma > this.tempo) return;
    j.proximaPalma = this.tempo + CONFIG.palma.recarga;
    this.emitirEco(j, CONFIG.palma.alcance, CONFIG.palma.raios, true);
    this.eventos.push({ t: 'som', tipo: 'palma', x: j.x, y: j.y });
  }

  // Só no treino: troca o próprio papel para testar as duas visões.
  trocarPapel(id: string) {
    const j = this.jogadores.get(id);
    if (!this.treino || !j) return;
    j.papel = j.papel === 'pegador' ? 'fugitivo' : 'pegador';
  }

  atualizar(dt: number) {
    this.tempo += dt;
    for (const j of this.jogadores.values()) if (j.voltaAte && this.tempo >= j.voltaAte) this.sair(j.id);
    if (this.fase === 'fim' && this.tempo >= this.fimTela) {
      // Próxima rodada, a não ser que a partida tenha acabado ou tenha saído gente demais.
      if (this.rodada < this.totalRodadas && this.jogadores.size >= CONFIG.minJogadores) this.iniciarRodada();
      else this.voltarAoLobby();
    }
    if (this.fase !== 'jogando') return;
    for (const j of this.jogadores.values()) if (j.bot) this.moverBot(j, dt);
    this.checarCapturas();
    this.cobrarParados(dt);
    const fugitivos = this.contar('fugitivo');
    if (!this.treino && fugitivos === 0) this.terminar('pegadores');
    else if (this.tempo >= this.fimRodada) this.terminar('fugitivos');
  }

  visaoDe(id: string): Visao | null {
    const eu = this.jogadores.get(id);
    if (!eu) return null;
    // Anti-trapaça: o pegador recebe só os outros pegadores (fugitivos ele só "vê" pelos eventos de eco);
    // o fugitivo recebe só quem está na linha de visão; o espectador recebe todos.
    const ve = (o: Jogador) =>
      eu.papel === 'pegador' ? o.papel === 'pegador' : eu.papel === 'espectador' || jogadorVisivel(this.mapa, eu.x, eu.y, o.x, o.y);
    const outros = [...this.jogadores.values()]
      .filter((o) => o.id !== id && ve(o))
      .map(({ id, nome, cor, papel, x, y }) => ({ id, nome, cor, papel, x, y }));
    const visao: Visao = {
      t: 'estado',
      fase: this.fase,
      rodada: this.rodada,
      total: this.totalRodadas,
      restante: this.fimRodada === Infinity ? null : Math.max(0, this.fimRodada - this.tempo),
      fugitivos: this.contar('fugitivo'),
      eu: {
        papel: eu.papel, x: eu.x, y: eu.y,
        congelado: Math.max(0, eu.congeladoAte - this.tempo),
        palma: Math.max(0, eu.proximaPalma - this.tempo),
        parado: this.avisoParado(eu),
        corrigir: eu.corrigir, teleporte: eu.teleporte,
      },
      outros,
    };
    eu.corrigir = false;
    return visao;
  }

  // Anti-trapaça: o eco leva a posição de quem fez barulho; só o pegador, que "vê" pelo som, recebe.
  // O barulho do pegador vai só para os fugitivos perto o bastante para ouvir.
  recebe(id: string, e: Evento) {
    const j = this.jogadores.get(id);
    if (e.t === 'eco') return j?.papel === 'pegador';
    if (e.t === 'som' && e.de) return e.de === id;
    if (e.t === 'som') return j?.papel === 'fugitivo' && Math.hypot(e.x - j.x, e.y - j.y) <= CONFIG.alcanceAudicao;
    return true;
  }

  tirarEventos(): Evento[] {
    const e = this.eventos;
    this.eventos = [];
    return e;
  }

  private teleportar(j: Jogador, p: { x: number; y: number }) {
    j.x = p.x;
    j.y = p.y;
    j.andado = 0;
    j.inicioPasso = this.tempo;
    j.credito = 0;
    j.ultimoMov = this.tempo;
    j.canto = { x: p.x, y: p.y, desde: this.tempo };
    j.teleporte++;
    j.corrigir = true;
  }

  // moverComColisao exige passos menores que 1 bloco; divide pedidos maiores.
  private andar(j: Jogador, dx: number, dy: number) {
    if (dx || dy) j.dir = direcao(dx, dy);
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.4));
    for (let i = 0; i < n; i++) {
      const m = moverComColisao(this.mapa, j.x, j.y, dx / n, dy / n, CONFIG.raioJogador);
      j.x = m.x;
      j.y = m.y;
    }
  }

  private passo(j: Jogador, andou: number, devagarPedido: boolean) {
    j.andado += andou;
    // "Devagar" só vale se a velocidade média desde o último passo bater com isso (a média absorve o atraso da rede).
    const duracao = this.tempo - j.inicioPasso;
    const rapido = duracao > 0.3 && j.andado / duracao > CONFIG.velDevagar * CONFIG.folgaVelocidade;
    const p = devagarPedido && !rapido ? CONFIG.passoDevagar : CONFIG.passoCorrida;
    if (j.andado < p.distancia) return;
    j.andado = 0;
    j.inicioPasso = this.tempo;
    if (j.papel === 'fugitivo') this.emitirEco(j, p.alcance, p.raios, false);
    else if (j.papel === 'pegador') this.eventos.push({ t: 'som', tipo: 'passo', x: j.x, y: j.y }); // não acende nada, só se ouve
  }

  private emitirEco(origem: Jogador, alcance: number, raios: number, palma: boolean) {
    const eco = lancarEco(this.mapa, origem.x, origem.y, alcance, raios, CONFIG.ricochetes);
    const alvos = [...this.jogadores.values()].filter((j) => j !== origem && j.papel !== 'espectador');
    const tocados = jogadoresTocados(eco, alvos, CONFIG.raioJogador)
      .map((t) => ({ ...t, cor: this.jogadores.get(t.id)!.cor, dir: this.jogadores.get(t.id)!.dir }));
    this.eventos.push({ t: 'eco', origem: origem.id, ox: origem.x, oy: origem.y, dir: origem.dir, cor: origem.cor, alcance, raios, palma, tocados });
  }

  private moverBot(b: Jogador, dt: number) {
    if (b.congeladoAte > this.tempo) return;
    const d = b.botDir;
    d.troca -= dt;
    if (d.troca <= 0) {
      const parado = this.aleatorio() < 0.2;
      const a = this.aleatorio() * Math.PI * 2;
      d.x = parado ? 0 : Math.cos(a);
      d.y = parado ? 0 : Math.sin(a);
      d.devagar = this.aleatorio() < 0.3;
      d.troca = 1 + this.aleatorio() * 2;
    }
    if (d.x === 0 && d.y === 0) return;
    b.dir = direcao(d.x, d.y);
    const vel = b.papel === 'pegador' ? CONFIG.velPegador : d.devagar ? CONFIG.velDevagar : CONFIG.velCorrida;
    const m = moverComColisao(this.mapa, b.x, b.y, d.x * vel * dt, d.y * vel * dt, CONFIG.raioJogador);
    const andou = Math.hypot(m.x - b.x, m.y - b.y);
    b.x = m.x;
    b.y = m.y;
    if (m.bateuX || m.bateuY) d.troca = 0;
    this.passo(b, andou, d.devagar);
  }

  private checarCapturas() {
    const todos = [...this.jogadores.values()];
    for (const p of todos) {
      if (p.papel !== 'pegador' || p.congeladoAte > this.tempo) continue;
      for (const f of todos) {
        if (f.papel !== 'fugitivo' || Math.hypot(f.x - p.x, f.y - p.y) > CONFIG.raioJogador * 2) continue;
        this.eventos.push({ t: 'pego', id: f.id, por: p.id });
        if (this.treino) {
          this.teleportar(f, this.embaralhar(this.mapa.pontos('f'))[0]); // no treino, o pego só renasce
        } else {
          f.papel = 'pegador';
          f.congeladoAte = this.tempo + CONFIG.congelamentoInfectado;
          p.pontos += CONFIG.pontosCaptura;
        }
      }
    }
  }

  // Fugitivo que não sai do lugar bate palma sozinho no fim do prazo, e de novo a cada prazo enquanto ficar ali.
  // Conta a distância até o canto, e não se está andando: um passinho para o lado não zera o tempo.
  private cobrarParados(dt: number) {
    const { raio, limite, aviso, alcance, raios } = CONFIG.parado;
    for (const j of this.jogadores.values()) {
      if (j.papel !== 'fugitivo' || j.voltaAte || Math.hypot(j.x - j.canto.x, j.y - j.canto.y) > raio) {
        j.canto = { x: j.x, y: j.y, desde: this.tempo };
      } else if (this.pegadorPerto(j)) {
        // Parado no tempo. Quando o pegador se afastar, sobra pelo menos a contagem inteira do aviso para fugir dali.
        j.canto.desde = Math.max(j.canto.desde + dt, this.tempo - limite + aviso);
      } else if (this.tempo - j.canto.desde >= limite) {
        j.canto.desde = this.tempo;
        this.emitirEco(j, alcance, raios, true);
        this.eventos.push({ t: 'som', tipo: 'palma', x: j.x, y: j.y, de: j.id });
      }
    }
  }

  private avisoParado(j: Jogador) {
    const faltam = j.canto.desde + CONFIG.parado.limite - this.tempo;
    const contando = this.fase === 'jogando' && j.papel === 'fugitivo' && faltam <= CONFIG.parado.aviso && !this.pegadorPerto(j);
    return contando ? Math.max(0, faltam) : 0;
  }

  private pegadorPerto(j: Jogador) {
    return [...this.jogadores.values()].some((p) => p.papel === 'pegador' && Math.hypot(p.x - j.x, p.y - j.y) <= CONFIG.parado.pausa);
  }

  // Se todos os pegadores saírem no meio da rodada, sorteia um novo entre os fugitivos.
  private garantirPegador() {
    if (this.treino || this.contar('pegador') > 0) return;
    const fugitivos = [...this.jogadores.values()].filter((j) => j.papel === 'fugitivo');
    if (fugitivos.length === 0) return;
    const novo = fugitivos[Math.floor(this.aleatorio() * fugitivos.length)];
    novo.papel = 'pegador';
    novo.congeladoAte = this.tempo + CONFIG.congelamentoInfectado;
  }

  private terminar(vencedor: 'pegadores' | 'fugitivos') {
    for (const j of this.jogadores.values()) if (j.papel === 'fugitivo') j.pontos += CONFIG.pontosSobreviver;
    const final = this.rodada >= this.totalRodadas || this.jogadores.size < CONFIG.minJogadores;
    this.fase = 'fim';
    this.fimTela = this.tempo + (final ? CONFIG.telaFinal : CONFIG.telaFim);
    const placar = [...this.jogadores.values()]
      .map(({ id, nome, cor, pontos }) => ({ id, nome, cor, pontos }))
      .sort((a, b) => b.pontos - a.pontos);
    this.eventos.push({ t: 'fim', vencedor, rodada: this.rodada, total: this.totalRodadas, final, placar });
  }

  private voltarAoLobby() {
    this.fase = 'lobby';
    for (const j of this.jogadores.values()) {
      if (j.voltaAte) this.sair(j.id); // no lobby não há o que guardar
      j.papel = 'fugitivo';
      j.congeladoAte = 0;
    }
  }

  private contar(papel: Papel) {
    let n = 0;
    for (const j of this.jogadores.values()) if (j.papel === papel) n++;
    return n;
  }

  private embaralhar<T>(lista: T[]): T[] {
    const l = [...lista];
    for (let i = l.length - 1; i > 0; i--) {
      const k = Math.floor(this.aleatorio() * (i + 1));
      [l[i], l[k]] = [l[k], l[i]];
    }
    return l;
  }
}
