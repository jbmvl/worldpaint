/* La finition de la carte du sol confiée à un worker : même résultat, et repli sur le fil principal. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { finishGeneration } from '../src/core/generationSteps.js';
import { finishClassesSteps, surfaceId, surfaceSignature, SURFACE_ID_STEP } from '../src/terrain/groundClassFinish.js';
import { ScratchArrays } from '../src/core/scratchArrays.js';
import { GroundFinisher } from '../src/terrain/groundFinisher.js';
import { GroundClassMap } from '../src/terrain/groundClassMap.js';

const SIZE = 64;
/** Un bois et un champ, séparés par une diagonale lissée comme le fait le canevas. */
function painted() {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let z = 0; z < SIZE; z++) {
    for (let x = 0; x < SIZE; x++) {
      const share = Math.min(1, Math.max(0, x - z * 0.6 - 10));
      const mix = (a, b) => Math.round(a * share + b * (1 - share));
      const [wood, field] = ['wood', 'farmland'].map(surfaceId);
      data.set([mix(wood, field) * SURFACE_ID_STEP, 0, mix(surfaceSignature('wood'), surfaceSignature('farmland')), 255], (z * SIZE + x) * 4);
    }
  }
  return data;
}
const lines = { beds: [5, 5, 40, 30, 2], roads: new Float32Array([0, 40, 60, 44, 3]), at: { left: 0, top: 0, perMeter: 1 } };

/** Un `Worker` au même fil, qui charge ou non, et peut mourir à la demande. */
function withWorker(behaviour, run) {
  const saved = { Worker: globalThis.Worker, document: globalThis.document };
  globalThis.document = {};
  globalThis.Worker = class {
    constructor() { queueMicrotask(() => (behaviour === 'absent' ? this.onerror({}) : this.onmessage({ data: { ready: true } }))); }
    postMessage(message, transfer) {
      const { id, data, size, lines } = structuredClone(message, { transfer });
      queueMicrotask(() => (behaviour === 'meurt'
        ? this.onerror({})
        : this.onmessage({ data: { id, ...finishGeneration(finishClassesSteps(data, size, lines)), data } })));
    }
    terminate() {}
  };
  return Promise.resolve(run()).finally(() => Object.assign(globalThis, saved));
}

/** `readBackSteps` sans canevas, piloté comme par le composeur. */
async function readBack(offload) {
  const map = Object.create(GroundClassMap.prototype);
  const finisher = new GroundFinisher();
  await null;
  Object.assign(map, {
    _window: { x: 0, y: 0, size: SIZE }, _finisher: finisher, texture: { image: {} },
    ctx: { getImageData: () => ({ data: painted() }) },
    _scratch: new ScratchArrays(), _finishScratch: new ScratchArrays(),
  });
  let waited = 0;
  for (const step of map.readBackSteps({ ...lines, left: 0, top: 0, perMeter: 1 }, offload)) if (step instanceof Promise) { waited++; await step; }
  return { waited, ready: finisher.ready, data: Buffer.from(map._data), counts: [map.repaired, map.beds, map.verged] };
}

test('avec ou sans worker, la carte publiée est la même au bit près', async () => {
  const here = await readBack(true);
  assert.equal(here.waited, 0, 'sans `Worker`, tout reste sur le fil');
  assert.ok(here.counts[0] > 0, 'la scène d’essai a des bords à réparer');
  await withWorker('sain', async () => {
    const away = await readBack(true);
    assert.equal(away.waited, 1);
    assert.deepEqual(away.counts, here.counts);
    assert.ok(away.data.equals(here.data));
    assert.equal((await readBack(false)).waited, 0, 'le chemin synchrone n’attend jamais');
  });
});

test('un worker absent ou perdu en route laisse finir le fil principal', async () => {
  const here = await readBack(true);
  for (const [behaviour, waited] of [['absent', 0], ['meurt', 1]]) {
    await withWorker(behaviour, async () => {
      const away = await readBack(true);
      assert.equal(away.waited, waited);
      assert.equal(away.ready, false);
      assert.ok(away.data.equals(here.data));
    });
  }
});

test('une relecture abandonnée libère son attente', async () => {
  await withWorker('sain', async () => {
    const finisher = new GroundFinisher();
    await null;
    const sent = finisher.finish(painted(), SIZE, lines);
    finisher.dispose();
    await sent.promise;
    assert.equal(sent.done, null);
  });
});

test('le worker ne charge que des modules relatifs et légers', () => {
  const seen = new Set();
  const visit = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    for (const [, path] of readFileSync(url, 'utf8').matchAll(/^(?:import|export)[^;]*?from '([^']+)'/gm)) {
      assert.ok(path.startsWith('.'), `${path} ne se résout pas dans un worker sans bundler`);
      visit(new URL(path, url));
    }
  };
  visit(new URL('../src/terrain/groundFinishWorker.js', import.meta.url));
  assert.ok(seen.size <= 7, [...seen].join('\n'));
});
