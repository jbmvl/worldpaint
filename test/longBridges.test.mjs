/* Un pont trop long pour une corde ne reste pont que sur les creux qu'il franchit. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { groundedBridgeRuns, WORK_BRIDGE } from '../src/layers/roadWorks.js';

const STEP = 5;
const SUPPORT = { rise: 2.5, minLength: 15, grade: 0.12 };

/** Tronçon droit de `length` mètres, pont de `from` à `to` mètres. */
function line(length, from, to, upperAt) {
  const path = [];
  for (let d = 0; d <= length; d += STEP) path.push({ x: d, z: 0, distance: d });
  const works = new Uint8Array(path.length).map((_, r) => (path[r].distance >= from && path[r].distance <= to ? WORK_BRIDGE : 0));
  const upper = Float32Array.from(path, (p) => upperAt(p.distance));
  return { path, works, upper };
}

test('une corniche relevée en pont sur un kilomètre redevient une route au sol', () => {
  // Montée régulière et petites bosses : aucun creux sous la rive amont.
  const { path, works, upper } = line(1400, 200, 1200, (d) => d * 0.06 + Math.sin(d / 40) * 1.5);
  assert.deepEqual(groundedBridgeRuns(path, works, upper, upper, SUPPORT), [{ from: 40, to: 240 }]);
});

test('sur un long viaduc, la vallée garde son ouvrage et les versants vont au sol', () => {
  // Vallée de quarante mètres, large d'environ deux cents, au milieu du pont.
  const valley = (d) => 40 * Math.max(0, 1 - Math.abs(d - 700) / 100);
  const { path, works, upper } = line(1400, 200, 1200, (d) => 100 - valley(d));
  const grounded = groundedBridgeRuns(path, works, upper, upper, SUPPORT);

  assert.equal(grounded.length, 2);
  const kept = { from: path[grounded[0].to + 1].distance, to: path[grounded[1].from - 1].distance };
  assert.ok(kept.from > 590 && kept.from < 620, `culée amont à ${kept.from} m`);
  assert.ok(kept.to > 780 && kept.to < 810, `culée aval à ${kept.to} m`);
  assert.equal(grounded[0].from, 40);
  assert.equal(grounded[1].to, 240);
});

test('un pont qu’une corde peut tendre n’est pas touché', () => {
  const { path, works, upper } = line(1400, 500, 800, () => 100);
  assert.deepEqual(groundedBridgeRuns(path, works, upper, upper, SUPPORT), []);
});

test('l’appui d’un creux ne se pose pas sur le flanc qui le borde', () => {
  // Ravin de douze mètres, puis un flanc à 40 % jusqu'à un replat cinq mètres plus haut.
  const ground = (d) => (d < 650 ? 100 - 12 * Math.max(0, 1 - Math.abs(d - 600) / 50) : 100 + Math.min(5, (d - 650) * 0.4));
  const { path, works, upper } = line(1400, 200, 1200, ground);
  const grounded = groundedBridgeRuns(path, works, upper, upper, SUPPORT);
  const abutment = path[grounded[1].from - 1].distance;
  assert.ok(abutment >= 660, `appui aval à ${abutment} m`);
});

test('un long pont reste pont là où il passe au-dessus d’une autre voie', () => {
  const { path, works, upper } = line(1400, 200, 1200, (d) => d * 0.06);
  const crossed = Uint8Array.from(path, (p) => (Math.abs(p.distance - 700) <= 10 ? 1 : 0));
  const grounded = groundedBridgeRuns(path, works, upper, upper, { ...SUPPORT, crossed });
  assert.equal(grounded.length, 2);
  assert.ok(path[grounded[0].to].distance < 690 && path[grounded[1].from].distance > 710);
});

test('un fleuve plus large que la corde reste franchi d’une rive à l’autre', () => {
  // Berges cinq mètres au-dessus d'une eau plate large de trois cents mètres :
  // aucune corde de deux cents mètres n'y trouve la garde d'un creux.
  const water = (d) => d >= 550 && d <= 850;
  const { path, works, upper } = line(1400, 450, 950, (d) => (water(d) ? 87 : 92));
  const wet = Uint8Array.from(path, (p) => (water(p.distance) ? 1 : 0));
  assert.deepEqual(groundedBridgeRuns(path, works, upper, upper, SUPPORT), [{ from: 90, to: 190 }]);
  const grounded = groundedBridgeRuns(path, works, upper, upper, { ...SUPPORT, wet });
  assert.ok(grounded.every((g) => path[g.to].distance < 550 || path[g.from].distance > 850), JSON.stringify(grounded));
});

test('un quai bas entre deux creux reste sous le pont', () => {
  // Deux ravins de quinze mètres, séparés par un replat six mètres sous les culées.
  const ground = (d) => {
    if (d >= 500 && d <= 600) return 85;
    if (d > 600 && d < 680) return 94;
    if (d >= 680 && d <= 760) return 85;
    return 100;
  };
  const { path, works, upper } = line(1400, 200, 1200, ground);
  const grounded = groundedBridgeRuns(path, works, upper, upper, SUPPORT);
  assert.equal(grounded.length, 2);
  assert.ok(path[grounded[0].to].distance < 500 && path[grounded[1].from].distance > 760, JSON.stringify(grounded));
});

test('un éperon entre deux ravins revient au sol', () => {
  const ground = (d) => (Math.abs(d - 550) <= 50 || Math.abs(d - 850) <= 50 ? 85 : 100);
  const { path, works, upper } = line(1400, 200, 1200, ground);
  const grounded = groundedBridgeRuns(path, works, upper, upper, SUPPORT);
  assert.equal(grounded.length, 3);
});
