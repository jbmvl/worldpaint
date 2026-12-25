import { visitFeatures } from '../core/featureSteps.js';
import { coloredProfileGeometrySteps, ribbonProfileGeometrySteps } from './profileGeometry.js';
import { RoadGraphMemo } from './roadGraphMemo.js';
import { collectTunnelBuildingsSteps, resolveTunnelProfiles } from './transportTunnels.js';
import { passageMiddle } from './buildingInterpretation.js';
import { finishGeneration } from '../core/generationSteps.js';
import { DECOR_STEP_M, lineContext, reachedRadius } from '../core/decorReach.js';
/*
 * La reconstruction expose des étapes entre tronçons et carrefours. Le
 * compositeur fixe les pauses ; index et maillages sont publiés ensemble.
 * Les surfaces de carrefour se construisent en plan sur les tracés ; leurs
 * cotes sont relues après les ouvrages, sans relancer la couture. Le profil
 * affiché peut être relevé pour borner la pente ; le terrain conserve les
 * plates-formes et les surfaces de carrefour de son terrassement.
 * roadNetwork — le réseau routier, pas seulement la route de l'observateur.
 * Les chaussées viennent de la couche `transportation` (`class` pour la
 * largeur et le revêtement, `brunnel` pour tunnels et ponts, `layer` pour le
 * niveau de croisement), livrées en morceaux coupés à chaque frontière de
 * tuile. `roadGraph.js` les recoud avant qu'on en fasse quoi que ce soit.
 *
 * Le niveau (`segment.levels`, un entier par ligne) n'est **pas** une
 * altitude et rien ici n'en déduit de hauteur — voir `roadWorks.js`. Il ne
 * sert qu'à dire si deux chaussées qui se touchent en plan se rencontrent
 * vraiment ; le graphe s'en sert pour ne plus souder ce qui se survole, et
 * `crossedDeckAt` pour ne jamais donner de gabarit à ce qui passe au-dessus
 * d'une travée plutôt qu'en dessous.
 *
 * Un ouvrage d'art n'est pas une classe de route : c'est un état de la
 * chaussée, ligne par ligne (`roadWorks.js`). Il traverse donc ce module comme
 * un tableau parallèle au tracé — `segment.works` —, et non comme un profil de
 * plus. Le tunnel conserve sa chaussée et sa plate-forme sous le relief ;
 * son intérieur et ses portails sont construits par `bridgeLayer`.
 *
 *   - la plate-forme d'une travée est tendue entre ses appuis
 *     (`levelWorkSpans`) au lieu d'épouser le fond de vallée. Elle passe après
 *     l'aplanissement du profil en long (`gradeRoadNetwork`) et non avant : les
 *     appuis d'un pont sont la route telle qu'elle sera vraiment, terrassement
 *     compris. C'est tout ce qu'il faut pour que les deux systèmes s'entendent
 *     — le terrassier tend la pente dans la bande qu'un ouvrage rattrape, le
 *     tablier prend le relais là où plus rien ne tient au sol ;
 *   - `transportCrossings` décide du dégagement avec les tracés ferroviaires
 *     fournis par le compositeur. Le déblai inférieur préserve les accès ;
 *     une autoroute isolée partage ce dégagement avec un remblai supérieur.
 *     `transportEarthworks` intègre ces corrections au sol. Les chemins lisent
 *     ce sol final et ne propagent aucune rampe. L'eau ne relève pas un pont.
 *
 * ## Le marquage
 *
 * La chaussée pose aussi son **marquage** (`roadMarkings`), et il ne peut pas
 * être posé ailleurs : il se pose plage dessinable par plage dessinable, sur
 * les mêmes morceaux que le ruban, ce qui est la seule façon qu'il s'arrête où
 * la chaussée s'arrête — à la bouche d'un carrefour.
 * Il tient dans un seul maillage pour tout le réseau : une couleur, pas de
 * texture, rien qui dépende de la classe de la route une fois le trait choisi.
 *
 * Il porte aussi le **pictogramme** d'une piste cyclable, et c'est la seule
 * classe qui en ait un : voir l'en-tête de `roadMarkings` sur pourquoi le vélo
 * n'invente rien là où une flèche de rabattement inventerait tout.
 *
 * ## Ce que la ville retranche
 *
 * Le réseau d'un centre-ville n'est pas le réseau de campagne avec plus de
 * rues : c'est le même réseau relevé beaucoup plus finement. Un boulevard y
 * arrive en cinq ou six voies parallèles — chaque sens, la contre-allée, la
 * voie de bus —, et chaque trottoir y arrive comme une voie à part entière.
 * Tout dessiner donne un tas de rubans qui se chevauchent, sans marquage
 * lisible, et il n'y a aucun réglage de largeur qui en sorte.
 *
 * Ce module reçoit donc un `UrbanMask` (`settlement`) et retranche deux fois,
 * **avant le graphe** — ce qui n'est pas dessiné ne crée ni nœud, ni carrefour,
 * ni numérotation de mobilier :
 *
 *   - les **voies piétonnes** (`isPedestrianWay`), qui n'ont jamais été des
 *     chaussées. Le sol de la ville les porte en entier (`groundClassMap`,
 *     couverture `pavement`) ;
 *   - les **chemins** (`URBAN_EXCLUDED_PROFILES`) : un sentier ou un chemin de
 *     terre n'a pas sa place dans le bâti. Le parc de ville les garde, parce
 *     que `UrbanMask.covers` en retire le vert urbain ;
 *   - les **voies redondantes** (`roadBundles.absorbParallelLines`), celles
 *     qui longent une voie de rang supérieur et sont déjà dans sa largeur.
 *
 * Les chaînes revêtues conservées partagent ensuite leur largeur disponible
 * (`roadWidths`), en ville comme en campagne, avant les surfaces de carrefour.
 *
 * Les deux premières retranchent aussi dans les villages (`roadUrban`, toute
 * emprise bâtie : `townRoads`) ; l'absorption et le tunnel suivent la ville
 * seule. Hors habitat, aucune suppression ne se produit : un sentier reste un
 * sentier, et une contre-allée de campagne est un objet du paysage.
 */

import { gradeRoadNetwork, gradeRoadNetworkSteps, smoothRoadProfilesSteps, findRoadSupportsSteps, findEarthFillsSteps, ROAD_MAX_GRADE, ROAD_SUPPORT_DROP_M, ROAD_SUPPORT_LENGTH_M } from './roadProfile.js';
import { resolveTransportCrossings } from './transportCrossings.js';
import { TransportEarthworks } from '../terrain/transportEarthworks.js';
import { cutElevationAt, fillElevationAt } from '../terrain/roadCut.js';
import { RoadContinuity } from './roadContinuity.js';
import { filterTownRoads } from './townRoads.js';
import { lngToTileX, latToTileY } from '../core/tileMath.js';
import { absorbParallelLinesSteps, facingRows } from './roadBundles.js';
import { fitParallelRoadWidthsSteps } from './roadWidths.js';
import {
  distanceToSegment,
  mergeRoadLinesSteps,
  RoadIndex,
  CombinedIndex,
  ROAD_INDEX_MARGIN_M,
  knownCoverage,
  stitchPlatforms,
} from './roadGraph.js';
import {
  JunctionAreas,
  branchYields,
  junctionDeckAt,
  junctionRibbonRuns,
  junctionSurface,
} from './roadJunctions.js';
import {
  MARKING_BAR_M,
  MARKING_LIFT_M,
  MARKING_WIDTH_M,
  MOUTH_CROSSING_M,
  approachLane,
  appendMarkingArrows,
  appendMarkingBar,
  appendMarkingBorder,
  appendMarkingLine,
  appendMarkingSymbols,
  borderInsetFor,
  cycleGlyph,
  directionGlyph,
  markingLinesFor,
  mirrorDirection,
  sectionAtDistance,
} from './roadMarkings.js';
import { ROAD_CUT_M, ROAD_CUT_BLEND_M } from '../terrain/roadCut.js';
import {
  workCodeFor,
  WORK_NONE,
  WORK_BRIDGE,
  WORK_TUNNEL,
  BRIDGE_MAX_SPAN_M,
  groundedBridgeRuns,
  roadLevelFor,
  resampleWorks,
  resampleLevels,
  resampleOneway,
  levelWorkSpans,
  raiseApproaches,
  drawableRuns,
  BRIDGE_CROSSING_COS,
  LEVEL_GROUND,
  DECK_SHADOW_MARGIN_M,
  isDeckRow,
} from './roadWorks.js';
import {
  subdividePath,
  createRibbonBuffer,
  slicePath,
  createProfileBuffer,
  appendRibbon,
  appendSteps,
  toColoredGeometry,
  pathFrames,
  levelRow,
} from './ribbonGeometry.js';
import { srgb } from '../core/color.js';
import { SNOW_COVER_GLSL, snowOrigin } from '../terrain/snowCover.js';
import {
  ROAD_TEXTURE_LENGTH,
  createRoadCanvas,
  createRoadEdgeCanvas,
  roadEdgeNoise,
} from '../materials/proceduralTextures.js';
import { defaultTheme } from '../themes/default.js';
import { drawVisibleBlocks, setBlocksInOrder } from './visibleBlocks.js';

/**
 * Le pictogramme cycliste, construit une fois : c'est un dessin fixe, en
 * mètres, et le reconstruire à chaque piste rencontrée coûterait plus cher que
 * de le poser.
 */
const CYCLE_GLYPH = cycleGlyph();

/**
 * La flèche de sens unique, dans les deux sens : construite une fois, comme
 * le vélo. `DIRECTION_GLYPH_BACK` est la même flèche tournée de 180°, pas une
 * flèche redessinée — voir `roadMarkings.directionGlyph`.
 */
const DIRECTION_GLYPH = directionGlyph();
const DIRECTION_GLYPH_BACK = mirrorDirection(DIRECTION_GLYPH);

/**
 * Ronge aussi le bout d'un chemin : le masque du bord y est relu en travers, à
 * partir de `tipUv` (`appendRibbon`, option `tips`). Un sommet sans morsure
 * porte zéro, qui lit le milieu du masque — plein.
 */
function gnawTips(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 tipUv;\nvarying vec2 vTipUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvTipUv = tipUv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTipUv;')
      .replace(
        '#include <alphamap_fragment>',
        '#include <alphamap_fragment>\ndiffuseColor.a *= texture2D( alphaMap, vec2( 0.5 - vTipUv.x, vTipUv.y ) ).g;'
      );
  };
  material.customProgramCacheKey = () => 'road-ragged-tip';
}

/** Ce que le profil fait du sol s'il est tassé plutôt que revêtu, sinon `null`. */
function isTrodden(profile, roads) {
  return roads.surfaces[profile.surface || 'asphalt']?.trodden ? { tread: profile.tread ?? 1 } : null;
}

/**
 * Un chemin est le sol tassé : chaque sommet porte la matière lue sous lui
 * (`groundKind`, rang dans `SURFACE_KINDS` plus un, zéro là où la carte se
 * tait, fourni par le compositeur), et la couleur sort des albédos du terrain, lavage du pays compris.
 * Sur un sol minéral, la même matière éclaircie de `tread` ; ailleurs, la
 * terre nue. Calculée au sommet, elle se fond d'une matière à l'autre.
 * Sous la neige (`ground.snow`, uniformes de la bulle), il n'est pas déneigé :
 * sa couleur vire au blanc selon la part de neige du sol, jusqu'à `snow.pathShare`.
 */
function treadGround(material, tread, ground) {
  const kinds = ground.trodden.length;
  const self = ground.trodden.map((on) => (on ? '1.0' : '0.0')).join(', ');
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  const snow = ground.snow;
  material.map = null;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.uSurfaceAlbedo = ground.albedo;
    shader.uniforms.uUnclassified = ground.unclassified;
    shader.uniforms.uTread = { value: tread };
    if (snow) {
      shader.uniforms.uSnowLine = snow.line;
      shader.uniforms.uSnowAlbedo = snow.albedo;
      shader.uniforms.uSnowNoise = snow.noise;
      shader.uniforms.uSnowOrigin = snow.origin;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float groundKind;
uniform vec3 uSurfaceAlbedo[${kinds}];
uniform float uUnclassified;
uniform float uTread;
varying vec3 vTrodden;
${snow ? SNOW_COVER_GLSL : ''}
const float TRODDEN_SELF[${kinds}] = float[${kinds}](${self});`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
int treadKind = int(groundKind > 0.5 ? groundKind : uUnclassified) - 1;
vTrodden = TRODDEN_SELF[treadKind] > 0.5
  ? min(uSurfaceAlbedo[treadKind] * uTread, vec3(1.0))
  : uSurfaceAlbedo[${ground.bare}];${snow ? `
vTrodden = mix(vTrodden, uSnowAlbedo.rgb, snowSettled((modelMatrix * vec4(transformed, 1.0)).xyz, 0.0) * ${snow?.pathShare.toFixed(2)});` : ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrodden;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vTrodden;');
  };
  material.customProgramCacheKey = () => `${previousKey}-trodden-${tread}${snow ? '-snow' : ''}`;
  material.needsUpdate = true;
}


/**
 * Revêtements dont une surface de carrefour peut être faite : ceux des profils
 * revêtus. Un chemin ne fait jamais carrefour (`roadGraph.collectJunctions`),
 * et le ballast est une voie ferrée.
 */
export function junctionSurfaces(roads = defaultTheme.roads) {
  const used = new Set();
  for (const profile of Object.values(roads.profiles)) if (isPaved(profile)) used.add(profile.surface || 'asphalt');
  return [...used].filter((surface) => roads.surfaces[surface]).sort();
}

/**
 * Matériaux de chaussée : un par profil (sept appels de rendu, prix d'un
 * marquage qui ne s'étire pas), plus **un par revêtement** pour les surfaces
 * de carrefour.
 *
 * Un carrefour ne peut pas porter la matière d'un ruban, et ce n'est pas une
 * question de coût : la texture d'un profil est dessinée à l'échelle de sa
 * largeur, alors qu'une surface de carrefour n'a ni milieu, ni bords, ni sens
 * de marche. Elle prend donc le même revêtement et le même grain, sans plus.
 *
 * Le marquage, lui, n'est plus dans aucune des deux textures : il est de la
 * géométrie (`roadMarkings`), posée dans les mêmes morceaux que le ruban, donc
 * découpée par les carrefours sans règle supplémentaire. D'où une troisième
 * matière, sans texture : celle de la peinture.
 */
/** Paliers de décalage de profondeur entre revêtements, et leur pas (voir `createRoadMaterials`). */
const PAVED_LIFT_STEPS = 7;
const PAVED_LIFT_STEP = 0.25;

export function createRoadMaterials(THREE, roads = defaultTheme.roads) {
  const entries = {};
  const junctions = {};
  // Chaussée et terrain quasi coplanaires : sans décalage de profondeur, la
  // route clignote. Un chemin en prend un plus faible : il gagne contre le
  // terrain, mais perd contre la chaussée revêtue, sous laquelle il passe.
  // Entre revêtements, le décalage croît avec le rang, et la dalle de
  // carrefour les domine tous : deux rubans qui se recouvrent à plat ne se
  // disputent plus les pixels, le plus large l'emporte. Le marquage (-4)
  // reste au-dessus de tous.
  const pavedOffset = (lift) => ({ polygonOffset: true, polygonOffsetFactor: -2 - lift, polygonOffsetUnits: -4 - 2 * lift });
  const depthOffset = (spec, key = null) => {
    if (!isPaved(spec)) return { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };
    if (key == null) return pavedOffset(PAVED_LIFT_STEPS * PAVED_LIFT_STEP);
    const rank = ROAD_PROFILE_ORDER.indexOf(key);
    return pavedOffset(rank < 0 ? 0 : Math.max(0, PAVED_LIFT_STEPS - 1 - rank) * PAVED_LIFT_STEP);
  };

  for (const surface of junctionSurfaces(roads)) {
    const texture = new THREE.CanvasTexture(
      createRoadCanvas({ width: 8, surface, shoulder: 0, texture: 128 }, roads)
    );
    texture.colorSpace = THREE.SRGBColorSpace;
    // Répétée dans les deux sens : les UV d'un carrefour sont pris au sol.
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    const material = new THREE.MeshLambertMaterial({ map: texture, ...depthOffset({ surface }) });
    material.name = `junction-${surface}`;
    entries[`junction:${surface}`] = { texture, material };
    junctions[surface] = material;
  }

  const edgeNoise = new Map(); // un même bruit ronge tous les chemins
  for (const [key, profile] of Object.entries(roads.profiles)) {
    const texture = new THREE.CanvasTexture(createRoadCanvas(profile, roads));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    const material = new THREE.MeshLambertMaterial({ map: texture, ...depthOffset(profile, key) });
    material.name = `road-${key}`;
    // Un escalier a des contremarches verticales : vues de dos (en descendant
    // une pente qui monte derrière soi), une face simple les rendrait invisibles.
    if (profile.steps) material.side = THREE.DoubleSide;

    // Un chemin de terre n'a pas de rive : son bord est rongé par le sol, et
    // le masque le découpe au seuil plutôt que de le fondre.
    let edge = null;
    if (profile.ragged > 0) {
      const side = profile.texture ?? 64;
      if (!edgeNoise.has(side)) edgeNoise.set(side, roadEdgeNoise(side));
      edge = new THREE.CanvasTexture(createRoadEdgeCanvas(profile, edgeNoise.get(side)));
      edge.colorSpace = THREE.NoColorSpace; // un masque, pas une couleur
      edge.wrapS = THREE.ClampToEdgeWrapping;
      edge.wrapT = THREE.RepeatWrapping;
      edge.anisotropy = 8;
      material.alphaMap = edge;
      material.alphaTest = 0.5;
      gnawTips(material);
    }

    entries[key] = { texture, edge, material, trodden: isTrodden(profile, roads) };
  }

  // Le marquage : une seule matière pour tout ce qui est peint au sol, sans
  // texture — un trait blanc n'a pas de grain. Son décalage de profondeur est
  // le double de celui de la chaussée : il doit gagner contre elle, sur
  // laquelle il est posé, comme elle gagne contre le terrain.
  const markings = new THREE.MeshLambertMaterial({
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -8,
  });
  markings.name = 'road-markings';

  return {
    /** @type {Record<string, Object>} matériau par clé de profil. */
    byProfile: Object.fromEntries(
      Object.entries(roads.profiles).map(([k]) => [k, entries[k].material])
    ),
    /** @type {Record<string, Object>} matériau de surface de carrefour, par revêtement. */
    junctions,
    /** @type {Object} matériau du marquage au sol. */
    markings,
    /**
     * Donne aux chemins la couleur du sol qu'ils traversent (`treadGround`).
     * Sans cet appel, ils gardent la couleur `base` de leur revêtement.
     * @param {{albedo:Object, unclassified:Object, trodden:boolean[], bare:number}} ground
     *        `albedo` et `unclassified` : les uniformes du terrain, partagés
     *        pour suivre le pays sans reconstruction ; `trodden` : par matière
     *        de `SURFACE_KINDS`, vrai si le chemin y montre la matière même ;
     *        `bare` : le rang de la terre nue.
     */
    setGround(ground) {
      for (const entry of Object.values(entries)) {
        if (entry.trodden) treadGround(entry.material, entry.trodden.tread, ground);
      }
    },
    /**
     * Mouille la chaussée, par `material.color` (multiplie la texture, le
     * marquage reste net et rien n'est à redessiner).
     * @param {number} value De 0 (sec) à 1 (trempé).
     */
    setWetness(value) {
      const wet = Math.min(1, Math.max(0, value || 0));
      // Légèrement moins sombre dans le bleu : une chaussée mouillée renvoie le ciel.
      const shade = 1 - wet * 0.42;
      for (const entry of Object.values(entries)) {
        entry.material.color.setRGB(shade, shade, shade + wet * 0.06);
      }
      // Le marquage se mouille moins que le bitume : la peinture est fermée,
      // l'eau y fait un film au lieu d'y entrer. Même écart que le trottoir.
      const paint = 1 - wet * 0.3;
      markings.color.setRGB(paint, paint, paint + wet * 0.04);
    },
    setMaxAnisotropy(value) {
      const anisotropy = Math.min(value || 8, 16);
      for (const entry of Object.values(entries)) {
        for (const texture of [entry.texture, entry.edge]) {
          if (!texture) continue;
          texture.anisotropy = anisotropy;
          texture.needsUpdate = true;
        }
      }
    },
    dispose() {
      for (const entry of Object.values(entries)) {
        entry.material.dispose();
        entry.texture.dispose();
        entry.edge?.dispose();
      }
      markings.dispose();
    },
  };
}

/**
 * Pas **maximal** de ré-échantillonnage le long d'une chaussée, en mètres.
 * Un arc de raccordement y arrive déjà décrit par ses cordes, et
 * `subdividePath` les garde : le pas réel y est plus serré.
 */
export const ROAD_SAMPLE_M = 5;
/** Portée du réseau autour de l'observateur, en mètres. */
export const ROAD_RADIUS_M = 900;
/** Marge contre les écarts d’interpolation entre la maille du terrain et le profil routier. */
export const ROAD_LIFT_M = 0.02;
/**
 * Décollement d'un chemin non revêtu, en mètres : sous la chaussée revêtue.
 * Un chemin ne fait pas carrefour avec une route (`roadGraph.collectJunctions`),
 * il passe dessous ; sa plate-forme y est recousue au tablier de la route
 * (`stitchPlatforms`), l'écart de décollement suffit donc à trancher.
 */
export const UNPAVED_LIFT_M = ROAD_LIFT_M - MARKING_LIFT_M;

/** Vrai si le profil de chaussée est revêtu : tout ce qui n'est pas un sol tassé. Fonction pure. */
export function isPaved(profile, roads = defaultTheme.roads) {
  return !roads.surfaces[profile?.surface || 'asphalt']?.trodden;
}

/** Décollement d'un profil de chaussée, en mètres. Fonction pure. */
export function roadLiftFor(profile) {
  return isPaved(profile) ? ROAD_LIFT_M : UNPAVED_LIFT_M;
}

/** Recul d'un chemin à son bout libre, en mètres : posé sur une route, il n'en déborde pas. */
export const UNPAVED_TIP_TRIM_M = 1;

/**
 * La plage d'un chemin telle qu'elle se dessine : reculée de
 * `UNPAVED_TIP_TRIM_M` à chaque bout libre, avec une ligne à une demi-largeur
 * de ce bout pour que la morsure s'y tienne (`appendRibbon`, `tips`).
 *
 * Un bout est libre quand la chaîne s'y arrête et qu'aucun autre chemin ne le
 * prolonge. Celui qui bute sur un carrefour de chemins, qui se continue en
 * chemin d'une autre classe ou qui referme une boucle ne l'est pas : reculer y
 * ouvrirait une fente. Fonction pure.
 *
 * @param {Object} segment Tronçon (`path`, `halfWidth`).
 * @param {{path:Array, platform:Float32Array, head:number, tail:number}} run
 *        Plage rendue par `junctionRibbonRuns`.
 * @param {Function} continued `(point) => boolean` : un autre chemin couvre ce point.
 * @returns {{path:Array, platform:Float32Array, tips:Object|null}|null} `null`
 *          si le recul ne laisse rien.
 */
export function unpavedRun(segment, run, continued) {
  const first = segment.path[0];
  const last = segment.path[segment.path.length - 1];
  const start = run.path[0];
  const end = run.path[run.path.length - 1];
  const closed = Math.hypot(first.x - last.x, first.z - last.z) < 1e-6;
  const head = !closed && run.head < 0 && start.distance === first.distance && !continued(start);
  const tail = !closed && run.tail < 0 && end.distance === last.distance && !continued(end);
  if (!head && !tail) return { path: run.path, platform: run.platform, tips: null };

  const from = start.distance + (head ? UNPAVED_TIP_TRIM_M : 0);
  const to = end.distance - (tail ? UNPAVED_TIP_TRIM_M : 0);
  const stops = [];
  if (head) stops.push(from + segment.halfWidth);
  if (tail) stops.push(to - segment.halfWidth);
  const sliced = slicePath(run.path, run.platform, from, to, stops);
  return sliced ? { ...sliced, tips: { head, tail } } : null;
}

/**
 * La part montrée d'une plage déjà calculée : lue large, elle ne se dessine que
 * dans la portée. Un bout coupé ici n'est ni une bouche ni une pointe.
 *
 * @param {{path:Array, platform:Float32Array, head?:number, tail?:number, tips?:Object|null}} run
 */
function shownRuns(run, here, radius) {
  return clipToRadius(run.path, here.x, here.z, radius).map(({ points, startIndex }) => {
    const starts = startIndex === 0, ends = startIndex + points.length === run.path.length;
    if (starts && ends) return run;
    return {
      path: points,
      platform: run.platform.subarray(startIndex, startIndex + points.length),
      head: starts ? run.head : -1,
      tail: ends ? run.tail : -1,
      tips: run.tips ? { head: starts && run.tips.head, tail: ends && run.tips.tail } : null,
    };
  });
}

/**
 * Terrassement consenti pour aplanir le profil en long (`gradeRoadNetwork`), en
 * mètres : ce dont la plate-forme s'autorise à s'écarter du terrain dressé
 * section par section.
 *
 * En rase campagne, presque rien — la route colle au sol, et c'est ce qu'on y
 * voit ; seul le grain du MNT est effacé (`roadProfile.ROAD_TREND_SIGMA_M`). Sur un versant, en revanche, elle ne le suit plus : le terrassier
 * tend sa pente et l'ouvrage rattrape la différence (la falaise du déblai en
 * amont, le mur de soutènement en aval). Sans cette bande, une route de
 * corniche ondulerait au rythme du bruit du MNT, chaque section étant dressée
 * pour elle-même.
 *
 * Le déblai est plus généreux que le remblai : entailler un versant coûte
 * moins cher que le porter, et se voit moins.
 */
export const ROAD_GRADE_CUT_FLAT_M = 0.5;
export const ROAD_GRADE_CUT_STEEP_M = 4;
export const ROAD_GRADE_FILL_FLAT_M = 0.4;
export const ROAD_GRADE_FILL_STEEP_M = 3;
/** Devers entre lesquels on passe d'un régime à l'autre. */
export const ROAD_GRADE_FLAT_SLOPE = 0.05;
export const ROAD_GRADE_STEEP_SLOPE = 0.3;

/**
 * Terrassement consenti à un devers donné, en mètres. Fonction pure.
 *
 * @param {number} slope Pente en travers, en valeur absolue.
 * @returns {{cut:number, fill:number}} enfoncement et exhaussement tolérés.
 */
export function gradeAllowance(slope) {
  const span = ROAD_GRADE_STEEP_SLOPE - ROAD_GRADE_FLAT_SLOPE;
  const t = Math.min(1, Math.max(0, ((slope || 0) - ROAD_GRADE_FLAT_SLOPE) / span));
  const eased = t * t * (3 - 2 * t);
  return {
    cut: ROAD_GRADE_CUT_FLAT_M + (ROAD_GRADE_CUT_STEEP_M - ROAD_GRADE_CUT_FLAT_M) * eased,
    fill: ROAD_GRADE_FILL_FLAT_M + (ROAD_GRADE_FILL_STEEP_M - ROAD_GRADE_FILL_FLAT_M) * eased,
  };
}

/**
 * Terrassement consenti à un chemin ou un sentier : même rôle que
 * `gradeAllowance`, plus court. Il ne tend pas une pente sur cent mètres, il
 * efface le grain du MNT et dresse une banquette de niveau en travers ; le
 * terrain porte ce qu'il déplace (`findEarthFills`), sans mur.
 */
export const PATH_GRADE_CUT_FLAT_M = 0.3;
export const PATH_GRADE_CUT_STEEP_M = 1.2;
export const PATH_GRADE_FILL_FLAT_M = 0.3;
export const PATH_GRADE_FILL_STEEP_M = 0.8;

export function pathGradeAllowance(slope) {
  const span = ROAD_GRADE_STEEP_SLOPE - ROAD_GRADE_FLAT_SLOPE;
  const t = Math.min(1, Math.max(0, ((slope || 0) - ROAD_GRADE_FLAT_SLOPE) / span));
  const eased = t * t * (3 - 2 * t);
  return {
    cut: PATH_GRADE_CUT_FLAT_M + (PATH_GRADE_CUT_STEEP_M - PATH_GRADE_CUT_FLAT_M) * eased,
    fill: PATH_GRADE_FILL_FLAT_M + (PATH_GRADE_FILL_STEEP_M - PATH_GRADE_FILL_FLAT_M) * eased,
  };
}

/**
 * Aplanit les chemins et sentiers, une fois le terrain final connu : leur
 * relevé (`platform`) est le sol que les routes ont déjà entaillé. Un graphe à
 * part — un chemin ne donne pas sa cote à une route — dont les lignes posées
 * sur une chaussée revêtue, un ouvrage ou un accès de tunnel ne bougent pas.
 *
 * @param {Array<Object>} segments Tronçons non revêtus, `platform` relevée.
 * @param {(x:number, z:number) => boolean} onPaved Le point est dans l'emprise d'une chaussée revêtue.
 */
export function gradeUnpavedNetwork(segments, onPaved) {
  const bands = segments.map((segment) => {
    const { path, edges, probeSpan } = segment;
    const maxCut = new Float32Array(path.length);
    const maxFill = new Float32Array(path.length);
    for (let r = 0; r < path.length; r++) {
      if (segment.works?.[r] || segment.tunnelAccess || onPaved(path[r].x, path[r].z)) continue;
      const allowance = pathGradeAllowance(Math.abs(edges[r * 2] - edges[r * 2 + 1]) / probeSpan);
      maxCut[r] = allowance.cut;
      maxFill[r] = allowance.fill;
    }
    return { maxCut, maxFill };
  });
  gradeRoadNetwork(segments, bands);
}

/**
 * L'index que le terrain entaille : les chaussées, et la plate-forme des voies
 * ferrées au sol. Une voie y porte son remblai partout où aucun franchissement
 * n'a déplacé sa cote (`crossingBase`) : là, `transportEarthworks` la tient.
 *
 * @param {Array<Object>} roads Tronçons routiers à entailler (vide : aucun).
 * @param {RoadIndex} roadIndex Leur index déjà construit, repris tel quel : la voie ferrée a son propre index, combiné à lui.
 * @param {Array<Object>} rails Profils `rails` de `collectCrossingRails`, franchissements résolus.
 * @param {number} margin Portée du déblai, raccord compris.
 */
export function cutIndexFor(roads, roadIndex, rails, margin) {
  const beds = rails.filter((rail) => rail.platform?.length === rail.path.length);
  for (const rail of beds) {
    const base = rail.crossingBase;
    rail.earthFill = Uint8Array.from(rail.platform, (h, r) => (!base || Math.abs(h - base[r]) < 0.001 ? 1 : 0));
  }
  if (!beds.length) return roads.length ? roadIndex : null;
  const railIndex = new RoadIndex(beds, { margin });
  return roads.length ? new CombinedIndex([roadIndex, railIndex]) : railIndex;
}

/**
 * Hiérarchie des profils, par largeur décroissante. Elle n'ordonne plus que le
 * **dessin** : deux chaussées que la donnée dit sans rencontre (aucun nœud
 * partagé, aucun niveau différent — c'est-à-dire une erreur de saisie) doivent
 * bien se départager, et la plus large gagne.
 *
 * Elle ne départage plus les carrefours, et c'est tout le sujet : chaque
 * profil se décollait de deux centimètres de plus que le précédent, plus un
 * millimètre tiré au hasard du lieu, parce que deux rubans s'y recouvraient
 * franchement. Ils ne se recouvrent plus — `roadJunctions` leur donne une
 * surface commune, et **toutes** les chaussées revêtues s'arrêtent à sa
 * bouche. Le décollement est donc le même pour toutes les revêtues
 * (`ROAD_LIFT_M`), ce qui est aussi la condition pour que la bouche d'une
 * petite rue affleure la surface du carrefour au lieu de passer deux
 * centimètres dessous. Un chemin, qui n'entre pas dans le carrefour d'une
 * route, est décollé en dessous (`UNPAVED_LIFT_M`).
 */
export const ROAD_PROFILE_ORDER = ['express', 'major', 'minor', 'lane', 'track', 'cycleway', 'path', 'steps'];

/**
 * Profil par `class` OpenMapTiles. Les valeurs de `class` sont celles que
 * filtrent les styles du projet : motorway, trunk, primary, secondary,
 * tertiary, minor, service, track, path, pedestrian, *_link, rail, transit,
 * ferry. Tout ce qui n'est pas ici n'est pas une chaussée.
 */
export const ROAD_CLASSES = {
  motorway: 'express',
  trunk: 'express',
  motorway_link: 'major',
  trunk_link: 'major',
  primary: 'major',
  primary_link: 'major',
  secondary: 'major',
  secondary_link: 'major',
  tertiary: 'minor',
  tertiary_link: 'minor',
  minor: 'minor',
  minor_road: 'minor',
  unclassified: 'minor',
  residential: 'minor',
  service: 'lane',
  pedestrian: 'lane',
  track: 'track',
  path: 'path',
  cycleway: 'cycleway',
};

/**
 * Sous-classes de `path` qui décrivent une voie **piétonne** au sens strict :
 * un trottoir, une traversée, un cheminement. Le sentier de randonnée
 * (`path` sans sous-classe) n'en est pas — c'est un chemin de campagne.
 */
export const PEDESTRIAN_SUBCLASSES = new Set(['footway', 'sidewalk', 'crossing']);

/** Classes OpenMapTiles qu'un `surface=unpaved` fait passer en chemin. */
const UNPAVABLE_CLASSES = new Set(['minor', 'service']);

/** Profils qui ne se dessinent pas en ville, parcs urbains exceptés. */
export const URBAN_EXCLUDED_PROFILES = new Set(['track', 'path', 'cycleway', 'steps']);

/**
 * Dessertes (`service`) que la ville ne dessine pas : allées de parking,
 * entrées privées, ruelles. OSM les relève toutes et elles font, dans une
 * grande ville, autant de linéaire que les rues ; le moteur veut une ville
 * lisible, pas exhaustive.
 */
export const URBAN_HIDDEN_SERVICES = new Set(['parking_aisle', 'driveway', 'drive-through', 'alley']);

/**
 * Vrai si l'entité n'est pas dessinée dans l'habitat : voie piétonne, profil
 * exclu ou desserte secondaire. Les tunnels sont jugés à part, en ville
 * seulement (`collectRoadLines`, `filterTownRoads`).
 *
 * Fonction pure ; le lieu (`UrbanMask.covers`) est jugé par l'appelant.
 */
export function hiddenInTown(properties, style) {
  return isPedestrianWay(properties)
    || URBAN_EXCLUDED_PROFILES.has(style.profile)
    || (properties.class === 'service' && URBAN_HIDDEN_SERVICES.has(properties.service));
}

/**
 * Vrai si l'entité décrit une voie piétonne.
 *
 * En ville, ces voies-là ne sont **pas** des chaussées et ne doivent pas être
 * dessinées comme telles : un trottoir relevé voie par voie dans OSM devenait
 * ici une desserte de 3,60 m (`pedestrian` était rangé en `lane`), et un
 * cheminement devenait un chemin de terre au milieu du bitume. Le sol de la
 * ville les porte maintenant en entier (voir `groundClassMap`, couverture
 * `pavement`) : les dessiner en plus serait les compter deux fois.
 *
 * Hors ville, rien ne change : une aire piétonne de bourg et un sentier
 * restent ce qu'ils sont. C'est `collectRoadLines` qui tranche, parce que lui
 * seul connaît le lieu.
 *
 * Fonction pure.
 */
export function isPedestrianWay(properties = {}) {
  if (properties.class === 'pedestrian') return true;
  if (properties.class !== 'path') return false;
  if (properties.bicycle === 'designated') return false;
  return PEDESTRIAN_SUBCLASSES.has(properties.subclass);
}

/**
 * Sens de circulation porté par l'entité, compté dans le sens où la tuile
 * livre sa géométrie : `1` interdit le sens inverse, `-1` interdit celui-là,
 * `0` (valeur absente ou illisible) ne dit rien — c'est le cas prudent, pas un
 * double sens affirmé.
 *
 * Fonction pure.
 */
export function onewayFor(properties = {}) {
  const raw = properties.oneway;
  if (raw === 1 || raw === '1' || raw === true) return 1;
  if (raw === -1 || raw === '-1') return -1;
  return 0;
}

/**
 * Le profil d'une chaussée selon qu'elle porte un sens ou les deux : à sens
 * unique, les clés de `profile.oneway` remplacent celles du profil.
 *
 * Fonction pure.
 */
export function carriagewayProfile(profile, oneway) {
  return oneway && profile?.oneway ? { ...profile, ...profile.oneway } : profile;
}

/**
 * Style de chaussée d'une entité, ou `null` si elle ne doit pas être dessinée.
 * `subclass` affine `class` : piste cyclable, sentier et escalier partagent la
 * même classe `path`.
 *
 * Un tunnel conserve son profil de chaussée et porte son code d'ouvrage.
 */
export function roadStyleFor(properties = {}, profiles = defaultTheme.roads.profiles) {
  let key = ROAD_CLASSES[properties.class];

  if (properties.class === 'path' || properties.class === 'cycleway') {
    const subclass = properties.subclass;
    if (subclass === 'steps') key = 'steps';
    else if (subclass === 'cycleway' || properties.bicycle === 'designated') key = 'cycleway';
    else if (subclass === 'track') key = 'track';
  }
  // OpenMapTiles ne garde de `surface` que revêtu ou non : sur une petite
  // route, c'est lui qui tranche entre desserte et chemin. Une route classée
  // (tertiaire et plus) ou un ouvrage restent revêtus.
  if (properties.surface === 'unpaved' && UNPAVABLE_CLASSES.has(properties.class) && !workCodeFor(properties.brunnel)) key = 'track';
  else if (properties.surface === 'paved' && key === 'track') key = 'lane';

  const profile = key ? profiles[key] : null;
  if (!profile) return null;
  const oneway = onewayFor(properties);

  return {
    profile: key,
    halfWidth: carriagewayProfile(profile, oneway).width / 2,
    paved: isPaved(profile),
    works: workCodeFor(properties.brunnel),
    level: roadLevelFor(properties),
    oneway,
  };
}

/** Extrait les polylignes d'une géométrie GeoJSON de chaussée. */
export function roadLines(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates];
  if (geometry.type === 'MultiLineString') return geometry.coordinates;
  return [];
}

/**
 * Découpe une polyligne métrique en tronçons contigus tenant dans un rayon.
 * Chaque tronçon rapporte la distance parcourue avant son premier point (dans
 * la ligne d'origine) et l'indice de ce premier point, pour que le mobilier
 * espacé (bornes, lampadaires) reste à sa place quand le découpage se déplace
 * avec l'observateur.
 *
 * @param {Array<{x:number,z:number}>} points
 * @param {number} centerX
 * @param {number} centerZ
 * @param {number} radius
 * @returns {Array<{points: Array<{x:number,z:number}>, startDistance: number, startIndex: number}>}
 */
export function clipToRadius(points, centerX, centerZ, radius) {
  const runs = [];
  let current = null;
  let travelled = 0; // distance cumulée depuis le premier sommet de la ligne

  for (let i = 0; i < points.length; i++) {
    if (i > 0) {
      travelled += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    }
    if (i === 0) continue;
    const a = points[i - 1], b = points[i];
    // L'arête, et non ses sommets : une ligne droite traverse le disque sans en poser un seul.
    const reached = distanceToSegment(centerX, centerZ, a.x, a.z, b.x, b.z).distance <= radius;
    if (!reached) {
      current = null;
      continue;
    }
    if (!current) {
      current = { points: [a], startDistance: travelled - Math.hypot(b.x - a.x, b.z - a.z), startIndex: i - 1 };
      runs.push(current);
    }
    current.points.push(b);
  }

  return runs.filter((run) => run.points.length >= 2);
}

/**
 * Polylignes de chaussée d'un jeu de tuiles, projetées dans le repère local.
 * Ce qui en sort sont des morceaux — c'est `mergeRoadLines` qui en fait des chaussées.
 *
 * @param {Object} [roads] Tranche `theme.roads` (profils de chaussée).
 * @param {Object} [options]
 * @param {Object|null} [options.urban] `UrbanMask` de la ville : le tunnel n'y
 *        est écarté que s'il ne passe pas sous un bâtiment.
 * @param {Object|null} [options.roadUrban] `UrbanMask` de la voirie, villages
 *        compris : `filterTownRoads` y retire les voies écartées par leur nature.
 * @returns {Array<{profile:string, halfWidth:number, points:Array}>}
 */
export function collectRoadLines(...args) { return finishGeneration(collectRoadLinesSteps(...args)); }

export function* collectRoadLinesSteps(rawSource, tiles, frame, roads = defaultTheme.roads, { urban = null, roadUrban = null, buildingsSteps = null } = {}) {
  const source = filterTownRoads(rawSource, { urban: roadUrban, profiles: roads.profiles, frame });
  const { origin, scale, zoom } = frame;
  const lines = [];
  // Voies couvertes courtes, jugées une fois les emprises lues.
  const covered = [];

  yield* visitFeatures(source, 'transportation', tiles, (geometry, properties) => {
    const style = roadStyleFor(properties, roads.profiles);
    if (!style) return;
    const underTown = urban?.any && style.works === WORK_TUNNEL;

    for (const line of roadLines(geometry)) {
      if (!Array.isArray(line) || line.length < 2) continue;

      const points = [];
      for (const [lng, lat] of line) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        points.push({
          x: (lngToTileX(lng, zoom) - origin.x) * scale,
          z: (latToTileY(lat, zoom) - origin.y) * scale,
        });
      }
      if (points.length < 2) continue;
      const middle = buildingsSteps && style.works === WORK_TUNNEL ? passageMiddle(points) : null;
      let hidden = false;
      if (underTown) {
        const mid = points[Math.floor(points.length / 2)];
        hidden = urban.covers(mid.x, mid.z);
        if (hidden && !middle) continue;
      }
      const entry = {
        profile: style.profile,
        halfWidth: style.halfWidth,
        paved: style.paved,
        points,
        works: style.works,
        level: style.level,
        oneway: style.oneway,
      };
      if (middle) covered.push({ entry, middle, hidden });
      else lines.push(entry);
    }
  });

  // Sous un bâtiment, qui n'est pas dessiné (`buildingLayer`), la rue reste à
  // l'air libre : une chaussée ordinaire.
  if (covered.length) {
    const buildings = yield* buildingsSteps();
    for (const { entry, middle, hidden } of covered) {
      if (buildings.covers(middle.x, middle.z)) lines.push({ ...entry, works: WORK_NONE, level: LEVEL_GROUND });
      else if (!hidden) lines.push(entry);
    }
  }
  return lines;
}

/**
 * Distance depuis le nœud d'ancrage, sommet par sommet, et rang de ce nœud.
 *
 * L'ancrage est un carrefour ou un changement de classe — un point que la
 * donnée porte, et que le découpage ignore. C'est de lui que se comptent les
 * bornes et les lampadaires, et c'est lui qui tire le côté de la ligne
 * téléphonique et l'essence d'un alignement : il ne doit donc dépendre en rien
 * de l'endroit d'où l'on regarde.
 *
 * Le nœud retenu est **le dernier rencontré**, et à défaut **le premier à
 * venir** : une chaîne commence là où la donnée s'arrête, c'est-à-dire au bord
 * mouvant des tuiles chargées, et ses premières lignes n'ont donc rien de
 * stable derrière elles. Se rabattre en avant leur donne un nœud réel ; la
 * distance y est alors négative, ce que `spacedAlongPath` traite sans rien de
 * particulier (c'est une phase, pas une longueur). Une chaîne sans aucun nœud
 * — une voie isolée dans toute la fenêtre — retombe sur son premier sommet,
 * faute de mieux.
 *
 * @param {Array<{x:number,z:number}>} points
 * @param {Array<boolean>} anchors
 * @returns {{distance: Float64Array, anchorIndex: Int32Array}}
 */
export function anchorDistances(points, anchors) {
  const rows = points.length;
  const distance = new Float64Array(rows);
  const anchorIndex = new Int32Array(rows);
  const travelled = new Float64Array(rows);

  for (let i = 1; i < rows; i++) {
    travelled[i] =
      travelled[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  }

  let behind = -1;
  for (let i = 0; i < rows; i++) {
    if (anchors?.[i]) behind = i;
    anchorIndex[i] = behind;
  }

  let ahead = -1;
  for (let i = rows - 1; i >= 0; i--) {
    if (anchors?.[i]) ahead = i;
    if (anchorIndex[i] < 0) anchorIndex[i] = ahead;
  }

  for (let i = 0; i < rows; i++) {
    if (anchorIndex[i] < 0) anchorIndex[i] = 0;
    distance[i] = travelled[i] - travelled[anchorIndex[i]];
  }

  return { distance, anchorIndex };
}

/**
 * Ce qu'une travée doit passer en gabarit à chacune de ses lignes : la
 * chaussée qu'elle enjambe, ou rien.
 *
 * C'est la seule chose qui relève un tablier au-dessus de ses appuis, avec le
 * plancher. Le terrain, lui, ne compte pas : un pont franchit un pré à
 * l'altitude du pré, et le relever de cinq mètres parce qu'il y a de l'herbe
 * dessous met la campagne sur pilotis.
 *
 * Deux garde-fous, sans quoi une travée se relèverait au-dessus d'elle-même :
 * le tronçon qui la porte est exclu de la recherche (sa propre culée est
 * inscrite dans l'index, à distance nulle de sa première ligne), et une
 * chaussée qui suit la même direction n'est pas croisée — c'est la route
 * d'approche, ou la même route à un autre découpage.
 *
 * @param {RoadIndex} index   Index bâti sur tous les tronçons dressés.
 * @param {Object} segment    Le tronçon qui porte la travée.
 * @param {number} si         Son rang dans les tronçons de l'index.
 * @param {number} [cos]      Cosinus de non-croisement (`BRIDGE_CROSSING_COS`).
 * @returns {Function} `(x, z, r) => altitude de la chaussée croisée`, `NaN`
 *          s'il n'y en a pas.
 */
export function crossedDeckAt(index, segment, si, cos = BRIDGE_CROSSING_COS) {
  return (x, z, r) => {
    const hit = index.query(x, z, 0, (_, oi) => oi !== si);
    if (!hit) return NaN;

    // Une travée ne se relève que sur ce qu'elle passe **au-dessus**. Une
    // chaussée d'un niveau supérieur passe au-dessus d'elle : lui laisser du
    // gabarit reviendrait à la pousser dans le tablier qui la franchit.
    const mine = segment.levels?.[r] ?? LEVEL_GROUND;
    const theirs = hit.segment.levels?.[hit.row] ?? LEVEL_GROUND;
    if (theirs > mine) return NaN;

    const a = hit.segment.path[hit.row];
    const b = hit.segment.path[hit.row + 1];
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const dot =
      ((b.x - a.x) / length) * segment.frames[r * 4] +
      ((b.z - a.z) / length) * segment.frames[r * 4 + 1];
    if (Math.abs(dot) > cos) return NaN;

    const deck = index.deckAt(hit);
    return deck == null ? NaN : deck;
  };
}

/** Portée par défaut de `platformSnapAt`, en mètres. */
export const ROAD_SNAP_RADIUS_M = 25;

/**
 * Cosinus en deçà duquel une chaussée n'est pas celle qu'on suit : au-delà de
 * soixante-dix degrés d'écart avec la direction donnée, c'est une rue qu'on
 * croise, pas celle sur laquelle on roule.
 */
const SNAP_ALIGNMENT_COS = 0.35;

/**
 * Point de l'axe de la chaussée la plus proche de `(x, z)`, en mètres locaux.
 *
 * `platformPositionAt` répond « à quelle altitude est la chaussée **sous** ce
 * point » et se tait dès qu'on en sort ; celle-ci répond « où est la chaussée »,
 * et c'est la question de qui doit **rester dessus**. Le tracé rendu ici n'est
 * pas celui d'un calculateur d'itinéraire : la tuile simplifie, et les chaînes
 * sortent du graphe avec un arc inscrit dans chaque brisure (`roadGraph`). Un
 * mobile qui suit sa propre polyligne s'écarte donc du bitume dans les virages,
 * là où les deux tracés ne coupent pas pareil.
 *
 * `ahead` — un vecteur, pas forcément unitaire, pris dans le sens du
 * déplacement — écarte les chaussées qui ne vont pas dans cette direction : au
 * carrefour, la transversale ; le long d'une route, le trottoir qui la double
 * reste candidat, il va du même côté.
 *
 * @param {RoadNetwork} roads
 * @param {number} x
 * @param {number} z
 * @param {{x:number, z:number}|null} [ahead]
 * @param {number} [radius] Portée de la recherche, en mètres.
 * @returns {{x:number, z:number, distance:number}|null} `null` si aucune
 *          chaussée n'est à portée : au consommateur de garder son tracé.
 */
export function platformSnapAt(roads, x, z, ahead = null, radius = ROAD_SNAP_RADIUS_M) {
  const index = roads?.elevationIndex;
  if (!index) return null;
  const hit = index.nearestWithin(x, z, radius, alignedWith(ahead));
  return hit ? { x: hit.x, z: hit.z, distance: hit.distance } : null;
}

/** Filtre `nearestWithin` : les lignes qui vont dans la direction `ahead`. */
function alignedWith(ahead) {
  if (!ahead || (ahead.x === 0 && ahead.z === 0)) return null;
  const length = Math.hypot(ahead.x, ahead.z);
  const dirX = ahead.x / length;
  const dirZ = ahead.z / length;
  return (segment, row) => {
    const a = segment.path[row];
    const b = segment.path[row + 1];
    const rowLength = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const alignment = ((b.x - a.x) / rowLength) * dirX + ((b.z - a.z) / rowLength) * dirZ;
    return Math.abs(alignment) >= SNAP_ALIGNMENT_COS;
  };
}

/**
 * Point du bord de la chaussée la plus proche de `(x, z)`, en mètres locaux,
 * avec l'orientation de la route à cet endroit — ce qu'il faut pour poser un
 * objet **à côté** de la route (panneau, banderole, spectateur) sans le
 * planter sur le bitume ni le laisser tourné au hasard.
 *
 * Le côté se compte dans le sens de `ahead` : `1` à droite, `-1` à gauche,
 * comme `planFaunaCrossing`. `0` prend le côté où se trouve `(x, z)`. Sans
 * `ahead`, le sens est celui du tracé, arbitraire pour une route à double sens.
 *
 * @param {RoadNetwork} roads
 * @param {number} x
 * @param {number} z
 * @param {Object} [options]
 * @param {number} [options.side] `1`, `-1` ou `0`.
 * @param {number} [options.offset] Mètres au-delà du bord ; négatif, en deçà.
 * @param {{x:number, z:number}|null} [options.ahead]
 * @param {number} [options.radius] Portée de la recherche de la chaussée.
 * @returns {{x:number, z:number, axis:{x:number, z:number},
 *            tangent:{x:number, z:number}, normal:{x:number, z:number},
 *            halfWidth:number, profile:string, distance:number}|null}
 *          `tangent` suit le sens de marche, `normal` va de l'axe vers le
 *          point posé ; `distance` est celle de `(x, z)` à l'axe. `null` si
 *          aucune chaussée n'est à portée.
 */
export function platformSideAt(
  roads,
  x,
  z,
  { side = 0, offset = 0, ahead = null, radius = ROAD_SNAP_RADIUS_M } = {}
) {
  const index = roads?.elevationIndex;
  if (!index) return null;
  const hit = index.nearestWithin(x, z, radius, alignedWith(ahead));
  if (!hit) return null;

  const a = hit.segment.path[hit.row];
  const b = hit.segment.path[hit.row + 1];
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  let tx = (b.x - a.x) / length;
  let tz = (b.z - a.z) / length;
  if (ahead && tx * ahead.x + tz * ahead.z < 0) {
    tx = -tx;
    tz = -tz;
  }

  // x vers l'est, z vers le sud : la droite du sens de marche est (-tz, tx).
  let sign = Math.sign(side);
  if (sign === 0) sign = (x - hit.x) * -tz + (z - hit.z) * tx < 0 ? -1 : 1;
  const nx = -tz * sign;
  const nz = tx * sign;
  const reach = hit.segment.halfWidth + offset;

  return {
    x: hit.x + nx * reach,
    z: hit.z + nz * reach,
    axis: { x: hit.x, z: hit.z },
    tangent: { x: tx, z: tz },
    normal: { x: nx, z: nz },
    halfWidth: hit.segment.halfWidth,
    profile: hit.segment.profile,
    distance: hit.distance,
  };
}

/**
 * Section en travers de la chaussée la plus proche de `(x, z)`, telle qu'elle
 * est rendue et peinte : ce qu'il faut à un mobile pour se ranger **sur** la
 * route sans en déborder ni rouler sur l'axe.
 *
 * `usable` est la demi-largeur roulable : jusqu'au bord intérieur de la ligne
 * de rive quand il y en a une, jusqu'au bord de la chaussée (accotement exclu)
 * sinon. `divided` vaut quand l'axe porte un marquage : la route est alors
 * partagée en deux voies et `laneWidth` n'en est qu'une ; à sens unique ou
 * sans marquage, la voie est la chaussée entière. Le profil lu est celui de
 * `_appendMarkings` : la réponse dit ce qui est peint, pas plus.
 *
 * `own` et `opposite` sont des plages en travers **comptées depuis `(x, z)`**,
 * positives à droite du sens de `ahead` : la voie du mobile, et celle d'en face
 * quand rien ne l'interdit (double sens sans marquage d'axe), `null` sinon.
 * `oneway` : `1` avec la circulation, `-1` à contresens, `0` à double sens ou
 * sans avis de la donnée.
 *
 * @param {RoadNetwork} roads
 * @param {number} x
 * @param {number} z
 * @param {Object} [options]
 * @param {{x:number, z:number}|null} [options.ahead]
 * @param {number} [options.radius]
 * @returns {{axis:{x:number, z:number}, tangent:{x:number, z:number},
 *            right:{x:number, z:number}, offset:number, distance:number,
 *            halfWidth:number, usable:number, carriagewayWidth:number,
 *            laneWidth:number, divided:boolean, oneway:number, paved:boolean,
 *            own:{inner:number, outer:number},
 *            opposite:{inner:number, outer:number}|null,
 *            profile:string}|null} `offset` : position de `(x, z)` en
 *          travers depuis l'axe rendu, positive à droite.
 */
export function platformLaneAt(roads, x, z, { ahead = null, radius = ROAD_SNAP_RADIUS_M } = {}) {
  const index = roads?.elevationIndex;
  if (!index) return null;
  const hit = index.nearestWithin(x, z, radius, alignedWith(ahead));
  if (!hit) return null;

  const segment = hit.segment;
  const a = segment.path[hit.row];
  const b = segment.path[hit.row + 1];
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  let tx = (b.x - a.x) / length;
  let tz = (b.z - a.z) / length;
  let sense = 1;
  if (ahead && tx * ahead.x + tz * ahead.z < 0) {
    tx = -tx;
    tz = -tz;
    sense = -1;
  }

  const isOneway = !!segment.oneway?.some((s) => s !== 0);
  const profiles = (roads.theme ?? defaultTheme).roads.profiles;
  const spec = carriagewayProfile(profiles[segment.profile], isOneway) ?? {};
  const paved = isPaved(spec);
  const carriageHalf = Math.max(0, segment.halfWidth - (spec.shoulder || 0));
  const divided = !!spec.centerDash && !isOneway;
  const edge = paved
    ? markingLinesFor(spec, segment.halfWidth).find((line) => line.offset > 0 && !line.dash)
    : null;
  const usable = edge ? edge.offset - MARKING_WIDTH_M / 2 : carriageHalf;
  const rx = -tz;
  const rz = tx;
  const offset = (x - hit.x) * rx + (z - hit.z) * rz;

  const centre = divided ? MARKING_WIDTH_M / 2 : 0;
  const span = (inner, outer) => ({ inner: inner - offset, outer: outer - offset });

  return {
    axis: { x: hit.x, z: hit.z },
    tangent: { x: tx, z: tz },
    right: { x: rx, z: rz },
    offset,
    distance: hit.distance,
    halfWidth: segment.halfWidth,
    usable,
    carriagewayWidth: 2 * carriageHalf,
    laneWidth: divided ? carriageHalf : 2 * carriageHalf,
    divided,
    oneway: (segment.oneway?.[hit.row] ?? 0) * sense,
    paved,
    own: isOneway ? span(-usable, usable) : span(centre, usable),
    opposite: isOneway || divided ? null : span(-usable, 0),
    profile: segment.profile,
  };
}

/**
 * Altitude de plate-forme au point `(x, z)`, remblai et tablier de pont
 * compris — c'est la question qu'un consommateur externe se pose pour poser
 * quelque chose *sur* la chaussée plutôt que sur le terrain qu'elle surplombe
 * ou entaille. `null` hors chaussée : au terrain de répondre alors.
 *
 * La réponse est celle du sol **rendu**, et doit être continue : un mobile
 * en tire son assiette sur un empattement d'un mètre, où dix centimètres de
 * saut font six degrés. Sur un carrefour, c'est donc la dalle qui répond, pas
 * la plate-forme d'une des chaussées qui s'y rejoignent ; ailleurs, la
 * chaussée retenue est celle dont le **bord** est le plus proche — sur sa
 * propre chaussée, on est plus près du bord de celle-ci que de celui d'une
 * voisine.
 *
 * À un croisement en dénivelé, deux chaussées peuvent recouvrir le même
 * point en plan. `ahead` — un vecteur, pas forcément unitaire, pris dans le
 * sens du déplacement — écarte celles qui ne vont pas dans cette direction :
 * l'autre est celle qu'on franchit, pas celle qu'on suit. Il écarte, il ne
 * classe pas : deux arêtes d'une même route n'ont pas le même cap, et les
 * départager par l'alignement ferait sauter la cote à chaque sommet.
 *
 * Le cap ne suffit pas à un pont qui franchit une route en biais : à moins de
 * soixante-dix degrés, la route du dessous va « dans la même direction », et
 * la plus enveloppante l'emporte — le mobile tombe sous le tablier le temps de
 * la traverser. `y`, l'altitude de scène de la chaussée qu'il suit (celle lue
 * à l'image précédente), tranche alors : une chaussée à plus d'un niveau
 * (`STACKED_DECK_GAP_M`) de lui ne passe qu'après celles qui sont à son étage,
 * et parmi celles-ci le critère du bord reste seul juge, donc continu.
 *
 * @param {RoadNetwork} roads
 * @param {number} x
 * @param {number} z
 * @param {{x:number, z:number}|null} [ahead]
 * @param {number} [margin]
 * @param {number|null} [y] Altitude de scène de la chaussée suivie.
 * @returns {number|null}
 */
export function platformPositionAt(roads, x, z, ahead = null, margin = ROAD_INDEX_MARGIN_M, y = null) {
  const index = roads?.elevationIndex;
  if (!index) return null;
  const hits = index.queryAll(x, z, margin);
  if (hits.length === 0) return null;

  const follows = alignedWith(ahead);
  const hit = pickPlatform(index, hits, follows, y) ?? pickPlatform(index, hits, null, y);

  const level = hit.segment.levels?.[hit.row] ?? LEVEL_GROUND;
  const junction = roads.junctionAreas?.deckAt(x, z, level);
  if (junction != null) return junction;

  // Deux chaussées qui se croisent à niveau sans carrefour (un chemin sur une
  // route) : la roue porte sur la plus haute, celle qui recouvre l'autre.
  let deck = index.deckAt(hit);
  if (deck == null) return null;
  const base = deck;
  for (const candidate of hits) {
    if (candidate.segment === hit.segment || candidate.distance > candidate.segment.halfWidth) continue;
    if (follows && !follows(candidate.segment, candidate.row)) continue;
    const other = index.deckAt(candidate);
    if (other != null && other > deck && other - base < STACKED_DECK_GAP_M) deck = other;
  }
  return deck;
}

/** Écart au-delà duquel deux chaussées superposées sont deux niveaux, pas une même surface. */
const STACKED_DECK_GAP_M = 1;

/**
 * La chaussée qui porte le mobile parmi `hits` : celle de son étage d'abord
 * (`y`), puis celle dont le bord est le plus loin. `null` si `follows` les
 * écarte toutes.
 */
function pickPlatform(index, hits, follows, y) {
  const hinted = y != null && Number.isFinite(y);
  let hit = null;
  let bestStorey = Infinity;
  let best = Infinity;
  for (const candidate of hits) {
    if (follows && !follows(candidate.segment, candidate.row)) continue;
    // Écart au-delà du jeu d'une même surface : 0 pour tout ce qui est à l'étage du mobile.
    const deck = hinted ? index.deckAt(candidate) : null;
    const storey = deck == null ? 0 : Math.max(0, Math.abs(deck - y) - STACKED_DECK_GAP_M);
    const outside = candidate.distance - candidate.segment.halfWidth;
    if (storey < bestStorey || (storey === bestStorey && outside < best)) {
      bestStorey = storey;
      best = outside;
      hit = candidate;
    }
  }
  return hit;
}

/**
 * Extrait les tronçons de chaussée d'un jeu de tuiles, ré-échantillonnés et
 * dressés de niveau. Contrat entre la chaussée et son mobilier : les deux ont
 * besoin exactement des mêmes tronçons. `platform` porte l'altitude de
 * plate-forme, déjà aplanie en long (`gradeRoadNetwork`) puis tendue sur les
 * travées (`levelWorkSpans`) — c'est elle, et non le terrain, que suivent la
 * falaise du déblai, le mur de soutènement et le tablier d'un pont.
 * `anchor`/`startDistance` se comptent depuis le dernier nœud d'ancrage, pas
 * le début du tronçon découpé.
 *
 * @param {Object} source Instance `VectorTileSource`.
 * @param {Array} tiles   Tuiles à parcourir.
 * @param {{x:number,z:number}} here Position locale de l'observateur.
 * @param {Object} frame  Repère local de la bulle (`bubble.frame`).
 * @param {Function} sampleElevation `(x, z) => altitude en mètres`. Doit lire le
 *        terrain **naturel** : la plate-forme décide du déblai, elle ne peut
 *        donc pas être lue sur un terrain déjà entaillé.
 * @param {number} [radius]
 * @param {Object} [roads] Tranche `theme.roads` (profils de chaussée).
 * @param {Object} [options]
 * @param {Function} [options.floorAt] `(x, z) => altitude plancher`, en mètres
 *        de scène — le terrain, majoré d'une revanche au-dessus de l'eau.
 *        Une travée s'y pose sans garde : elle ne descend pas
 *        dessous, mais rien ne la relève au-dessus. Absente, les travées
 *        restent exactement tendues entre leurs appuis.
 * @param {Function} [options.waterAt] `(x, z) => booléen` : le point est-il
 *        sur l'eau. Un long pont y reste pont (`groundedBridgeRuns`).
 * @param {Object|null} [options.urban] `UrbanMask` de la ville : les voies
 *        redondantes y sont absorbées et les tunnels écartés.
 * @param {Object|null} [options.roadUrban] `UrbanMask` de la voirie : les voies
 *        piétonnes et chemins n'y sont pas dessinés. Absents, le réseau est
 *        celui de la campagne.
 *
 * Les carrefours sortent d'ici avec les tronçons (ils viennent du même graphe).
 *
 * @returns {{segments: Array<Object>, junctions: Array<Object>}} tronçons
 *          `{profile, halfWidth, path, startDistance, anchor, platform, edges,
 *          works, oneway}` et carrefours dans la portée demandée.
 */
export function collectRoadSegments(...args) {
  return finishGeneration(collectRoadSegmentsSteps(...args));
}

/**
 * Ce qu'un pont trop long pour une corde ne franchit pas, en distances le long
 * de la chaîne (`groundedBridgeRuns`). Mesuré sur la chaîne entière et non sur
 * sa tranche dans la portée : le verdict ne doit pas changer avec l'observateur.
 * `null` pour une chaîne dont aucun pont ne dépasse la portée d'une corde.
 */
function groundedChainSpans(chain, sampleElevation, chains, waterAt) {
  const { points, works } = chain;
  if (!works?.includes(WORK_BRIDGE)) return null;
  let longest = 0;
  for (let i = 1, length = 0; i < points.length; i++) {
    length = Math.min(works[i - 1], works[i]) === WORK_BRIDGE
      ? length + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
      : 0;
    longest = Math.max(longest, length);
  }
  if (!(longest > BRIDGE_MAX_SPAN_M)) return null;

  const path = subdividePath(points, ROAD_SAMPLE_M);
  const frames = pathFrames(path);
  const probe = chain.halfWidth + 4;
  const upper = new Float32Array(path.length);
  const axis = new Float32Array(path.length);
  for (let r = 0; r < path.length; r++) {
    const { left, right } = levelRow(path, r, frames, probe, sampleElevation);
    upper[r] = Math.max(left, right);
    axis[r] = sampleElevation(path[r].x, path[r].z);
  }
  const half = ROAD_SAMPLE_M / 2;
  return groundedBridgeRuns(path, resampleWorks(points, works, path), upper, axis, {
    rise: ROAD_SUPPORT_DROP_M,
    minLength: ROAD_SUPPORT_LENGTH_M,
    grade: ROAD_MAX_GRADE,
    crossed: rowsOverOtherWays(chain, path, chains),
    wet: waterAt ? Uint8Array.from(path, (p) => (waterAt(p.x, p.z) ? 1 : 0)) : null,
  }).map(({ from, to }) => ({ from: path[from].distance - half, to: path[to].distance + half }));
}

/**
 * Lignes de `path` qui passent au-dessus d'une autre chaîne : un croisement en
 * plan avec une voie d'un niveau inférieur (deux niveaux ne se soudent pas en
 * nœud, voir `roadGraph`), sur la largeur de cette voie et de son accotement.
 */
function rowsOverOtherWays(chain, path, chains) {
  const { points, levels } = chain;
  const crossed = new Uint8Array(path.length);
  const box = boundsOf(points);
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  for (const other of chains) {
    if (other === chain || !overlaps(box, boundsOf(other.points))) continue;
    const q = other.points;
    for (let i = 1; i < points.length; i++) {
      const mine = Math.max(levels?.[i - 1] ?? LEVEL_GROUND, levels?.[i] ?? LEVEL_GROUND);
      const a = points[i - 1], b = points[i];
      for (let j = 1; j < q.length; j++) {
        if (Math.min(other.levels?.[j - 1] ?? LEVEL_GROUND, other.levels?.[j] ?? LEVEL_GROUND) >= mine) continue;
        const c = q[j - 1], d = q[j];
        const det = (b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x);
        if (!det) continue;
        const t = ((c.x - a.x) * (d.z - c.z) - (c.z - a.z) * (d.x - c.x)) / det;
        const u = ((c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x)) / det;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const at = along[i - 1] + t * (along[i] - along[i - 1]);
        const margin = (other.halfWidth ?? 0) + 4;
        for (let r = 0; r < path.length; r++) if (Math.abs(path[r].distance - at) <= margin) crossed[r] = 1;
      }
    }
  }
  return crossed;
}

function boundsOf(points) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const { x, z } of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  return { minX, minZ, maxX, maxZ };
}

function overlaps(a, b) {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minZ <= b.maxZ && b.minZ <= a.maxZ;
}

/** `collectRoadSegments` en étapes : une par chaîne et par ouvrage. */
export function* collectRoadSegmentsSteps(
  source,
  tiles,
  here,
  frame,
  sampleElevation,
  radius = ROAD_RADIUS_M,
  roads = defaultTheme.roads,
  { floorAt = null, waterAt = null, urban = null, roadUrban = null, continuity = null, railwaySegments = [], railwayBridges = [], bench = 0, tunnelTheme = defaultTheme, memo = new RoadGraphMemo() } = {}
) {
  const out = [];
  const bands = new Map();
  const vetted = new Set(); // tronçons d’une chaîne passée par `groundedChainSpans`
  let anyWorks = false; // vrai dès qu'un tronçon porte un ouvrage
  const read = [source, tiles, frame, roads, urban, roadUrban];
  const { chains, junctions } = yield* memo.graphSteps(read, function* () {
    let lines = yield* collectRoadLinesSteps(source, tiles, frame, roads, {
      urban,
      roadUrban,
      buildingsSteps: () => memo.tunnelBuildingsSteps(read, () => collectTunnelBuildingsSteps(source, tiles, frame)),
    });
    // L'absorption se pose ici, sur les lignes, et pas plus tard : ce qui n'est
    // pas dessiné ne doit pas entrer dans le graphe (voir `roadBundles`). Elle
    // n'a lieu qu'en ville — un boulevard relevé en six voies est un fait
    // urbain, une contre-allée de campagne est un objet du paysage.
    if (urban?.any) {
      lines = yield* absorbParallelLinesSteps(lines, {
        order: ROAD_PROFILE_ORDER,
        where: (x, z) => urban.covers(x, z),
      });
    }
    yield;
    return yield* mergeRoadLinesSteps(lines);
  });
  yield;
  yield* fitParallelRoadWidthsSteps(chains.filter((chain) => isPaved(roads.profiles[chain.profile])), junctions, { x: here.x, z: here.z, radius });
  yield;

  for (const chain of chains) {
    yield;
    const stable = continuity?.resolve(chain);
    const { distance: sinceAnchor, anchorIndex } = stable ?? anchorDistances(chain.points, chain.anchors);
    const grounded = groundedChainSpans(chain, sampleElevation, chains, waterAt);

    for (const run of clipToRadius(chain.points, here.x, here.z, radius)) {
      const path = subdividePath(run.points, ROAD_SAMPLE_M);
      if (path.length < 2) continue;

      // Les drapeaux d'ouvrage suivent le découpage : `clipToRadius` rend une
      // tranche contiguë de la chaîne, à partir de `startIndex`.
      const runWorks = resampleWorks(
        run.points,
        chain.works?.slice(run.startIndex, run.startIndex + run.points.length),
        path
      );
      // Le niveau de croisement suit le même découpage : c'est lui qui dira,
      // plus loin, si deux chaussées qui se touchent en plan se rencontrent.
      const runLevels = resampleLevels(
        run.points,
        chain.levels?.slice(run.startIndex, run.startIndex + run.points.length),
        path
      );
      // Une ligne rendue au sol l'est aussi au croisement : un niveau de pont
      // la tiendrait hors de l'aplanissement (`gradeRoadNetwork`).
      for (const span of grounded ?? []) {
        for (let r = 0; r < path.length; r++) {
          const along = run.startDistance + path[r].distance;
          if (runWorks[r] === WORK_BRIDGE && along >= span.from && along <= span.to) {
            runWorks[r] = WORK_NONE;
            runLevels[r] = LEVEL_GROUND;
          }
        }
      }
      // Le sens de circulation suit le même découpage, pour la même raison.
      const runOneway = resampleOneway(
        run.points,
        chain.oneway?.slice(run.startIndex, run.startIndex + run.points.length),
        path
      );

      const frames = pathFrames(path);
      const rows = path.length;
      const platform = new Float32Array(rows);
      // Rives élargies : sur la seule largeur de la chaussée, le bruit du MNT dominerait la pente mesurée.
      const probe = chain.halfWidth + 4;
      const edges = new Float32Array(rows * 2);

      for (let r = 0; r < rows; r++) {
        if (r % 128 === 0) yield;
        platform[r] = levelRow(path, r, frames, chain.halfWidth, sampleElevation).deck;
        const wide = levelRow(path, r, frames, probe, sampleElevation);
        edges[r * 2] = wide.left;
        edges[r * 2 + 1] = wide.right;
      }
      // Terrassement consenti à l'aplanissement du profil en long : le devers
      // dit s'il y a un versant, donc une falaise et un mur, pour rattraper
      // l'écart au terrain. Un chemin a la sienne, plus courte, posée une fois
      // le terrain final connu (`gradeUnpavedNetwork`).
      let band = null;
      if (isPaved(roads.profiles[chain.profile])) {
        band = { maxCut: new Float32Array(rows), maxFill: new Float32Array(rows) };
        for (let r = 0; r < rows; r++) {
          const slope = Math.abs(edges[r * 2] - edges[r * 2 + 1]) / (probe * 2);
          const allowance = gradeAllowance(slope);
          band.maxCut[r] = allowance.cut;
          band.maxFill[r] = allowance.fill;
        }
      }
      if (!anyWorks && runWorks.some((code) => code !== 0)) anyWorks = true;

      out.push({
        graphEdges: chain.graphEdges,
        profile: chain.profile,
        paved: isPaved(roads.profiles[chain.profile]),
        halfWidth: chain.halfWidth,
        path,
        frames,
        startDistance: sinceAnchor[run.startIndex],
        anchor: stable?.anchor ?? chain.points[anchorIndex[run.startIndex]],
        platform,
        edges,
        works: runWorks,
        levels: runLevels,
        oneway: runOneway,
        probeSpan: probe * 2,
      });
      if (band) bands.set(out[out.length - 1], band);
      if (grounded) vetted.add(out[out.length - 1]);
    }
  }

  // Les lignes prises par un carrefour, une fois les tronçons ré-échantillonnés
  // (`segment.junction`). Le ruban les sautera ; tout le reste (emprise,
  // déblai, couture, mobilier, trottoirs) continue de lire une route entière.
  yield;
  const areas = new JunctionAreas([], [], { defer: true });
  yield* areas.buildSteps(junctions, out);

  // La couture précède les franchissements : elle ne peut annuler leur déblai.
  const paved = out.filter((segment) => segment.paved);
  const pavedIndex = new RoadIndex(paved);
  yield* gradeRoadNetworkSteps(paved, paved.map((segment) => bands.get(segment)), { facing: facingRows(paved, pavedIndex), waveStepM: ROAD_SAMPLE_M });
  // Ce qui se recouvre sans partager de nœud : la voie étroite épouse la large.
  stitchPlatforms(paved, pavedIndex);
  if (anyWorks) {
    const abutments = [];
    for (const segment of out) {
      yield;
      const own = [];
      // Ce qu'un long pont garde après le tri est un creux franchi : la portée n'y borne plus la corde.
      const maxSpan = vetted.has(segment) ? Infinity : undefined;
      levelWorkSpans(segment.path, segment.platform, segment.works, { floorAt, abutments: own, maxSpan });
      const si = paved.indexOf(segment);
      if (si >= 0) for (const seed of own) abutments.push({ segment: si, ...seed });
    }
    raiseApproaches(paved, abutments, { centres: areas.areas });
  }
  yield;
  const crossings = resolveTransportCrossings(paved, railwaySegments, { centres: areas.areas, bench });
  if (anyWorks) {
    // Les emprises bâties de toutes les tuiles ne se lisent que pour un tunnel à portée.
    const buildings = out.some((segment) => segment.works.includes(WORK_TUNNEL))
      ? yield* memo.tunnelBuildingsSteps(read, () => collectTunnelBuildingsSteps(source, tiles, frame))
      : null;
    yield;
    resolveTunnelProfiles(out, [...railwaySegments, ...railwayBridges], sampleElevation, { frame, buildings, centres: areas.areas, theme: tunnelTheme });
  }

  return {
    segments: out,
    crossings,
    junctions: junctions.filter((j) => Math.hypot(j.x - here.x, j.z - here.z) <= radius),
    areas,
  };
}

export class RoadNetwork {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.bubble    Instance `TerrainBubble`.
   * @param {{byProfile:Record<string,Object>, junctions:Record<string,Object>}}
   *        options.materials Retour de `createRoadMaterials`.
   */
  constructor({ THREE, scene, bubble, materials, theme = defaultTheme }) {
    this.THREE = THREE;
    this.theme = theme;
    this.scene = scene;
    this.bubble = bubble;
    this.disposed = false;
    this.segments = 0;
    this._anchor = null;
    this._frame = null;
    this._surface = -1;

    this.materials = materials;
    /** @type {Record<string, Object|null>} un maillage par profil rencontré. */
    this.meshes = {};
    /** @type {Record<string, Object|null>} un maillage de carrefours par revêtement. */
    this.junctionMeshes = {};
    /** @type {Object|null} maillage du marquage au sol. */
    this.markingMesh = null;
    /** Traits de marquage posés à la dernière reconstruction. */
    this.markings = 0;
    /** Surfaces de carrefour posées à la dernière reconstruction. */
    this.crossings = 0;
    /** Aires des carrefours (contours, bouches). @type {Object|null} */
    this.junctionAreas = null;
    /** Tronçons de la dernière reconstruction : le mobilier s'y branche pour la même plate-forme. @type {Array<Object>} */
    this.roadSegments = [];
    /** Index spatial des chaussées construites (herbe, recouture des carrefours). @type {RoadIndex|null} */
    this.index = null;
    /** Numéro de la reconstruction publiée : change dès que les chaussées lues changent. */
    this.revision = 0;
    /**
     * Même réseau, mais tablier de pont et tunnel compris — voir
     * `platformPositionAt`. `index` les ignore volontairement (l'herbe pousse
     * sous un viaduc) ; celui-ci les sert précisément pour ça.
     * @type {RoadIndex|null}
     */
    this.elevationIndex = null;
    /** Les seules arêtes portées (`isDeckRow`) : le plafond de ce qui pousse dessous. @type {RoadIndex|null} */
    this.deckIndex = null;
    this.profileConstraints = { constrained: 0 };
    this.transportCrossings = [];
    this.earthworks = null;
    this._graphMemo = new RoadGraphMemo();
    /** Carrefours de la dernière reconstruction (un feu n'a de sens qu'à un carrefour). @type {Array<Object>} */
    this.junctions = [];
  }

  /**
   * Part d'un rectangle sur laquelle le réseau a quelque chose à dire : le
   * disque de `ROAD_RADIUS_M` autour du point où il a été construit. Ce qui
   * sème d'après l'emprise (la végétation) s'en sert pour savoir qu'il en sait
   * maintenant plus qu'à la plantation — voir `knownCoverage`.
   */
  knownCoverageOf(minX, minZ, maxX, maxZ) {
    if (this._frame !== this.bubble?.frame) return 0;
    return knownCoverage(minX, minZ, maxX, maxZ, this._anchor, this._radius());
  }

  /** Rayon des chaussées bâties : le leur, ou la portée du décor si elle est plus courte. */
  _radius() {
    return reachedRadius(ROAD_RADIUS_M, this.bubble);
  }

  /** Vrai si l'observateur s'est assez éloigné pour justifier une reconstruction. */
  needsRebuild(x, z) {
    if (this._frame !== this.bubble?.frame) return true;
    // Une maille de terrain qui s'affine remonte sous une plate-forme dressée à l'ancienne résolution.
    if (this._surface !== this.bubble?.surfaceGeneration) return true;
    if (!this._anchor) return true;
    return Math.hypot(x - this._anchor.x, z - this._anchor.z) >= (this.bubble?.decorStepMeters ?? DECOR_STEP_M);
  }

  /**
   * Reconstruit le réseau depuis les tuiles déjà décodées.
   * @param {Object} source Instance `VectorTileSource`.
   * @param {Array} tiles   Tuiles à parcourir.
   * @param {{x:number,z:number}} here Position locale de l'observateur.
   * @param {Object} [options]
   * @param {Array} [options.railwaySegments] Profils ferroviaires naturels.
   * @param {Array} [options.railwayBridges] Ponts ferroviaires, pour les seuls passages inférieurs.
   * @param {Function} [options.groundKindAt] `(x, z) => rang` de la matière du
   *        sol (`createRoadMaterials().setGround`), zéro si inconnue.
   * @param {Function} [options.waterAt] `(x, z) => booléen`, le point est-il sur l'eau.
   */
  rebuild(...args) { return finishGeneration(this.rebuildSteps(...args)); }

  *rebuildSteps(source, tiles, here, { urban = null, roadUrban = null, railwaySegments = [], railwayBridges = [], groundKindAt = null, waterAt = null } = {}) {
    if (this.disposed || !this.bubble?.frame || !source) return false;

    const { bubble } = this;
    if (this._continuityFrame !== bubble.frame) {
      this._continuity = new RoadContinuity(bubble.frame);
      this._continuityFrame = bubble.frame;
    }
    const worldOrigin = snowOrigin(bubble.frame);
    // Terrain naturel, déblai exclu : la plate-forme décide de l'entaille, elle ne peut pas en dépendre.
    const sampleElevation = (x, z) => bubble.naturalElevationAtLocal(x, z, 0) * bubble.verticalScale;

    // Tout se calcule sur la lecture large ; seul le dessin s'arrête à la portée.
    const shown = this._radius();
    const { segments: collected, junctions, areas, crossings } = yield* collectRoadSegmentsSteps(
      source,
      tiles,
      here,
      bubble.frame,
      sampleElevation,
      shown + lineContext(bubble),
      this.theme.roads,
      { waterAt, urban, roadUrban, continuity: this._continuity, railwaySegments, railwayBridges, bench: bubble.cutBenchM, tunnelTheme: this.theme, memo: this._graphMemo }
    );
    // La marge doit couvrir toute la portée du déblai, raccord compris ;
    // laissée à sa valeur par défaut, l'entaille finirait en marche verticale.
    // Le fond plat est celui que la maille du terrain tient (`cutBenchM`), et
    // non la seule emprise : c'est lui que `terrainBubble` interrogera.
    yield;
    const index = new RoadIndex(collected, { margin: bubble.cutBenchM + ROAD_CUT_BLEND_M });
    yield;
    const terrainIndex = new RoadIndex(collected.filter(segment => segment.paved), { margin: bubble.cutBenchM + ROAD_CUT_BLEND_M });
    yield;
    const earthworks = new TransportEarthworks([...collected.filter(s => s.paved || s.tunnelAccess), ...railwaySegments], {
      bench: bubble.cutBenchM, scale: bubble.verticalScale,
      vaults: collected.flatMap(s => s.tunnelStructures?.filter(t => t.cover) ?? []),
    });
    const finalElevation = (x, z) => {
      const natural = sampleElevation(x, z) / bubble.verticalScale;
      const earth = earthworks.sample(x, z, natural);
      let ground = earth.elevation, over = Infinity;
      const top = earthworks.vaultTopAt(x, z);
      const hit = terrainIndex.query(x, z, bubble.cutBenchM + ROAD_CUT_BLEND_M);
      const deck = hit && terrainIndex.deckAt(hit);
      if (deck != null) {
        const fills = hit.segment.earthFill;
        const share = fills ? fills[hit.row] + (fills[Math.min(fills.length - 1, hit.row + 1)] - fills[hit.row]) * hit.t : 0;
        if (share) ground += (fillElevationAt(ground, deck / bubble.verticalScale, hit.distance, hit.segment.halfWidth, bubble.cutBenchM) - ground) * share;
        ground = cutElevationAt(ground, deck / bubble.verticalScale, hit.distance, hit.segment.halfWidth, bubble.cutBenchM);
        if (deck / bubble.verticalScale >= top) over = ground;
      }
      if (earth.supported) ground = Math.max(ground, earth.elevation);
      ground = Math.max(ground, earthworks.floorAt(x, z, natural, over, top));
      return ground * bubble.verticalScale;
    };
    for (const segment of collected) {
      yield;
      segment.terrainSupport = new Uint8Array(segment.path.length);
      for (let r = 0; r < segment.path.length; r++) {
        if (r % 64 === 0) yield;
        const p = segment.path[r];
        if (segment.paved) {
          segment.terrainSupport[r] = earthworks.sample(p.x, p.z, sampleElevation(p.x, p.z) / bubble.verticalScale).supported ? 1 : 0;
        } else if (!segment.works?.[r] && !(segment.tunnelAccess && Math.abs(segment.platform[r]-segment.crossingBase[r])>.001)) {
          segment.platform[r] = finalElevation(p.x, p.z);
        }
      }
    }
    yield;
    gradeUnpavedNetwork(
      collected.filter((segment) => !segment.paved),
      (x, z) => {
        const hit = terrainIndex.query(x, z, ROAD_CUT_M);
        return !!hit && hit.distance <= hit.segment.halfWidth + ROAD_CUT_M;
      }
    );
    yield;
    // Même marge, tabliers compris : `platformPositionAt` doit pouvoir lire
    // l'altitude d'un pont ou d'un tunnel, ce que `index` refuse par construction.
    for (const segment of collected) segment.terrainPlatform = segment.platform.slice();
    this.profileConstraints = yield* smoothRoadProfilesSteps(collected, { crossings });
    yield;
    yield* areas.updateDecksSteps();
    yield;
    yield* findRoadSupportsSteps(collected, finalElevation, areas);
    // Après les appuis, qui se mesurent sur le sol non remblayé : une portion
    // suspendue garde son tablier, le terrain ne monte pas la rejoindre.
    yield* findEarthFillsSteps(collected);
    const elevationIndex = new RoadIndex(collected, {
      margin: ROAD_CUT_M + ROAD_CUT_BLEND_M,
      includeWorks: true,
    });
    yield;
    const deckIndex = new RoadIndex(collected, { margin: DECK_SHADOW_MARGIN_M, keep: isDeckRow });

    const buffers = {};
    const markingBuffer = createProfileBuffer();
    const paint = srgb(this.theme.roads.markingColor);
    let segments = 0;
    let junctionsDrawn = 0;
    let markings = 0;

    const profiles = this.theme.roads.profiles;
    for (const segment of collected) {
      yield;
      if (!clipToRadius(segment.path, here.x, here.z, shown).length) continue;
      const spec = profiles[segment.profile];
      if (!buffers[segment.profile]) {
        buffers[segment.profile] = createRibbonBuffer({ tips: spec.ragged > 0 });
        if (isTrodden(spec, this.theme.roads)) buffers[segment.profile].ground = [];
      }
      const buffer = buffers[segment.profile];
      const continued = (point) =>
        index.query(point.x, point.z, 0, (other) => other !== segment && !isPaved(profiles[other.profile])) !==
        null;

      // La chaussée et ses marquages continuent dans le tunnel, sauf là où sa
      // galerie n'est pas bâtie ; les dalles de carrefour remplacent une portion du ruban.
      const drawable = drawableRuns(segment.tunnelHidden ?? null, segment.path.length);
      // Un escalier n'a pas de ruban : sa plate-forme continue est redécoupée
      // en marches (`appendSteps`) plutôt que balayée telle quelle.
      const geometryFor = spec.steps ? appendSteps : appendRibbon;
      for (const run of junctionRibbonRuns(segment, areas, drawable)) {
        const whole = isPaved(spec) ? run : unpavedRun(segment, run, continued);
        // Les marches se comptent depuis le pied de l'escalier : il se pose entier.
        for (const ribbon of !whole ? [] : spec.steps ? [whole] : shownRuns(whole, here, shown)) {
          const added = geometryFor(buffer, {
            path: ribbon.path,
            halfWidth: segment.halfWidth,
            sampleElevation: segment.paved ? sampleElevation : finalElevation,
            platform: ribbon.platform,
            lift: roadLiftFor(spec),
            textureLength: ROAD_TEXTURE_LENGTH, // pas au sol constant, quelle que soit la largeur
            tips: ribbon.tips,
            origin: worldOrigin,
          });
          if (added) segments++;
        }
        if (buffer.ground) {
          const { positions, ground } = buffer;
          for (let i = ground.length * 3; i < positions.length; i += 3) {
            ground.push(groundKindAt ? groundKindAt(positions[i], positions[i + 2]) : 0);
          }
        }
        // Le marquage se pose sur la **même** plage que le ruban : il hérite
        // donc de sa découpe aux carrefours sans règle à lui.
        for (const part of shownRuns(run, here, shown)) markings += this._appendMarkings(markingBuffer, segment, part, areas, paint);
      }
    }

    // Les surfaces de carrefour, une fois les plate-formes cousues : chaque
    // sommet tient sa cote des chaussées dont il vient (`updateDecks`). Une
    // surface sans cote (hors de portée) n'est pas posée.
    const junctionBuffers = {};
    for (const area of areas.areas) {
      yield;
      if (!Number.isFinite(area.deck)) continue;
      if (!area.vertices?.some((p) => Math.hypot(p.x - here.x, p.z - here.z) <= shown)) continue;
      // La rive fait le tour de la surface : posée ici, et non dans
      // `_appendMarkings`, qui ne connaît qu'une plage de ruban.
      markings += this._appendJunctionEdges(markingBuffer, area, paint);
      const surface = this._surfaceOf(area.profile);
      if (!junctionBuffers[surface]) junctionBuffers[surface] = createRibbonBuffer();
      const buffer = junctionBuffers[surface];
      const lift = roadLiftFor(this.theme.roads.profiles[area.profile]);
      const piece = junctionSurface(area, lift, {
        textureLength: ROAD_TEXTURE_LENGTH,
        origin: worldOrigin,
        base: buffer.positions.length / 3,
      });
      if (!piece) continue;
      buffer.positions.push(...piece.positions);
      buffer.uvs.push(...piece.uvs);
      buffer.indices.push(...piece.indices);
      junctionsDrawn++;
    }

    this.roadSegments = collected;
    this.junctions = junctions.filter((j) => Math.hypot(j.x - here.x, j.z - here.z) <= shown);
    this.junctionAreas = areas;
    this.index = index;
    this.elevationIndex = elevationIndex;
    this.revision++;
    this.deckIndex = deckIndex;
    this.segments = segments;
    this.crossings = junctionsDrawn;
    this.markings = markings;
    // L'emprise entaillée, c'est la chaussée entière : les rubans et les dalles
    // de carrefour, qui débordent d'eux. La voie ferrée s'y ajoute dans le même
    // appel : un second remettrait toute la bulle proche en reconstruction.
    this.bubble.setRoadCut(cutIndexFor(collected, index, railwaySegments, bubble.cutBenchM + ROAD_CUT_BLEND_M), areas, earthworks);
    this.transportCrossings = crossings;
    this.earthworks = earthworks;
    // Tous les profils sont visités, y compris ceux sans géométrie cette fois : leur ancien maillage doit disparaître.
    for (const profile of ROAD_PROFILE_ORDER) {
      yield* this._applyBufferSteps(profile, buffers[profile] || createRibbonBuffer());
      yield;
    }
    for (const surface of Object.keys(this.materials.junctions || {})) {
      yield* this._applyJunctionBufferSteps(surface, junctionBuffers[surface] || createRibbonBuffer());
      yield;
    }
    yield* this._applyMarkingsSteps(markingBuffer);
    this._anchor = { x: here.x, z: here.z };
    this._frame = this.bubble.frame;
    this._surface = this.bubble.surfaceGeneration;
    return segments > 0;
  }

  /**
   * Le marquage d'une plage dessinable.
   *
   * Deux familles, et rien d'autre :
   *
   *   - les **lignes longitudinales** que le profil de la chaussée porte
   *     (`markingLinesFor`), sur toute la plage. Elles s'arrêtent donc pile où
   *     le ruban s'arrête, bouche de carrefour comprise ;
   *   - la **ligne d'effet** aux bouts qui butent sur un carrefour, et
   *     seulement du côté qui doit céder le passage (`branchYields`). Elle est
   *     posée au-delà de la profondeur réservée à une traversée
   *     (`MOUTH_CROSSING_M`) : c'est l'ordre réel d'un débouché, et c'est ce
   *     qui fait que la voirie peut y poser un passage piétons sans que les
   *     deux se recouvrent.
   *
   * Elle ne couvre que la **moitié droite** de la chaussée : c'est la voie qui
   * arrive, l'autre est celle qui repart. Le côté se déduit du sens dans lequel
   * on aborde le carrefour, donc du bout de la plage concerné.
   *
   * @returns {number} traits posés.
   */
  _appendMarkings(buffer, segment, run, areas, paint) {
    const spec = carriagewayProfile(
      this.theme.roads.profiles[segment.profile],
      segment.oneway?.some((sense) => sense !== 0)
    );
    // Rien de peint sur une chaussée qui ne l'est pas : la terre ne porte pas
    // de marquage, et un chemin d'exploitation n'en a jamais eu.
    if (!spec || !isPaved(spec)) return 0;

    const { path, platform } = run;
    if (!path || path.length < 2) return 0;
    const frames = pathFrames(path);
    const lift = ROAD_LIFT_M + MARKING_LIFT_M;
    let laid = 0;

    for (const line of markingLinesFor(spec, segment.halfWidth)) {
      laid += appendMarkingLine(buffer, {
        path,
        decks: platform,
        frames,
        offset: line.offset,
        dash: line.dash,
        color: paint,
        lift,
        startDistance: segment.startDistance || 0,
      });
    }

    // Le pictogramme que porte la classe, s'il y en a un (aujourd'hui le seul :
    // le vélo d'une piste cyclable — voir l'en-tête de `roadMarkings`).
    if (spec.symbol === 'cycle' && CYCLE_GLYPH.every((polygon) =>
      polygon.every((point) => Math.abs(point.across) <= segment.halfWidth))) {
      laid += appendMarkingSymbols(buffer, {
        path,
        decks: platform,
        frames,
        polygons: CYCLE_GLYPH,
        oneway: segment.oneway,
        onewayPath: segment.path,
        halfWidth: segment.halfWidth,
        color: paint,
        lift,
        startDistance: segment.startDistance || 0,
      });
    }

    // La flèche de sens unique : posée là où la donnée l'affirme (`oneway`),
    // pas là où la classe le permettrait. Une chaussée à double sens, ou dont
    // le sens est resté ambigu d'une tuile à l'autre, n'en reçoit aucune.
    if (spec.directionArrows && DIRECTION_GLYPH.every((polygon) =>
      polygon.every((point) => Math.abs(point.across) <= segment.halfWidth))) {
      laid += appendMarkingArrows(buffer, {
        path,
        decks: platform,
        frames,
        oneway: segment.oneway,
        onewayPath: segment.path,
        forward: DIRECTION_GLYPH,
        backward: DIRECTION_GLYPH_BACK,
        color: paint,
        lift,
        startDistance: segment.startDistance || 0,
      });
    }

    // La demi-largeur peinte exclut l'accotement, qui n'est pas de la chaussée.
    const half = segment.halfWidth - (spec.shoulder || 0);
    if (!(half > 0)) return laid;

    for (const end of [
      { index: run.head, at: path[0].distance, forward: true },
      { index: run.tail, at: path[path.length - 1].distance, forward: false },
    ]) {
      const area = end.index >= 0 ? areas?.areas?.[end.index] : null;
      if (!area || !branchYields(area, segment.halfWidth)) continue;

      // S'éloigner du carrefour, c'est remonter la plage depuis sa tête et la
      // descendre depuis sa queue.
      const sign = end.forward ? 1 : -1;
      const near = sectionAtDistance(path, platform, frames, end.at + sign * MOUTH_CROSSING_M);
      const far = sectionAtDistance(
        path,
        platform,
        frames,
        end.at + sign * (MOUTH_CROSSING_M + MARKING_BAR_M)
      );
      // Plage trop courte pour porter la ligne d'effet à sa place : mieux vaut
      // ne rien peindre que la poser au milieu d'un carrefour.
      if (!near || !far) continue;

      laid += appendMarkingBar(buffer, {
        near,
        far,
        ...approachLane(half, end.forward),
        color: paint,
        lift,
      });
    }

    return laid;
  }

  /**
   * Les lignes de rive que le carrefour prolonge le long de son contour.
   *
   * Un ruban s'arrête à la bouche, et sa rive avec lui : sans ce prolongement,
   * une ligne continue s'interrompt à chaque croisée. Elle est reprise ici sur
   * les morceaux de contour entre deux bouches (`area.edges`), dont les
   * extrémités sont **exactement** les sommets où les rives de ruban
   * s'arrêtent.
   *
   * Une seule condition, et c'est celle du thème : **au moins une** des deux
   * bouches que le morceau relie porte une ligne de rive. Le morceau passe
   * alors du retrait de l'une à celui de l'autre ; une bouche sans ligne prend
   * celui de sa voisine. Un bord sans bouche (un îlot) prend le retrait du
   * profil dominant. Un carrefour dont aucune branche n'est marquée reste nu.
   *
   * Rien d'autre n'est repris au carrefour — ni axe, ni ligne d'effet à égalité
   * de largeur : voir l'en-tête de `roadMarkings`.
   *
   * @returns {number} traits posés.
   */
  _appendJunctionEdges(buffer, area, paint) {
    const profiles = this.theme.roads.profiles;
    const insets = area.mouths.map((mouth) => borderInsetFor(profiles[mouth.profile]));
    const own = borderInsetFor(profiles[area.profile]);

    let laid = 0;
    for (const edge of area.edges || []) {
      let from = edge.from >= 0 ? insets[edge.from] : own;
      let to = edge.to >= 0 ? insets[edge.to] : own;
      if (!Number.isFinite(from)) from = to;
      if (!Number.isFinite(to)) to = from;
      const lengths = [0];
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1];
        const b = edge.points[i];
        lengths.push(lengths[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
      }
      const total = lengths[lengths.length - 1] || 1;
      laid += appendMarkingBorder(buffer, {
        points: edge.points,
        // Mêmes cotes que la surface qu'elle borde, sommet par sommet.
        decks: edge.points.map((point) => (Number.isFinite(point.y) ? point.y : area.deck)),
        insets: lengths.map((length) => from + (to - from) * (length / total)),
        deckAt: (x, z) => junctionDeckAt(area, x, z),
        outward: edge.outward,
        color: paint,
        lift: ROAD_LIFT_M + MARKING_LIFT_M,
      });
    }

    return laid;
  }

  /** Le marquage au sol, en un maillage : une seule matière pour tout le réseau. */
  _applyMarkings(buffer) { return finishGeneration(this._applyMarkingsSteps(buffer)); }

  *_applyMarkingsSteps(buffer) {
    const { THREE } = this;
    const geometry = yield* coloredProfileGeometrySteps(THREE, buffer);
    if (geometry) setBlocksInOrder(geometry);

    if (!geometry) {
      if (this.markingMesh) {
        this.scene.remove(this.markingMesh);
        this.markingMesh.geometry.dispose();
        this.markingMesh = null;
      }
      return;
    }

    if (this.markingMesh) {
      this.markingMesh.geometry.dispose();
      this.markingMesh.geometry = geometry;
      return;
    }

    const mesh = new THREE.Mesh(geometry, this.materials.markings);
    drawVisibleBlocks(THREE, mesh);
    mesh.name = 'road-markings';
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.updateMatrix();
    // Après les rubans **et** après les surfaces de carrefour : le marquage
    // est ce qu'on peint en dernier sur une chaussée revêtue.
    mesh.renderOrder = 1 + ROAD_PROFILE_ORDER.length + 2;
    this.scene.add(mesh);
    this.markingMesh = mesh;
  }

  /** Revêtement d'un profil : celui de sa surface de carrefour. */
  _surfaceOf(profile) {
    const surfaces = this.materials.junctions || {};
    const key = this.theme.roads.profiles[profile]?.surface || 'asphalt';
    return surfaces[key] ? key : 'asphalt';
  }

  /**
   * Les surfaces de carrefour d'un revêtement, en un maillage. Séparé des
   * rubans parce que la matière l'est : un carrefour n'a pas de marquage peint.
   */
  _applyJunctionBuffer(surface, buffer) { return finishGeneration(this._applyJunctionBufferSteps(surface, buffer)); }

  *_applyJunctionBufferSteps(surface, buffer) {
    const { THREE } = this;
    const geometry = yield* ribbonProfileGeometrySteps(THREE, buffer);
    if (geometry) setBlocksInOrder(geometry);
    const existing = this.junctionMeshes[surface];

    if (!geometry) {
      if (existing) {
        this.scene.remove(existing);
        existing.geometry.dispose();
        this.junctionMeshes[surface] = null;
      }
      return;
    }

    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geometry;
      return;
    }

    const mesh = new THREE.Mesh(geometry, this.materials.junctions[surface]);
    drawVisibleBlocks(THREE, mesh);
    mesh.name = `road-junction-${surface}`;
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.updateMatrix();
    // Après tous les rubans : la surface d'un carrefour est ce qui les relie,
    // elle se pose donc par-dessus leurs bouches et non l'inverse. Un
    // carrefour de chemins se dessine avant celui des chaussées bitumées.
    mesh.renderOrder = 1 + ROAD_PROFILE_ORDER.length + (isPaved({ surface }) ? 3 : 1);
    this.scene.add(mesh);
    this.junctionMeshes[surface] = mesh;
  }

  _applyBuffer(profile, buffer) { return finishGeneration(this._applyBufferSteps(profile, buffer)); }

  *_applyBufferSteps(profile, buffer) {
    const { THREE } = this;
    const geometry = yield* ribbonProfileGeometrySteps(THREE, buffer);
    if (geometry) setBlocksInOrder(geometry);
    const existing = this.meshes[profile];

    if (!geometry) {
      if (existing) {
        this.scene.remove(existing);
        existing.geometry.dispose();
        this.meshes[profile] = null;
      }
      return;
    }

    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geometry;
      return;
    }

    const mesh = new THREE.Mesh(geometry, this.materials.byProfile[profile]);
    drawVisibleBlocks(THREE, mesh);
    mesh.name = `road-${profile}`;
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.updateMatrix();
    // Après le terrain, dans l'ordre de la hiérarchie : la voie la plus importante se dessine par-dessus.
    // Un chemin passe avant tout ce qui est revêtu, marquage compris.
    const rank = ROAD_PROFILE_ORDER.length - ROAD_PROFILE_ORDER.indexOf(profile);
    const paved = isPaved(this.theme.roads.profiles[profile]);
    mesh.renderOrder = 1 + rank + (paved ? ROAD_PROFILE_ORDER.length + 2 : 0);
    this.scene.add(mesh);
    this.meshes[profile] = mesh;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.roadSegments = [];
    this.index = null;
    this.elevationIndex = null;
    this.deckIndex = null;
    this.profileConstraints = { constrained: 0 };
    this.transportCrossings = [];
    this.earthworks = null;
    this.junctionAreas = null;
    this.bubble?.setRoadCut?.(null); // sinon un changement d'observateur laisse des tranchées vides
    for (const store of [this.meshes, this.junctionMeshes]) {
      for (const key of Object.keys(store)) {
        const mesh = store[key];
        if (!mesh) continue;
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        store[key] = null;
      }
    }
    if (this.markingMesh) {
      this.scene.remove(this.markingMesh);
      this.markingMesh.geometry.dispose();
      this.markingMesh = null;
    }
  }
}
