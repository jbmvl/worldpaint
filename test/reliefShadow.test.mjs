/* L'ombre du relief : la cote au-dessus de laquelle chaque sommet voit le soleil. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { reliefShadowHeights, RELIEF_UNSHADED } from '../src/terrain/reliefShadow.js';

const side = 21;
const step = 10;

/** Plaine à zéro, un mur de 100 m sur la colonne `wall` (axe x). */
function wallGrid(wall) {
  const heights = new Float32Array(side * side);
  for (let k = 0; k < side; k++) heights[k * side + wall] = 100;
  return { heights, side, step };
}

const at = (out, i, j) => out[j * side + i];
const sunAt = (degrees, x = 1, z = 0) => {
  const e = (degrees * Math.PI) / 180;
  const n = Math.hypot(x, z);
  return { x: (Math.cos(e) * x) / n, y: Math.sin(e), z: (Math.cos(e) * z) / n };
};

test('un mur projette son ombre du côté opposé au soleil, sur la longueur que la hauteur du soleil lui donne', () => {
  // Soleil à 45° vers +x : 100 m de mur, 100 m d'ombre, soit dix mailles.
  const out = reliefShadowHeights(wallGrid(15), sunAt(45));
  assert.ok(Math.abs(at(out, 14, 10) - 90) < 1e-3);
  assert.ok(Math.abs(at(out, 6, 10) - 10) < 1e-3);
  assert.ok(at(out, 5, 10) < 1e-6, 'au-delà de dix mailles, le sol voit le soleil');
  assert.ok(at(out, 18, 10) < 0, 'du côté du soleil, rien ne fait d’ombre');
  assert.equal(at(out, 20, 10), RELIEF_UNSHADED, 'la ligne du soleil n’a rien au-dessus d’elle');
});

test('la cote d’ombre suit le soleil dans les deux sens et sur l’autre axe', () => {
  const west = reliefShadowHeights(wallGrid(5), sunAt(45, -1, 0));
  assert.ok(Math.abs(at(west, 6, 10) - 90) < 1e-3);
  assert.ok(at(west, 4, 10) < 0);

  const heights = new Float32Array(side * side);
  for (let i = 0; i < side; i++) heights[15 * side + i] = 100;
  const south = reliefShadowHeights({ heights, side, step }, sunAt(45, 0, 1));
  assert.ok(Math.abs(at(south, 10, 14) - 90) < 1e-3);
  assert.ok(at(south, 10, 16) < 0);
});

test('un soleil oblique allonge le pas, et un soleil couché ne rend aucune ombre', () => {
  // Diagonale : un pas de ligne vaut 10·√2 m, la cote perd autant à 45°.
  const out = reliefShadowHeights(wallGrid(15), sunAt(45, 1, 1));
  assert.ok(Math.abs(at(out, 14, 10) - (100 - 10 * Math.SQRT2)) < 1e-3);

  const night = reliefShadowHeights(wallGrid(15), { x: 1, y: -0.1, z: 0 });
  assert.ok(night.every((h) => h === RELIEF_UNSHADED));
});

test('un trou du MNT ne fait pas d’ombre et ne coupe pas celle qui le traverse', () => {
  const grid = wallGrid(15);
  for (let k = 0; k < side; k++) grid.heights[k * side + 13] = NaN;
  const out = reliefShadowHeights(grid, sunAt(45));
  assert.ok(Math.abs(at(out, 12, 10) - 70) < 1e-3);
});
