import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLocalFrame } from '../src/core/tileMath.js';
import { Dalle, dalleIndexAt, dalleKey, pathAhead, wantedDalles, DALLE_HYSTERESIS_M } from '../src/core/dalles.js';
import { clipGeometry, clipTriangles, trimTriangles } from '../src/core/clipRect.js';

const frame = createLocalFrame(4.835, 45.767, 15);

test('chaque point du sol appartient à une seule dalle', () => {
  for (let i = 0; i < 400; i++) {
    const x = ((i * 137.31) % 3000) - 1500;
    const z = ((i * 211.77) % 3000) - 1500;
    const at = dalleIndexAt(frame, x, z);
    let holders = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (new Dalle(frame, at.x + dx, at.y + dy).holds(x, z)) holders++;
      }
    }
    assert.equal(holders, 1);
  }
});

test('une dalle garde la même place au sol quel que soit le départ', () => {
  const other = createLocalFrame(4.842, 45.769, 15);
  const at = dalleIndexAt(frame, 100, 100);
  const a = new Dalle(frame, at.x, at.y);
  const b = new Dalle(other, at.x, at.y);
  const shift = other.toLocal(4.835, 45.767);
  assert.ok(Math.abs(a.minX + shift.x - b.minX) < 1e-3);
  assert.ok(Math.abs(a.minZ + shift.z - b.minZ) < 1e-3);
});

test('la dalle sous les pieds vient en premier, le parcours passe avant le reste', () => {
  const here = { x: 0, z: 0 };
  const plain = wantedDalles(frame, here, 800);
  assert.ok(plain[0].holds(0, 0));
  const path = [{ x: 1500, z: 0 }];
  const ahead = wantedDalles(frame, here, 800, { path, corridor: 100 });
  const rank = (x, z) => ahead.findIndex(dalle => dalle.holds(x, z));
  assert.ok(rank(1400, 0) >= 0, 'le couloir va au bout du parcours');
  assert.ok(rank(700, 0) < rank(-700, 0), 'devant passe avant derrière');
});

test('une dalle vivante survit un peu au-delà de la portée', () => {
  const alive = new Map(wantedDalles(frame, { x: 0, z: 0 }, 800).map(d => [d.key, d]));
  const moved = { x: DALLE_HYSTERESIS_M - 1, z: 0 };
  const kept = new Set(wantedDalles(frame, moved, 800, { alive }).map(d => d.key));
  for (const key of alive.keys()) assert.ok(kept.has(key));
  const far = new Set(wantedDalles(frame, { x: 3000, z: 0 }, 800, { alive }).map(d => d.key));
  const at = dalleIndexAt(frame, 0, 0);
  assert.ok(!far.has(dalleKey(at.x, at.y)));
});

const rect = { minX: 0, minZ: 0, maxX: 10, maxZ: 10 };
const next = { minX: 10, minZ: 0, maxX: 20, maxZ: 10 };

function strip() {
  const geometry = new THREE.BufferGeometry();
  // Une rampe qui traverse la limite x = 10 en biais.
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    2, 0, 3, 17, 5, 4, 18, 5, 8, 3, 0, 7,
  ], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

const area = geometry => {
  const p = geometry.attributes.position.array;
  const index = geometry.index.array;
  let sum = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
    sum += ((p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2])) / 2;
  }
  return sum;
};

test('deux dalles se partagent une surface sans trou ni recouvrement', () => {
  const whole = area(strip());
  const left = strip();
  const right = strip();
  assert.ok(clipGeometry(THREE, left, rect));
  assert.ok(clipGeometry(THREE, right, next));
  assert.ok(Math.abs(area(left) + area(right) - whole) < 1e-4);
  const seam = geometry => {
    const p = geometry.attributes.position.array;
    const uv = geometry.attributes.uv.array;
    const found = new Set();
    for (let v = 0; v < p.length / 3; v++) {
      if (p[v * 3] === 10) found.add([p[v * 3 + 1], p[v * 3 + 2], uv[v * 2], uv[v * 2 + 1]].join());
    }
    return [...found].sort();
  };
  assert.ok(seam(left).length >= 2);
  assert.deepEqual(seam(left), seam(right));
});

test('ce qui tient dans la dalle n’est pas retouché, ce qui est dehors disparaît', () => {
  const inside = strip();
  const before = inside.attributes.position;
  assert.ok(clipGeometry(THREE, inside, { minX: -50, minZ: -50, maxX: 50, maxZ: 50 }));
  assert.equal(inside.attributes.position, before);
  assert.equal(clipGeometry(THREE, strip(), { minX: 30, minZ: 0, maxX: 40, maxZ: 10 }), false);
});

test('le parcours restant part de l’observateur et s’arrête à l’horizon', () => {
  const line = [{ x: 0, z: 0 }, { x: 1000, z: 0 }, { x: 1000, z: 1000 }];
  const { ahead, along } = pathAhead(line, { x: 700, z: 20 }, { horizon: 500, maxOff: 100 });
  assert.equal(along, 700);
  assert.deepEqual(ahead, [{ x: 700, z: 0 }, { x: 1000, z: 0 }, { x: 1000, z: 200 }]);
  assert.equal(pathAhead(line, { x: 500, z: 400 }, { horizon: 500, maxOff: 100 }), null);
});

test('sur un aller-retour, on reste dans le sens où l’on court', () => {
  const line = [{ x: 0, z: 0 }, { x: 1000, z: 0 }, { x: 0, z: 0 }];
  const outward = pathAhead(line, { x: 400, z: 0 }, { horizon: 100, maxOff: 50, along: 380 });
  const back = pathAhead(line, { x: 400, z: 0 }, { horizon: 100, maxOff: 50, along: 1580 });
  assert.equal(outward.ahead.at(-1).x, 500);
  assert.equal(back.ahead.at(-1).x, 300);
});

test('écarter avant la coupe ne change pas ce qui reste dans le carré', () => {
  const positions = [], colors = [], indices = [];
  for (let x = -200; x < 300; x += 10) {
    const v = positions.length / 3;
    positions.push(x, 1, 5, x + 10, 2, 5, x, 3, 15);
    colors.push(...Array(9).fill((x + 200) / 500));
    indices.push(v, v + 1, v + 2);
  }
  const rect = { minX: 0, minZ: 0, maxX: 100, maxZ: 100 };
  const cut = (b) => clipTriangles([
    { array: Float32Array.from(b.positions), itemSize: 3 },
    { array: Float32Array.from(b.colors), itemSize: 3 },
  ], b.indices, b.indices.length, rect);
  const trimmed = trimTriangles({ positions, colors, indices }, rect);
  assert.ok(trimmed.indices.length < indices.length);
  assert.deepEqual(cut(trimmed), cut({ positions, colors, indices }));
});

test('une dalle ne garde d’un tracé que ce qui la touche, points et abscisses du tracé entier', async () => {
  const { pathRunsNear } = await import('../src/core/clipRect.js');
  const path = Array.from({ length: 101 }, (_, i) => ({ x: i * 10, z: 0, distance: i * 10 }));
  const dalle = {
    touches: (b, m = 0) => b.maxX >= 400 - m && b.minX <= 500 + m && b.maxZ >= -50 - m && b.minZ <= 50 + m,
  };
  const [run, ...others] = pathRunsNear(path, dalle, 20);
  assert.equal(others.length, 0);
  assert.ok(run[0].distance <= 380 && run.at(-1).distance >= 520, 'la marge est couverte');
  assert.ok(run.length < 20 && run.every((p) => path.includes(p)));
  assert.deepEqual(pathRunsNear(path, null, 20), [path]);
  const back = [...path.slice(0, 60), { x: 590, z: 400, distance: 990 }, { x: 450, z: 400, distance: 1130 }, { x: 450, z: 0, distance: 1530 }];
  assert.equal(pathRunsNear(back, dalle, 20).length, 2, 'un tracé qui sort et revient fait deux portions');
});
