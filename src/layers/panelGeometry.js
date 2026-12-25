/*
 * panelGeometry — les pans d'un mur, versés dans un accumulateur : le pan
 * vertical, la bande qui suit la pente, le quadrilatère quelconque. Partagé par
 * tout ce qui se bâtit en façades (`buildingLayer`, `gardenLayer`).
 */
import { pushFacetPan, pushValues } from './facetBuffers.js';

// Les quatre coins d'un pan, le temps de les verser (`pushFacetPan`).
const CORNERS = new Float64Array(12);

/** Pan vertical entre `a` et `b`, écrit déjà indexé dans un accumulateur à facettes. */
function pushVerticalPan(buffer, a, b, bottomA, bottomB, topA, topB, nx, nz, low, high) {
  CORNERS[0] = a.x; CORNERS[1] = bottomA; CORNERS[2] = a.y;
  CORNERS[3] = b.x; CORNERS[4] = topB; CORNERS[5] = b.y;
  CORNERS[6] = b.x; CORNERS[7] = bottomB; CORNERS[8] = b.y;
  CORNERS[9] = a.x; CORNERS[10] = topA; CORNERS[11] = a.y;
  pushFacetPan(buffer, CORNERS, nx, 0, nz, low, high);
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
  if (buffer.indices) {
    CORNERS[0] = p2.x; CORNERS[1] = p2.y; CORNERS[2] = p2.z;
    CORNERS[3] = p0.x; CORNERS[4] = p0.y; CORNERS[5] = p0.z;
    CORNERS[6] = p1.x; CORNERS[7] = p1.y; CORNERS[8] = p1.z;
    CORNERS[9] = p3.x; CORNERS[10] = p3.y; CORNERS[11] = p3.z;
    pushFacetPan(buffer, CORNERS, nx, ny, nz, color, color);
    return;
  }
  for (const [a, b, c] of [[p0, p1, p2], [p0, p2, p3]]) {
    for (const p of [a, b, c]) {
      buffer.positions.push(p.x, p.y, p.z);
      buffer.normals.push(nx, ny, nz);
      buffer.colors.push(color[0], color[1], color[2]);
    }
  }
}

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
  if (buffer.indices) return pushVerticalPan(buffer, a, b, bottom, bottom, top, top, nx, nz, low, high);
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
  if (buffer.indices) return pushVerticalPan(buffer, a, b, bottomA, bottomB, topA, topB, nx, nz, color, color);
  pushValues(buffer.positions, setPanelPositions(a, b, bottomA, bottomB, topA, topB));
  pushValues(buffer.normals, setPanelNormals(nx, nz));
  pushValues(buffer.colors, setPanelColors(color, color));
}
