import test from 'node:test';
import assert from 'node:assert/strict';
import { ScratchArrays } from '../src/core/scratchArrays.js';

test('une liste qui grandit garde son contenu, et son tableau tant qu’il suffit', () => {
  const scratch = new ScratchArrays();
  const first = scratch.atLeast('liste', Int32Array, 4);
  first.set([1, 2, 3, 4]);
  assert.equal(scratch.atLeast('liste', Int32Array, 3), first, 'assez long : le même tableau');
  const grown = scratch.atLeast('liste', Int32Array, 5);
  assert.ok(grown.length >= 8, 'il double, pour ne pas recopier à chaque ajout');
  assert.deepEqual([...grown.subarray(0, 4)], [1, 2, 3, 4]);
});
