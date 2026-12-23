/**
 * Ce qu'une façade répète à l'identique — la fenêtre d'un même style, la table
 * d'une terrasse — dressé par la carte graphique (`bayGeometry.js`).
 *
 * - **Un modèle par style de fenêtre, pas par teinte** : seuls les volets
 *   prennent la couleur de la maison, portée par la travée. Un modèle est un
 *   appel de dessin par dalle.
 * - **`windowPanels` est la seule description d'une fenêtre.** Un repère éclairé
 *   la nuit garde ses fenêtres dans le maillage du bâti, dont les couleurs
 *   portent le rang du projecteur (`landmarkFloodlight.js`) : les deux chemins
 *   lisent les mêmes pans.
 */

import { BAY_DEFAULTS, BayBuffer, bayGeometry, createBayShadowMaterial, ifBay, installBays, kitModel, planeModel } from './bayGeometry.js';

/**
 * Pans d'une fenêtre autour du milieu de son appui. Un bord est `[mètres, part]`,
 * part de la largeur pour `from` et `to`, de la hauteur pour `bottom` et `top` :
 * les fenêtres de toutes tailles partagent ainsi leur modèle.
 *
 * @param {Object} style
 * @param {number} style.frameM Débord de l'encadrement.
 * @param {number} style.shutterShare Largeur d'un battant, en part de la baie ; 0 sans volets.
 * @param {boolean} style.closed
 * @param {boolean} style.mullion Croisée à deux vantaux.
 * @param {{frame:number, glass:number, shutter:number}} style.lift Décollement du mur.
 * @param {{frame:number[], low:number[], high:number[]}} style.tints
 * @returns {Array<{from:number[], to:number[], bottom:number[], top:number[], out:number, low:number[]|null, high:number[]|null}>}
 *          Teinte `null` : celle des volets de la maison.
 */
export function windowPanels({ frameM, shutterShare, closed, mullion, lift, tints }) {
  const bottom = [-frameM, 0];
  const top = [frameM, 1];
  const glazed = { bottom: [0, 0], top: [0, 1] };
  const frame = { low: tints.frame, high: tints.frame };
  const panels = [{ from: [-frameM, -0.5], to: [frameM, 0.5], bottom, top, out: lift.frame, ...frame }];
  if (!closed) {
    panels.push({ from: [0, -0.5], to: [0, 0.5], ...glazed, out: lift.glass, low: tints.low, high: tints.high });
    if (mullion) panels.push({ from: [-frameM * 0.5, 0], to: [frameM * 0.5, 0], ...glazed, out: lift.shutter, ...frame });
  }
  if (shutterShare) {
    // Ouverts, les battants sont contre l'encadrement ; fermés, ils se rejoignent au milieu.
    const [innerM, inner] = closed ? [0, 0] : [frameM, 0.5];
    const outer = closed ? 0.5 : 0.5 + shutterShare;
    const leaf = { bottom, top, out: lift.shutter, low: null, high: null };
    panels.push({ from: [-innerM, -outer], to: [-innerM, -inner], ...leaf });
    panels.push({ from: [innerM, inner], to: [innerM, outer], ...leaf });
  }
  return panels;
}

const WHITE = [1, 1, 1];
/** Un kit est translaté, jamais tourné. */
const UNTURNED = { x: 1, z: 0 };

export class FacadeBays {
  constructor(THREE) {
    this.THREE = THREE;
    /** @type {Map<string|Object, {bays: BayBuffer, model: Function, castShadow: boolean}>} */
    this.runs = new Map();
    /** Clé d'une liste de pans déjà lue : une façade la repasse à chaque fenêtre. */
    this._keys = new WeakMap();
  }

  /** @param {Array<Object>} panels `windowPanels`. @param {{x,y,z}} sill Milieu de l'appui, sur le mur. */
  window(panels, sill, nx, nz, { widthM, heightM }, shutter) {
    let key = this._keys.get(panels);
    if (!key) this._keys.set(panels, (key = JSON.stringify(panels)));
    this._run(key, () => planeModel(panels.map(({ from, to, bottom, top, out, low, high }) => ({
      points: [[from, bottom], [to, bottom], [to, top], [from, top]].map(([x, y]) => [x[0], y[0], x[1], out, y[1]]),
      colors: low ? [low, low, high, high] : [WHITE, WHITE, WHITE, WHITE],
      toned: !low,
    }))), false).push(sill, { x: -nz, z: nx }, widthM, heightM, shutter ?? WHITE);
  }

  /** Pose une pièce partagée (`Kit`), la même pour tous ses exemplaires. */
  kit(kit, x, y, z) {
    this._run(kit, () => kitModel(kit), true).push({ x, y, z }, UNTURNED, 0, 0, WHITE);
  }

  _run(key, model, castShadow) {
    let run = this.runs.get(key);
    // Une fenêtre affleure le mur qui porte déjà son ombre.
    if (!run) this.runs.set(key, (run = { bays: new BayBuffer(), model, castShadow }));
    return run.bays;
  }

  /** @returns {Object[]} Un maillage par modèle. */
  meshes(material, shadowMaterial) {
    const { THREE } = this;
    return [...this.runs.values()].map(({ bays, model, castShadow }) => {
      const mesh = new THREE.Mesh(bayGeometry(THREE, bays, model()), material);
      mesh.name = 'facade-bays';
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = castShadow;
      mesh.customDepthMaterial = shadowMaterial;
      mesh.receiveShadow = true;
      return mesh;
    });
  }
}

/** Branche les travées dans le matériau du bâti ; rend la matière de leur ombre. */
export function installFacadeBays(THREE, material) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader) => {
    previous?.(shader);
    installBays(shader);
    // La teinte multipliée brouille les bits qui portent le rang du
    // projecteur : une normale verticale n'en reçoit jamais.
    shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
      ${ifBay('vFloodNormal = vec3(0.0, 1.0, 0.0);')}`);
  };
  material.defaultAttributeValues = { ...material.defaultAttributeValues, ...BAY_DEFAULTS };
  return createBayShadowMaterial(THREE);
}
