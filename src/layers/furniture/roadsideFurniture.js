import { lotOf } from '../../core/decorLot.js';
import { finishGeneration } from '../../core/generationSteps.js';
/*
 * roadsideFurniture — ce qui accompagne une chaussée sur sa longueur :
 * éclairage, poteaux et ligne aérienne, bornes, panneaux, balises de virage,
 * panneau d'entrée d'agglomération, alignement d'arbres et haies de bas-côté.
 *
 * Le contexte est lu **ligne par ligne** et non au milieu du tronçon : une
 * chaîne traverse la bulle de part en part, entre dans le bourg et en ressort.
 * Les emprises habitées (`settlement.js`) servent d'interrupteur — en ville
 * une rue est éclairée et n'a ni poteau ni haie, dehors c'est l'inverse.
 *
 * Tout ce qui se pose au ras de la rive (`atKerb`) le fait à un décalage
 * compté depuis **sa** chaussée, et se retire quand ce décalage tombe sur la
 * chaussée d'en face (`_onOtherPavement`).
 */

import { appendProfile, appendSaggingWire, pathFrames } from '../ribbonGeometry.js';
import { LEVEL_GROUND } from '../roadWorks.js';
import { settlementNameAt, pointInAreas } from '../settlement.js';
import { lampHeadFor } from '../furnitureKit.js';
import {
  spacedAlongPath,
  pickShare,
  pathTurn,
  roadsideFurnitureFor,
  roadsideVergeFor,
  roadsideHedgeShares,
  signKindFor,
  streetLampKindFor,
  crossSlope,
  overhangDecides,
  profileTakesGuardrail,
  runsByValue,
} from '../furniturePlacement.js';
import { churchWithin } from './pointsOfInterest.js';
import { boundaryForMatrix } from '../../core/regionInterpretation.js';
import { FURNITURE_RADIUS_M, FURNITURE_SINK_M, PLANTED_TREE } from './catalog.js';
import { reachedRadius } from '../../core/decorReach.js';
import { plantedSpeciesShares, townSpeciesWords } from '../plantedTrees.js';
import { appendRoadsideCane } from './caneBrakes.js';
import { appendRoadsideWild } from './roadsideWild.js';
import { defaultTheme } from '../../themes/default.js';
import {
  buildRoadsideRelief,
  measureRoom,
  boundOverhang,
} from './roadsideRelief.js';
import { randomAt } from '../../core/groundSeed.js';
import { decorateStreetLamp } from './winterFurniture.js';

export const SIGN_PLACE_NAME_MAX_M = 450;
export const SIGN_PLACE_NAME_FABRIC_RADIUS_M = 80;
/**
 * Longueur minimale, en mètres, du passage hors agglomération qui doit
 * précéder une portion bâtie pour que son début compte comme une vraie
 * entrée de ville (voir `isSettlementEdgeRun`) : sans ce garde-fou, la
 * moindre coupure entre deux polygones `landuse` adjacents en ville
 * redémarrait une portion « bâtie », donc un panneau de plus, en plein centre.
 */
export const SIGN_PLACE_NAME_MIN_GAP_M = 150;

/**
 * Rayon, en mètres, dans lequel un lieu de culte relevé fait basculer
 * l'éclairage sur le modèle traditionnel (`streetLampKindFor`) — l'ordre de
 * grandeur d'un centre ancien, pas d'une paroisse entière.
 */
export const STREET_LAMP_CHURCH_RADIUS_M = 1000;

/**
 * Vrai si la portion précédente d'une chaîne (`runsByValue`) est un vrai
 * passage hors agglomération — la seule chose qui fasse du début de la
 * portion suivante une vraie entrée de ville plutôt qu'un artefact du
 * découpage des `landuse`. Sans portion précédente, le repli est négatif :
 * une chaîne redécoupée autour de l'observateur commence très souvent déjà en ville.
 *

 * @param {{value:boolean, rows:Array<{distance:number}>}|null} previous
 * @param {number} [minGapM]
 */
export function isSettlementEdgeRun(previous, minGapM = SIGN_PLACE_NAME_MIN_GAP_M) {
  if (!previous) return false;
  const gap = previous.rows[previous.rows.length - 1].distance - previous.rows[0].distance;
  return gap >= minGapM;
}
/** Arbres de rue : écart à la rive, dégagement minimal d'une façade (aussi pour l'alignement), décalage du pas sur celui des lampadaires, en mètres. */
const STREET_TREE_SETBACK_M = 2.2;
const STREET_TREE_CLEARANCE_M = 2.5;
const STREET_TREE_PHASE_M = 5;
/** Écart du muret de bord de route à la rive, en mètres : plus près que la haie, qui déborde. */
const ROADSIDE_WALL_SETBACK_M = 1.2;

/**
 * Choisit l'essence d'un alignement, tirée une fois pour toute la chaîne (voir
 * l'appelant) — jamais arbre par arbre, ce qui replanterait une haie de
 * platanes en sapins au hasard de chaque pied.
 *
 * Un alignement de bord de route est un objet **planté**, donc daté et situé :
 * il se voit de loin, il est répété sur des kilomètres, et c'est ce qui le
 * rend cher à laisser générique — une route de Crète bordée de sapins se
 * remarque plus vite qu'un bois mal composé. Ses essences sont celles du pays,
 * dans l'ordre où il les donne et avec les mêmes parts que ses bois
 * (`plantedSpeciesShares`) ; l'arbre est celui de l'essence dans le thème
 * (`theme.trees.species`).
 *
 * @param {Object} trees Tranche `theme.trees`.
 */
export function alignmentTreeSpeciesFor(frame, x, z, words = null, trees = defaultTheme.trees) {
  const shares = plantedSpeciesShares(words, trees);
  return shares.length ? pickShare(shares, randomAt(frame, x, z, 37)) : null;
}

/**
 * Le mobilier qui accompagne la chaussée.
 *
 * Deux passes sur chaque portion : le relief d'abord, qui décide des deux
 * murs et de la glissière ; le contexte ensuite, qui décide de l'éclairage,
 * des poteaux, des bornes, des panneaux, de l'alignement et de la haie.
 *
 * La portée se mesure ligne par ligne et non au milieu du tronçon. Depuis que
 * les chaussées sont fusionnées, une chaîne traverse la bulle de part en part :
 * juger au milieu poserait du mobilier à neuf cents mètres, derrière le
 * brouillard — ou, pire, en écarterait une chaîne qui passe juste à côté 
 * de l'observateur mais dont le milieu tombe au loin.
 */
export function buildRoadside(layer, context, roadSegments, builtUp) {
  return finishGeneration(buildRoadsideSteps(layer, context, roadSegments, builtUp));
}

export function* buildRoadsideSteps(layer, context, roadSegments, builtUp) {
  const { placements, here } = context;

  for (const segment of roadSegments) {
    yield;
    // Une chaîne traverse la bulle de part en part : ses lignes ne se lisent
    // (dévers, sol des deux rives, emprises) que là où il y a de quoi poser.
    const spans = reachedSpans(segment, here, reachedRadius(FURNITURE_RADIUS_M, layer.bubble), lotOf(layer.bubble));
    if (!spans.length) continue;
    const frames = segment.frames ?? pathFrames(segment.path);
    for (const [first, end] of spans) {
      const near = [];
      for (let r = first; r < end; r++) {
        if ((r - first) % 64 === 0) yield;
        near.push(roadsideRow(layer, context, segment, frames, r, builtUp));
      }
      yield;
      measureRoom(layer, segment, near);
      boundOverhang(context, segment, near);
      buildRoadsideRelief(layer, context, segment, near);
      buildRoadsideContext(layer, context, segment, near);
    }
  }

  layer.counts.points = layer._countPlacements(placements);
}

/** Suites de lignes trop courtes pour porter du mobilier. */
const ROADSIDE_MIN_ROWS = 4;

/**
 * Plages `[première, fin[` des lignes d'une chaussée à portée de l'observateur.
 *
 * Une ligne d'ouvrage ne porte aucun mobilier de bord de route : ni falaise de
 * déblai (on n'entaille pas la colline au-dessus d'un tunnel), ni mur de
 * soutènement (il n'y a pas de terrain à retenir sous un tablier), ni haie, ni
 * poteau, ni alignement d'arbres à cinquante mètres du sol. Le pont a ses
 * propres garde-corps, posés par `bridgeLayer` avec son tablier.
 */
function reachedSpans({ path, works, supports }, here, radius, lot) {
  const spans = [];
  let first = -1;
  for (let r = 0; r <= path.length; r++) {
    const kept = r < path.length && !works?.[r] && !supports?.[r]
      && lot.covers(path[r].x, path[r].z) && Math.hypot(path[r].x - here.x, path[r].z - here.z) <= radius;
    if (kept && first < 0) first = r;
    else if (!kept && first >= 0) {
      if (r - first >= ROADSIDE_MIN_ROWS) spans.push([first, r]);
      first = -1;
    }
  }
  return spans;
}

/** Ce que le bord de route lit à la ligne `r` d'une chaussée. */
function roadsideRow(layer, context, segment, frames, r, builtUp) {
  const { path, platform, edges, probeSpan, profile } = segment;
  const { x, z, distance } = path[r];
  const { slope, uphill } = crossSlope(edges[r * 2], edges[r * 2 + 1], probeSpan);
  const uphillGround = uphill > 0 ? edges[r * 2] : edges[r * 2 + 1];
  const turn = pathTurn(path, r);
  const terrain = segment.terrainPlatform?.[r] ?? platform[r];
  const followsEarth = Math.abs(platform[r] - terrain) < .001;
  const row = {
    r,
    terrainFill: followsEarth && (segment.terrainSupport?.[r] || (segment.crossingBase && Math.abs(terrain - segment.crossingBase[r]) > 0.001)),
    x,
    z,
    distance,
    rural: !pointInAreas(builtUp, x, z),
    slope,
    uphill,
    // Courbure locale : c'est elle, autant que la pente, qui décide d'un
    // parapet. Une glissière protège d'une sortie de route, et on sort de
    // la route dans les virages. Le signe donne le côté extérieur, où se
    // posent les balises.
    curvature: Math.abs(turn),
    // Pente en long, sur la ligne qui précède.
    grade: r ? (platform[r] - platform[r - 1]) / Math.max(1e-3, distance - path[r - 1].distance) : 0,
    turn: Math.sign(turn),
    // Surplombs de la rive aval et de la rive **amont**, absents là où aucun
    // parapet n'en dépend. Le second est négatif sur un versant (le terrain y
    // domine la route), positif sur un remblai en pleine terre.
    drop: undefined,
    perch: undefined,
    // Hauteur du terrain au-dessus de la plate-forme, côté amont : la
    // tranchée que le déblai a creusée, et que le mur doit habiller.
    rise: uphillGround - platform[r],
  };
  if (overhangDecides({ profile, slope, curvature: row.curvature, grade: row.grade, climate: layer.climate })) {
    const offset = uphill * probeSpan / 2;
    const dx = frames[r * 4 + 2] * offset, dz = frames[r * 4 + 3] * offset;
    row.perch = platform[r] - context.sampleElevation(x + dx, z + dz);
    row.drop = platform[r] - context.sampleElevation(x - dx, z - dz);
  }
  return row;
}

/**
 * Ce que porte ce type de route **à cet endroit**.
 *
 * Le contexte est lu ligne par ligne, pas au milieu du tronçon : une chaîne
 * fait plusieurs centaines de mètres et traverse le village avant d'en
 * ressortir. Juger au milieu donnerait des lampadaires en pleine campagne ou
 * une haie au milieu du bourg, sur toute sa longueur.
 *
 * Chaque portion garde la numérotation de la chaîne — les espacements se
 * comptent depuis le nœud d'ancrage, pas depuis le début de la portion —, donc
 * traverser une limite d'agglomération ne décale rien.
 */
export function buildRoadsideContext(layer, context, segment, rowsInfo) {
  const { buffers, placements, sampleElevation, here } = context;
  const { platform, halfWidth, profile, startDistance, anchor } = segment;
  // Le côté de la haie et de la ligne téléphonique se tire au nœud
  // d'ancrage : il ne dépend donc ni du découpage ni de la position de
  // l'observateur, et ne change plus de bord d'une reconstruction à l'autre.
  const side = anchor || segment.path[0];

  // Matérialisé plutôt que parcouru au fil de l'eau : `isSettlementEdge`
  // (plus bas) a besoin de connaître la portion **précédente** — voir sa
  // raison d'être au-dessus de `SIGN_PLACE_NAME_MIN_GAP_M`.
  const runs = runsByValue(rowsInfo, (row) => !row.rural, 8);

  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const rows = run.rows;
    if (rows.length < 3) continue;
    const origin = rows[0].distance;
    const path = rows.map((row) => ({ x: row.x, z: row.z, distance: row.distance - origin }));
    const deck = new Float32Array(rows.map((row) => platform[row.r]));

    const inTown = run.value;
    const plan = roadsideFurnitureFor(profile, { builtUp: inTown });
    const spacing = { startDistance: startDistance + origin, margin: 4 };

    const previous = r > 0 ? runs[r - 1] : null;
    const isSettlementEdge = isSettlementEdgeRun(previous);

    applyRoadsidePlan(layer, {
      plan,
      path,
      rows,
      platform: deck,
      halfWidth,
      side,
      spacing,
      profile,
      inTown,
      isSettlementEdge,
      buffers,
      placements,
      sampleElevation,
      segment,
      here,
      caneClumps: context.caneClumps,
      roadsideWild: context.roadsideWild,
      roadsideWildSeen: context.roadsideWildSeen,
    });
  }
}

/**
 * Pose un plan de mobilier de bord de route sur une portion homogène.
 *
 * `side` est le point d'ancrage de la chaîne : tout ce qui se range d'un seul
 * côté de la route — la ligne téléphonique, la haie — s'y tire au sort. Deux
 * portions d'une même chaîne rendent donc le même côté, ce qui évite la haie
 * qui saute d'un bord à l'autre à chaque limite d'agglomération.
 *
 * Tout ce qui se pose au ras de la rive (`atKerb`) le fait à un décalage compté
 * depuis **sa** chaussée. Le décalage est chez lui tant qu'il n'y a rien en
 * face ; à un carrefour et dans un faisceau, il tombe sur la chaussée
 * voisine, et l'objet n'est alors pas posé (`_onOtherPavement`).
 */
export function applyRoadsidePlan(layer, {
  plan,
  path,
  rows,
  platform,
  halfWidth,
  side,
  spacing,
  profile,
  inTown,
  isSettlementEdge = true,
  buffers,
  placements,
  sampleElevation,
  segment,
  here = null,
  caneClumps = null,
  roadsideWild = null,
  roadsideWildSeen = null,
}) {
  const { frame } = layer.bubble;
  // Le niveau de croisement de cette portion : ce qui la borde s'y heurte aux
  // chaussées du même niveau, pas à celle qui passe dessous.
  const level = segment?.levels?.[rows?.[0]?.r] ?? LEVEL_GROUND;

  if (plan.lamp) {
    for (const p of spacedAlongPath(path, plan.lamp, spacing)) {
      // Alternance d'un côté et de l'autre : deux rangées face à face
      // n'existent que sur les boulevards, et se voient comme une erreur.
      const lamp = p.index % 2 === 0 ? 1 : -1;
      const offset = lamp * (halfWidth + 0.9);
      // Style du lampadaire : classique près d'un clocher, LED sur sol
      // industriel (`bare`), le modèle courant partout ailleurs.
      const kind = streetLampKindFor({
        nearChurch: churchWithin(layer._churches, p.x, p.z, STREET_LAMP_CHURCH_RADIUS_M),
        industrial: layer.groundClass?.surfaceAt(p.x, p.z) === 'bare',
      });
      const placed = layer._placeBeside(placements, kind, p, offset, platform, {
        facing: 'road',
        onPlatform: true,
        atKerb: true,
        own: segment,
        level,
      });
      // Halo nocturne : accroché à la lanterne — au bout de la crosse, qui
      // avance au-dessus de la chaussée, ou au sommet d'un mât de style.
      if (placed) {
        const head = lampHeadFor(kind);
        const reach = -Math.sign(offset) * head.reach;
        layer._lampHeads.push({
          x: placed.x + p.tz * reach,
          y: placed.y + head.height,
          z: placed.z - p.tx * reach,
        });
        decorateStreetLamp(layer, placements, placed);
      }
    }
  }

  if (plan.utilityPole) {
    const poleSide = randomAt(frame, side.x, side.z, 11) < 0.5 ? 1 : -1;
    const offset = poleSide * (halfWidth + 2.2);
    const standing = [];
    for (const p of spacedAlongPath(path, plan.utilityPole, spacing)) {
      // Dans l'axe de la route, et non tourné vers elle : la traverse d'un
      // poteau est perpendiculaire aux fils qu'elle porte, donc à la ligne.
      // Tourné vers la chaussée, il présentait sa traverse en travers de la
      // route — un détail qu'on ne peut plus ne pas voir une fois repéré.
      const placed = layer._placeBeside(placements, 'utilityPole', p, offset, platform, {
        facing: 'along',
        atKerb: true,
        own: segment,
        level,
      });
      if (placed) standing.push(placed);
    }
    // La ligne ne relie que les poteaux réellement plantés : un carrefour se
    // franchit d'une portée plus longue, il ne se traverse pas à mi-hauteur
    // sur un poteau qui n'existe pas.
    appendOverheadLine(layer, buffers.wire, standing, 8.35 + FURNITURE_SINK_M);
  }

  // Bornes hectométriques, sauf tous les dix rangs : là, c'est la borne
  // kilométrique qui prend la place, plus haute. Côté droit, comme sur le
  // terrain, donc décalage négatif (la gauche de la marche est positive).
  const kerb = -(halfWidth + 0.7);
  if (plan.milestone) {
    const every = plan.kilometreStone ? Math.round(plan.kilometreStone / plan.milestone) : 0;
    for (const p of spacedAlongPath(path, plan.milestone, spacing)) {
      if (every && p.index % every === 0) continue;
      layer._placeBeside(placements, 'milestone', p, kerb, platform, {
        facing: 'road',
        onPlatform: true,
        atKerb: true,
        own: segment,
        level,
      });
    }
  }
  if (plan.kilometreStone) {
    for (const p of spacedAlongPath(path, plan.kilometreStone, spacing)) {
      layer._placeBeside(placements, 'milestone', p, kerb, platform, {
        facing: 'road',
        scale: 1.7,
        onPlatform: true,
        atKerb: true,
        own: segment,
        level,
      });
    }
  }

  // Panneaux : ils s'adressent au conducteur qui arrive, donc ils regardent le
  // trafic et non la chaussée. Posés à droite, ils font face au sens de la
  // marche — c'est `roadsideYaw` qui tient la convention.
  //
  // Lequel poser dépend de ce qui se passe **à cet endroit** (`signKindFor`) :
  // une balise dans une courbe, un panneau de priorité en ligne droite, un
  // passage piétons en ville. Un seul type répété tous les six cents mètres se
  // lisait comme un motif dès le troisième.
  if (plan.sign) {
    for (const p of spacedAlongPath(path, plan.sign, spacing)) {
      const row = rows[p.row];
      const item = signKindFor({
        curvature: row?.curvature ?? 0,
        builtUp: inTown,
        profile,
        variant: randomAt(frame, p.x, p.z, 71),
      });
      layer._placeBeside(placements, item, p, -(halfWidth + 1.1), platform, {
        facing: 'traffic',
        onPlatform: true,
        atKerb: true,
        own: segment,
        level,
      });
    }
  }

  // Balises de virage : elles ne se posent pas isolément mais **en série**
  // dans la courbe, ce qui est justement ce qui les fait lire comme telles.
  // Seulement sur les chaussées aménagées : un sentier de montagne n'en porte
  // pas, et il est fait à peu près uniquement de virages serrés.
  const curveMarkers = profileTakesGuardrail(profile)
    ? spacedAlongPath(path, 14, spacing)
    : [];
  for (const p of curveMarkers) {
    const row = rows[p.row];
    if (!row || row.curvature < 0.022) continue;
    // Extérieur de la courbe : la perpendiculaire gauche étant `(tz, -tx)`, un
    // virage à gauche a un `turn` négatif et son extérieur est donc du côté
    // des décalages négatifs. Le signe du virage *est* le côté à prendre.
    const outer = row.turn || 1;
    layer._placeBeside(placements, 'signChevron', p, outer * (halfWidth + 1), platform, {
      facing: 'traffic',
      onPlatform: true,
      atKerb: true,
      own: segment,
      level,
    });
  }

  // Bâtons de repère de neige : le bord de route se perd sous la neige dès
  // qu'elle tombe, et c'est justement là que ce jalon a sa raison d'être —
  // sur toute chaussée aménagée, en climat de montagne, plus rapprochés que
  // les poteaux de glissière puisqu'ils marquent la rive même où elle manque.
  if ((layer.climate === 'alpine' || layer.climate === 'glacial') && profileTakesGuardrail(profile)) {
    for (const p of spacedAlongPath(path, 9, spacing)) {
      const row = p.index % 2 === 0 ? 1 : -1;
      layer._placeBeside(placements, 'snowPole', p, row * (halfWidth + 0.5), platform, {
        facing: 'road',
        onPlatform: true,
        atKerb: true,
        own: segment,
        level,
      });
    }
  }


  // Une vraie coupure du bâti et des maisons relevées sont nécessaires ;
  // le nom urbain prime sur les lieux périphériques proches.
  if (inTown && isSettlementEdge && path.length > 4 && plan.lamp) {
    const start = path[1];
    const place = settlementNameAt(layer._places, start.x, start.z, SIGN_PLACE_NAME_MAX_M);
    const hasFabric =
      place &&
      layer._fabric &&
      layer._fabric.countWithin(start.x, start.z, SIGN_PLACE_NAME_FABRIC_RADIUS_M, 1) > 0;
    if (place && hasFabric) {
      const tx = path[2].x - path[0].x;
      const tz = path[2].z - path[0].z;
      const length = Math.hypot(tx, tz) || 1;
      const placed = layer._placeBeside(
        placements,
        'signPlaceName',
        { x: start.x, z: start.z, tx: tx / length, tz: tz / length, distance: start.distance },
        -(halfWidth + layer._placeNameSign.widthM / 2 + 0.5),
        platform,
        { facing: 'traffic', onPlatform: true, atKerb: true, own: segment, level }
      );
      if (placed) {
        // Majuscules : la lettre d'un vrai panneau EB10 est capitale, pas
        // seulement une initiale — contrairement à une enseigne de devanture.
        layer._labelQuads.push({ x: placed.x, y: placed.y, z: placed.z, yaw: placed.yaw, name: place.name.toUpperCase() });
      }
    }
  }

  // Alignement d'arbres : pas systématique. Une route sur trois environ n'en
  // porte pas, ce qui évite qu'une route majeure hors agglomération en soit
  // toujours bordée sur toute sa longueur.
  if (plan.alignmentTree && randomAt(frame, side.x, side.z, 47) < 0.7) {
    // L'essence est tirée **une fois pour la chaîne** : un alignement mêlant
    // platanes et sapins n'existe pas, c'est le propre d'un alignement d'être
    // planté le même jour.
    const species = alignmentTreeSpeciesFor(frame, side.x, side.z, layer.region?.trees, layer.theme.trees);
    for (const p of spacedAlongPath(path, plan.alignmentTree, spacing)) {
      const row = p.index % 2 === 0 ? 1 : -1;
      const tree = layer._placeBeside(placements, PLANTED_TREE, p, row * (halfWidth + 3.2), platform, {
        scale: 1.05 + randomAt(frame, p.x, p.z, 3) * 0.5,
        // Un platane pousse au bord de la route qu'il borde — donc celle-ci
        // ne le gêne pas — mais pas au milieu de celle qui la croise.
        offRoad: true,
        // Et pas sous un bois : il s'y noierait dans les arbres déjà plantés
        // depuis la photo. Arbre par arbre, l'alignement s'interrompt donc
        // au bois et reprend après, au lieu d'exister ou non selon un point
        // pris au milieu du tronçon rendu.
        openGround: true,
        clearOfBuildings: STREET_TREE_CLEARANCE_M,
        own: segment,
      });
      if (tree) tree.species = species;
    }
  }

  // Arbres de rue : une grande rue de ville est plantée des deux côtés, face
  // à face, sur le trottoir. Pas de tirage par chaîne comme à la campagne :
  // c'est l'arbre qui fait la rue. Il s'efface devant une façade, un
  // carrefour ou une autre chaussée.
  if (plan.streetTree) {
    const species = alignmentTreeSpeciesFor(frame, side.x, side.z, townSpeciesWords(layer.region), layer.theme.trees);
    for (const p of spacedAlongPath(path, plan.streetTree, { ...spacing, phase: STREET_TREE_PHASE_M })) {
      for (const row of [1, -1]) {
        const tree = layer._placeBeside(placements, PLANTED_TREE, p, row * (halfWidth + STREET_TREE_SETBACK_M), platform, {
          scale: 0.85 + randomAt(frame, p.x, p.z, row > 0 ? 5 : 6) * 0.3,
          offRoad: true,
          openGround: true,
          clearOfBuildings: STREET_TREE_CLEARANCE_M,
          own: segment,
        });
        if (tree) {
          tree.species = species;
          tree.town = true;
        }
      }
    }
  }

  // Haies de bas-côté et de bocage, dans les parts que le pays leur donne.
  // Appliqué partout, le motif transforme la campagne en circuit.
  const boundary = boundaryForMatrix(layer.region?.matrix);
  const verge = roadsideVergeFor(profile, { builtUp: inTown, variant: randomAt(frame, side.x, side.z, 83), boundary });
  if (verge.verge) {
    layer._appendHedgerow(buffers.hedge, 'hedge', path, sampleElevation, {
      offset: verge.vergeSide * (halfWidth + 2.6),
      openGround: true,
      verge: true,
      own: segment,
      startDistance: spacing.startDistance,
    });
  }

  // Jamais du côté où court déjà la haie du bas-côté.
  let hedgeSide = 0;
  if (plan.hedge && randomAt(frame, side.x, side.z, 29) < roadsideHedgeShares(boundary).hedge) {
    hedgeSide = verge.verge
      ? -verge.vergeSide
      : randomAt(frame, side.x, side.z, 23) < 0.5 ? 1 : -1;
    layer._appendHedgerow(buffers.hedge, 'hedge', path, sampleElevation, {
      offset: hedgeSide * (halfWidth + 1.8),
      openGround: true,
      verge: true,
      own: segment,
      startDistance: spacing.startDistance,
    });
  }

  // Muret de pierre sèche, côté par côté : un chemin de pays de pierre en est
  // souvent bordé des deux. Pas là où court déjà une haie.
  const taken = [verge.verge ? verge.vergeSide : 0, hedgeSide];
  const wallShare = plan.hedge ? roadsideHedgeShares(boundary).wall ?? 0 : 0;
  for (const wallSide of [1, -1]) {
    if (taken.includes(wallSide) || randomAt(frame, side.x, side.z, wallSide > 0 ? 107 : 109) >= wallShare) continue;
    layer._appendDryStoneWall(buffers.dryStoneWall, path, sampleElevation, {
      offset: wallSide * (halfWidth + ROADSIDE_WALL_SETBACK_M),
      openGround: true,
      verge: true,
      own: segment,
    });
    taken.push(wallSide);
  }

  // La canne prend un côté que ni les haies ni le muret n'occupent.
  if (caneClumps) {
    appendRoadsideCane(layer, caneClumps, { path, halfWidth, profile, inTown, taken, startDistance: spacing.startDistance, segment });
  }
  if (roadsideWild) appendRoadsideWild(layer, roadsideWild, roadsideWildSeen, { path, halfWidth, profile, inTown, taken, segment });
}

/**
 * Câble de ligne aérienne entre poteaux consécutifs, publié aussi dans
 * `layer.wireSpans` (appuis et flèche) pour ce qui s'y pose.
 *
 * Il s'accroche à la tête des poteaux **tels qu'ils sont posés** (`poles` :
 * les objets rendus par `_placeBeside`, pied compris) : le pied est sur le
 * support rendu — remblai, mur, déblai — que l'altitude brute ignore. Entre
 * deux têtes, le câble pend sans lire le relief.
 */
export function appendOverheadLine(layer, buffer, poles, height) {
  for (let i = 1; i < poles.length; i++) {
    const a = poles[i - 1];
    const b = poles[i];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    // Une portée absente (poteaux confondus) ou démesurée signale un trou
    // dans l'espacement, pas une ligne : mieux vaut ne rien tendre.
    if (span < 4 || span > 90) continue;

    const sag = Math.min(1.6, span * 0.028);
    const ay = a.y + height;
    const by = b.y + height;
    const steps = 6;
    const path = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      path.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, distance: span * t });
    }
    // Ce qui s'y pose relit la même parabole (`swallows.js`).
    layer.wireSpans?.push({ ax: a.x, ay, az: a.z, bx: b.x, by, bz: b.z, sag });
    appendSaggingWire(buffer, { path, profile: layer.specs.profiles.wire, fromY: ay, toY: by, sag });
  }
}
