import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { PipelineWarmup } from '../src/materials/pipelineWarmup.js';

/** Renderer factice : programmes prêts à la demande, clôture levée par `gpu.idle`. */
function fake() {
  const gpu = { idle: true, lost: false };
  const materials = new Map();
  const draws = [];
  let target = 'écran';
  const gl = {
    SAMPLES: 1, SYNC_STATUS: 2, SIGNALED: 3, SYNC_GPU_COMMANDS_COMPLETE: 4,
    getContextAttributes: () => ({ antialias: true, stencil: false }),
    getParameter: () => 4,
    fenceSync: () => ({}), flush() {}, deleteSync() {},
    getSyncParameter: () => (gpu.idle ? 3 : 0),
    isContextLost: () => gpu.lost,
  };
  const renderer = {
    outputColorSpace: THREE.SRGBColorSpace,
    shadowMap: { enabled: true, autoUpdate: false, needsUpdate: false },
    properties: { get: (material) => ({ programs: materials.get(material) }) },
    getContext: () => gl,
    getRenderTarget: () => target, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    setRenderTarget: (next) => { target = next; },
    compile() {},
    render(stage, camera) {
      draws.push({ probe: stage.children.at(-1), lights: stage.children.slice(0, -1), target, layers: camera.layers.mask });
    },
  };
  const compiled = (material, ready = true) => {
    const program = { ready, isReady: () => program.ready };
    materials.set(material, new Map([['clé', program]]));
    return program;
  };
  return { renderer, draws, gpu, compiled, forget: (material) => materials.delete(material) };
}

const box = (material, props = {}) => Object.assign(new THREE.Mesh(new THREE.BoxGeometry(), material), props);
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const noShadow = () => null;
const setup = () => ({ ...fake(), scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), warmup: new PipelineWarmup(THREE) });

test('un dessin par matière et disposition, hors de l’écran, sans toucher aux maillages', async () => {
  const { renderer, draws, compiled, scene, camera, warmup } = setup();
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  scene.add(sun);
  const [a, b] = [new THREE.MeshLambertMaterial(), new THREE.MeshLambertMaterial()];
  compiled(a); compiled(b);
  const tinted = box(a);
  tinted.geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(72), 3, true));
  const meshes = [box(a), box(a), tinted, box(b)];
  warmup.note(meshes, noShadow);
  await warmup.run({ renderer, scene, camera });
  assert.equal(draws.length, 3);
  for (const { probe, target, lights } of draws) {
    assert.ok(target.isWebGLRenderTarget && target.width === 1);
    assert.ok(!meshes.includes(probe) && probe.geometry.attributes.position.count === 3);
    assert.ok(lights.length === 1 && lights[0] !== sun, 'la carte d’ombre du soleil reste intacte');
  }
  assert.equal(draws[1].probe.geometry.attributes.color.normalized, true);
  assert.equal(renderer.getRenderTarget(), 'écran');
  assert.deepEqual([renderer.shadowMap.autoUpdate, renderer.shadowMap.needsUpdate], [false, false]);
  assert.equal(sun.parent, scene);

  warmup.note(meshes, noShadow);
  await warmup.run({ renderer, scene, camera });
  assert.equal(draws.length, 3, 'jamais deux fois');
});

test('une seule instance et plusieurs ne partagent pas leur pipeline', async () => {
  const { renderer, draws, compiled, scene, camera, warmup } = setup();
  const material = new THREE.MeshLambertMaterial();
  compiled(material);
  warmup.note([1, 2, 50].map((n) => new THREE.InstancedMesh(new THREE.BoxGeometry(), material, n)), noShadow);
  await warmup.run({ renderer, scene, camera });
  assert.deepEqual(draws.map(({ probe }) => probe.instanceMatrix.count), [1, 2]);
});

test('un programme en compilation attend son tour, une matière libérée s’oublie', async () => {
  const { renderer, draws, compiled, forget, scene, camera, warmup } = setup();
  const [slow, ready, gone] = [0, 0, 0].map(() => new THREE.MeshLambertMaterial());
  const program = compiled(slow, false);
  compiled(ready); compiled(gone);
  warmup.note([box(slow), box(gone), box(ready)], noShadow);
  forget(gone);
  const running = warmup.run({ renderer, scene, camera });
  await settle();
  assert.deepEqual(draws.map(({ probe }) => probe.material), [ready]);
  program.ready = true;
  await running;
  assert.deepEqual(draws.map(({ probe }) => probe.material), [ready, slow]);
});

test('un dessin attend que le GPU ait fini le précédent, avec les calques du départ', async () => {
  const { renderer, draws, gpu, compiled, scene, camera, warmup } = setup();
  const materials = [0, 0].map(() => new THREE.MeshLambertMaterial());
  materials.forEach((material) => compiled(material));
  gpu.idle = false;
  warmup.note(materials.map((material) => box(material)), noShadow);
  const running = warmup.run({ renderer, scene, camera });
  camera.layers.set(5);
  await settle();
  assert.equal(draws.length, 1);
  gpu.idle = true;
  await running;
  assert.deepEqual(draws.map(({ layers }) => layers), [1, 1]);
});

test('`stop` et la perte du contexte mettent fin aux dessins', async () => {
  for (const end of [({ warmup }) => warmup.stop(), ({ gpu }) => { gpu.lost = true; }]) {
    const world = setup();
    const { renderer, draws, gpu, compiled, scene, camera, warmup } = world;
    const materials = [0, 0].map(() => new THREE.MeshLambertMaterial());
    materials.forEach((material) => compiled(material));
    gpu.idle = false;
    warmup.note(materials.map((material) => box(material)), noShadow);
    const running = warmup.run({ renderer, scene, camera });
    end(world);
    gpu.idle = true;
    await running;
    assert.equal(draws.length, 1);
  }
});
