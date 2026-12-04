/* Comblement des facettes raides entre deux facettes de roche (`terrain/rockFill.js`). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { markRockFill, ROCK_FILL_FLAG } from '../src/terrain/rockFill.js';

const LOOK = { slopeStart: 0.22, slopeEnd: 0.62, rockFillStart: 0.29 };

/** Maille régulière de `n` cellules de `step` mètres, altitude `height(i, j)` et normales données par sommet. */
function grid(n, step, height, normalY) {
  const side = n + 1;
  const positions = new Float32Array(side * side * 3);
  const normals = new Float32Array(side * side * 3);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const v = j * side + i;
      positions.set([i * step, height(i, j), j * step], v * 3);
      const y = normalY(i, j);
      normals.set([Math.sqrt(1 - y * y), y, 0], v * 3);
    }
  }
  return { positions, normals, roadMask: new Float32Array(side * side) };
}

test('un versant doux ne porte aucune marque', () => {
  const { positions, normals, roadMask } = grid(6, 4, (i) => i * 1.5, () => 0.94);
  assert.equal(markRockFill(positions, 6, LOOK, roadMask), 0);
  assert.ok(roadMask.every((m) => m === 0));
});

test('une facette raide entre deux de roche est comblée, le masque reste lisible', () => {
  // Marche raide entre les colonnes 2 et 3 ; un sommet sur deux de la colonne
  // haute garde une normale molle, comme quand la maille enjambe la marche.
  const n = 6;
  const { positions, normals, roadMask } = grid(
    n,
    4,
    (i) => (i >= 3 ? 12 : 0),
    (i, j) => ((i === 2 || i === 3) && j % 2 === 0 ? 0.2 : 0.97)
  );
  roadMask[0] = 0.4;
  const filled = markRockFill(positions, n, LOOK, roadMask);
  assert.ok(filled > 0);
  for (let j = 0; j <= n; j++) {
    const v = j * (n + 1) + 2;
    assert.ok(roadMask[v] >= ROCK_FILL_FLAG, `sommet ${j} de la marche marqué`);
  }
  assert.equal(roadMask[0], Math.fround(0.4), 'un sommet loin de la marche garde son masque');
});

test("sur une paroi plus étroite qu'une maille, chaque triangle raide est de la roche entière", () => {
  // Marche de 12 m sur une maille de 4 m : les normales lissées des sommets
  // restent molles, la facette, elle, est raide.
  const n = 6;
  const { positions, roadMask } = grid(n, 4, (i) => (i >= 3 ? 12 : 0), () => 0.97);
  assert.equal(markRockFill(positions, n, LOOK, roadMask), 2 * n);
  for (let j = 0; j <= n; j++) {
    for (const i of [2, 3]) assert.ok(roadMask[j * (n + 1) + i] >= ROCK_FILL_FLAG, `sommet (${i}, ${j}) marqué`);
    for (const i of [0, 1, 4, 5, 6]) assert.ok(roadMask[j * (n + 1) + i] < ROCK_FILL_FLAG, `sommet (${i}, ${j}) laissé`);
  }
});
