import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNamedLighthouses, LANDMARK_RADIUS_M } from '../src/layers/furniture/landmarks.js';
import { NAMED_LIGHTHOUSES } from '../src/core/namedLighthouses.js';
import { createLocalFrame } from '../src/core/tileMath.js';
import { FURNITURE_BUILDERS } from '../src/layers/furnitureKit.js';
import { POINT_ITEMS } from '../src/layers/furniture/catalog.js';

const oberalp = NAMED_LIGHTHOUSES.find((l) => l.id === 'oberalp');
const frame = createLocalFrame(8.67, 46.66, 15);

function poser(here, infraIndex = null) {
  const poses = [];
  const layer = {
    bubble: { frame },
    _infraIndex: infraIndex,
    _lighthouses: [],
    _place(_placements, item, p) { const e = { item, ...p }; poses.push(e); return e; },
  };
  buildNamedLighthouses(layer, { here, placements: new Map() });
  return { poses, lighthouses: layer._lighthouses };
}

test('le phare de l’Oberalp est posé à sa place, et son feu inscrit', () => {
  const p = frame.toLocal(oberalp.lng, oberalp.lat);
  const { poses, lighthouses } = poser({ x: p.x + 800, z: p.z });
  assert.equal(poses.length, 1);
  assert.equal(poses[0].item, 'lighthouseRed');
  assert.ok(poses[0].scale < 0.6, 'petite tour, comme le vrai');
  assert.ok(Math.hypot(poses[0].x - p.x, poses[0].z - p.z) < 1e-6);
  assert.deepEqual(lighthouses, poses);
});

test('hors de la portée des repères, rien n’est posé', () => {
  const p = frame.toLocal(oberalp.lng, oberalp.lat);
  assert.equal(poser({ x: p.x + LANDMARK_RADIUS_M + 10, z: p.z }).poses.length, 0);
});

test('chaque phare tenu à la main a son modèle au catalogue', () => {
  for (const l of NAMED_LIGHTHOUSES) {
    const kind = l.kind ?? 'lighthouse';
    assert.equal(typeof FURNITURE_BUILDERS[kind], 'function', kind);
    assert.ok(POINT_ITEMS.includes(kind), kind);
  }
});
