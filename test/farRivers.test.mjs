/* Les rivières du relief lointain : un trait continu, coupé à la grille et posé sur la nappe. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readFarRiversSteps, farRiverRibbon, FAR_RIVER_LIFT_M } from '../src/terrain/farRivers.js';
import { finishGeneration } from '../src/core/generationSteps.js';
import { PbfReader, PbfWriter } from 'pbf';

function line(points, properties) {
  const out = new PbfWriter();
  let x = 0, y = 0;
  points.forEach(([px, py], k) => {
    if (k < 2) out.writeVarint(k === 0 ? (1 << 3) | 1 : ((points.length - 1) << 3) | 2);
    out.writeSVarint(px - x);
    out.writeSVarint(py - y);
    x = px;
    y = py;
  });
  const body = out.finish();
  const framed = new PbfWriter();
  framed.writeVarint(body.length);
  const head = framed.finish();
  const bytes = new Uint8Array(head.length + body.length);
  bytes.set(head);
  bytes.set(body, head.length);
  return { type: 2, properties, _pbf: new PbfReader(bytes), _geometry: 0 };
}

// Une tuile z10 sur 32 tuiles z15 à 2 mailles par tuile : 64 unités de tuile par maille.
const grid = { x0: 0, y0: 0, zoom: 15, cells: 2, side: 65 };

function read(features) {
  const tile = { x: 0, y: 0, z: 10, tile: { layers: { waterway: { extent: 4096, length: features.length, feature: (i) => features[i] } } } };
  const lines = [];
  finishGeneration(readFarRiversSteps(lines, [tile], grid));
  return lines;
}

/** Nappe en pente régulière vers l'est. */
function surface() {
  const n = 64, positions = new Float32Array(65 * 65 * 3);
  for (let v = 0; v < 65 * 65; v++) positions[v * 3 + 1] = v % 65;
  return { x: 0, z: 0, step: 200, n, cells: new Uint8Array(n * n).fill(1), positions };
}

test('seules les rivières à ciel ouvert sont tracées, dans l emprise de leur tuile', () => {
  const lines = read([
    line([[-256, 640], [4352, 640]], { class: 'river' }),
    line([[0, 1280], [4096, 1280]], { class: 'stream' }),
    line([[0, 1920], [4096, 1920]], { class: 'river', brunnel: 'tunnel' }),
  ]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0][0], 0);
  assert.equal(lines[0].at(-2), 64);
});

test('chaque tronçon tient dans un triangle de la grille', () => {
  const [points] = read([line([[100, 130], [900, 610]], { class: 'river' })]);
  for (let a = 0; a + 3 < points.length; a += 2) {
    for (const f of [(k) => points[k], (k) => points[k + 1], (k) => points[k] + points[k + 1]]) {
      const low = Math.min(f(a), f(a + 2)), high = Math.max(f(a), f(a + 2));
      assert.ok(Math.floor(low + 1e-4) + 1 >= high - 1e-4);
    }
  }
});

test('le ruban suit la nappe d un seul tenant et s interrompt sous la bulle', () => {
  const lines = read([line([[0, 640], [4096, 640]], { class: 'river' })]);
  const whole = farRiverRibbon(lines, surface(), () => false);
  const pieces = lines[0].length / 2 - 1;
  assert.equal(whole.index.length, pieces * 6);
  assert.equal(whole.positions.length / 3, (pieces + 1) * 2);
  for (let v = 0; v < whole.positions.length; v += 3) {
    assert.ok(Math.abs(whole.positions[v + 1] - whole.positions[v] / 200 - FAR_RIVER_LIFT_M) < 1e-3);
  }
  const holed = farRiverRibbon(lines, surface(), (i) => i >= 20 && i < 30);
  assert.ok(holed.index.length < whole.index.length);
  for (let v = 0; v < holed.positions.length; v += 3) assert.ok(holed.positions[v] <= 4000 || holed.positions[v] >= 6000);
});
