import test from 'node:test';
import assert from 'node:assert/strict';
import { FurnitureLayer } from '../src/layers/furnitureLayer.js';
import { appendParcelBoundary, holdsPitch } from '../src/layers/furniture/parcels.js';
import { boundaryFurnitureFor, pointInEdges, pointInRing, ringEdgesNear } from '../src/layers/furniturePlacement.js';
import { testFrame } from './testFrame.mjs';
import { FabricIndex } from '../src/layers/settlement.js';

/** Un pré carré de 200 m, contour posé en muret ; `woodAt` et `inBuiltUp` disent ce qui l'entoure. */
function wallAround({ woodAt = () => 0, inBuiltUp = null } = {}) {
  const layer = Object.create(FurnitureLayer.prototype);
  layer.bubble = { frame: testFrame };
  layer.groundClass = { woodAt };
  layer._infraIndex = null;
  const walls = [];
  layer._appendDryStoneWall = (buffer, path) => walls.push(path);
  const corners = [[0, 0], [200, 0], [200, 200], [0, 200], [0, 0]];
  const ring = corners.map(([x, z]) => {
    const { lng, lat } = testFrame.toLngLat(x, z);
    return [lng, lat];
  });
  appendParcelBoundary(layer, { dryStoneWall: null }, [], 'dryStoneWall', ring, null, () => 0, inBuiltUp);
  return walls;
}

test('un contour de parcelle ne se bâtit pas contre un bois ni contre le village', () => {
  const all = wallAround().flat();
  assert.ok(all.length > 0);
  assert.ok(all.some((p) => p.z < 1), 'le côté nord est bâti en rase campagne');

  // Un bois au nord du pré : ce côté-là n'a pas de muret, les autres en gardent.
  const wooded = wallAround({ woodAt: (x, z) => (z < 0 ? 1 : 0) }).flat();
  assert.ok(wooded.length > 0);
  assert.ok(!wooded.some((p) => p.z < 1 && p.x > 20 && p.x < 180), 'pas de muret le long du bois');

  // Le village à l'est : même chose.
  const village = wallAround({ inBuiltUp: (x) => x > 200 }).flat();
  assert.ok(!village.some((p) => p.x > 199 && p.z > 20 && p.z < 180), 'pas de muret contre le village');
  assert.ok(village.some((p) => p.x < 1), 'le côté ouest reste clos');
});

test('le rocher et l’éboulis ne reçoivent pas de muret, quelle que soit la pente', () => {
  for (const subclass of ['bare_rock', 'scree', undefined]) {
    assert.equal(boundaryFurnitureFor({ class: 'rock', subclass }, { steepness: 1.2 }), null);
  }
});

test('un stade du catalogue ne se pose que dans une emprise libre qui tient son terrain', () => {
  // Les arènes des Saintes-Maries : une emprise ronde de 66 m, classée `stadium`.
  const arene = Array.from({ length: 32 }, (_, i) => ({ x: 33 * Math.cos(i * Math.PI / 16), z: 33 * Math.sin(i * Math.PI / 16) }));
  const stade = [{ x: -65, z: -45 }, { x: 65, z: -45 }, { x: 65, z: 45 }, { x: -65, z: 45 }];
  const centre = { x: 0, z: 0 };
  assert.equal(holdsPitch(arene, centre), false);
  assert.equal(holdsPitch(stade, centre), true);
  // Une emprise assez grande, mais occupée par un bâtiment relevé : c'est lui le stade.
  const salle = new FabricIndex([{ x: 20, z: 10, ring: [{ x: 10, z: 0 }, { x: 30, z: 0 }, { x: 30, z: 20 }, { x: 10, z: 20 }] }]);
  assert.equal(holdsPitch(stade, centre, salle), false);
  const voisin = new FabricIndex([{ x: 120, z: 0, ring: [{ x: 110, z: -10 }, { x: 130, z: -10 }, { x: 130, z: 10 }, { x: 110, z: 10 }] }]);
  assert.equal(holdsPitch(stade, centre, voisin), true);
});

test("les arêtes triées d'un rang répondent comme l'anneau entier", () => {
  let seed = 7;
  const draw = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let inside = 0;
  for (let n = 0; n < 400; n++) {
    // Sommets sur une grille de 5 m : rangs et arêtes partagent souvent un même z.
    const ring = Array.from({ length: 3 + Math.floor(draw() * 30) }, () => ({
      x: Math.round(draw() * 40) * 5 - 100, z: Math.round(draw() * 40) * 5 - 100,
    }));
    const [x0, z0] = [Math.round(draw() * 40) * 5 - 100, Math.round(draw() * 40) * 5 - 100];
    const angle = n % 3 === 0 ? 0 : draw() * Math.PI * 2;
    const points = Array.from({ length: 30 }, (_, i) => ({ x: x0 + Math.cos(angle) * i * 3, z: z0 + Math.sin(angle) * i * 3 }));
    const edges = ringEdgesNear(ring, points);
    for (const p of points) {
      const expected = pointInRing(ring, p.x, p.z);
      inside += expected;
      assert.equal(pointInEdges(edges, p.x, p.z), expected);
    }
  }
  assert.ok(inside > 1000, `${inside} points dedans`);
});
