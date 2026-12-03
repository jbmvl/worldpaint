/* Le barrage d'une retenue : sur indice d'ouvrage seulement. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { WaterRelief } from '../src/terrain/waterRelief.js';
import { findWaterLips } from '../src/terrain/waterLips.js';

const frame = { origin: { x: 0, y: 0 }, scale: 1, toLocal: (x, z) => ({ x, z }) };
const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
const water = (ring, id, kind = 'lake') => ({ layer: 'water', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { class: kind, id } });
const stream = line => ({ layer: 'waterway', geometry: { type: 'LineString', coordinates: line }, properties: { class: 'stream' } });
const source = features => ({ forEachFeature(layer, tiles, fn) { for (const f of features) if (f.layer === layer) fn(f.geometry, f.properties); } });
const relief = (features, elevationAt) => new WaterRelief({ source: source(features), tiles: [], frame, waterways: { stream: 3 }, elevationAt, benchM: 4 });

// Un replat à 100 m au nord (z < 0), une vallée à 70 m au sud, la marche en z = 0.
const terrace = (x, z) => (z < 0 ? 100 : 70);
const lake = water(rect(-60, -120, 60, 0), 1);

test("sans indice d'ouvrage, ni l'exutoire ni le bord sec ne portent de barrage", () => {
  assert.equal(findWaterLips(relief([lake, stream([[0, -10], [0, 200]])], terrace)).length, 0);
  assert.equal(findWaterLips(relief([lake], terrace)).length, 0);
});

test('une retenue marquée par un point `reservoir` porte un barrage sur toute la marche', () => {
  const lips = findWaterLips(relief([lake], terrace), { reservoirs: [{ x: 0, z: -60 }] });
  assert.equal(lips.length, 1);
  assert.equal(lips[0].top, 100);
  assert.ok(lips[0].points.filter(p => Math.abs(p.x) < 50).every(p => p.nz > 0.9), 'la normale sort du lac, vers l’aval');
  const xs = lips[0].points.map(p => p.x);
  assert.ok(Math.min(...xs) < -50 && Math.max(...xs) > 50, 'le barrage barre toute la largeur');
});

test('une emprise `landuse=dam` au bord du lac suffit à en faire une retenue', () => {
  const dams = [rect(-60, 0, 60, 8).map(([x, z]) => ({ x, z }))];
  assert.equal(findWaterLips(relief([lake], terrace), { dams }).length, 1);
});

test('les marches ne dépendent pas du sens du contour', () => {
  const reversed = water(rect(-60, -120, 60, 0).reverse(), 1);
  const hints = { reservoirs: [{ x: 0, z: -60 }] };
  const a = findWaterLips(relief([lake], terrace), hints);
  const b = findWaterLips(relief([reversed], terrace), hints);
  const span = lips => lips.flatMap(l => l.points.map(p => p.x)).sort((u, v) => u - v);
  assert.deepEqual(span(a).map(x => x.toFixed(6)), span(b).map(x => x.toFixed(6)));
});
