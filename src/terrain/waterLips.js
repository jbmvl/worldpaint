/*
 * waterLips — le barrage d'une retenue. Là où la nappe, tenue à sa cote par
 * `waterRelief`, domine juste au-dehors une eau ou un sol plus bas, le relief
 * dresse une marche : ce module dit où elle court et de quelle hauteur. Il ne
 * dessine rien.
 *
 * Les tuiles ne relèvent pas le barrage linéaire : une retenue se reconnaît à
 * un indice d'ouvrage (point `reservoir`/`basin` dans la nappe, emprise
 * `landuse=dam` à portée). Un lac sans indice garde sa marche telle que le
 * relief la donne, en mur d'eau à son exutoire.
 *
 * Les sondes partent des sommets du contour, jamais de l'observateur : le
 * même lac rend les mêmes bords.
 */
import { classPolygons } from './surfaceClassification.js';

/** Pas des sondes le long du contour, en mètres. */
export const LIP_STEP_M = 3;
/** Sonde de l'eau d'en face : l'autre nappe commence au contour. */
const WATER_PROBE_M = 3;
/** Chute minimale d'une marche, vers l'eau d'en face ou vers le sol. */
const WATER_DROP_M = 3;
const LAND_DROP_M = 6;
/** Un barrage plus court n'est qu'un accident du contour. */
const MIN_RUN_M = 8;
/** Sondes ajoutées à chaque bout : le barrage s'encastre dans le versant. */
const ABUTMENT_PROBES = 2;
/** Portée d'une emprise `landuse=dam` autour de la nappe qu'elle retient. */
const DAM_HINT_M = 30;

function segmentDistance(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  const ex = x - a.x - t * dx, ez = z - a.z - t * dz;
  return Math.sqrt(ex * ex + ez * ez);
}

function ringContains(ring, x, z) {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) yes = !yes;
  }
  return yes;
}

function nearDam(dams, x, z) {
  for (const ring of dams) {
    if (ringContains(ring, x, z)) return true;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      if (segmentDistance(x, z, ring[j], ring[i]) < DAM_HINT_M) return true;
  }
  return false;
}

function retained(relief, group, reservoirs, dams) {
  if (reservoirs.some(p => relief.insideLake(p.x, p.z, group))) return true;
  if (!dams.length) return false;
  return group.pieces.some(p => p.rings.some(ring => ring.some(v => nearDam(dams, v.x, v.z))));
}

/** Sondes d'un anneau : position, normale sortante, pied de la marche (`NaN` sans marche). */
function probeRing(relief, group, ring) {
  const out = [];
  const POINT = {};
  const far = relief.bankReachM + 4;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    const dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.sqrt(dx * dx + dz * dz);
    if (length < 1e-3) continue;
    let nx = dz / length, nz = -dx / length;
    const steps = Math.max(1, Math.round(length / LIP_STEP_M));
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const x = a.x + dx * t, z = a.z + dz * t;
      if (k === 0 && relief.insideLake(x + nx * 0.5, z + nz * 0.5, group)) { nx = -nx; nz = -nz; }
      const ox = x + nx * WATER_PROBE_M, oz = z + nz * WATER_PROBE_M;
      const raw = relief.elevationAt(ox, oz);
      let bottom = NaN;
      if (Number.isFinite(raw)) {
        relief.sample(ox, oz, raw, POINT);
        if (POINT.inWater) { if (POINT.elevation < group.level - WATER_DROP_M) bottom = POINT.elevation; }
        else {
          const low = relief.elevationAt(x + nx * far, z + nz * far);
          if (low < group.level - LAND_DROP_M) bottom = low;
        }
      }
      out.push({ x, z, nx, nz, bottom });
    }
  }
  return out;
}

/** Normale lissée sur ses voisines : les sondes changent d'arête sans se croiser. */
function smoothNormals(points) {
  return points.map((p, i) => {
    const a = points[i - 1] || p, b = points[i + 1] || p;
    const nx = a.nx + 2 * p.nx + b.nx, nz = a.nz + 2 * p.nz + b.nz;
    const n = Math.sqrt(nx * nx + nz * nz) || 1;
    return { x: p.x, z: p.z, nx: nx / n, nz: nz / n };
  });
}

/**
 * Barrages des retenues de `relief` (`WaterRelief`) : `{ top, points }`, `top`
 * la cote de la nappe (mètres du MNT), `points` les sondes en mètres locaux,
 * avec la normale sortante.
 *
 * @param {{x:number,z:number}[]} [hints.reservoirs] Points `reservoir`/`basin`.
 * @param {{x:number,z:number}[][]} [hints.dams] Anneaux `landuse=dam`.
 */
export function findWaterLips(relief, { reservoirs = [], dams = [] } = {}) {
  const lips = [];
  for (const group of relief?.lakes ?? []) {
    if (!retained(relief, group, reservoirs, dams)) continue;
    for (const piece of group.pieces) for (const ring of piece.rings) {
      const probes = probeRing(relief, group, ring);
      const n = probes.length;
      const lip = p => Number.isFinite(p.bottom);
      // Un départ hors marche : une marche qui chevauche la fermeture de l'anneau reste d'un tenant.
      const start = probes.findIndex(p => !lip(p));
      if (start < 0) continue;
      let run = 0;
      for (let k = 1; k <= n; k++) {
        if (lip(probes[(start + k) % n])) { run++; continue; }
        if (run * LIP_STEP_M >= MIN_RUN_M) {
          const pad = Math.min(ABUTMENT_PROBES, (n - run) >> 1);
          const points = [];
          for (let j = k - run - pad; j < k + pad; j++) points.push(probes[(start + j + n) % n]);
          lips.push({ top: group.level, points: smoothNormals(points) });
        }
        run = 0;
      }
    }
  }
  return lips;
}

/** Indices d'ouvrage des tuiles : points `reservoir`/`basin`, anneaux `landuse=dam`, en mètres locaux. */
export function readLipHints(source, tiles, frame) {
  const reservoirs = [], dams = [];
  const local = ([lng, lat]) => frame.toLocal(lng, lat);
  source.forEachFeature('poi', tiles, (geometry) => {
    if (geometry.type === 'Point') reservoirs.push(local(geometry.coordinates));
  }, p => p.class === 'reservoir' || p.class === 'basin');
  source.forEachFeature('landuse', tiles, (geometry) => {
    for (const rings of classPolygons(geometry)) if (rings[0]?.length) dams.push(rings[0].map(local));
  }, p => p.class === 'dam');
  return { reservoirs, dams };
}
