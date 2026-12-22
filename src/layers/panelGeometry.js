/*
 * panelGeometry — les pans d'un mur, versés dans un accumulateur : le pan
 * vertical, la bande qui suit la pente, le quadrilatère quelconque. Partagé par
 * tout ce qui se bâtit en façades (`buildingLayer`, `gardenLayer`).
 */
import { pushValues } from './facetBuffers.js';

// Les dix-huit valeurs d'un pan, versées d'un appel par attribut (`pushFrom`).
const PANEL = new Float64Array(18);

function setPanelPositions(a, b, bottomA, bottomB, topA, topB) {
  PANEL[0] = a.x; PANEL[1] = bottomA; PANEL[2] = a.y;
  PANEL[3] = b.x; PANEL[4] = topB; PANEL[5] = b.y;
  PANEL[6] = b.x; PANEL[7] = bottomB; PANEL[8] = b.y;
  PANEL[9] = a.x; PANEL[10] = bottomA; PANEL[11] = a.y;
  PANEL[12] = a.x; PANEL[13] = topA; PANEL[14] = a.y;
  PANEL[15] = b.x; PANEL[16] = topB; PANEL[17] = b.y;
  return PANEL;
}

function setPanelNormals(nx, nz) {
  for (let i = 0; i < 18; i += 3) { PANEL[i] = nx; PANEL[i + 1] = 0; PANEL[i + 2] = nz; }
  return PANEL;
}

/** Teintes des six sommets d'un pan, dans l'ordre de `setPanelPositions` : bas, haut, bas, bas, haut, haut. */
function setPanelColors(low, high) {
  for (let k = 0; k < 3; k++) {
    PANEL[k] = low[k]; PANEL[3 + k] = high[k]; PANEL[6 + k] = low[k];
    PANEL[9 + k] = low[k]; PANEL[12 + k] = high[k]; PANEL[15 + k] = high[k];
  }
  return PANEL;
}

/**
 * Pousse un panneau vertical entre deux points au sol, dans un accumulateur.
 * Tout ce qui est vertical dans cette couche passe par ici. Enroulement
 * choisi pour la chiralité du plan (x, z), sinon les faces seraient visibles
 * seulement de l'intérieur du bâtiment.
 *
 * `a` et `b` portent leurs coordonnées au sol en `x` et `y` (l'axe `y` d'un
 * `Vector2` d'empreinte, qui est le `z` de la scène).
 *
 * @param {{positions:number[], normals:number[], colors:number[]}} buffer
 * @param {{x:number, y:number}} a
 * @param {{x:number, y:number}} b
 * @param {number} bottom Cote basse.
 * @param {number} top    Cote haute.
 * @param {number} nx     Normale, composante x.
 * @param {number} nz     Normale, composante z.
 * @param {number[]} low  Couleur du bas.
 * @param {number[]} high Couleur du haut.
 */
export function pushPanel(buffer, a, b, bottom, top, nx, nz, low, high) {
  pushValues(buffer.positions, setPanelPositions(a, b, bottom, bottom, top, top));
  pushValues(buffer.normals, setPanelNormals(nx, nz));
  pushValues(buffer.colors, setPanelColors(low, high));
}

/**
 * `pushPanel` dont le bas et le haut varient d'un bout à l'autre du pan : un
 * soubassement qui suit la pente du sol. Le pan reste dans le plan vertical du
 * mur, la normale ne change donc pas.
 */
export function pushBand(buffer, a, b, bottomA, bottomB, topA, topB, nx, nz, color) {
  pushValues(buffer.positions, setPanelPositions(a, b, bottomA, bottomB, topA, topB));
  pushValues(buffer.normals, setPanelNormals(nx, nz));
  pushValues(buffer.colors, setPanelColors(color, color));
}

/**
 * Pousse un quadrilatère quelconque (les quatre coins peuvent porter chacun
 * leur propre hauteur), normale déduite du sens de parcours — `pushPanel` ne
 * sait faire que du vertical, ce qui ne couvre pas un pan penché comme un
 * auvent.
 *
 * @param {{positions:number[], normals:number[], colors:number[]}} buffer
 * @param {{x:number,y:number,z:number}} p0
 * @param {{x:number,y:number,z:number}} p1
 * @param {{x:number,y:number,z:number}} p2
 * @param {{x:number,y:number,z:number}} p3
 * @param {number[]} color
 */
export function pushFacetQuad(buffer, p0, p1, p2, p3, color) {
  const ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z;
  const vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  for (const [a, b, c] of [[p0, p1, p2], [p0, p2, p3]]) {
    for (const p of [a, b, c]) {
      buffer.positions.push(p.x, p.y, p.z);
      buffer.normals.push(nx, ny, nz);
      buffer.colors.push(color[0], color[1], color[2]);
    }
  }
}
