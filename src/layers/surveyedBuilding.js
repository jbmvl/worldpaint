/*
 * surveyedBuilding — un grand édifice bâti sur ses vraies formes : les volumes
 * qu'OpenStreetMap lui relève (`core/landmarks/`), chacun avec sa cote, son
 * toit et ses couleurs. Ni clocher ni coupole n'y est inventé ; un comble ou une
 * hauteur que le relevé tait se déclare édifice par édifice
 * (`scripts/landmarks/list.mjs`), jamais ici.
 *
 * Le plan (`surveyedPlan`) est du calcul pur, en mètres autour du point de
 * l'édifice, hauteurs comptées depuis son parvis ; il ne dépend ni du sol ni de
 * l'observateur, et se garde d'une reconstruction à l'autre. Seule la pose
 * (`appendSurveyed`) connaît le terrain.
 *
 * Un toit est un maximum de groupes de plans, chaque groupe valant son plan le
 * plus bas ; coupoles, bulbes et flèches sont des couronnes qui se resserrent
 * vers leur centre.
 */
import { pointInRing } from './furniturePlacement.js';
import { insetRing } from './cityBlock.js';
import { clipHalfPlane, orientedBox, ringArea, roofSnowColor } from './roofGeometry.js';
import { srgb } from '../core/color.js';

/** Pas d'échantillonnage d'un mur, pour savoir quel volume le cache. */
const RUN_STEP_M = 2;
/** Écart au nu du mur où l'on regarde ce qu'il y a devant et derrière. */
const PROBE_M = 0.3;
/** Deux échantillons voisins restent le même pan tant que ce qui les cache varie moins. */
const RUN_SPREAD_M = 2;
const BURIED_M = 0.6;
const CURVED = new Set(['pyramid', 'dome', 'onion']);
/** Retrait d'un comble `attic` par mètre de hauteur : un brisis raide. */
export const ATTIC_LEAN = 0.42;
/** Sous cette aire, un morceau de tuile est un pinacle ou un pilier, pas un voisin. */
const SCRAP_M2 = 12;
const SCRAP_REACH_M = 4;
/** En deçà, un volume en encorbellement est une tourelle, pas une travée. */
const CORBEL_M2 = 12;
const ANNEX_M2 = 150;

const quarter = (n) => Array.from({ length: n + 1 }, (_, i) => [Math.cos((i / n) * Math.PI / 2), Math.sin((i / n) * Math.PI / 2)]);
/** Couronnes d'un toit à centre : `[part du rayon, part de la hauteur]`. */
const PROFILES = {
  pyramid: [[1, 0], [0, 1]],
  dome: quarter(5),
  onion: [[1, 0], [1.13, 0.1], [1.17, 0.22], [1.06, 0.36], [0.72, 0.52], [0.34, 0.66], [0.12, 0.8], [0, 1]],
};

const signedArea = (ring) => ring.reduce((s, p, i) => {
  const q = ring[(i + 1) % ring.length];
  return s + p.x * q.z - q.x * p.z;
}, 0) / 2;

const pairs = (flat) => {
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i] / 10, z: flat[i + 1] / 10 });
  return out;
};

/** Les groupes de plans d'un toit, en part 0..1 de sa hauteur. */
function roofGroups(ring, { roof, dir = null, across = false }) {
  const box = orientedBox(ring);
  if (!box) return null;
  // Azimut boussole → direction du plan (x est, z sud).
  const heading = dir === null ? null : { x: Math.sin(dir * Math.PI / 180), z: -Math.cos(dir * Math.PI / 180) };
  let angle = box.angle + (across ? Math.PI / 2 : 0);
  if (heading) angle = Math.atan2(heading.z, heading.x) + Math.PI / 2;
  const u = { x: Math.cos(angle), z: Math.sin(angle) };
  const v = { x: -u.z, z: u.x };
  const reach = (axis) => {
    const values = ring.map((p) => p.x * axis.x + p.z * axis.z);
    const low = Math.min(...values), high = Math.max(...values);
    return { mid: (low + high) / 2, half: Math.max(0.05, (high - low) / 2) };
  };
  const U = reach(u), V = reach(v);
  // `k0 + k · (distance signée à l'axe)`, réécrit en `a + b·x + c·z`.
  const along = (axis, R, k0, k) => ({ a: k0 - k * R.mid, b: k * axis.x, c: k * axis.z });
  /** Les deux pans qui montent de `low` au mur jusqu'à `low + slope·retrait`. */
  const both = (axis, R, low, slope) => [along(axis, R, low + slope * R.half, -slope), along(axis, R, low + slope * R.half, slope)];
  const gable = both(v, V, 0, 1 / V.half);
  const short = Math.min(U.half, V.half);

  if (roof === 'skillion') {
    const down = heading ?? v;
    const R = reach(down);
    return [[along(down, R, 0.5, -0.5 / R.half)]];
  }
  if (roof === 'hip') return [[...gable, ...both(u, U, 0, 1 / short)]];
  if (roof === 'mansard') {
    const inset = short * 0.22, low = 0.68;
    const cap = (1 - low) / (short - inset);
    return [[v, V], [u, U]].reduce((group, [axis, R]) => {
      group[0].push(...both(axis, R, 0, low / inset), ...both(axis, R, low - cap * inset, cap));
      return group;
    }, [[]]);
  }
  if (roof === 'gambrel') {
    const inset = V.half * 0.35, low = 0.65;
    const cap = (1 - low) / (V.half - inset);
    return [[...both(v, V, 0, low / inset), ...both(v, V, low - cap * inset, cap)]];
  }
  if (roof === 'round') {
    const arc = quarter(3);
    const planes = [];
    for (let i = 0; i < 3; i++) {
      const [r0, h0] = arc[i], [r1, h1] = arc[i + 1];
      const slope = (h1 - h0) / ((r0 - r1) * V.half);
      planes.push(...both(v, V, h0 - slope * (1 - r0) * V.half, slope));
    }
    return [planes];
  }
  if (roof === 'cross') return [gable, both(u, U, 0, 1 / U.half)];
  return [gable];
}

const at = (plane, p) => plane.a + plane.b * p.x + plane.c * p.z;
const lowest = (group, p) => group.reduce((least, plane) => Math.min(least, at(plane, p)), Infinity);

/** Le contour rentré d'un comble ; la couture d'une cour, parcourue deux fois, ne bouge pas. */
export function atticRing(outline, inset, shares = [1, 0.6, 0.3]) {
  const ring = signedArea(outline) < 0 ? outline.slice().reverse() : outline;
  const key = (p, q) => `${p.x},${p.z},${q.x},${q.z}`;
  const next = (i) => ring[(i + 1) % ring.length];
  const edges = new Set(ring.map((p, i) => key(p, next(i))));
  const seam = ring.map((p, i) => edges.has(key(next(i), p)));
  for (const share of shares) {
    const inner = insetRing(ring, seam.map((s) => (s ? 0 : inset * share)));
    if (inner) return inner;
  }
  return null;
}

/** Un volume relevé, mis en mètres, avec son champ de hauteur. */
function volumeOf(part, index) {
  let ring = pairs(part.ring);
  if (signedArea(ring) < 0) ring = ring.reverse();
  const top = part.h / 10, bottom = (part.min ?? 0) / 10, rise = (part.rh ?? 0) / 10;
  const eaves = top - rise;
  const curved = rise > 0 && CURVED.has(part.roof);
  const attic = rise > 0 && part.roof === 'attic' ? atticRing(ring, rise * ATTIC_LEAN) : null;
  const groups = rise > 0 && !curved && part.roof !== 'attic' ? roofGroups(ring, part) : null;
  const xs = ring.map((p) => p.x), zs = ring.map((p) => p.z);
  const box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
  return {
    part, index, ring, top, bottom, rise, eaves, groups, curved, attic, box,
    area: ringArea(ring),
    holds: (p) => p.x >= box[0] && p.x <= box[2] && p.z >= box[1] && p.z <= box[3] && pointInRing(ring, p.x, p.z),
    heightAt: groups
      ? (p) => eaves + rise * Math.min(1, Math.max(0, Math.max(...groups.map((g) => lowest(g, p)))))
      : () => eaves,
  };
}

/** Un volume suspendu au-dessus d'un toit en pointe descend jusqu'à l'égout qui le porte. */
function seat(volumes) {
  for (const v of volumes) {
    if (v.bottom <= 0) continue;
    const c = { x: (v.box[0] + v.box[2]) / 2, z: (v.box[1] + v.box[3]) / 2 };
    const under = volumes.filter((o) => o !== v && o.bottom < v.bottom && o.holds(c));
    if (under.some((o) => o.heightAt(c) >= v.bottom - 0.3)) continue;
    const roofs = under.filter((o) => o.curved && o.top >= v.bottom - 0.5).map((o) => o.eaves);
    if (roofs.length) v.bottom = Math.max(...roofs);
  }
}

const larger = (a, b) => a.area > b.area || (a.area === b.area && a.index < b.index);

/** Jusqu'où le mur de `own` est caché en un point, ou `-Infinity`. */
function hiddenUpTo(own, volumes, outside, inside) {
  if (own.holds(outside)) return Infinity; // la couture d'une cour : le volume continue de l'autre côté
  let level = -Infinity;
  for (const other of volumes) {
    if (other === own) continue;
    const covers = other.holds(outside) || (larger(other, own) && other.holds(inside));
    if (covers && other.bottom <= Math.max(own.bottom, level) + 0.3) level = Math.max(level, other.heightAt(outside));
  }
  return level;
}

/** Les pans d'un mur, coupés là où ce qui le cache change et où le toit se brise. */
function planWall(own, volumes, a, b, plan) {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 0.05) return;
  const nx = (b.z - a.z) / length, nz = -(b.x - a.x) / length;
  const point = (t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  const count = Math.max(1, Math.min(60, Math.ceil(length / RUN_STEP_M)));
  const levelAt = (t) => {
    const p = point(t);
    return hiddenUpTo(own, volumes, { x: p.x + nx * PROBE_M, z: p.z + nz * PROBE_M }, { x: p.x - nx * PROBE_M, z: p.z - nz * PROBE_M });
  };
  /** Où le niveau quitte celui du sondage précédent : un pilier plus étroit que le pas laisserait sinon une fente. */
  const turnAt = (i, before) => {
    let from = (i - 0.5) / count, to = (i + 0.5) / count;
    for (let k = 0; k < 6; k++) {
      const middle = (from + to) / 2, level = levelAt(middle);
      if (level === before || Math.abs(level - before) < RUN_SPREAD_M) from = middle; else to = middle;
    }
    return (from + to) / 2;
  };
  const runs = [];
  let before = null;
  for (let i = 0; i < count; i++) {
    const level = levelAt((i + 0.5) / count);
    const run = runs.at(-1);
    const low = Math.min(run?.low, level), high = Math.max(run?.high, level);
    if (run && (run.low === level || high - low < RUN_SPREAD_M)) Object.assign(run, { low, high, to: (i + 1) / count });
    else {
      const from = run ? turnAt(i, before) : 0;
      if (run) run.to = from;
      runs.push({ from, to: (i + 1) / count, low: level, high: level });
    }
    before = level;
  }

  const cuts = [];
  const planes = own.groups?.flat() ?? [];
  for (let j = 0; j < planes.length; j++) for (let k = j + 1; k < planes.length; k++) {
    const d0 = at(planes[j], a) - at(planes[k], a), d1 = at(planes[j], b) - at(planes[k], b);
    if (d0 * d1 < 0) cuts.push(d0 / (d0 - d1));
  }

  for (const run of runs) {
    // `null` : le mur descend jusqu'au sol.
    const bottom = run.low === -Infinity ? (own.bottom > 0 ? own.bottom : null) : Math.max(run.low, own.bottom);
    const floor = bottom ?? 0;
    const stops = [run.from, ...cuts.filter((t) => t > run.from + 1e-4 && t < run.to - 1e-4).sort((s, t) => s - t), run.to];
    let least = Infinity;
    for (let i = 1; i < stops.length; i++) {
      const p = point(stops[i - 1]), q = point(stops[i]);
      const p1 = own.heightAt(p), q1 = own.heightAt(q);
      least = Math.min(least, p1, q1);
      if (Math.max(p1, q1) <= floor + 0.02) continue;
      plan.walls.push({ a: p, b: q, nx, nz, bottom, topA: Math.max(floor, p1), topB: Math.max(floor, q1), volume: own.index });
    }
    if (least > floor + 1) {
      plan.bays.push({ a: point(run.from), b: point(run.to), nx, nz, bottom, top: least, slender: own.top > 25 && own.area < 260 });
    }
  }
}

/** Les triangles d'un toit, versés dans `positions` ; la normale s'en déduit. */
function planRoof(own, faces, positions) {
  const { ring, eaves, rise, groups } = own;
  const fan = (points) => { for (let i = 1; i < points.length - 1; i++) positions.push(...points[0], ...points[i], ...points[i + 1]); };
  if (own.curved) {
    const area = signedArea(ring) || 1;
    const c = ring.reduce((s, p, i) => {
      const q = ring[(i + 1) % ring.length];
      const k = (p.x * q.z - q.x * p.z) / (6 * area);
      return { x: s.x + (p.x + q.x) * k, z: s.z + (p.z + q.z) * k };
    }, { x: 0, z: 0 });
    const profile = PROFILES[own.part.roof];
    const lift = (p, [r, h]) => [c.x + (p.x - c.x) * r, eaves + rise * h, c.z + (p.z - c.z) * r];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      for (let k = 1; k < profile.length; k++) {
        const low = profile[k - 1], high = profile[k];
        if (high[0] === 0) fan([lift(p, low), lift(p, high), lift(q, low)]);
        else fan([lift(p, low), lift(p, high), lift(q, high), lift(q, low)]);
      }
    }
    return;
  }
  if (own.attic) {
    const { attic } = own;
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      if (Math.hypot(attic[i].x - ring[i].x, attic[i].z - ring[i].z) + Math.hypot(attic[j].x - ring[j].x, attic[j].z - ring[j].z) < 0.02) continue;
      fan([[ring[i].x, eaves, ring[i].z], [attic[i].x, own.top, attic[i].z], [attic[j].x, own.top, attic[j].z], [ring[j].x, eaves, ring[j].z]]);
    }
    for (const face of faces) fan([attic[face[0]], attic[face[2]], attic[face[1]]].map((p) => [p.x, own.top, p.z]));
    return;
  }
  for (const face of faces) {
    const triangle = [ring[face[0]], ring[face[2]], ring[face[1]]];
    if (!groups) { fan(triangle.map((p) => [p.x, eaves, p.z])); continue; }
    for (const [g, group] of groups.entries()) for (const plane of group) {
      const under = (piece, other) => clipHalfPlane(piece, (p) => at(plane, p) - at(other, p));
      const over = (piece, other) => clipHalfPlane(piece, (p) => at(other, p) - at(plane, p));
      const own1 = group.reduce((piece, other) => (other === plane || piece.length < 3 ? piece : under(piece, other)), triangle);
      let pieces = own1.length < 3 ? [] : [own1];
      // Les autres groupes ne doivent pas passer au-dessus : leur plan le plus bas reste dessous.
      for (const [h, rival] of groups.entries()) {
        if (h === g) continue;
        pieces = pieces.flatMap((piece) => rival.map((q) => rival.reduce(
          (left, r) => (r === q || left.length < 3 ? left : clipHalfPlane(left, (p) => at(q, p) - at(r, p))), over(piece, q)
        )).filter((left) => left.length >= 3));
      }
      for (const piece of pieces) fan(piece.map((p) => [p.x, eaves + rise * Math.min(1, Math.max(0, at(plane, p))), p.z]));
    }
  }
}

/** Un volume que d'autres contiennent tout entier ne se bâtit pas. */
function buried(own, volumes) {
  const c = { x: (own.box[0] + own.box[2]) / 2, z: (own.box[1] + own.box[3]) / 2 };
  const probes = own.ring.map((p) => ({ x: p.x + (c.x - p.x) * 0.06, z: p.z + (c.z - p.z) * 0.06 }));
  return volumes.some((other) => other !== own && other.bottom <= own.bottom + 0.3
    && (other.eaves > own.top + 0.05 || (Math.abs(other.eaves - own.top) <= 0.05 && larger(other, own)))
    && probes.every(other.holds));
}

/** Le dessous d'un volume suspendu que rien ne porte : l'intrados d'une arche, un porche. */
function overhangs(own, volumes) {
  if (own.bottom < 2) return false;
  const c = { x: (own.box[0] + own.box[2]) / 2, z: (own.box[1] + own.box[3]) / 2 };
  return [c, ...own.ring.map((p) => ({ x: p.x + (c.x - p.x) * 0.1, z: p.z + (c.z - p.z) * 0.1 }))]
    .some((p) => !volumes.some((other) => other !== own && other.bottom < own.bottom && other.heightAt(p) >= own.bottom - 0.3 && other.holds(p)));
}

const PLANS = new WeakMap();

/**
 * Le plan d'un édifice : ses murs visibles, ses pans à percer, ses toits.
 * @param {Object[]} parts `parts` d'un relevé (`core/landmarks/`), en décimètres.
 * @param {Object} THREE
 */
export function surveyedPlan(parts, THREE) {
  let plan = PLANS.get(parts);
  if (plan) return plan;
  plan = { walls: [], bays: [], roofs: [], volumes: [], top: 0 };
  const volumes = parts.map(volumeOf);
  seat(volumes);
  const standing = volumes.filter((v) => v.ring.length >= 3 && !buried(v, volumes));
  for (const v of standing) {
    plan.top = Math.max(plan.top, v.top);
    plan.volumes[v.index] = { wall: v.part.wall ?? null, cover: v.part.cover ?? null, area: v.area, flat: v.rise === 0 };
    const near = standing.filter((o) => o.box[0] <= v.box[2] + 1 && o.box[2] >= v.box[0] - 1 && o.box[1] <= v.box[3] + 1 && o.box[3] >= v.box[1] - 1);
    for (let i = 0; i < v.ring.length; i++) planWall(v, near, v.ring[i], v.ring[(i + 1) % v.ring.length], plan);
    const contour = v.ring.map((p) => new THREE.Vector2(p.x, p.z));
    const top = v.attic ? v.attic.map((p) => new THREE.Vector2(p.x, p.z)) : contour;
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const positions = [];
    planRoof(v, v.attic ? THREE.ShapeUtils.triangulateShape(top, []) : faces, positions);
    plan.roofs.push({ volume: v.index, positions });
    if (overhangs(v, standing)) {
      const under = [];
      if (v.area < CORBEL_M2) {
        // Une échauguette repose sur un cul-de-lampe.
        const tip = [(v.box[0] + v.box[2]) / 2, v.bottom - Math.sqrt(v.area) * 1.2, (v.box[1] + v.box[3]) / 2];
        v.ring.forEach((p, i) => { const q = v.ring[(i + 1) % v.ring.length]; under.push(p.x, v.bottom, p.z, q.x, v.bottom, q.z, ...tip); });
      } else for (const f of faces) for (const i of f) under.push(v.ring[i].x, v.bottom, v.ring[i].z);
      plan.roofs.push({ volume: v.index, positions: under, under: true });
    }
  }
  PLANS.set(parts, plan);
  return plan;
}

const mix = (a, b, t) => a.map((c, i) => c + (b[i] - c) * t);

/** Demi-tracé d'une baie, du sommet à la naissance : `[part de la demi-largeur, part de la montée]`. */
const ARCHES = {
  pointed: { rise: 1.1, turn: [[0.55, 0.68]] },
  round: { rise: 1, turn: [[0.87, 0.5], [0.5, 0.87]] },
};

/** Une baie en ogive ou en plein cintre : encadrement clair, verre sombre. */
function pushArch(buffer, bay, { along, sill, width, height }, arch, colors, x, z) {
  const length = Math.hypot(bay.b.x - bay.a.x, bay.b.z - bay.a.z);
  const ux = (bay.b.x - bay.a.x) / length, uz = (bay.b.z - bay.a.z) / length;
  for (const [grow, lift, color] of [[Math.min(0.35, width * 0.18), 0.05, colors.frame], [0, 0.1, colors.glass]]) {
    const half = width / 2 + grow, low = sill - grow, head = sill + height + grow, rise = half * arch.rise, shoulder = head - rise;
    const corners = [[-half, low], [-half, shoulder], ...arch.turn.map(([u, v]) => [-half * u, shoulder + rise * v]), [0, head],
      ...arch.turn.toReversed().map(([u, v]) => [half * u, shoulder + rise * v]), [half, shoulder], [half, low]]
      .map(([u, y]) => [x + bay.a.x + ux * (along + u) + bay.nx * lift, y, z + bay.a.z + uz * (along + u) + bay.nz * lift]);
    for (let i = 1; i < corners.length - 1; i++) {
      for (const p of [corners[0], corners[i], corners[i + 1]]) {
        buffer.positions.push(p[0], p[1], p[2]);
        buffer.normals.push(bay.nx, 0, bay.nz);
        buffer.colors.push(color[0], color[1], color[2]);
      }
    }
  }
}

const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

/** Les lancettes d'un pan d'église : à l'échelle de ce qui s'en voit. */
export function lancetsFor(length, visible, slender = false) {
  if (visible < 4 || length < 1.5) return [];
  const registers = slender ? Math.max(1, Math.round(visible / 13)) : 1;
  const room = visible / registers;
  const width = Math.min(clamp(room * 0.12, 0.8, 2.6), length * 0.42);
  if (width < 0.6) return [];
  const height = clamp(room * 0.52, 1.8, 13);
  const columns = Math.max(1, Math.floor(length / (width * 3.2)));
  const out = [];
  for (let r = 0; r < registers; r++) for (let c = 0; c < columns; c++) {
    out.push({ along: length * (c + 0.5) / columns, sill: r * room + (room - height) * 0.55, width, height });
  }
  return out;
}

/** Les baies en arc d'un palais, étage par étage. */
export function storeysFor(length, visible, { levelM, spacingM, widthM, heightM, sillM }) {
  const levels = Math.floor(visible / levelM), columns = Math.floor(length / spacingM + 0.25);
  const out = [];
  for (let r = 0; r < levels; r++) for (let c = 0; c < columns; c++) {
    out.push({ along: length * (c + 0.5) / columns, sill: r * levelM + sillM, width: widthM, height: heightM });
  }
  return out;
}

/**
 * Pose un édifice relevé dans les tampons du bâti.
 *
 * @param {Object} walls Tampon du bâti.
 * @param {{x:number, z:number, kind:string, bays?:string, outline:{x:number,z:number}[], parts:Object[]}} site
 * @param {Object} context
 * @param {Function} context.groundAt  Cote du sol en un point de scène.
 * @param {Object} context.look        Habillage de sa nature : `wall`, `roof`, `windows`.
 * @param {Object} context.survey      `theme.surveyed` : la part laissée aux couleurs relevées.
 * @param {Function|null} context.pierce  Perce une grille : `(a, b, nx, nz, floor, top)`.
 * @param {boolean} context.near       Assez près pour ses baies.
 * @param {{share:number, look:Object}|null} context.snow
 * @returns {{base:number, top:number}}
 */
export function appendSurveyed(walls, site, { THREE, groundAt, look, survey, pierce = null, near = true, snow = null }) {
  const plan = surveyedPlan(site.parts, THREE);
  const { x, z } = site;
  const levels = site.outline.map((p) => groundAt(x + p.x, z + p.z)).sort((a, b) => a - b);
  const base = levels[Math.floor(levels.length / 2)];
  const foot = levels[0] - BURIED_M;
  const threshold = levels.at(-1);

  const colors = plan.volumes.map((v) => {
    const wall = v.wall ? mix(look.wall, srgb(v.wall), survey.colourShare) : look.wall;
    const cover = v.cover ? mix(look.roof, srgb(v.cover), survey.colourShare)
      : v.area < (v.flat ? survey.stoneTopM2 : survey.finialM2) ? wall.map((c) => c * 0.86) : look.roof;
    return { wall, cover };
  });

  for (const w of plan.walls) {
    const { wall } = colors[w.volume];
    const low = w.bottom === null ? foot : base + w.bottom;
    const p = [[w.a, low], [w.b, base + w.topB], [w.b, low], [w.a, low], [w.a, base + w.topA], [w.b, base + w.topB]];
    for (const [q, y] of p) {
      walls.positions.push(x + q.x, y, z + q.z);
      walls.normals.push(w.nx, 0, w.nz);
      walls.colors.push(wall[0], wall[1], wall[2]);
    }
  }

  for (const { volume, positions, under } of plan.roofs) {
    const { wall, cover } = colors[volume];
    for (let i = 0; i < positions.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.slice(i, i + 9);
      let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const size = Math.hypot(nx, ny, nz);
      if (size < 1e-6) continue;
      nx /= size; ny /= size; nz /= size;
      const color = under ? wall : snow ? roofSnowColor(cover, snow.share, ny, snow.look) : cover;
      for (let k = 0; k < 9; k += 3) {
        walls.positions.push(x + positions[i + k], base + positions[i + k + 1], z + positions[i + k + 2]);
        walls.normals.push(nx, ny, nz);
        walls.colors.push(color[0], color[1], color[2]);
      }
    }
  }

  if (near && look.windows) {
    const storeys = site.kind !== 'church' && ARCHES[site.bays] ? survey.storeys : null;
    const arch = ARCHES[site.bays] ?? ARCHES.pointed;
    const pane = look.windows.glass ?? storeys?.glass;
    const glass = pane ? srgb(pane) : null;
    const tint = { glass, frame: look.wall.map((c) => Math.min(1, c * 1.12)) };
    for (const bay of plan.bays) {
      const floor = bay.bottom === null ? Math.max(threshold, base) : base + bay.bottom;
      const top = base + bay.top;
      if (glass) {
        const length = Math.hypot(bay.b.x - bay.a.x, bay.b.z - bay.a.z);
        const openings = storeys ? storeysFor(length, top - floor, storeys) : lancetsFor(length, top - floor, bay.slender);
        for (const o of openings) pushArch(walls, bay, { ...o, sill: floor + o.sill }, arch, tint, x, z);
      } else if (pierce) {
        pierce({ x: x + bay.a.x, y: z + bay.a.z }, { x: x + bay.b.x, y: z + bay.b.z }, bay.nx, bay.nz, floor, top);
      }
    }
  }
  return { base, top: base + plan.top };
}

/** Un relevé, son contour en mètres et sa place dans le repère de la scène. */
export function placeSurveyed(landmark, frame) {
  const { x, z } = frame.toLocal(landmark.lng, landmark.lat);
  return { ...landmark, x, z, outline: pairs(landmark.outline) };
}

const nearOutline = (outline, x, z) => outline.some((a, i) => {
  const b = outline[(i + 1) % outline.length];
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(a.x + t * dx - x, a.z + t * dz - z) <= SCRAP_REACH_M;
});

/**
 * Le relevé dont une emprise de tuile est le doublon, ou `null` : son centre y
 * tombe, ou presque tous ses sommets (un cloître a son centre dans sa cour), ou
 * une bonne part d'une petite annexe. Un éclat de pilier accolé au contour en est aussi.
 * @param {() => {x:number, z:number}[]} pointsOf Sommets de l'emprise, lus au besoin.
 */
export function surveyedCovering(sites, x, z, pointsOf = null) {
  for (const site of sites) {
    if (Math.hypot(x - site.x, z - site.z) > site.reachM) continue;
    const holds = (p) => pointInRing(site.outline, p.x - site.x, p.z - site.z);
    if (holds({ x, z })) return site;
    const points = pointsOf?.() ?? [];
    if (!points.length) continue;
    const area = ringArea(points);
    if (points.filter(holds).length >= points.length * (area < ANNEX_M2 ? 0.4 : 0.7)) return site;
    if (area < SCRAP_M2 && nearOutline(site.outline, x - site.x, z - site.z)) return site;
  }
  return null;
}
