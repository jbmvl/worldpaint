import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFoliageRow, createFoliageBuffer, foliageView } from '../src/layers/hedgeGeometry.js';
import { appendBareVineRow } from '../src/layers/vineGeometry.js';
import { furnitureSpecsFor } from '../src/layers/furnitureKit.js';
import { defaultTheme } from '../src/index.js';
import { fillRandom, randomStream } from '../src/core/groundSeed.js';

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

const longPath = [{ x: 0, z: 0 }, { x: 200, z: 0 }];
const leafyRow = (stride, start = 0) => {
  const b = createFoliageBuffer();
  const lobes = appendFoliageRow(b, {
    frame, path: longPath, foliage: style.foliage, salt: style.salt, sampleElevation: () => 0,
    profile: furnitureSpecsFor(defaultTheme.furniture.colors).profiles.vineRow, start, stride,
  });
  return { lobes, view: foliageView(b) };
};

test('LOD de la vigne : un pas de 1 rend exactement le rang plein', () => {
  const full = leafyRow(null);
  const same = leafyRow(() => 1);
  assert.equal(same.lobes.length, full.lobes.length);
  assert.deepEqual(same.view.positions, full.view.positions);
});

test('LOD de la vigne : au pas 4, seuls les indices multiples de 4 sont gardés, hors des bouts', () => {
  for (const start of [0, -37.3]) {
    const { lobes } = leafyRow(() => 4, start);
    const far = lobes.filter((c) => c.edge >= style.foliage.lengthM * 1.4 * 4);
    assert.ok(far.length > 20);
    assert.ok(far.every((c) => c.index % 4 === 0));
    assert.ok(lobes.length < leafyRow(null, start).lobes.length / 2);
  }
});

test('LOD de la vigne : un lobe allongé ne dépasse pas le bout du tracé', () => {
  const { view } = leafyRow(() => 4);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < view.positions.length; i += 3) {
    min = Math.min(min, view.positions[i]);
    max = Math.max(max, view.positions[i]);
  }
  const slack = style.foliage.lengthM * 1.4;
  assert.ok(min >= -slack && max <= 200 + slack, `${min} .. ${max}`);
});

test('les tirages versés d’un trait sont ceux de la suite', () => {
  for (const seed of [0, 1, 733, 0xffffffff]) {
    const draw = randomStream(seed);
    const out = new Float64Array(40).fill(-1);
    fillRandom(seed, out, 38);
    assert.deepEqual([...out], [...Array.from({ length: 38 }, draw), -1, -1]);
  }
});
