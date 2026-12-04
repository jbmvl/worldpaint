/*
 * farRivers — les rivières du relief lointain : un ruban continu posé sur la
 * nappe, tiré des traits `waterway` des tuiles au zoom du MNT lointain. Une
 * rivière est bien plus étroite qu'une maille : la matière des sommets ne peut
 * pas la porter.
 *
 * Le trait est coupé aux lignes de la grille et aux diagonales des mailles, de
 * sorte que chaque tronçon tienne dans un triangle de la nappe et s'y pose. La
 * largeur est la même partout : la carte n'en donne pas.
 */

import { WATERWAY_SOURCE_LAYER } from './surfaceClassification.js';
import { readRings, ringScratch } from './farCover.js';

export const FAR_RIVER_WIDTH_M = 60;
/** Hauteur du ruban sur la nappe, en mètres. */
export const FAR_RIVER_LIFT_M = 2;

const isFarRiver = (p) => p.class === 'river' && p.brunnel !== 'tunnel' && p.intermittent !== 1 && p.intermittent !== true;

/**
 * Traits des rivières en coordonnées de grille (x, y alternés), coupés à la
 * grille et aux diagonales. Chaque tuile ne rend que son emprise, sans sa
 * marge : deux voisines ne se superposent pas.
 *
 * @param {Float32Array[]} lines Reçoit les traits.
 * @param {Parameters<import('./farCover.js').paintFarCoverSteps>[1]} tiles
 * @param {Parameters<import('./farCover.js').paintFarCoverSteps>[2]} grid
 */
export function* readFarRiversSteps(lines, tiles, grid) {
  const last = grid.side - 1;
  const scratch = ringScratch(last);
  for (const entry of tiles) {
    const layer = entry?.tile?.layers?.[WATERWAY_SOURCE_LAYER];
    if (!layer) continue;
    const span = 2 ** (grid.zoom - entry.z);
    const width = span * grid.cells;
    const ox = entry.x * width - grid.x0 * grid.cells;
    const oy = entry.y * width - grid.y0 * grid.cells;
    const box = [Math.max(0, ox), Math.max(0, oy), Math.min(last, ox + width), Math.min(last, oy + width)];
    for (let f = 0; f < layer.length; f++) {
      const feature = layer.feature(f);
      if (feature.type !== 2 || !isFarRiver(feature.properties)) continue;
      const parts = readRings(feature, scratch, ox, oy, width / layer.extent);
      for (let r = 0; r < parts; r++) cutLine(lines, scratch.points, scratch.rings[r], scratch.rings[r + 1], box);
      yield;
    }
  }
}

/** Coupe un trait aux lignes `x`, `y`, `x + y` entières et au bord de `box`, hors de laquelle il s'interrompt. */
function cutLine(lines, points, first, end, [left, top, right, bottom]) {
  let run = [];
  const close = () => {
    if (run.length >= 4) lines.push(Float32Array.from(run));
    run = [];
  };
  const cuts = [];
  const cross = (a, b) => {
    for (let k = Math.floor(Math.min(a, b)) + 1; k < Math.max(a, b); k++) cuts.push((k - a) / (b - a));
  };
  for (let a = first; a + 3 < end; a += 2) {
    const x0 = points[a], y0 = points[a + 1], x1 = points[a + 2], y1 = points[a + 3];
    if (Math.max(x0, x1) < left || Math.min(x0, x1) > right || Math.max(y0, y1) < top || Math.min(y0, y1) > bottom) {
      close();
      continue;
    }
    cuts.length = 0;
    cuts.push(0, 1);
    cross(x0, x1);
    cross(y0, y1);
    cross(x0 + y0, x1 + y1);
    cuts.sort((s, t) => s - t);
    for (let c = 0; c + 1 < cuts.length; c++) {
      const s = cuts[c], t = cuts[c + 1];
      if (t - s < 1e-6) continue;
      const mx = x0 + (x1 - x0) * (s + t) / 2, my = y0 + (y1 - y0) * (s + t) / 2;
      if (mx < left || mx > right || my < top || my > bottom) {
        close();
        continue;
      }
      if (!run.length) run.push(x0 + (x1 - x0) * s, y0 + (y1 - y0) * s);
      run.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
  }
  close();
}

/**
 * Le ruban des traits sur la nappe, interrompu sur les mailles que la bulle
 * couvre et sur celles qui manquent.
 *
 * @param {Float32Array[]} lines Traits de `readFarRiversSteps`.
 * @param {{x: number, z: number, step: number, n: number, cells: Uint8Array, positions: Float32Array}} surface La nappe montée.
 * @param {(i:number, j:number) => boolean} covered
 * @returns {{positions: Float32Array, index: Uint32Array}}
 */
export function farRiverRibbon(lines, surface, covered) {
  const { n, cells, step } = surface;
  const half = FAR_RIVER_WIDTH_M / 2 / step;
  const positions = [];
  const index = [];
  const filled = (gx, gy) => {
    const i = Math.max(0, Math.min(n - 1, Math.floor(gx)));
    const j = Math.max(0, Math.min(n - 1, Math.floor(gy)));
    return cells[j * n + i] || covered(i, j);
  };
  // Un bord qui déborde sur une maille sans relief garde la cote de l'axe.
  const put = (gx, gy, ax, ay) => {
    const y = filled(gx, gy) ? heightOn(surface, gx, gy) : heightOn(surface, ax, ay);
    positions.push(surface.x + gx * step, y + FAR_RIVER_LIFT_M, surface.z + gy * step);
  };
  for (const line of lines) {
    let joined = false;
    for (let a = 0; a + 3 < line.length; a += 2) {
      const i = Math.min(n - 1, Math.floor((line[a] + line[a + 2]) / 2));
      const j = Math.min(n - 1, Math.floor((line[a + 1] + line[a + 3]) / 2));
      if (covered(i, j) || !cells[j * n + i]) {
        joined = false;
        continue;
      }
      for (let b = joined ? a + 2 : a; b <= a + 2; b += 2) {
        // Travers pris entre les deux voisins du point : le ruban reste joint au coude.
        const p = Math.max(0, b - 2), q = Math.min(line.length - 2, b + 2);
        const dx = line[q] - line[p], dy = line[q + 1] - line[p + 1];
        const k = half / (Math.hypot(dx, dy) || 1);
        put(line[b] - dy * k, line[b + 1] + dx * k, line[b], line[b + 1]);
        put(line[b] + dy * k, line[b + 1] - dx * k, line[b], line[b + 1]);
      }
      const v = positions.length / 3 - 4;
      index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
      joined = true;
    }
  }
  return { positions: Float32Array.from(positions), index: Uint32Array.from(index) };
}

/** Cote de la nappe au point de grille, sur le triangle affiché. */
export function heightOn({ n, positions }, gx, gy) {
  const i = Math.max(0, Math.min(n - 1, Math.floor(gx)));
  const j = Math.max(0, Math.min(n - 1, Math.floor(gy)));
  const u = gx - i, v = gy - j;
  const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
  const h = (k) => positions[k * 3 + 1];
  return u + v <= 1
    ? h(a) * (1 - u - v) + h(b) * u + h(c) * v
    : h(b) * (1 - v) + h(c) * (1 - u) + h(d) * (u + v - 1);
}
