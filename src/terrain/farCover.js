/*
 * farCover — ce qui couvre le sol du relief lointain, un identifiant de
 * matière (`surfaceId`) par sommet de sa grille.
 *
 * Les mêmes règles que la carte du sol de la bulle, lues plus grossièrement :
 * l'occupation du sol des tuiles vectorielles au zoom du MNT lointain
 * (`landuse`, puis `landcover`, puis l'eau, chacune par-dessus la
 * précédente), et là où elles se taisent, le trou du pays — la matière que
 * plante une matrice boisée sous `PLANTED_CEILING_M`, celle d'un versant au
 * delà de `gapSteep.grade` (`steepGap.js`), sinon celle du trou. Une seule
 * source de règles : la nappe ne décide rien que la bulle ne décide aussi.
 *
 * Les polygones sont lus en coordonnées de tuile, sans projection : le zoom
 * de la tuile et celui de la bulle sont tous deux Mercator, un sommet de la
 * grille y est un point exact. Chaque sommet prend la matière du polygone qui
 * le contient (pair-impair, trous compris).
 *
 * Une rivière plus étroite qu'une maille ne touche que quelques sommets et se
 * peindrait en pointillé : son polygone n'est pas peint, `farRivers.js` trace
 * son trait. Toute autre eau l'est.
 */

import { surfaceFor, waterSurfaceFor, CLASS_SOURCE_LAYERS, WATER_SOURCE_LAYER } from './surfaceClassification.js';
import { surfaceId, PLANTED_CEILING_M } from './groundClassMap.js';
import { plantedSurfaceForMatrix, gapSurfaceForMatrix, gapSteepSurfaceForMatrix } from '../core/regionInterpretation.js';
import { steepGapMarginOfGrade } from './steepGap.js';
import { finishGeneration } from '../core/generationSteps.js';

/** Couches lues, dans l'ordre où elles se recouvrent. */
const FAR_COVER_LAYERS = [...CLASS_SOURCE_LAYERS, WATER_SOURCE_LAYER];

/** Largeur moyenne, en mailles, sous laquelle un polygone de rivière n'est pas peint. */
const FAR_RIVER_MIN_CELLS = 0.9;

/**
 * Ce que le pays met là où la carte se tait.
 *
 * @param {string|null} matrix Mot de matrice de la région.
 * @param {{unclassified: string, gapSteep?: {grade: number[]}}} terrain `theme.terrain`.
 */
export function farGapRules(matrix, terrain) {
  return {
    gap: surfaceId(gapSurfaceForMatrix(matrix) ?? terrain.unclassified),
    planted: surfaceId(plantedSurfaceForMatrix(matrix)),
    steep: surfaceId(gapSteepSurfaceForMatrix(matrix)),
    steepRange: terrain.gapSteep?.grade ?? null,
  };
}

/**
 * Remplit `kinds` des polygones d'occupation du sol des tuiles. Générateur :
 * une étape par entité, le décodage d'une tuile ne tenant pas dans une image.
 * La géométrie est relue dans le pbf sans passer par `loadGeometry`, dont un
 * objet par point faisait l'essentiel des déchets du montage en montagne.
 *
 * @param {Uint8Array} kinds `side²` identifiants, réécrits là où un polygone couvre.
 * @param {Array<{tile: Object, x: number, y: number, z: number}>} tiles Tuiles vectorielles décodées.
 * @param {{x0: number, y0: number, zoom: number, cells: number, side: number}} grid
 *        Coin de la grille en tuiles de la bulle, zoom de la bulle, mailles par tuile, sommets par côté.
 */
export function* paintFarCoverSteps(kinds, tiles, grid) {
  const scratch = ringScratch(grid.side - 1);
  for (const sourceLayer of FAR_COVER_LAYERS) {
    for (const entry of tiles) {
      const layer = entry?.tile?.layers?.[sourceLayer];
      if (!layer) continue;
      const span = 2 ** (grid.zoom - entry.z);
      const scale = (span * grid.cells) / layer.extent;
      const ox = (entry.x * span - grid.x0) * grid.cells;
      const oy = (entry.y * span - grid.y0) * grid.cells;
      for (let f = 0; f < layer.length; f++) {
        const feature = layer.feature(f);
        if (feature.type !== 3) continue;
        const kind = sourceLayer === WATER_SOURCE_LAYER
          ? waterSurfaceFor(feature.properties)
          : surfaceFor(sourceLayer, feature.properties);
        const id = surfaceId(kind);
        if (!id) continue;
        const ringCount = readRings(feature, scratch, ox, oy, scale);
        const thin = sourceLayer === WATER_SOURCE_LAYER && feature.properties.class === 'river'
          && ringCount && meanWidth(scratch, ringCount) < FAR_RIVER_MIN_CELLS;
        if (ringCount && !thin) fillRings(kinds, grid.side, scratch, ringCount, id);
        yield;
      }
    }
  }
}

/** Largeur moyenne d'un polygone allongé : deux fois son aire sur son périmètre. */
function meanWidth({ points, rings }, ringCount) {
  let area = 0, perimeter = 0;
  for (let r = 0; r < ringCount; r++) {
    const first = rings[r], last = rings[r + 1] - 2;
    for (let a = first, b = last; a <= last; b = a, a += 2) {
      area += (points[b] * points[a + 1] - points[a] * points[b + 1]) / 2;
      perimeter += Math.hypot(points[a] - points[b], points[a + 1] - points[b + 1]);
    }
  }
  return (2 * Math.abs(area)) / (perimeter || 1);
}

/** `paintFarCoverSteps` d'une traite. */
export function paintFarCover(kinds, tiles, grid) {
  finishGeneration(paintFarCoverSteps(kinds, tiles, grid));
}

/** Tampons de `readRings` ; `limit` : dernier indice de la grille. */
export function ringScratch(limit) {
  return { points: new Float64Array(8192), rings: new Int32Array(64), crossings: new Float64Array(4096), limit };
}

/**
 * Anneaux (ou traits) d'une entité, en coordonnées de grille, dans `scratch.points`
 * (x, y alternés) ; `scratch.rings` porte le début de chacun, puis la fin.
 * Rend le nombre d'anneaux, zéro si l'entité est hors de la grille.
 */
export function readRings(feature, scratch, ox, oy, scale) {
  const pbf = feature._pbf;
  pbf.pos = feature._geometry;
  const end = pbf.readVarint() + pbf.pos;
  let cmd = 1, length = 0, x = 0, y = 0, n = 0, rings = 0;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  while (pbf.pos < end) {
    if (length <= 0) {
      const cmdLen = pbf.readVarint();
      cmd = cmdLen & 0x7;
      length = cmdLen >> 3;
      if (length === 0) continue;
    }
    length--;
    if (cmd !== 1 && cmd !== 2) continue;
    x += pbf.readSVarint();
    y += pbf.readSVarint();
    if (cmd === 1) {
      if (rings + 2 > scratch.rings.length) scratch.rings = grow(scratch.rings);
      scratch.rings[rings++] = n;
    }
    if (n + 2 > scratch.points.length) scratch.points = grow(scratch.points);
    const gx = ox + x * scale, gy = oy + y * scale;
    scratch.points[n++] = gx;
    scratch.points[n++] = gy;
    if (gx < left) left = gx;
    if (gx > right) right = gx;
    if (gy < top) top = gy;
    if (gy > bottom) bottom = gy;
  }
  scratch.rings[rings] = n;
  return right < 0 || bottom < 0 || left > scratch.limit || top > scratch.limit ? 0 : rings;
}

function grow(array) {
  const larger = new array.constructor(array.length * 2);
  larger.set(array);
  return larger;
}

/**
 * Sommets entiers contenus dans les anneaux (pair-impair), en grille de
 * `side` de côté : chaque arête dépose ses traversées de ligne, rangées par
 * ligne puis par abscisse dans une seule clé, puis chaque ligne se remplit
 * entre deux traversées.
 */
function fillRings(kinds, side, scratch, ringCount, id) {
  const { points, rings } = scratch;
  const width = side + 4;
  let n = 0;
  for (let r = 0; r < ringCount; r++) {
    const first = rings[r], last = rings[r + 1] - 2;
    for (let a = first, b = last; a <= last; b = a, a += 2) {
      const ya = points[a + 1], yb = points[b + 1];
      if (ya === yb) continue;
      const xa = points[a], xb = points[b];
      const from = Math.max(0, Math.ceil(Math.min(ya, yb)));
      const to = Math.min(side - 1, Math.ceil(Math.max(ya, yb)) - 1);
      for (let j = from; j <= to; j++) {
        if (n === scratch.crossings.length) scratch.crossings = grow(scratch.crossings);
        const x = xa + ((j - ya) / (yb - ya)) * (xb - xa);
        scratch.crossings[n++] = j * width + Math.min(side + 1, Math.max(-1, x)) + 2;
      }
    }
  }
  const crossings = scratch.crossings.subarray(0, n).sort();
  for (let c = 0; c + 1 < n; c += 2) {
    const j = Math.floor(crossings[c] / width);
    const row = j * width + 2;
    const i0 = Math.max(0, Math.ceil(crossings[c] - row)), i1 = Math.min(side - 1, Math.floor(crossings[c + 1] - row));
    for (let i = i0; i <= i1; i++) kinds[j * side + i] = id;
  }
}

/**
 * Comble les sommets que la carte laisse vides par le trou du pays.
 *
 * @param {Uint8Array} kinds
 * @param {Float32Array} heights `side²` altitudes du MNT lointain.
 * @param {ReturnType<typeof farGapRules>} rules
 * @param {{side: number, step: number, origin: {x: number, z: number}, frame: Object}} grid
 *        `step` : pas de la grille en mètres ; `origin` : son coin en mètres locaux.
 */
export function fillFarGap(kinds, heights, rules, grid) {
  const { side, step, origin, frame } = grid;
  const steep = rules.steep && rules.steepRange && frame;
  for (let j = 0, v = 0; j < side; j++) {
    for (let i = 0; i < side; i++, v++) {
      if (kinds[v]) continue;
      const h = heights[v];
      if (rules.planted) {
        kinds[v] = h < PLANTED_CEILING_M ? rules.planted : rules.gap;
        continue;
      }
      if (steep) {
        const at = (di, dj) => heights[Math.min(side - 1, Math.max(0, j + dj)) * side + Math.min(side - 1, Math.max(0, i + di))];
        const grade = Math.hypot(at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1)) / (2 * step);
        if (steepGapMarginOfGrade(frame, rules.steepRange, grade, origin.x + i * step, origin.z + j * step) > 0) {
          kinds[v] = rules.steep;
          continue;
        }
      }
      kinds[v] = rules.gap;
    }
  }
}
