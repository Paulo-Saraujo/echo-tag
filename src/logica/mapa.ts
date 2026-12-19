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
