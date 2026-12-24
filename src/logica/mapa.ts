// Grade de colisão. Coordenadas em blocos (1 bloco = 32px na tela).
export interface Mapa {
  largura: number;
  altura: number;
  celula(tx: number, ty: number): string;
  solido(tx: number, ty: number): boolean;
  pontos(tipo: string): { x: number; y: number }[];
}

export function criarMapa(linhas: string[]): Mapa {
  const altura = linhas.length;
  const largura = linhas[0].length;
  const celula = (tx: number, ty: number) => linhas[ty]?.[tx] ?? '#'; // fora do mapa conta como parede
  return {
    largura,
    altura,
    celula,
    solido: (tx, ty) => {
      const c = celula(tx, ty);
      return c === '#' || c === 'm';
    },
    pontos: (tipo) =>
      linhas.flatMap((linha, y) => [...linha].flatMap((c, x) => (c === tipo ? [{ x: x + 0.5, y: y + 0.5 }] : []))),
  };
}

// Move um círculo de raio r eixo por eixo, encostando na parede em vez de atravessar.
// Supõe passos menores que 1 bloco (o dt do jogo é limitado).
export function moverComColisao(mapa: Mapa, x: number, y: number, dx: number, dy: number, r: number) {
  const colide = (cx: number, cy: number) => {
    for (let ty = Math.floor(cy - r); ty <= Math.floor(cy + r); ty++)
      for (let tx = Math.floor(cx - r); tx <= Math.floor(cx + r); tx++) if (mapa.solido(tx, ty)) return true;
    return false;
  };
  const folga = 0.001;
  let bateuX = false;
  let bateuY = false;
  let nx = x + dx;
  if (dx !== 0 && colide(nx, y)) {
    nx = dx > 0 ? Math.floor(nx + r) - r - folga : Math.floor(nx - r) + 1 + r + folga;
    bateuX = true;
  }
  let ny = y + dy;
  if (dy !== 0 && colide(nx, ny)) {
    ny = dy > 0 ? Math.floor(ny + r) - r - folga : Math.floor(ny - r) + 1 + r + folga;
    bateuY = true;
  }
  return { x: nx, y: ny, bateuX, bateuY };
}

// Direção para onde se anda, na ordem das linhas da folha do personagem: 0 baixo, 1 esquerda, 2 direita, 3 cima.
export function direcao(dx: number, dy: number) {
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy > 0 ? 0 : 3;
}

// Agrupa blocos de móvel encostados (lado com lado) em peças: o eco acende a peça inteira. -1 = não é móvel.
export function pecasDeMovel(mapa: Mapa): { peca: (tx: number, ty: number) => number; total: number } {
  const ids = new Int32Array(mapa.largura * mapa.altura).fill(-1);
  let total = 0;
  for (let y = 0; y < mapa.altura; y++)
    for (let x = 0; x < mapa.largura; x++) {
      if (mapa.celula(x, y) !== 'm' || ids[y * mapa.largura + x] >= 0) continue;
      const pilha = [[x, y]];
      ids[y * mapa.largura + x] = total;
      while (pilha.length) {
        const [cx, cy] = pilha.pop()!;
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
          if (mapa.celula(nx, ny) !== 'm' || ids[ny * mapa.largura + nx] >= 0) continue;
          ids[ny * mapa.largura + nx] = total;
          pilha.push([nx, ny]);
        }
      }
      total++;
    }
  const peca = (tx: number, ty: number) =>
    tx < 0 || ty < 0 || tx >= mapa.largura || ty >= mapa.altura ? -1 : ids[ty * mapa.largura + tx];
  return { peca, total };
}
