import test from 'node:test';
import assert from 'node:assert/strict';
import { RoadGraphMemo } from '../src/layers/roadGraphMemo.js';
import { finishGeneration } from '../src/core/generationSteps.js';

test('un graphe préparé d’avance se bâtit une fois, et rend des copies', () => {
  const entry = {};
  const source = { entriesOf: () => [entry] };
  const context = [source, [], {}, {}, null, null];
  let built = 0;
  const build = function* () { built++; yield; return { chains: [{ points: [1] }], junctions: [] }; };
  const memo = new RoadGraphMemo();
  finishGeneration(memo.prepareSteps(context, build));
  finishGeneration(memo.prepareSteps(context, build));
  const first = finishGeneration(memo.graphSteps(context, build));
  first.chains[0].points.push(2);
  assert.deepEqual(finishGeneration(memo.graphSteps(context, build)).chains[0].points, [1]);
  assert.equal(built, 1);
});

test('un graphe abandonné en route ne reste pas, une source inconnue ne se prépare pas', () => {
  const memo = new RoadGraphMemo();
  let built = 0;
  const build = function* () { built++; yield; return { chains: [], junctions: [] }; };
  const context = [{ entriesOf: () => [] }, [], {}, {}, null, null];
  const steps = memo.prepareSteps(context, build);
  steps.next();
  steps.return();
  finishGeneration(memo.graphSteps(context, build));
  assert.equal(built, 2);
  finishGeneration(memo.prepareSteps([{}, [], {}, {}, null, null], build));
  assert.equal(built, 2);
});
