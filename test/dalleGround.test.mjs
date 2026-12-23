/* L'appui du mobilier d'une dalle : son propre terrassement, jamais la maille affichée. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalFrame } from '../src/core/tileMath.js';
import { TerrainBubble } from '../src/terrain/terrainBubble.js';
import { meshSupport } from '../src/terrain/meshSupport.js';

const frame = createLocalFrame(4.835, 45.767, 16);
const N = 24;
const relief = (tx, ty) => 3 * Math.sin(tx * 40) + 2 * Math.cos(ty * 55);
const trench = { elevationAt: (x, z, raw) => (Math.abs(x) < 40 ? raw - 5 : raw) };

function terrain() {
  const bubble = Object.create(TerrainBubble.prototype);
  return Object.assign(bubble, {
    frame, zoom: 16, verticalScale: 1, segmentsByRing: [N], tiles: new Map(), _grounds: new Map(), _groundCount: 0,
    _sample: relief,
  });
}

test('une dalle en construction lit sa tranchée avant que la maille ne la montre', () => {
  const bubble = terrain();
  bubble.renderedSupportAtLocal = () => ({ y: 1000 });
  const ground = bubble.openGround({ key: 'd' }, 500);
  const before = ground.renderedSupportAtLocal(3, 7).y;
  ground.setRoofCut(trench);
  assert.ok(Math.abs(ground.renderedSupportAtLocal(3, 7).y - (before - 5)) < 1e-9);
});

test('l’appui d’une dalle est celui des triangles qu’elle aura', () => {
  const bubble = terrain();
  const ground = bubble.openGround({ key: 'd' }, 500);
  ground.setRoofCut(trench);
  const { origin, scale } = frame;
  const tx = Math.floor(origin.x), ty = Math.floor(origin.y);
  const x0 = (tx - origin.x) * scale, z0 = (ty - origin.y) * scale;
  const array = new Float64Array((N + 1) ** 2 * 3);
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const x = x0 + (i / N) * scale, z = z0 + (j / N) * scale;
      array.set([x, ground.surfaceElevationAtLocal(x, z), z], (j * (N + 1) + i) * 3);
    }
  }
  const geometry = { attributes: { position: { array } } };
  for (let k = 0; k < 200; k++) {
    const x = x0 + ((k * 0.6180339) % 1) * scale, z = z0 + ((k * 0.7548777) % 1) * scale;
    const shown = meshSupport(geometry, N, x0, z0, scale, x, z);
    assert.ok(Math.abs(ground.renderedSupportAtLocal(x, z).y - shown.y) < 1e-6);
  }
});
