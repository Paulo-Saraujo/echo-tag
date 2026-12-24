// Rede P2P com PeerJS. Quem cria a sala roda a Partida e é o "servidor"; os outros só mandam posição e comandos.
// O jogo enxerga só a interface Conexao, então trocar o P2P por um servidor de verdade mexe só neste arquivo.
import { Peer, type DataConnection } from 'peerjs';
import { CONFIG } from '../config.ts';
import { Partida } from '../logica/partida.ts';
import { criarMapa } from '../logica/mapa.ts';
import { PLANTA } from '../logica/planta.ts';
import { validarMsgCliente, type MsgCliente, type MsgServidor, type InfoLobby } from './mensagens.ts';

export interface Conexao {
  enviar(msg: MsgCliente): void;
  aoReceber: (msg: MsgServidor) => void;
  aoCair: (motivo: string) => void;
  sair(): void;
}

const PREFIXO = 'echotag-';
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I, que se confundem
const DONO = 'dono';
const novoCodigo = () => Array.from({ length: 5 }, () => LETRAS[Math.floor(Math.random() * LETRAS.length)]).join('');

// Abas em segundo plano limitam setInterval a 1x por segundo; o relógio de um Worker não sofre isso.
function relogio(ms: number, fn: () => void) {
  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }));
  const w = new Worker(url);
  w.onmessage = fn;
  return () => {
    w.terminate();
    URL.revokeObjectURL(url);
  };
}

function abrirPeer(): Promise<{ peer: Peer; codigo: string }> {
  return new Promise((ok, falha) => {
    const tentar = (n: number) => {
      const codigo = novoCodigo();
      const peer = new Peer(PREFIXO + codigo);
      peer.once('open', () => ok({ peer, codigo }));
      peer.once('error', (e) => {
        peer.destroy();
        if (e.type === 'unavailable-id' && n < 3) tentar(n + 1);
        else falha(new Error(e.type));
      });
    };
    tentar(0);
  });
}

// Cria uma sala (ou um treino offline com bots) e devolve a conexão do próprio dono.
export async function criarSala(nome: string, treino: boolean): Promise<Conexao> {
  const partida = new Partida(criarMapa(PLANTA), treino);
  if (import.meta.env.DEV) Object.assign(window, { partida }); // para inspecionar e adiantar o tempo durante testes
  const remotos = new Map<string, DataConnection>(); // id do jogador -> conexão atual dele
  const chaves = new Map<string, string>(); // chave secreta de cada aba -> id do jogador (nunca é repassada)
  let peer: Peer | null = null;
  let codigo = '';
  if (!treino) ({ peer, codigo } = await abrirPeer());

  const local: Conexao = { enviar: () => {}, aoReceber: () => {}, aoCair: () => {}, sair: () => {} };
  const enviarPara = (id: string, msg: MsgServidor) => {
    if (id === DONO) local.aoReceber(msg);
    else remotos.get(id)?.send(msg);
  };
  const avisarLobby = () => {
    const jogadores = [...partida.jogadores.values()].map(({ id, nome, cor, bot, visual }) => ({ id, nome, cor, bot, visual }));
    for (const j of partida.jogadores.values()) {
      if (j.bot) continue;
      const info: InfoLobby = { t: 'lobby', codigo, dono: DONO, voce: j.id, fase: partida.fase, treino, rodadas: partida.totalRodadas, jogadores };
      enviarPara(j.id, info);
    }
  };
  let bots = 0;
  const adicionarBot = () => partida.entrar(`bot${++bots}`, `Bot ${bots}`, true);

  const tratar = (id: string, msg: MsgCliente) => {
    switch (msg.t) {
      case 'pos': partida.mover(id, msg.x, msg.y, msg.devagar, msg.tp); break;
      case 'palma': partida.palma(id); break;
      case 'trocarPapel': partida.trocarPapel(id); break;
      case 'iniciar': if (id === DONO && partida.iniciar()) avisarLobby(); break;
      case 'bot': if (id === DONO && partida.fase === 'lobby' && adicionarBot()) avisarLobby(); break;
      case 'rodadas': if (id === DONO) { partida.definirRodadas(msg.n); avisarLobby(); } break;
      case 'cor': if (partida.escolherCor(id, msg.cor)) avisarLobby(); break;
      case 'visual': if (partida.mudarVisual(id, msg.visual)) avisarLobby(); break;
      case 'chat': partida.falar(id, msg.texto); break;
      case 'sair': if (id !== DONO) { remotos.delete(id); partida.sair(id); avisarLobby(); } break;
    }
  };
  const recusar = (conn: DataConnection, motivo: string) => {
    conn.send({ t: 'recusado', motivo });
    setTimeout(() => conn.close(), 500); // dá tempo da mensagem chegar
  };

  partida.entrar(DONO, nome);
  if (treino) {
    for (let i = 0; i < 3; i++) adicionarBot();
    partida.iniciar();
  }

  peer?.on('connection', (conn) => {
    let id = ''; // jogador desta conexão, definido no 'entrar'
    conn.on('data', (d) => {
      const msg = validarMsgCliente(d);
      if (!msg) return;
      if (id) return void (remotos.get(id) === conn && tratar(id, msg)); // conexão substituída: ignora
      if (msg.t !== 'entrar') return;
      const antigo = chaves.get(msg.chave);
      if (antigo && partida.jogadores.has(antigo)) {
        // A mesma aba voltando: assume o jogador de antes, com papel e pontos.
        const velha = remotos.get(antigo);
        if (velha) recusar(velha, 'outraAba'); // a mesma chave aberta em duas abas fica só na mais nova
        id = antigo;
        partida.reconectar(id);
      } else if (partida.entrar(conn.peer, msg.nome || 'Jogador')) {
        id = conn.peer;
        chaves.set(msg.chave, id);
      } else {
        return recusar(conn, 'cheia');
      }
      remotos.set(id, conn);
      avisarLobby();
    });
    conn.on('close', () => {
      if (!id || remotos.get(id) !== conn) return;
      remotos.delete(id);
      partida.desconectar(id);
      avisarLobby();
    });
  });

  let fase = partida.fase;
  const parar = relogio(CONFIG.tickRede * 1000, () => {
    partida.atualizar(CONFIG.tickRede);
    if (partida.fase !== fase) {
      fase = partida.fase;
      if (fase === 'lobby') avisarLobby();
    }
    const eventos = partida.tirarEventos();
    for (const j of partida.jogadores.values()) {
      if (j.bot) continue;
      const visao = partida.visaoDe(j.id);
      if (visao) enviarPara(j.id, visao);
      for (const e of eventos) if (partida.recebe(j.id, e)) enviarPara(j.id, e);
    }
  });

  local.enviar = (msg) => tratar(DONO, msg);
  local.sair = () => {
    parar();
    peer?.destroy();
  };
  setTimeout(avisarLobby, 0); // depois de quem chamou ligar o aoReceber
  return local;
}

export function entrarSala(codigo: string, nome: string): Promise<Conexao> {
  // Segredo desta aba (sobrevive a recarregar a página): é por ele que o dono reconhece quem voltou.
  const chave = sessionStorage.getItem('chave') ?? crypto.randomUUID();
  sessionStorage.setItem('chave', chave);
  return new Promise((ok, falha) => {
    const peer = new Peer();
    let conn: DataConnection | null = null;
    let aberta = false;
    let saindo = false;
    let ultimaMsg = Date.now();
    let vigia = 0;
    const fechar = (espera = 0) => {
      saindo = true;
      clearInterval(vigia);
      setTimeout(() => peer.destroy(), espera);
    };
    const con: Conexao = {
      enviar: () => {},
      aoReceber: () => {},
      aoCair: () => {},
      sair: () => {
        if (saindo) return;
        if (conn?.open) conn.send({ t: 'sair' });
        fechar(300); // dá tempo do 'sair' chegar antes de fechar
      },
    };
    const cair = (motivo: string) => {
      if (saindo) return;
      fechar(); // sem mandar 'sair': o dono guarda o lugar para a reconexão
      con.aoCair(motivo);
    };
    const desistir = (motivo: string) => {
      if (aberta) return;
      saindo = true;
      peer.destroy();
      falha(new Error(motivo));
    };
    peer.on('error', (e) => (aberta ? cair(e.type) : desistir(e.type)));
    peer.on('open', () => {
      const c = peer.connect(PREFIXO + codigo.trim().toUpperCase(), { reliable: true, serialization: 'json' });
      conn = c;
      c.on('open', () => {
        aberta = true;
        con.enviar = (m) => c.send(m);
        c.send({ t: 'entrar', nome, chave });
        // Fechar a aba nem sempre avisa na hora; o dono manda estado 20x por segundo, então silêncio = caiu.
        vigia = window.setInterval(() => Date.now() - ultimaMsg > 5000 && cair('silencio'), 1000);
        ok(con);
      });
      c.on('data', (d) => {
        ultimaMsg = Date.now();
        if (!saindo) con.aoReceber(d as MsgServidor); // nada chega depois de cair ou sair
      });
      c.on('close', () => cair('fechou'));
    });
    setTimeout(() => desistir('timeout'), 15000);
  });
}
