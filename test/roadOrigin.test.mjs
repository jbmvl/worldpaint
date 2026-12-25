/* Origine et sens d'une route : lus au sol, pas dans la fenêtre. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { measureChain } from '../src/layers/roadOrigin.js';
import { createLocalFrame } from '../src/core/tileMath.js';

const frame = createLocalFrame(4.83, 45.76, 14);
const chain = (xs, anchored = []) => ({
  points: xs.map(x => ({ x, z: 0 })), anchors: xs.map(x => anchored.includes(x)), oneway: xs.map(() => 1),
});

test('une route coupée garde son origine tant que celle-ci est lue', () => {
  const xs = [0, 100, 200, 300, 400];
  const whole = measureChain(frame, chain(xs, [200]));
  assert.equal(whole.anchor.x, 200);
  for (const cut of [1, 2]) {
    const part = measureChain(frame, chain(xs.slice(cut), [200]));
    assert.deepEqual([...part.distance], [...whole.distance].slice(cut));
  }
});

test('un carrefour ancre avant un simple sommet', () => {
  for (const x of [100, 200, 300]) assert.equal(measureChain(frame, chain([0, 100, 200, 300, 400], [x])).anchor.x, x);
});

test('le parcours inverse rend la même mesure et retourne le sens de circulation', () => {
  const forward = measureChain(frame, chain([0, 100, 200, 300]));
  const reversed = chain([300, 200, 100, 0]);
  const back = measureChain(frame, reversed);
  assert.deepEqual([...back.distance], [...forward.distance]);
  assert.ok(reversed.oneway.every(v => v === -1));
});
