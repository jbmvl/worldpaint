import test from 'node:test';
import assert from 'node:assert/strict';
import { wordRowBand, doorFacadeIndex, windowGrid } from '../src/layers/buildingLayer.js';
import { wallStripeSpans } from '../src/layers/buildingCharacterGeometry.js';
import { dormerSeats, orientedBox, roofRise, roofTriangles } from '../src/layers/roofGeometry.js';
import { defaultTheme } from '../src/themes/default.js';
import { pointInRing } from '../src/layers/furniturePlacement.js';

const windows = { ...defaultTheme.windows, widthM: 0.9, heightM: 1.5, sillM: 0.9, spacingM: 2.4 };
const word = { heightM: 1.4 };

test('le mot se peint dans le trumeau des deux derniers rangs', () => {
  const grid = windowGrid(12, 15, windows);
  const band = wordRowBand(12, 0, 15, windows, word, 0.5);
  const below = windows.sillM + grid.ground + (grid.levels - 3) * grid.levelM + windows.heightM;
  const above = below - windows.heightM + grid.levelM;
  assert.ok(band.bottom >= below && band.top <= above);
  assert.ok(Math.abs(band.top - band.bottom - word.heightM) < 1e-9);
});

test('pas de mot sur une façade d\'un seul rang', () => {
  assert.equal(wordRowBand(12, 0, defaultTheme.windows.levelM, windows, word, 0.5), null);
});

test('les bandeaux montent du sol à l\'égout sans se chevaucher', () => {
  const spans = wallStripeSpans({ everyM: 2.6, heightM: 0.35 }, 0, 7);
  const stripes = spans.filter((s) => s.stripe);
  assert.ok(stripes.length >= 2);
  assert.equal(spans.at(-1).top, 7);
  for (let i = 1; i < spans.length; i++) assert.equal(spans[i].bottom, spans[i - 1].top);
});

test('la porte s\'ouvre sur le pan qui tourne le dos au plus long', () => {
  // Rectangle 10 × 4 : le pan 0 est long, le pan 2 lui fait face.
  const ring = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 0, y: 4 }];
  assert.equal(doorFacadeIndex(ring, 0, 2), 2);
  assert.equal(doorFacadeIndex(ring, 0, 20), -1);
});

test('les lucarnes d\'une croupe restent sur ses longs pans, par paires', () => {
  const ring = [{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 12 }, { x: 0, z: 12 }];
  const box = orientedBox(ring);
  const rise = roofRise(box.short);
  const dormers = { widthM: 1.3, heightM: 1.4, spacingM: 3.6, setbackM: 0.5, marginM: 0.8 };
  const seats = dormerSeats(box, 10, rise, 'hip', dormers);
  assert.ok(seats.length >= 2 && seats.length % 2 === 0);
  for (const seat of seats) {
    assert.ok(seat.depth <= box.short - dormers.setbackM + 1e-9);
    for (const c of seat.corners) assert.ok(c.x > 0 && c.x < 24 && c.z > 0 && c.z < 12);
  }
  assert.deepEqual(dormerSeats(box, 10, rise, 'flat', dormers), []);
});

test('un toit à la Mansart porte des lucarnes sur ses quatre brisis', () => {
  const ring = [{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 12 }, { x: 0, z: 12 }];
  const box = orientedBox(ring);
  const roofs = { ...defaultTheme.roofs, mansard: { breakM: 1.4, lowerM: 4.5, capM: 2 } };
  const rise = roofRise(box.short, roofs);
  assert.equal(rise, 6.5);
  const seats = dormerSeats(box, 10, rise, 'mansard', { widthM: 1.2, heightM: 1.5, spacingM: 3.2, setbackM: 0.25, marginM: 0.6 }, roofs);
  const yaws = new Set(seats.map((s) => Math.round(((s.yaw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * 100)));
  assert.equal(yaws.size, 4);
  for (const seat of seats) assert.ok(seat.depth <= 1.4 - 0.25 + 1e-9);
});

test('une emprise un peu de biais garde toutes ses lucarnes, rangée par rangée à une hauteur', () => {
  // Le bout ouest penche de 0,4 m : la lucarne d'angle déborderait de la boîte.
  const ring = [{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 12 }, { x: 0.4, z: 12 }];
  const box = orientedBox(ring);
  const roofs = { ...defaultTheme.roofs, mansard: { breakM: 1.4, lowerM: 4.5, capM: 2 } };
  const rise = roofRise(box.short, roofs);
  const dormers = { widthM: 1.2, heightM: 1.5, spacingM: 3.2, setbackM: 0.25, marginM: 0.6 };
  const square = dormerSeats(box, 10, rise, 'mansard', dormers, roofs);
  const seats = dormerSeats(box, 10, rise, 'mansard', dormers, roofs, ring);
  assert.equal(seats.length, square.length);
  for (const seat of seats) for (const c of seat.corners) assert.ok(pointInRing(ring, c.x, c.z));
  const rows = new Map();
  for (const seat of seats) {
    const key = Math.round(seat.yaw * 100);
    rows.set(key, [...(rows.get(key) ?? []), seat.floor]);
  }
  for (const floors of rows.values()) assert.ok(Math.max(...floors) - Math.min(...floors) < 1e-9);
});

test('le comble à la Mansart casse son pan au brisis', () => {
  const ring = [{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 12 }, { x: 0, z: 12 }];
  const faces = [[0, 1, 2], [0, 2, 3]];
  const box = orientedBox(ring);
  const roofs = { ...defaultTheme.roofs, mansard: { breakM: 1.4, lowerM: 4.5, capM: 2 } };
  const roof = roofTriangles(ring, faces, box, 10, 'mansard', roofs);
  const heights = [];
  for (let i = 1; i < roof.positions.length; i += 3) heights.push(roof.positions[i]);
  assert.ok(Math.abs(Math.max(...heights) - 16.5) < 1e-6);
  assert.ok(heights.some((y) => Math.abs(y - 14.5) < 1e-6));
});

