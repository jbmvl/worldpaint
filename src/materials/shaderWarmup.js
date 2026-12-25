/*
 * shaderWarmup — compile les shaders avant l'image qui les emploie, et d'abord
 * ceux qu'elle montre. Le processus GPU les compile l'un après l'autre : un
 * programme invisible lancé trop tôt retarde la première image d'autant.
 *
 * Un programme ne dépend que de la matière et de la forme de son maillage
 * (instancié, teinté, porteur d'ombre) : des porteurs d'un sommet, jamais
 * ajoutés à la scène ni envoyés au GPU, suffisent à demander ceux d'un décor
 * qui n'est pas encore bâti.
 */

import { PipelineWarmup } from './pipelineWarmup.js';

/**
 * @typedef {Object} ShaderSample
 * @property {Object} material
 * @property {boolean} [instanced] Porté par un `InstancedMesh`, aux instances teintées.
 * @property {boolean} [shadow] Projette une ombre.
 * @property {Object} [depthMaterial] Son `customDepthMaterial`, s'il en a un.
 */

/** Attente entre deux questions au GPU, en millisecondes. */
const POLL_MS = 5;

export class ShaderWarmup {
  constructor(THREE) {
    this.THREE = THREE;
    /** Doubles des matières d'ombre internes à three.js : ils retiennent leurs programmes. */
    this._shadowMaterials = new Map();
    /** Premiers dessins faits d'avance, jusqu'à la première image. */
    this.pipelines = new PipelineWarmup(THREE);
    this.disposed = false;
  }

  /** Porteurs d'un sommet, un par échantillon. @param {ShaderSample[]} samples */
  carriers(samples) {
    const { THREE } = this;
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(3, 3));
    }
    return samples.map(({ material, instanced, shadow, depthMaterial }) => {
      const mesh = instanced ? new THREE.InstancedMesh(geometry, material, 1) : new THREE.Mesh(geometry, material);
      if (instanced) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
      mesh.castShadow = !!(shadow || depthMaterial);
      mesh.customDepthMaterial = depthMaterial;
      return mesh;
    });
  }

  /**
   * Lance la compilation de ce que montre `scene`, sans attendre.
   * @param {Object} options
   * @param {Object[]} [options.extra] Maillages hors de la scène (voir `carriers`).
   * @param {boolean} [options.hidden] Avec ce que la scène cache encore.
   */
  start({ renderer, scene, camera, extra = [], hidden = false }) {
    const meshes = [...extra];
    let shadows = false;
    const visit = (object) => {
      if (object.isLight) shadows ||= object.visible && object.castShadow;
      else if (object.material) meshes.push(object);
    };
    if (hidden) scene.traverse(visit);
    else scene.traverseVisible(visit);
    renderer.compile(listed(meshes), camera, scene);
    const shaded = renderer.shadowMap.enabled && shadows;
    if (shaded) this._startShadows(renderer, scene, camera, meshes);
    if (hidden) return;
    this.pipelines.note(meshes.slice(extra.length), (mesh) => (shaded && mesh.castShadow ? mesh.customDepthMaterial ?? this._shadowMaterial(mesh) : null));
    this.pipelines.run({ renderer, scene, camera });
  }

  /** Programmes de la passe d'ombre, que `renderer.compile` ne connaît pas. */
  _startShadows(renderer, scene, camera, meshes) {
    const { THREE } = this;
    const casters = new Map();
    for (const mesh of meshes) {
      if (!mesh.castShadow || Array.isArray(mesh.material)) continue;
      const depth = mesh.customDepthMaterial ?? this._shadowMaterial(mesh);
      if (!depth || casters.has(depth)) continue;
      if (mesh.customDepthMaterial) {
        // Ce que la passe d'ombre règle elle-même avant de dessiner.
        depth.side = shadowSideOf(THREE, mesh.material);
        depth.alphaTest = mesh.material.alphaTest;
      }
      casters.set(depth, Object.create(mesh, { material: { value: depth } }));
    }
    if (!casters.size) return;
    // La passe d'ombre dessine dans une cible et sans brouillard : deux réglages dont dépend le programme.
    const target = new THREE.WebGLRenderTarget(1, 1);
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.compile(listed([...casters.values()]), camera, { traverseVisible: (visit) => scene.traverseVisible(visit) });
    renderer.setRenderTarget(previous);
    target.dispose();
  }

  /** Matière d'ombre par défaut de `mesh` ; aucune s'il est percé, three.js en fait alors une copie à lui. */
  _shadowMaterial(mesh) {
    const { THREE } = this;
    if (mesh.material.alphaTest > 0) return null;
    const side = shadowSideOf(THREE, mesh.material);
    const key = `${side}:${!!mesh.isInstancedMesh}:${!!mesh.instanceColor}`;
    if (!this._shadowMaterials.has(key)) this._shadowMaterials.set(key, new THREE.MeshDepthMaterial({ side }));
    return this._shadowMaterials.get(key);
  }

  /**
   * Se résout quand tout programme lancé est prêt : l'employer ne bloque plus.
   * Un programme libéré entre-temps (décor rebâti, objet démonté) ne se dirait
   * jamais prêt : on n'attend que ceux que le renderer tient encore, et plus
   * rien si le monde est démonté ou le contexte perdu.
   */
  async ready(renderer) {
    let waiting = [...(renderer.info.programs ?? [])];
    while (!this.disposed && !renderer.getContext?.().isContextLost()) {
      // Relu à chaque tour : three.js remplace la liste quand il reprend un contexte.
      const held = new Set(renderer.info.programs);
      waiting = waiting.filter((program) => held.has(program));
      const next = waiting.findIndex((program) => !program.isReady());
      if (next < 0) break;
      waiting.splice(0, next);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    // La première image dessine elle-même ce qui reste : l'attendre l'allongerait.
    this.pipelines.stop();
  }

  dispose() {
    this.disposed = true;
    this.pipelines.stop();
    for (const material of this._shadowMaterials.values()) material.dispose();
    this._shadowMaterials.clear();
  }
}

/** Ce que `renderer.compile` attend d'une scène : un parcours, sans lumières à elle. */
const listed = (meshes) => ({ traverse: (visit) => meshes.forEach(visit), traverseVisible() {} });

/** Face que three.js dessine dans la carte d'ombre (`WebGLShadowMap`). */
function shadowSideOf(THREE, { side, shadowSide }) {
  if (shadowSide != null) return shadowSide;
  return side === THREE.DoubleSide ? THREE.DoubleSide : side === THREE.BackSide ? THREE.FrontSide : THREE.BackSide;
}
