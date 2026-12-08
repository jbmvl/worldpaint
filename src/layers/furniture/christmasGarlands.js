/*
 * christmasGarlands — les illuminations de Noël des rues : guirlandes en
 * festons sous l'égout des façades sur rue, et traversées tendues d'une façade
 * à celle d'en face, portant un motif d'ampoules (étoile, flocon, sapin,
 * cloche).
 *
 * Réglé par `theme.furniture.christmas.garlands` (absent : rien n'est posé).
 * Les façades viennent du bâti (`buildingLayer.garlandFacades`), seul à
 * connaître leurs égouts ; la traversée exige une chaussée entre les deux murs.
 *
 * Tout tient dans une géométrie fusionnée (`furniture-garland`) : le jour elle
 * montre les ampoules éteintes, la nuit un second maillage la **partage** avec
 * le verre additif des lampadaires. Les tirages dérivent de la position au sol.
 */
import { randomAt } from '../../core/groundSeed.js';

const FACADE_SALT = 1651;
const CORNER_SALT = 1653;
const SPAN_SALT = 1657;
const MOTIF_SALT = 1659;
const COLOR_SALT = 1661;

/** Écart des ampoules au mur, longueur et flèche d'un feston, en mètres. */
const WALL_GAP_M = 0.2;
const FESTOON_M = 1.8;
const FESTOON_SAG_M = 0.18;
const WIRE_M = 0.025;
/** Portées d'une traversée, hauteur libre sous elle, et écart minimal entre deux, en mètres. */
const SPAN_MIN_M = 4;
const SPAN_MAX_M = 22;
const SPAN_CLEARANCE_M = 3.8;
const SPAN_APART_M = 14;
/** Deux murs ne se répondent que s'ils se font face : cosinus maximal de leurs normales. */
const SPAN_FACING_COS = -0.8;
const SPAN_CELL_M = SPAN_MAX_M;

const BULB_FACES = [[2, 4, 0], [2, 0, 5], [2, 5, 1], [2, 1, 4], [3, 0, 4], [3, 5, 0], [3, 1, 5], [3, 4, 1]];

const TAU = Math.PI * 2;
const polar = (r, a) => [Math.sin(a) * r, Math.cos(a) * r];

/** Motifs de traversée : des polylignes `[u, v]` en mètres, `u` le long du câble, `v` vers le haut. */
export const SPAN_MOTIFS = [
  // Étoile
  [Array.from({ length: 11 }, (_, i) => polar(i % 2 ? 0.3 : 0.75, (i / 10) * TAU))],
  // Flocon : trois branches traversantes et leurs barbes
  [0, 1, 2, 3, 4, 5].flatMap((i) => {
    const a = (i / 6) * TAU;
    return [[[0, 0], polar(0.72, a)], [polar(0.68, a + 0.3), polar(0.42, a), polar(0.68, a - 0.3)]];
  }),
  // Sapin
  [[[-0.1, -0.75], [-0.1, -0.5], [-0.65, -0.5], [-0.25, -0.05], [-0.48, -0.05], [0, 0.75], [0.48, -0.05], [0.25, -0.05], [0.65, -0.5], [0.1, -0.5], [0.1, -0.75], [-0.1, -0.75]]],
  // Cloche
  [[[-0.65, -0.45], [-0.42, -0.2], [-0.36, 0.35], [-0.15, 0.6], [0.15, 0.6], [0.36, 0.35], [0.42, -0.2], [0.65, -0.45], [-0.65, -0.45]], [[-0.12, -0.62], [0, -0.72], [0.12, -0.62]]],
];

/** Une ampoule : un octaèdre, six sommets — il se lit comme un point sous tous les angles. */
function bulb(buffer, x, y, z, r, color) {
  const base = buffer.positions.length / 3;
  buffer.positions.push(x + r, y, z, x - r, y, z, x, y + r, z, x, y - r, z, x, y, z + r, x, y, z - r);
  for (let i = 0; i < 6; i++) buffer.colors.push(color[0], color[1], color[2]);
  for (const [i, j, k] of BULB_FACES) buffer.indices.push(base + i, base + j, base + k);
}

/** Un brin de fil entre deux points : un ruban debout. */
function wire(buffer, a, b, color) {
  const base = buffer.positions.length / 3;
  buffer.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], b[0], b[1] + WIRE_M, b[2], a[0], a[1] + WIRE_M, a[2]);
  for (let i = 0; i < 4; i++) buffer.colors.push(color[0], color[1], color[2]);
  buffer.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Un fil de `a` à `b` en festons de flèche `sag`, une ampoule tous les `pitch`
 * mètres ; les couleurs se suivent à partir de `first`.
 */
function festoon(buffer, a, b, { pitch, size, sag, colors, wireColor, first = 0, hang = FESTOON_M }) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const count = Math.max(1, Math.round(length / pitch));
  const festoons = Math.max(1, Math.round(length / hang));
  let previous = null;
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const point = [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t - sag * Math.sin(((t * festoons) % 1) * Math.PI),
      a[2] + (b[2] - a[2]) * t,
    ];
    if (previous) wire(buffer, previous, point, wireColor);
    bulb(buffer, point[0], point[1] - size, point[2], size, colors[(first + i) % colors.length]);
    previous = point;
  }
}

/** Point du mur à la fraction `t` de la façade, décollé de `WALL_GAP_M`. */
function onFacade(f, t, y) {
  return [f.ax + (f.bx - f.ax) * t + f.nx * WALL_GAP_M, y, f.az + (f.bz - f.az) * t + f.nz * WALL_GAP_M];
}

/**
 * La façade d'en face, tirée droit devant le point `(x, z)` du mur `from`.
 * @returns {{facade:Object, x:number, z:number, gap:number}|null}
 */
function facing(from, x, z, grid) {
  let best = null;
  const reach = (v) => Math.floor(v / SPAN_CELL_M);
  for (let i = reach(x) - 1; i <= reach(x) + 1; i++) {
    for (let j = reach(z) - 1; j <= reach(z) + 1; j++) {
      for (const f of grid.get(`${i},${j}`) ?? []) {
        if (f === from || f.nx * from.nx + f.nz * from.nz > SPAN_FACING_COS) continue;
        const ex = f.bx - f.ax;
        const ez = f.bz - f.az;
        const cross = from.nx * ez - from.nz * ex;
        if (Math.abs(cross) < 1e-6) continue;
        const gap = ((f.ax - x) * ez - (f.az - z) * ex) / cross;
        const along = ((f.ax - x) * from.nz - (f.az - z) * from.nx) / cross;
        if (along < 0 || along > 1 || gap < SPAN_MIN_M || gap > SPAN_MAX_M) continue;
        if (!best || gap < best.gap) best = { facade: f, x: x + from.nx * gap, z: z + from.nz * gap, gap };
      }
    }
  }
  return best;
}

/** Vrai si un bâtiment se tient sur le trajet du câble, ses deux murs d'accroche exclus. */
function crossesBuilding(fabric, x0, z0, x1, z1) {
  const length = Math.hypot(x1 - x0, z1 - z0);
  for (let d = 0.6; d < length - 0.6; d += 0.5) {
    if (fabric.covers(x0 + ((x1 - x0) * d) / length, z0 + ((z1 - z0) * d) / length)) return true;
  }
  return false;
}

/**
 * Les traversées possibles : au plus une par façade, retenues dans l'ordre d'un
 * tirage lié au sol, jamais deux à moins de `SPAN_APART_M`. Fonction pure.
 *
 * @param {Array<Object>} facades
 * @param {Object} roadIndex `RoadIndex` des chaussées.
 * @param {Object} frame Repère des tirages.
 * @param {Object|null} [fabric] `FabricIndex` du bâti : un câble n'en traverse aucun.
 */
export function planStreetSpans(facades, roadIndex, frame, fabric = null) {
  const grid = new Map();
  for (const f of facades) {
    const key = `${Math.floor((f.ax + f.bx) / 2 / SPAN_CELL_M)},${Math.floor((f.az + f.bz) / 2 / SPAN_CELL_M)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(f);
  }
  const candidates = [];
  for (const f of facades) {
    const x = (f.ax + f.bx) / 2;
    const z = (f.az + f.bz) / 2;
    const hit = facing(f, x, z, grid);
    if (!hit) continue;
    const y = Math.min(f.y, hit.facade.y);
    if (y - Math.max(f.floor, hit.facade.floor) < SPAN_CLEARANCE_M) continue;
    const mx = (x + hit.x) / 2;
    const mz = (z + hit.z) / 2;
    if (!roadIndex.nearestWithin(mx, mz, hit.gap / 2)) continue;
    if (fabric && crossesBuilding(fabric, x, z, hit.x, hit.z)) continue;
    candidates.push({
      a: [x + f.nx * WALL_GAP_M, y, z + f.nz * WALL_GAP_M],
      b: [hit.x - f.nx * WALL_GAP_M, y, hit.z - f.nz * WALL_GAP_M],
      x: mx,
      z: mz,
      draw: randomAt(frame, mx, mz, SPAN_SALT),
    });
  }
  candidates.sort((p, q) => p.draw - q.draw);
  const kept = [];
  for (const span of candidates) {
    if (kept.every((other) => Math.hypot(other.x - span.x, other.z - span.z) >= SPAN_APART_M)) kept.push(span);
  }
  return kept;
}

function appendSpan(buffer, span, frame, colors, wireColor) {
  const { a, b } = span;
  const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const ux = (b[0] - a[0]) / length;
  const uz = (b[2] - a[2]) / length;
  const first = Math.floor(randomAt(frame, span.x, span.z, COLOR_SALT) * colors.length);
  festoon(buffer, a, b, { pitch: 0.36, size: 0.07, sag: 0.35, hang: length, colors, wireColor, first });

  // Un motif au milieu, et un de chaque côté sur les rues larges.
  const motifs = length > 11 ? [0.22, 0.5, 0.78] : [0.5];
  const scale = Math.min(1, length / 7);
  const pick = Math.floor(randomAt(frame, span.x, span.z, MOTIF_SALT) * SPAN_MOTIFS.length);
  motifs.forEach((t, m) => {
    const side = motifs.length > 1 && t !== 0.5;
    const s = side ? scale * 0.65 : scale;
    const shape = SPAN_MOTIFS[(pick + (side ? 1 : 0)) % SPAN_MOTIFS.length];
    const color = colors[(first + m) % colors.length];
    const y = a[1] - 0.35 * Math.sin(t * Math.PI) - 0.8 * s;
    const point = ([u, v]) => [a[0] + ux * (length * t + u * s), y + v * s, a[2] + uz * (length * t + u * s)];
    for (const line of shape) {
      for (let i = 1; i < line.length; i++) {
        festoon(buffer, point(line[i - 1]), point(line[i]), { pitch: 0.14, size: 0.055, sag: 0, colors: [color], wireColor });
      }
    }
  });
}

/**
 * Verse les illuminations dans `buffer`, les façades les plus proches d'abord.
 *
 * @param {Object} layer `FurnitureLayer`.
 * @param {Object} buffer `context.buffers.garland`.
 * @param {Array<{ax:number,az:number,bx:number,bz:number,nx:number,nz:number,y:number,floor:number}>|null} facades
 * @param {Object|null} roadIndex
 * @param {{x:number,z:number}} here
 * @param {Object|null} [fabric]
 * @returns {{facades:number, spans:number}}
 */
export function buildChristmasGarlands(layer, buffer, facades, roadIndex, here, fabric = null) {
  const out = { facades: 0, spans: 0 };
  const rule = layer.theme?.furniture?.christmas?.garlands;
  if (!rule || !facades?.length) return out;
  const { frame } = layer.bubble;
  const C = layer.theme.furniture.colors;
  const colors = [C.garlandRed, C.garlandYellow, C.garlandGreen, C.garlandBlue, C.garlandPink];
  const wireColor = C.garlandWire;
  const distance = (f) => Math.hypot((f.ax + f.bx) / 2 - here.x, (f.az + f.bz) / 2 - here.z);
  const near = facades.map((f) => ({ f, d: distance(f) })).sort((p, q) => p.d - q.d);

  for (const { f } of near) {
    if (out.facades >= rule.maxFacades) break;
    const x = (f.ax + f.bx) / 2;
    const z = (f.az + f.bz) / 2;
    if (randomAt(frame, x, z, FACADE_SALT) >= rule.share) continue;
    const first = Math.floor(randomAt(frame, x, z, COLOR_SALT) * colors.length);
    const style = { pitch: 0.32, size: 0.065, colors, wireColor, first };
    festoon(buffer, onFacade(f, 0, f.y), onFacade(f, 1, f.y), { ...style, sag: FESTOON_SAG_M });
    // Certaines maisons descendent aussi la guirlande aux deux angles.
    if (randomAt(frame, x, z, CORNER_SALT) < rule.cornerShare) {
      for (const t of [0, 1]) festoon(buffer, onFacade(f, t, f.y), onFacade(f, t, f.floor + 0.4), { ...style, sag: 0 });
    }
    out.facades++;
  }

  if (roadIndex) {
    const spans = planStreetSpans(near.map((entry) => entry.f), roadIndex, frame, fabric)
      .sort((p, q) => Math.hypot(p.x - here.x, p.z - here.z) - Math.hypot(q.x - here.x, q.z - here.z))
      .slice(0, rule.maxSpans);
    for (const span of spans) appendSpan(buffer, span, frame, colors, wireColor);
    out.spans = spans.length;
  }
  return out;
}

/** Aligne le maillage allumé de nuit sur la géométrie de jour, qu'il partage. */
export function syncGarlandGlow(layer) {
  const source = layer.linear.get('garland');
  let glow = layer.garlandGlow;
  if (!source) {
    if (glow) layer.group.remove(glow);
    layer.garlandGlow = null;
    return;
  }
  if (!glow) {
    glow = new layer.THREE.Mesh(source.geometry, layer.lampGlassMaterial);
    glow.name = 'furniture-garland-glow';
    glow.matrixAutoUpdate = false;
    glow.updateMatrix();
    layer.group.add(glow);
    layer.garlandGlow = glow;
  }
  glow.geometry = source.geometry;
  glow.visible = layer.lampGlassMaterial.opacity > 0.01;
}
