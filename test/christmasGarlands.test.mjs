import test from 'node:test';
import assert from 'node:assert/strict';
import { planStreetSpans } from '../src/layers/furniture/christmasGarlands.js';
import { testFrame } from './testFrame.mjs';

/** Deux murs qui se font face de part et d'autre d'une rue de `width` mètres le long de x. */
const street = (width, x = 0) => [
  { ax: x - 4, az: 0, bx: x + 4, bz: 0, nx: 0, nz: 1, y: 5, floor: 0 },
  { ax: x + 4, az: width, bx: x - 4, bz: width, nx: 0, nz: -1, y: 6, floor: 0 },
];
const road = { nearestWithin: () => ({}) };

test('une traversée relie deux façades qui se font face, à la plus basse des deux', () => {
  const spans = planStreetSpans(street(8), road, testFrame);
  assert.equal(spans.length, 1);
  assert.equal(spans[0].a[1], 5);
  assert.equal(spans[0].z, 4);
});

test('pas de traversée sans chaussée, trop large, trop basse, ni entre voisines', () => {
  const frame = testFrame;
  assert.equal(planStreetSpans(street(8), { nearestWithin: () => null }, frame).length, 0);
  assert.equal(planStreetSpans(street(40), road, frame).length, 0);
  assert.equal(planStreetSpans(street(8).map((f) => ({ ...f, y: 3 })), road, frame).length, 0);
  assert.equal(planStreetSpans([...street(8), ...street(8, 9)], road, frame).length, 1);
  assert.equal(planStreetSpans(street(8), road, frame, { covers: (x, z) => z > 3 && z < 5 }).length, 0);
});
