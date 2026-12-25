import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ShadowCasters } from '../src/environment/shadowCasters.js';
import { drawVisibleBlocks, setBlocks } from '../src/layers/visibleBlocks.js';

/** Suite reproductible dans [0, 1[. */
function noise(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function observer(random) {
  const camera = new THREE.PerspectiveCamera(25 + random() * 50, 393 / 852, 0.5, 20000);
  camera.position.set((random() - 0.5) * 300, 5 + random() * 60, (random() - 0.5) * 300);
  camera.rotation.set((random() - 0.7) * 1.4, random() * 7, 0, 'YXZ');
  if (random() > 0.5) camera.setViewOffset(393, 852, 60, -140, 393, 852);
  camera.updateMatrixWorld();
  return camera;
}

/** Le soleil du décor : boîte de 220 m, à 45 m devant la caméra. */
function sunFor(camera, random) {
  const sun = new THREE.DirectionalLight();
  const box = sun.shadow.camera;
  [box.left, box.right, box.top, box.bottom, box.near, box.far] = [-110, 110, 110, -110, 10, 1600];
  box.updateProjectionMatrix();
  const ahead = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize().multiplyScalar(45).add(camera.position);
  const azimuth = random() * 7;
  const height = 0.05 + random() * 1.5;
  sun.target.position.copy(ahead);
  sun.position.set(Math.cos(azimuth) * Math.cos(height), Math.sin(height), Math.sin(azimuth) * Math.cos(height)).multiplyScalar(800).add(ahead);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  return sun;
}

function fieldFor(camera, sun) {
  const casters = new ShadowCasters(THREE);
  casters.attach(sun.shadow);
  casters.camera = camera;
  sun.shadow.updateMatrices(sun);
  return { casters, field: sun.shadow.getFrustum() };
}

test('tout projeteur dont l’ombre tombe dans l’image est gardé', () => {
  const random = noise(7);
  let seen = 0;
  for (let i = 0; i < 300; i++) {
    const camera = observer(random);
    const sun = sunFor(camera, random);
    const { field } = fieldFor(camera, sun);
    const light = sun.shadow.camera;
    const toLight = new THREE.Vector3().setFromMatrixColumn(light.matrixWorld, 2);
    for (let k = 0; k < 40; k++) {
      // Un point de l'image, puis un projeteur plus haut sur son rayon de soleil.
      const lit = new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, -0.5).applyMatrix4(camera.projectionMatrixInverse)
        .setLength(1 + random() * 250).applyMatrix4(camera.matrixWorld);
      const inMap = lit.clone().project(light);
      if (Math.hypot(inMap.x, inMap.y) > 1 || Math.abs(inMap.z) > 1) continue;
      const depth = (inMap.z + 1) / 2 * (light.far - light.near);
      const center = lit.clone().addScaledVector(toLight, random() * depth);
      assert.ok(field.intersectsSphere(new THREE.Sphere(center, 0.01)), `caméra ${i}, point ${k}`);
      seen++;
    }
  }
  assert.ok(seen > 3000, `${seen} points éprouvés`);
});

test('écran étroit : l’essentiel de la boîte d’ombre est écarté', () => {
  const random = noise(3);
  let kept = 0;
  let total = 0;
  for (let i = 0; i < 100; i++) {
    const camera = new THREE.PerspectiveCamera(55, 393 / 852, 0.5, 20000);
    camera.position.y = 3;
    camera.rotation.set(-0.08, random() * 7, 0, 'YXZ');
    camera.updateMatrixWorld();
    const sun = sunFor(camera, () => 0.5);
    const { field } = fieldFor(camera, sun);
    for (let k = 0; k < 100; k++) {
      const center = sun.target.position.clone().add(new THREE.Vector3((random() - 0.5) * 220, 0, (random() - 0.5) * 220));
      total++;
      if (field.intersectsSphere(new THREE.Sphere(center, 5))) kept++;
    }
  }
  assert.ok(kept / total < 0.5, `${kept} gardés sur ${total}`);
});

test('une carte gardée couvre la caméra jusqu’à la marge, pas au-delà', () => {
  const camera = observer(noise(5));
  const { casters } = fieldFor(camera, sunFor(camera, noise(5)));
  assert.ok(casters.covers(camera));
  camera.position.x += 2;
  camera.rotation.y += 0.05;
  assert.ok(casters.covers(camera), 'le pas d’une image');
  camera.rotation.y += 0.4;
  assert.equal(casters.covers(camera), false, 'un plan qui saute');
});

test('sans caméra en perspective, la boîte entière est dessinée', () => {
  const camera = observer(noise(9));
  const sun = sunFor(camera, noise(9));
  const box = sun.shadow.getFrustum();
  assert.equal(fieldFor(null, sun).field, box);
  assert.equal(sun.shadow.camera.userData.casterPlanes, null);
});

test('le tirage par blocs lit les mêmes plans, dans le repère du maillage', () => {
  const camera = new THREE.PerspectiveCamera(55, 393 / 852, 0.5, 20000);
  camera.updateMatrixWorld();
  const sun = sunFor(camera, () => 0.5);
  fieldFor(camera, sun);
  const geometry = new THREE.BufferGeometry();
  // Un bloc derrière la caméra, un devant ; le maillage est décalé de 1 km.
  setBlocks(geometry, { starts: [0, 9000, 18000], boxes: new Float32Array([1000, -1, 40, 1001, 0, 41, 1000, -1, -41, 1001, 0, -40]) });
  const mesh = drawVisibleBlocks(THREE, new THREE.Mesh(geometry));
  mesh.position.x = -1000;
  mesh.updateMatrixWorld();
  mesh.onBeforeShadow({ isWebGLRenderer: true }, mesh, camera, sun.shadow.camera, geometry, mesh.material);
  assert.deepEqual([geometry.drawRange.start, geometry.drawRange.count], [9000, 9000]);
});
