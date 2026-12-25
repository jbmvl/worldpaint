/* Un mur gardé porte le rang de son projecteur : ce rang ne bouge pas sous lui. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOODLIT_KINDS, floodlitRanks, slotsOf } from '../src/materials/landmarkFloodlight.js';

const landmark = (x, z = 0) => ({ x, z, y: 0, top: 20, size: 10, angle: 0, kind: [...FLOODLIT_KINDS][0] });

test('un repère tenu garde son rang quand un plus proche arrive', () => {
  const church = landmark(100);
  const first = floodlitRanks([church], { x: 0, z: 0 });
  const near = landmark(150);
  const next = floodlitRanks([near], { x: 160, z: 0 }, first, 500);
  assert.equal(slotsOf(next).get(church), 1);
  assert.equal(slotsOf(next).get(near), 2);
});

test('un repère rebâti reprend son rang, un repère lâché rend le sien', () => {
  const first = floodlitRanks([landmark(100), landmark(200)], { x: 0, z: 0 });
  const again = landmark(200);
  const next = floodlitRanks([again, landmark(900)], { x: 850, z: 0 }, first, 700);
  assert.equal(slotsOf(next).get(again), 2);
  assert.equal(next[0].x, 900);
});
