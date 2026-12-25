import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { ShaderWarmup } from '../src/materials/shaderWarmup.js';

/** Renderer qui note ce qu'on lui demande de compiler, et dans quelle cible. */
function recorder({ shadows = true } = {}) {
  const calls = [];
  let target = null;
  return {
    calls,
    shadowMap: { enabled: shadows },
    info: { programs: [] },
    getRenderTarget: () => target,
    setRenderTarget: (next) => { target = next; },
    compile(scene) {
      const list = [];
      scene.traverse((mesh) => list.push({ mesh, material: mesh.material }));
      calls.push({ list, target });
    },
  };
}

function litScene() {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  scene.add(sun);
  return scene;
}
const mesh = (name, props = {}) => Object.assign(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial()), { name, ...props });

test('avant la première image, seul ce que la scène montre compile ; `hidden` y joint le reste', () => {
  const scene = litScene();
  scene.add(mesh('vu'), mesh('caché', { visible: false }));
  const renderer = recorder();
  const warmup = new ShaderWarmup(THREE);
  warmup.start({ renderer, scene, camera: null });
  warmup.start({ renderer, scene, camera: null, hidden: true });
  assert.deepEqual(renderer.calls.map(({ list }) => list.map((e) => e.mesh.name)), [['vu'], ['vu', 'caché']]);
});

test('les programmes d’ombre compilent dans une cible, à la face que three.js dessine', () => {
  const scene = litScene();
  const depth = new THREE.MeshDepthMaterial();
  const plant = mesh('plante', { castShadow: true, customDepthMaterial: depth });
  plant.material.side = THREE.DoubleSide;
  plant.material.alphaTest = 0.4;
  scene.add(plant, mesh('mur', { castShadow: true }), mesh('toit', { castShadow: true }), mesh('sol'));
  const renderer = recorder();
  const warmup = new ShaderWarmup(THREE);
  warmup.start({ renderer, scene, camera: null });
  const [, shadows] = renderer.calls;
  assert.ok(shadows.target, 'hors de l’écran');
  assert.equal(renderer.getRenderTarget(), null, 'cible rendue');
  assert.equal(shadows.list.length, 2, 'mur et toit partagent leur programme');
  assert.equal(shadows.list[0].material, depth);
  assert.deepEqual([depth.side, depth.alphaTest], [THREE.DoubleSide, 0.4]);
  assert.equal(shadows.list[1].material.side, THREE.BackSide);
  assert.equal(plant.material.type, 'MeshLambertMaterial', 'le maillage garde sa matière');

  const off = recorder({ shadows: false });
  warmup.start({ renderer: off, scene, camera: null });
  assert.equal(off.calls.length, 1, 'sans ombres, rien de plus');
});

test('les porteurs ont la forme du maillage annoncé', () => {
  const material = new THREE.MeshLambertMaterial();
  const [plain, tinted] = new ShaderWarmup(THREE).carriers([{ material, shadow: true }, { material, instanced: true }]);
  assert.ok(plain.castShadow && !plain.isInstancedMesh);
  assert.ok(tinted.isInstancedMesh && tinted.instanceColor && !tinted.castShadow);
});

test('`ready` attend chaque programme lancé', async () => {
  let asked = 0;
  const programs = [{ isReady: () => true }, { isReady: () => ++asked > 2 }];
  await new ShaderWarmup(THREE).ready({ info: { programs } });
  assert.equal(asked, 3);
});
