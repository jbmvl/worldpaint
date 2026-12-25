/*
 * footprintOverlap — les empreintes qui se disputent le même sol, réglées
 * avant toute construction.
 *
 * La donnée en pose beaucoup (6 % des bâtiments des lieux enregistrés sont
 * contenus dans un autre, 4 % en chevauchent un autre) : une partie de
 * bâtiment (`building:part`) relevée dans le contour qui la contient, deux
 * relevés voisins qui mordent l'un sur l'autre. Extrudées telles quelles,
 * leurs murs et leurs toits se disputent les pixels.
 *
 * Deux règles, qui ne lisent que la forme et la hauteur des deux empreintes :
 *
 * - **Contenue** : l'empreinte intérieure est une partie du bâtiment. Elle
 *   garde son volume, et l'enveloppe est creusée de son emprise ; plus basse,
 *   elle prend un toit plat (`flatRoof`), adossée au mur de l'enveloppe. Si elle ne
 *   touche pas le bord (le creux serait un trou), elle disparaît quand elle
 *   est plus basse (elle était invisible) et reste telle quelle quand elle est
 *   plus haute (elle sort du toit, sans mur commun).
 * - **Chevauchement** : la plus basse cède le sol commun à la plus haute ; à
 *   hauteur égale, la plus petite cède.
 *
 * Seules les empreintes posées au sol sont réglées : une partie en surplomb
 * (`min_height`) est un étage empilé, pas une rivale. Un chevauchement de
 * quelques décimètres (quantification des tuiles) est laissé : le creuser
 * ajouterait des sommets à toutes les maisons mitoyennes pour rien.
 *
 * Tout est pur et ne dépend que des formes : l'ordre des candidats ne change
 * pas le résultat, la position de l'observateur non plus.
 */

/** Part d'une empreinte qui peut déborder d'une autre et la laisser « contenue » (sommets décalés par la quantification des tuiles). */
export const NESTED_OUTSIDE_SHARE = 0.15;
/** Part d'aire au-delà de laquelle une empreinte contenue est une jumelle à hauteur différente, pas une partie : on n'y touche pas. */
export const NESTED_MAX_AREA_SHARE = 0.8;
/** Le découpeur est grossi de ces quelques centimètres : ses arêtes communes avec l'empreinte coupée se croisent alors franchement. */
export const CARVE_GROWTH_M = [0.02, 0.027, 0.034];
/** Aire retirée en deçà de laquelle on ne creuse pas (au-delà du liseré du grossissement) ; pour une voisine, aussi cette part de l'empreinte : le mur commun de deux mitoyennes. */
export const CARVE_MIN_REMOVED_M2 = 1.5;
export const CARVE_MIN_REMOVED_SHARE = 0.05;
/** Pièce restante en deçà de laquelle elle est abandonnée (un éclat entre deux murs). */
export const CARVE_MIN_PIECE_M2 = 2;
/** Écart de hauteur, en mètres, sous lequel deux empreintes sont « aussi hautes ». */
const SAME_HEIGHT_M = 0.5;

function signedArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j].x * ring[i].z - ring[i].x * ring[j].z;
  return sum / 2;
}

/** Aire d'un anneau `{x, z}`, en m². Pure. */
export function footprintArea(ring) {
  return Math.abs(signedArea(ring));
}

function perimeter(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += Math.hypot(ring[i].x - ring[j].x, ring[i].z - ring[j].z);
  return sum;
}

/** Sans sommets doublés ni point de fermeture, orienté (aire positive). */
function oriented(ring) {
  const open = ring.filter((p, i) => {
    const q = ring[(i + 1) % ring.length];
    return Math.abs(p.x - q.x) > 1e-6 || Math.abs(p.z - q.z) > 1e-6;
  });
  return signedArea(open) < 0 ? open.reverse() : open;
}

function inside(ring, x, z) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}

function centroid(ring) {
  let cx = 0;
  let cz = 0;
  let a2 = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const cross = ring[j].x * ring[i].z - ring[i].x * ring[j].z;
    a2 += cross;
    cx += (ring[j].x + ring[i].x) * cross;
    cz += (ring[j].z + ring[i].z) * cross;
  }
  if (Math.abs(a2) < 1e-9) {
    return { x: ring.reduce((s, p) => s + p.x, 0) / ring.length, z: ring.reduce((s, p) => s + p.z, 0) / ring.length };
  }
  return { x: cx / (3 * a2), z: cz / (3 * a2) };
}

/**
 * Aire de `ring` hors de `other`, en m². Pure. Sert à juger l'imbrication
 * malgré les sommets que la quantification pousse de quelques décimètres
 * hors du contour.
 */
export function areaOutside(ring, other) {
  const rest = carveFootprint(ring, other);
  if (rest !== null) return rest.reduce((s, p) => s + footprintArea(p), 0);
  const c = centroid(ring);
  return inside(other, c.x, c.z) ? 0 : footprintArea(ring);
}

/** Vrai si `inner` tient dans `outer`, au débord de quantification près. Pure. */
export function footprintWithin(inner, outer) {
  return areaOutside(inner, outer) <= NESTED_OUTSIDE_SHARE * footprintArea(inner);
}

/** Anneau poussé vers l'extérieur de `d` mètres, onglets bornés. L'anneau doit être orienté (aire positive). */
function grown(ring, d) {
  const n = ring.length;
  const normals = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    normals.push({ x: (b.z - a.z) / len, z: -(b.x - a.x) / len });
  }
  return ring.map((p, i) => {
    const n1 = normals[(i - 1 + n) % n];
    const n2 = normals[i];
    let mx = n1.x + n2.x;
    let mz = n1.z + n2.z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) return { x: p.x + n1.x * d, z: p.z + n1.z * d };
    mx /= ml;
    mz /= ml;
    const k = Math.min(3, 1 / Math.max(1e-3, mx * n1.x + mz * n1.z));
    return { x: p.x + mx * d * k, z: p.z + mz * d * k };
  });
}

const EDGE_EPSILON = 1e-7;
/** Écart de boîtes, en mètres, au-delà duquel deux arêtes ne se croisent pas, même à `EDGE_EPSILON` près. */
const APART_M = 0.01;

/**
 * Intersections propres de deux anneaux, ou `null` si une intersection tombe
 * sur un sommet ou si deux arêtes se recouvrent (cas dégénéré : le grossissement
 * suivant le lève).
 */
function crossings(a, b) {
  const found = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const q of b) {
    if (q.x < minX) minX = q.x;
    if (q.x > maxX) maxX = q.x;
    if (q.z < minZ) minZ = q.z;
    if (q.z > maxZ) maxZ = q.z;
  }
  for (let i = 0; i < a.length; i++) {
    const p = a[i];
    const p2 = a[i + 1 < a.length ? i + 1 : 0];
    const loX = (p.x < p2.x ? p.x : p2.x) - APART_M, hiX = (p.x > p2.x ? p.x : p2.x) + APART_M;
    const loZ = (p.z < p2.z ? p.z : p2.z) - APART_M, hiZ = (p.z > p2.z ? p.z : p2.z) + APART_M;
    // Deux voisines ne se touchent que par un côté : presque toutes les arêtes s'arrêtent ici.
    if (loX > maxX || hiX < minX || loZ > maxZ || hiZ < minZ) continue;
    const rx = p2.x - p.x;
    const rz = p2.z - p.z;
    for (let j = 0; j < b.length; j++) {
      const q = b[j];
      const q2 = b[j + 1 < b.length ? j + 1 : 0];
      if ((q.x > hiX && q2.x > hiX) || (q.x < loX && q2.x < loX) || (q.z > hiZ && q2.z > hiZ) || (q.z < loZ && q2.z < loZ)) continue;
      const sx = q2.x - q.x;
      const sz = q2.z - q.z;
      const denom = rx * sz - rz * sx;
      const qpx = q.x - p.x;
      const qpz = q.z - p.z;
      if (Math.abs(denom) < 1e-12) {
        // Parallèles : dégénéré seulement si colinéaires et recouvrants.
        if (Math.abs(qpx * rz - qpz * rx) > 1e-9) continue;
        const rr = rx * rx + rz * rz || 1;
        const t0 = (qpx * rx + qpz * rz) / rr;
        const t1 = t0 + (sx * rx + sz * rz) / rr;
        if (Math.max(t0, t1) > -EDGE_EPSILON && Math.min(t0, t1) < 1 + EDGE_EPSILON) return null;
        continue;
      }
      const t = (qpx * sz - qpz * sx) / denom;
      const u = (qpx * rz - qpz * rx) / denom;
      if (t < -EDGE_EPSILON || t > 1 + EDGE_EPSILON || u < -EDGE_EPSILON || u > 1 + EDGE_EPSILON) continue;
      if (t < EDGE_EPSILON || t > 1 - EDGE_EPSILON || u < EDGE_EPSILON || u > 1 - EDGE_EPSILON) return null;
      found.push({ i, j, t, u, x: p.x + rx * t, z: p.z + rz * t });
    }
  }
  return found;
}

/** Liste de parcours d'un anneau, intersections insérées dans l'ordre de chaque arête. */
function woven(ring, hits, edgeKey, paramKey, posKey) {
  const byEdge = new Map();
  for (const h of hits) {
    if (!byEdge.has(h[edgeKey])) byEdge.set(h[edgeKey], []);
    byEdge.get(h[edgeKey]).push(h);
  }
  const list = [];
  for (let i = 0; i < ring.length; i++) {
    list.push({ x: ring[i].x, z: ring[i].z, inter: false, [posKey]: list.length });
    const own = byEdge.get(i);
    if (!own) continue;
    if (own.length > 1) own.sort((m, n) => m[paramKey] - n[paramKey]);
    for (const h of own) {
      h.node[posKey] = list.length;
      list.push(h.node);
    }
  }
  return list;
}

/**
 * Ce qui reste de `subject` une fois `cutter` retiré (Greiner–Hormann sur
 * deux anneaux simples). Le découpeur est grossi de quelques centimètres
 * (`CARVE_GROWTH_M`) : une arête commune, le cas ordinaire d'une partie
 * relevée dans son contour, devient un vrai croisement.
 *
 * @returns {Array<Array<{x:number,z:number}>>|null} les pièces restantes
 *          (éventuellement aucune), ou `null` quand les contours ne se
 *          croisent pas — disjoints, ou l'un dans l'autre : à l'appelant de
 *          trancher.
 */
export function carveFootprint(subject, cutter) {
  const a = oriented(subject);
  const base = oriented(cutter);
  for (const growth of CARVE_GROWTH_M) {
    const b = grown(base, growth);
    const hits = crossings(a, b);
    if (hits === null) continue;
    if (hits.length === 0) return null;
    for (const h of hits) h.node = { x: h.x, z: h.z, inter: true, visited: false };
    const la = woven(a, hits, 'i', 't', 'posA');
    const lb = woven(b, hits, 'j', 'u', 'posB');
    // Une intersection où le sujet sort du découpeur ouvre une pièce.
    for (const h of hits) {
      const next = la[(h.node.posA + 1) % la.length];
      h.node.leaving = !inside(b, (h.node.x + next.x) / 2, (h.node.z + next.z) / 2);
    }
    const pieces = [];
    let broken = false;
    for (const h of hits) {
      const start = h.node;
      if (!start.leaving || start.visited) continue;
      const piece = [];
      let node = start;
      let onA = true;
      let guard = la.length + lb.length + 4;
      for (;;) {
        piece.push({ x: node.x, z: node.z });
        if (node.inter) node.visited = true;
        // Dehors du découpeur, on suit le sujet ; dedans, le découpeur à rebours.
        do {
          node = onA ? la[(node.posA + 1) % la.length] : lb[(node.posB - 1 + lb.length) % lb.length];
          if (!node.inter) piece.push({ x: node.x, z: node.z });
        } while (!node.inter && --guard > 0);
        if (node === start || --guard <= 0) break;
        onA = !onA;
      }
      if (guard <= 0) {
        broken = true;
        break;
      }
      if (piece.length >= 3 && footprintArea(piece) >= CARVE_MIN_PIECE_M2) pieces.push(piece);
    }
    if (broken) continue;
    return pieces;
  }
  return null;
}

/**
 * Les deux empreintes se disputent-elles le sol ? Seules celles posées au
 * sol, dont les hauteurs se recouvrent.
 */
function rivals(p, q) {
  return p.minHeight === 0 && q.minHeight === 0 && p.height > 0 && q.height > 0;
}

/**
 * Règle les empreintes imbriquées ou chevauchantes de `candidates` (voir
 * l'en-tête). Chaque candidat porte `footprint` (anneau `{x, z}` en mètres
 * locaux, point de fermeture admis, ou `null`), `area`, `minX/maxX/minZ/maxZ`.
 * Un candidat creusé est remplacé par une ou plusieurs copies `{ ...candidat,
 * footprint (fermé), area, x, z, minX…, carved: true, whole }` (`whole` : le
 * candidat d'origine, pour qui raisonne sur l'emprise entière) ; à l'appelant
 * de refaire leur anneau géographique.
 *
 * @param {Array} candidates
 * @param {{heightOf:(c:Object)=>number, minHeightOf:(c:Object)=>number}} measure
 * @param {number} [cellM] Maille de la grille de voisinage.
 * @returns {Generator<void, Array>} les candidats, dans leur ordre.
 */
export function* resolveFootprintOverlapsSteps(candidates, { heightOf, minHeightOf }, cellM = 25) {
  const items = candidates.map((c) => ({
    c,
    ring: c.footprint && oriented(c.footprint),
    height: heightOf(c),
    minHeight: minHeightOf(c),
    cutters: [],
    dropped: false,
  }));
  const cells = new Map();
  const cellsOf = (c) => {
    const keys = [];
    for (let i = Math.floor(c.minX / cellM); i <= Math.floor(c.maxX / cellM); i++) {
      for (let j = Math.floor(c.minZ / cellM); j <= Math.floor(c.maxZ / cellM); j++) keys.push(`${i},${j}`);
    }
    return keys;
  };

  let visited = 0;
  for (const item of items) {
    if (++visited % 32 === 0) yield;
    if (!item.ring || item.ring.length < 3) continue;
    const c = item.c;
    const met = new Set();
    for (const key of cellsOf(c)) {
      for (const other of cells.get(key) || []) {
        if (met.has(other)) continue;
        met.add(other);
        const o = other.c;
        if (o.maxX < c.minX || o.minX > c.maxX || o.maxZ < c.minZ || o.minZ > c.maxZ) continue;
        if (!rivals(item, other)) continue;
        const [big, small] = c.area >= o.area ? [item, other] : [other, item];
        if (small.c.area <= NESTED_MAX_AREA_SHARE * big.c.area && footprintWithin(small.ring, big.ring)) {
          // Une partie : elle creuse l'enveloppe. Sans bord commun, le creux
          // serait un trou — la partie basse, invisible, s'en va ; la haute
          // sort du toit sans mur commun et reste.
          if (carveFootprint(big.ring, small.ring) !== null) {
            big.cutters.push({ ring: small.ring, nested: true });
            // Plus basse, elle est adossée à un mur plus haut : une terrasse,
            // pas un comble qui viendrait buter contre lui.
            if (small.height < big.height - SAME_HEIGHT_M) small.flatRoof = true;
          } else if (small.height <= big.height) small.dropped = true;
          continue;
        }
        // Chevauchement : la plus basse cède ; à hauteur égale, la plus petite.
        const lowerFirst = Math.abs(item.height - other.height) >= SAME_HEIGHT_M
          ? (item.height < other.height ? [item, other] : [other, item])
          : [small, big];
        lowerFirst[0].cutters.push({ ring: lowerFirst[1].ring, nested: false });
      }
    }
    for (const key of cellsOf(c)) {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(item);
    }
  }

  const out = [];
  visited = 0;
  for (const item of items) {
    if (item.dropped) continue;
    if (!item.cutters.length) {
      out.push(item.flatRoof ? { ...item.c, flatRoof: true } : item.c);
      continue;
    }
    if (++visited % 16 === 0) yield;
    // L'ordre des découpeurs ne change rien à l'ensemble retiré : on le fixe
    // quand même par l'aire, pour que l'arrondi ne dépende pas des candidats.
    item.cutters.sort((p, q) => footprintArea(q.ring) - footprintArea(p.ring));
    let pieces = [item.ring];
    let changed = false;
    for (const { ring: cutter, nested } of item.cutters) {
      const next = [];
      for (const piece of pieces) {
        const carved = carveFootprint(piece, cutter);
        if (carved === null) {
          // Sans croisement : disjointe (gardée) ou toute dans le découpeur (retirée).
          const c = centroid(piece);
          if (inside(cutter, c.x, c.z) && footprintWithin(piece, cutter)) changed = true;
          else next.push(piece);
          continue;
        }
        const removed = footprintArea(piece) - carved.reduce((s, p) => s + footprintArea(p), 0);
        // Le liseré du grossissement ne compte pas : seul un vrai recouvrement
        // creuse, et une voisine doit mordre franchement.
        const floor = nested ? CARVE_MIN_REMOVED_M2 : Math.max(CARVE_MIN_REMOVED_M2, CARVE_MIN_REMOVED_SHARE * footprintArea(piece));
        if (removed < floor + CARVE_GROWTH_M[0] * perimeter(cutter)) {
          next.push(piece);
          continue;
        }
        next.push(...carved);
        changed = true;
      }
      pieces = next;
    }
    if (!changed) {
      out.push(item.flatRoof ? { ...item.c, flatRoof: true } : item.c);
      continue;
    }
    for (const piece of pieces) {
      const xs = piece.map((p) => p.x);
      const zs = piece.map((p) => p.z);
      const center = centroid(piece);
      out.push({
        ...item.c,
        footprint: [...piece, piece[0]],
        area: footprintArea(piece),
        x: center.x,
        z: center.z,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
        carved: true,
        whole: item.c,
        ...(item.flatRoof && { flatRoof: true }),
      });
    }
  }
  return out;
}
