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
  const remotos = new Map<string, DataConnection>();
  let peer: Peer | null = null;
  let codigo = '';
  if (!treino) ({ peer, codigo } = await abrirPeer());

  const local: Conexao = { enviar: () => {}, aoReceber: () => {}, aoCair: () => {}, sair: () => {} };
  const enviarPara = (id: string, msg: MsgServidor) => {
    if (id === DONO) local.aoReceber(msg);
    else remotos.get(id)?.send(msg);
  };
  const avisarLobby = () => {
    const jogadores = [...partida.jogadores.values()].map(({ id, nome, cor, bot }) => ({ id, nome, cor, bot }));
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
    }
  };

  partida.entrar(DONO, nome);
  if (treino) {
    for (let i = 0; i < 3; i++) adicionarBot();
    partida.iniciar();
  }

  peer?.on('connection', (conn) => {
    conn.on('data', (d) => {
      const msg = validarMsgCliente(d);
      if (!msg) return;
      if (remotos.has(conn.peer)) return tratar(conn.peer, msg);
      if (msg.t !== 'entrar') return;
      if (!partida.entrar(conn.peer, msg.nome || 'Jogador')) {
        conn.send({ t: 'recusado', motivo: 'cheia' });
        setTimeout(() => conn.close(), 500);
        return;
      }
      remotos.set(conn.peer, conn);
      avisarLobby();
    });
    conn.on('close', () => {
      if (!remotos.delete(conn.peer)) return;
      partida.sair(conn.peer);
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
      for (const e of eventos) enviarPara(j.id, e);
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
  return new Promise((ok, falha) => {
    const peer = new Peer();
    let aberta = false;
    let saindo = false;
    let ultimaMsg = Date.now();
    let vigia = 0;
    const con: Conexao = {
      enviar: () => {},
      aoReceber: () => {},
      aoCair: () => {},
      sair: () => {
        saindo = true;
        clearInterval(vigia);
        peer.destroy();
      },
    };
    const cair = (motivo: string) => {
      if (saindo) return;
      con.sair();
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
      const conn = peer.connect(PREFIXO + codigo.trim().toUpperCase(), { reliable: true, serialization: 'json' });
      conn.on('open', () => {
        aberta = true;
        con.enviar = (m) => conn.send(m);
        conn.send({ t: 'entrar', nome });
        // Fechar a aba nem sempre avisa na hora; o dono manda estado 20x por segundo, então silêncio = caiu.
        vigia = window.setInterval(() => Date.now() - ultimaMsg > 5000 && cair('silencio'), 1000);
        ok(con);
      });
      conn.on('data', (d) => {
        ultimaMsg = Date.now();
        con.aoReceber(d as MsgServidor);
      });
      conn.on('close', () => cair('fechou'));
    });
    setTimeout(() => desistir('timeout'), 15000);
  });
}
