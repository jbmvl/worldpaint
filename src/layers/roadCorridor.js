/*
 * roadCorridor — l'emprise routière, frontière partagée du paysage : rien
 * (haie, clôture, botte de paille) n'a le droit de la franchir. Module pur,
 * testable sous Node.
 *
 * L'emprise couvre la chaussée plus l'accotement excavé — la même largeur que
 * `roadCut`, importée de là, plutôt que trois marges dispersées qui disaient
 * chacune à peu près la même chose sans le dire.
 *
 * `clipOutsideCorridor` découpe (plutôt que rejette en bloc) une polyligne qui
 * traverse une route, pour ne perdre que le segment réellement dans l'emprise.
 *
 * Ce module ne connaît ni les carrefours ni la hiérarchie des routes : il
 * répond à « suis-je dans l'emprise ? », pour que les couches végétales
 * n'aient jamais à lire le réseau lui-même.
 */

import { ROAD_CUT_M } from '../terrain/roadCut.js';

/**
 * Débord de l'emprise au-delà de la rive de la chaussée, en mètres —
 * l'accotement excavé (`ROAD_CUT_M`). C'est ce que le décor garde libre, et non
 * la largeur à laquelle le terrain est creusé (`roadCut.cutBenchAt`), plus
 * large : de l'herbe pousse sur un accotement en déblai.
 */
export const CORRIDOR_MARGIN_M = ROAD_CUT_M;

/**
 * Pas de sondage le long d'une polyligne, en mètres. Doit rester plus court
 * que la plus étroite des emprises (un sentier, 3,8 m), sinon une haie
 * perpendiculaire pourrait l'enjamber entre deux sondages.
 */
export const CORRIDOR_PROBE_M = 1;

/** Itérations de dichotomie pour situer une traversée (huit passes ≈ 4 mm de précision). */
export const CORRIDOR_BISECT_STEPS = 8;

/**
 * Vrai si un point tombe dans l'emprise d'une chaussée. Sans index, la
 * réponse est « non » : on ne devine pas une route absente.
 *
 * `accept` permet d'ignorer certaines chaussées — ce qui borde une route (son
 * fossé, sa haie de bas-côté) doit ignorer celle-là tout en s'arrêtant net
 * aux rues transversales.
 *
 * @param {Object|null} index Instance `RoadIndex`, ou `null`.
 * @param {number} x Mètres locaux.
 * @param {number} z
 * @param {number} [margin] Débord au-delà de la rive, en mètres.
 * @param {Function|null} [accept] `(segment, index) => boolean`, pour ne
 *        retenir que certaines chaussées.
 * @returns {boolean}
 */
export function inCorridor(index, x, z, margin = CORRIDOR_MARGIN_M, accept = null) {
  if (!index) return false;
  if (!accept) return index.covers(x, z, margin);
  return index.query(x, z, margin, accept) !== null;
}

/**
 * Ne garde que les points hors emprise (bottes de paille, troupeaux, rochers,
 * touffes de fougère). Ne retire rien d'autre que ce qui tombait sur la voirie.
 *
 * @param {Array<{x:number,z:number}>} points
 * @param {Object|null} index Instance `RoadIndex`, ou `null`.
 * @param {number} [margin]
 * @returns {Array<{x:number,z:number}>}
 */
export function filterOutsideCorridor(points, index, margin = CORRIDOR_MARGIN_M) {
  if (!Array.isArray(points)) return [];
  if (!index) return points;
  return points.filter((p) => p && !index.covers(p.x, p.z, margin));
}

/** Marge de sécurité au-delà de la rive stricte de l'emprise, pour `pushOutsideCorridor`. */
export const CORRIDOR_PUSH_CLEARANCE_M = 0.15;

/** Écarts au-delà desquels `pushOutsideCorridor` renonce à repousser un point (carrefours serrés). */
const CORRIDOR_PUSH_ITERATIONS = 4;

/**
 * Écarte un point de l'emprise, sans le supprimer. Ni `filterOutsideCorridor`
 * (retire) ni `clipOutsideCorridor` (coupe) ne conviennent à un contour de
 * parcelle qui longe une route sur toute sa longueur (le bocage) : le couper
 * ne laisserait aucun tronçon dehors, alors que le repousser garde la haie continue.
 *
 * Ni à un objet que la donnée place elle-même sur la chaussée : un arrêt de bus
 * est très souvent porté par le tracé de la route (`stop_position`), et le
 * retirer ferait disparaître un objet réel. On l'écarte.
 *
 * @param {number} x
 * @param {number} z
 * @param {Object|null} index Instance `RoadIndex`, ou `null`.
 * @param {number} [margin]
 * @param {number} [clearance] Débord au-delà de la rive stricte, pour ne pas
 *        reposer le point exactement dessus.
 * @returns {{x:number,z:number}} le point, inchangé s'il est déjà hors emprise.
 */
export function pushPointOutsideCorridor(x, z, index, margin = CORRIDOR_MARGIN_M, clearance = CORRIDOR_PUSH_CLEARANCE_M) {
  if (!index) return { x, z };
  let px = x;
  let pz = z;
  // Plusieurs passes : s'écarter d'une chaussée peut retomber dans celle d'un carrefour voisin.
  for (let i = 0; i < CORRIDOR_PUSH_ITERATIONS; i++) {
    const hit = index.query(px, pz, margin);
    if (!hit) return { x: px, z: pz };

    const a = hit.segment.path[hit.row];
    const b = hit.segment.path[Math.min(hit.segment.path.length - 1, hit.row + 1)];
    const nx = a.x + (b.x - a.x) * hit.t;
    const nz = a.z + (b.z - a.z) * hit.t;

    let dx = px - nx;
    let dz = pz - nz;
    let len = hit.distance;
    if (len < 1e-6) {
      // Point pile sur l'axe : écarté perpendiculairement à la marche (arbitraire mais déterministe).
      const tx = b.x - a.x;
      const tz = b.z - a.z;
      const tl = Math.hypot(tx, tz) || 1;
      dx = tz / tl;
      dz = -tx / tl;
      len = 1;
    }

    const need = hit.segment.halfWidth + margin + clearance;
    const scale = need / len;
    px = nx + dx * scale;
    pz = nz + dz * scale;
  }
  return { x: px, z: pz };
}

/**
 * Écarte de l'emprise chaque point d'une polyligne, sans jamais l'interrompre
 * (application point par point de `pushPointOutsideCorridor`).
 *
 * @param {Array<{x:number,z:number}>} points
 * @param {Object|null} index Instance `RoadIndex`, ou `null`.
 * @param {number} [margin]
 * @param {number} [clearance]
 * @returns {Array<{x:number,z:number,distance:number}>}
 */
export function pushOutsideCorridor(
  points,
  index,
  margin = CORRIDOR_MARGIN_M,
  clearance = CORRIDOR_PUSH_CLEARANCE_M
) {
  if (!Array.isArray(points)) return [];
  if (!index) return points;
  const moved = points.map((p) => pushPointOutsideCorridor(p.x, p.z, index, margin, clearance));
  return withDistances(moved);
}

/** Perpendiculaire à gauche de la marche, ligne par ligne. Convention de `pathFrames`. */
function perpendiculars(path) {
  const rows = path.length;
  const out = new Float64Array(rows * 2);
  for (let r = 0; r < rows; r++) {
    const prev = path[Math.max(0, r - 1)];
    const next = path[Math.min(rows - 1, r + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const length = Math.hypot(tx, tz) || 1;
    tx /= length;
    tz /= length;
    // px = tz, pz = -tx : même repère qu'`appendProfile`.
    out[r * 2] = tz;
    out[r * 2 + 1] = -tx;
  }
  return out;
}

/**
 * Point de la polyligne d'origine à l'abscisse `(row, t)`. Le sondage, lui,
 * se fait sur la ligne décalée de `offset` (voir `inside`) — même paramétrisation.
 */
function pointAt(path, row, t) {
  const a = path[row];
  const b = path[Math.min(path.length - 1, row + 1)];
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

/** Recompose un tronçon : ses distances repartent de zéro. */
function withDistances(points) {
  const out = [];
  let travelled = 0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) {
      const step = Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
      // Un sommet dupliqué casserait `spacedAlongPath` (division par l'écart entre deux lignes).
      if (step < 1e-6) continue;
      travelled += step;
    }
    out.push({ x: points[i].x, z: points[i].z, distance: travelled });
  }
  return out;
}

/**
 * Découpe une polyligne en tronçons hors emprise routière : sondage à pas fin
 * (`CORRIDOR_PROBE_M`, pas seulement les sommets), et dichotomie pour situer
 * chaque traversée au millimètre.
 *
 * `offset` sonde l'emprise là où l'objet sera réellement posé (une haie de
 * bas-côté à deux mètres de la rive, un fossé à un mètre cinquante), même
 * convention qu'`appendProfile`, mais rend des tronçons exprimés sur la ligne
 * d'origine.
 *
 * @param {Array<{x:number,z:number}>} path Polyligne, telle que la rend
 *        `resamplePath`. Les `distance` fournies sont ignorées et recalculées.
 * @param {Object|null} index Instance `RoadIndex`, ou `null` — sans réseau, la
 *        polyligne ressort entière.
 * @param {number} [margin] Débord de l'emprise, en mètres.
 * @param {Object} [options]
 * @param {number} [options.offset]    Décalage latéral de l'objet, en mètres.
 * @param {number} [options.minLength] Longueur en deçà de laquelle un tronçon
 *        ne vaut pas la peine d'être posé, en mètres.
 * @param {number} [options.probe]     Pas de sondage, en mètres.
 * @param {Function|null} [options.accept] Chaussées à prendre en compte — voir
 *        `inCorridor`. Un fossé ignore la route qu'il longe, pas les autres.
 * @returns {Array<Array<{x:number,z:number,distance:number}>>} tronçons, dont
 *          les distances repartent de zéro — c'est ce qu'attendent
 *          `spacedAlongPath` et `appendRibbon`.
 */
export function clipOutsideCorridor(
  path,
  index,
  margin = CORRIDOR_MARGIN_M,
  { offset = 0, minLength = 0, probe = CORRIDOR_PROBE_M, accept = null } = {}
) {
  const rows = path?.length ?? 0;
  if (rows < 2) return [];

  const keep = (points) => {
    if (points.length < 2) return null;
    const run = withDistances(points);
    if (run.length < 2) return null;
    if (run[run.length - 1].distance < minLength) return null;
    return run;
  };

  if (!index) {
    const whole = keep(path);
    return whole ? [whole] : [];
  }

  const perp = perpendiculars(path);
  const step = Math.max(probe, 0.05);
  // Sondage sans allocation (coût dominé par le ramasse-miettes sinon, vu le nombre de contours).
  const inside = (row, t) => {
    const a = path[row];
    const b = path[Math.min(rows - 1, row + 1)];
    const next = Math.min(rows - 1, row + 1);
    let x = a.x + (b.x - a.x) * t;
    let z = a.z + (b.z - a.z) * t;
    if (offset) {
      x += (perp[row * 2] + (perp[next * 2] - perp[row * 2]) * t) * offset;
      z += (perp[row * 2 + 1] + (perp[next * 2 + 1] - perp[row * 2 + 1]) * t) * offset;
    }
    return inCorridor(index, x, z, margin, accept);
  };

  /** Abscisse de la traversée entre deux sondages d'états opposés, dans l'espace `(row, t)` de la ligne d'origine. */
  const crossing = (row, tA, tB) => {
    let low = tA;
    let high = tB;
    const stateLow = inside(row, low);
    for (let i = 0; i < CORRIDOR_BISECT_STEPS; i++) {
      const mid = (low + high) * 0.5;
      if (inside(row, mid) === stateLow) low = mid;
      else high = mid;
    }
    return (low + high) * 0.5;
  };

  const runs = [];
  let current = null;
  let state = inside(0, 0);
  if (!state) current = [pointAt(path, 0, 0)];

  for (let row = 0; row < rows - 1; row++) {
    const a = path[row];
    const b = path[row + 1];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    if (span < 1e-6) continue;

    // Écarte d'un coup les tronçons sans chaussée dans leur voisinage (la plupart, en rase campagne).
    if (!state && typeof index.mayCover === 'function') {
      const reach = Math.abs(offset) + margin;
      const clearOfRoads = !index.mayCover(
        Math.min(a.x, b.x) - reach,
        Math.min(a.z, b.z) - reach,
        Math.max(a.x, b.x) + reach,
        Math.max(a.z, b.z) + reach
      );
      if (clearOfRoads) {
        if (current) current.push({ x: b.x, z: b.z });
        continue;
      }
    }

    // Sondages intermédiaires plus le sommet d'arrivée (sinon une traversée pile au sommet serait manquée).
    const steps = Math.max(1, Math.ceil(span / step));
    let previousT = 0;

    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const next = inside(row, t);

      if (next !== state) {
        const tc = crossing(row, previousT, t);
        const point = pointAt(path, row, tc);
        if (state) {
          // On sort de l'emprise : un tronçon commence au point de sortie.
          current = [point];
        } else {
          // On y entre : le tronçon en cours s'arrête au point d'entrée.
          if (current) {
            current.push(point);
            const run = keep(current);
            if (run) runs.push(run);
          }
          current = null;
        }
        state = next;
      }

      previousT = t;
    }

    // Le sommet d'arrivée rejoint le tronçon en cours (les sondages n'en posent pas).
    if (!state && current) current.push({ x: b.x, z: b.z });
  }

  if (current) {
    const run = keep(current);
    if (run) runs.push(run);
  }

  return runs;
}

/**
 * Part d'aire en deçà de laquelle une empreinte découpée ne vaut plus d'être
 * bâtie : ce qui reste d'une maison entièrement posée sur la chaussée.
 */
export const CORRIDOR_CLIP_MIN_AREA = 0.12;

/** Aire (signée) d'un anneau `{x, z}`. */
function ringArea2(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j].x * ring[i].z - ring[i].x * ring[j].z;
  }
  return sum / 2;
}

/** Vrai si `p` est au-delà d'un bout de `path` de plus de `reach`, le long de son dernier tronçon. */
function beyondPathEnd(path, p, reach) {
  const last = path.length - 1;
  for (const [end, from] of [[path[0], path[1]], [path[last], path[last - 1]]]) {
    const dx = end.x - from.x;
    const dz = end.z - from.z;
    const length = Math.hypot(dx, dz);
    if (length > 1e-6 && ((p.x - end.x) * dx + (p.z - end.z) * dz) / length > reach) return true;
  }
  return false;
}

/**
 * Jeu d'une coupe (m). Les arêtes d'une rue droite coupent toutes sur la même
 * ligne : sans jeu, un sommet déjà posé dessus est dedans ou dehors selon
 * l'arrondi du repère.
 */
const CUT_SLACK_M = 0.02;

/**
 * Coupe un anneau par un demi-plan : ne garde que ce qui est du côté vers
 * lequel pointe `(nx, nz)` depuis `(ax, az)`. Sutherland–Hodgman.
 */
function clipRingByHalfPlane(ring, ax, az, nx, nz) {
  const out = [];
  const rows = ring.length;
  for (let i = 0; i < rows; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % rows];
    const da = (a.x - ax) * nx + (a.z - az) * nz;
    const db = (b.x - ax) * nx + (b.z - az) * nz;

    if (da >= -CUT_SLACK_M) out.push(a);
    if ((da >= -CUT_SLACK_M) !== (db >= -CUT_SLACK_M) && Math.max(da, db) > CUT_SLACK_M) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  return out;
}

/** Pente de la direction qui range les arêtes : oblique, pour que deux arêtes d'une rue droite n'y soient pas à égalité. */
const EDGE_RANK_SLANT = 0.618034;

/**
 * Retire d'une empreinte ce qui empiète sur une chaussée.
 *
 * ## Pourquoi une découpe, et pas un rejet
 *
 * La donnée pose parfois un bâtiment à cheval sur la route : le tracé de la
 * voie et le contour du bâti viennent de deux relevés différents, et rien dans
 * le schéma ne les réconcilie. Rejeter le bâtiment ferait un trou dans un
 * village pour un défaut de quelques dizaines de centimètres ; le laisser
 * met un mur au milieu de la chaussée. On rabote donc ce qui dépasse, et la
 * façade vient s'aligner sur la rive — ce qu'elle fait en vrai.
 *
 * ## Ce que la découpe fait exactement
 *
 * Chaque arête de chaussée dont l'emprise touche l'empreinte lui applique un
 * demi-plan parallèle à elle, à la distance de sa rive. Un demi-plan, et non le
 * gabarit exact de l'arête : soustraire une forme convexe d'un polygone
 * quelconque demande une algèbre booléenne complète, alors qu'une chaussée est
 * découpée tous les cinq mètres, si bien que les demi-plans successifs suivent
 * la rive d'assez près. Une coupe qui retirerait un sommet au-delà du bout de
 * la voie, hors de toute emprise, n'est pas faite : une allée qui s'arrête
 * dans le creux d'un bâtiment en C (la cour d'une arène) en trancherait une
 * aile entière.
 *
 * @param {Array<{x:number,z:number}>} ring Empreinte, en mètres locaux.
 * @param {Object|null} index Instance `RoadIndex`, ou `null`.
 * @param {number} [margin] Débord au-delà de la rive, en mètres.
 * @param {number} [minArea] Part de l'aire d'origine en deçà de laquelle on
 *        rend `null` : le bâtiment était sur la route, pas à côté.
 * @returns {Array<{x:number,z:number}>|null} l'empreinte, inchangée si elle
 *          n'empiétait pas ; `null` s'il n'en reste rien.
 */
export function clipPolygonOutsideCorridor(
  ring,
  index,
  margin = CORRIDOR_MARGIN_M,
  minArea = CORRIDOR_CLIP_MIN_AREA
) {
  if (!Array.isArray(ring) || ring.length < 3) return ring;
  if (!index || typeof index.forEachNear !== 'function') return ring;

  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  if (!Number.isFinite(minX)) return ring;

  const before = Math.abs(ringArea2(ring));
  let out = ring;

  const edges = [];
  index.forEachNear(minX, minZ, maxX, maxZ, (segment, row) => {
    const path = segment?.path;
    if (!path || row + 1 >= path.length) return;
    // Une ligne d'ouvrage ne touche pas le sol : un bâtiment sous un viaduc
    // n'a pas à être raboté.
    if (segment.works?.[row] && segment.works[row + 1]) return;
    const a = path[row];
    const b = path[row + 1];
    // Une arête dont le gabarit (`cut`), même pris en diagonale, n'atteint pas la boîte ne coupe rien.
    const far = 1.5 * (segment.halfWidth + margin + CORRIDOR_PUSH_CLEARANCE_M);
    if ((a.x > b.x ? a.x : b.x) + far < minX || (a.x < b.x ? a.x : b.x) - far > maxX) return;
    if ((a.z > b.z ? a.z : b.z) + far < minZ || (a.z < b.z ? a.z : b.z) - far > maxZ) return;
    edges.push({ segment, row, rank: a.x + b.x + (a.z + b.z) * EDGE_RANK_SLANT });
  });
  // Chaque coupe change l'empreinte que la suivante examine : l'ordre vient du
  // sol, pas des cases de l'index ni de l'arrivée des tuiles.
  edges.sort((p, q) => p.rank - q.rank);

  for (const { segment, row } of edges) cut(segment, row);

  function cut(segment, row) {
    if (!out || out.length < 3) return;
    const path = segment.path;
    const a = path[row];
    const b = path[row + 1];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const length = Math.hypot(tx, tz);
    if (length < 1e-6) return;
    tx /= length;
    tz /= length;
    // La garde de `pushOutsideCorridor`, pour la même raison : un mur posé
    // exactement sur la rive est encore dans l'emprise, au bit près.
    const reach = segment.halfWidth + margin + CORRIDOR_PUSH_CLEARANCE_M;

    // De quel côté de l'axe se tient l'empreinte : le signe de la moyenne de
    // ses sommets. Pris sur toute l'empreinte et non sur son sommet le plus
    // enfoncé, sinon un bâtiment posé pile sur l'axe basculerait d'un côté ou
    // de l'autre selon le sommet examiné en premier.
    let side = 0;
    let overlaps = false;
    for (const p of out) {
      const across = (p.x - a.x) * tz - (p.z - a.z) * tx;
      side += across;
      if (!overlaps) {
        const along = (p.x - a.x) * tx + (p.z - a.z) * tz;
        // Dans le gabarit de l'arête : entre ses deux bouts, à moins d'une rive.
        if (along >= -reach && along <= length + reach && Math.abs(across) < reach - CUT_SLACK_M) overlaps = true;
      }
    }
    if (!overlaps) return;

    // Normale sortante : vers le côté où se tient l'empreinte.
    const sign = side >= 0 ? 1 : -1;
    const nx = tz * sign;
    const nz = -tx * sign;
    const ox = a.x + nx * reach;
    const oz = a.z + nz * reach;
    // Le demi-plan est infini, la voie non : il ne retire pas ce qui est
    // au-delà du bout de la voie et hors de toute emprise — l'aile d'une arène
    // dont l'allée d'entrée s'arrête dans la cour.
    for (const p of out) {
      if ((p.x - ox) * nx + (p.z - oz) * nz >= -CUT_SLACK_M) continue;
      if (beyondPathEnd(path, p, reach) && !index.covers(p.x, p.z, margin)) return;
    }
    out = clipRingByHalfPlane(out, ox, oz, nx, nz);
  }

  if (!out || out.length < 3) return null;
  if (out === ring) return ring;
  if (Math.abs(ringArea2(out)) < before * minArea) return null;
  return out;
}
