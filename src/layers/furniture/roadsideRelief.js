/*
 * roadsideRelief — les ouvrages que le relief impose à une chaussée : la
 * falaise du déblai en amont, le mur de soutènement en aval, la glissière ou
 * le garde-corps qui borde le vide ou l’extérieur d’un virage. Le remblai en
 * terre n'est pas ici : c'est le terrain qui le porte (`roadCut.fillElevationAt`).
 *
 * Le dévers, le surplomb et la courbure déclenchent les protections de rive.
 * Les toutes petites routes ne portent un parapet qu'en présence de vide, les
 * chemins et sentiers une rambarde de bois qu'à pic ; les murs restent
 * réservés aux profils aménagés (`profileTakesGuardrail`).
 *
 * Les lignes d'ouvrage d'art (pont, tunnel) n'arrivent pas jusqu'ici :
 * `buildRoadside` les a déjà écartées, un tablier n'a pas de mur.
 *
 * Chaque ouvrage se pose **au-delà de la rive**, et ce qui s'y trouve n'est
 * pas toujours du terrain : une autre chaussée, la dalle d'un carrefour, la
 * bouche d'une branche. La place libre d'une rive est donc mesurée ligne par
 * ligne (`measureRoom`, qui pose la question de `roadEdges.edgeClearance`), et
 * aucun ouvrage ne s'étend au-delà : un mur, une falaise ou une glissière qui
 * n'y tiennent pas ne s'y posent pas.
 */

import {
  appendProfile,
  appendVariableWall,
  appendRockCut,
  smoothColumns,
  pathFrames,
} from '../ribbonGeometry.js';
import { surfaceForMatrix } from '../../core/regionInterpretation.js';
import { facetJitter } from '../facetJitter.js';
import { edgeClearance } from '../roadEdges.js';
import { LEVEL_GROUND } from '../roadWorks.js';
import { ROAD_LIFT_M } from '../roadNetwork.js';
import { ROAD_CUT_BLEND_M } from '../../terrain/roadCut.js';
import {
  spacedAlongPath,
  guardrailStyleFor,
  roadsideYaw,
  contiguousRuns,
  STEEP_CROSS_SLOPE,
  FILL_WALL_MIN_ROWS,
  profileTakesGuardrail,
  isPathProfile,
  PATH_RAIL_MIN_ROWS,
} from '../furniturePlacement.js';

/**
 * Hauteur dont le versant doit dominer la plate-forme pour qu'on ait taillé
 * dedans, en mètres.
 *
 * C'est le seul déclencheur de la falaise, et il ne parle pas de devers : une
 * route qui coupe une croupe est en déblai des deux côtés sans qu'aucune
 * section ne soit en travers d'un versant. Le seuil est bien au-dessus du
 * bruit du MNT, qui donne quelques décimètres partout ; il est aussi ce qui
 * garde la roche pour les vraies entailles — le raccord du déblai fait cinq
 * mètres de large quelle que soit sa profondeur, et une falaise d'un demi-mètre
 * couvrirait donc de roche cinq mètres d'un versant qui n'a rien de rocheux.
 */
export const ROCK_CUT_MIN_RISE_M = 1.5;
/**
 * Longueur sur laquelle une falaise naît et meurt, en mètres : sa hauteur y
 * monte de rien à pleine paroi. Coupée net, elle finissait en tranche de
 * gâteau posée sur le talus.
 */
export const ROCK_CUT_TAPER_M = 8;
/**
 * Trou qu'une falaise enjambe, en mètres, tant que le versant y domine encore
 * la plate-forme d'au moins `ROCK_CUT_BRIDGE_RISE_M` : un replat passager du
 * MNT ne coupe pas une paroi en deux blocs.
 */
export const ROCK_CUT_BRIDGE_M = 12;
export const ROCK_CUT_BRIDGE_RISE_M = 0.6;
/** Graine du fruit de la paroi : une falaise n'est pas une plaque extrudée. */
const ROCK_CUT_SEED = 9137;
/** Graine du grain du mur de soutènement (`facetJitter`). */
const FILL_WALL_SEED = 9241;

/** Portée de la mesure de place libre au-delà d'une rive, en mètres. */
export const RELIEF_ROOM_REACH_M = 12;
/** Place au-dessous de laquelle une rive ne porte aucun ouvrage, en mètres. */
export const RELIEF_MIN_ROOM_M = 0.5;
/**
 * Décollement de la sonde au-delà de la rive : juste assez pour sortir du
 * ruban, pas assez pour enjamber la bordure d'une dalle voisine.
 */
const ROOM_PROBE_M = 0.25;
/** Pas de la marche qui cherche une dalle le long de la normale d'une rive. */
const ROOM_RAY_STEP_M = 0.5;

/**
 * Pose sur chaque ligne la place libre au-delà de ses deux rives
 * (`row.room[1]` à gauche de la marche, `row.room[-1]` à droite).
 *
 * La chaussée elle-même ne se compte pas ; toutes les autres, et toutes les
 * dalles de carrefour, oui — y compris celle que ce tronçon traverse : c'est
 * elle qui ouvre la bouche d'une branche dans sa rive.
 */
export function measureRoom(layer, segment, rows) {
  const frames = segment.frames ?? pathFrames(segment.path);
  const rule = {
    roadIndex: layer._roadIndex,
    areas: layer._areas,
    level: LEVEL_GROUND,
    ignore: (other) => other === segment,
    // L'axe d'une branche court jusqu'au nœud, sous la dalle : ce bout-là n'est
    // pas un ruban mais la dalle, déjà comptée comme aire.
    ignoreRow: (other, r) => (other.junction?.[r] ?? -1) >= 0 && (other.junction?.[r + 1] ?? -1) >= 0,
    reach: RELIEF_ROOM_REACH_M,
  };
  for (const row of rows) row.room = new FreeRoom(segment, frames, rule, row);
}

/**
 * Place libre des deux rives d'une ligne, mesurée à la première lecture : la
 * plupart des lignes ne portent aucun ouvrage et ne la demandent jamais.
 */
class FreeRoom {
  constructor(segment, frames, rule, row) {
    this._segment = segment;
    this._frames = frames;
    this._rule = rule;
    this._row = row;
    this._left = -1;
    this._right = -1;
  }

  get '1'() {
    return this._left < 0 ? (this._left = this._measure(1)) : this._left;
  }

  get '-1'() {
    return this._right < 0 ? (this._right = this._measure(-1)) : this._right;
  }

  _measure(side) {
    const { _segment: segment, _frames: frames, _rule: rule, _row: { r, x, z } } = this;
    const { areas } = rule;
    const px = frames[r * 4 + 2];
    const pz = frames[r * 4 + 3];
    rule.level = segment.levels?.[r] ?? LEVEL_GROUND;
    let offset = side * (segment.halfWidth + ROOM_PROBE_M);
    const room = edgeClearance(x + px * offset, z + pz * offset, rule);
    if (!(room > 0) || !areas || areas.length === 0) return room;
    // `edgeClearance` ne voit une dalle que s'il est dedans : le long de la
    // normale, la dalle d'en face borne aussi la place.
    for (let beyond = ROOM_PROBE_M + ROOM_RAY_STEP_M; beyond - ROOM_PROBE_M <= room; beyond += ROOM_RAY_STEP_M) {
      offset = side * (segment.halfWidth + beyond);
      if (areas.indexAt(x + px * offset, z + pz * offset, rule.level) >= 0) {
        return Math.max(0, beyond - ROOM_PROBE_M - ROOM_RAY_STEP_M);
      }
    }
    return room;
  }
}

/**
 * Ramène le surplomb d'une rive à ce qu'il vaut au bout de sa place libre.
 * `drop` et `perch` sont lus à la sonde de dévers, qui enjambe une chaussée
 * voisine : entre deux voies d'un faisceau, le vide qu'elle trouve au-delà
 * n'est pas celui de cette rive. Une ligne sans surplomb n'en a pas besoin.
 */
export function boundOverhang(context, segment, rows) {
  const frames = segment.frames ?? pathFrames(segment.path);
  const probe = segment.probeSpan / 2 - segment.halfWidth;
  for (const row of rows) {
    if (row.drop === undefined) continue;
    for (const side of [1, -1]) {
      const room = row.room?.[side];
      if (!(room < probe - ROOM_PROBE_M)) continue;
      const offset = side * (segment.halfWidth + ROOM_PROBE_M + room);
      const ground = context.sampleElevation(row.x + frames[row.r * 4 + 2] * offset, row.z + frames[row.r * 4 + 3] * offset);
      row[side === row.uphill ? 'perch' : 'drop'] = segment.platform[row.r] - ground;
    }
  }
}

/** Place libre d'une rive, mesurée ou non (sans mesure : toute la portée). */
export function roomOn(row, side) {
  return row.room?.[side] ?? RELIEF_ROOM_REACH_M;
}

/**
 * Ce que le relief impose : les ouvrages qui tiennent la chaussée sur un
 * versant, plus la glissière qui borde le vide.
 *
 * Rien de tout cela n'est décidé par le type de route — c'est le relief, lu
 * dans le MNT, qui le déclenche.
 *
 * ## La géométrie, et pourquoi les deux rives ne se ressemblent pas
 *
 * La plate-forme est dressée **à mi-hauteur** de la section (`levelRow`) et
 * aplanie en long (`gradeRoadNetwork`), c'est-à-dire là où un terrassier la met :
 * le déblai d'un côté paie le remblai de l'autre, et la pente se tend au lieu
 * de suivre le sol. La chaussée est donc à la fois encaissée et portée — mais
 * les deux rives n'appellent pas le même ouvrage :
 *
 * - **en amont**, le terrain domine la rive. Le terrain lui-même est entaillé
 *   le long de la chaussée (`terrainBubble.cutElevation`), et ce qui borde la
 *   route est la roche de cette entaille : une falaise (`buildRockCut`), pas
 *   un parement maçonné. On ne construit rien du côté haut, on y taille.
 * - **en aval**, la rive surplombe le vide. Là, il y a bien un ouvrage : le
 *   mur descend de la plate-forme jusqu'au sol, et la glissière se pose dessus.
 */
export function buildRoadsideRelief(layer, context, segment, rowsInfo) {
  const { buffers, sampleElevation } = context;
  const { platform, halfWidth, profile } = segment;
  buildParapets(layer, context, segment, rowsInfo);
  if (!profileTakesGuardrail(profile)) return;
  buildRockCut(layer, context, segment, rowsInfo);

  const fill = layer.specs.wallSpecs.fill;
  const holds = (row) =>
    !row.terrainFill && row.slope >= STEEP_CROSS_SLOPE && roomOn(row, -row.uphill) >= fill.thickness + RELIEF_MIN_ROOM_M;
  for (const run of contiguousRuns(rowsInfo, holds, FILL_WALL_MIN_ROWS)) {
    const side = run[Math.floor(run.length / 2)].uphill;
    // Distances ramenées à zéro : un tronçon extrait au kilomètre 3 doit
    // s'espacer depuis son propre début, pas depuis celui de la chaussée.
    const origin = run[0].distance;
    const runPath = run.map((row) => ({ x: row.x, z: row.z, distance: row.distance - origin }));
    const deck = new Float32Array(run.map((row) => platform[row.r]));

    // --- Aval : le parement du remblai, et la glissière dessus ------------
    const offset = -side * (halfWidth + fill.thickness / 2);
    const frames = reliefFrames(segment, run);
    const grain = facetJitter(layer.bubble.frame, runPath, FILL_WALL_SEED, fill.grain);
    const fillBase = new Float32Array(run.length);
    // L'arase affleure la **surface** de la chaussée, pas sa plate-forme : le
    // ruban est décollé de `ROAD_LIFT_M`, et une arase posée sur la plate-forme
    // laisserait une saignée de quatorze centimètres le long de la rive.
    const fillTop = new Float32Array(run.length);
    for (let i = 0; i < run.length; i++) {
      fillTop[i] = deck[i] + ROAD_LIFT_M;
      // Terrain sous le pied du mur, et non sous la rive : c'est là qu'il
      // repose, et la différence vaut plusieurs décimètres sur un versant.
      const ground = sampleElevation(
        runPath[i].x + frames[i * 4 + 2] * offset,
        runPath[i].z + frames[i * 4 + 3] * offset
      );
      // Plancher : le mur ne descend jamais plus bas que son plafond, et ne
      // remonte jamais au-dessus de la plate-forme qu'il porte.
      fillBase[i] = Math.max(deck[i] - fill.maxHeight, Math.min(ground, deck[i]));
    }
    smoothColumns(fillBase, run.length, 1, 2);

    // Le grain ne joue que côté vide : l'épaisseur gagne vers l'aval et le
    // pied s'y écarte, le parement côté chaussée reste sur la rive.
    const lateral = new Float32Array(run.length);
    const batter = new Float32Array(run.length);
    for (let i = 0; i < run.length; i++) {
      lateral[i] = (-side * fill.thickness * (grain.thickness[i] - 1)) / 2;
      batter[i] = -side * grain.batter[i] * Math.max(0, fillTop[i] - fillBase[i]);
      // Écarté vers l'aval, le pied flotterait au-dessus du versant : il
      // descend au terrain de son nouvel aplomb.
      const outer = -side * (halfWidth + fill.thickness * grain.thickness[i]) + batter[i];
      const ground = sampleElevation(
        runPath[i].x + frames[i * 4 + 2] * outer,
        runPath[i].z + frames[i * 4 + 3] * outer
      );
      fillBase[i] = Math.max(deck[i] - fill.maxHeight, Math.min(fillBase[i], ground));
    }
    appendVariableWall(buffers.fillWall, {
      path: runPath,
      frames,
      base: fillBase,
      top: fillTop,
      offset,
      thickness: fill.thickness,
      coping: fill.coping,
      colorFoot: fill.colorFoot,
      colorTop: fill.colorTop,
      scaleAcross: grain.thickness,
      lateralJitter: lateral,
      batter,
    });

  }
}

/**
 * La falaise du déblai : la roche que la route a entaillée du côté amont.
 *
 * ## Pourquoi ce n'est pas un mur
 *
 * Une route de corniche n'est pas bordée d'un parement maçonné du côté haut :
 * on n'a rien construit là, on a coupé le versant. Ce qui la borde est donc
 * une paroi rocheuse, et ce qui la surmonte, la roche du talus jusqu'au
 * terrain naturel. Le mur, lui, reste en aval : c'est là qu'il y a quelque
 * chose à porter.
 *
 * ## Ce qui la déclenche
 *
 * Le devers ne dit rien du déblai : une route qui coupe une croupe est en
 * tranchée des deux côtés sans qu'aucune section ne soit en travers d'un
 * versant, et l'aplanissement du profil en long (`gradeRoadNetwork`) ne fait
 * qu'accentuer le cas. Le déclencheur est donc la seule hauteur dont le
 * terrain domine la plate-forme (`ROCK_CUT_MIN_RISE_M`).
 *
 * ## Les trois altitudes qu'elle lit, et pourquoi trois
 *
 * - **au pied** (`e`, le bord du fond plat de l'entaille), le terrain
 *   *naturel* : c'est la hauteur de la paroi franche, celle qu'un
 *   terrassier a réellement coupée. La lire plus loin la ferait dépasser du
 *   versant comme une lame ;
 * - **au raccord** (`ROAD_CUT_BLEND_M` plus loin), le terrain naturel encore :
 *   c'est là que la roche rejoint le versant intact ;
 * - **entre les deux**, la surface *affichée* — le talus que l'entaille a
 *   laissé. La roche le couvre en s'y appuyant : ni table plate au-dessus de
 *   lui, ni paroi qui le traverse.
 */
export function buildRockCut(layer, context, segment, rowsInfo) {
  const { buffers, rawElevation, sampleElevation, cutBench } = context;
  const { platform, halfWidth } = segment;
  const spec = layer.specs.rockCut;

  // Un tronçon par côté, et non le côté du milieu retenu pour tout le
  // tronçon : le versant peut changer de main au passage d'un col, et la
  // paroi se retrouverait alors à sonder le vide en aval.
  const uphill = (row, wanted, rise = ROCK_CUT_MIN_RISE_M) =>
    !row.terrainFill && row.uphill === wanted && row.rise >= rise && roomOn(row, wanted) >= cutBench + spec.minReach;
  for (const side of [1, -1]) {
    const kept = bridgedRows(
      rowsInfo,
      (row) => uphill(row, side),
      (row) => uphill(row, side, ROCK_CUT_BRIDGE_RISE_M),
      ROCK_CUT_BRIDGE_M
    );
    for (const run of contiguousRuns(rowsInfo, (row, i) => kept[i], 5)) {
      const rows = run.length;
      const origin = run[0].distance;
      const runPath = run.map((row) => ({ x: row.x, z: row.z, distance: row.distance - origin }));
      const frames = reliefFrames(segment, run);
      const deck = new Float32Array(run.map((row) => platform[row.r]));

      const crest = new Float32Array(rows);
      const shelf = new Float32Array(rows);
      const cap = new Float32Array(rows);
      const reach = new Float32Array(rows);
      const capOut = new Float32Array(rows);
      const breakUp = new Float32Array(rows);
      const breakOut = new Float32Array(rows);
      const footOut = new Float32Array(rows);

      // Le pied se dresse au bord du **fond plat** de l'entaille, pas au ras
      // de la chaussée : entre les deux, il y a l'accotement excavé.
      const offset = side * (halfWidth + cutBench);
      const capReach = ROAD_CUT_BLEND_M;

      const grain = facetJitter(layer.bubble.frame, runPath, ROCK_CUT_SEED + 1, spec.grain);
      const along = (i, distance) => ({
        x: runPath[i].x + frames[i * 4 + 2] * (offset + side * distance),
        z: runPath[i].z + frames[i * 4 + 3] * (offset + side * distance),
      });

      // Les deux altitudes du terrain naturel, lissées avant usage : la
      // silhouette de la falaise ne doit pas porter le bruit métrique du MNT,
      // elle a son propre grain.
      const face = new Float32Array(rows);
      const rear = new Float32Array(rows);
      for (let i = 0; i < rows; i++) {
        capOut[i] = grain.capOut[i];
        const foot = along(i, 0);
        // Altitude lue au raccord même, jamais à la rallonge : la rallonge
        // n'est là que pour enfoncer l'arrière dans le versant, et lui donner
        // son altitude à elle le ferait ressortir au lieu de s'y perdre.
        const back = along(i, capReach);
        face[i] = rawElevation(foot.x, foot.z);
        rear[i] = rawElevation(back.x, back.z);
      }
      smoothColumns(face, rows, 1, 2);
      smoothColumns(rear, rows, 1, 2);

      const length = runPath[rows - 1].distance;
      for (let i = 0; i < rows; i++) {
        // La paroi naît et meurt sur `ROCK_CUT_TAPER_M` : aux bouts, elle
        // n'est plus que le talus qu'elle couvre.
        const fade = rockCutFade(runPath[i].distance, length);
        const height = Math.min(Math.max(face[i] - deck[i], 0), spec.maxHeight) * fade;
        // Arase dentelée, vers le haut seulement : vers le bas, la roche
        // passerait sous le talus qu'elle est censée couvrir.
        crest[i] = deck[i] + height + grain.crest[i] * height;
        reach[i] = Math.min(
          Math.max(height * spec.batter * grain.reach[i], spec.minReach),
          capReach * 0.7
        );
        breakUp[i] = spec.breakUp * grain.breakUp[i];
        breakOut[i] = spec.breakOut * grain.breakOut[i];
        // Débord du pied vers le versant seulement : l'accotement excavé est
        // étroit, et un pied tiré vers la chaussée mordrait dessus.
        footOut[i] = grain.foot[i];
        // Le raccord au versant, rehaussé du débord : la maille du terrain
        // coupe le raccord en droites qui peuvent le dépasser, et une arase
        // pile au niveau du versant laisserait la terre déborder par-dessus.
        cap[i] = deck[i] + Math.min(Math.max(rear[i] - deck[i], 0), spec.maxHeight) + spec.crown;

        // Le dos de la falaise s'appuie sur le talus du raccord : on lit sa
        // surface affichée à l'aplomb, et la roche se tient entre lui et la
        // ligne du terrain naturel, qui joint le haut de la paroi au raccord.
        const width = capReach + capOut[i];
        const mid = reach[i] + (width - reach[i]) * spec.shelfAt;
        const at = along(i, mid);
        const ramp = sampleElevation(at.x, at.z);
        const natural = deck[i] + height + (cap[i] - spec.crown - deck[i] - height) * (mid / width);
        const bank = Math.min(1, Math.max(0, spec.bank * grain.bank[i]));
        shelf[i] = ramp + (Math.max(natural, ramp) - ramp) * bank;
      }

      // Le dos prend la couleur du sol qu'il prolonge, plaques et neige comprises : il
      // tient la place du versant au-dessus du talus, et seule la face se lit
      // comme de la roche. Sans matériau du sol (bancs, tests), il reste roche.
      const ground = layer.bubble?.materials;
      let colorCap = null;
      if (ground?.groundAlbedoAt && layer.groundClass?.coverAt) {
        colorCap = new Array(rows);
        for (let i = 0; i < rows; i++) {
          const at = along(i, (reach[i] + capReach) / 2);
          const kind = layer.groundClass.coverAt(at.x, at.z);
          colorCap[i] = (kind && ground.groundAlbedoAt(kind, at.x, at.z, sampleElevation(at.x, at.z))) || spec.colorTop;
        }
      }

      appendRockCut(buffers.rockCut, {
        path: runPath,
        base: deck,
        crest,
        shelf,
        cap,
        offset,
        side,
        reach,
        capReach,
        capOut,
        shelfAt: spec.shelfAt,
        breakUp,
        breakOut,
        footOut,
        colorFoot: spec.colorFoot,
        colorBreak: spec.colorBreak,
        colorTop: spec.colorTop,
        colorCap,
      });
    }
  }
}

/** Part de pleine paroi à `distance` du début d'un tronçon long de `length`. Pure. */
export function rockCutFade(distance, length) {
  const edge = Math.min(distance, length - distance);
  const t = Math.min(1, Math.max(0, edge / ROCK_CUT_TAPER_M));
  return t * t * (3 - 2 * t);
}

/**
 * Les lignes qu'une falaise couvre : celles qui la justifient (`strong`), et
 * les trous entre deux d'entre elles plus courts que `bridgeM` où le versant
 * domine encore (`weak`). Pure.
 */
export function bridgedRows(rows, strong, weak, bridgeM) {
  const kept = rows.map((row, i) => strong(row, i));
  let last = -1;
  for (let i = 0; i < rows.length; i++) {
    if (!kept[i]) continue;
    if (last >= 0 && i - last > 1 && rows[i].distance - rows[last].distance <= bridgeM) {
      let ok = true;
      for (let j = last + 1; j < i && ok; j++) ok = weak(rows[j], j);
      if (ok) for (let j = last + 1; j < i; j++) kept[j] = true;
    }
    last = i;
  }
  return kept;
}

/**
 * Protège chaque rive exposée : extérieur d'une courbe, ou versant avec vide.
 * Les tronçons sont séparés par côté pour suivre les changements de dévers
 * sans traverser la chaussée. La place libre interrompt les lisses aux bouches.
 */
export function buildParapets(layer, context, segment, rowsInfo) {
  const { buffers, placements, sampleElevation } = context;
  const { platform, halfWidth, profile } = segment;

  const mountain = surfaceForMatrix(layer.region?.matrix) === 'alpine';
  const styleOf = (row, side) => guardrailStyleFor({
    profile,
    slope: row.slope,
    // En agglomération, un virage seul n'appelle pas de glissière.
    curvature: row.turn === side && row.rural !== false ? row.curvature : 0,
    drop: side === -row.uphill ? row.drop : row.perch,
    grade: row.grade,
    climate: layer.climate,
    rural: row.rural,
    mountain,
  });

  // Un tronçon par matière : mélanger acier et bois sur la même longueur
  // produirait un raccord au milieu de la courbe, qu'on ne voit nulle part.
  for (const side of [-1, 1]) {
    const styles = rowsInfo.map((row) => styleOf(row, side));
    for (const family of ['steel', 'wood']) {
      if (!styles.includes(family)) continue;
      const fits = (row, i) => styles[i] === family && roomOn(row, side) >= RELIEF_MIN_ROOM_M;
      // Le pas varie dans les arcs : six lignes ne mesurent pas une longueur.
      for (const run of contiguousRuns(rowsInfo, fits, isPathProfile(profile) ? PATH_RAIL_MIN_ROWS : 2)) {
        const origin = run[0].distance;
        const runPath = run.map((row) => ({ x: row.x, z: row.z, distance: row.distance - origin }));
        const deck = new Float32Array(run.map((row) => platform[row.r]));
        const offset = side * (halfWidth + 0.35);

        const rails = family === 'steel' ? ['guardrailBeam'] : ['woodRail', 'woodRailTop'];
        for (const rail of rails) {
          appendProfile(buffers[rail], {
            path: runPath,
            profile: layer.specs.profiles[rail],
            sampleElevation,
            offset,
            baseHeights: deck,
            frames: reliefFrames(segment, run),
            smoothRadius: 0,
            closed: true,
          });
        }

        const post = family === 'steel' ? 'guardrailPost' : 'fencePostWood';
        const spacing = family === 'steel' ? 4 : 2.4;
        for (const p of spacedAlongPath(runPath, spacing, { margin: 1 })) {
          // Le poteau se pose sur la plate-forme, pas sur le terrain : la rive
          // aval surplombe le vide, et un poteau posé au sol pendrait sous la
          // lisse.
          const row = Math.min(deck.length - 1, Math.max(0, p.fromRow ?? p.row));
          layer._place(placements, post, {
            x: p.x + p.tz * offset,
            z: p.z - p.tx * offset,
            y: deck[row] * (1 - (p.t ?? 0)) + deck[Math.min(deck.length - 1, row + 1)] * (p.t ?? 0),
            yaw: roadsideYaw(p.tx, p.tz, offset),
            exactY: true,
          });
        }
      }
    }
  }
}

export function reliefFrames(segment, rows) {
  const frames = segment.frames ?? pathFrames(segment.path);
  return Float64Array.from(rows.flatMap(row => Array.from(frames.slice(row.r * 4, row.r * 4 + 4))));
}
