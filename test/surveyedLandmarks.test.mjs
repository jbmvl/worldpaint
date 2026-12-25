import test from 'node:test';
import assert from 'node:assert/strict';
import { OPTIONAL_LOADS, surveyedNear } from '../src/core/surveyedLandmarks.js';

const cityOf = (load) => [{ city: 'essai', lng: 2, lat: 45, radiusM: 100, load }];

test('un relevé introuvable laisse le bâti des tuiles, se dit facultatif, et se redemande', async () => {
  let calls = 0;
  const load = async () => {
    calls++;
    assert.equal(globalThis[OPTIONAL_LOADS], 1);
    if (calls === 1) throw new Error('réseau coupé');
    return { default: [{ id: 'tour' }] };
  };
  assert.deepEqual(await surveyedNear(2, 45, 500, cityOf(load)), []);
  assert.equal(globalThis[OPTIONAL_LOADS], 0);
  assert.deepEqual(await surveyedNear(2, 45, 500, cityOf(load)), [{ id: 'tour' }]);
  assert.equal(globalThis[OPTIONAL_LOADS], 0);
});

test('une ville hors de portée n’est jamais lue', async () => {
  const load = () => assert.fail('chargée');
  assert.deepEqual(await surveyedNear(3, 45, 500, cityOf(load)), []);
});
