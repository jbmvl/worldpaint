import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CutFingerprint } from '../src/terrain/cutFingerprint.js';
import { RoadIndex } from '../src/layers/roadGraph.js';

const frame = {};
const box = { minX: -200, minZ: -200, maxX: 200, maxZ: 200 };

function road(points, y = 10, from = 0) {
  let distance = from;
  const path = points.map(([x, z], i) => {
    if (i) distance += Math.hypot(x - points[i - 1][0], z - points[i - 1][1]);
    return { x, z, distance };
  });
  return { path, halfWidth: 3, platform: Float32Array.from(points, () => y) };
}

const print = (segments, extra = {}) =>
  new CutFingerprint({ box, disc: null, step: 4, bench: 8, scale: 1, frame, roads: new RoadIndex(segments), ...extra });

const line = [[-150, 0], [-50, 0], [50, 0], [150, 0]];

test("les mêmes chaussées redonnent la même empreinte, même recopiées ou mesurées d'une autre origine", () => {
  const changes = print([road(line, 10, 40)]).changesFrom(print([road(line)]));
  assert.equal(changes.touches(-200, -200, 200, 200), false);
});

test("une cote changée ne périme que les cellules à portée de ses arêtes", () => {
  const moved = road(line);
  moved.platform[3] = 12;
  const changes = print([moved]).changesFrom(print([road(line)]));
  assert.equal(changes.at(100, 0), true);
  assert.equal(changes.at(150, 10), true);
  assert.equal(changes.at(-100, 0), false);
  assert.equal(changes.at(100, 150), false);
});

test("un tracé coupé en deux au même endroit périme son raccord", () => {
  const cut = [road(line.slice(0, 3)), road(line.slice(2))];
  const changes = print(cut).changesFrom(print([road(line)]));
  assert.equal(changes.at(50, 0), true);
  assert.equal(changes.at(-120, 0), false);
});

test("le bord de la portée n'est jamais tenu pour inchangé, l'intérieur et l'extérieur oui", () => {
  const disc = { x: 0, z: 0, radius2: 100 * 100 };
  const changes = print([road(line)], { disc }).changesFrom(print([road(line)], { disc }));
  assert.equal(changes.at(100, 0), true);
  assert.equal(changes.at(0, 0), false);
  assert.equal(changes.at(150, 0), false);
});

test('deux empreintes de règles ou de repères différents ne se comparent pas', () => {
  const a = print([road(line)]);
  assert.equal(a.comparable(print([road(line)])), true);
  assert.equal(a.comparable(print([road(line)], { bench: 9 })), false);
  assert.equal(a.comparable(print([road(line)], { frame: {} })), false);
  assert.equal(a.comparable(null), false);
  assert.equal(a.covers({ minX: -100, minZ: -100, maxX: 201, maxZ: 100 }), false);
});
