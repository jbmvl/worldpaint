/*
 * Granges et raccards : le pays les déclare, l'emprise les reconnaît, le
 * thème les dessine.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { barnFor } from '../src/layers/buildingInterpretation.js';
import { stiltsKit } from '../src/layers/buildingCharacterGeometry.js';
import { BARN_KINDS } from '../src/core/regionInterpretation.js';
import { regionAt } from '../src/core/region.js';
import { defaultTheme } from '../src/themes/default.js';

const valais = { barns: 'raccard' };
const savoie = { barns: 'grange' };

test('sans mot de pays, aucun bâti ne devient une dépendance', () => {
  assert.equal(barnFor({ area: 30, fill: 1, builtUp: false }, null), null);
  assert.equal(barnFor({ area: 30, fill: 1, builtUp: false }, { building: 'timber_stone_slab' }), null);
});

test('une grange se tient hors du bourg, à la taille d’une grange', () => {
  assert.equal(barnFor({ area: 120, fill: 0.9, builtUp: false }, savoie), 'grange');
  assert.equal(barnFor({ area: 120, fill: 0.9, builtUp: true }, savoie), null);
  assert.equal(barnFor({ area: 10, fill: 0.9, builtUp: false }, savoie), null);
  assert.equal(barnFor({ area: 600, fill: 0.9, builtUp: false }, savoie), null);
});

test('le raccard est petit et compact, au village comme au pré', () => {
  assert.equal(barnFor({ area: 25, fill: 0.95, builtUp: true }, valais), 'raccard');
  assert.equal(barnFor({ area: 25, fill: 0.95, builtUp: false }, valais), 'raccard');
  assert.equal(barnFor({ area: 25, fill: 0.5, builtUp: false }, valais), 'grange');
  assert.equal(barnFor({ area: 90, fill: 0.95, builtUp: false }, valais), 'grange');
  assert.equal(barnFor({ area: 25, fill: 0.95, builtUp: true }, savoie), null);
});

test('au village, une petite emprise n’est un raccard que pour une part', () => {
  const petit = { area: 25, fill: 0.95, draw: 0.8 };
  assert.equal(barnFor({ ...petit, builtUp: true }, valais), null);
  assert.equal(barnFor({ ...petit, builtUp: false }, valais), 'raccard');
});

test('le thème dessine chaque mot de dépendance', () => {
  for (const word of Object.keys(BARN_KINDS)) assert.ok(defaultTheme.barns[word]?.wall, word);
});

test('le Valais pose des raccards, la Savoie des granges', () => {
  assert.equal(regionAt(7.36, 46.23).barns, 'raccard');
  assert.equal(regionAt(6.6, 45.9).barns, 'grange');
});

test('un pilotis par angle sous un petit raccard, six sous un long, le sol suivi', () => {
  const barn = { stilt: [0.5, 0.5, 0.5] };
  const count = (kit) => kit.positions.length;
  const short = stiltsKit({ cx: 0, cz: 0, angle: 0, long: 2.5, short: 2 }, 2, () => 0, barn);
  const long = stiltsKit({ cx: 0, cz: 0, angle: 0.4, long: 4, short: 2 }, 2, () => 0, barn);
  assert.equal(count(long) / count(short), 1.5);
  // Un pied dont le sol dépasse le plancher n'est pas posé.
  const buried = stiltsKit({ cx: 0, cz: 0, angle: 0, long: 2.5, short: 2 }, 2, (x) => (x > 0 ? 3 : 0), barn);
  assert.equal(count(buried) / count(short), 0.5);
});
