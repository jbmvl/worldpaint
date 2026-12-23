/**
 * Les travées : ce qui se répète à l'identique le long d'une ligne (planche et
 * lisse d'une clôture…) ne se garde pas en triangles. Une travée modèle est
 * décrite une fois ; chaque répétition n'est qu'un pied, un axe et une teinte,
 * et c'est la carte graphique qui la dresse.
 *
 * - **Un point du modèle se place par `along`, `up` et `reach`** : des mètres le
 *   long de l'axe, des mètres de haut, et la part de l'écart jusqu'à la travée
 *   suivante. Une planche garde ainsi sa largeur quand une lisse s'étire et
 *   monte avec le sol.
 * - **Le programme est celui du mobilier** (`createFurnitureMaterial`) : sans
 *   l'attribut d'axe, un sommet passe tel quel. Un programme à part coûterait
 *   une compilation à l'ouverture.
 * - **Le modèle est propre à chaque maillage** : partagé, il partirait avec le
 *   premier qui se libère.
 */

import { GrowingArray, dropArray } from './facetBuffers.js';

const FOOT = 'aBayFoot';
/** Direction au sol (x, z), écart horizontal et dénivelé jusqu'à la travée suivante. */
const AXIS = 'aBayAxis';
const TONE = 'aBayTone';
/** Par sommet du modèle : mètres vers la normale de l'axe, part de la teinte de la travée, part de son dénivelé. */
const PART = 'aBayPart';

/** Valeurs d'un maillage ordinaire : un axe nul laisse le sommet où il est. */
export const BAY_DEFAULTS = Object.freeze({ [FOOT]: [0, 0, 0], [AXIS]: [0, 0, 0, 0], [TONE]: [1, 1, 1], [PART]: [0, 1, 0] });

/** Instruction GLSL d'un sommet de travée seulement. */
export const ifBay = (statement) => `if (dot(${AXIS}.xy, ${AXIS}.xy) > 0.0) ${statement}`;

/** Branche les travées dans un programme three ; à appeler après tout autre ajout à `begin_vertex`. */
export function installBays(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec3 ${FOOT};
      attribute vec4 ${AXIS};
      attribute vec3 ${TONE};
      attribute vec3 ${PART};`)
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      ${ifBay(`objectNormal = vec3(${AXIS}.x * normal.x + ${AXIS}.y * normal.z, normal.y, ${AXIS}.y * normal.x - ${AXIS}.x * normal.z);`)}`)
    .replace('#include <color_vertex>', `#include <color_vertex>
      #ifdef USE_COLOR
        vColor.rgb *= mix(vec3(1.0), ${TONE}, ${PART}.y);
      #endif`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      ${ifBay(`{
        vec2 bayGround = ${AXIS}.xy * (position.x + position.z * ${AXIS}.z) + vec2(${AXIS}.y, -${AXIS}.x) * ${PART}.x;
        transformed = ${FOOT} + vec3(bayGround.x, position.y + ${PART}.z * ${AXIS}.w, bayGround.y);
      }`)}`);
}

/** L'ombre des travées : celle de three ne connaît pas leur axe. */
export function createBayShadowMaterial(THREE) {
  const material = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  material.name = 'bay-shadow';
  material.onBeforeCompile = installBays;
  material.customProgramCacheKey = () => 'bay-shadow';
  return material;
}

/** Accumulateur de travées ; `expected` : combien la construction précédente en comptait. */
export class BayBuffer {
  constructor(expected = 0) {
    this.feet = new GrowingArray(Float32Array, 0, expected * 3);
    this.axes = new GrowingArray(Float32Array, 0, expected * 4);
    this.tones = new GrowingArray(Uint16Array, 65535, expected * 3);
  }

  get count() { return this.feet.length / 3; }

  /**
   * @param {{x:number, y:number, z:number}} foot
   * @param {{x:number, z:number}} direction Unitaire, au sol.
   * @param {number} run Écart jusqu'à la travée suivante ; 0 efface ce qui s'étire.
   * @param {number} rise Dénivelé sur cet écart.
   */
  push(foot, direction, run, rise, tone) {
    this.feet.push(foot.x, foot.y, foot.z);
    this.axes.push(direction.x, direction.z, run, rise);
    this.tones.push(tone[0], tone[1], tone[2]);
  }
}

/**
 * Modèle fait de polygones convexes parallèles à l'axe.
 *
 * @param {Array<{points: number[][], shade?: number, colors?: number[][], toned?: boolean}>} faces
 *        Sens direct vu avec l'axe vers la droite ; un point est `[along, up, reach, out, climb]` —
 *        `climb`, part du dénivelé, suit `reach` par défaut —,
 *        `colors` donne une couleur par point à la place de `shade`, et
 *        `toned: false` les garde de la teinte de la travée.
 */
export function planeModel(faces) {
  const model = { positions: [], normals: [], colors: [], parts: [], index: [] };
  for (const { points, shade = 1, colors, toned = true } of faces) {
    const base = model.positions.length / 3;
    points.forEach(([along, up, reach, out = 0, climb = reach], i) => {
      model.positions.push(along, up, reach);
      model.normals.push(0, 0, 1);
      model.colors.push(...(colors?.[i] ?? [shade, shade, shade]));
      model.parts.push(out, toned ? 1 : 0, climb);
      // Tournés vers la normale : une matière à deux faces la retourne au dos.
      if (i > 1) model.index.push(base, base + i, base + i - 1);
    });
  }
  return model;
}

/** Modèle tiré d'un `Kit` : posé sur l'axe (1, 0), il garde ses coordonnées. */
export function kitModel(kit) {
  const model = { positions: [], normals: [], colors: Array.from(kit.colors), parts: [], index: [] };
  for (let i = 0; i < kit.positions.length; i += 3) {
    model.positions.push(kit.positions[i], kit.positions[i + 1], 0);
    model.normals.push(kit.normals[i], kit.normals[i + 1], -kit.normals[i + 2]);
    model.parts.push(-kit.positions[i + 2], 1, 0);
    model.index.push(i / 3);
  }
  return model;
}

/**
 * @param {Object} THREE
 * @param {BayBuffer} bays
 * @param {Object} model `planeModel` ou `kitModel`.
 */
export function bayGeometry(THREE, bays, model) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(model.positions), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(model.normals.map((n) => Math.round(n * 127))), 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Uint16Array(model.colors.map((c) => Math.round(c * 65535))), 3, true));
  geometry.setAttribute(PART, new THREE.BufferAttribute(new Float32Array(model.parts), 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(model.index), 1));

  const { count } = bays;
  const perBay = (name, array, size, normalized = false) => {
    const attribute = new THREE.InstancedBufferAttribute(array.data.slice(0, count * size), size, normalized);
    attribute.onUpload(dropArray);
    geometry.setAttribute(name, attribute);
  };
  perBay(FOOT, bays.feet, 3);
  perBay(AXIS, bays.axes, 4);
  perBay(TONE, bays.tones, 3, true);
  geometry.instanceCount = count;
  geometry.boundingSphere = boundingSphere(THREE, bays, model);
  return geometry;
}

function boundingSphere(THREE, bays, { positions, parts }) {
  const { count, feet: { data: feet }, axes: { data: axes } } = bays;
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  let size = 0;
  for (let i = 0; i < positions.length / 3; i++) size = Math.max(size, Math.hypot(positions[i * 3], positions[i * 3 + 1], parts[i * 3]));
  let stretch = 0;
  for (let i = 0; i < count; i++) {
    box.expandByPoint(point.fromArray(feet, i * 3));
    stretch = Math.max(stretch, Math.hypot(axes[i * 4 + 2], axes[i * 4 + 3]));
  }
  return box.expandByScalar(size + stretch).getBoundingSphere(new THREE.Sphere());
}
