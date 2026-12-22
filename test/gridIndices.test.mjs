/* L'index partagé des tuiles : une seule copie par finesse, rendue avec sa dernière géométrie. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GridIndices, gridIndexArray } from '../src/terrain/gridIndices.js';

function tile(indices, n) {
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices.take(n));
  return geometry;
}

test('deux tuiles de même finesse partagent un seul index', () => {
  const indices = new GridIndices(THREE);
  const a = tile(indices, 4), b = tile(indices, 4), c = tile(indices, 8);
  assert.equal(a.index, b.index);
  assert.notEqual(a.index, c.index);
  assert.equal(a.index.count, 4 * 4 * 6);
});

test('une géométrie détruite n’emporte pas l’index que d’autres affichent encore', () => {
  const indices = new GridIndices(THREE);
  const a = tile(indices, 4), b = tile(indices, 4);
  const shared = a.index;
  // three libère l'index que la géométrie porte au moment de `dispose`.
  const freed = [];
  for (const geometry of [a, b]) geometry.addEventListener('dispose', () => freed.push(geometry.index));
  indices.release(a, 4); a.dispose();
  assert.deepEqual(freed, [null]);
  assert.equal(b.index, shared);
  indices.release(b, 4); b.dispose();
  assert.equal(freed[1], shared, 'la dernière emporte l’index');
  assert.notEqual(tile(indices, 4).index, shared, 'le suivant repart d’un index neuf');
});

test('rendre deux fois la même géométrie ne compte qu’une fois', () => {
  const indices = new GridIndices(THREE);
  const a = tile(indices, 4), b = tile(indices, 4);
  indices.release(a, 4); indices.release(a, 4);
  assert.ok(b.index);
  assert.equal(tile(indices, 4).index, b.index);
});

test('l’index passe sur 32 bits quand la maille dépasse 65 535 sommets', () => {
  assert.ok(gridIndexArray(192) instanceof Uint16Array);
  const wide = gridIndexArray(256);
  assert.ok(wide instanceof Uint32Array);
  assert.equal(wide[wide.length - 1], 257 * 257 - 1);
});
