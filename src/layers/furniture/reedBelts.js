/*
 * reedBelts — la roselière : des cannes de rivage au bord de l'eau d'un marais,
 * là où le shader du sol peint la même bande (`reedBelt` dans `SURFACE_LOOK`).
 *
 * Deux bords portent des roseaux : celui des flaques que le shader découpe
 * (`reedBeltShareAt`, le même bruit, lu au même point), et celui de l'eau
 * relevée par OSM — un sondage `onWater` à `REED_SHORE_PROBE_M` autour du
 * point. Plus loin de l'eau, rien : la prairie humide reste une prairie, et
 * les joncs isolés de `BIOME_DEBRIS` y suffisent.
 *
 * Grille fine ancrée au monde (`REED_BELT_CELL_M`), portée courte
 * (`REED_BELT_RADIUS_M`) : une touffe ne se lit qu'à quelques centaines de
 * mètres, et au-delà la couleur de la bande fait la roselière. Les mailles se
 * prennent des plus proches aux plus lointaines : le plafond coupe au bord.
 */

import { lotOf } from '../../core/decorLot.js';
import { finishGeneration } from '../../core/generationSteps.js';
import { pointInAreas } from '../settlement.js';
import { FURNITURE_LIMITS } from './catalog.js';
import { reedBeltShareAt } from '../../terrain/groundClassMap.js';
import { snowOrigin } from '../../terrain/snowCover.js';
import { reachedRadius } from '../../core/decorReach.js';
import { randomAt, worldCellsAround } from '../../core/groundSeed.js';

/** Portée du semis, en mètres. */
export const REED_BELT_RADIUS_M = 220;
/** Pas de la grille, en mètres : une touffe tous les quelques mètres au plus dense. */
export const REED_BELT_CELL_M = 3;
/** Distance, en mètres, à laquelle on sonde l'eau OSM autour d'un point. */
export const REED_SHORE_PROBE_M = 3.5;
const SHORE_PROBES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function buildReedBelts(layer, context, builtUp) {
  return finishGeneration(buildReedBeltsSteps(layer, context, builtUp));
}

export function* buildReedBeltsSteps(layer, context, builtUp) {
  const { frame } = layer.bubble;
  const { here, placements } = context;
  const surfaces = layer.theme.surfaces;
  const poolScaleM = layer.theme.terrain.poolScaleM;
  const radius = reachedRadius(REED_BELT_RADIUS_M, layer.bubble);
  const step = REED_BELT_CELL_M;
  const [groundX, groundZ] = snowOrigin(frame);
  let placed = 0, visited = 0;

  for (const { x, z } of worldCellsAround(frame, here, radius, step)) {
    if (++visited % 64 === 0) yield;
    if (placed >= FURNITURE_LIMITS.reedBelt) break;
    const cx = x + step / 2, cz = z + step / 2;
    if (!lotOf(layer.bubble).covers(cx, cz) || Math.hypot(cx - here.x, cz - here.z) > radius) continue;

    const kind = layer.groundClass?.surfaceAt?.(cx, cz);
    const look = kind ? surfaces[kind] : null;
    if (!(look?.reedBelt > 0)) continue;

    const nearWater = SHORE_PROBES.some(([dx, dz]) =>
      layer._onWater(cx + dx * REED_SHORE_PROBE_M, cz + dz * REED_SHORE_PROBE_M));
    const belt = nearWater ? 1 : reedBeltShareAt(cx + groundX, cz + groundZ, look.standingWater ?? 0, poolScaleM);
    const share = belt * look.reedBelt;
    if (share <= 0 || randomAt(frame, cx, cz, 701) >= share) continue;
    if (pointInAreas(builtUp, cx, cz) || layer._onRoad(cx, cz)) continue;

    const px = cx + (randomAt(frame, cx, cz, 703) - 0.5) * step;
    const pz = cz + (randomAt(frame, cx, cz, 707) - 0.5) * step;
    if (layer._onWater(px, pz)) continue;
    // La liste est partagée avec les massifs de canne : seul `reedBelt` plafonne ici.
    const done = layer._place(placements, 'caneClump', {
      x: px,
      z: pz,
      yaw: randomAt(frame, px, pz, 713) * Math.PI * 2,
      scale: 0.8 + randomAt(frame, px, pz, 711) * 0.35,
      limit: Infinity,
    });
    if (done) placed++;
  }
  layer.counts.reedBelt = placed;
}
