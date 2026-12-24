import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarMapa, direcao, moverComColisao, pecasDeMovel } from './mapa.ts';
import { frenteDaOnda, lancarEco, jogadoresTocados } from './eco.ts';
import { PLANTA } from './planta.ts';
import { celulaVisivel, jogadorVisivel } from './visao.ts';

const sala = criarMapa(['#####', '#...#', '#...#', '#...#', '#####']); // piso de 1 a 4 nos dois eixos
const perto = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, `${a} != ${b}`);

test('raio bate na parede mais próxima nas 4 direções', () => {
  const { toques } = lancarEco(sala, 2.5, 2.5, 10, 4, 0);
  assert.equal(toques.length, 4);
  perto(toques[0].x, 4); perto(toques[0].dist, 1.5); assert.equal(toques[0].vertical, true);
  perto(toques[1].y, 4); assert.equal(toques[1].vertical, false);
  perto(toques[2].x, 1);
  perto(toques[3].y, 1);
});

test('raio ricocheteia e respeita o alcance', () => {
  const { toques, segmentos } = lancarEco(sala, 2.5, 2.5, 10, 1, 1);
  assert.equal(toques.length, 2);
  perto(toques[1].x, 1); perto(toques[1].dist, 4.5);
  const curto = lancarEco(sala, 2.5, 2.5, 1, 1, 2);
  assert.equal(curto.toques.length, 0);
  perto(curto.segmentos[0].x2, 3.5);
  assert.equal(segmentos.length, 2);
});

test('jogador no caminho do raio é tocado; atrás da parede, não', () => {
  const eco = lancarEco(sala, 1.5, 2.5, 10, 64, 0);
  const toques = jogadoresTocados(eco, [{ id: 'a', x: 3.5, y: 2.5 }, { id: 'b', x: 6, y: 2.5 }], 0.35);
  assert.deepEqual(toques.map((t) => t.id), ['a']);
  assert.ok(toques[0].dist < 2.1);
});

test('colisão encosta na parede sem atravessar', () => {
  const m = moverComColisao(sala, 3.5, 2.5, 0.5, 0, 0.35);
  assert.equal(m.bateuX, true);
  assert.ok(m.x < 4 - 0.35 && m.x > 3.6);
  const livre = moverComColisao(sala, 2.5, 2.5, 0.2, 0.2, 0.35);
  assert.equal(livre.bateuX || livre.bateuY, false);
});

test('planta: 60x40, fechada, com nascimentos e todos os cômodos alcançáveis', () => {
  const mapa = criarMapa(PLANTA);
  assert.ok(PLANTA.every((l) => l.length === 60));
  assert.equal(PLANTA.length, 40);
  for (let x = 0; x < 60; x++) assert.ok(mapa.solido(x, 0) && mapa.solido(x, 39));
  assert.equal(mapa.pontos('P').length, 2);
  assert.equal(mapa.pontos('f').length, 10);
  // Todo piso precisa ser alcançável a partir do nascimento do pegador.
  const inicio = mapa.pontos('P')[0];
  const visto = new Set<string>();
  const fila = [[Math.floor(inicio.x), Math.floor(inicio.y)]];
  while (fila.length) {
    const [x, y] = fila.pop()!;
    const k = `${x},${y}`;
    if (visto.has(k) || mapa.solido(x, y)) continue;
    visto.add(k);
    fila.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  const pisos = PLANTA.join('').replace(/[#m]/g, '').length;
  assert.equal(visto.size, pisos);
});

test('linha de visão: parede tapa, móvel não; a face da parede aparece', () => {
  const casa = criarMapa(PLANTA);
  // Quarto A (x 1..14) e quarto B (x 16..26) separados pela parede da coluna 15.
  assert.equal(jogadorVisivel(casa, 7.5, 7.5, 3.5, 7.5), true); // mesmo quarto
  assert.equal(jogadorVisivel(casa, 7.5, 7.5, 20.5, 7.5), false); // quarto vizinho, atrás da parede
  assert.equal(jogadorVisivel(casa, 7.5, 9.5, 14.5, 9.5), true); // por cima dos móveis em x 11..13
  assert.equal(celulaVisivel(casa, 7.5, 7.5, 15, 7), true); // a parede em si
  assert.equal(celulaVisivel(casa, 7.5, 7.5, 16, 7), false); // o piso logo depois dela
  // Pela porta (x 6..7 na linha 13) o quarto A enxerga o corredor; longe demais, não.
  assert.equal(jogadorVisivel(casa, 6.5, 10.5, 6.5, 15.5), true);
  assert.equal(jogadorVisivel(casa, 1.5, 15.5, 1.5 + 13, 15.5), false);
});

test('móveis: blocos encostados viram uma peça só, e o eco diz qual bloco atingiu', () => {
  const m = criarMapa(['#######', '#mm..m#', '#.m...#', '#....m#', '#######']);
  const { peca, total } = pecasDeMovel(m);
  assert.equal(total, 3); // (1,1)+(2,1)+(2,2) juntos; (5,1) e (5,3) separados (só na diagonal não vale)
  assert.equal(peca(1, 1), peca(2, 2));
  assert.notEqual(peca(5, 1), peca(5, 3));
  assert.equal(peca(3, 1), -1);
  assert.equal(peca(0, 0), -1);
  const { toques } = lancarEco(m, 4.5, 1.5, 10, 4, 0); // raio para a direita bate no móvel (5,1)
  assert.deepEqual([toques[0].cx, toques[0].cy], [5, 1]);
  assert.deepEqual([direcao(0, 1), direcao(-1, 0.2), direcao(1, 0), direcao(0.3, -1)], [0, 1, 2, 3]);
});

test('onda: círculo fechado no aberto, volta ao bater na parede e se parte na porta', () => {
  const aberto = criarMapa(['#########', ...Array(7).fill('#.......#'), '#########']); // piso de 1 a 8
  const eco = lancarEco(aberto, 4.5, 4.5, 6, 180, 2);
  const livre = frenteDaOnda(eco, 2);
  assert.equal(livre.length, 180); // fechado
  assert.ok(livre.every((l) => Math.abs(Math.hypot(l.x1 - 4.5, l.y1 - 4.5) - 2) < 1e-6));
  // Depois de 4,5 blocos ela bateu na parede (a 3,5) e está voltando: nada passa dela, e o raio reto está a 1 dela.
  const volta = frenteDaOnda(eco, 4.5);
  assert.ok(volta.every((l) => [l.x1, l.y1, l.x2, l.y2].every((v) => v > 1 - 1e-6 && v < 8 + 1e-6)));
  assert.ok(volta.some((l) => Math.hypot(l.x1 - 7, l.y1 - 4.5) < 1e-3));
  assert.equal(frenteDaOnda(eco, 6.1).length, 0); // passou do alcance

  const porta = criarMapa(['#######', '#..#..#', '#.....#', '#..#..#', '#######']); // vão em (3,2)
  const partida = frenteDaOnda(lancarEco(porta, 1.5, 2.5, 5, 180, 2), 3.5);
  assert.ok(partida.some((l) => l.x1 > 4)); // passou pela porta
  assert.ok(partida.length < 180); // e não ficou ligada com o pedaço que bateu na parede
  assert.ok(partida.every((l) => (l.x1 - 3.5) * (l.x2 - 3.5) > 0 || (l.y1 > 2 && l.y1 < 3))); // só cruza no vão
});
