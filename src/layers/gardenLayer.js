/*
 * gardenLayer — le jardin autour d'une maison : une clôture basse et
 * quelques buissons, cadrés sur le rectangle orienté que `buildingLayer` a
 * déjà calculé pour le toit (`townStyle.isHouse`).
 *
 * Une maison mitoyenne n'a pas de jardin devant (`isDetached` mesure le
 * voisinage) : poser une clôture autour de chaque façade en centre-bourg
 * donnerait une grille de barrières traversant les murs des voisines.
 *
 * Un piquet est un pentagone (quadrilatère + pointe, trois triangles), tout
 * fusionné dans un seul maillage refait avec le bâti. Matériau `DoubleSide` :
 * une planche n'a pas d'épaisseur modélisée mais se voit des deux côtés.
 *
 * Tirages ancrés au lieu : un jardin garde sa clôture, sa porte et ses
 * buissons d'une reconstruction à l'autre. Ils sont publiés dans `trees` ;
 * le compositeur les transmet au rendu commun de végétation.
 */

import { lotOf } from '../core/decorLot.js';
import { finishGeneration } from '../core/generationSteps.js';
import { randomAt } from '../core/groundSeed.js';
import { pushPanel } from './panelGeometry.js';
import { srgb } from '../core/color.js';
import { defaultTheme } from '../themes/default.js';
import { inCorridor } from './roadCorridor.js';
import { DECOR_STABLE_RADIUS_M, reachedRadius } from '../core/decorReach.js';
import { createFacetBuffer, facetBufferSize, facetGeometrySteps, pushValues } from './facetBuffers.js';
import { createFurnitureMaterial } from './furnitureKit.js';
import { drawVisibleBlocks, setBlocksInOrder } from './visibleBlocks.js';

/** Marge d'un lot autour d'une maison, en mètres (`decorLot`). */
const GARDEN_LOT_MARGIN_M = 25;

/** Portée des jardins autour du point de reconstruction, en mètres. */
export const GARDEN_RADIUS_M = DECOR_STABLE_RADIUS_M;
/** Part des maisons détachées qui reçoivent un jardin clos. */
export const GARDEN_SHARE = 0.62;
/** Recul de la clôture par rapport au mur, en mètres : tiré dans cet écart. */
export const GARDEN_MARGIN_M = [2.4, 6.5];
/** Écart libre exigé autour de la clôture pour qu'une maison soit détachée. */
export const GARDEN_CLEAR_M = 2.5;

/** Piquets : écartement, largeur de planche, hauteur, pointe. En mètres. */
export const PICKET_SPACING_M = 0.42;
export const PICKET_WIDTH_M = 0.13;
export const PICKET_HEIGHT_M = 0.78;
export const PICKET_CAP_M = 0.13;
/** Lisse horizontale : sa cote et son épaisseur, en mètres. */
export const RAIL_Y_M = 0.46;
export const RAIL_HEIGHT_M = 0.09;
/** Portillon : la trouée laissée dans la clôture, en mètres. */
export const GATE_WIDTH_M = 1.15;
/** Enfoncement des piquets : ils ne flottent pas sur l'herbe. */
export const PICKET_SINK_M = 0.06;

/** Buissons par jardin, et leur taille en mètres. */
export const BUSH_MIN = 2;
export const BUSH_MAX = 5;
export const BUSH_RADIUS_M = [0.45, 0.95];

/**
 * Tons de clôture, fixes plutôt que thématiques (la peinture bon marché est
 * la même partout, contrairement au mur ou au volet). Le blanc domine.
 */
export const FENCE_TONES = [
  srgb('#e9e5da'),
  srgb('#e9e5da'),
  srgb('#dcd4c1'),
  srgb('#b7c1b2'),
  srgb('#8b7659'),
];

/**
 * Vrai si une maison est assez isolée pour mériter un jardin clos. Le test se
 * fait sur le rectangle de la clôture, pas celui de la maison : ce qui gêne
 * est qu'une voisine tombe dans le jardin, pas qu'elle soit proche du mur.
 *
 * @param {{x:number, z:number, box:Object}} house
 * @param {Array<{x:number, z:number}>} neighbours Toutes les maisons, la
 *        maison testée comprise — elle s'ignore elle-même.
 * @param {number} margin Recul de la clôture, en mètres.
 * @returns {boolean}
 */
export function isDetached(house, neighbours, margin) {
  const { box } = house;
  const cos = Math.cos(box.angle);
  const sin = Math.sin(box.angle);
  const long = box.long + margin + GARDEN_CLEAR_M;
  const short = box.short + margin + GARDEN_CLEAR_M;

  for (const other of neighbours) {
    if (other === house) continue;
    const dx = other.x - box.cx;
    const dz = other.z - box.cz;
    // Coordonnées du voisin dans le repère du jardin.
    const u = dx * cos + dz * sin;
    const v = -dx * sin + dz * cos;
    if (Math.abs(u) <= long && Math.abs(v) <= short) return false;
  }
  return true;
}

/**
 * Positions des piquets le long d'un côté, portillon compris. Répartis
 * régulièrement entre les deux angles (pas à pas fixe depuis l'un d'eux),
 * pour éviter le dernier intervalle bâtard qui trahit une clôture engendrée.
 *
 * @param {number} length  Longueur du côté, en mètres.
 * @param {number} spacing Écartement souhaité, en mètres.
 * @param {number|null} gate Position du portillon le long du côté, ou `null`.
 * @returns {Array<{along:number, gap:boolean}>} `gap` marque le piquet après
 *          lequel la lisse s'interrompt — c'est l'ouverture du portillon.
 */
export function picketOffsets(length, spacing = PICKET_SPACING_M, gate = null) {
  const count = Math.floor(length / spacing);
  if (count < 2) return [];

  const step = length / count;
  const out = [];
  for (let i = 0; i <= count; i++) {
    const along = i * step;
    if (gate !== null && Math.abs(along - gate) < GATE_WIDTH_M / 2) continue;
    out.push({ along, gap: false });
  }
  // Le dernier piquet avant la trouée ne porte pas de lisse.
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i + 1].along - out[i].along > step * 1.5) out[i].gap = true;
  }
  return out;
}

/** Pas de sondage de la clôture, en mètres, quand on cherche si elle tient. */
export const GARDEN_PROBE_M = 0.5;
/** Reculs essayés, du plus généreux au plus serré, avant de renoncer. */
export const GARDEN_MARGIN_TRIES = 4;

/**
 * Le plus grand recul de clôture qui tienne hors d'un obstacle, ou `null`.
 * Une maison de centre-bourg est parfois à moins de deux mètres du trottoir :
 * plutôt que de supprimer le jardin d'emblée, on resserre le recul jusqu'au
 * minimum de la fourchette avant de renoncer. `clear(x, z)` dit si un point
 * est libre — la fonction ne connaît pas les routes elle-même.
 *
 * @param {Object} box Rectangle orienté de la maison.
 * @param {number} margin Recul tiré, en mètres.
 * @param {Function} clear `(x, z) => boolean`.
 * @param {number} [floor] Recul minimal acceptable, en mètres.
 * @returns {number|null} le recul retenu, ou `null` si aucun ne tient.
 */
export function fittedGardenMargin(box, margin, clear, floor = GARDEN_MARGIN_M[0]) {
  if (typeof clear !== 'function') return margin;

  for (let i = 0; i < GARDEN_MARGIN_TRIES; i++) {
    const tried = margin + ((floor - margin) * i) / (GARDEN_MARGIN_TRIES - 1);
    if (gardenOutlineClear(box, tried, clear)) return tried;
  }
  return null;
}

/** Vrai si toute la clôture d'un jardin tombe sur du terrain libre (tracé sondé, pas seulement les angles). */
export function gardenOutlineClear(box, margin, clear, step = GARDEN_PROBE_M) {
  const corners = gardenCorners(box, margin);
  for (let side = 0; side < 4; side++) {
    const a = corners[side];
    const b = corners[(side + 1) % 4];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const count = Math.max(1, Math.ceil(length / Math.max(step, 0.05)));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      if (!clear(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
    }
  }
  return true;
}

/** Les quatre angles du jardin, dans l'ordre du parcours. Fonction pure. */
export function gardenCorners(box, margin) {
  const cos = Math.cos(box.angle);
  const sin = Math.sin(box.angle);
  const long = box.long + margin;
  const short = box.short + margin;
  const at = (u, v) => ({ x: box.cx + u * cos - v * sin, z: box.cz + u * sin + v * cos });
  return [at(-long, -short), at(long, -short), at(long, short), at(-long, short)];
}

/** Interpolation de deux couleurs linéaires. Fonction pure. */
function blend(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Pousse un panneau vertical dont les deux bouts ne sont pas à la même cote
 * (contrairement à `pushPanel`) : pour une lisse qui relie deux piquets
 * plantés sur une pente et doit la suivre.
 */
function pushSlopedPanel(buffer, a, b, thickness, nx, nz, color) {
  // Une lisse par piquet : le pan part en trois versements, sans un tableau par sommet.
  const p = PANEL_POSITIONS, n = PANEL_NORMALS, c = PANEL_COLORS;
  p[0] = p[9] = p[12] = a.x;
  p[2] = p[11] = p[14] = a.z;
  p[1] = p[10] = a.bottom;
  p[13] = a.bottom + thickness;
  p[3] = p[6] = p[15] = b.x;
  p[5] = p[8] = p[17] = b.z;
  p[7] = b.bottom;
  p[4] = p[16] = b.bottom + thickness;
  for (let i = 0; i < 18; i += 3) {
    n[i] = nx; n[i + 2] = nz;
    c[i] = color[0]; c[i + 1] = color[1]; c[i + 2] = color[2];
  }
  pushValues(buffer.positions, p);
  pushValues(buffer.normals, n);
  pushValues(buffer.colors, c);
}

const PANEL_POSITIONS = new Array(18).fill(0);
const PANEL_NORMALS = new Array(18).fill(0);
const PANEL_COLORS = new Array(18).fill(0);

/** Pousse un triangle et sa normale de face dans un accumulateur. */
function pushTriangle(buffer, a, b, c, color, normal = null) {
  let nx = normal ? normal[0] : 0;
  let ny = normal ? normal[1] : 0;
  let nz = normal ? normal[2] : 0;
  if (!normal) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    nx = uy * vz - uz * vy;
    ny = uz * vx - ux * vz;
    nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-9) return;
    nx /= length;
    ny /= length;
    nz /= length;
  }
  buffer.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  buffer.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  const [red, green, blue] = color;
  buffer.colors.push(red, green, blue, red, green, blue, red, green, blue);
}

/**
 * Pousse un buisson : une masse facettée et irrégulière, posée au sol. Deux
 * couronnes et une pointe, rayons bruités par sommet pour qu'aucun ne
 * ressemble à son voisin.
 *
 * @param {Object} options
 * @param {Object} options.frame Repère local, qui ancre les tirages au sol.
 * @param {Object} [options.colors] Feuillage du thème (`theme.furniture.colors`).
 */
export function appendBush(buffer, { frame, x, y, z, radius, height, seed = 1, sides = 7, colors = defaultTheme.furniture.colors }) {
  const base = blend(colors.leafDeep, colors.leafBlue, randomAt(frame, x, z, seed + 3));
  const crown = blend(colors.leafOlive, colors.leafSpring, randomAt(frame, x, z, seed + 5));

  const ring = (r, h, jitterSalt) => {
    const points = [];
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * Math.PI * 2;
      const noise = 0.78 + randomAt(frame, x + Math.cos(angle) * r, z + Math.sin(angle) * r, jitterSalt) * 0.44;
      points.push([x + Math.cos(angle) * r * noise, y + h, z + Math.sin(angle) * r * noise]);
    }
    return points;
  };

  const low = ring(radius, height * 0.22, seed + 11);
  const mid = ring(radius * 0.74, height * 0.68, seed + 13);
  const apex = [x, y + height, z];
  const midColor = blend(base, crown, 0.55);

  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    // Sens de parcours choisi pour que la normale de face sorte du buisson.
    pushTriangle(buffer, low[i], mid[j], low[j], base);
    pushTriangle(buffer, low[i], mid[i], mid[j], midColor);
    pushTriangle(buffer, mid[i], apex, mid[j], crown);
  }
}

export class GardenLayer {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.bubble Instance `TerrainBubble`.
   * @param {Object} [options.roads] Instance `RoadNetwork`. Un jardin ne
   *        déborde pas sur la rue : sa clôture doit tenir entre la maison et
   *        l'emprise routière, faute de quoi il n'y a pas de jardin.
   * @param {Object} [options.theme] Direction artistique.
   */
  constructor({ THREE, scene, bubble, roads = null, theme = defaultTheme }) {
    this.THREE = THREE;
    this.theme = theme;
    this.scene = scene;
    this.bubble = bubble;
    this.roads = roads;
    this.disposed = false;
    this.mesh = null;
    this.geometry = null;
    this.count = 0;
    this.trees = [];

    // Le matériau du mobilier (`DoubleSide` compris : une planche n'a pas
    // d'épaisseur) : les deux couches partagent un seul programme GPU.
    this.material = createFurnitureMaterial(THREE);
    this.material.name = 'gardens';
  }

  /**
   * Refait les jardins à partir des maisons publiées par `buildingLayer`.
   *
   * @param {Array} houses Maisons, avec leur rectangle orienté et leur assise.
   * @param {{x:number, z:number}} here Position locale du coureur.
   * @param {Object|null} [pavement] Bande revêtue publiée par `streetLayer` :
   *        une clôture ne traverse pas un trottoir.
   * @returns {boolean} vrai si des jardins ont été posés.
   */
  rebuild(...args) { return finishGeneration(this.rebuildSteps(...args)); }

  /** `rebuild` en étapes : une par jardin, maillage et buissons publiés à la fin. */
  *rebuildSteps(houses, here, pavement = null) {
    if (this.disposed || !this.bubble?.frame) return false;

    const buffer = createFacetBuffer(this._bufferSize);
    const trees = [];
    let built = 0;

    const near = (houses || [])
      .map((house) => ({ house, distance: Math.hypot(house.x - here.x, house.z - here.z) }))
      .filter((entry) => lotOf(this.bubble).covers(entry.house.x, entry.house.z, GARDEN_LOT_MARGIN_M) && entry.distance <= reachedRadius(GARDEN_RADIUS_M, this.bubble));

    const neighbours = houses || [];
    const index = this.roads?.index || null;
    // Le trottoir compte autant que la chaussée : c'est la clôture qui cède, jamais la rue.
    const clear = (x, z) => !inCorridor(index, x, z) && !pavement?.covers(x, z, 0);

    for (const { house } of near) {
      if (randomAt(this.bubble.frame, house.x, house.z, 211) >= GARDEN_SHARE) continue;

      const drawn =
        GARDEN_MARGIN_M[0] + randomAt(this.bubble.frame, house.x, house.z, 217) * (GARDEN_MARGIN_M[1] - GARDEN_MARGIN_M[0]);
      // Rabattement avant le test de voisinage : c'est le recul réellement posé qui doit tenir libre.
      const margin = fittedGardenMargin(house.box, drawn, clear);
      if (margin == null) continue;
      if (!isDetached(house, neighbours, margin)) continue;

      this._appendGarden(buffer, trees, house, margin);
      built++;
      yield;
    }

    this.count = built;
    this.trees = trees;
    yield* this._applySteps(buffer);
    return built > 0;
  }

  /** Un jardin : sa clôture, son portillon, ses buissons. */
  _appendGarden(buffer, trees, house, margin) {
    const { bubble } = this;
    const ground = (x, z) => bubble.surfaceElevationAtLocal(x, z) * bubble.verticalScale;
    const tone = FENCE_TONES[Math.floor(randomAt(bubble.frame, house.x, house.z, 223) * FENCE_TONES.length)];
    const railTone = tone.map((c) => c * 0.88); // la lisse est derrière, plus sombre

    const corners = gardenCorners(house.box, margin);
    // Portillon sur un seul côté, tiré une fois pour tout le jardin.
    const gateSide = Math.floor(randomAt(bubble.frame, house.x, house.z, 229) * 4);

    for (let side = 0; side < 4; side++) {
      const a = corners[side];
      const b = corners[(side + 1) % 4];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < GATE_WIDTH_M * 2) continue;

      const ux = dx / length;
      const uz = dz / length;
      const nx = uz;
      const nz = -ux;

      const gate =
        side === gateSide
          ? GATE_WIDTH_M + randomAt(bubble.frame, a.x, a.z, 233) * Math.max(0, length - GATE_WIDTH_M * 2)
          : null;

      const pickets = picketOffsets(length, PICKET_SPACING_M, gate);
      let previous = null;
      for (const picket of pickets) {
        const px = a.x + ux * picket.along;
        const pz = a.z + uz * picket.along;
        const foot = ground(px, pz) - PICKET_SINK_M;
        this._appendPicket(buffer, { px, pz, ux, uz, nx, nz, foot, tone });

        // La lisse suit le sol : à l'horizontale elle flotterait dès la moindre pente.
        if (previous && !previous.gap) {
          pushSlopedPanel(
            buffer,
            { x: previous.x, z: previous.z, bottom: previous.foot + RAIL_Y_M },
            { x: px, z: pz, bottom: foot + RAIL_Y_M },
            RAIL_HEIGHT_M,
            nx,
            nz,
            railTone
          );
        }
        previous = { x: px, z: pz, foot, gap: picket.gap };
      }
    }

    this._appendBushes(trees, house, margin);
  }

  /** Une planche : un rectangle et sa pointe. */
  _appendPicket(buffer, { px, pz, ux, uz, nx, nz, foot, tone }) {
    const half = PICKET_WIDTH_M / 2;
    const left = { x: px - ux * half, y: pz - uz * half };
    const right = { x: px + ux * half, y: pz + uz * half };
    const top = foot + PICKET_HEIGHT_M;
    pushPanel(buffer, left, right, foot, top, nx, nz, tone, tone);
    pushTriangle(
      buffer,
      [left.x, top, left.y],
      [px, top + PICKET_CAP_M, pz],
      [right.x, top, right.y],
      tone,
      [nx, 0, nz]
    );
  }

  /** Les buissons du jardin, posés le long de la clôture (pas semés au hasard dans l'enclos). */
  _appendBushes(trees, house, margin) {
    const { bubble } = this;
    const ground = (x, z) => bubble.surfaceElevationAtLocal(x, z) * bubble.verticalScale;
    const { box } = house;
    const cos = Math.cos(box.angle);
    const sin = Math.sin(box.angle);
    const long = box.long + margin;
    const short = box.short + margin;
    const inset = 1.1;

    // Huit emplacements : les quatre angles et les quatre milieux de côté, tous
    // en retrait de la clôture.
    const spots = [
      [-(long - inset), -(short - inset)],
      [long - inset, -(short - inset)],
      [long - inset, short - inset],
      [-(long - inset), short - inset],
      [0, -(short - inset)],
      [0, short - inset],
      [-(long - inset), 0],
      [long - inset, 0],
    ];

    const wanted = BUSH_MIN + Math.floor(randomAt(bubble.frame, house.x, house.z, 239) * (BUSH_MAX - BUSH_MIN + 1));
    let placed = 0;
    for (let i = 0; i < spots.length && placed < wanted; i++) {
      const [u, v] = spots[i];
      if (Math.abs(u) < box.long + 0.9 && Math.abs(v) < box.short + 0.9) continue; // rien contre le mur

      const x = box.cx + u * cos - v * sin;
      const z = box.cz + u * sin + v * cos;
      if (randomAt(bubble.frame, x, z, 241) < 0.25) continue;
      // Un angle de jardin peut encore mordre sur un trottoir en biais.
      if (inCorridor(this.roads?.index || null, x, z)) continue;

      const radius =
        BUSH_RADIUS_M[0] + randomAt(bubble.frame, x, z, 251) * (BUSH_RADIUS_M[1] - BUSH_RADIUS_M[0]);
      const height = radius * (1.15 + randomAt(bubble.frame, x, z, 257) * 0.7);
      const variants = this.theme.trees.essences.bushy;
      const shade = .88 + randomAt(bubble.frame, x, z, 263) * .24;
      trees.push({ x, y: ground(x, z) - .1, z, height, aspect: radius * 2 / height,
        variant: variants[Math.floor(randomAt(bubble.frame, x, z, 269) * variants.length)],
        rotation: randomAt(bubble.frame, x, z, 271) * Math.PI * 2, color: [shade, shade, shade] });
      placed++;
    }
  }

  /** (Ré)alimente le maillage fusionné. */
  *_applySteps(buffer) {
    const { THREE } = this;
    if (buffer.positions.length === 0) {
      this._clearMesh();
      return;
    }

    const geometry = yield* facetGeometrySteps(THREE, buffer);
    this._bufferSize = facetBufferSize(buffer);
    if (geometry) setBlocksInOrder(geometry);

    if (this.mesh) {
      this.geometry.dispose();
      this.mesh.geometry = geometry;
    } else {
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.name = 'gardens';
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.updateMatrix();
      drawVisibleBlocks(THREE, mesh);
      this.scene.add(mesh);
      this.mesh = mesh;
    }
    this.geometry = geometry;
  }

  _clearMesh() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.geometry?.dispose();
    this.mesh = null;
    this.geometry = null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._clearMesh();
    this.material.dispose();
  }
}
