import test from 'node:test';
import assert from 'node:assert/strict';
import { roofSnowColor } from '../src/layers/roofGeometry.js';
import { defaultTheme, winterTheme, resolveTheme } from '../src/index.js';

const snow = { albedo: [0.6, 0.6, 0.6], steep: [0.45, 0.7] };
const tuile = [0.3, 0.1, 0.05];

test('sans neige ou sans part, le toit garde sa couleur', () => {
  assert.deepEqual(roofSnowColor(tuile, 1, 1, null), tuile);
  assert.deepEqual(roofSnowColor(tuile, 0, 1, snow), tuile);
});

test('un pan doux ou plat sous pleine neige prend la couleur de la neige', () => {
  assert.deepEqual(roofSnowColor(tuile, 1, 0.85, snow), snow.albedo);
  assert.deepEqual(roofSnowColor(tuile, 1, 1, snow), snow.albedo);
});

test('un pan très raide garde sa couleur, un pan moyen un mélange', () => {
  assert.deepEqual(roofSnowColor(tuile, 1, 0.2, snow), tuile);
  const mid = roofSnowColor(tuile, 1, 0.45, snow);
  assert.ok(mid[0] > 0.3 && mid[0] < 0.6);
});

test("seul l'hiver enneige les toits", () => {
  assert.equal(defaultTheme.roofs.snow, null);
  assert.ok(resolveTheme(winterTheme).roofs.snow);
});
