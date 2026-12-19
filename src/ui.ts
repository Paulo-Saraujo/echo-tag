// Telas de menu e lobby em HTML por cima do canvas. Durante a rodada ficam escondidas.
import { CONFIG } from './config.ts';
import { TEXTOS } from './textos.ts';
import { criarSala, entrarSala, type Conexao } from './rede/sala.ts';
import { TAMANHO_NOME, TAMANHO_CHAT, type InfoLobby, type MsgServidor } from './rede/mensagens.ts';
import type { CenaJogo } from './cenas/CenaJogo.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...filhos: (Node | string)[]) {
  const e: HTMLElementTagNameMap[K] = document.createElement(tag);
  Object.assign(e, props);
  e.append(...filhos);
  return e;
}

const mensagemErro = (motivo: string) => TEXTOS.erros[motivo] ?? TEXTOS.erroGenerico;

const corCss = (cor: number) => `#${cor.toString(16).padStart(6, '0')}`;

function bolinha(cor: number) {
  const b = el('span', { className: 'cor' });
  b.style.background = corCss(cor);
  return b;
}

export function iniciarUI(cena: CenaJogo) {
  const raiz = document.getElementById('ui')!;
  let con: Conexao | null = null;
  let lobby: InfoLobby | null = null;
  let tela: 'menu' | 'lobby' | 'placar' | 'reconectando' | null = null;

  const mostrar = (qual: typeof tela, ...filhos: (Node | string)[]) => {
    const foco = document.activeElement;
    tela = qual;
    const largo = qual === 'lobby' || qual === 'placar'; // com o chat ao lado
    raiz.replaceChildren(el('div', { className: largo ? 'painel largo' : 'painel' }, ...filhos));
    if (foco instanceof HTMLElement && raiz.contains(foco)) foco.focus(); // o campo do chat sobrevive à troca de tela
    raiz.hidden = false;
    cena.teclado(false);
  };

  // Chat do lobby e do placar: um elemento só, reaproveitado a cada tela, para não perder o que está sendo digitado.
  const mensagens = el('ul', { className: 'mensagens' });
  mensagens.setAttribute('aria-live', 'polite');
  const campoChat = el('input', { maxLength: TAMANHO_CHAT, placeholder: TEXTOS.chatDica });
  campoChat.setAttribute('aria-label', TEXTOS.chatDica);
  const enviarChat = () => {
    if (!campoChat.value.trim()) return;
    con?.enviar({ t: 'chat', texto: campoChat.value });
    campoChat.value = '';
  };
  campoChat.onkeydown = (e) => { if (e.key === 'Enter') enviarChat(); }; // com chaves: devolver false aqui cancelaria a tecla
  const chat = el('div', { className: 'chat' },
    el('h3', { textContent: TEXTOS.chat }),
    mensagens,
    el('div', { className: 'linha' }, campoChat, el('button', { textContent: TEXTOS.enviar, onclick: enviarChat })));
  const receberChat = (m: { nome: string; cor: number; texto: string }) => {
    mensagens.append(el('li', {}, bolinha(m.cor), el('strong', { textContent: m.nome }), el('span', { textContent: m.texto })));
    while (mensagens.children.length > 50) mensagens.firstElementChild!.remove();
    mensagens.scrollTop = mensagens.scrollHeight;
  };
  const esconder = () => {
    tela = null;
    raiz.hidden = true;
    cena.teclado(true);
  };

  function sair(erro = '') {
    con?.sair();
    con = null;
    mensagens.replaceChildren();
    cena.desconectar();
    telaMenu(erro);
  }

  function ligar(c: Conexao) {
    con = c;
    cena.conectar(c);
    c.aoReceber = (msg) => {
      if (msg.t === 'recusado') return sair(mensagemErro(msg.motivo));
      if (msg.t === 'lobby') {
        lobby = msg;
        if (msg.fase === 'lobby') telaLobby();
        else if (tela === 'menu' || tela === 'reconectando') esconder(); // partida em andamento: joga ou assiste
      } else if (msg.t === 'fim') {
        telaPlacar(msg);
      } else if (msg.t === 'chat') {
        receberChat(msg);
      } else if (msg.t === 'estado' && msg.fase === 'jogando' && tela) {
        esconder();
      }
      cena.receber(msg);
    };
    c.aoCair = (motivo) => (lobby ? reconectar(lobby.codigo) : sair(mensagemErro(motivo)));
  }

  // Caiu no meio da sala: tenta voltar sozinho enquanto o dono guarda o lugar.
  function reconectar(codigo: string) {
    con = null;
    cena.desconectar();
    mostrar(
      'reconectando',
      el('h2', { textContent: TEXTOS.conexaoPerdida }),
      el('p', { className: 'status', textContent: TEXTOS.reconectando }),
      el('button', { textContent: TEXTOS.sair, className: 'secundario', onclick: () => sair() }),
    );
    const limite = Date.now() + CONFIG.tempoReconexao * 1000;
    const tentar = async () => {
      try {
        const c = await entrarSala(codigo, localStorage.getItem('nome') ?? TEXTOS.nomePadrao);
        if (tela === 'reconectando') ligar(c);
        else c.sair(); // desistiu enquanto conectava
      } catch (e) {
        if (tela !== 'reconectando') return;
        const motivo = e instanceof Error ? e.message : '';
        if (motivo === 'peer-unavailable') sair(mensagemErro('fechou')); // a sala não existe mais
        else if (Date.now() < limite) setTimeout(tentar, 2000);
        else sair(mensagemErro(motivo));
      }
    };
    tentar();
  }

  function telaMenu(erro = '') {
    lobby = null;
    const nome = el('input', { maxLength: TAMANHO_NOME, placeholder: TEXTOS.seuNome, value: localStorage.getItem('nome') ?? '' });
    nome.setAttribute('aria-label', TEXTOS.seuNome);
    // Última sala desta aba já preenchida: quem recarregou a página no meio da partida volta com um clique.
    const codigo = el('input', { maxLength: 5, placeholder: TEXTOS.codigoSala, className: 'codigo', value: sessionStorage.getItem('sala') ?? '' });
    codigo.setAttribute('aria-label', TEXTOS.codigoSala);
    const status = el('p', { className: 'status erro', textContent: erro });
    const botoes: HTMLButtonElement[] = [];
    const lerNome = () => {
      const n = nome.value.trim() || TEXTOS.nomePadrao;
      localStorage.setItem('nome', n);
      return n;
    };
    const conectar = async (texto: string, abrir: () => Promise<Conexao>) => {
      status.textContent = texto;
      status.className = 'status';
      botoes.forEach((b) => (b.disabled = true));
      try {
        ligar(await abrir());
      } catch (e) {
        status.textContent = mensagemErro(e instanceof Error ? e.message : '');
        status.className = 'status erro';
        botoes.forEach((b) => (b.disabled = false));
      }
    };
    const botao = (textContent: string, onclick: () => void) => {
      const b = el('button', { textContent, onclick });
      botoes.push(b);
      return b;
    };
    const entrar = () => {
      if (codigo.value.trim().length !== 5) return;
      sessionStorage.setItem('sala', codigo.value.trim());
      conectar(TEXTOS.conectando, () => entrarSala(codigo.value, lerNome()));
    };
    codigo.onkeydown = (e) => { if (e.key === 'Enter') entrar(); };
    mostrar(
      'menu',
      el('h1', { textContent: TEXTOS.titulo }),
      el('p', { className: 'sub', textContent: TEXTOS.subtitulo }),
      nome,
      botao(TEXTOS.criarSala, () => conectar(TEXTOS.criando, () => criarSala(lerNome(), false))),
      botao(TEXTOS.treinar, () => conectar(TEXTOS.conectando, () => criarSala(lerNome(), true))),
      el('div', { className: 'linha' }, codigo, botao(TEXTOS.entrar, entrar)),
      status,
    );
  }

  function telaLobby() {
    const l = lobby!;
    const souDono = l.voce === l.dono;
    const lista = el('ul', {}, ...l.jogadores.map((j) => {
      const marcas = [j.id === l.dono && TEXTOS.dono, j.bot && TEXTOS.bot, j.id === l.voce && TEXTOS.voce].filter(Boolean).join(', ');
      return el('li', {}, bolinha(j.cor), j.nome, marcas ? el('small', { textContent: ` (${marcas})` }) : '');
    }));
    const botaoRodadas = (texto: string, rotulo: string, n: number) => {
      const b = el('button', { textContent: texto, className: 'secundario', onclick: () => con?.enviar({ t: 'rodadas', n }) });
      b.setAttribute('aria-label', rotulo);
      return b;
    };
    const rodadas = souDono
      ? el('div', { className: 'linha rodadas' },
          el('span', { textContent: TEXTOS.rodadas }),
          botaoRodadas('−', TEXTOS.menosRodadas, l.rodadas - 1),
          el('strong', { textContent: String(l.rodadas) }),
          botaoRodadas('+', TEXTOS.maisRodadas, l.rodadas + 1))
      : el('p', { className: 'rodadas', textContent: `${TEXTOS.rodadas}: ${l.rodadas}` });
    const minhaCor = l.jogadores.find((j) => j.id === l.voce)?.cor;
    const usadas = new Set(l.jogadores.filter((j) => j.id !== l.voce).map((j) => j.cor));
    const paleta = el('div', { className: 'paleta' }, ...CONFIG.cores.map((cor, i) => {
      const b = el('button', { className: 'amostra', title: TEXTOS.nomesCores[i], disabled: usadas.has(cor), onclick: () => con?.enviar({ t: 'cor', cor }) });
      b.style.background = corCss(cor);
      b.setAttribute('aria-label', TEXTOS.nomesCores[i]);
      b.setAttribute('aria-pressed', String(cor === minhaCor));
      return b;
    }));
    const copiar = el('button', { textContent: TEXTOS.copiar, className: 'secundario' });
    copiar.onclick = () => navigator.clipboard.writeText(l.codigo).then(() => (copiar.textContent = TEXTOS.copiado));
    const poucos = l.jogadores.length < CONFIG.minJogadores;
    const acoes = souDono
      ? [
          el('button', { textContent: TEXTOS.comecar, disabled: poucos, onclick: () => con?.enviar({ t: 'iniciar' }) }),
          el('button', {
            textContent: TEXTOS.adicionarBot, className: 'secundario',
            disabled: l.jogadores.length >= CONFIG.maxJogadores, onclick: () => con?.enviar({ t: 'bot' }),
          }),
          el('p', { className: 'status', textContent: poucos ? TEXTOS.minimo(CONFIG.minJogadores) : TEXTOS.avisoAba }),
        ]
      : [el('p', { className: 'status', textContent: TEXTOS.esperandoDono })];
    mostrar(
      'lobby',
      el('div', { className: 'coluna' },
        el('h2', { textContent: TEXTOS.sala }),
        el('p', { className: 'codigo-grande', textContent: l.codigo }),
        copiar,
        el('h3', { textContent: TEXTOS.jogadores(l.jogadores.length, CONFIG.maxJogadores) }),
        lista,
        el('h3', { textContent: TEXTOS.suaCor }),
        paleta,
        rodadas,
        ...acoes,
        el('button', { textContent: TEXTOS.sair, className: 'secundario', onclick: () => sair() })),
      chat,
    );
  }

  function telaPlacar(fim: Extract<MsgServidor, { t: 'fim' }>) {
    const melhores = fim.placar.filter((l) => l.pontos === fim.placar[0]?.pontos).map((l) => l.nome);
    const lista = el('ul', { className: 'placar' }, ...fim.placar.map((l, i) =>
      el('li', { className: l.id === lobby?.voce ? 'eu' : '' },
        bolinha(l.cor), `${i + 1}. ${l.nome}`, el('span', { className: 'pontos', textContent: TEXTOS.pontos(l.pontos) }))));
    mostrar(
      'placar',
      el('div', { className: 'coluna' },
        el('h2', { textContent: fim.final ? TEXTOS.fimPartida : TEXTOS.rodadaDe(fim.rodada, fim.total) }),
        el('p', { className: 'destaque', textContent: TEXTOS.venceram[fim.vencedor] }),
        fim.final && melhores.length ? el('p', { className: 'destaque', textContent: TEXTOS.vencedorPartida(melhores) }) : '',
        lista,
        el('p', { className: 'status', textContent: fim.final ? TEXTOS.voltandoLobby : TEXTOS.proximaRodada })),
      chat,
    );
  }

  cena.game.events.on('sair-sala', () => con && sair());
  telaMenu();
}
