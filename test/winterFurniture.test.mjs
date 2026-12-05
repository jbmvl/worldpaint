import test from 'node:test';
import assert from 'node:assert/strict';
import { snowmanAllowed, lampIsDecorated, christmasTreeSpot, decorateStreetLamp, decoratePlot, SNOWMAN_SNOW_MIN } from '../src/layers/furniture/winterFurniture.js';
import { snowOrigin } from '../src/terrain/snowCover.js';
import { POINT_ITEMS, FURNITURE_LIMITS } from '../src/layers/furniture/catalog.js';
import { FURNITURE_BUILDERS } from '../src/layers/furnitureKit.js';
import { defaultTheme, winterTheme, autumnTheme, resolveTheme } from '../src/index.js';

const frame = { zoom: 14, origin: { x: 8185, y: 5770 }, scale: 2445 };
const snow = winterTheme.terrain.snow;

test('pas de bonhomme de neige sans neige au sol', () => {
  const origin = snowOrigin(frame);
  assert.equal(snowmanAllowed(null, origin, 100, 2500, 100), false, 'thème sans neige');
  assert.equal(snowmanAllowed(snow, origin, 100, 200, 100), false, 'plaine');
  assert.equal(snowmanAllowed(snow, origin, 100, 2500, 100), true, 'haute montagne');
  assert.ok(SNOWMAN_SNOW_MIN > 0.5);
});

test('un sapin au plus par place : le centre, sinon le premier point libre du cercle', () => {
  const plot = { x: 10, z: 20, free: 14 };
  assert.deepEqual(christmasTreeSpot(plot, () => true), { x: 10, z: 20 });
  const spot = christmasTreeSpot(plot, (x, z) => Math.hypot(x - 10, z - 20) > 1);
  assert.ok(Math.hypot(spot.x - 10, spot.z - 20) > 1);
  assert.equal(christmasTreeSpot(plot, () => false), null);
});

test("l'étoile : un lampadaire sur N, déterministe par position", () => {
  let decorated = 0;
  const total = 3000;
  for (let i = 0; i < total; i++) {
    const a = lampIsDecorated(frame, i * 7.3, i * 3.1, 4);
    assert.equal(a, lampIsDecorated(frame, i * 7.3, i * 3.1, 4));
    if (a) decorated++;
  }
  assert.ok(Math.abs(decorated / total - 0.25) < 0.04, `part ${decorated / total}`);
  assert.equal(lampIsDecorated(frame, 1, 1, 0), false);
});

test("sans réglage de thème rien n'est posé, et le plafond d'étoiles est respecté", () => {
  const placements = new Map(POINT_ITEMS.map((item) => [item, []]));
  const lamp = { x: 3, y: 0, z: 4, yaw: 0, scale: 1 };
  const plain = { bubble: { frame }, theme: defaultTheme };
  assert.equal(decorateStreetLamp(plain, placements, lamp), false);
  assert.deepEqual(decoratePlot(plain, placements, { kind: 'piazza', x: 0, z: 0, free: 20 }, () => true), { trees: 0, snowmen: 0 });

  const theme = resolveTheme(winterTheme);
  const winter = { bubble: { frame }, theme: { ...theme, furniture: { ...theme.furniture, christmas: { lampEvery: 1, plotKinds: [] } } } };
  let n = 0;
  for (let i = 0; i < FURNITURE_LIMITS.lampOrnaments + 40; i++) if (decorateStreetLamp(winter, placements, { ...lamp, x: i })) n++;
  assert.equal(n, FURNITURE_LIMITS.lampOrnaments);
});

test('été et automne inchangés : les réglages de saison froide sont absents', () => {
  assert.equal(defaultTheme.furniture.snowmen, null);
  assert.equal(defaultTheme.furniture.christmas, null);
  assert.equal(autumnTheme.furniture.snowmen ?? null, null);
  assert.equal(autumnTheme.furniture.christmas ?? null, null);
  assert.ok(winterTheme.furniture.snowmen && winterTheme.furniture.christmas);
});

test('les formes de saison sont au catalogue et se bâtissent', () => {
  for (const name of ['snowman', 'christmasTree', 'lampOrnament']) {
    assert.ok(POINT_ITEMS.includes(name), `${name} instancié`);
    assert.ok(FURNITURE_BUILDERS[name]().vertexCount > 0, `${name} non vide`);
  }
});
