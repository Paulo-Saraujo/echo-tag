// Telas de menu e lobby em HTML por cima do canvas. Durante a rodada ficam escondidas.
import { CONFIG } from './config.ts';
import { TEXTOS } from './textos.ts';
import { criarSala, entrarSala, type Conexao } from './rede/sala.ts';
import { TAMANHO_NOME, type InfoLobby } from './rede/mensagens.ts';
import type { CenaJogo } from './cenas/CenaJogo.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...filhos: (Node | string)[]) {
  const e: HTMLElementTagNameMap[K] = document.createElement(tag);
  Object.assign(e, props);
  e.append(...filhos);
  return e;
}

const corCss = (cor: number) => `#${cor.toString(16).padStart(6, '0')}`;
const mensagemErro = (motivo: string) => TEXTOS.erros[motivo] ?? TEXTOS.erroGenerico;

export function iniciarUI(cena: CenaJogo) {
  const raiz = document.getElementById('ui')!;
  let con: Conexao | null = null;
  let lobby: InfoLobby | null = null;

  const mostrar = (...filhos: Node[]) => {
    raiz.replaceChildren(el('div', { className: 'painel' }, ...filhos));
    raiz.hidden = false;
    cena.teclado(false);
  };
  const esconder = () => {
    raiz.hidden = true;
    cena.teclado(true);
  };

  function sair(erro = '') {
    con?.sair();
    con = null;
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
      } else if (msg.t === 'estado' && msg.fase !== 'lobby' && !raiz.hidden) {
        esconder();
      }
      cena.receber(msg);
    };
    c.aoCair = (motivo) => sair(mensagemErro(motivo));
  }

  function telaMenu(erro = '') {
    lobby = null;
    const nome = el('input', { maxLength: TAMANHO_NOME, placeholder: TEXTOS.seuNome, value: localStorage.getItem('nome') ?? '' });
    nome.setAttribute('aria-label', TEXTOS.seuNome);
    const codigo = el('input', { maxLength: 5, placeholder: TEXTOS.codigoSala, className: 'codigo' });
    codigo.setAttribute('aria-label', TEXTOS.codigoSala);
    const status = el('p', { className: 'status', textContent: erro });
    const botoes: HTMLButtonElement[] = [];
    const lerNome = () => {
      const n = nome.value.trim() || TEXTOS.nomePadrao;
      localStorage.setItem('nome', n);
      return n;
    };
    const conectar = async (texto: string, abrir: () => Promise<Conexao>) => {
      status.textContent = texto;
      botoes.forEach((b) => (b.disabled = true));
      try {
        ligar(await abrir());
      } catch (e) {
        status.textContent = mensagemErro(e instanceof Error ? e.message : '');
        botoes.forEach((b) => (b.disabled = false));
      }
    };
    const botao = (textContent: string, onclick: () => void) => {
      const b = el('button', { textContent, onclick });
      botoes.push(b);
      return b;
    };
    const entrar = () => codigo.value.trim().length === 5 && conectar(TEXTOS.conectando, () => entrarSala(codigo.value, lerNome()));
    codigo.onkeydown = (e) => e.key === 'Enter' && entrar();
    mostrar(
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
      const bolinha = el('span', { className: 'cor' });
      bolinha.style.background = corCss(j.cor);
      const marcas = [j.id === l.dono && TEXTOS.dono, j.bot && TEXTOS.bot, j.id === l.voce && TEXTOS.voce].filter(Boolean).join(', ');
      return el('li', {}, bolinha, j.nome, marcas ? el('small', { textContent: ` (${marcas})` }) : '');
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
      el('h2', { textContent: TEXTOS.sala }),
      el('p', { className: 'codigo-grande', textContent: l.codigo }),
      copiar,
      el('h3', { textContent: TEXTOS.jogadores(l.jogadores.length, CONFIG.maxJogadores) }),
      lista,
      ...acoes,
      el('button', { textContent: TEXTOS.sair, className: 'secundario', onclick: () => sair() }),
    );
  }

  cena.game.events.on('sair-sala', () => con && sair());
  telaMenu();
}
