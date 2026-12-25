import test from 'node:test';
import assert from 'node:assert/strict';
import { KeptRead } from '../src/core/keptRead.js';

const source = (entries) => ({ entriesOf: (tiles) => tiles.map((t) => entries[t]).filter(Boolean) });

test('une lecture est rendue tant que tuiles et entrées sont les mêmes objets', () => {
  const entries = { a: {}, b: {} };
  const frame = {};
  const kept = new KeptRead();
  const inputs = (tiles, revision, f = frame) => KeptRead.inputs(source(entries), tiles, f, revision);
  const value = kept.keep(inputs(['a', 'b'], 1), { lu: 1 });
  assert.equal(kept.recall(inputs(['a', 'b'], 1)), value);
  assert.equal(kept.recall(inputs(['a'], 1)), null);
  assert.equal(kept.recall(inputs(['a', 'b'], 2)), null);
  assert.equal(kept.recall(inputs(['a', 'b'], 1, {})), null);
  entries.b = {};
  assert.equal(kept.recall(inputs(['a', 'b'], 1)), null);
});

test('rien n’est gardé pour une source ou un MNT qui ne se reconnaît pas', () => {
  const kept = new KeptRead();
  assert.equal(KeptRead.inputs({}, ['a'], {}), null);
  assert.equal(KeptRead.inputs(source({}), ['a'], {}, undefined), null);
  kept.keep(null, { lu: 1 });
  assert.equal(kept.recall(null), null);
});
