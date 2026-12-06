/*
 * winterFurniture — ce que la saison froide ajoute à l'habitat : bonshommes de
 * neige dans les jardins et sur les places, sapin de Noël au milieu d'une
 * place, étoile de Noël sur certains lampadaires.
 *
 * Tout est réglé par le thème (`furniture.snowmen`, `furniture.christmas`,
 * `null` par défaut : rien n'est posé). Les deux familles sont indépendantes :
 * les décorations de Noël se posent avec ou sans neige, le bonhomme de neige
 * seulement là où le sol est tout blanc (`snowSettledAt`, la même source que le
 * terrain — aucun seuil d'altitude n'est réinventé ici).
 *
 * Chaque tirage dérive de la position au sol quantifiée (`randomAt`) ; les
 * jardins sont parcourus du plus proche au plus lointain pour que le plafond
 * coupe au loin, et un plafond atteint ne fait que ne plus poser.
 */
import { randomAt } from '../../core/groundSeed.js';
import { snowOrigin, snowSettledAt } from '../../terrain/snowCover.js';
import { nearestNamedPlace } from '../settlement.js';
import { FURNITURE_LIMITS, PLANTED_TREE } from './catalog.js';
import { PET_DOORSTEP_M, PET_PLACE_REACH_M, insideAnyHouse } from './domesticFauna.js';

/** Part de neige au sol au-dessous de laquelle un bonhomme de neige fondrait. */
export const SNOWMAN_SNOW_MIN = 0.6;
const GARDEN_ODDS_SALT = 1601;
const GARDEN_SPOT_SALT = 1603;
const PLOT_ODDS_SALT = 1611;
const PLOT_SPOT_SALT = 1613;
const SNOWMAN_LOOK_SALT = 1621;
const LAMP_SALT = 1631;
const TREE_LOOK_SALT = 1641;

/** Formes dont un sapin ou un bonhomme se tient à distance : arbres, mobilier de place, lampadaires. */
const KEEP_CLEAR_OF = [PLANTED_TREE, 'fountain', 'fountainWallace', 'monument', 'bench', 'flowerPlanter', 'streetLamp', 'streetLampClassic', 'christmasTree', 'snowman'];
const TREE_CLEARANCE_M = 3.2;
const SNOWMAN_CLEARANCE_M = 1.6;
/** Rayon des essais de pose d'un sapin autour du centre d'une place, en mètres. */
const TREE_RING_M = 3.5;
const TREE_RING_SLOTS = 6;
const SNOWMAN_SPOT_TRIES = 4;

/** Vrai si le sol porte assez de neige pour un bonhomme. Fonction pure. */
export function snowmanAllowed(snow, origin, x, y, z) {
  return snowSettledAt(snow, origin, x, y, z) > SNOWMAN_SNOW_MIN;
}

/** Vrai si le lampadaire posé en (x, z) porte l'étoile : un sur `every`, tiré sur sa position. Fonction pure. */
export function lampIsDecorated(frame, x, z, every) {
  return every >= 1 && randomAt(frame, x, z, LAMP_SALT) < 1 / every;
}

/**
 * Où dresser le sapin d'une place : le centre d'abord, puis un cercle d'essais
 * autour, le premier point libre. Un seul point au plus. Fonction pure.
 */
export function christmasTreeSpot(plot, isFree) {
  if (isFree(plot.x, plot.z)) return { x: plot.x, z: plot.z };
  const radius = Math.min(TREE_RING_M, plot.free * 0.4);
  for (let k = 0; k < TREE_RING_SLOTS; k++) {
    const a = (k / TREE_RING_SLOTS) * Math.PI * 2;
    const x = plot.x + Math.sin(a) * radius;
    const z = plot.z + Math.cos(a) * radius;
    if (isFree(x, z)) return { x, z };
  }
  return null;
}

function groundY(layer, x, z) {
  return layer.bubble.renderedSupportAtLocal?.(x, z)?.y ?? layer.bubble.surfaceElevationAtLocal(x, z, 0) * layer.bubble.verticalScale;
}

function nothingNear(placements, x, z, gap) {
  for (const item of KEEP_CLEAR_OF) {
    for (const p of placements.get(item) ?? []) {
      if (Math.abs(p.x - x) < gap && Math.abs(p.z - z) < gap) return false;
    }
  }
  return true;
}

function snowyAt(layer, snow, origin, x, z) {
  const y = groundY(layer, x, z);
  return Number.isFinite(y) && snowmanAllowed(snow, origin, x, y, z);
}

function placeSnowman(layer, placements, x, z, yaw) {
  return layer._place(placements, 'snowman', {
    x,
    z,
    yaw,
    scale: 0.85 + randomAt(layer.bubble.frame, x, z, SNOWMAN_LOOK_SALT) * 0.3,
    limit: FURNITURE_LIMITS.snowmen,
  });
}

/**
 * Un bonhomme devant certaines maisons de l'habitat, là où il y a de la neige.
 *
 * @param {Object} layer `FurnitureLayer`.
 * @param {Map} placements
 * @param {Array<{x:number,z:number,box:Object}>} houses Publiées par `buildingLayer`.
 * @param {{x:number,z:number}} here Point de reconstruction.
 * @returns {number} bonshommes posés.
 */
export function buildGardenSnowmen(layer, placements, houses, here) {
  const rule = layer.theme?.furniture?.snowmen;
  const snow = layer.theme?.terrain?.snow;
  if (!rule || !snow || !Array.isArray(houses) || houses.length === 0) return 0;
  const { frame } = layer.bubble;
  const origin = snowOrigin(frame);
  const near = houses
    .map((house) => ({ house, d: Math.hypot(house.x - here.x, house.z - here.z) }))
    .sort((a, b) => a.d - b.d);
  let placed = 0;

  for (const { house } of near) {
    if (randomAt(frame, house.x, house.z, GARDEN_ODDS_SALT) >= rule.perHouse) continue;
    if (!nearestNamedPlace(layer._places, house.x, house.z, PET_PLACE_REACH_M)) continue;
    // Devant l'un des longs pans, à quelques mètres de la façade, comme les bêtes domestiques.
    const box = house.box;
    const angle = box?.angle || 0;
    const [minM, maxM] = PET_DOORSTEP_M;
    const across = (box?.short || 4) + minM + randomAt(frame, house.x, house.z, GARDEN_SPOT_SALT) * (maxM - minM);
    const along = (randomAt(frame, house.x, house.z, GARDEN_SPOT_SALT + 1) * 2 - 1) * (box?.long || 4);
    const side = randomAt(frame, house.x, house.z, GARDEN_SPOT_SALT + 2) < 0.5 ? -1 : 1;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = house.x + along * cos - side * across * sin;
    const z = house.z + along * sin + side * across * cos;
    if (layer._onRoad(x, z) || layer._onWater(x, z) || insideAnyHouse(houses, x, z, 1.2)) continue;
    if (!snowyAt(layer, snow, origin, x, z) || !nothingNear(placements, x, z, SNOWMAN_CLEARANCE_M)) continue;
    // Face à la rue : le dos à la maison.
    if (placeSnowman(layer, placements, x, z, Math.atan2(x - house.x, z - house.z))) placed++;
  }
  return placed;
}

/**
 * Ce qu'une place, un parc ou une placette porte en hiver : le sapin de Noël
 * (places et placettes que le thème désigne, un seul) et, sur la neige, un
 * bonhomme à l'écart.
 *
 * @param {Object} layer `FurnitureLayer`.
 * @param {Map} placements
 * @param {{kind:string,x:number,z:number,free:number}} plot Vide retenu par `townPlots`.
 * @param {(x:number,z:number,clearance:number)=>boolean} clear Sol libre de `townPlots`.
 * @returns {{trees:number,snowmen:number}}
 */
export function decoratePlot(layer, placements, plot, clear) {
  const out = { trees: 0, snowmen: 0 };
  const { frame } = layer.bubble;
  const christmas = layer.theme?.furniture?.christmas;
  if (christmas?.plotKinds?.includes(plot.kind)) {
    const spot = christmasTreeSpot(plot, (x, z) => clear(x, z, 2.2) && nothingNear(placements, x, z, TREE_CLEARANCE_M));
    if (spot && layer._place(placements, 'christmasTree', {
      x: spot.x,
      z: spot.z,
      yaw: randomAt(frame, spot.x, spot.z, TREE_LOOK_SALT) * Math.PI * 2,
      scale: 0.9 + randomAt(frame, spot.x, spot.z, TREE_LOOK_SALT + 1) * 0.25,
      limit: FURNITURE_LIMITS.christmasTrees,
    })) out.trees++;
  }

  const rule = layer.theme?.furniture?.snowmen;
  const snow = layer.theme?.terrain?.snow;
  if (!rule || !snow || plot.kind === 'nook') return out;
  if (randomAt(frame, plot.x, plot.z, PLOT_ODDS_SALT) >= rule.perPlot) return out;
  const origin = snowOrigin(frame);
  const radius = Math.max(2, plot.free - 4);
  for (let t = 0; t < SNOWMAN_SPOT_TRIES; t++) {
    const a = randomAt(frame, plot.x, plot.z, PLOT_SPOT_SALT + t) * Math.PI * 2;
    const r = radius * (0.35 + 0.5 * randomAt(frame, plot.x, plot.z, PLOT_SPOT_SALT + 10 + t));
    const x = plot.x + Math.sin(a) * r;
    const z = plot.z + Math.cos(a) * r;
    if (!clear(x, z, 1.5) || !nothingNear(placements, x, z, SNOWMAN_CLEARANCE_M) || !snowyAt(layer, snow, origin, x, z)) continue;
    if (placeSnowman(layer, placements, x, z, Math.atan2(plot.x - x, plot.z - z) + Math.PI)) out.snowmen++;
    break;
  }
  return out;
}

/** Ajoute l'étoile de Noël au lampadaire `placed` s'il fait partie du un sur N du thème. */
export function decorateStreetLamp(layer, placements, placed) {
  const every = layer.theme?.furniture?.christmas?.lampEvery;
  if (!every || !placed) return false;
  if (!lampIsDecorated(layer.bubble.frame, placed.x, placed.z, every)) return false;
  const list = placements.get('lampOrnament');
  if (!list || list.length >= FURNITURE_LIMITS.lampOrnaments) return false;
  list.push({ x: placed.x, y: placed.y, z: placed.z, yaw: placed.yaw, scale: placed.scale });
  return true;
}
