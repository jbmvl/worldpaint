/*
 * snowBanks — les bourrelets de neige chassée le long des routes déneigées.
 *
 * Une chaussée revêtue est déblayée là où la neige tient (`snowSettledAt` au bord
 * de la plate-forme) ; ce que le chasse-neige repousse s'amoncelle de chaque
 * côté, juste hors de la rive, dans l'emprise : c'est du mobilier de rive. Les
 * chemins de terre ne sont pas déneigés (leur ruban se mêle à la neige) et la
 * piste cyclable n'a pas de rive à border.
 *
 * Un bourrelet est une section arrondie balayée le long de la rive, grainée par
 * `facetJitter` comme les autres matières facettées (`snowBank`). Il s'arrête
 * là où la place libre manque (carrefour, bouche d'une branche, accès : même
 * mesure que les ouvrages de `roadsideRelief`), ne se pose jamais sur une ligne
 * d'ouvrage d'art (écartée en amont par `buildRoadside`), et s'abaisse jusqu'à
 * disparaître quand la part de neige retombe vers `minShare` ; ses bouts
 * s'effilent. Réglages : `theme.terrain.snow.banks`, absent sans neige.
 */

import { appendProfile } from '../ribbonGeometry.js';
import { facetJitter } from '../facetJitter.js';
import { contiguousRuns } from '../furniturePlacement.js';
import { snowOrigin, snowSettledAt } from '../../terrain/snowCover.js';
import { reliefFrames, roomOn } from './roadsideRelief.js';

const BANK_SEED = 9311;
/** Revêtues déblayées : la desserte l'est aussi, pas la piste cyclable. */
const PLOWED_PROFILES = new Set(['express', 'major', 'minor', 'lane']);
/** Écart entre la rive et le pied du bourrelet, et enfoncement dans la plate-forme. */
const BANK_GAP_M = 0.2;
const BANK_SINK_M = 0.15;
const BANK_MIN_ROWS = 3;
/** Hauteur relative sous laquelle une ligne ne porte rien. */
const BANK_MIN_SCALE = 0.12;

const GRAIN = { up: [0.82, 1.14], across: [0.82, 1], lateral: [-0.1, 0.1] };

const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

/** La route est-elle une chaussée que l'on déneige ? */
export function profileIsPlowed(profile) {
  return PLOWED_PROFILES.has(profile);
}

/**
 * Cotes d'un bourrelet pour une part de neige au bord de la chaussée.
 * Rien sous `minShare` ; ensuite la hauteur et la largeur croissent avec la
 * part, et le fondu `fadeShare` les amène à zéro sous la limite.
 * @param {number} share
 * @param {{minShare:number, fadeShare:number, height:number[], width:number[]}|null} banks
 * @returns {{height:number, width:number}|null}
 */
export function snowBankSize(share, banks) {
  if (!banks || !(share > banks.minShare)) return null;
  const grown = Math.min(1, (share - banks.minShare) / Math.max(1e-3, 1 - banks.minShare));
  const fade = smoothstep(banks.minShare, banks.minShare + banks.fadeShare, share);
  const height = lerp(banks.height[0], banks.height[1], grown) * fade;
  return { height, width: lerp(banks.width[0], banks.width[1], grown) };
}

/** Facteur d'effilement d'un bout de tronçon : 1 loin des bouts, `floor` au bout. */
export function snowBankTaper(distanceToEnd, taperM, floor = 0.15) {
  return Math.max(floor, Math.min(1, distanceToEnd / Math.max(1e-3, taperM)));
}

const PROFILES = new WeakMap();
/** Section unitaire (largeur 1, hauteur 1), au blanc du manteau, pied un peu plus sombre. */
function sectionFor(albedo) {
  let section = PROFILES.get(albedo);
  if (!section) {
    const foot = albedo.map((c) => c * 0.9);
    section = [
      { across: -0.5, up: 0, color: foot },
      { across: -0.44, up: 0.45, color: albedo },
      { across: -0.25, up: 0.85, color: albedo },
      { across: 0, up: 1, color: albedo },
      { across: 0.25, up: 0.85, color: albedo },
      { across: 0.44, up: 0.45, color: albedo },
      { across: 0.5, up: 0, color: foot },
    ];
    PROFILES.set(albedo, section);
  }
  return section;
}

/**
 * Pose les bourrelets d'une portion de chaussée (lignes `rowsInfo` de
 * `buildRoadside`, `measureRoom` déjà passé).
 */
export function buildSnowBanks(layer, context, segment, rowsInfo) {
  const snow = layer.theme.terrain?.snow;
  const banks = snow?.banks;
  if (!banks || !profileIsPlowed(segment.profile)) return;
  const { buffers } = context;
  const { platform, halfWidth } = segment;
  const frame = layer.bubble.frame;
  const origin = snowOrigin(frame);
  const maxWidth = banks.width[1];
  const offset = halfWidth + BANK_GAP_M + maxWidth / 2;

  const sizes = new Map();
  for (const row of rowsInfo) {
    sizes.set(row, snowBankSize(snowSettledAt(snow, origin, row.x, platform[row.r], row.z), banks));
  }

  for (const side of [-1, 1]) {
    const fits = (row) => {
      const size = sizes.get(row);
      return size && size.height / banks.height[1] >= BANK_MIN_SCALE && roomOn(row, side) >= BANK_GAP_M + maxWidth + 0.1;
    };
    for (const run of contiguousRuns(rowsInfo, fits, BANK_MIN_ROWS)) {
      const origin0 = run[0].distance;
      const path = run.map((row) => ({ x: row.x, z: row.z, distance: row.distance - origin0 }));
      const length = path[path.length - 1].distance;
      const grain = facetJitter(frame, path, BANK_SEED + side + 1, GRAIN);
      const scaleUp = new Float32Array(run.length);
      const scaleAcross = new Float32Array(run.length);
      const deck = new Float32Array(run.length);
      for (let i = 0; i < run.length; i++) {
        const size = sizes.get(run[i]);
        const taper = snowBankTaper(Math.min(path[i].distance, length - path[i].distance), banks.taperM);
        scaleUp[i] = size.height * grain.up[i] * taper;
        scaleAcross[i] = size.width * grain.across[i] * Math.max(0.5, taper);
        deck[i] = platform[run[i].r];
      }
      appendProfile(buffers.snowBank, {
        path,
        profile: sectionFor(snow.albedo),
        sampleElevation: context.sampleElevation,
        offset: side * offset,
        lift: -BANK_SINK_M,
        baseHeights: deck,
        frames: reliefFrames(segment, run),
        smoothRadius: 0,
        closed: true,
        scaleUp,
        scaleAcross,
        lateralJitter: grain.lateral,
      });
    }
  }
}
