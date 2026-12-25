/*
 * watersideTrees — les arbres plantés en rang sur les berges : les frênes
 * têtards qui bordent les fossés et les canaux du Marais poitevin. Le pays les
 * nomme (`region.waterside`) ; ailleurs, rien.
 *
 * Un rang, pas un semis : un arbre tous les `WATERSIDE_SPACING_M` le long de
 * la rive, interrompu par tronçons (`WATERSIDE_PRESENCE_CELL_M`) — une berge
 * plantée d'un bout à l'autre se lirait comme une haie. Présence et rive se
 * tirent par maille du sol, jamais par trait : la même berge garde ses
 * arbres d'une reconstruction à l'autre. Une maille de `WATERSIDE_SPACING_M`
 * ne porte qu'un arbre, ce qui retire les doublons d'un trait répété entre
 * deux tuiles. Pose des plus proches aux plus lointains, jusqu'au plafond.
 */

import { lotOf } from '../../core/decorLot.js';
import { cellRandomAt, randomAt, worldCellAt } from '../../core/groundSeed.js';
import { lngToTileX, latToTileY } from '../../core/tileMath.js';
import { WATERWAY_SOURCE_LAYER } from '../../terrain/groundClassMap.js';
import { resamplePath } from '../ribbonGeometry.js';
import { sharesFor } from '../../core/regionInterpretation.js';
import { pickShare } from '../furniturePlacement.js';
import { pointInAreas } from '../settlement.js';
import { FURNITURE_LIMITS, FURNITURE_RADIUS_M, PLANTED_TREE } from './catalog.js';

/** Cours d'eau dont la berge se plante : les fossés et les canaux d'un marais desséché. */
export const WATERSIDE_WATERWAYS = new Set(['canal', 'ditch', 'drain', 'stream']);
/** Écart entre deux arbres du rang, en mètres. */
export const WATERSIDE_SPACING_M = 9;
/** Maille du sol qui décide si un tronçon de rive est planté. */
export const WATERSIDE_PRESENCE_CELL_M = 120;
/** Part des tronçons plantés : la plupart, pas tous. */
export const WATERSIDE_SHARE = 0.7;
/** Écart entre la rive et le pied de l'arbre, en mètres. */
const WATERSIDE_BANK_M = 1.6;

export function buildWatersideTrees(layer, context, builtUp) {
  const words = (layer.region?.waterside ?? []).filter((word) => layer.theme.trees.species?.[word]?.planted);
  if (!words.length) return 0;
  const mix = sharesFor(words);
  const { source, tiles, here, placements } = context;
  const { frame } = layer.bubble;
  const { origin, scale, zoom } = frame;
  const widths = layer.theme.water.waterways;
  const toLocal = (line) => line.map(([lng, lat]) => ({
    x: (lngToTileX(lng, zoom) - origin.x) * scale,
    z: (latToTileY(lat, zoom) - origin.y) * scale,
  }));

  const spots = new Map();
  source.forEachFeature(WATERWAY_SOURCE_LAYER, tiles, (geometry, properties) => {
    if (!WATERSIDE_WATERWAYS.has(properties.class) || properties.brunnel === 'tunnel') return;
    const offset = (widths[properties.class] ?? 0) / 2 + WATERSIDE_BANK_M;
    const lines = geometry.type === 'LineString' ? [geometry.coordinates]
      : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
    for (const line of lines) {
      if (!Array.isArray(line) || line.length < 2) continue;
      const path = resamplePath(toLocal(line), WATERSIDE_SPACING_M);
      for (let i = 0; i < path.length; i++) {
        const p = path[i];
        if (!lotOf(layer.bubble).covers(p.x, p.z) || Math.hypot(p.x - here.x, p.z - here.z) > FURNITURE_RADIUS_M) continue;
        const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
        const dx = b.x - a.x, dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        if (!(length > 0)) continue;
        for (const bank of [1, -1]) {
          if (cellRandomAt(frame, p.x, p.z, WATERSIDE_PRESENCE_CELL_M, bank > 0 ? 311 : 313) >= WATERSIDE_SHARE) continue;
          const x = p.x - (dz / length) * offset * bank;
          const z = p.z + (dx / length) * offset * bank;
          const cell = worldCellAt(frame, x, z, WATERSIDE_SPACING_M);
          const key = `${cell.id},${cell.row}`;
          // Le plus à l'ouest de la maille : l'ordre des tuiles ne choisit pas.
          const known = spots.get(key);
          if (known && (known.x < x || (known.x === x && known.z <= z))) continue;
          spots.set(key, { x, z, distance: Math.hypot(x - here.x, z - here.z) });
        }
      }
    }
  });

  const ordered = [...spots.values()].sort((a, b) => a.distance - b.distance || a.x - b.x || a.z - b.z);
  let planted = 0;
  for (const { x, z } of ordered) {
    if (planted >= FURNITURE_LIMITS.watersideTrees) break;
    if (pointInAreas(builtUp, x, z) || layer._onRoad(x, z) || layer._onWater(x, z)) continue;
    const placed = layer._place(placements, PLANTED_TREE, {
      x,
      z,
      yaw: randomAt(frame, x, z, 317) * Math.PI * 2,
      scale: 0.85 + randomAt(frame, x, z, 331) * 0.35,
    });
    if (!placed) continue;
    placed.species = pickShare(mix, randomAt(frame, x, z, 337));
    planted++;
  }
  return planted;
}
