/*
 * pipelineWarmup — un shader compilé ne suffit pas : à son premier dessin, le
 * GPU fabrique encore l'état de pipeline, propre au programme, à la disposition
 * des sommets et au format de la cible. Sur Metal, 20 à 60 ms chacun, et la
 * première image les paie tous à la suite.
 *
 * On dessine donc d'avance, dans une cible d'un pixel au format du canevas, un
 * triangle réduit à un point par programme prêt et par disposition, tant que le
 * montage laisse le GPU libre. Rien ne touche l'écran, ni les maillages du
 * décor : le triangle a ses tampons à lui.
 */

/** Attente entre deux questions au GPU, en millisecondes. */
const POLL_MS = 5;

const EMPTY = { traverse() {}, traverseVisible() {} };

export class PipelineWarmup {
  constructor(THREE) {
    this.THREE = THREE;
    /** Ce qui reste à dessiner, par matière et disposition. */
    this.pending = new Map();
    this._done = new Set();
    this._running = false;
    this._stopped = false;
    this._camera = new THREE.PerspectiveCamera();
    this._target = null;
    /** Doubles des lumières à ombre. */
    this._lights = new Map();
    this._stage = new THREE.Scene();
    this._stage.matrixWorldAutoUpdate = false;
  }

  /**
   * Retient ce que ces maillages demanderont au GPU.
   * @param {Object[]} meshes
   * @param {(mesh: Object) => Object | null} depthOf Matière d'ombre du maillage, `null` s'il n'en projette pas.
   */
  note(meshes, depthOf) {
    if (this._stopped) return;
    for (const mesh of meshes) {
      if (!mesh.isMesh || Array.isArray(mesh.material) || !this._layoutOf(mesh.geometry)) continue;
      const depth = depthOf(mesh);
      const form = mesh.isInstancedMesh ? `${copiesOf(mesh)}${mesh.instanceColor ? 't' : ''}` : '';
      const key = [mesh.material.uuid, depth?.uuid, this._layoutOf(mesh.geometry), form, mesh.receiveShadow].join('|');
      if (!this._done.has(key) && !this.pending.has(key)) this.pending.set(key, { probe: this._probe(mesh, depth), depth });
    }
  }

  /** Disposition des sommets, telle que le pipeline la fige ; vide si le GPU a déjà pris les tampons. */
  _layoutOf(geometry) {
    const attributes = Object.entries(geometry.attributes).map(([name, a]) => [name, a, a.isInterleavedBufferAttribute ? a.data : a]);
    if (attributes.some(([, , { array }]) => !array)) return '';
    return attributes.map(([name, a, { array, stride = 0 }]) => (
      `${name}:${array.constructor.name}:${a.itemSize}:${a.normalized}:${stride}:${a.offset ?? 0}`)).join();
  }

  /**
   * Dessine en tâche de fond ce qui est retenu, jusqu'à `stop`. Un dessin à la
   * fois, le suivant quand le GPU a fini : une file pleine bloquerait le fil
   * principal à sa première question.
   */
  async run({ renderer, scene, camera }) {
    if (this._running || this._stopped || !this.pending.size) return;
    this._running = true;
    // L'application change ces calques entre deux images.
    const layers = camera.layers.mask;
    const gl = renderer.getContext();
    try {
      while (this.pending.size && !gl.isContextLost()) {
        const drawn = this._drawNext(renderer, scene, layers);
        const fence = drawn ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
        if (fence) gl.flush();
        do await new Promise((resolve) => setTimeout(resolve, fence ? 0 : POLL_MS));
        while (fence && !gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED);
        gl.deleteSync(fence);
      }
    } catch (error) {
      // Simple avance : sans elle, la première image fait ce travail.
      this.stop();
      console.warn('[worldpaint] dessins d’avance interrompus', error);
    } finally {
      this._running = false;
    }
  }

  /** Oublie ce qui reste et rend au GPU ce qui servait aux dessins. */
  stop() {
    this._stopped = true;
    this.pending.clear();
    this._target?.dispose();
    this._target = null;
    for (const light of this._lights.values()) light.dispose();
    this._lights.clear();
  }

  /** Dessine la première entrée dont les programmes sont prêts. @returns {boolean} */
  _drawNext(renderer, scene, layers) {
    for (const [key, { probe, depth }] of this.pending) {
      const programs = [probe.material, depth].filter(Boolean).map((material) => renderer.properties.get(material).programs);
      // Matière libérée depuis : la dessiner la compilerait à nouveau, en bloquant.
      if (programs.some((held) => !held?.size)) { this.pending.delete(key); continue; }
      if (!programs.every((held) => [...held.values()].every((program) => program.isReady()))) continue;
      this.pending.delete(key);
      this._done.add(key);
      this._draw(renderer, scene, layers, probe);
      return true;
    }
    return false;
  }

  _draw(renderer, scene, layers, probe) {
    const stage = this._stage;
    stage.fog = scene.fog;
    stage.environment = scene.environment;
    // Enfants posés sans parenté : les lumières restent à leur scène.
    stage.children = [];
    scene.traverseVisible((object) => { if (object.isLight) stage.children.push(object.castShadow ? this._standIn(object) : object); });
    this._camera.layers.mask = layers;
    // La passe d'ombre choisit son programme d'après les lumières déjà comptées.
    renderer.compile(EMPTY, this._camera, stage);
    probe.layers.mask = layers;
    stage.children.push(probe);

    const { shadowMap } = renderer;
    const { autoUpdate, needsUpdate } = shadowMap;
    const previous = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), level = renderer.getActiveMipmapLevel();
    shadowMap.needsUpdate = true;
    renderer.setRenderTarget(this._canvasTarget(renderer));
    try {
      renderer.render(stage, this._camera);
    } finally {
      renderer.setRenderTarget(previous, face, level);
      shadowMap.autoUpdate = autoUpdate;
      shadowMap.needsUpdate = needsUpdate;
      stage.children = [];
      probe.geometry.dispose();
      if (probe.isInstancedMesh) probe.dispose();
    }
  }

  /** Double d'une lumière à ombre : sa carte, d'un pixel, a le format de la vraie sans y toucher. */
  _standIn(light) {
    let double = this._lights.get(light);
    if (!double) {
      double = light.clone(false);
      double.shadow.mapSize.set(1, 1);
      double.shadow.autoUpdate = true;
      this._lights.set(light, double);
    }
    return double;
  }

  /** Triangle réduit à un point, de la matière et de la disposition de `mesh`. */
  _probe(mesh, depth) {
    const { THREE } = this;
    const geometry = new THREE.BufferGeometry();
    const buffers = new Map();
    for (const [name, a] of Object.entries(mesh.geometry.attributes)) {
      if (a.isInterleavedBufferAttribute) {
        if (!buffers.has(a.data)) buffers.set(a.data, new THREE.InterleavedBuffer(new a.data.array.constructor(3 * a.data.stride), a.data.stride));
        geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffers.get(a.data), a.itemSize, a.offset, a.normalized));
      } else {
        const Attribute = a.isInstancedBufferAttribute ? THREE.InstancedBufferAttribute : THREE.BufferAttribute;
        const copy = new Attribute(new a.array.constructor(3 * a.itemSize), a.itemSize, a.normalized);
        copy.gpuType = a.gpuType;
        geometry.setAttribute(name, copy);
      }
    }
    const probe = mesh.isInstancedMesh ? new THREE.InstancedMesh(geometry, mesh.material, copiesOf(mesh)) : new THREE.Mesh(geometry, mesh.material);
    if (mesh.instanceColor) probe.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * copiesOf(mesh)), 3);
    probe.castShadow = !!depth;
    probe.receiveShadow = mesh.receiveShadow;
    probe.customDepthMaterial = mesh.customDepthMaterial;
    probe.frustumCulled = false;
    return probe;
  }

  /** Un pixel, au format, à l'anticrénelage et aux couleurs du canevas : mêmes programmes, mêmes pipelines. */
  _canvasTarget(renderer) {
    if (this._target) return this._target;
    const { THREE } = this;
    const gl = renderer.getContext();
    const { antialias, stencil } = gl.getContextAttributes();
    this._target = new THREE.WebGLRenderTarget(1, 1, {
      samples: antialias ? gl.getParameter(gl.SAMPLES) || 4 : 0,
      stencilBuffer: stencil,
      colorSpace: renderer.outputColorSpace,
      internalFormat: 'RGBA8',
      generateMipmaps: false,
    });
    // three.js n'applique le rendu final (ton, espace de couleurs) qu'au canevas et aux cibles XR.
    this._target.isXRRenderTarget = true;
    return this._target;
  }
}

/** Un tampon d'une seule instance donne un autre pipeline (ANGLE sur Metal) que tous les autres. */
const copiesOf = (mesh) => Math.min(mesh.instanceMatrix.count, 2);
