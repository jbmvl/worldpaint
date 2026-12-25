import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PbfReader, PbfWriter } from 'pbf';
import * as reference from '@mapbox/vector-tile';
import { VectorTile } from '../src/core/vectorTile.js';

const zigzag = (v) => (v << 1) ^ (v >> 31);

/** Une couche `essai` d'entités `{ id, type, tags, geometry }`, la géométrie en commandes brutes. */
function tileOf(features, keys = [], values = []) {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, out) => {
    out.writeStringField(1, 'essai');
    for (const f of features) {
      out.writeMessage(2, (__, o) => {
        if (f.id !== undefined) o.writeVarintField(1, f.id);
        o.writePackedVarint(2, f.tags ?? []);
        o.writeVarintField(3, f.type);
        if (f.geometry) o.writePackedVarint(4, f.geometry);
      });
    }
    for (const key of keys) out.writeStringField(3, key);
    for (const [field, write, value] of values) out.writeMessage(4, (__, o) => o[write](field, value));
    out.writeVarintField(5, 4096);
  });
  return pbf.finish();
}

/** Commandes d'anneaux donnés en coordonnées absolues. */
function commands(parts, closed) {
  const out = [];
  let x = 0, y = 0;
  const go = ([px, py]) => { out.push(zigzag(px - x), zigzag(py - y)); x = px; y = py; };
  for (const [first, ...rest] of parts) {
    out.push(1 | (1 << 3)); go(first);
    if (rest.length) { out.push(2 | (rest.length << 3)); rest.forEach(go); }
    if (closed) out.push(7 | (1 << 3));
  }
  return out;
}

function assertSame(bytes, x, y, z) {
  const expected = new reference.VectorTile(new PbfReader(bytes)).layers;
  const actual = new VectorTile(bytes).layers;
  assert.deepEqual(Object.keys(actual), Object.keys(expected));
  let count = 0;
  for (const name in expected) {
    assert.equal(actual[name].length, expected[name].length);
    for (let i = 0; i < expected[name].length; i++, count++) {
      const theirs = expected[name].feature(i), ours = actual[name].feature(i);
      for (const key in theirs.properties) assert.equal(ours.properties[key], theirs.properties[key]);
      let wanted = null;
      try { wanted = theirs.toGeoJSON(x, y, z); } catch (e) { assert.throws(() => ours.toGeoJSON(x, y, z)); }
      if (wanted) assert.deepEqual(ours.toGeoJSON(x, y, z), wanted);
    }
  }
  return count;
}

test('chaque forme de géométrie se lit comme la bibliothèque de référence', () => {
  const square = (x, y, side, hole = false) => {
    const ring = [[x, y], [x + side, y], [x + side, y + side], [x, y + side]];
    return hole ? ring.reverse() : ring;
  };
  const flat = [[5, 5], [9, 5], [5, 5]];
  const features = [
    { type: 1, geometry: commands([[[10, 20]]]) },
    { type: 1, geometry: [1 | (2 << 3), zigzag(1), zigzag(2), zigzag(3), zigzag(-4)] },
    { type: 2, geometry: commands([[[0, 0], [300, -5000], [9000, 70000]]]) },
    { type: 2, geometry: commands([[[0, 0], [1, 1]], [[-300, 4500], [2, 2]]]) },
    { type: 3, geometry: commands([square(0, 0, 100)], true) },
    { type: 3, geometry: commands([square(0, 0, 100), square(10, 10, 20, true), square(200, 200, 50)], true) },
    { type: 3, geometry: commands([flat, square(0, 0, 100, true), square(10, 10, 20)], true) },
    { type: 3, geometry: commands([flat], true) },
    { type: 3, geometry: commands([flat, flat], true) },
    { type: 3, geometry: [] },
    { type: 2, geometry: [2 | (1 << 3), 4, 4, 1 | (1 << 3), 2, 2, 2 | (1 << 3), 6, 6] },
    { type: 2, geometry: [5 | (1 << 3)] },
    { type: 2 },
    { type: 0, geometry: commands([[[1, 1]]]) },
    { id: 7, type: 1, geometry: commands([[[3, 3]]]) },
    { id: 0, type: 1, geometry: commands([[[3, 3]]]) },
  ];
  assert.equal(assertSame(tileOf(features), 8411, 5844, 14), features.length);
});

test('les propriétés se lisent par leur nom, absentes ou non, de tout type', () => {
  const keys = ['class', 'constructor', 'height'];
  const values = [[1, 'writeStringField', 'bus'], [3, 'writeDoubleField', 2.5], [7, 'writeBooleanField', false], [6, 'writeSVarintField', -12]];
  const point = commands([[[1, 1]]]);
  const bytes = tileOf([
    { type: 1, tags: [0, 0, 1, 1, 2, 3], geometry: point },
    { type: 1, tags: [2, 2], geometry: point },
  ], keys, values);
  assertSame(bytes, 0, 0, 14);
  const [first, second] = [0, 1].map((i) => new VectorTile(bytes).layers.essai.feature(i).properties);
  assert.equal(first.class, 'bus');
  assert.equal(first.height, -12);
  assert.equal(second.class, undefined);
  assert.equal(second.height, false);
});

test('les tuiles relevées d’un village se lisent comme la bibliothèque de référence', () => {
  const folder = new URL('../demo/lab/places/station-montreuil-bellay/vector/14/', import.meta.url);
  let count = 0;
  for (const x of readdirSync(folder)) {
    for (const file of readdirSync(new URL(`${x}/`, folder))) {
      count += assertSame(readFileSync(new URL(`${x}/${file}`, folder)), Number(x), parseInt(file, 10), 14);
    }
  }
  assert.ok(count > 1000);
});
