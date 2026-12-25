import test from 'node:test';
import assert from 'node:assert/strict';
import { movedRoads } from '../src/layers/roadMoves.js';

const route = (x, hauteurs) => ({ halfWidth: 3, path: hauteurs.map((_, i) => ({ x, z: i * 10 })), platform: hauteurs });
const partout = () => true;

test('un réseau inchangé ne déplace rien, dans quelque ordre qu’il soit lu', () => {
  const a = route(0, [1, 2, 3]), b = route(50, [4, 4]);
  assert.deepEqual(movedRoads([a, b], [b, a], partout), []);
});

test('une cote qui bouge rend l’emprise de son seul point', () => {
  assert.deepEqual(movedRoads([route(0, [1, 2, 3])], [route(0, [1, 2.5, 3])], partout),
    [{ minX: -3, maxX: 3, minZ: 7, maxZ: 13 }]);
});

test('une chaussée apparue ou disparue compte, hors du sol connu non', () => {
  assert.equal(movedRoads([], [route(0, [1, 2])], partout).length, 2);
  assert.equal(movedRoads([route(0, [1, 2])], [], partout).length, 2);
  assert.equal(movedRoads([], [route(0, [1, 2])], (x, z) => z < 5).length, 1);
});
