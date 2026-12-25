/*
 * monumentLayer — pose les ouvrages qui ont leur propre modèle (`core/monuments.js`).
 *
 * Un monument se voit de bien plus loin que le bâti : il ne vit pas dans son
 * rayon et ne se refait pas avec lui. Sa géométrie se fabrique une fois, au
 * premier passage à portée, et se jette quand on s'en éloigne ; ensuite, seule
 * sa position change, avec le repère ou le relief.
 *
 * La nuit, l'éclairage est une émission dosée par sommet (`aGlow`) : le
 * monument se voit, il n'éclaire pas le sol. Pas de vraie lumière de scène,
 * qui entrerait dans le programme de tous les matériaux.
 */

import { defaultTheme } from '../themes/default.js';
import { MONUMENTS, monumentsWithin } from '../core/monuments.js';
import { buildEiffelTower } from '../models/eiffelTower.js';
import { buildAmphitheatre, buildColumnGate, buildTriumphalArch } from '../models/stoneMonuments.js';

const BUILDERS = {
  amphitheatre: buildAmphitheatre, columnGate: buildColumnGate, eiffelTower: buildEiffelTower, triumphalArch: buildTriumphalArch,
};

export class MonumentLayer {
  constructor({ THREE, scene, theme = defaultTheme, monuments = MONUMENTS }) {
    this.THREE = THREE;
    this.list = monuments;
    this.looks = theme.monuments ?? defaultTheme.monuments;
    this.group = new THREE.Group();
    this.group.name = 'monuments';
    scene.add(this.group);
    this.meshes = new Map();
    this._night = 0;
  }

  /**
   * Monte les monuments à portée de `here` et repose ceux qui y sont déjà.
   * @param {Object} options
   * @param {Object} options.frame Repère local.
   * @param {{x:number, z:number}} options.here Position de l'observateur.
   * @param {(x:number, z:number) => number} options.elevationAt Altitude affichée, `NaN` hors relief.
   */
  place({ frame, here, elevationAt }) {
    const placed = monumentsWithin(frame, here, this.list);
    for (const [id, mesh] of this.meshes) if (!placed.some((m) => m.id === id)) this._remove(id, mesh);
    for (const monument of placed) {
      const ground = elevationAt(monument.x, monument.z);
      const mesh = this.meshes.get(monument.id) ?? (Number.isFinite(ground) ? this._build(monument) : null);
      if (!mesh) continue;
      mesh.visible = Number.isFinite(ground);
      if (mesh.visible) mesh.position.set(monument.x, ground, monument.z);
    }
  }

  _build(monument) {
    const { THREE } = this;
    const look = this.looks[monument.kind];
    const { positions, normals, colors, glows } = BUILDERS[monument.kind](look);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Int8BufferAttribute(normals.map((n) => Math.round(n * 127)), 3, true));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('aGlow', new THREE.Uint8BufferAttribute(glows.map((g) => Math.round(g * 255)), 1, true));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, createMonumentMaterial(THREE, look.floodlight));
    mesh.name = monument.id;
    mesh.rotation.y = (monument.yawDeg * Math.PI) / 180;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.material.emissiveIntensity = this._night * look.floodlight.strength;
    mesh.userData.strength = look.floodlight.strength;
    this.group.add(mesh);
    this.meshes.set(monument.id, mesh);
    return mesh;
  }

  /** @param {number} mix 0 en plein jour, 1 en pleine nuit. */
  setNight(mix) {
    this._night = Math.min(1, Math.max(0, Number(mix) || 0));
    for (const mesh of this.meshes.values()) mesh.material.emissiveIntensity = this._night * mesh.userData.strength;
  }

  _remove(id, mesh) {
    this.group.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    this.meshes.delete(id);
  }

  clear() {
    for (const [id, mesh] of this.meshes) this._remove(id, mesh);
  }

  dispose() {
    this.clear();
    this.group.parent?.remove(this.group);
  }
}

/** Fer peint en double face, éclairé la nuit à la mesure de `aGlow`, deux faces opposées plus que les deux autres : d'un angle, le volume se lit. */
function createMonumentMaterial(THREE, floodlight) {
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(...floodlight.color),
    emissiveIntensity: 0,
  });
  material.name = 'monument';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow * (0.62 + 0.5 * abs(normal.z) - 0.15 * normal.y);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vGlow * vGlow;')
      // Une tour illuminée perce la brume de nuit, comme les feux d'une ville.
      .replace('#include <fog_fragment>', 'vec3 clearNight = gl_FragColor.rgb;\n#include <fog_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, clearNight, 0.75 * vGlow * emissive.r);');
  };
  return material;
}
