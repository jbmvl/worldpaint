/*
 * Terrassements des franchissements : remblais doux et tranchées dans la même
 * maille, avec les mêmes matières que le terrain environnant. Les altitudes
 * sont absolues et issues du relief naturel ; les reconstructions ne cumulent
 * jamais les corrections. Le fond du passage inférieur reste libre ; les
 * chaussées voisines gardent un appui de terrain à leur propre altitude.
 * Une voûte de tunnel ne reste jamais à nu : la butte qui la couvre fait partie
 * des terrassements, et borne le déblai des accès derrière les portails.
 */
import { RoadIndex } from '../layers/roadGraph.js';
import { ROAD_CUT_BLEND_M, ROAD_CUT_M, roadCutMaskAt } from './roadCut.js';
import { PORTAL_CLEARANCE_M, PORTAL_COVER_ZONE_M } from '../layers/tunnelGeometry.js';

const smooth = (t) => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
const lerp = (a, b, t) => a + (b - a) * t;
/** L'arête la plus proche du segment de `i` dans un relevé à plat (`RoadIndex.collect`) : à distance égale, la première relevée l'emporte. */
const nearestOnSegment = (segments, distances, count, i) => {
  let nearest = -1;
  for (let j = 0; j < count; j++) {
    if (segments[j] === segments[i] && (nearest < 0 || distances[j] < distances[nearest])) nearest = j;
  }
  return nearest;
};
/** Vrai si un tronçon plus proche de la liste est déjà celui du rang `i` : seule sa ligne la plus proche compte. */
const alreadyMet = (hits, i) => {
  for (let j = 0; j < i; j++) if (hits[j].segment === hits[i].segment) return true;
  return false;
};

/**
 * Butte au-dessus des voûtes à nu (`structure.cover`, publiée par
 * `transportTunnels`) : plateau sur la largeur de l'ouvrage, talus à 1/2.
 * Elle s'arrête au plan des portails : devant, le masque d'entrée la
 * découperait en tranchée.
 *
 * Près d'un portail (`PORTAL_COVER_ZONE_M`), son plateau sert aussi de plancher au
 * déblai des chaussées (`floorAt`) : le bout arrondi d'un accès, tronçon distinct du
 * tunnel, creuserait sinon le dessus de la voûte derrière la tête.
 */
const CELL_M = 32;

export class VaultCovers {
  constructor(structures, scale, bench) {
    this.scale = scale;
    this.cells = new Map();
    for (const s of structures) {
      const { path, cover, tunnelPortals } = s, last = path.length - 1, total = path[last].distance;
      // Une maille au-delà de la voûte : plus étroit, le plateau ne porte aucun
      // sommet et la corde du terrain passe sous l'extrados.
      const plateau = s.halfWidth + PORTAL_CLEARANCE_M + bench;
      let rise = 0;
      for (let i = 0; i <= last; i++) if (cover[i] === cover[i]) rise = Math.max(rise, cover[i] - s.platform[i]);
      const reach = plateau + 2 * rise / scale + 4;
      // Plans des deux bouts, normales tournées vers l'extérieur.
      const plane = (p, q) => { const l = Math.hypot(p.x - q.x, p.z - q.z) || 1; return { x: p.x, z: p.z, dx: (p.x - q.x) / l, dz: (p.z - q.z) / l }; };
      const ends = [plane(path[0], path[1]), plane(path[last], path[last - 1])];
      for (let i = 1; i <= last; i++) {
        if (cover[i - 1] !== cover[i - 1] || cover[i] !== cover[i]) continue;
        const a = path[i - 1], b = path[i];
        const piece = {
          a, b, ends, top0: cover[i - 1] / scale, top1: cover[i] / scale, plateau, reach,
          first: i === 1, last: i === last,
          zone: (tunnelPortals[0] && a.distance <= PORTAL_COVER_ZONE_M) || (tunnelPortals[1] && b.distance >= total - PORTAL_COVER_ZONE_M),
        };
        const margin = reach;
        for (let cx = Math.floor((Math.min(a.x, b.x) - margin) / CELL_M); cx <= Math.floor((Math.max(a.x, b.x) + margin) / CELL_M); cx++) {
          for (let cz = Math.floor((Math.min(a.z, b.z) - margin) / CELL_M); cz <= Math.floor((Math.max(a.z, b.z) + margin) / CELL_M); cz++) {
            const key = cx * 65536 + cz;
            const list = this.cells.get(key);
            if (list) list.push(piece); else this.cells.set(key, [piece]);
          }
        }
      }
    }
  }

  /** Cote du sol relevé au point, ou `raw` hors de toute butte. */
  fill(x, z, raw) {
    const pieces = this.cells.get(Math.floor(x / CELL_M) * 65536 + Math.floor(z / CELL_M));
    let fill = raw;
    if (!pieces) return fill;
    for (const piece of pieces) {
      const { a, b } = piece, dx = b.x - a.x, dz = b.z - a.z;
      const length2 = dx * dx + dz * dz;
      if (!length2) continue;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / length2;
      if ((t < 0 && piece.first) || (t > 1 && piece.last)) continue;
      const [e0, e1] = piece.ends;
      if ((x - e0.x) * e0.dx + (z - e0.z) * e0.dz > 0 || (x - e1.x) * e1.dx + (z - e1.z) * e1.dz > 0) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const distance = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
      if (distance > piece.reach) continue;
      const top = lerp(piece.top0, piece.top1, t);
      if (top <= raw) continue;
      const weight = 1 - smooth((distance - piece.plateau) / (2 * (top - raw) + 4));
      fill = Math.max(fill, lerp(raw, top, weight));
    }
    return fill;
  }

  /** Dessus de la butte sur le plateau d'une voûte près d'un portail, `-Infinity` ailleurs. */
  topAt(x, z) {
    const pieces = this.cells.get(Math.floor(x / CELL_M) * 65536 + Math.floor(z / CELL_M));
    let top = -Infinity;
    if (!pieces) return top;
    for (const piece of pieces) {
      if (!piece.zone) continue;
      const { a, b } = piece, dx = b.x - a.x, dz = b.z - a.z;
      const length2 = dx * dx + dz * dz;
      if (!length2) continue;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / length2;
      if ((t < 0 && piece.first) || (t > 1 && piece.last)) continue;
      const [e0, e1] = piece.ends;
      if ((x - e0.x) * e0.dx + (z - e0.z) * e0.dz > 0 || (x - e1.x) * e1.dx + (z - e1.z) * e1.dz > 0) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) > piece.plateau) continue;
      top = Math.max(top, lerp(piece.top0, piece.top1, t));
    }
    return top;
  }
}

export class TransportEarthworks {
  constructor(segments, { bench = 1.2, scale = 1, vaults = [] } = {}) {
    this.covers = vaults.length ? new VaultCovers(vaults, scale || 1, bench) : null;
    this.bench = bench;
    this.scale = scale || 1;
    this.reach = bench + ROAD_CUT_BLEND_M;
    this.segments = [];
    for (const segment of segments) {
      if (!segment.crossingBase) continue;
      let changed = false;
      const delta = Float32Array.from(segment.platform, (h, r) => h - segment.crossingBase[r]);
      for (let r = 0; r < delta.length; r++) {
        if (!segment.works?.[r] && Math.abs(delta[r]) > 0.001) changed = true;
        if (delta[r] > 0) this.reach = Math.max(this.reach, bench + Math.max(12, delta[r] * 4.5));
      }
      if (changed) this.segments.push({ ...segment, delta });
    }
    this.index = new RoadIndex(this.segments, { margin: this.reach });
    this.supports = new RoadIndex(segments.filter((s) => s.paved || s.profile === 'rail'), { margin: bench + ROAD_CUT_BLEND_M });
  }

  /** Ne garde que ce qui répond dans une boîte. */
  trimTo(box) {
    this.index.trimTo(box);
    this.supports.trimTo(box);
    this.segments = this.index.segments;
  }

  /** Dessus de la butte à l'aplomb d'une voûte près de ses portails, `-Infinity` ailleurs. */
  vaultTopAt(x, z) {
    return this.covers ? this.covers.topAt(x, z) : -Infinity;
  }

  /**
   * Plancher que le déblai des chaussées laisse à l'aplomb d'une voûte, près de
   * ses portails : le terrain naturel, jamais sous la butte. Seul le déblai qui
   * descendrait sous la butte est retenu — celui de l'accès ; une chaussée qui
   * passe au-dessus de la voûte creuse jusqu'à sa cote (`over`, son entaille).
   * `natural` est le relief avant tout terrassement. `-Infinity` hors de ces voûtes.
   */
  floorAt(x, z, natural, over = Infinity, top = this.vaultTopAt(x, z)) {
    return top === -Infinity ? top : Math.max(top, Math.min(natural, over));
  }

  /** `out`, s'il est fourni, reçoit le résultat : un appelant par sommet de terrain y passe sa réserve. */
  sample(x, z, raw, out = {}) {
    if (this.covers) raw = this.covers.fill(x, z, raw);
    const count = this.index.collect(x, z, this.reach);
    if (count === 0) {
      out.elevation = raw;
      out.mask = 0;
      out.supported = false;
      return out;
    }
    const { segments, rows, ts, distances, decks } = this.index.found;
    let fill = raw, cut = Infinity, mask = 0, lowerRoom = Infinity, nearest = -1;
    for (let i = 0; i < count; i++) {
      const s = segments[i], r = rows[i], t = ts[i], distance = distances[i];
      if (nearest < 0 || segments[nearest] !== s) nearest = nearestOnSegment(segments, distances, count, i);
      if (i !== nearest) continue;
      const delta = lerp(s.delta[r], s.delta[r + 1], t);
      const deck = decks[i];
      if (deck !== deck || Math.abs(delta) < 0.001) continue;
      const edge = s.halfWidth + this.bench;
      const blend = delta > 0 ? Math.max(12, delta * 4.5) : ROAD_CUT_BLEND_M;
      const weight = 1 - smooth((distance - edge) / blend);
      if (!weight) continue;
      const target = lerp(raw, deck / this.scale, weight);
      if (delta > 0) fill = Math.max(fill, target);
      else {
        cut = Math.min(cut, target);
        lowerRoom = Math.min(lowerRoom, Math.max(0, distance - s.halfWidth));
      }
      mask = Math.max(mask, roadCutMaskAt(distance, s.halfWidth, this.bench));
    }
    let elevation = Math.min(fill, cut), supported = false;
    if (cut < raw) {
      const supports = this.supports.queryAll(x, z, this.bench + ROAD_CUT_BLEND_M);
      for (let i = 0; i < supports.length; i++) {
        const hit = supports[i];
        const { segment: s, row: r, t, distance } = hit;
        if (alreadyMet(supports, i)) continue;
        const rail = s.profile === 'rail';
        if (!rail && lowerRoom <= 0) continue;
        const deck = this.supports.deckAt(hit);
        const base = s.crossingBase && lerp(s.crossingBase[r], s.crossingBase[r + 1], t);
        if (base == null || (!rail && deck < base - 0.001) || deck / this.scale <= elevation) continue;
        // Un rail garde son profil prescrit, y compris au-dessus d’un tunnel.
        // Une route voisine se raccorde hors du fond de la tranchée.
        const edge = s.halfWidth + (rail ? ROAD_CUT_M : Math.min(this.bench, lowerRoom / 2));
        const weight = (1 - smooth((distance - edge) / ROAD_CUT_BLEND_M)) * (rail ? 1 : smooth(lowerRoom / this.bench));
        const target = lerp(Math.min(fill, cut), deck / this.scale, weight);
        if (target > elevation + 0.001) { elevation = target; supported = true; }
      }
    }
    out.elevation = elevation;
    out.mask = mask;
    out.supported = supported;
    return out;
  }
}
