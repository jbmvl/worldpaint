import test from 'node:test';
import assert from 'node:assert/strict';
import { mergePieces, splitEntityView } from '../src/layers/tileEntities.js';
import { principalAngle } from '../src/layers/furniture/parcels.js';

// Deux tuiles côte à côte, de 0,01° de large : la frontière est lng = 0,01.
const WEST = { west: 0, east: 0.01, north: 0.01, south: 0 };
const EAST = { west: 0.01, east: 0.02, north: 0.01, south: 0 };
const rect = (w, e, s, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const poly = (...rings) => ({ type: 'Polygon', coordinates: rings });

function areaDeg(geometry) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let total = 0;
  for (const rings of polys) {
    rings.forEach((ring, r) => {
      let a = 0;
      for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      total += (r === 0 ? 1 : -1) * Math.abs(a / 2);
    });
  }
  return total;
}

// Un rectangle 0,004→0,016 en x, 0,002→0,004 en y, coupé aux marges de chaque tuile.
const halves = () => [
  { geometry: poly(rect(0.004, 0.0105, 0.002, 0.004)), bounds: WEST },
  { geometry: poly(rect(0.0095, 0.016, 0.002, 0.004)), bounds: EAST },
];

test('deux moitiés d\'un rectangle donnent un polygone entier, sans sommet de couture', () => {
  const whole = mergePieces(halves());
  assert.equal(whole.geometry.type, 'Polygon');
  assert.ok(Math.abs(areaDeg(whole.geometry) - 0.012 * 0.002) < 1e-12);
  assert.equal(whole.geometry.coordinates[0].length, 5);
});

test('le long côté du rectangle recousu n\'est pas coupé', () => {
  const ring = mergePieces(halves()).geometry.coordinates[0].slice(0, -1).map(([x, y]) => ({ x: x * 1000, z: y * 1000 }));
  const angle = principalAngle(ring);
  assert.ok(Math.abs(Math.cos(angle)) > 0.999);
});

test('un trou à cheval sur la couture reste un seul trou', () => {
  const hole = (w, e) => rect(w, e, 0.0028, 0.0032);
  const whole = mergePieces([
    { geometry: poly(rect(0.004, 0.0105, 0.002, 0.004), hole(0.0098, 0.0105)), bounds: WEST },
    { geometry: poly(rect(0.0095, 0.016, 0.002, 0.004), hole(0.0095, 0.0102)), bounds: EAST },
  ]);
  assert.equal(whole.geometry.type, 'Polygon');
  assert.equal(whole.geometry.coordinates.length, 2);
});

test('permuter les morceaux donne le même résultat', () => {
  const [a, b] = halves();
  assert.deepEqual(mergePieces([a, b]), mergePieces([b, a]));
});

test('des morceaux disjoints restent des polygones séparés', () => {
  const whole = mergePieces([
    { geometry: poly(rect(0.002, 0.004, 0.002, 0.004)), bounds: WEST },
    { geometry: poly(rect(0.016, 0.018, 0.002, 0.004)), bounds: EAST },
  ]);
  assert.equal(whole.geometry.type, 'MultiPolygon');
  assert.equal(whole.geometry.coordinates.length, 2);
});

// Source factice : une entité par tuile, avec identifiant.
function fakeSource(features) {
  return {
    *forEachFeatureSteps(layer, tiles, callback) {
      for (const t of tiles) {
        for (const f of features.filter((q) => q.tile === t.name && q.layer === layer)) {
          yield;
          callback(f.geometry, f.properties, f.bounds, f.id);
        }
      }
    },
  };
}
const collect = (view, layer, tiles) => {
  const out = [];
  view.forEachFeature(layer, tiles, (geometry, properties, bounds, id) => out.push({ geometry, properties, bounds, id }));
  return out;
};
const entities = () => {
  const [a, b] = halves();
  const props = { class: 'farmland' };
  return [
    { tile: 'w', layer: 'landuse', id: 7, properties: props, ...a },
    { tile: 'e', layer: 'landuse', id: 7, properties: props, ...b },
    { tile: 'w', layer: 'landuse', id: 8, properties: props, geometry: poly(rect(0.001, 0.002, 0.001, 0.002)), bounds: WEST },
    { tile: 'w', layer: 'landuse', id: null, properties: props, geometry: poly(rect(0.003, 0.004, 0.005, 0.006)), bounds: WEST },
    { tile: 'w', layer: 'landuse', id: 9, properties: { class: 'meadow' }, ...a },
    { tile: 'e', layer: 'landuse', id: 9, properties: { class: 'farmland' }, ...b },
  ];
};
const tiles = [{ name: 'w' }, { name: 'e' }];

test('une entité coupée est rendue une fois, entière ; les autres passent telles quelles', () => {
  const view = splitEntityView(fakeSource(entities()), tiles, ['landuse']);
  const out = collect(view, 'landuse', tiles);
  assert.equal(out.filter((f) => f.id === 7).length, 1);
  assert.equal(out.filter((f) => f.id === 8).length, 1);
  assert.equal(out.filter((f) => f.id === null).length, 1);
  assert.equal(out.filter((f) => f.id === 9).length, 2, 'classes différentes : pas de fusion');
});

test('deux lecteurs reçoivent le même objet géométrie, et une sous-liste reçoit l\'entité entière', () => {
  const view = splitEntityView(fakeSource(entities()), tiles, ['landuse']);
  const first = collect(view, 'landuse', tiles).find((f) => f.id === 7);
  const second = collect(view, 'landuse', tiles).find((f) => f.id === 7);
  assert.equal(first.geometry, second.geometry);
  const near = collect(view, 'landuse', [tiles[1]]).find((f) => f.id === 7);
  assert.equal(near.geometry, first.geometry);
});

test('l\'ordre des tuiles ne change pas la géométrie', () => {
  const a = splitEntityView(fakeSource(entities()), tiles, ['landuse']);
  const b = splitEntityView(fakeSource(entities()), [...tiles].reverse(), ['landuse']);
  const ga = collect(a, 'landuse', tiles).find((f) => f.id === 7).geometry;
  const gb = collect(b, 'landuse', tiles).find((f) => f.id === 7).geometry;
  assert.deepEqual(ga, gb);
});

test('une couche non listée est lue telle quelle', () => {
  const features = entities().map((f) => ({ ...f, layer: 'park' }));
  const view = splitEntityView(fakeSource(features), tiles, ['landuse']);
  assert.equal(collect(view, 'park', tiles).filter((f) => f.id === 7).length, 2);
});
