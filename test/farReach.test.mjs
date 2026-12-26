/*
 * Le lointain allégé (`FAR_VISIBLE_M`) : ce qu'une relève ajoute ou retire doit
 * toujours être au-delà de ce que la caméra voit, et l'enfouissement complet.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { DECOR_STABLE_RADIUS_M, FAR_VISIBLE_M, decorStepFor, farReach } from '../src/core/decorReach.js';
import { createLocalFrame } from '../src/core/tileMath.js';
import { createFarSink, FAR_SINK_ATTRIBUTE, installFarSink, setFarSink } from '../src/materials/farSink.js';
import { FAR_SUNK_ITEMS } from '../src/layers/furniture/catalog.js';
import { CellMeshes } from '../src/layers/cellMeshes.js';
import { LotMeshes } from '../src/layers/lotMeshes.js';
import { GardenLayer } from '../src/layers/gardenLayer.js';

const families = Object.keys(FAR_VISIBLE_M);

test('une famille est bâtie au-delà de sa distance visible, pas de relève compris', () => {
  for (const reachMeters of [150, 220, 375, undefined]) {
    const reach = Math.min(DECOR_STABLE_RADIUS_M, reachMeters ?? Infinity);
    for (const family of families) {
      const built = farReach(family, { reachMeters });
      assert.ok(built <= reach);
      assert.ok(built === reach || built > FAR_VISIBLE_M[family] + decorStepFor(reach), `${family} à ${reachMeters}`);
    }
  }
});

test('les jardins trouvent l’emprise des rues partout où ils posent une clôture', () => {
  assert.ok(FAR_VISIBLE_M.streets >= FAR_VISIBLE_M.gardens);
});

test('la descente s’achève à la distance visible et enfouit la forme entière', () => {
  for (const family of families) assert.equal(createFarSink(family).uFarSink.value[1], FAR_VISIBLE_M[family]);
  const box = new THREE.BoxGeometry(1, 2, 1);
  box.translate(0, 1, 0);
  setFarSink(THREE, box);
  assert.ok(box.attributes[FAR_SINK_ATTRIBUTE].array.every((depth) => depth > 2));
});

test('le programme garde les points d’ancrage que la descente remplace', () => {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader };
  installFarSink(shader, createFarSink('smallItems'), { perVertex: true });
  assert.match(shader.vertexShader, /uniform vec3 uFarSink/);
  assert.match(shader.vertexShader, /mvPosition\.xyz -= viewMatrix\[1\]/);
});

test('un panneau ni un poteau ne s’enfonce', () => {
  for (const item of FAR_SUNK_ITEMS) assert.doesNotMatch(item, /^sign|pole|post|lamp/i);
});

test('un lot bâti au loin est complet : la clôture d’un jardin ne dépend pas de la distance', () => {
  const bubble = {
    decorReachMeters: 375, verticalScale: 1, surfaceElevationAtLocal: () => 0,
    frame: createLocalFrame(2.35, 48.85, 15),
  };
  const layer = new GardenLayer({ THREE, scene: new THREE.Group(), bubble });
  const fences = [];
  const append = layer._appendGarden.bind(layer);
  layer._appendGarden = (buffer, trees, house, margin) => {
    const before = buffer.positions.length;
    append(buffer, trees, house, margin);
    fences.push({ x: house.x, laid: buffer.positions.length > before });
  };
  const houses = [];
  for (let x = 40; x < 370; x += 40) houses.push({ x, z: 0, box: { cx: x, cz: 0, angle: 0, long: 5, short: 5 } });
  layer.rebuild(houses, { x: 0, z: 0 });
  assert.ok(fences.some(({ x }) => x > farReach('gardens', bubble)));
  assert.ok(fences.every(({ laid }) => laid));
});

test('au-delà de sa distance visible, un bloc ou une case ne se dessine ni à l’image ni dans l’ombre', () => {
  // Trois bandes de triangles, à 0, 200 et 400 m.
  const strip = () => {
    const positions = [];
    for (const x of [0, 200, 400]) for (let i = 0; i < 800; i++) positions.push(x, 0, 0, x + 4, 0, 0, x, 3, 4);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setIndex([...Array(positions.length / 3).keys()]);
    return geometry;
  };
  const viewer = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
  const renderer = { isWebGLRenderer: true, info: { update() {} }, getContext: () => ({ drawElements() {} }) };
  const drawn = (mesh, eyeX, shadow) => {
    viewer.position.set(eyeX, 2, 60);
    viewer.lookAt(200, 0, 0);
    viewer.updateMatrixWorld(true);
    // Un champ d'ombre qui voit tout : seule la distance trie.
    const sun = { userData: { casterPlanes: [] } };
    const { geometry, material } = mesh;
    if (shadow) mesh.onBeforeShadow(renderer, mesh, viewer, sun, geometry, material);
    else mesh.onBeforeRender(renderer, null, viewer, geometry, material);
    const { start, count } = geometry.drawRange;
    if (shadow) mesh.onAfterShadow(renderer, mesh, viewer, sun, geometry, material);
    else mesh.onAfterRender(renderer, null, viewer, geometry, material);
    return count < 0 ? null : [start, count];
  };
  const blocks = new LotMeshes({ THREE, parent: new THREE.Group(), material: new THREE.MeshLambertMaterial(), name: 'essai', visibleM: 110 });
  blocks.put(strip());
  assert.deepEqual(drawn(blocks.meshes[0], 0, true), [0, 2400]);
  assert.deepEqual(drawn(blocks.meshes[0], 400, true), [4800, 2400], 'le même bloc, bâti une fois, paraît quand on approche');
  assert.equal(drawn(blocks.meshes[0], 900, true), null);

  const cells = new CellMeshes({ THREE, scene: new THREE.Group(), material: new THREE.MeshLambertMaterial(), name: 'essai', visibleM: 110 });
  cells.set(strip());
  for (const shadow of [false, true]) {
    const seen = cells.group.children.map((mesh) => drawn(mesh, 400, shadow));
    assert.equal(seen.filter(Boolean).length, 1);
    assert.equal(cells.group.children.reduce((sum, mesh) => sum + mesh.geometry.drawRange.count, 0), 7200, 'la plage est rendue');
  }
});
