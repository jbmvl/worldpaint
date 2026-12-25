/*
 * cutFingerprint — ce que le déblai lit autour de chaque point, résumé par cellule.
 *
 * Une relève republie toutes les chaussées, mais presque toutes à l'identique :
 * seules changent celles du bord de la portée et leurs raccords. Chaque cellule
 * porte ici l'empreinte ordonnée de tout ce que `TerrainBubble._roadCutWithMask`
 * peut lire pour un point qui y tombe : arêtes de chaussée, dalles de carrefour,
 * terrassements, voûtes. Deux empreintes égales donnent la même entaille au
 * même point, et la maille du terrain garde ses cotes sans les recalculer. Une
 * cellule vide dispense aussi d'interroger les index : c'est le cas de la
 * plupart des sommets.
 *
 * Tout nouveau champ lu par le déblai s'ajoute à l'empreinte.
 */
import { ROAD_CUT_BLEND_M } from './roadCut.js';
import { JUNCTION_REACH_M } from '../layers/roadJunctions.js';
import { LEVEL_GROUND } from '../layers/roadWorks.js';

const CELL_M = 8;
const HALF_DIAGONAL_M = CELL_M * Math.SQRT1_2;
/** Arrondis des boîtes en simple précision. */
const SLACK_M = 0.1;
/** Les distances le long d'un tracé changent d'origine avec son découpage : seuls leurs écarts comptent, au dixième de millimètre. */
const DISTANCE_GRAIN = 1e4;

const EDGE = 1, WORK = 2, SUPPORT = 3, AREA = 4, VAULT = 5;

const wide = new Float64Array(1);
const words = new Int32Array(wide.buffer);
let hashA = 0, hashB = 0;

function begin(kind) {
  hashA = Math.imul(kind, 0x9e3779b1);
  hashB = Math.imul(kind, 0x85ebca6b);
}

function word(w) {
  hashA = Math.imul(hashA ^ w, 0x9e3779b1);
  hashA ^= hashA >>> 15;
  hashB = Math.imul(hashB ^ w, 0xc2b2ae35);
  hashB ^= hashB >>> 13;
}

function number(v) {
  wide[0] = v;
  word(words[0]);
  word(words[1]);
}

/** `undefined` (champ absent) reste distinct de toute valeur. */
const row = (values, r) => { if (values) number(values[r]); else word(0x5bd1); };

/** Portée d'un terrassement, celle de `TransportEarthworks.sample` : l'ampleur du plus haut remblai du tronçon. */
function earthReach(segment, bench) {
  let rise = 0;
  for (const d of segment.delta) if (d > rise) rise = d;
  return bench + Math.max(ROAD_CUT_BLEND_M, 12, rise * 4.5);
}

export class CutFingerprint {
  /**
   * @param {Object} o
   * @param {{minX:number,minZ:number,maxX:number,maxZ:number}} o.box Emprise des tuiles creusées.
   * @param {{x:number,z:number,radius2:number}|null} o.disc Portée hors de laquelle rien n'est creusé, ou `null`.
   * @param {number} o.step Pas de la pente : un sommet lit aussi le déblai à cette distance de lui.
   * @param {number} o.bench Fond plat autour d'une chaussée (`cutBenchM`).
   * @param {number} o.scale Exagération verticale.
   * @param {Object} o.frame Repère local.
   * @param {Object} o.roads Index des chaussées.
   */
  constructor({ box, disc, step, bench, scale, frame, roads, junctions = null, earthworks = null }) {
    this.disc = disc;
    this.step = step;
    this.bench = bench;
    this.scale = scale;
    this.frame = frame;
    this.box = box;
    // Hors du disque rien n'est creusé : ses cellules restent à zéro sans être gardées.
    const radius = disc ? Math.sqrt(disc.radius2) + step : Infinity;
    const cx = disc?.x ?? 0, cz = disc?.z ?? 0;
    this.minX = Math.floor(Math.max(box.minX, cx - radius) / CELL_M);
    this.minZ = Math.floor(Math.max(box.minZ, cz - radius) / CELL_M);
    this.width = Math.max(0, Math.floor(Math.min(box.maxX, cx + radius) / CELL_M) - this.minX + 1);
    this.height = Math.max(0, Math.floor(Math.min(box.maxZ, cz + radius) / CELL_M) - this.minZ + 1);
    const count = this.width * this.height;
    // Zéro : rien à portée, dedans comme hors du disque.
    this.a = new Int32Array(count);
    this.b = new Int32Array(count);

    // Dernière arête inscrite dans chaque cellule, pour l'enchaînement d'un même tronçon.
    this._last = new Array(count);
    this._lastRow = new Int32Array(count);
    if (earthworks) {
      this._edges(earthworks.index, WORK, (s) => earthReach(s, bench));
      this._edges(earthworks.supports, SUPPORT, () => bench + ROAD_CUT_BLEND_M, true);
      this._vaults(earthworks.covers);
    }
    for (const index of roads.indexes ?? [roads]) this._edges(index, EDGE, () => bench + ROAD_CUT_BLEND_M);
    this._areas(junctions);
    this._last = this._lastRow = null;
    if (disc) this._closeBorder();
  }

  /** Vrai si l'emprise contient cette boîte : au-delà, une cellule à zéro ne dit rien. */
  covers(box) {
    return box.minX >= this.box.minX && box.minZ >= this.box.minZ && box.maxX <= this.box.maxX && box.maxZ <= this.box.maxZ;
  }

  /** Vrai si aucun point de la cellule de (x, z) n'a quoi que ce soit à portée ; faux aussi hors de l'emprise, où l'on ne sait pas. */
  emptyAt(x, z) {
    const i = Math.floor(x / CELL_M) - this.minX, j = Math.floor(z / CELL_M) - this.minZ;
    if (!(i >= 0 && i < this.width && j >= 0 && j < this.height)) return false;
    const at = i * this.height + j;
    return this.a[at] === 0 && this.b[at] === 0;
  }

  /** Vrai si les deux empreintes se comparent : même repère, mêmes règles. */
  comparable(other) {
    return !!other && other.frame === this.frame && other.bench === this.bench && other.scale === this.scale && other.step === this.step;
  }

  _stamp(at) {
    let h = Math.imul(this.a[at] ^ hashA, 0x9e3779b1);
    this.a[at] = h ^ (h >>> 15) || 1;
    h = Math.imul(this.b[at] ^ hashB, 0xc2b2ae35);
    this.b[at] = h ^ (h >>> 13);
  }

  /** Appelle `visit(cellule)` pour les cellules dont un point peut lire l'arête `[a, b]` à `reach`. */
  _nearSegment(a, b, reach, visit) {
    const margin = reach + this.step + SLACK_M;
    const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - margin) / CELL_M) - this.minX);
    const x1 = Math.min(this.width - 1, Math.floor((Math.max(a.x, b.x) + margin) / CELL_M) - this.minX);
    const z0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - margin) / CELL_M) - this.minZ);
    const z1 = Math.min(this.height - 1, Math.floor((Math.max(a.z, b.z) + margin) / CELL_M) - this.minZ);
    const dx = b.x - a.x, dz = b.z - a.z, length2 = dx * dx + dz * dz;
    const limit = (margin + HALF_DIAGONAL_M) ** 2;
    for (let i = x0; i <= x1; i++) {
      const px = (this.minX + i + 0.5) * CELL_M - a.x;
      for (let j = z0; j <= z1; j++) {
        const pz = (this.minZ + j + 0.5) * CELL_M - a.z;
        let t = length2 > 0 ? (px * dx + pz * dz) / length2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        if ((px - dx * t) ** 2 + (pz - dz * t) ** 2 <= limit) visit(i * this.height + j);
      }
    }
  }

  _touches(a, b, margin) {
    const m = margin + this.step + SLACK_M;
    return Math.max(a.x, b.x) + m >= this.minX * CELL_M && Math.min(a.x, b.x) - m <= (this.minX + this.width) * CELL_M &&
      Math.max(a.z, b.z) + m >= this.minZ * CELL_M && Math.min(a.z, b.z) - m <= (this.minZ + this.height) * CELL_M;
  }

  /** `within` : n'inscrit que là où un terrassement l'est déjà, seul endroit où les appuis sont lus. */
  _edges(index, kind, reachOf, within = false) {
    const last = this._last.fill(null), lastRow = this._lastRow;
    let segment = null, r, edgeA, edgeB, reach = 0;
    const visit = (at) => {
      if (within && !this.a[at]) return;
      hashA = edgeA;
      hashB = edgeB;
      if (last[at] === segment) word(Math.round((segment.path[r].distance - segment.path[lastRow[at]].distance) * DISTANCE_GRAIN));
      else word(0x2c1b);
      last[at] = segment;
      lastRow[at] = r;
      this._stamp(at);
    };
    index.forEachEdge((s, k) => {
      const a = s.path[k], b = s.path[k + 1];
      if (s !== segment) reach = reachOf(s);
      segment = s;
      if (!this._touches(a, b, s.halfWidth + reach)) return;
      r = k;
      begin(kind);
      number(a.x); number(a.z); number(b.x); number(b.z);
      number(s.halfWidth);
      word((s.paved === false ? 1 : 0) | (s.profile === 'rail' ? 2 : 0));
      word(Math.round((b.distance - a.distance) * DISTANCE_GRAIN));
      for (const values of [s.platform, s.crossingBase, s.earthFill, s.works, s.delta]) { row(values, k); row(values, k + 1); }
      edgeA = hashA;
      edgeB = hashB;
      this._nearSegment(a, b, s.halfWidth + reach, visit);
    });
  }

  _vaults(covers) {
    if (!covers) return;
    for (const p of covers.pieces) {
      if (!this._touches(p.a, p.b, p.reach)) continue;
      begin(VAULT);
      number(p.a.x); number(p.a.z); number(p.b.x); number(p.b.z);
      for (const e of p.ends) { number(e.x); number(e.z); number(e.dx); number(e.dz); }
      number(p.top0); number(p.top1); number(p.plateau); number(p.reach);
      word((p.first ? 1 : 0) | (p.last ? 2 : 0) | (p.zone ? 4 : 0));
      const a = hashA, b = hashB;
      this._nearSegment(p.a, p.b, p.reach, (at) => { hashA = a; hashB = b; this._stamp(at); });
    }
  }

  _areas(junctions) {
    if (!junctions) return;
    const margin = Math.min(this.bench + ROAD_CUT_BLEND_M, JUNCTION_REACH_M) + this.step + SLACK_M;
    for (const area of junctions.areas) {
      if (area.level !== LEVEL_GROUND || !Number.isFinite(area.deck)) continue;
      const x0 = Math.max(0, Math.floor((area.box.minX - margin) / CELL_M) - this.minX);
      const x1 = Math.min(this.width - 1, Math.floor((area.box.maxX + margin) / CELL_M) - this.minX);
      const z0 = Math.max(0, Math.floor((area.box.minZ - margin) / CELL_M) - this.minZ);
      const z1 = Math.min(this.height - 1, Math.floor((area.box.maxZ + margin) / CELL_M) - this.minZ);
      if (x0 > x1 || z0 > z1) continue;
      begin(AREA);
      for (const ring of area.rings ?? [area.outline, ...area.holes]) {
        word(ring.length);
        for (const p of ring) { number(p.x); number(p.z); number(p.y); }
      }
      word(area.vertices.length);
      for (const p of area.vertices) { number(p.x); number(p.z); number(p.y); }
      for (const t of area.triangles) { word(t[0]); word(t[1]); word(t[2]); }
      const a = hashA, b = hashB;
      for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
        hashA = a;
        hashB = b;
        this._stamp(i * this.height + j);
      }
    }
  }

  /** Une cellule à cheval sur le bord de la portée n'est entaillée qu'en partie : `b` à -1 et `a` à 0, jamais égale à rien. */
  _closeBorder() {
    const { disc } = this;
    const radius = Math.sqrt(disc.radius2), reach = HALF_DIAGONAL_M + this.step + SLACK_M;
    const inner = Math.max(0, radius - reach) ** 2, outer = (radius + reach) ** 2;
    for (let i = 0; i < this.width; i++) {
      const dx = (this.minX + i + 0.5) * CELL_M - disc.x;
      for (let j = 0; j < this.height; j++) {
        const at = i * this.height + j;
        if (!this.a[at]) continue;
        const d2 = dx * dx + ((this.minZ + j + 0.5) * CELL_M - disc.z) ** 2;
        if (d2 <= inner) continue;
        this.a[at] = 0;
        this.b[at] = d2 > outer ? 0 : -1;
      }
    }
  }

  /** Cellules où l'entaille a pu changer depuis `before`, retenues pour la prochaine tuile qui le demande. */
  changesFrom(before) {
    if (this._before !== before) {
      this._before = before;
      this._changes = before === this ? null : new CutChanges(before, this);
    }
    return this._changes ?? NO_CHANGE;
  }

  /** Oublie la comparaison gardée, qui retiendrait l'empreinte précédente. */
  settle() {
    this._before = this._changes = null;
  }
}

const NO_CHANGE = { at: () => false, touches: () => false };

class CutChanges {
  constructor(before, after) {
    this.minX = Math.min(before.minX, after.minX);
    this.minZ = Math.min(before.minZ, after.minZ);
    this.width = Math.max(before.minX + before.width, after.minX + after.width) - this.minX;
    this.height = Math.max(before.minZ + before.height, after.minZ + after.height) - this.minZ;
    this.cells = new Uint8Array(this.width * this.height);
    for (let i = 0; i < this.width; i++) {
      const p = this.minX + i - before.minX, q = this.minX + i - after.minX;
      const inP = p >= 0 && p < before.width, inQ = q >= 0 && q < after.width;
      for (let j = 0; j < this.height; j++) {
        const u = this.minZ + j - before.minZ, v = this.minZ + j - after.minZ;
        const s = inP && u >= 0 && u < before.height ? p * before.height + u : -1;
        const t = inQ && v >= 0 && v < after.height ? q * after.height + v : -1;
        const sa = s < 0 ? 0 : before.a[s], sb = s < 0 ? 0 : before.b[s];
        const ta = t < 0 ? 0 : after.a[t], tb = t < 0 ? 0 : after.b[t];
        if (sa !== ta || sb !== tb || (sa === 0 && sb === -1)) this.cells[i * this.height + j] = 1;
      }
    }
  }

  /** L'entaille a-t-elle pu changer au point (x, z), ou à un pas de lui ? */
  at(x, z) {
    const i = Math.floor(x / CELL_M) - this.minX, j = Math.floor(z / CELL_M) - this.minZ;
    return i >= 0 && i < this.width && j >= 0 && j < this.height && this.cells[i * this.height + j] === 1;
  }

  touches(minX, minZ, maxX, maxZ) {
    const x0 = Math.max(0, Math.floor(minX / CELL_M) - this.minX), x1 = Math.min(this.width - 1, Math.floor(maxX / CELL_M) - this.minX);
    const z0 = Math.max(0, Math.floor(minZ / CELL_M) - this.minZ), z1 = Math.min(this.height - 1, Math.floor(maxZ / CELL_M) - this.minZ);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) if (this.cells[i * this.height + j]) return true;
    return false;
  }
}
