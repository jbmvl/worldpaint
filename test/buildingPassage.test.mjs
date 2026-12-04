import test from 'node:test';
import assert from 'node:assert/strict';
import { passageMiddle } from '../src/layers/buildingInterpretation.js';
import { collectRoadLines } from '../src/layers/roadNetwork.js';
import { collectTunnelBuildingsSteps } from '../src/layers/transportTunnels.js';
import { WORK_NONE } from '../src/layers/roadWorks.js';
import { tileXToLng, tileYToLat } from '../src/core/tileMath.js';

test('une voie couverte courte donne son milieu, un tunnel long rien', () => {
  assert.deepEqual(passageMiddle([{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 12 }]), { x: 4, z: 4 });
  assert.equal(passageMiddle([{ x: 0, z: 0 }, { x: 60, z: 0 }]), null);
  assert.equal(passageMiddle([{ x: 1, z: 1 }, { x: 1, z: 1 }]), null);
});

test('en ville, la rue sous un bâtiment reste dessinée, à l’air libre', () => {
  const zoom = 14;
  const frame = { origin: { x: 8192, y: 8192 }, scale: 1000, zoom };
  const at = (x, z) => [tileXToLng(8192 + x / 1000, zoom), tileYToLat(8192 + z / 1000, zoom)];
  const tunnel = (x) => ({ geometry: { type: 'LineString', coordinates: [at(x, 0), at(x + 12, 0)] }, properties: { class: 'minor', brunnel: 'tunnel' } });
  const square = [at(2, -4), at(10, -4), at(10, 4), at(2, 4), at(2, -4)];
  const layers = { transportation: [tunnel(0), tunnel(100)], building: [{ geometry: { type: 'Polygon', coordinates: [square] }, properties: {} }] };
  const source = { forEachFeature: (layer, tiles, visit) => layers[layer].forEach((f) => visit(f.geometry, f.properties)) };
  const lines = collectRoadLines(source, [], frame, undefined, {
    urban: { any: true, covers: () => true },
    buildingsSteps: () => collectTunnelBuildingsSteps(source, [], frame),
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].works, WORK_NONE);
});
