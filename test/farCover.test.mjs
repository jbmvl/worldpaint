/*
 * La matière du relief lointain : les polygones d'une tuile vectorielle lus
 * aux sommets de la grille, trous compris, puis le trou du pays.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { paintFarCover, fillFarGap, farGapRules } from '../src/terrain/farCover.js';
import { surfaceId } from '../src/terrain/groundClassMap.js';
import { createLocalFrame } from '../src/core/tileMath.js';
import { PbfReader, PbfWriter } from 'pbf';

/** Géométrie MVT d'anneaux (MoveTo, LineTo, ClosePath), relue comme le fait une tuile décodée. */
function encodedGeometry(rings) {
  const out = new PbfWriter();
  const commands = [];
  let x = 0, y = 0;
  for (const ring of rings) {
    const points = ring.slice(0, -1);
    points.forEach(([px, py], k) => {
      if (k === 0) commands.push((1 << 3) | 1);
      if (k === 1) commands.push(((points.length - 1) << 3) | 2);
      commands.push({ dx: px - x, dy: py - y });
      x = px;
      y = py;
    });
    commands.push((1 << 3) | 7);
  }
  for (const c of commands) {
    if (typeof c === 'number') out.writeVarint(c);
    else { out.writeSVarint(c.dx); out.writeSVarint(c.dy); }
  }
  const body = out.finish();
  const framed = new PbfWriter();
  framed.writeVarint(body.length);
  const head = framed.finish();
  const bytes = new Uint8Array(head.length + body.length);
  bytes.set(head);
  bytes.set(body, head.length);
  return { _pbf: new PbfReader(bytes), _geometry: 0 };
}

/** Une tuile d'une couche, d'entités polygonales en coordonnées de tuile. */
function fakeTile(z, x, y, layers) {
  const extent = 4096;
  const out = {};
  for (const [name, features] of Object.entries(layers)) {
    out[name] = {
      extent,
      length: features.length,
      feature: (i) => ({ type: 3, properties: features[i].properties, ...encodedGeometry(features[i].rings) }),
    };
  }
  return { tile: { layers: out }, x, y, z };
}

const square = (a, b) => [[a, a], [b, a], [b, b], [a, b], [a, a]];

test('paintFarCover : un bois troué d une clairière, sous un lac lu ensuite', () => {
  // Une tuile z10 posée sur 32×32 tuiles z15 à 2 mailles par tuile : 65 sommets de côté.
  const grid = { x0: 0, y0: 0, zoom: 15, cells: 2, side: 65 };
  const tile = fakeTile(10, 0, 0, {
    landcover: [{ properties: { class: 'wood' }, rings: [square(0, 4096), square(1024, 2048)] }],
    water: [{ properties: { class: 'lake' }, rings: [square(3072, 3584)] }],
  });
  const kinds = new Uint8Array(grid.side * grid.side);
  paintFarCover(kinds, [tile], grid);
  const at = (i, j) => kinds[j * grid.side + i];
  assert.equal(at(4, 4), surfaceId('wood'));
  assert.equal(at(24, 24), 0, 'la clairière reste au trou');
  assert.equal(at(52, 52), surfaceId('water'), 'l eau passe après le landcover');
});

test('paintFarCover : une rivière plus étroite qu une maille ne laisse pas de pointillé', () => {
  const grid = { x0: 0, y0: 0, zoom: 15, cells: 2, side: 65 };
  // Un ruban oblique de 40 unités de tuile, quand une maille en fait 64.
  const river = [[0, 1000], [4096, 1700], [4096, 1740], [0, 1040], [0, 1000]];
  const tile = fakeTile(10, 0, 0, {
    landcover: [{ properties: { class: 'wood' }, rings: [square(-64, 4160)] }],
    water: [{ properties: { class: 'river' }, rings: [river] }],
  });
  const kinds = new Uint8Array(grid.side * grid.side);
  paintFarCover(kinds, [tile], grid);
  assert.ok(kinds.every((k) => k === surfaceId('wood')), 'le sol sous la rivière reste');
});

test('paintFarCover : une rivière d une maille et un étang étroit restent peints', () => {
  const grid = { x0: 0, y0: 0, zoom: 15, cells: 2, side: 65 };
  const band = (y, h) => [[0, y], [4096, y], [4096, y + h], [0, y + h], [0, y]];
  const tile = fakeTile(10, 0, 0, {
    water: [{ properties: { class: 'river' }, rings: [band(630, 70)] }, { properties: { class: 'lake' }, rings: [band(1910, 40)] }],
  });
  const kinds = new Uint8Array(grid.side * grid.side);
  paintFarCover(kinds, [tile], grid);
  assert.equal(kinds[10 * grid.side + 5], surfaceId('water'), 'rivière large');
  assert.equal(kinds[30 * grid.side + 5], surfaceId('water'), 'étang étroit');
});

test('fillFarGap : un versant raide cède à la matière de pente de la matrice', () => {
  const side = 9;
  const step = 150;
  const heights = new Float32Array(side * side);
  // Moitié ouest plate, moitié est à 100 % de pente.
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) heights[j * side + i] = 500 + Math.max(0, i - 4) * step;
  const kinds = new Uint8Array(side * side);
  const rules = farGapRules('dry_cropland', { unclassified: 'grass', gapSteep: { grade: [0.27, 0.36] } });
  fillFarGap(kinds, heights, rules, { side, step, origin: { x: 0, z: 0 }, frame: createLocalFrame(14, 37.5, 15) });
  assert.equal(kinds[4 * side + 1], surfaceId('grass'));
  assert.equal(kinds[4 * side + 7], surfaceId('maquis'));
});
