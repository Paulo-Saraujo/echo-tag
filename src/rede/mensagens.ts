// Mensagens trocadas entre os jogadores e o dono da sala.
import { PARTES_VISUAL, criarVisual, type Visao, type Evento, type Fase, type Visual } from '../logica/partida.ts';

export type MsgCliente =
  | { t: 'entrar'; nome: string; chave: string } // chave: segredo da aba, para reconectar no mesmo jogador
  | { t: 'sair' } // saiu de propósito: não espera o prazo de reconexão
  | { t: 'pos'; x: number; y: number; devagar: boolean; tp: number }
  | { t: 'palma' }
  | { t: 'trocarPapel' }
  | { t: 'iniciar' }
  | { t: 'bot' }
  | { t: 'rodadas'; n: number }
  | { t: 'cor'; cor: number }
  | { t: 'visual'; visual: Visual }
  | { t: 'chat'; texto: string };

export interface InfoLobby {
  t: 'lobby';
  codigo: string;
  dono: string;
  voce: string;
  fase: Fase;
  treino: boolean;
  rodadas: number;
  jogadores: { id: string; nome: string; cor: number; bot: boolean; visual: Visual }[];
}

export type MsgServidor = Visao | Evento | InfoLobby | { t: 'recusado'; motivo: string };

export const TAMANHO_NOME = 14;
export const TAMANHO_CHAT = 100;

// Fronteira de confiança: o que chega de outro navegador pode ser qualquer coisa.
export function validarMsgCliente(d: unknown): MsgCliente | null {
  if (typeof d !== 'object' || d === null) return null;
  const m = d as Record<string, unknown>;
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  switch (m.t) {
    case 'entrar':
      return typeof m.nome === 'string' && typeof m.chave === 'string' && m.chave.length >= 16 && m.chave.length <= 64
        ? { t: 'entrar', nome: m.nome.trim().slice(0, TAMANHO_NOME), chave: m.chave }
        : null;
    case 'pos':
      return num(m.x) && num(m.y) && num(m.tp) && typeof m.devagar === 'boolean'
        ? { t: 'pos', x: m.x as number, y: m.y as number, devagar: m.devagar, tp: m.tp as number }
        : null;
    case 'rodadas':
      return num(m.n) ? { t: 'rodadas', n: m.n as number } : null;
    case 'cor':
      return num(m.cor) ? { t: 'cor', cor: m.cor as number } : null;
    case 'visual': {
      const v = (m.visual ?? {}) as Record<string, unknown>;
      return PARTES_VISUAL.every((p) => num(v[p])) ? { t: 'visual', visual: criarVisual((p) => v[p] as number) } : null;
    }
    case 'chat':
      return typeof m.texto === 'string' ? { t: 'chat', texto: m.texto.trim().slice(0, TAMANHO_CHAT) } : null;
    case 'palma': case 'trocarPapel': case 'iniciar': case 'bot': case 'sair':
      return { t: m.t };
    default:
      return null;
  }
}
