/*
 * cityBlock — l'immeuble de grande ville : ses mitoyens, son comble à la
 * Mansart, sa corniche et ses balcons filants.
 *
 * Une grande ville est faite d'emprises accolées. Ce qu'un pan regarde
 * (`wallExposure`) décide donc de tout : un mitoyen est aveugle et monte droit,
 * une cour n'a que ses baies, la rue porte le décor.
 *
 * Le comble suit l'empreinte réelle (`insetRing`), pas son rectangle orienté :
 * une emprise d'angle ou en U garde son brisis sur chaque pan. Un contour qui
 * ne se rentre pas proprement rend `null`, et l'immeuble reste en terrasse.
 *
 * Les cotes viennent de la palette du pays (`theme.towns[…].block`). Aucune
 * dépendance à three ; tout s'écrit dans un accumulateur de facettes.
 */
import { randomAt } from '../core/groundSeed.js';
import { pointInRing } from './furniturePlacement.js';

/** Maille de l'index des emprises, en mètres. */
const GRID_M = 24;
/** Un voisin collé se trouve à cette distance derrière le pan. */
const PARTY_PROBE_M = 0.7;
/** Une emprise à cette distance en face du pan en fait une cour. */
const COURT_PROBE_M = 9;
/** Part de la hauteur qu'un voisin doit atteindre pour rendre le pan aveugle. */
const PARTY_HEIGHT_SHARE = 0.5;
/** Écart au contour sous lequel un sommet ne compte pas pour le comble, en mètres. */
const SIMPLIFY_M = 0.35;
/** Débord d'onglet le plus long, en multiples du retrait. */
const MITRE_LIMIT = 3;

/** Les emprises d'une ville, rangées par maille : « quelle emprise contient ce point ? » */
export class FootprintGrid {
  constructor() {
    this.cells = new Map();
  }

  /** @param {{footprint:Array<{x:number,z:number}>, minX:number, maxX:number, minZ:number, maxZ:number}} item */
  add(item) {
    if (!item.footprint) return;
    for (let i = Math.floor(item.minX / GRID_M); i <= Math.floor(item.maxX / GRID_M); i++) {
      for (let j = Math.floor(item.minZ / GRID_M); j <= Math.floor(item.maxZ / GRID_M); j++) {
        const key = `${i},${j}`;
        const cell = this.cells.get(key);
        if (cell) cell.push(item);
        else this.cells.set(key, [item]);
      }
    }
  }

  /** Vrai si une emprise autre que `self`, haute d'au moins `minHeight`, contient le point. */
  covers(x, z, self, minHeight = 0) {
    const cell = this.cells.get(`${Math.floor(x / GRID_M)},${Math.floor(z / GRID_M)}`);
    if (!cell) return false;
    return cell.some((o) => o !== self && o.heightM >= minHeight &&
      x >= o.minX && x <= o.maxX && z >= o.minZ && z <= o.maxZ && pointInRing(o.footprint, x, z));
  }
}

/**
 * Ce que regarde un pan : `party`, un voisin collé sur toute sa longueur ;
 * `court`, un autre corps à quelques mètres ; `street`, le dégagement.
 */
export function wallExposure(a, b, nx, nz, grid, self, height) {
  if (!grid) return 'street';
  const probe = (t, out, minHeight) =>
    grid.covers(a.x + (b.x - a.x) * t + nx * out, a.z + (b.z - a.z) * t + nz * out, self, minHeight);
  const tall = height * PARTY_HEIGHT_SHARE;
  if (probe(0.12, PARTY_PROBE_M, tall) && probe(0.5, PARTY_PROBE_M, tall) && probe(0.88, PARTY_PROBE_M, tall)) return 'party';
  return probe(0.5, COURT_PROBE_M, 0) || (self?.footprint && pointInRing(self.footprint, (a.x + b.x) / 2 + nx * COURT_PROBE_M, (a.z + b.z) / 2 + nz * COURT_PROBE_M))
    ? 'court'
    : 'street';
}

/** L'immeuble type de la palette va-t-il à ce bâtiment ? */
export function cityBlockFor(block, { inTown, height, look, barn, personality }) {
  if (!block || !inTown || barn || height < block.minHeightM || height > block.maxHeightM) return null;
  if (personality === 'church' || personality === 'castle') return null;
  // Une devanture ne change que le rez-de-chaussée ; une allure propre garde la sienne.
  if (look && (look.wall || look.roof || look.shape || look.spire || look.dome || look.minaret || look.towers)) return null;
  return block;
}

/** Normale sortante d'une arête, dans le sens de parcours de `_appendBuilding`. */
function outward(a, b) {
  const nx = b.z - a.z;
  const nz = -(b.x - a.x);
  const length = Math.hypot(nx, nz) || 1;
  return { nx: nx / length, nz: nz / length, length };
}

/** Le contour sans ses décrochements plus petits que `SIMPLIFY_M`. */
export function simplifyRing(ring) {
  const out = ring.slice();
  for (let changed = true; changed && out.length > 3;) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const p = out[(i + out.length - 1) % out.length];
      const q = out[i];
      const r = out[(i + 1) % out.length];
      const { nx, nz, length } = outward(p, r);
      const off = Math.abs((q.x - p.x) * nx + (q.z - p.z) * nz);
      if (off < SIMPLIFY_M || length < SIMPLIFY_M) {
        out.splice(i, 1);
        changed = true;
      }
    }
  }
  return out;
}

const signedArea = (ring) => ring.reduce((sum, p, i) => {
  const q = ring[(i + 1) % ring.length];
  return sum + p.x * q.z - q.x * p.z;
}, 0) / 2;

function crosses(a, b, c, d) {
  const side = (p, q, r) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/**
 * Le contour rentré (ou sorti, retrait négatif) pan par pan, à onglets.
 *
 * @param {Array<{x:number,z:number}>} ring
 * @param {number[]} offsets Retrait de chaque pan `i → i + 1`, en mètres.
 * @returns {Array<{x:number,z:number}>|null} Autant de sommets, ou `null` si le
 *          contour se retourne ou se croise.
 */
export function insetRing(ring, offsets) {
  const count = ring.length;
  const out = [];
  for (let i = 0; i < count; i++) {
    const h = (i + count - 1) % count;
    const e0 = outward(ring[h], ring[i]);
    const e1 = outward(ring[i], ring[(i + 1) % count]);
    const det = e0.nx * e1.nz - e0.nz * e1.nx;
    let dx;
    let dz;
    if (Math.abs(det) < 0.12) {
      const off = (offsets[h] + offsets[i]) / 2;
      dx = -(e0.nx + e1.nx) / 2 * off;
      dz = -(e0.nz + e1.nz) / 2 * off;
    } else {
      dx = (-offsets[h] * e1.nz + offsets[i] * e0.nz) / det;
      dz = (-offsets[i] * e0.nx + offsets[h] * e1.nx) / det;
      const reach = Math.hypot(dx, dz);
      const limit = MITRE_LIMIT * Math.max(Math.abs(offsets[h]), Math.abs(offsets[i]));
      if (reach > limit) {
        dx *= limit / reach;
        dz *= limit / reach;
      }
    }
    out.push({ x: ring[i].x + dx, z: ring[i].z + dz });
  }
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    if ((out[j].x - out[i].x) * (ring[j].x - ring[i].x) + (out[j].z - out[i].z) * (ring[j].z - ring[i].z) <= 0) return null;
    for (let k = i + 2; k < count; k++) {
      if ((k + 1) % count === i) continue;
      if (crosses(out[i], out[j], out[k], out[(k + 1) % count])) return null;
    }
  }
  return Math.abs(signedArea(out)) > 4 ? out : null;
}

/** Un quadrilatère à facettes, tourné du côté de `(ox, oy, oz)`. */
function pushQuad(buffer, p, q, r, s, ox, oy, oz, color) {
  const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
  const vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-6) return;
  const flip = nx * ox + ny * oy + nz * oz < 0;
  const sign = (flip ? -1 : 1) / length;
  nx *= sign; ny *= sign; nz *= sign;
  const corners = flip ? [p, r, q, p, s, r] : [p, q, r, p, r, s];
  for (const c of corners) {
    buffer.positions.push(c[0], c[1], c[2]);
    buffer.normals.push(nx, ny, nz);
    buffer.colors.push(color[0], color[1], color[2]);
  }
}

/** Une face horizontale : l'anneau triangulé, tourné vers le ciel. */
function pushCap(buffer, ring, faces, y, color) {
  for (const [i0, i1, i2] of faces) {
    for (const index of [i0, i2, i1]) {
      buffer.positions.push(ring[index].x, y, ring[index].z);
      buffer.normals.push(0, 1, 0);
      buffer.colors.push(color[0], color[1], color[2]);
    }
  }
}

const scaled = (color, k) => color.map((c) => Math.min(1, c * k));

/** Le plan d'un comble : ses contours et ce que regarde chacun de ses pans, ou `null`. */
export function blockRoofPlan(footprint, block, grid, self, height) {
  const ring = simplifyRing(footprint);
  const exposures = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const { nx, nz } = outward(a, b);
    return wallExposure(a, b, nx, nz, grid, self, height);
  });
  const offsets = (m) => exposures.map((e) => (e === 'party' ? 0 : m));
  const { insetM, capInsetM } = block.mansard;
  const lower = insetRing(ring, offsets(insetM)) ?? insetRing(ring, offsets(insetM / 2));
  if (!lower) return null;
  return { ring, exposures, lower, cap: insetRing(lower, offsets(capInsetM)), brow: insetRing(ring, offsets(-1)) };
}

/** Hauteur du comble au-dessus de l'égout. */
export const blockRoofRise = (block) => block.mansard.lowerM + block.mansard.capM;

/**
 * Brisis, terrasson et corniche. Sur un mitoyen le mur monte droit jusqu'au
 * brisis : c'est le pignon aveugle qui porte les souches.
 *
 * @param {Function} triangulate `(ring) => faces` (celle de three).
 * @param {{roof:number[], cap:number[], wall:number[]}} colors
 */
export function appendBlockRoof(buffer, plan, block, eaves, lift, colors, triangulate) {
  const { ring, exposures, lower, cap, brow } = plan;
  const breakY = eaves + block.mansard.lowerM + lift;
  const topY = breakY + (cap ? block.mansard.capM : 0);
  const trim = scaled(colors.wall, block.cornice.shade);
  const corniceBottom = eaves - block.cornice.heightM;
  const out = block.cornice.outM;
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const a = ring[i];
    const b = ring[j];
    const { nx, nz } = outward(a, b);
    const party = exposures[i] === 'party';
    pushQuad(buffer, [a.x, eaves, a.z], [b.x, eaves, b.z], [lower[j].x, breakY, lower[j].z], [lower[i].x, breakY, lower[i].z],
      nx, 0.2, nz, party ? colors.wall : colors.roof);
    if (cap) {
      pushQuad(buffer, [lower[i].x, breakY, lower[i].z], [lower[j].x, breakY, lower[j].z], [cap[j].x, topY, cap[j].z], [cap[i].x, topY, cap[i].z],
        nx * 0.2, 1, nz * 0.2, party ? colors.wall : colors.cap);
    }
    if (party || !brow) continue;
    pushLedge(buffer, a, b, brow[i], brow[j], out, corniceBottom, eaves + 0.05, nx, nz, trim);
  }
  const top = cap ?? lower;
  pushCap(buffer, top, triangulate(top), topY, colors.cap);
}

/** Saillie horizontale devant un pan : chant, dessous, dessus. `ea`, `eb` : le contour sorti d'un mètre ; `edgeOnly` : le chant seul, au loin. */
function pushLedge(buffer, a, b, ea, eb, out, bottom, top, nx, nz, color, edgeOnly = false) {
  const p = { x: a.x + (ea.x - a.x) * out, z: a.z + (ea.z - a.z) * out };
  const q = { x: b.x + (eb.x - b.x) * out, z: b.z + (eb.z - b.z) * out };
  pushQuad(buffer, [p.x, bottom, p.z], [q.x, bottom, q.z], [q.x, top, q.z], [p.x, top, p.z], nx, 0, nz, color);
  if (edgeOnly) return [p, q];
  pushQuad(buffer, [a.x, bottom, a.z], [b.x, bottom, b.z], [q.x, bottom, q.z], [p.x, bottom, p.z], 0, -1, 0, scaled(color, 0.85));
  pushQuad(buffer, [a.x, top, a.z], [b.x, top, b.z], [q.x, top, q.z], [p.x, top, p.z], 0, 1, 0, color);
  return [p, q];
}

/**
 * Balcons filants : une dalle et son garde-corps devant les étages dits par
 * `levels`, sur les seuls pans de rue. `fine` : garde-corps, de près seulement ;
 * au loin sa lisse seule barrerait les fenêtres d'un fil noir.
 *
 * @param {number[]} levels Cotes des dalles, en mètres.
 */
export function appendRunningBalconies(buffer, plan, block, levels, wall, rail, fine) {
  const { ring, exposures, brow } = plan;
  if (!brow) return;
  const { outM, slabM, railM, barM, barWidthM, minLengthM } = block.balcony;
  const slab = scaled(wall, block.cornice.shade);
  for (let i = 0; i < ring.length; i++) {
    if (exposures[i] !== 'street') continue;
    const j = (i + 1) % ring.length;
    const { nx, nz, length } = outward(ring[i], ring[j]);
    if (length < minLengthM) continue;
    for (const y of levels) {
      const [p, q] = pushLedge(buffer, ring[i], ring[j], brow[i], brow[j], outM, y - slabM, y, nx, nz, slab, !fine);
      if (!fine) continue;
      const run = Math.hypot(q.x - p.x, q.z - p.z);
      const panel = (t0, t1, y0, y1) => {
        const x0 = p.x + (q.x - p.x) * t0, z0 = p.z + (q.z - p.z) * t0;
        const x1 = p.x + (q.x - p.x) * t1, z1 = p.z + (q.z - p.z) * t1;
        pushQuad(buffer, [x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0], nx, 0, nz, rail);
      };
      panel(0, 1, y + railM - 0.08, y + railM);
      panel(0, 1, y + 0.1, y + 0.15);
      const bars = Math.max(1, Math.round(run / barM));
      for (let k = 0; k <= bars; k++) {
        const middle = Math.min(run - barWidthM / 2, Math.max(barWidthM / 2, (k / bars) * run));
        panel((middle - barWidthM / 2) / run, (middle + barWidthM / 2) / run, y, y + railM - 0.08);
      }
    }
  }
}

/**
 * Lucarnes de pierre à l'aplomb des travées, sur les pans de rue.
 *
 * @param {(length:number) => {columns:number, first:number, spacing:number}} gridFor
 *   Travées d'un pan (`windowGrid`).
 */
export function appendBlockDormers(buffer, plan, block, eaves, colors, gridFor) {
  const { ring, exposures } = plan;
  const { widthM, heightM, sillM, setbackM } = block.dormer;
  const { lowerM, insetM } = block.mansard;
  const slope = insetM / lowerM;
  const half = widthM / 2;
  const y0 = eaves + sillM;
  const y1 = y0 + heightM;
  const back = Math.max(setbackM + 0.1, slope * (sillM + heightM));
  for (let i = 0; i < ring.length; i++) {
    if (exposures[i] !== 'street') continue;
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const { nx, nz, length } = outward(a, b);
    const ux = (b.x - a.x) / length;
    const uz = (b.z - a.z) / length;
    const grid = gridFor(length);
    const at = (along, depth, y) => [a.x + ux * along - nx * depth, y, a.z + uz * along - nz * depth];
    for (let c = 0; c < grid.columns; c++) {
      const s = grid.first + c * grid.spacing;
      pushQuad(buffer, at(s - half, setbackM, y0), at(s + half, setbackM, y0), at(s + half, setbackM, y1), at(s - half, setbackM, y1), nx, 0, nz, colors.stone);
      const g = half * 0.66;
      pushQuad(buffer, at(s - g, setbackM - 0.04, y0 + 0.12), at(s + g, setbackM - 0.04, y0 + 0.12), at(s + g, setbackM - 0.04, y1 - 0.25), at(s - g, setbackM - 0.04, y1 - 0.25), nx, 0, nz, colors.glass);
      for (const side of [-1, 1]) {
        pushQuad(buffer, at(s + side * half, setbackM, y0), at(s + side * half, setbackM, y1), at(s + side * half, back, y1), at(s + side * half, slope * sillM, y0), ux * side, 0, uz * side, colors.roof);
      }
      pushQuad(buffer, at(s - half - 0.1, setbackM - 0.15, y1), at(s + half + 0.1, setbackM - 0.15, y1), at(s + half + 0.1, back + 0.15, y1 + 0.15), at(s - half - 0.1, back + 0.15, y1 + 0.15), 0, 1, 0, colors.cap);
    }
  }
}

/** Souches adossées aux mitoyens, leurs mitrons en file. */
export function appendPartyStacks(buffer, plan, block, frame, ridge, wall, pots) {
  const { ring, exposures } = plan;
  const { lengthM, thicknessM, riseM, potM, share, sinkM } = block.stack;
  const box = (cx, cz, ux, uz, nx, nz, halfLong, halfThick, y0, y1, color) => {
    const at = (l, t, y) => [cx + ux * l * halfLong + nx * t * halfThick, y, cz + uz * l * halfLong + nz * t * halfThick];
    for (const s of [-1, 1]) {
      pushQuad(buffer, at(-1, s, y0), at(1, s, y0), at(1, s, y1), at(-1, s, y1), nx * s, 0, nz * s, color);
      pushQuad(buffer, at(s, -1, y0), at(s, 1, y0), at(s, 1, y1), at(s, -1, y1), ux * s, 0, uz * s, color);
    }
    pushQuad(buffer, at(-1, -1, y1), at(1, -1, y1), at(1, 1, y1), at(-1, 1, y1), 0, 1, 0, color);
  };
  for (let i = 0; i < ring.length; i++) {
    if (exposures[i] !== 'party') continue;
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const { nx, nz, length } = outward(a, b);
    if (length < lengthM * 1.6) continue;
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    if (randomAt(frame, mx, mz, 1511) >= share) continue;
    const t = 0.35 + randomAt(frame, mx, mz, 1513) * 0.3;
    const cx = a.x + (b.x - a.x) * t - nx * (thicknessM / 2 + 0.05);
    const cz = a.z + (b.z - a.z) * t - nz * (thicknessM / 2 + 0.05);
    const ux = (b.x - a.x) / length;
    const uz = (b.z - a.z) / length;
    const half = lengthM * (0.7 + randomAt(frame, mx, mz, 1523) * 0.6) / 2;
    box(cx, cz, ux, uz, nx, nz, half, thicknessM / 2, ridge - sinkM, ridge + riseM, wall);
    box(cx, cz, ux, uz, nx, nz, half * 0.88, 0.12, ridge + riseM, ridge + riseM + potM, pots);
  }
}
