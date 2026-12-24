import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CutFingerprint } from '../src/terrain/cutFingerprint.js';
import { KeptCut } from '../src/terrain/keptCut.js';
import { RoadIndex } from '../src/layers/roadGraph.js';

const box = { minX: -200, minZ: -200, maxX: 200, maxZ: 200 };
const frame = {};

/** Une chaussée droite le long de x, à la cote `y` sur sa seconde moitié. */
function print(y = 10, extra = {}) {
  const path = [-150, -50, 50, 150].map((x) => ({ x, z: 0, distance: x + 150 }));
  const segment = { path, halfWidth: 3, platform: Float32Array.from([10, 10, 10, y]) };
  return new CutFingerprint({ box, disc: null, step: 4, bench: 8, scale: 1, frame, roads: new RoadIndex([segment]), ...extra });
}

const track = [-140, -100, 100, 140].map((x) => ({ x, z: 5 }));

/** Lit le tracé ; rend les cotes et le nombre d'entailles refaites. */
function read(kept, cut, { path = track, level = () => 12, dig = 1 } = {}) {
  let calls = 0;
  const bubble = { publishedCut: cut, roadCutAt: (x, z, h) => (calls++, h - dig) };
  kept.begin(bubble);
  kept.open(path);
  const heights = path.map((p) => kept.at(p.x, p.z, level(p)));
  kept.commit();
  return { heights, calls };
}

test('les mêmes chaussées sous le même tracé ne refont aucune entaille', () => {
  const kept = new KeptCut();
  const first = read(kept, print());
  assert.equal(first.calls, 4);
  const again = read(kept, print());
  assert.equal(again.calls, 0);
  assert.deepEqual(again.heights, first.heights);
});

test('une chaussée déplacée ne refait que les points à sa portée', () => {
  const kept = new KeptCut();
  read(kept, print());
  const { heights, calls } = read(kept, print(14), { dig: 3 });
  assert.equal(calls, 2);
  assert.deepEqual(heights, [11, 11, 9, 9]);
});

test('un terrain naturel changé au dernier bit refait son point', () => {
  const kept = new KeptCut();
  read(kept, print());
  assert.equal(read(kept, print(), { level: (p) => (p.x === 100 ? 12 + 2 ** -49 : 12) }).calls, 1);
});

test('un autre tracé, un autre repère ou une empreinte absente refont tout', () => {
  const kept = new KeptCut();
  read(kept, print());
  assert.equal(read(kept, print(), { path: [...track].reverse() }).calls, 4);
  assert.equal(read(kept, print()).calls, 4, 'le tracé de la relève précédente seul est gardé');
  assert.equal(read(kept, print(10, { frame: {} })).calls, 4);
  assert.equal(read(kept, null).calls, 4);
  assert.equal(read(kept, print()).calls, 4);
});

test("hors de l'emprise décrite, l'empreinte ne dit rien : le point est refait", () => {
  const kept = new KeptCut();
  const narrow = { box: { ...box, maxX: 120 } };
  read(kept, print(10, narrow));
  assert.equal(read(kept, print(10, narrow)).calls, 1);
});

test("un déblai republié en cours de relève n'est ni repris ni gardé, une relève abandonnée non plus", () => {
  const kept = new KeptCut();
  read(kept, print());
  const bubble = { publishedCut: print(), roadCutAt: (x, z, h) => h - 2 };
  kept.begin(bubble);
  bubble.publishedCut = print();
  kept.open(track);
  assert.equal(kept.at(track[0].x, track[0].z, 12), 10);
  // Abandon : pas de `commit`, la relève d'avant reste la référence.
  assert.equal(read(kept, print()).calls, 0);
  kept.begin(bubble);
  bubble.publishedCut = print();
  kept.open(track);
  kept.at(track[0].x, track[0].z, 12);
  kept.commit();
  assert.equal(read(kept, print()).calls, 4);
});

test("un point sous l'eau tient son rang et n'est jamais repris", () => {
  const kept = new KeptCut();
  const run = (wet) => {
    let calls = 0;
    kept.begin({ publishedCut: print(), roadCutAt: (x, z, h) => (calls++, h - 1) });
    kept.open(track);
    track.forEach((p, i) => (i === wet ? kept.skip(12) : kept.at(p.x, p.z, 12)));
    kept.commit();
    return calls;
  };
  run(1);
  assert.equal(run(-1), 1);
  assert.equal(run(2), 0);
});
