import test from 'node:test';
import assert from 'node:assert/strict';
import { assignPersonalities } from '../src/layers/buildingLayer.js';
import { personalityLookFor } from '../src/layers/buildingLooks.js';
import { NAMED_BUILDINGS } from '../src/core/namedBuildings.js';

const rect = (x0, z0, x1, z1) => {
  const footprint = [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
  return { footprint, area: (x1 - x0) * (z1 - z0), x: (x0 + x1) / 2, z: (z0 + z1) / 2, minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
};

test('chaque bâtiment tenu à la main a sa personnalité dans le thème', () => {
  for (const b of NAMED_BUILDINGS) assert.ok(personalityLookFor(b.kind), b.id);
});

test('un bâtiment tenu à la main transmet son allure à sa partie contenue', () => {
  const hotel = rect(0, 0, 40, 11);
  const part = rect(0, 0, 10, 11);
  const owners = assignPersonalities([hotel, part], [{ x: 25, z: 5, kind: 'belvedere', named: true }]);
  assert.equal(owners.get(hotel).kind, 'belvedere');
  assert.equal(owners.get(part).kind, 'belvedere');
  assert.equal(owners.get(part).secondary, true);
});

test('un bâtiment tenu à la main prend aussi l’aile qui déborde de son emprise', () => {
  const hotel = rect(0, 0, 40, 11);
  const wing = rect(-6, 1, 2, 10);
  const owners = assignPersonalities([hotel, wing], [{ x: 25, z: 5, kind: 'belvedere', named: true }]);
  assert.equal(owners.get(wing).kind, 'belvedere');
  assert.equal(owners.get(wing).secondary, true);
});

test('une partie désignée par son propre point garde son allure', () => {
  const hotel = rect(0, 0, 40, 11);
  const rotunda = rect(0, 0, 8, 11);
  const owners = assignPersonalities([hotel, rotunda], [
    { x: 25, z: 5, kind: 'belvedere', named: true },
    { x: 4, z: 5, kind: 'belvedereRestaurant', named: true },
  ]);
  assert.equal(owners.get(hotel).kind, 'belvedere');
  assert.equal(owners.get(rotunda).kind, 'belvedereRestaurant');
  assert.ok(!owners.get(rotunda).secondary);
});

test('le point nommé passe avant le point d’intérêt qui tombe dans le même bâtiment', () => {
  const hotel = rect(0, 0, 40, 11);
  const owners = assignPersonalities([hotel], [
    { x: 25, z: 5, kind: 'belvedere', named: true },
    { x: 20, z: 5, kind: 'shop', class: 'cafe' },
  ]);
  assert.equal(owners.get(hotel).kind, 'belvedere');
});
