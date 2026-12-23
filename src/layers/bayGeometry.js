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

/** Valeurs d'un maillage ordinaire : un axe nul laisse le sommet où il est. */
export const BAY_DEFAULTS = Object.freeze({ [FOOT]: [0, 0, 0], [AXIS]: [0, 0, 0, 0], [TONE]: [1, 1, 1] });

/** Branche les travées dans un programme three ; à appeler après tout autre ajout à `begin_vertex`. */
export function installBays(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec3 ${FOOT};
      attribute vec4 ${AXIS};
      attribute vec3 ${TONE};`)
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      if (dot(${AXIS}.xy, ${AXIS}.xy) > 0.0)
        objectNormal = vec3(${AXIS}.x * normal.x + ${AXIS}.y * normal.z, normal.y, ${AXIS}.y * normal.x - ${AXIS}.x * normal.z);`)
    .replace('#include <color_vertex>', `#include <color_vertex>
      #ifdef USE_COLOR
        vColor.rgb *= ${TONE};
      #endif`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      if (dot(${AXIS}.xy, ${AXIS}.xy) > 0.0) {
        vec2 bayGround = ${AXIS}.xy * (position.x + position.z * ${AXIS}.z);
        transformed = ${FOOT} + vec3(bayGround.x, position.y + position.z * ${AXIS}.w, bayGround.y);
      }`);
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
 * @param {Object} THREE
 * @param {BayBuffer} bays
 * @param {Array<{points: number[][], shade?: number}>} faces Polygones convexes du
 *        modèle, dans le plan de l'axe, sens direct vu avec l'axe vers la droite ;
 *        un point est `[along, up, reach]`.
 */
export function bayGeometry(THREE, bays, faces) {
  const positions = [];
  const normals = [];
  const colors = [];
  const index = [];
  let height = 0;
  let width = 0;
  for (const { points, shade = 1 } of faces) {
    const base = positions.length / 3;
    points.forEach(([along, up, reach], i) => {
      positions.push(along, up, reach);
      normals.push(0, 0, 1);
      colors.push(shade, shade, shade);
      height = Math.max(height, Math.abs(up));
      width = Math.max(width, Math.abs(along));
      // Tournés vers la normale : une matière à deux faces la retourne au dos.
      if (i > 1) index.push(base, base + i, base + i - 1);
    });
  }

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(normals.map((n) => n * 127)), 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Uint16Array(colors.map((c) => Math.round(c * 65535))), 3, true));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(index), 1));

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
  geometry.boundingSphere = boundingSphere(THREE, bays, height, width);
  return geometry;
}

function boundingSphere(THREE, bays, height, width) {
  const { count, feet: { data: feet }, axes: { data: axes } } = bays;
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  let stretch = 0;
  for (let i = 0; i < count; i++) {
    box.expandByPoint(point.fromArray(feet, i * 3));
    stretch = Math.max(stretch, Math.hypot(axes[i * 4 + 2], axes[i * 4 + 3]));
  }
  return box.expandByScalar(height + width + stretch).getBoundingSphere(new THREE.Sphere());
}
