import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFoliageRow, createFoliageBuffer, foliageView } from '../src/layers/hedgeGeometry.js';
import { appendBareVineRow } from '../src/layers/vineGeometry.js';
import { furnitureSpecsFor } from '../src/layers/furnitureKit.js';
import { defaultTheme } from '../src/index.js';

const frame = { zoom: 14, origin: { x: 8185, y: 5770 }, scale: 2445 };
const path = [{ x: 0, z: 0 }, { x: 30, z: 0 }];
const style = defaultTheme.furniture.hedges.vineRow;
const buffer = createFoliageBuffer;
const bare = (b, start = 0) => appendBareVineRow(b, {
  frame, path, foliage: style.foliage, salt: style.salt, sampleElevation: () => 0,
  trunk: [0.2, 0.18, 0.15], cane: [0.3, 0.2, 0.12], start,
});

test("une vigne taillée : un cep par lobe d'été, au même budget", () => {
  assert.ok(!defaultTheme.furniture.hedges.vineRow.bare);
  const leafy = buffer();
  const lobes = appendFoliageRow(leafy, {
    frame, path, foliage: style.foliage, salt: style.salt, sampleElevation: () => 0,
    profile: furnitureSpecsFor(defaultTheme.furniture.colors).profiles.vineRow, start: 0,
  });
  const pruned = buffer();
  const ceps = bare(pruned);
  assert.deepEqual(ceps.map(({ x, z }) => [x, z]), lobes.map(({ x, z }) => [x, z]));
  assert.ok(foliageView(pruned).indices.length <= foliageView(leafy).indices.length * 1.1, 'pas plus de triangles que le feuillage');
});

test('un cep ne dépend que de sa place au sol', () => {
  const a = buffer(), b = buffer();
  bare(a);
  bare(b);
  assert.deepEqual(foliageView(a).positions, foliageView(b).positions);
  assert.ok(Math.max(...foliageView(a).positions.filter((_, i) => i % 3 === 1)) < 1.2, 'taillé bas, sous le fil haut');
});
