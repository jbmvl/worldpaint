/*
 * hedgeGeometry — une haie (et un rang de vigne) bâtie comme un buisson.
 * Une chaîne de **lobes** qui se chevauchent (`appendFoliageRow`), faits comme
 * les houppes de `models/treeKit` : sommets désalignés, couleur par facette,
 * sombre au pied et claire en haut, et éclairées par le même programme
 * (`createFurnitureMaterial`, `foliage`) : un ombrage par facette fait lire une
 * masse de feuilles comme de la pierre, et un balayage continu comme un mur.
 *
 * Le budget est celui d'un balayage : peu de triangles par lobe, des lobes
 * espacés. Section et couleurs viennent du profil (`furnitureKit`), la forme du
 * thème (`theme.furniture.hedges`). Tirages ancrés au sol.
 *
 * `hedgeModulation` porte la silhouette longue. `hedgeFacets`, tirage
 * indépendant par ligne d'un balayage, sert le rang de lavande.
 */

import { facetJitter } from './facetJitter.js';
import { GrowingArray } from './facetBuffers.js';
import { pickShare } from './furniturePlacement.js';
import { cellRandomAt, fillRandom, positionSeed } from '../core/groundSeed.js';
import { defaultTheme } from '../themes/default.js';

/** Pas de ré-échantillonnage d'un linéaire balayé, en mètres : il espace ses arêtes. */
export const HEDGE_SAMPLE_M = 0.75;

/**
 * Cotes d'une famille de haie, prises au thème.
 * @param {string} kind `hedge` ou `vineRow`.
 * @param {Object} [shapes] Tranche `theme.furniture.hedges`.
 */
export function hedgeStyleFor(kind, shapes = defaultTheme.furniture.hedges) {
  return shapes?.[kind] ?? defaultTheme.furniture.hedges[kind];
}

/** Réglages par défaut, prêts à l'emploi — le repli de toutes les fonctions. */
export const HEDGE_STYLES = {
  hedge: hedgeStyleFor('hedge'),
};

/**
 * Hauteur et largeur relatives du balayage, ligne par ligne : le relief (ondes
 * de périodes incommensurables, tirées du sol) et la largeur (même idée en
 * travers).
 *
 * @param {Array<{x:number,z:number}>} path Polyligne ré-échantillonnée.
 * @param {Object} [options]
 * @param {number} [options.offset] Décalage latéral de l'axe de balayage.
 * @returns {{up: Float32Array, across: Float32Array}} un facteur par ligne.
 */
export function hedgeModulation(path, { offset = 0 } = {}) {
  const rows = path?.length ?? 0;
  const up = new Float32Array(rows);
  const across = new Float32Array(rows);

  for (let r = 0; r < rows; r++) {
    const { x, z } = path[r];
    const s = x * 0.21 + z * 0.13 + offset;
    // Périodes courtes et longues : la longue donne les bouts taillés à des
    // dates différentes, la courte donne le grain.
    const tall =
      Math.sin(s * 0.9) * 0.42 + Math.sin(s * 0.31 + 1.7) * 0.34 + Math.sin(s * 2.3 + 0.6) * 0.24;
    const wide = Math.sin(s * 1.4 + 2.1) * 0.6 + Math.sin(s * 0.47 + 0.4) * 0.4;
    up[r] = 0.76 + (tall * 0.5 + 0.5) * 0.48;
    across[r] = 0.84 + (wide * 0.5 + 0.5) * 0.34;
  }

  return { up, across };
}

/** Sel réservé aux arêtes facettées, décalé du sel de la famille. */
const FACET_SALT_OFFSET = 30;

/**
 * Le grain d'une haie (`facetJitter`) : hauteur et largeur relatives, et
 * débattement latéral de l'axe en mètres. Modeste par construction : il casse
 * le tube, il ne redessine pas la silhouette de `hedgeModulation`.
 */
export const HEDGE_FACETS = { up: [0.91, 1.09], across: [0.91, 1.09], lateral: [-0.05, 0.05] };

/**
 * Bruit indépendant par ligne du balayage d'une haie, ou d'un rang qui en a
 * la section (vigne, lavande).
 * @param {Object} frame Repère local.
 * @param {Array<{x:number,z:number}>} path Polyligne ré-échantillonnée.
 * @param {number} salt Sel de la haie ou du rang appelant (`style.salt`, ou un
 *        sel dédié pour un mobilier qui n'a pas de style).
 * @returns {{up: Float32Array, across: Float32Array, lateral: Float32Array}}
 */
export function hedgeFacets(frame, path, salt) {
  return facetJitter(frame, path, salt + FACET_SALT_OFFSET, HEDGE_FACETS);
}

/** Côté des plages de teinte d'une haie, en mètres : un buisson ou deux. */
export const HEDGE_TINT_CELL_M = 6;

/** Sel réservé aux plages de teinte, décalé du sel de la famille. */
const TINT_SALT_OFFSET = 40;

/**
 * Teinte d'une haie, ligne par ligne : chaque maille mondiale de
 * `HEDGE_TINT_CELL_M` tire une teinte de la palette du thème, si bien qu'une
 * haie se lit par plages d'essences qui ne virent pas ensemble.
 * @param {Object} frame Repère local.
 * @param {Array<{x:number,z:number}>} path Polyligne ré-échantillonnée.
 * @param {Array<[number[], number]>|null} palette Tranche
 *        `theme.furniture.hedgeTints` : facteurs RVB et leurs parts cumulées.
 * @param {number} salt Sel de la famille de haie.
 * @returns {Float32Array|null} trois facteurs par ligne, `null` sans palette.
 */
export function hedgeTints(frame, path, palette, salt) {
  if (!palette?.length) return null;
  const tints = new Float32Array(path.length * 3);
  for (let r = 0; r < path.length; r++) {
    const tint = pickShare(palette, cellRandomAt(frame, path[r].x, path[r].z, HEDGE_TINT_CELL_M, salt + TINT_SALT_OFFSET));
    tints.set(tint, r * 3);
  }
  return tints;
}

/** Sel réservé aux lobes, décalé du sel de la famille. */
const LOBE_SALT_OFFSET = 50;

/** Abscisse, sur `path` (qui porte ses `distance`), du point le plus proche de `point`. */
export function distanceAlong(path, { x, z }) {
  let best = Infinity, at = 0;
  for (let r = 1; r < path.length; r++) {
    const a = path[r - 1], b = path[r];
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    const gap = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
    if (gap < best) {
      best = gap;
      at = a.distance + (b.distance - a.distance) * t;
    }
  }
  return at;
}

/**
 * Centres des lobes, avec leur tangente et leur rang. Sans `start`, répartis
 * également d'un bout à l'autre. Avec `start` (abscisse de `path[0]` sur une
 * ligne ancrée au sol), aux multiples du pas : un tracé que la portée tronque
 * ne fait pas glisser ses lobes.
 */
export function lobeCentres(path, spacing, lengthM, start) {
  const lengths = [0];
  for (let r = 1; r < path.length; r++) lengths.push(lengths[r - 1] + Math.hypot(path[r].x - path[r - 1].x, path[r].z - path[r - 1].z));
  const total = lengths[path.length - 1];
  if (!(total > 0)) return [];
  const anchored = start !== null;
  const margin = Math.min(lengthM * (anchored ? 0.5 : 0.8), total / 2);
  const first = anchored ? Math.ceil((start + margin) / spacing) : 0;
  const count = anchored
    ? Math.floor((start + total - margin) / spacing) - first + 1
    : Math.max(1, Math.round((total - margin * 2) / spacing) + 1);
  const out = [];
  let r = 1;
  for (let n = 0; n < count; n++) {
    const at = anchored ? (first + n) * spacing - start
      : count === 1 ? total / 2 : margin + ((total - margin * 2) * n) / (count - 1);
    while (r < path.length - 1 && lengths[r] < at) r++;
    const a = path[r - 1], b = path[r];
    const span = lengths[r] - lengths[r - 1] || 1;
    const t = (at - lengths[r - 1]) / span;
    out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: (b.x - a.x) / span, tz: (b.z - a.z) / span, index: first + n, edge: Math.min(at, total - at) });
  }
  return out;
}

/** Tirages d'un lobe avant ceux de ses sommets : penché, hauteur, largeur, longueur, ton, teinte, rotation. */
const LOBE_DRAWS = 7;

/** Bornes de la hauteur relative que donnent ensemble ondes, quinconce et tirage. */
const TALL_RANGE = [0.76 * 0.8 * 0.86, 1.24 * 1.14];

/**
 * Accumulateur d'un feuillage en rang (haie, vigne), au format final : un
 * rang pèse des millions de valeurs, que des tableaux ordinaires gardent sur
 * 8 octets chacune jusqu'à la conversion. Les tableaux naissent à la première
 * face : une relève sans haie ne paie rien.
 */
export function createFoliageBuffer() {
  return { positions: null, colors: null, indices: null };
}

/** Garantit la place de `triangles` triangles disjoints de plus. */
function reserveTriangles(buffer, triangles) {
  if (!buffer.positions) {
    buffer.positions = new GrowingArray(Float32Array);
    buffer.colors = new GrowingArray(Float32Array);
    buffer.indices = new GrowingArray(Uint32Array);
  }
  buffer.positions.reserve(triangles * 9);
  buffer.colors.reserve(triangles * 9);
  buffer.indices.reserve(triangles * 3);
}

/** Un triangle disjoint, d'une seule couleur. */
export function pushFoliageTriangle(buffer, a, b, c, red, green, blue) {
  reserveTriangles(buffer, 1);
  const { positions, colors, indices } = buffer;
  const at = positions.length;
  const p = positions.data;
  p[at] = a[0]; p[at + 1] = a[1]; p[at + 2] = a[2];
  p[at + 3] = b[0]; p[at + 4] = b[1]; p[at + 5] = b[2];
  p[at + 6] = c[0]; p[at + 7] = c[1]; p[at + 8] = c[2];
  const q = colors.data;
  for (let k = at; k < at + 9; k += 3) { q[k] = red; q[k + 1] = green; q[k + 2] = blue; }
  positions.length = colors.length = at + 9;
  const vertex = at / 3;
  const i = indices.length;
  indices.data[i] = vertex; indices.data[i + 1] = vertex + 1; indices.data[i + 2] = vertex + 2;
  indices.length = i + 3;
}

/** Les valeurs posées, telles que les lit `coloredProfileGeometrySteps`. */
export function foliageView(buffer) {
  if (!buffer.positions) return { positions: new Float32Array(0), colors: new Float32Array(0), indices: new Uint32Array(0) };
  const view = (array) => array.data.subarray(0, array.length);
  return { positions: view(buffer.positions), colors: view(buffer.colors), indices: view(buffer.indices) };
}

/**
 * Pose un rang de feuillage dans `buffer`, en triangles disjoints.
 * @param {ReturnType<typeof createFoliageBuffer>} buffer
 * @param {Object} options
 * @param {Object} options.frame Repère local.
 * @param {Array<{x:number,z:number}>} options.path
 * @param {Array<{across:number, up:number, color:number[]}>} options.profile
 *        Section : sa largeur, son pied, sa crête et ses couleurs.
 * @param {Object} options.foliage `{spacingM, lengthM, segments, rings, shade, stagger, heightM}` ;
 *        `heightM` : hauteurs hors sol extrêmes, en mètres (facultatif, à la
 *        place de la crête du profil) ;
 *        `rings` : couples [hauteur, rayon] relatifs, du pied à la crête exclue.
 * @param {number} options.salt Sel de la famille.
 * @param {(x:number, z:number) => number} options.sampleElevation
 * @param {number} [options.offset] Décalage latéral de l'axe.
 * @param {number} [options.lift] Hauteur ajoutée au sol.
 * @param {Array<[number[], number]>|null} [options.tints] Palette de `hedgeTints`.
 * @param {number|null} [options.start] Abscisse ancrée de `path[0]` (`lobeCentres`).
 * @param {((x:number, z:number) => number)|null} [options.stride] Un lobe sur
 *        `stride` (1, 2 ou 4) à cet endroit, chacun allongé d'autant : un
 *        rang lointain garde sa silhouette pour moins de triangles. Les lobes
 *        retenus sont ceux dont l'indice ancré est multiple de `stride`.
 * @returns {Array<{x:number,z:number}>} centres des lobes posés, d'un bout à l'autre.
 */
export function appendFoliageRow(buffer, { frame, path, profile, foliage, salt, sampleElevation, offset = 0, lift = 0, tints = null, start = null, stride = null }) {
  const { spacingM, lengthM, segments, rings, shade, stagger, heightM } = foliage;
  let centres = lobeCentres(path, spacingM, lengthM, start);
  if (stride && start !== null) {
    // Un lobe allongé ne dépasse pas le bout du tracé : près d'un bout, tous les lobes restent.
    for (const c of centres) {
      const wanted = stride(c.x, c.z);
      c.stride = c.edge < lengthM * 1.4 * wanted ? 1 : wanted;
    }
    centres = centres.filter((c) => c.index % c.stride === 0);
  }
  if (!centres.length) return centres;
  // Même convention que `pathFrames` : perpendiculaire gauche `(tz, -tx)`.
  for (const c of centres) { c.x += c.tz * offset; c.z -= c.tx * offset; }

  let half = 0, top = 0, foot = Infinity;
  for (const point of profile) {
    half = Math.max(half, Math.abs(point.across));
    top = Math.max(top, point.up);
    foot = Math.min(foot, point.up);
  }
  const mean = [0, 1, 2].map((k) => profile.reduce((sum, point) => sum + point.color[k], 0) / profile.length);
  const swell = hedgeModulation(centres);
  const palette = hedgeTints(frame, centres, tints, salt);
  // Le sol se lit une fois par lobe ; la pente vient des lobes voisins.
  const heights = centres.map((c) => sampleElevation(c.x, c.z));

  // Des centaines de milliers de lobes par relève : ni fermeture ni tableau par
  // sommet, les coins d'un lobe et ses tirages tiennent dans deux tableaux
  // repris d'un lobe à l'autre. L'ordre des tirages est celui des lectures.
  const faces = segments * (rings.length * 2 - 1);
  const draws = new Float64Array(LOBE_DRAWS + segments * (rings.length * 3 - 1) + 2 + faces);
  const corners = new Float64Array((segments * rings.length + 1) * 3);
  const apex = segments * rings.length * 3;
  const [meanRed, meanGreen, meanBlue] = mean;

  for (let n = 0; n < centres.length; n++) {
    const { x, z, tx, tz, index } = centres[n];
    const grain = centres[n].stride ?? 1;
    const odd = (index / grain) % 2 !== 0;
    fillRandom(positionSeed(frame, x, z, salt + LOBE_SALT_OFFSET), draws, draws.length);
    // Houppes en quinconce, hautes et basses : un amas, pas un chapelet.
    const lean = (odd ? 1 : -1) * half * stagger * (0.4 + draws[0] * 0.6);
    const relative = swell.up[n] * (odd ? 0.8 : 1) * (0.86 + draws[1] * 0.28);
    const tall = heightM
      ? heightM[0] + (heightM[1] - heightM[0]) * (relative - TALL_RANGE[0]) / (TALL_RANGE[1] - TALL_RANGE[0]) - lift - foot
      : (top - foot) * relative;
    const wide = half * swell.across[n] * (0.85 + draws[2] * 0.3) - Math.abs(lean) * 0.5;
    const long = lengthM * grain * (0.85 + draws[3] * 0.3);
    const tone = 1 + (draws[4] - 0.5) * 2 * shade;
    // Une teinte par houppe, comme un arbre : des bandes de couleur suivant la
    // hauteur dessinent un couvercle sur un bloc.
    const own = profile[Math.floor(draws[5] * profile.length)].color;
    const leafRed = meanRed * 0.65 + own[0] * 0.35;
    const leafGreen = meanGreen * 0.65 + own[1] * 0.35;
    const leafBlue = meanBlue * 0.65 + own[2] * 0.35;
    const tintRed = palette ? palette[n * 3] : 1;
    const tintGreen = palette ? palette[n * 3 + 1] : 1;
    const tintBlue = palette ? palette[n * 3 + 2] : 1;
    const turn = draws[6] * Math.PI * 2;
    let d = LOBE_DRAWS;

    // Le pied suit la pente du tracé, d'un bout du lobe à l'autre.
    const behind = Math.max(0, n - 1);
    const ahead = Math.min(centres.length - 1, n + 1);
    const run = Math.hypot(centres[ahead].x - centres[behind].x, centres[ahead].z - centres[behind].z);
    const slope = run ? (heights[ahead] - heights[behind]) / run : 0;
    const ground = heights[n] + lift + foot;

    for (let k = 0, at = 0; k < rings.length; k++) {
      const height = rings[k][0], radius = rings[k][1];
      for (let s = 0; s < segments; s++, at += 3) {
        // Anneaux en quinconce : aucune arête ne monte droit du pied à la cime.
        const angle = turn + ((s + (k % 2) / 2 + (draws[d++] - 0.5) * 0.5) * Math.PI * 2) / segments;
        const reach = radius * (0.82 + draws[d++] * 0.36);
        const up = k ? height + (draws[d++] - 0.5) * 0.3 : height;
        const along = Math.cos(angle) * long * reach;
        const across = Math.sin(angle) * wide * reach;
        corners[at] = x + tx * along + tz * (across + lean);
        corners[at + 1] = ground + slope * along + up * tall;
        corners[at + 2] = z + tz * along - tx * (across + lean);
      }
    }
    const along = (draws[d++] - 0.5) * long * 0.4;
    const across = (draws[d++] - 0.5) * wide * 0.4;
    corners[apex] = x + tx * along + tz * (across + lean);
    corners[apex + 1] = ground + slope * along + tall;
    corners[apex + 2] = z + tz * along - tx * (across + lean);

    reserveTriangles(buffer, faces);
    const positions = buffer.positions.data;
    const colors = buffer.colors.data;
    const indices = buffer.indices.data;
    let p = buffer.positions.length;
    let i = buffer.indices.length;
    for (let k = 0; k < rings.length; k++) {
      const lower = k * segments;
      const upper = lower + segments;
      const last = k === rings.length - 1;
      const height = (rings[k][0] + (last ? 1 : rings[k + 1][0])) / 2;
      for (let f = 0; f < (last ? segments : segments * 2); f++) {
        const s = last ? f : f >> 1;
        const t = (s + 1) % segments;
        let a = lower + s, b = lower + t, c = upper;
        if (!last) {
          // La diagonale suit la quinconce, qui change de sens à chaque anneau.
          if (f % 2) { a = lower + (k % 2 ? s : t); b = upper + t; c = upper + s; }
          else c = upper + (k % 2 ? t : s);
        }
        a *= 3; b *= 3; c *= 3;
        const light = tone * (0.9 + height * 0.28 + (draws[d++] - 0.5) * shade * 0.8);
        const red = Math.min(1, leafRed * light * tintRed);
        const green = Math.min(1, leafGreen * light * tintGreen);
        const blue = Math.min(1, leafBlue * light * tintBlue);
        const vertex = p / 3;
        indices[i++] = vertex; indices[i++] = vertex + 1; indices[i++] = vertex + 2;
        colors[p] = red; colors[p + 1] = green; colors[p + 2] = blue;
        colors[p + 3] = red; colors[p + 4] = green; colors[p + 5] = blue;
        colors[p + 6] = red; colors[p + 7] = green; colors[p + 8] = blue;
        positions[p] = corners[a]; positions[p + 1] = corners[a + 1]; positions[p + 2] = corners[a + 2];
        positions[p + 3] = corners[b]; positions[p + 4] = corners[b + 1]; positions[p + 5] = corners[b + 2];
        positions[p + 6] = corners[c]; positions[p + 7] = corners[c + 1]; positions[p + 8] = corners[c + 2];
        p += 9;
      }
    }
    buffer.positions.length = buffer.colors.length = p;
    buffer.indices.length = i;
  }
  return centres;
}
