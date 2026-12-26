/*
 * Le décor préparé : ce qui est mis à plat revient à l'identique, et ce qui ne
 * peut pas l'être se dit au lieu de se perdre.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { packDecor, unpackDecor } from '../src/prepared/decorFile.js';
import { classTable, decodeHeap, encodeHeap, HeapNames } from '../src/prepared/heapCodec.js';
import { drawAgain, drawVisibleBlocks, drawWithin } from '../src/layers/visibleBlocks.js';

class Index { constructor() { this.cells = new Map(); this.cache = new Map(); } size() { return this.cells.size; } }
const classes = classTable({ Index: { proto: Index.prototype, derived: { cache: () => new Map() } } });

/** Une couche comme celles du moteur, neuve. */
function freshLayer() {
  return { group: new THREE.Group(), material: new THREE.MeshBasicMaterial(), list: [], table: new Map([['a', { n: 1 }]]), grid: new Uint8Array(4), index: null, scratch: null };
}
const observe = (layer, record) => new HeapNames({ roots: [['layer', layer]], shared: [['THREE', THREE]], classes, record, skip: new Map([[layer, { scratch: true }]]) });
const carry = (flat) => unpackDecor(packDecor({ key: 'k' }, flat));

function build(layer) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0.1, -0, 1e-30, 1234.5678, 2, 3, 4, 5, -6]), 3));
  geometry.setIndex([0, 1, 2]);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, layer.material);
  mesh.name = 'mur';
  mesh.position.set(1, 2, 3);
  layer.group.add(mesh);
  layer.list.push(mesh, 'texte', undefined, null, Infinity);
  layer.table.get('a').n = 2;
  layer.table.set('b', layer.list);
  layer.grid[2] = 9;
  layer.index = new Index();
  layer.index.cells.set(3, layer.index);
  layer.index.cache.set('perdu', 1);
  layer.scratch = { peint: () => {} };
}

test('une construction se rejoue à l’identique dans un monde neuf', () => {
  const source = freshLayer(), target = freshLayer();
  const observed = observe(source, true);
  build(source);
  const { meta, flat } = carry(encodeHeap(observed, { at: 12 }));
  assert.equal(meta.key, 'k');
  const { group, table } = target;
  const { extra, apply } = decodeHeap(THREE, flat, observe(target, false));
  assert.equal(target.list.length, 0, 'rien ne bouge avant apply');
  apply();

  assert.equal(extra.at, 12);
  assert.equal(target.group, group, 'les objets du monde restent les siens');
  assert.equal(target.table, table);
  const [mesh] = target.list;
  assert.equal(mesh.parent, group);
  assert.equal(group.children[0], mesh);
  assert.equal(mesh.material, target.material, 'la matière est celle du monde qui reçoit');
  assert.deepEqual(mesh.position.toArray(), [1, 2, 3]);
  const [a, b] = [source, target].map(({ list }) => new Uint32Array(list[0].geometry.attributes.position.array.buffer));
  assert.deepEqual(b, a, 'les sommets reviennent au bit près');
  assert.equal(mesh.geometry.attributes.position.count, 3);
  assert.deepEqual(target.list.slice(1), ['texte', undefined, null, Infinity]);
  assert.equal(target.table.get('a').n, 2);
  assert.equal(target.table.get('b'), target.list, 'les références partagées le restent');
  assert.deepEqual([...target.grid], [0, 0, 9, 0]);
  assert.ok(target.index instanceof Index);
  assert.equal(target.index.cells.get(3), target.index);
  assert.equal(target.index.cache.size, 0, 'un accélérateur repart vide');
  assert.equal(target.scratch, null, 'une mémoire de travail n’est pas gardée');
});

test('ce qui ne se transporte pas lève une erreur qui le nomme', () => {
  const refuse = (change, message) => {
    const layer = freshLayer();
    const observed = observe(layer, true);
    change(layer);
    assert.throws(() => encodeHeap(observed, {}), message);
  };
  refuse((l) => l.list.push(() => 1), /function sans nom : .*list/);
  refuse((l) => l.list.push(new (class Autre {})()), /classe inconnue Autre/);
  refuse((l) => { const m = new THREE.Mesh(new THREE.BufferGeometry(), l.material); m.onBeforeRender = () => {}; l.group.add(m); }, /sans nom : .*before/);
  refuse((l) => { const m = new THREE.Mesh(new THREE.BufferGeometry(), l.material); m.matrixAutoUpdate = false; m.matrix.makeTranslation(1, 0, 0); l.group.add(m); }, /matrice sans pose/);
});

test('un nom absent du monde qui reçoit est refusé sans y toucher', () => {
  const source = freshLayer();
  source.other = new THREE.MeshBasicMaterial();
  const observed = observe(source, true);
  source.list.push(source.other);
  const target = freshLayer();
  assert.throws(() => decodeHeap(THREE, encodeHeap(observed, {}), observe(target, false)), /nom inconnu/);
  assert.equal(target.list.length, 0);
});

test('un fichier étranger ou tronqué est refusé', () => {
  const layer = freshLayer();
  const observed = observe(layer, true);
  build(layer);
  const bytes = packDecor({}, encodeHeap(observed, {}));
  assert.throws(() => unpackDecor(new Uint8Array(40)), /n’est pas un décor/);
  assert.throws(() => unpackDecor(bytes.subarray(0, bytes.length - 3)), /tronqué/);
});

test('le tirage par blocs se repose d’après sa recette', () => {
  for (const pose of [(m) => drawVisibleBlocks(THREE, m, { visibleM: 90 }), (m) => drawWithin(THREE, m, 90)]) {
    const mesh = pose(new THREE.Mesh());
    const again = new THREE.Mesh();
    again.userData = structuredClone(mesh.userData);
    drawAgain(THREE, again);
    assert.equal(typeof again.onBeforeShadow, 'function');
    assert.deepEqual(again.userData, mesh.userData);
  }
});
