/*
 * Recherche de proximité par anneaux : même réponse qu'une lecture exhaustive,
 * égalités comprises.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoadIndex, distanceToSegment } from '../src/layers/roadGraph.js';

const random = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

// La fenêtre entière, colonne par colonne : la première arête à la plus courte distance l'emporte.
function exhaustive(index, x, z, radius, accept) {
  const span = Math.ceil(radius / index.cell);
  const cx = Math.floor(x / index.cell), cz = Math.floor(z / index.cell);
  let best = null;
  for (let ix = cx - span; ix <= cx + span; ix++) {
    for (let iz = cz - span; iz <= cz + span; iz++) {
      index.segments.forEach((segment, si) => {
        const reach = segment.halfWidth + index.margin;
        for (let row = 0; row < segment.path.length - 1; row++) {
          const a = segment.path[row], b = segment.path[row + 1];
          if (ix < Math.floor((Math.min(a.x, b.x) - reach) / index.cell) || ix > Math.floor((Math.max(a.x, b.x) + reach) / index.cell)) continue;
          if (iz < Math.floor((Math.min(a.z, b.z) - reach) / index.cell) || iz > Math.floor((Math.max(a.z, b.z) + reach) / index.cell)) continue;
          const { distance } = distanceToSegment(x, z, a.x, a.z, b.x, b.z);
          if (distance > radius || (best && distance >= best.distance)) continue;
          if (!accept || accept(segment, row, si)) best = { index: si, row, distance };
        }
      });
    }
  }
  return best;
}

test('nearestWithin rend la même arête qu’une lecture de toute la fenêtre', () => {
  const next = random(5);
  // Tracés sur une maille de 10 m : beaucoup de sommets partagés, donc d'égalités.
  const segments = Array.from({ length: 30 }, () => {
    let x = Math.floor(next() * 20) * 10, z = Math.floor(next() * 20) * 10;
    return {
      halfWidth: 1 + next() * 4,
      path: Array.from({ length: 6 }, () => ({ x: (x += (Math.floor(next() * 3) - 1) * 10), z: (z += (Math.floor(next() * 3) - 1) * 10) })),
    };
  });
  for (const margin of [3, 0]) {
    const index = new RoadIndex(segments, { margin });
    for (let i = 0; i < 1200; i++) {
      const snap = i % 2 ? 10 : 0.37;
      const x = Math.round((next() * 260 - 30) / snap) * snap, z = Math.round((next() * 260 - 30) / snap) * snap;
      const radius = [2, 12, 25, 70][i % 4];
      const accept = i % 3 ? null : (segment, row, si) => (si + row) % 2 === 0;
      const found = index.nearestWithin(x, z, radius, accept);
      const wanted = exhaustive(index, x, z, radius, accept);
      assert.deepEqual(found && { index: found.index, row: found.row, distance: found.distance }, wanted, `(${x}, ${z}) à ${radius} m`);
    }
  }
});
