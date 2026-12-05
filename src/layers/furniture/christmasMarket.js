/*
 * christmasMarket — le marché de Noël d'une grande place piétonne de ville :
 * des chalets de bois alignés en deux rangées face à face (une allée) ou en U,
 * au milieu de la place.
 *
 * La place est celle que la donnée relève (`townTrees.isSquare`, polygone
 * `transportation` path/pedestrian) : les tuiles n'exposent ni
 * `amenity=marketplace` ni `place=square`. Une place ne porte un marché que si
 * elle est assez vaste (`minAreaM2`) et entourée de bâti (`minBuildings` dans
 * `buildingReachM` de son bord) : ni place de hameau, ni esplanade en rase campagne.
 *
 * La disposition (`layoutMarket`) est une règle pure : elle ne connaît que le
 * contour de la place, le réglage du thème et un tirage par position. Les
 * obstacles (chaussée, bâti, arbres) arrivent par `accepts`, que la couche
 * fournit — la règle ne les devine pas. Le centre de la place reste libre sur
 * `centreClearM` : un sapin y est posé par ailleurs.
 *
 * Le repère de la place vient de son contour seul (centre de gravité, axe
 * principal), et les tirages de positions au sol quantifiées : le même marché
 * se retrouve quel que soit le point de départ de l'observateur. Les marchés
 * sont posés du plus proche au plus lointain ; le plafond de chalets arrête ce
 * qu'il plafonne, pas le parcours.
 */
import { randomAt } from '../../core/groundSeed.js';
import { pointInAreas } from '../settlement.js';
import { reachedRadius } from '../../core/decorReach.js';
import { FURNITURE_LIMITS, FURNITURE_RADIUS_M, MARKET_CHALET_ITEMS, PLANTED_TREE } from './catalog.js';
import { MARKET_CHALET } from '../furnitureKit.js';

const SALT = 1601;
/** Demi-emprise d'un chalet, toit compris, et saillie de l'auvent au-delà de la façade (m). */
const HALF_W = MARKET_CHALET.widthM / 2 + MARKET_CHALET.overhangM;
const HALF_D = MARKET_CHALET.depthM / 2 + MARKET_CHALET.overhangM;
const AWNING_REACH_M = 0.9;
/** Écart entre deux toits voisins d'une même rangée (m). */
const ROW_GAP_M = 0.15;
/** Largeur du dos à dos d'un U entre ses deux ailes (m) : deux chalets de front. */
const U_INNER_M = 2 * (2 * HALF_W + ROW_GAP_M);
/** Marge entre le bord de la place et le toit le plus proche (m). */
const EDGE_MARGIN_M = 2.5;
/** Un arbre déjà posé à moins de cette distance de l'emprise d'un chalet l'écarte (m). */
const TREE_CLEARANCE_M = 2;
/** Moins de chalets que cela, et la place n'a pas de marché. */
const MIN_CHALETS = 4;

/**
 * Surface, centre de gravité, axe principal et demi-étendues d'un contour.
 *
 * @param {Array<{x:number,z:number}>} ring Contour local, fermé ou non.
 * @returns {{area:number, cx:number, cz:number, turn:number, halfA:number, halfB:number, pts:Array}|null}
 *   `turn` : cap de l'axe long (`u = (sin turn, cos turn)`) ; `halfA`/`halfB` :
 *   demi-étendues tenues de part et d'autre du centre, le long de l'axe et en travers.
 */
export function squareStats(ring) {
  const pts = ring.length > 1 && ring[0].x === ring.at(-1).x && ring[0].z === ring.at(-1).z ? ring.slice(0, -1) : ring;
  if (pts.length < 3) return null;
  const ox = pts[0].x, oz = pts[0].z;
  let twice = 0, gx = 0, gz = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const cross = (p.x - ox) * (q.z - oz) - (q.x - ox) * (p.z - oz);
    twice += cross;
    gx += (p.x + q.x - 2 * ox) * cross;
    gz += (p.z + q.z - 2 * oz) * cross;
  }
  if (Math.abs(twice) < 1e-6) return null;
  const cx = ox + gx / (3 * twice);
  const cz = oz + gz / (3 * twice);

  // Axe principal : moments d'ordre deux des milieux d'arêtes, pondérés par leur longueur.
  let sxx = 0, szz = 0, sxz = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const length = Math.hypot(q.x - p.x, q.z - p.z);
    const mx = (p.x + q.x) / 2 - cx, mz = (p.z + q.z) / 2 - cz;
    sxx += length * mx * mx;
    szz += length * mz * mz;
    sxz += length * mx * mz;
  }
  // `u = (sin turn, cos turn)` : l'axe long fait l'angle `phi` avec +x, donc `turn = π/2 − phi`.
  const phi = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  const turn = Math.PI / 2 - phi;
  return { area: Math.abs(twice) / 2, cx, cz, turn, pts, ...extentsAt(pts, cx, cz, turn) };
}

/** Demi-étendues d'un contour de part et d'autre de (cx, cz), le long de l'axe `turn` et en travers : la plus courte des deux moitiés. */
function extentsAt(pts, cx, cz, turn) {
  const ux = Math.sin(turn), uz = Math.cos(turn);
  let maxA = 0, minA = 0, maxB = 0, minB = 0;
  for (const p of pts) {
    const dx = p.x - cx, dz = p.z - cz;
    const a = dx * ux + dz * uz;
    const b = dx * uz - dz * ux;
    maxA = Math.max(maxA, a); minA = Math.min(minA, a);
    maxB = Math.max(maxB, b); minB = Math.min(minB, b);
  }
  return { halfA: Math.min(maxA, -minA), halfB: Math.min(maxB, -minB) };
}

/** Vrai si la place est assez vaste pour un marché. Fonction pure. */
export function isMarketSized(stats, settings) {
  return !!stats && stats.area >= settings.minAreaM2;
}

/** Distance du point (px, pz) à l'emprise d'un chalet posé (0 s'il est dessous). Fonction pure. */
export function footprintDistance(chalet, px, pz) {
  const dx = px - chalet.x, dz = pz - chalet.z;
  const lz = dx * Math.sin(chalet.yaw) + dz * Math.cos(chalet.yaw);
  const lx = dx * Math.cos(chalet.yaw) - dz * Math.sin(chalet.yaw);
  return Math.hypot(Math.max(Math.abs(lx) - HALF_W, 0), Math.max(Math.abs(lz) - HALF_D, 0));
}

/** Points d'un chalet qui doivent être libres : coins du toit, milieu de façade, bout de l'auvent, centre. */
export function footprintProbes(chalet) {
  const f = [Math.sin(chalet.yaw), Math.cos(chalet.yaw)];
  const r = [Math.cos(chalet.yaw), -Math.sin(chalet.yaw)];
  const at = (lx, lz) => ({ x: chalet.x + r[0] * lx + f[0] * lz, z: chalet.z + r[1] * lx + f[1] * lz });
  return [
    at(0, 0), at(-HALF_W, -HALF_D), at(HALF_W, -HALF_D), at(-HALF_W, HALF_D), at(HALF_W, HALF_D),
    at(0, HALF_D + AWNING_REACH_M),
  ];
}

/**
 * Dispose le marché d'une place.
 *
 * @param {NonNullable<ReturnType<typeof squareStats>>} stats
 * @param {Object} settings `theme.furniture.christmasMarket`.
 * @param {(x:number, z:number, salt:number) => number} random Tirage par position au sol.
 * @param {(chalet:{x:number,z:number,yaw:number}) => boolean} [accepts] Obstacles : refuse un chalet.
 * @returns {{shape:'aisle'|'u', chalets:Array<{x:number,z:number,yaw:number,item:string}>}|null}
 */
export function layoutMarket(stats, settings, random, accepts = () => true) {
  const { cx, cz, turn, halfA, halfB } = stats;
  const clearX = stats.clearX ?? cx, clearZ = stats.clearZ ?? cz;
  const pitch = 2 * HALF_W + ROW_GAP_M;
  const ux = Math.sin(turn), uz = Math.cos(turn);
  const vx = uz, vz = -ux;
  const at = (a, b) => ({ x: cx + ux * a + vx * b, z: cz + uz * a + vz * b });

  const wantsU = stats.area >= settings.uMinAreaM2 && random(cx, cz, SALT) < settings.uShare;
  const inner = (shape) => (shape === 'u' ? U_INNER_M : settings.aisleM);
  const rowOffset = (shape) => inner(shape) / 2 + HALF_D;
  const fitsAcross = (shape) => rowOffset(shape) + HALF_D + EDGE_MARGIN_M <= halfB;
  const shape = wantsU && fitsAcross('u') ? 'u' : fitsAcross('aisle') ? 'aisle' : null;
  if (!shape) return null;

  const perRow = Math.min(settings.maxPerRow, Math.floor((2 * (halfA - EDGE_MARGIN_M)) / pitch));
  if (perRow < 2) return null;
  const length = perRow * pitch;
  const slots = [];
  for (const side of [1, -1]) {
    // Face à l'allée : le chalet regarde vers l'axe de la place.
    const yaw = Math.atan2(-side * vx, -side * vz);
    for (let k = 0; k < perRow; k++) {
      slots.push({ ...at((k - (perRow - 1) / 2) * pitch, side * rowOffset(shape)), yaw });
    }
  }
  if (shape === 'u') {
    // Le fond du U ferme l'extrémité arrière (−u) et regarde l'ouverture.
    const yaw = Math.atan2(ux, uz);
    for (const side of [-0.5, 0.5]) {
      slots.push({ ...at(-length / 2 + HALF_D, side * pitch), yaw });
    }
  }

  const kept = [];
  for (const slot of slots) {
    if (footprintDistance(slot, clearX, clearZ) < settings.centreClearM) continue;
    if (!accepts(slot)) continue;
    const pick = Math.min(MARKET_CHALET_ITEMS.length - 1, Math.floor(random(slot.x, slot.z, SALT + 2) * MARKET_CHALET_ITEMS.length));
    kept.push({ ...slot, item: MARKET_CHALET_ITEMS[pick] });
  }
  // Un chalet resté seul, que les obstacles ont coupé de ses voisins, ne fait plus un marché.
  const chalets = kept.filter((c) => kept.some((o) => o !== c && Math.hypot(o.x - c.x, o.z - c.z) < pitch * 1.2));
  return chalets.length >= MIN_CHALETS ? { shape, chalets } : null;
}

/** Décalages (m) du centre de disposition, le long de l'axe puis en travers, essayés pour contourner les obstacles. */
const SHIFTS_M = [0, -7, 7];

/**
 * La meilleure disposition d'une place : celle qui garde le plus de chalets
 * parmi les deux orientations de l'axe et quelques décalages du centre. Le
 * centre de la place reste le centre libre ; à égalité, le premier essayé gagne.
 */
export function bestMarket(stats, settings, random, accepts) {
  let best = null;
  for (const quarter of [0, Math.PI / 2]) {
    const turn = stats.turn + quarter;
    const ux = Math.sin(turn), uz = Math.cos(turn);
    for (const da of SHIFTS_M) for (const db of SHIFTS_M) {
      const cx = stats.cx + ux * da + uz * db;
      const cz = stats.cz + uz * da - ux * db;
      const candidate = { ...stats, cx, cz, turn, clearX: stats.cx, clearZ: stats.cz, ...extentsAt(stats.pts, cx, cz, turn) };
      const market = layoutMarket(candidate, settings, random, accepts);
      if (market && (!best || market.chalets.length > best.chalets.length)) best = market;
    }
  }
  return best;
}

/**
 * Pose les marchés de Noël des places piétonnes de la fenêtre. Sans réglage
 * (`theme.furniture.christmasMarket` nul), ne fait rien.
 *
 * @param {Object} layer `FurnitureLayer`.
 * @param {Object} context Contexte de la reconstruction (`placements`, `here`).
 * @param {{rings?:Array, objects?:Array<{x:number,z:number}>}} squares `townTrees.buildTownSquares`.
 *        Les chalets posés y sont ajoutés, pour que les places ne soient pas garnies par-dessus.
 * @returns {{markets:number, chalets:number}}
 */
export function buildChristmasMarkets(layer, context, squares) {
  const settings = layer.theme.furniture.christmasMarket;
  const counts = { markets: 0, chalets: 0 };
  const rings = squares.rings ?? [];
  const fabric = layer._fabric;
  if (!settings || !rings.length || !fabric?.count) return counts;

  const { placements, here } = context;
  const { frame } = layer.bubble;
  const radius = reachedRadius(FURNITURE_RADIUS_M, layer.bubble);
  const random = (x, z, salt) => randomAt(frame, x, z, salt);
  const taken = squares.objects ?? [];

  const sites = [];
  for (const ring of rings) {
    const stats = squareStats(ring);
    if (!isMarketSized(stats, settings)) continue;
    if (!pointInAreas([ring], stats.cx, stats.cz)) continue;
    const distance = Math.hypot(stats.cx - here.x, stats.cz - here.z);
    if (distance + stats.halfA > radius) continue;
    if (fabric.countWithin(stats.cx, stats.cz, Math.sqrt(stats.area / Math.PI) + settings.buildingReachM, settings.minBuildings) < settings.minBuildings) continue;
    sites.push({ ring, stats, distance });
  }
  sites.sort((a, b) => a.distance - b.distance || a.stats.cx - b.stats.cx || a.stats.cz - b.stats.cz);

  for (const { ring, stats } of sites) {
    if (counts.markets >= settings.maxMarkets || counts.chalets >= FURNITURE_LIMITS.marketChalets) break;
    const reach = Math.hypot(stats.halfA, stats.halfB) + 6;
    const nearTrees = (placements.get(PLANTED_TREE) ?? []).filter((t) => Math.hypot(t.x - stats.cx, t.z - stats.cz) < reach);
    const obstacles = [...taken, ...nearTrees].filter((o) => Math.hypot(o.x - stats.cx, o.z - stats.cz) < reach);
    const accepts = (chalet) =>
      footprintProbes(chalet).every((p) =>
        pointInAreas([ring], p.x, p.z) && !layer._onRoad(p.x, p.z) && !layer._onWater(p.x, p.z) &&
        !fabric.covers(p.x, p.z, 0.5) && layer._openGround(p.x, p.z)) &&
      !obstacles.some((o) => footprintDistance(chalet, o.x, o.z) < TREE_CLEARANCE_M);

    const market = bestMarket(stats, settings, random, accepts);
    if (!market) continue;
    let placedHere = 0;
    for (const chalet of market.chalets) {
      if (counts.chalets >= FURNITURE_LIMITS.marketChalets) break;
      const placed = layer._place(placements, chalet.item, { x: chalet.x, z: chalet.z, yaw: chalet.yaw });
      if (!placed) continue;
      placedHere++;
      counts.chalets++;
      // `townPlots` ne pose rien à moins de 2 m d'un objet de `taken` : le centre et les deux bouts du chalet couvrent son emprise.
      const along = [Math.cos(chalet.yaw), -Math.sin(chalet.yaw)];
      for (const s of [-1, 0, 1]) taken.push({ x: chalet.x + along[0] * s * 1.1, z: chalet.z + along[1] * s * 1.1 });
    }
    if (placedHere) counts.markets++;
  }
  return counts;
}
