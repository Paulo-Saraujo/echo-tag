// Linha de visão do fugitivo, por bloco. Só parede tapa a visão: vista de cima, os móveis não escondem ninguém.
// Usada pelo dono da sala (quem cada fugitivo recebe) e pelo cliente (névoa), então os dois concordam.
import { CONFIG } from '../config.ts';
import type { Mapa } from './mapa.ts';

// O segmento passa só por blocos sem parede até chegar ao bloco final (que pode ser parede: aí se vê a face dela).
function livre(mapa: Mapa, x1: number, y1: number, x2: number, y2: number): boolean {
  let cx = Math.floor(x1);
  let cy = Math.floor(y1);
  const fx = Math.floor(x2);
  const fy = Math.floor(y2);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const passoX = dx > 0 ? 1 : -1;
  const passoY = dy > 0 ? 1 : -1;
  const deltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity; // em fração do segmento
  const deltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let maxX = dx > 0 ? (cx + 1 - x1) * deltaX : dx < 0 ? (x1 - cx) * deltaX : Infinity;
  let maxY = dy > 0 ? (cy + 1 - y1) * deltaY : dy < 0 ? (y1 - cy) * deltaY : Infinity;
  for (;;) {
    if (cx === fx && cy === fy) return true;
    if (Math.min(maxX, maxY) > 1) return true; // chegou ao fim (erro de arredondamento na borda do bloco)
    if (maxX < maxY) {
      cx += passoX;
      maxX += deltaX;
    } else {
      cy += passoY;
      maxY += deltaY;
    }
    if ((cx !== fx || cy !== fy) && mapa.celula(cx, cy) === '#') return false;
  }
}

// Centro e quatro cantos (um pouco para dentro): basta enxergar um deles para o bloco aparecer.
const AMOSTRAS = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];

export function celulaVisivel(mapa: Mapa, ox: number, oy: number, tx: number, ty: number): boolean {
  if (Math.hypot(tx + 0.5 - ox, ty + 0.5 - oy) > CONFIG.alcanceVisao) return false;
  return AMOSTRAS.some(([ax, ay]) => livre(mapa, ox, oy, tx + ax, ty + ay));
}

// Um jogador aparece se o bloco onde ele está aparece.
export const jogadorVisivel = (mapa: Mapa, ox: number, oy: number, x: number, y: number) =>
  celulaVisivel(mapa, ox, oy, Math.floor(x), Math.floor(y));
