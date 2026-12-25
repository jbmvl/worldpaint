import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { appendPublicFacade } from '../src/layers/publicFacade.js';
import { isGlassColour, surveyedWall } from '../src/layers/buildingColour.js';
import { surveyedCovering, surveyedPlan } from '../src/layers/surveyedBuilding.js';
import { assignPersonalities } from '../src/layers/buildingLayer.js';
import { buildAmphitheatre, buildColumnGate, buildTriumphalArch } from '../src/models/stoneMonuments.js';
import { BUILDING_COLOUR, BUILDING_PERSONALITIES, MONUMENT_LOOKS } from '../src/themes/default.js';

/** Triangles d'un tampon : normale posée et normale géométrique. */
function* faces({ positions: p, normals: n }) {
  for (let i = 0; i < p.length; i += 9) {
    const a = new THREE.Vector3(...p.slice(i, i + 3)), b = new THREE.Vector3(...p.slice(i + 3, i + 6)), c = new THREE.Vector3(...p.slice(i + 6, i + 9));
    const geometric = b.sub(a).cross(c.sub(a));
    if (geometric.length() > 1e-9) yield { geometric: geometric.normalize(), told: new THREE.Vector3(...n.slice(i, i + 3)) };
  }
}

test('la façade publique tourne ses faces vers le dehors, là où sa normale le dit', () => {
  for (const kind of ['civic', 'culture', 'station']) {
    const raw = BUILDING_PERSONALITIES[kind].order;
    const order = raw.clock ? { ...raw, clock: { ...raw.clock, dial: [1, 1, 1], hands: [0, 0, 0] } } : raw;
    // Bâtiment au sud (z > 0) du pan : le dehors est vers -z.
    const walls = { positions: [], normals: [], colors: [] };
    const crown = appendPublicFacade(walls, { x: 0, y: 0 }, { x: 40, y: 0 }, 0, -1, {
      floor: 0, eaves: 18, grid: { columns: 10, first: 2, spacing: 4 }, bayM: 1.4, front: true, order, wall: [0.5, 0.5, 0.5],
    });
    assert.ok(crown >= 18, kind);
    let forward = 0;
    for (const { geometric, told } of faces(walls)) {
      assert.ok(geometric.dot(told) > 0.99, `${kind} : face retournée`);
      if (told.z < -0.99) forward++;
    }
    assert.ok(forward > 10, `${kind} : rien ne regarde la rue`);
  }
});

test('la couleur relevée se mêle à la palette, et le verre reste un matériau', () => {
  const wall = [0.5, 0.5, 0.5];
  assert.equal(surveyedWall(undefined, wall, BUILDING_COLOUR), wall);
  assert.equal(surveyedWall('n’importe quoi', wall, BUILDING_COLOUR), wall);
  assert.ok(isGlassColour('#5a81a0'));
  assert.equal(surveyedWall('#5a81a0', wall, BUILDING_COLOUR), wall);
  const red = surveyedWall('red', wall, BUILDING_COLOUR);
  assert.ok(red[0] > red[1] && red[1] > 0, 'rougi, jamais rouge pur');
  assert.deepEqual(surveyedWall('#F00', wall, BUILDING_COLOUR), red);
});

const box = (x0, z0, x1, z1, height, extra = {}) => ({
  footprint: [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }],
  area: (x1 - x0) * (z1 - z0), x: (x0 + x1) / 2, z: (z0 + z1) / 2,
  minX: x0, maxX: x1, minZ: z0, maxZ: z1, properties: { render_height: height, ...extra },
});

test('une partie qui déborde d’un arrondi de tuile reste dans son édifice, le voisin non', () => {
  const nave = box(0, 0, 60, 30, 30);
  const tower = box(-0.4, 0, 9, 9, 90);
  const neighbour = box(61.5, 0, 80, 30, 15);
  const owners = assignPersonalities([nave, tower, neighbour], [{ kind: 'church', x: 30, z: 15 }]);
  assert.ok(owners.get(nave) && owners.get(tower));
  assert.equal(owners.get(neighbour), undefined);
});

test('un relevé sorti d’OSM se plie en volumes finis et couvre son emprise', async () => {
  const { default: munich } = await import('../src/core/landmarks/munich.js');
  assert.ok(munich.length >= 5);
  for (const landmark of munich) {
    const plan = surveyedPlan(landmark.parts, THREE);
    assert.ok(plan.walls.length && plan.top > 10, landmark.id);
    assert.ok(Number.isFinite(plan.top), landmark.id);
  }
  const outline = [{ x: -10, z: -10 }, { x: 10, z: -10 }, { x: 10, z: 10 }, { x: -10, z: 10 }];
  const site = { x: 100, z: 50, outline };
  assert.equal(surveyedCovering([site], 101, 51), site);
  assert.equal(surveyedCovering([site], 130, 50), null);
});

test('les monuments de pierre tiennent dans leurs cotes', () => {
  for (const [build, kind, top] of [[buildTriumphalArch, 'triumphalArch', 49.5], [buildColumnGate, 'columnGate', 27], [buildAmphitheatre, 'amphitheatre', 48.5]]) {
    const { positions, normals, colors, glows } = build(MONUMENT_LOOKS[kind]);
    assert.ok(positions.every(Number.isFinite) && normals.every(Number.isFinite) && colors.every(Number.isFinite), kind);
    assert.equal(glows.length * 3, positions.length);
    assert.ok(positions.length / 9 < 16000, kind);
    let high = 0;
    for (let i = 1; i < positions.length; i += 3) high = Math.max(high, positions[i]);
    assert.ok(Math.abs(high - top) < 1, `${kind} : ${high}`);
  }
});

test('un volume suspendu descend jusqu\'à l\'égout du toit en pointe qui le porte', () => {
  const square = (r) => [-r, -r, r, -r, r, r, -r, r].map((v) => v * 10);
  const parts = [
    { ring: square(6), h: 710, roof: 'pyramid', rh: 190, wall: null, cover: null },
    { ring: square(4), h: 1500, min: 710, wall: null, cover: null },
  ];
  const { walls } = surveyedPlan(parts, THREE);
  const feet = walls.filter((w) => w.volume === 1).map((w) => Math.min(w.floor ?? w.bottom ?? Infinity));
  assert.ok(feet.length >= 4, `${feet.length} pans`);
  for (const foot of feet) assert.ok(foot <= 52.01, `pied à ${foot} m`);
});
