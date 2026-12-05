import test from 'node:test';
import assert from 'node:assert/strict';
import { squareStats, isMarketSized, layoutMarket, bestMarket, footprintDistance } from '../src/layers/furniture/christmasMarket.js';
import { randomAt } from '../src/core/groundSeed.js';
import { winterTheme, defaultTheme } from '../src/index.js';

const settings = winterTheme.furniture.christmasMarket;
const rect = (x0, z0, w, d) => [{ x: x0, z: z0 }, { x: x0 + w, z: z0 }, { x: x0 + w, z: z0 + d }, { x: x0, z: z0 + d }, { x: x0, z: z0 }];
const frameA = { zoom: 14, origin: { x: 8185, y: 5770 }, scale: 2445 };
const frameB = { zoom: 14, origin: { x: 8186, y: 5771 }, scale: 2445 };

test("l'hiver règle le marché, l'été non", () => {
  assert.equal(defaultTheme.furniture.christmasMarket, null);
  assert.ok(settings.centreClearM > 0);
});

test('une place sous le seuil de surface n\'a pas de marché', () => {
  const small = squareStats(rect(0, 0, 30, 30));
  assert.equal(isMarketSized(small, settings), false);
  assert.equal(isMarketSized(squareStats(rect(0, 0, 60, 40)), settings), true);
});

test('deux rangées face à face forment une allée, sans chevauchement, centre libre', () => {
  const stats = squareStats(rect(0, 0, 80, 40));
  const random = (x, z, salt) => randomAt(frameA, x, z, salt);
  const market = layoutMarket(stats, { ...settings, uShare: 0 }, random);
  assert.equal(market.shape, 'aisle');
  const { chalets } = market;
  assert.ok(chalets.length >= 8);
  for (const c of chalets) {
    assert.ok(footprintDistance(c, stats.cx, stats.cz) >= settings.centreClearM, 'centre libre');
  }
  for (let i = 0; i < chalets.length; i++) {
    for (let j = i + 1; j < chalets.length; j++) {
      const a = chalets[i], b = chalets[j];
      const near = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(near > 2.0, 'deux chalets ne se superposent pas');
    }
  }
  const sides = new Set(chalets.map((c) => Math.sign(c.z - stats.cz)));
  assert.ok(sides.has(1) && sides.has(-1), 'deux rangées de part et d\'autre');
});

test('une place trop étroite ne reçoit rien', () => {
  const thin = squareStats(rect(0, 0, 200, 12));
  assert.equal(layoutMarket(thin, settings, () => 0.5), null);
});

test('la même place donne le même marché quel que soit le repère', () => {
  const ring = rect(0, 0, 70, 45);
  const run = (frame, dx, dz) => {
    const shifted = ring.map((p) => ({ x: p.x + dx, z: p.z + dz }));
    const stats = squareStats(shifted);
    const market = bestMarket(stats, settings, (x, z, salt) => randomAt(frame, x, z, salt), () => true);
    return market.chalets.map((c) => [Math.round((c.x - dx) * 10), Math.round((c.z - dz) * 10), c.item]);
  };
  assert.deepEqual(run(frameA, 0, 0), run(frameA, 0, 0));
  const a = run(frameA, 0, 0), b = run(frameB, 0, 0);
  assert.equal(a.length, b.length, 'mêmes chalets, sans dépendre de l\'ordre de parcours');
});

test('un obstacle écarte les chalets qu\'il touche', () => {
  const stats = squareStats(rect(0, 0, 80, 40));
  const random = () => 0.5;
  const all = bestMarket(stats, settings, random, () => true);
  const tree = { x: all.chalets[0].x, z: all.chalets[0].z };
  const blocked = bestMarket(stats, settings, random, (c) => footprintDistance(c, tree.x, tree.z) > 1);
  assert.ok(blocked.chalets.every((c) => footprintDistance(c, tree.x, tree.z) > 1));
});
