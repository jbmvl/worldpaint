/* L'immeuble de grande ville : ce que regarde un pan, le contour rentré, et le carré d'un monument. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FootprintGrid, cityBlockFor, insetRing, wallExposure } from '../src/layers/cityBlock.js';
import { monumentCovering, monumentFootprints, monumentsWithin } from '../src/core/monuments.js';
import { createLocalFrame } from '../src/core/tileMath.js';

const rect = (x0, z0, x1, z1) => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
const item = (footprint, heightM = 18) => ({
  footprint, heightM,
  minX: Math.min(...footprint.map((p) => p.x)), maxX: Math.max(...footprint.map((p) => p.x)),
  minZ: Math.min(...footprint.map((p) => p.z)), maxZ: Math.max(...footprint.map((p) => p.z)),
});

test('un pan collé à un voisin de même taille est mitoyen, un pan dégagé donne sur la rue', () => {
  const self = item(rect(0, 0, 12, 12));
  const grid = new FootprintGrid();
  grid.add(self);
  grid.add(item(rect(12, 0, 24, 12)));
  const [a, b, c, d] = self.footprint;
  assert.equal(wallExposure(b, c, 1, 0, grid, self, 18), 'party');
  assert.equal(wallExposure(d, a, -1, 0, grid, self, 18), 'street');
});

test('un voisin bas ne rend pas le pan aveugle', () => {
  const self = item(rect(0, 0, 12, 12));
  const grid = new FootprintGrid();
  grid.add(self);
  grid.add(item(rect(12, 0, 24, 12), 4));
  assert.notEqual(wallExposure(self.footprint[1], self.footprint[2], 1, 0, grid, self, 18), 'party');
});

test('le contour rentre de la cote demandée, pan par pan, et refuse de se retourner', () => {
  const xs = (ring) => ring.map((p) => p.x);
  const inner = insetRing(rect(0, 0, 12, 12), [1, 1, 0, 1]);
  assert.equal(inner.length, 4);
  assert.ok(Math.abs(Math.min(...xs(inner)) - 1) < 1e-9 && Math.abs(Math.max(...xs(inner)) - 11) < 1e-9);
  assert.ok(Math.abs(Math.max(...inner.map((p) => p.z)) - 12) < 1e-9);
  assert.equal(insetRing(rect(0, 0, 12, 12), [7, 7, 7, 7]), null);
});

test('l’immeuble type ne va ni hors ville, ni à une église, ni hors de ses hauteurs', () => {
  const block = { minHeightM: 9, maxHeightM: 34 };
  const at = (options) => cityBlockFor(block, { inTown: true, height: 18, ...options });
  assert.equal(at({}), block);
  assert.equal(at({ inTown: false }), null);
  assert.equal(at({ personality: 'church' }), null);
  assert.equal(at({ height: 5 }), null);
  assert.equal(at({ height: 90 }), null);
});

test('le carré de la tour Eiffel couvre ses piles, pas ses abords, quel que soit le repère', () => {
  for (const [lng, lat] of [[2.2945, 48.8584], [2.33, 48.87]]) {
    const frame = createLocalFrame(lng, lat, 14);
    const placed = monumentsWithin(frame, { x: 0, z: 0 });
    const covers = (dx, dz) => monumentCovering(placed, placed[0].x + dx, placed[0].z + dz)?.id;
    assert.equal(covers(0, 0), 'tour-eiffel');
    assert.equal(covers(80, 0), 'tour-eiffel');
    assert.equal(covers(60, 60), undefined);
    assert.equal(covers(300, 0), undefined);
    for (const corner of monumentFootprints(placed)[0].ring) {
      const inward = (k) => covers((corner.x - placed[0].x) * k, (corner.z - placed[0].z) * k);
      assert.equal(inward(0.98), 'tour-eiffel');
      assert.equal(inward(1.02), undefined);
    }
  }
  assert.deepEqual(monumentsWithin(createLocalFrame(5.37, 43.29, 14), { x: 0, z: 0 }), []);
});
