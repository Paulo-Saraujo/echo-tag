// Todos os textos de interface, num lugar só, para facilitar tradução.
export const TEXTOS = {
  fugitivo: 'FUGITIVO',
  pegador: 'PEGADOR',
  ajudaFugitivo: 'WASD: correr | Shift: andar devagar | Tab: virar pegador',
  ajudaPegador: 'WASD: andar | Espaço: palma | Tab: virar fugitivo',
  palmaPronta: 'Palma pronta',
  palmaRecarga: (s: number) => `Palma em ${Math.ceil(s)}s`,
  pegos: (n: number) => `Pegos: ${n}`,
};
