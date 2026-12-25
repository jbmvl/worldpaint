import { test } from 'node:test';
import assert from 'node:assert/strict';

import { appendTimberFrame } from '../src/layers/buildingCharacterGeometry.js';
import { timberSpan, hasTimberFrame, WINDOW_LIFT_M } from '../src/layers/buildingLayer.js';
import { pushBand } from '../src/layers/panelGeometry.js';
import { buildingStyleAt } from '../src/layers/townStyle.js';
import { createLocalFrame } from '../src/core/tileMath.js';
import { defaultTheme } from '../src/themes/default.js';

const frame = createLocalFrame(7.7, 48.5, 14);
const style = (region) => buildingStyleAt(frame, 10, 20, { area: 90, height: 7 }, defaultTheme.towns, region);

test('le colombage vient du matériau des murs', () => {
  assert.equal(style({ building: 'half_timber_flat_tile' }).timber, true);
  assert.equal(style({ building: 'rendered_flat_tile' }).timber, false);
});

test('les pans de bois restent sur leur mur, sous le nu des encadrements', () => {
  const walls = { positions: [], normals: [], colors: [] };
  const span = timberSpan({ x: 0, y: 0 }, { x: 10, y: 0 }, 0, -1, 0, 6, 0, defaultTheme.windows, { y: [0, 0.3] });
  appendTimberFrame(walls, span, { ...defaultTheme.timberFrame, color: [0.1, 0.05, 0.02] }, pushBand);
  assert.ok(walls.positions.length > 0);
  for (let i = 0; i < walls.positions.length; i += 3) {
    const [x, y, z] = walls.positions.slice(i, i + 3);
    assert.ok(x >= -1e-9 && x <= 10 + 1e-9);
    assert.ok(y >= span.floor - 1e-9 && y <= 6 + 1e-9);
    assert.ok(-z < WINDOW_LIFT_M.frame && -z > 0);
  }
});

test('en ville et au village toutes les maisons à toit en pente, ailleurs une partie', () => {
  const house = { timber: true, house: true };
  const lot = { area: 90, draw: 0.2 };
  const framed = (shape, extra = {}, style = house) => hasTimberFrame(style, shape, null, {}, { ...lot, ...extra });
  assert.equal(framed('gable'), true);
  assert.equal(framed('flat'), false);
  assert.equal(framed('gable', {}, { ...house, house: false }), false);
  assert.equal(framed('gable', { annex: true }), false);
  assert.equal(framed('gable', { area: 30 }), true);
  assert.equal(framed('gable', { area: 29 }), false);
  assert.equal(framed('gable', { draw: 0.8 }), false);
  assert.equal(framed('gable', { draw: 0.8, settled: true }), true);
  assert.equal(framed('flat', { settled: true }), false);
});
