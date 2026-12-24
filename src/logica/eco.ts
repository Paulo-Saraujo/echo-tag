// Ondas sonoras: raios que saem da origem, ricocheteiam nas paredes e marcam o que tocaram.
// Tudo em blocos. Sem Phaser e sem rede: o dono da sala calcula, os clientes só desenham.
import type { Mapa } from './mapa.ts';

export interface Segmento { raio: number; x1: number; y1: number; x2: number; y2: number; dist0: number }
export interface ToqueParede { x: number; y: number; vertical: boolean; dist: number; cx: number; cy: number } // vertical = face de parede em pé (normal no eixo x); cx, cy = bloco atingido
export interface Eco { segmentos: Segmento[]; toques: ToqueParede[] }
export interface Alvo { id: string; x: number; y: number }
export interface ToqueJogador { id: string; x: number; y: number; dist: number }

const EPS = 1e-6;

// Percorre a grade a partir de (x, y) na direção unitária (dx, dy) até achar um bloco sólido ou o limite.
function tracar(mapa: Mapa, x: number, y: number, dx: number, dy: number, max: number) {
  let cx = Math.floor(x);
  let cy = Math.floor(y);
  const passoX = dx > 0 ? 1 : -1;
  const passoY = dy > 0 ? 1 : -1;
  const deltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const deltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let maxX = dx > 0 ? (cx + 1 - x) * deltaX : dx < 0 ? (x - cx) * deltaX : Infinity;
  let maxY = dy > 0 ? (cy + 1 - y) * deltaY : dy < 0 ? (y - cy) * deltaY : Infinity;
  for (;;) {
    let t: number;
    let vertical: boolean;
    if (maxX < maxY) {
      t = maxX; cx += passoX; maxX += deltaX; vertical = true;
    } else {
      t = maxY; cy += passoY; maxY += deltaY; vertical = false;
    }
    if (t > max) return { x: x + dx * max, y: y + dy * max, t: max, bateu: false, vertical, cx, cy };
    if (mapa.solido(cx, cy)) return { x: x + dx * t, y: y + dy * t, t, bateu: true, vertical, cx, cy };
  }
}

export function lancarEco(mapa: Mapa, ox: number, oy: number, alcance: number, nRaios: number, ricochetes: number): Eco {
  const eco: Eco = { segmentos: [], toques: [] };
  for (let i = 0; i < nRaios; i++) {
    const ang = (i / nRaios) * Math.PI * 2;
    let dx = Math.cos(ang);
    let dy = Math.sin(ang);
    let x = ox;
    let y = oy;
    let percorrido = 0;
    for (let b = 0; b <= ricochetes && percorrido < alcance; b++) {
      const r = tracar(mapa, x, y, dx, dy, alcance - percorrido);
      eco.segmentos.push({ raio: i, x1: x, y1: y, x2: r.x, y2: r.y, dist0: percorrido });
      percorrido += r.t;
      if (!r.bateu) break;
      eco.toques.push({ x: r.x, y: r.y, vertical: r.vertical, dist: percorrido, cx: r.cx, cy: r.cy });
      if (r.vertical) dx = -dx; else dy = -dy;
      x = r.x + dx * EPS; // afasta da parede para o próximo trecho não bater no mesmo lugar
      y = r.y + dy * EPS;
    }
  }
  return eco;
}

// Desenho da onda depois de percorrer dist: a ponta de cada raio ligada à do vizinho. Raios vizinhos que fizeram o mesmo
// caminho ficam sempre a um passo de arco um do outro; mais longe que isso, uma quina ou porta os separou e a onda se parte.
export function frenteDaOnda(eco: Eco, dist: number) {
  const n = eco.segmentos[eco.segmentos.length - 1].raio + 1;
  const pontas: ({ x: number; y: number } | undefined)[] = new Array(n);
  for (const s of eco.segmentos) {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    const k = (dist - s.dist0) / len;
    if (k >= 0 && k <= 1) pontas[s.raio] = { x: s.x1 + (s.x2 - s.x1) * k, y: s.y1 + (s.y2 - s.y1) * k };
  }
  const maximo = 1.5 * dist * ((Math.PI * 2) / n);
  const linhas: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = pontas[i], b = pontas[(i + 1) % n];
    if (a && b && Math.hypot(b.x - a.x, b.y - a.y) <= maximo) linhas.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  return linhas;
}

// Primeiro ponto (menor distância percorrida) em que algum raio passa a menos de r de cada alvo.
export function jogadoresTocados(eco: Eco, alvos: Alvo[], r: number): ToqueJogador[] {
  const toques: ToqueJogador[] = [];
  for (const a of alvos) {
    let melhor = Infinity;
    for (const s of eco.segmentos) {
      const sx = s.x2 - s.x1;
      const sy = s.y2 - s.y1;
      const len = Math.hypot(sx, sy);
      if (len === 0) continue;
      const proj = Math.max(0, Math.min(len, ((a.x - s.x1) * sx + (a.y - s.y1) * sy) / len));
      const px = s.x1 + (sx / len) * proj;
      const py = s.y1 + (sy / len) * proj;
      if (Math.hypot(a.x - px, a.y - py) <= r) melhor = Math.min(melhor, s.dist0 + proj);
    }
    if (melhor < Infinity) toques.push({ id: a.id, x: a.x, y: a.y, dist: melhor });
  }
  return toques;
}
