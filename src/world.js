/*
 * world — la porte d'entrée du générateur. `createWorld` monte ensemble le
 * champ d'altitude, le `WorldComposer` et — si demandé — le ciel, une fois
 * pour toutes.
 *
 * Ne crée jamais le renderer, la scène, la caméra ni une boucle de rendu, et
 * ne décide pas de la position de l'observateur : c'est l'application qui
 * possède la scène et mène le temps. `createWorld` est un raccourci ; monter
 * `WorldComposer` directement reste possible.
 *
 * Cinq verbes : setCenter, refresh, advance, updateSky (seulement si un ciel
 * a été demandé), dispose. Plus un sixième, à part : `crossFauna`, qui ne
 * construit ni n'avance rien — il déclenche un événement (voir
 * `WorldComposer.crossFauna`). `cheer` est son pendant au bord de la route,
 * `perchSwallows` sur la ligne aérienne, `raiseStarlings` à la lisière d'un bois,
 * `launchFireworks` dans le ciel.
 *
 * `roadPositionAt`, `roadSnapAt`, `roadLaneAt` et `roadsideAt` ne sont ni l'un
 * ni l'autre : des questions, pas des actions — à quelle altitude passe la
 * chaussée sous ce point (remblai, pont) plutôt que le terrain nu que suit déjà
 * `bubble.toScenePosition`, où est son axe pour qui doit y rester, quelle
 * largeur on y a pour se ranger, et où est son bord pour qui pose un objet à
 * côté.
 */

import { ElevationField } from './core/elevationField.js';
import { WorldComposer, WORLD_ATTRIBUTION, FAUNA_CROSS_AHEAD_M } from './worldComposer.js';
import {
  platformPositionAt,
  platformLaneAt,
  platformSideAt,
  platformSnapAt,
  ROAD_SNAP_RADIUS_M,
} from './layers/roadNetwork.js';
import { tunnelAt } from './layers/transportTunnels.js';
import {
  SceneEnvironment,
  SKY_RADIUS,
  SKY_LAYER,
  SHADOW_LEAD_M,
  skyPaletteFor,
} from './environment/sceneEnvironment.js';
import { tileSizeMeters, lngLatToTile } from './core/tileMath.js';
import { FAR_DEM_ZOOM_DROP } from './terrain/farRelief.js';
import { resolveTheme } from './themes/theme.js';
import { defaultTheme } from './themes/default.js';

/**
 * Réglages de la bulle. Zoom 15 : assez fin pour le relief à hauteur d'homme,
 * assez large pour qu'un bloc de 3×3 tuiles couvre plus loin que le brouillard.
 * La finesse de maille décroît par anneau (détail au centre, silhouette autour).
 * Les anneaux entaillés font exception et gardent la maille fine : c'est le plus
 * grossier d'entre eux qui fixe la largeur du fond plat du déblai
 * (`roadCut.cutBenchAt`), et un fond plat large se lit comme une terrasse.
 *
 * `farBlockSize` est le côté, en tuiles, du relief lointain (`farRelief.js`) :
 * il ne se monte qu'en pays de relief, et le brouillard s'écarte alors au-delà
 * de son bord (`FAR_FOG_REACH`), sauf si l'application a fixé `sky.fogRadius`.
 * Zéro le retire.
 */
export const DEFAULT_VIEW = {
  zoom: 15,
  blockSize: 3,
  farBlockSize: 31,
  segmentsByRing: [192, 192, 48],
  maxAnisotropy: 4,
};

/**
 * Rayon du brouillard en pays de relief, en part du demi-côté du relief
 * lointain. Au-delà de 1 : un sommet au bord de la nappe se lit encore, le
 * brouillard n'effaçant presque tout qu'à son propre rayon.
 */
const FAR_FOG_REACH = 1.6;

/** Temps que met le brouillard à rejoindre le rayon que le relief lointain lui donne, en secondes. */
const FOG_FOLLOW_S = 1.5;

/** Jeu sous le plancher d'une voûte dans lequel la chaussée lue est encore celle qu'elle abrite. */
const TUNNEL_FLOOR_MATCH_M = 1;

/**
 * Zoom des tuiles du MNT, distinct de celui de la bulle : c'est le zoom
 * maximal que sert la source qui le décide, pas la finesse de la maille.
 * Au 13, une tuile Mapterhorn de 512 fait 6,7 m par pixel : la densité d'une
 * tuile de 256 au 14, donc la même mémoire et les mêmes déchets de décodage,
 * pour quatre fois moins de tuiles à demander. Le relief de sol nu tient à
 * cette finesse ; au 14, il pèserait quatre fois plus pour des détails que la
 * maille ne rend pas.
 *
 * Une autre source se règle par `elevation.zoom` ; la bulle s'y adapte.
 */
export const DEFAULT_ELEVATION_ZOOM = 13;

/** Niveaux de détail d'une image (`detail.level`), du plus complet au plus économe. */
export const DETAIL_LEVELS = ['full', 'light'];

/**
 * Monte un paysage dans une scène three.js existante.
 *
 * @param {Object} options
 * @param {Object} options.THREE  Le module three de l'application (jamais importé ici).
 * @param {Object} options.scene  La scène qui recevra le décor.
 * @param {ElevationField|{zoom?: number, url?: string, encoding?: string, fallback?: Object|null, maxTiles?: number}} [options.elevation]
 *        Relief. Un objet de réglages monte un `ElevationField` par défaut
 *        (Mapterhorn, repli sur Terrarium d'AWS, au `DEFAULT_ELEVATION_ZOOM`).
 *        Une instance déjà construite est utilisée telle quelle et n'est pas
 *        libérée par `dispose()`.
 * @param {{tiles: string[], maxZoom?: number, fetchTile?: Function}|null} [options.vector]
 *        Tuiles vectorielles OpenMapTiles. Absentes, le décor se réduit au relief nu.
 * @param {Object} [options.view] Voir `DEFAULT_VIEW`.
 * @param {number} [options.reach] Portée du monde, en mètres : la seule option
 *        qui restreint ce qui est bâti. Tout s'y borne autour de l'observateur —
 *        tuiles de terrain et vectorielles, carte du sol, arbres, et le rayon de
 *        chaque couche (jamais au-delà du sien) — et la suit quand il avance. Le
 *        relief lointain n'est à l'image que sans portée, et le brouillard reste
 *        à l'application (`sky.fogRadius`, `environment.setFogRadius`). Absente, la
 *        bulle entière. Elle se change en cours de route : voir `World.setReach`.
 * @param {Object} [options.detail] `budget` est la longueur
 *        de murs bâtis, en mètres, que le détail s'autorise autour de l'observateur
 *        (`DETAIL_WALL_BUDGET_M` par défaut) : en ville le rayon des couches se
 *        resserre jusqu'à le tenir, jamais sous 300 m, et la relève se rapproche
 *        d'autant ; `Infinity` garde partout tout le détail. `radius` borne en
 *        outre, partout, les objets (voirie, bâti, mobilier, arbres) à ce rayon,
 *        en mètres : contrairement à `reach`, le terrain, la carte du sol et le
 *        relief lointain gardent toute la bulle. La relève se rapproche d'autant.
 *        `level` règle le coût d'une image : `'full'` (le défaut) ou `'light'`,
 *        pour un appareil sur batterie. `'light'` simplifie les arbres plus tôt
 *        (`VEGETATION_DETAIL_LIGHT_M`), éteint le sous-étage plus près
 *        (`UNDERSTORY_LIGHT_M`) et ne calcule que trois octaves des nuages
 *        (`CLOUD_OCTAVES_LIGHT`) ; ce qui est semé et posé ne change pas, et un
 *        sous-étage plus clair est un sous-ensemble du complet.
 * @param {Object|null} [options.theme] Direction artistique — tranches
 *        entières qui remplacent celles de `defaultTheme`, voir `resolveTheme`.
 * @param {Object|null} [options.sky] Ciel, soleil et brouillard. `null` (le
 *        défaut) n'en pose aucun. Sinon `{ Sky }` est obligatoire : la classe
 *        `three/examples/jsm/objects/Sky.js`.
 * @param {Object} [options.sky.Sky]
 * @param {{fog: string, nightZenith: string, nightHorizon: string}} [options.sky.palette]
 * @param {number} [options.sky.fogRadius] Défaut : le demi-côté de la bulle, que
 *        le relief lointain écarte en pays de relief. Fixé, il ne bouge plus.
 * @param {number} [options.sky.shadowMapSize]
 * @param {number} [options.sky.toneMappingExposure] Celle du renderer. Défaut : `TONE_MAPPING.exposure`
 *        (`applyToneMapping` règle le renderer sur les mêmes valeurs).
 * @param {number} [options.sky.toneMappingSaturation] Idem, pour la saturation.
 * @param {Object} [options.sky.weather] Temps qu'il fait au montage (voir
 *        `environment/weather.js`) — un état, repassé à `updateSky`, pas une direction artistique.
 * @param {number} [options.sky.cloudCoverage] Raccourci sur `weather.cloudCover`.
 * @param {number} [options.sky.cloudDensity] Raccourci sur `weather.cloudDensity`.
 * @param {number} [options.sky.latitude] Latitude pour le rayon de brouillard par défaut. Défaut : 45.
 * @returns {World}
 */
export function createWorld({
  THREE,
  scene,
  elevation = {},
  vector = null,
  view = {},
  reach = null,
  detail = null,
  theme = null,
  sky = null,
}) {
  if (!THREE) throw new Error('createWorld: THREE manquant');
  if (!scene) throw new Error('createWorld: scene manquante');
  // Contrôlé avant toute allocation, pour ne pas laisser un compositeur non libéré.
  if (detail?.level != null && !DETAIL_LEVELS.includes(detail.level)) {
    throw new Error(`createWorld: detail.level inconnu (${detail.level}) — ${DETAIL_LEVELS.join(' ou ')}`);
  }
  if (sky && !sky.Sky) {
    throw new Error('createWorld: sky.Sky manquant (three/examples/jsm/objects/Sky.js)');
  }

  const settings = { ...DEFAULT_VIEW, ...view };
  const resolved = resolveTheme(theme);

  const ownsElevation = !(elevation instanceof ElevationField);
  const field = ownsElevation
    ? new ElevationField({ zoom: DEFAULT_ELEVATION_ZOOM, ...elevation })
    : elevation;

  const composer = new WorldComposer({
    THREE,
    scene,
    elevation: field,
    zoom: settings.zoom,
    blockSize: settings.blockSize,
    segmentsByRing: settings.segmentsByRing,
    vectorConfig: vector,
    maxAnisotropy: settings.maxAnisotropy,
    theme: resolved,
    reach: Number.isFinite(reach) && reach > 0 ? reach : Infinity,
    detail: detail || {},
    far: settings.farBlockSize > settings.blockSize
      ? {
          elevation: field.atZoom(Math.min(field.zoom, Math.max(0, settings.zoom - FAR_DEM_ZOOM_DROP))),
          blockSize: settings.farBlockSize,
        }
      : null,
  });

  let environment = null;
  if (sky) {
    const latitude = Number.isFinite(sky.latitude) ? sky.latitude : 45;
    environment = new SceneEnvironment({
      THREE,
      Sky: sky.Sky,
      scene,
      fogRadius: sky.fogRadius ?? (settings.blockSize / 2) * tileSizeMeters(settings.zoom, latitude),
      shadowMapSize: sky.shadowMapSize,
      toneMappingExposure: sky.toneMappingExposure,
      toneMappingSaturation: sky.toneMappingSaturation,
      cloudCoverage: sky.cloudCoverage,
      cloudDensity: sky.cloudDensity,
      weather: sky.weather,
      palette: sky.palette || resolved.sky,
      // Teinte du feuillage du thème courant, pas inventée par l'environnement.
      debrisTint: resolved.furniture.colors.leaf,
      leaves: resolved.leaves,
      level: detail?.level,
    });
  }

  return new World({
    composer,
    environment,
    elevation: field,
    ownsElevation,
    theme: resolved,
    // Le pays n'a le droit de teinter l'air que si l'application n'a pas
    // choisi sa propre palette : entre le pays et l'auteur, c'est l'auteur.
    skyFollowsRegion: !sky?.palette,
    fogFollowsFar: !Number.isFinite(sky?.fogRadius),
  });
}

/**
 * Le paysage monté. Une façade : ce qui a besoin d'aller plus loin passe par
 * `composer`, `bubble` ou `environment`, qui ne sont pas cachés.
 */
export class World {
  constructor({
    composer,
    environment,
    elevation,
    ownsElevation,
    theme = defaultTheme,
    skyFollowsRegion = true,
    fogFollowsFar = true,
  }) {
    this.composer = composer;
    /** Rayon de brouillard de la bulle seule : celui d'où le relief lointain l'écarte. */
    this._nearFogRadius = fogFollowsFar ? environment?.fogRadius ?? null : null;
    this._skyFollowsRegion = skyFollowsRegion;
    /** Matrice pour laquelle `_skyPalette` a été composée. */
    this._skyMatrix = undefined;
    this._skyPalette = null;
    /** Le thème résolu de ce monde. En lecture seule : il est gelé. */
    this.theme = theme;
    this.environment = environment;
    this.elevation = elevation;
    this._ownsElevation = ownsElevation;
    this.attribution = WORLD_ATTRIBUTION;
    this.disposed = false;
  }

  /** Repère local de la bulle, ou `null` avant le premier centrage. */
  get frame() {
    return this.composer.frame;
  }

  /** Vrai tant que le décor se construit ou s'achève image par image — voir `WorldComposer.settling`. */
  get settling() {
    return this.composer.settling;
  }

  /** La bulle de terrain : altitudes du sol, conversion lng/lat ↔ scène. */
  get bubble() {
    return this.composer.bubble;
  }

  /**
   * Numéro des chaussées publiées : change à chaque reconstruction du réseau.
   * Qui garde ce qu'il a lu par `roadLaneAt` (une trajectoire calculée sans
   * chaussée) ne le relit que s'il a changé.
   */
  get roadRevision() {
    return this.composer.roads.revision;
  }

  /** Carte d'occupation du sol, lue par l'étiquetage des cultures. */
  get groundClass() {
    return this.composer.groundClass;
  }

  /**
   * Position de scène au point `(lng, lat)`, sur la plate-forme de la
   * chaussée qui y passe — remblai et pont compris — ou sur le terrain nu
   * ailleurs. `heightAboveGround` a le même sens que pour
   * `bubble.toScenePosition`, dont c'est le pendant conscient de la route :
   * celui-là suit toujours le terrain, y compris sous un viaduc ou sur un
   * pont, puisqu'il ne connaît pas les chaussées.
   *
   * À un croisement en dénivelé, deux chaussées peuvent recouvrir le même
   * point en plan. `aheadLng`/`aheadLat` — un point à quelques mètres, dans
   * le sens du déplacement — départage en faveur de celle dont le tracé va
   * dans cette direction : l'autre est celle qu'on franchit, pas celle qu'on
   * suit. Parmi les autres, ou sans eux, celle sur laquelle le point est le
   * plus avant l'emporte ; sur un carrefour, c'est la dalle qui répond.
   *
   * Un pont qui franchit une route en biais, elle aussi « devant » : `y`,
   * l'altitude de scène du mobile (la réponse de l'image précédente,
   * `heightAboveGround` compris), garde la chaussée de son étage. Voir
   * `platformPositionAt`.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {number} [heightAboveGround]
   * @param {{aheadLng?: number, aheadLat?: number, y?: number}} [options]
   * @returns {{x:number, y:number, z:number}}
   */
  roadPositionAt(lng, lat, heightAboveGround = 0, { aheadLng, aheadLat, y } = {}) {
    const bubble = this.composer.bubble;
    if (!bubble?.frame) return { x: 0, y: heightAboveGround, z: 0 };

    const here = bubble.frame.toLocal(lng, lat);
    let ahead = null;
    if (aheadLng != null && aheadLat != null) {
      const there = bubble.frame.toLocal(aheadLng, aheadLat);
      ahead = { x: there.x - here.x, z: there.z - here.z };
    }

    const level = y != null && Number.isFinite(y) ? y - heightAboveGround : null;
    const deck = platformPositionAt(this.composer.roads, here.x, here.z, ahead, undefined, level);
    if (deck == null) {
      const tile = lngLatToTile(lng, lat, bubble.zoom);
      const near = [...(bubble.tiles?.values() || [])].some(t => t.mesh && t.x === Math.floor(tile.x) && t.y === Math.floor(tile.y));
      if (!near) {
        const far = this.composer.far?.positionAt(here.x, here.z, heightAboveGround);
        if (far) return far;
      }
      return bubble.toScenePosition(lng, lat, heightAboveGround);
    }
    return { x: here.x, y: deck + heightAboveGround, z: here.z };
  }

  /**
   * Point de l'axe de la chaussée rendue le plus proche d'une position — ce
   * qu'il faut à un mobile qui suit sa propre polyligne et doit malgré tout
   * rester sur le bitume. Voir `platformSnapAt` : les deux tracés ne coupent
   * pas les virages de la même façon.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {Object} [options]
   * @param {number} [options.aheadLng] Point visé, pour écarter la transversale
   *        d'un carrefour au profit de la chaussée qu'on suit.
   * @param {number} [options.aheadLat]
   * @param {number} [options.radius] Portée de la recherche, en mètres.
   * @returns {{lng:number, lat:number, distanceM:number}|null} `null` hors de
   *          portée de toute chaussée — au consommateur de garder son tracé.
   */
  roadSnapAt(lng, lat, { aheadLng, aheadLat, radius = ROAD_SNAP_RADIUS_M } = {}) {
    const bubble = this.composer.bubble;
    if (!bubble?.frame) return null;

    const here = bubble.frame.toLocal(lng, lat);
    let ahead = null;
    if (aheadLng != null && aheadLat != null) {
      const there = bubble.frame.toLocal(aheadLng, aheadLat);
      ahead = { x: there.x - here.x, z: there.z - here.z };
    }

    const hit = platformSnapAt(this.composer.roads, here.x, here.z, ahead, radius);
    if (!hit) return null;
    const at = bubble.frame.toLngLat(hit.x, hit.z);
    return { lng: at.lng, lat: at.lat, distanceM: hit.distance };
  }

  /**
   * Point du bord de la chaussée la plus proche, en unités de scène, avec
   * l'orientation de la route — de quoi poser un objet de l'application à côté
   * de la route, tourné vers elle. Voir `platformSideAt` pour `side` et
   * `offset`. L'altitude est celle de la plate-forme si le point y tombe
   * encore (remblai, pont), celle du terrain sinon.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {Object} [options]
   * @param {number} [options.side] `1` à droite du sens de marche, `-1` à
   *        gauche, `0` (défaut) du côté où se trouve le point demandé.
   * @param {number} [options.offset] Mètres au-delà du bord de la chaussée.
   * @param {number} [options.heightAboveGround]
   * @param {number} [options.aheadLng] Point visé : fixe le sens de marche.
   * @param {number} [options.aheadLat]
   * @param {number} [options.radius] Portée de la recherche, en mètres.
   * @returns {{x:number, y:number, z:number, tangent:{x:number, z:number},
   *            normal:{x:number, z:number}, halfWidth:number, profile:string,
   *            distanceM:number}|null} `normal` va de la route vers le point.
   *          `null` hors de portée de toute chaussée.
   */
  roadsideAt(
    lng,
    lat,
    { side = 0, offset = 0, heightAboveGround = 0, aheadLng, aheadLat, radius = ROAD_SNAP_RADIUS_M } = {}
  ) {
    const bubble = this.composer.bubble;
    if (!bubble?.frame) return null;

    const here = bubble.frame.toLocal(lng, lat);
    let ahead = null;
    if (aheadLng != null && aheadLat != null) {
      const there = bubble.frame.toLocal(aheadLng, aheadLat);
      ahead = { x: there.x - here.x, z: there.z - here.z };
    }

    const roads = this.composer.roads;
    const edge = platformSideAt(roads, here.x, here.z, { side, offset, ahead, radius });
    if (!edge) return null;
    const deck = platformPositionAt(roads, edge.x, edge.z, edge.tangent);
    const ground = deck ?? this.composer.groundElevationAt(edge.x, edge.z);
    return {
      x: edge.x,
      y: ground + heightAboveGround,
      z: edge.z,
      tangent: edge.tangent,
      normal: edge.normal,
      halfWidth: edge.halfWidth,
      profile: edge.profile,
      distanceM: edge.distance,
    };
  }

  /**
   * Section en travers de la chaussée la plus proche : demi-largeur roulable,
   * largeur de la voie, marquage d'axe, sens unique, et les plages de sa voie
   * et de celle d'en face comptées depuis le point demandé — de quoi ranger un
   * mobile sur sa voie sans déborder de la route. Voir `platformLaneAt`.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {Object} [options]
   * @param {number} [options.aheadLng] Point visé : fixe le sens de marche.
   * @param {number} [options.aheadLat]
   * @param {number} [options.radius] Portée de la recherche, en mètres.
   * @returns {{axis:{lng:number, lat:number}, offsetM:number, distance:number,
   *            halfWidth:number, usable:number, carriagewayWidth:number,
   *            laneWidth:number, divided:boolean, oneway:number,
   *            paved:boolean, own:{inner:number, outer:number},
   *            opposite:{inner:number, outer:number}|null,
   *            profile:string}|null} Écarts en mètres, positifs à droite du
   *          sens de marche. `null` hors de portée de toute chaussée.
   */
  roadLaneAt(lng, lat, { aheadLng, aheadLat, radius = ROAD_SNAP_RADIUS_M } = {}) {
    const bubble = this.composer.bubble;
    if (!bubble?.frame) return null;

    const here = bubble.frame.toLocal(lng, lat);
    let ahead = null;
    if (aheadLng != null && aheadLat != null) {
      const there = bubble.frame.toLocal(aheadLng, aheadLat);
      ahead = { x: there.x - here.x, z: there.z - here.z };
    }

    const lane = platformLaneAt(this.composer.roads, here.x, here.z, { ahead, radius });
    if (!lane) return null;
    return {
      axis: bubble.frame.toLngLat(lane.axis.x, lane.axis.z),
      offsetM: lane.offset,
      distance: lane.distance,
      halfWidth: lane.halfWidth,
      usable: lane.usable,
      carriagewayWidth: lane.carriagewayWidth,
      laneWidth: lane.laneWidth,
      divided: lane.divided,
      oneway: lane.oneway,
      paved: lane.paved,
      own: lane.own,
      opposite: lane.opposite,
      profile: lane.profile,
    };
  }


  /**
   * Tables de terrasse posées à moins de `radius` mètres de `(lng, lat)` —
   * restaurant, bar ou café —, de la plus proche à la plus lointaine. De quoi
   * attabler un personnage de l'application : chaque table vient avec ses
   * chaises (centre de l'assise) et la normale sortante de la façade qui la
   * porte. Positions de scène ; `[]` tant que le bâti n'a pas été construit
   * dans le repère courant.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {number} [radius]
   * @returns {Array<{x:number, y:number, z:number, top:number, distanceM:number,
   *          facing:{x:number, z:number}, kind:string,
   *          chairs:Array<{x:number, y:number, z:number}>}>}
   */
  terracesNear(lng, lat, radius = 40) {
    const buildings = this.composer.buildings;
    const frame = this.composer.bubble?.frame;
    if (!frame || !buildings?.terraces?.length || buildings._frame !== frame) return [];
    const here = frame.toLocal(lng, lat);
    const found = [];
    for (const table of buildings.terraces) {
      const distanceM = Math.hypot(table.x - here.x, table.z - here.z);
      if (distanceM <= radius) found.push({ ...table, distanceM });
    }
    return found.sort((p, q) => p.distanceM - q.distanceM);
  }

  /**
   * Repères bâtis à moins de `radius` mètres de `(lng, lat)` — château,
   * église, mosquée, rempart, ou bâtiment très haut (`kind: 'tall'`) —, du
   * plus proche au plus lointain : de quoi tourner une caméra vers ce qui
   * signe le lieu. `(x, y, z)` : centre de l'emprise au pied, `top` : faîte,
   * `size` : plus grande demi-portée de l'emprise. Positions de scène ; `[]`
   * tant que le bâti n'a pas été construit dans le repère courant.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {number} [radius]
   * @returns {Array<{x:number, y:number, z:number, top:number, size:number,
   *          kind:string, name:string|null, distanceM:number}>}
   */
  landmarksNear(lng, lat, radius = 300) {
    const buildings = this.composer.buildings;
    const frame = this.composer.bubble?.frame;
    if (!frame || !buildings?.landmarks?.length || buildings._frame !== frame) return [];
    const here = frame.toLocal(lng, lat);
    const found = [];
    for (const landmark of buildings.landmarks) {
      const distanceM = Math.hypot(landmark.x - here.x, landmark.z - here.z);
      if (distanceM <= radius) found.push({ ...landmark, distanceM });
    }
    return found.sort((p, q) => p.distanceM - q.distanceM);
  }

  /**
   * Volcans actifs à l'image (`core/volcanoes.js`) à moins de `radius` mètres
   * de `(lng, lat)`, du plus proche au plus lointain, au format des repères
   * (`landmarksNear`, `kind: 'volcano'`) : `(x, y, z)` est le cratère retrouvé
   * dans le relief, `top` = `y`. Ils se voient de loin : la portée par défaut
   * est celle de la nappe lointaine, pas de la bulle. `[]` sans nappe
   * lointaine ou tant qu'elle n'est pas montée dans le repère courant.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {number} [radius]
   * @returns {Array<{x:number, y:number, z:number, top:number, size:number,
   *          kind:'volcano', name:string, id:string, distanceM:number}>}
   */
  volcanoesNear(lng, lat, radius = 20000) {
    const volcanoes = this.composer.volcanoes;
    const frame = this.composer.bubble?.frame;
    if (!frame || !volcanoes?.sites?.length || volcanoes.frame !== frame) return [];
    const here = frame.toLocal(lng, lat);
    const found = [];
    for (const site of volcanoes.sites) {
      const distanceM = Math.hypot(site.x - here.x, site.z - here.z);
      if (distanceM <= radius) {
        found.push({ x: site.x, y: site.h, z: site.z, top: site.h, size: 0, kind: 'volcano', name: site.name, id: site.id, distanceM });
      }
    }
    return found.sort((p, q) => p.distanceM - q.distanceM);
  }

  /**
   * Points d'eau posés à moins de `radius` mètres de `(lng, lat)` — fontaines
   * (`fountain`, `fountainWallace`) et robinets de cimetière (`cemeteryTap`) —,
   * du plus proche au plus lointain : de quoi conduire un personnage de
   * l'application à son bord. `radiusM` est le rayon du bord, depuis le centre
   * (ils sont de révolution : aucun côté n'est « devant »). Positions de
   * scène ; `[]` tant que le mobilier n'a pas été construit dans le repère
   * courant.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {number} [radius]
   * @returns {Array<{x:number, y:number, z:number, kind:string,
   *          radiusM:number, distanceM:number}>}
   */
  fountainsNear(lng, lat, radius = 40) {
    const furniture = this.composer.furniture;
    const frame = this.composer.bubble?.frame;
    if (!frame || !furniture?.fountains?.length || furniture._frame !== frame) return [];
    const here = frame.toLocal(lng, lat);
    const found = [];
    for (const fountain of furniture.fountains) {
      const distanceM = Math.hypot(fountain.x - here.x, fountain.z - here.z);
      if (distanceM <= radius) found.push({ ...fountain, distanceM });
    }
    return found.sort((p, q) => p.distanceM - q.distanceM);
  }

  /**
   * Points d'eau que l'application connaît et que les tuiles ignorent : la
   * couche `poi` ne garde qu'une petite part des fontaines d'OSM. Chacun est
   * posé comme une fontaine des tuiles (style selon le lieu, écarté de la
   * chaussée), sauf si l'une d'elles est déjà à quelques mètres ; il compte
   * ensuite pour `fountainsNear`. Pris en compte tout de suite si le mobilier
   * est bâti, sinon à sa construction, et repris à chaque reconstruction. La
   * liste remplace la précédente ; `[]` les retire.
   *
   * @param {Array<{lng:number, lat:number}>} points
   * @returns {boolean} vrai si la liste a changé.
   */
  setExtraFountains(points) {
    return this.composer.furniture?.setExtraFountains?.(points) ?? false;
  }

  /**
   * Devanture de commerce la plus proche de `(lng, lat)`, à moins de `radius`
   * mètres : le point du pied de son mur le plus proche, la normale sortante
   * (vers la rue) et la direction du pan. De quoi adosser un objet de
   * l'application au mur d'une boutique. `null` sans devanture à portée ou
   * tant que le bâti n'a pas été construit dans le repère courant.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {number} [radius]
   * @returns {{x:number, y:number, z:number, facing:{x:number, z:number},
   *          tangent:{x:number, z:number}, length:number, along:number,
   *          kind:string|null, distanceM:number,
   *          windows:Array<{x:number, y:number, z:number, level:number}>}|null}
   *          `along` situe le point sur le pan, depuis son début ; `length`
   *          est celle du pan ; `windows`, le centre de ses fenêtres.
   */
  shopfrontNear(lng, lat, radius = 40) {
    const buildings = this.composer.buildings;
    const frame = this.composer.bubble?.frame;
    if (!frame || !buildings?.shopfronts?.length || buildings._frame !== frame) return null;
    const here = frame.toLocal(lng, lat);
    let best = null;
    for (const front of buildings.shopfronts) {
      const dx = front.b.x - front.a.x;
      const dz = front.b.z - front.a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-6) continue;
      const tx = dx / length;
      const tz = dz / length;
      const along = Math.min(length, Math.max(0, (here.x - front.a.x) * tx + (here.z - front.a.z) * tz));
      const x = front.a.x + tx * along;
      const z = front.a.z + tz * along;
      const distanceM = Math.hypot(here.x - x, here.z - z);
      if (distanceM > radius || (best && distanceM >= best.distanceM)) continue;
      best = { x, y: front.y, z, facing: front.facing, tangent: { x: tx, z: tz }, length, along, kind: front.kind, distanceM, windows: front.windows ?? [] };
    }
    return best;
  }

  /** Couleur de fond à donner au renderer, ou `null` sans ciel. */
  get clearColor() {
    return this.environment ? this.environment.clearColor : null;
  }

  /** Déplace la bulle de terrain. @returns {Promise<boolean>} vrai si elle a bougé. */
  setCenter(lng, lat) {
    return this.composer.setCenter(lng, lat);
  }

  /**
   * Branche les tuiles vectorielles d'un monde monté sans elles — typiquement
   * pour montrer le ciel avant que leur source soit connue. Sans effet si une
   * source est déjà branchée. Le prochain `refresh` doit être forcé.
   *
   * @param {{tiles: string[], maxZoom?: number}} vector
   * @returns {boolean} vrai si la source a été branchée.
   */
  setVector(vector) {
    return this.composer.setVectorConfig(vector);
  }

  /**
   * Impose une région au décor, ou rend la main à la géographie (`null`). Voir
   * `WorldComposer.setRegion` : le décor cesse alors de suivre le lieu, ce qui
   * est le seul moyen de comparer deux pays sur le même terrain. Le prochain
   * `refresh` doit être forcé.
   *
   * @param {string|null} id Un identifiant de `REGIONS`.
   * @returns {boolean} vrai si l'intention a changé.
   */
  setRegion(id) {
    return this.composer.setRegion(id);
  }

  /**
   * Remplace un seul mot de la région en vigueur, ou la rend entière
   * (`null`). Voir `WorldComposer.setRegionWord`. Le prochain `refresh` doit
   * être forcé.
   *
   * @param {string|null} field Un champ de `VOCABULARIES` (`matrix`, `stone`…).
   * @param {string} [value] Un mot de ce champ.
   * @returns {boolean} vrai si l'intention a changé.
   */
  setRegionWord(field, value) {
    return this.composer.setRegionWord(field, value);
  }

  /**
   * La région sous laquelle le décor est peint, pour l'afficher : son
   * identifiant, son nom et son biome (le mot `matrix`, vocabulaire fermé de
   * `core/regionInterpretation.js`). `null` hors de toute région, ou avant le
   * premier `refresh`.
   *
   * @returns {{id:string, name:string, biome:string|null}|null}
   */
  get place() {
    const region = this.composer.landscape?.region;
    if (!region) return null;
    return { id: region.id, name: region.name, biome: region.matrix ?? null };
  }

  /** Suspend la construction aux checkpoints, sans abandonner les couches en cours. */
  setGenerationPaused(paused) { this.composer.generation.setPaused(paused); }

  get generationPaused() { return this.composer.generation.paused; }

  /** Instant (`performance.now()`) de la dernière étape de génération : les images d'avant ont pu l'attendre. */
  get lastGenerationAt() { return this.composer.generation.lastWorkAt; }

  /** Active les mesures CPU par couche ; le rendu GPU reste à mesurer par le renderer. */
  setProfiling(enabled = true) { this.composer.metrics.enabled = enabled; }

  get generationStats() { return this.composer.metrics.snapshot(); }

  resetGenerationStats() { this.composer.metrics.reset(); }

  /** Refait le décor vectoriel autour d'un point. @returns {Promise<boolean>} */
  refresh(lng, lat, options) {
    return this.composer.refresh(lng, lat, options);
  }

  /**
   * Portée du monde, en mètres ; `null` : la bulle entière. Prend effet au
   * prochain `refresh` ou `mountAt`.
   *
   * Une seule option pour tous les mondes restreints : une scène fixe (petite
   * portée, montée une fois), un observateur suivi de près (petite portée,
   * recentrée comme une bulle), ou le proche d'abord — monter avec une portée
   * courte pour une première image rapide, puis `setReach(null)` et `refresh` :
   * le reste se bâtit pendant qu'on rend.
   *
   * @param {number|null} reach
   * @returns {boolean} vrai si la portée a changé.
   */
  setReach(reach) {
    return this.composer.setReach(reach);
  }

  /** Portée du monde, en mètres ; `Infinity` sans portée. */
  get reach() {
    return this.composer.bubble.reachMeters;
  }

  /**
   * Lance, sans attendre, la compilation des shaders de ce que montre la
   * scène. Le premier appel y joint ceux que tout lieu porte : juste après
   * `createWorld`, renderer réglé (ombres, ton, espace de couleur), le GPU
   * compile pendant les téléchargements. À rappeler pendant le montage, à
   * mesure que les maillages paraissent. L'image n'en dépend pas.
   *
   * @param {Object} renderer Le `WebGLRenderer` de l'application.
   * @param {Object} camera
   * @param {{hidden?:boolean}} [options] `hidden` : avec ce que la scène cache
   *        encore (nuit, pluie, tracteurs…), pour qu'il paraisse sans à-coup ;
   *        après la première image, qu'il retarderait.
   */
  warmShaders(renderer, camera, options) {
    this.composer.warmShaders(renderer, camera, options);
  }

  /**
   * Se résout quand les shaders de ce que montre la scène sont prêts : à
   * attendre après `mountAt`, avant la première image.
   */
  shadersReady(renderer, camera) {
    return this.composer.shadersReady(renderer, camera);
  }

  /**
   * Monte le décor en un appel : centre la bulle puis refait tout, d'office.
   * Mailles et semis sont achevés quand la promesse se résout : la première
   * image est complète. Suffit à une scène fixe ; un observateur qui avance
   * recentre ensuite (`setCenter`, `refresh`).
   *
   * @param {number} lng
   * @param {number} lat
   * @param {Object} [options]
   * @param {number} [options.budgetMs] Temps CPU entre deux pauses (8 ms par
   *        défaut) ; `Infinity` monte sans rendre la main.
   * @param {Uint8Array|Promise<Uint8Array|null>|null} [options.decor] Décor
   *        préparé (`prepareDecor`) à installer au lieu de bâtir, dans un monde
   *        neuf. S'il manque ou ne convient pas, le décor se bâtit sur place.
   * @returns {Promise<boolean>} vrai si le décor a été bâti ou installé.
   */
  mountAt(lng, lat, options) {
    return this.composer.mountAt(lng, lat, options);
  }

  /**
   * Bâtit le décor d'un point, dans un monde neuf, et rend le fichier qui
   * l'installera dans un autre monde aux mêmes réglages (`mountAt({ decor })`).
   * Tourne aussi sous Node, sans WebGL (`scripts/prepare-decor.mjs`).
   *
   * @returns {Promise<Uint8Array>} Non compressé.
   */
  prepareDecor(lng, lat, options) {
    return this.composer.prepareDecor(lng, lat, options);
  }

  /**
   * Travail d'une image : files de plantation, cultures, animations.
   * @param {number} delta Secondes écoulées.
   * @param {{x:number,y:number,z:number}} at Point observé, en unités de scène.
   */
  advance(delta, at) {
    this.composer.advance(delta, at);
    // Animée en temps réel écoulé, contrairement à `updateSky` qui ne connaît qu'une date.
    // Sous une voûte, ni pluie ni neige : la boîte de précipitations ne connaît pas les toits.
    const vault = at ? tunnelAt(this.composer.roads?.roadSegments, at.x, at.z, at.y) : null;
    const sheltered = !!vault && at.y > vault.floor - 1 && at.y < vault.roof;
    this.environment?.advance(delta, at, (x, z) => this.composer.groundElevationAt(x, z), sheltered);
    this._followFar(delta);
  }

  /** Écarte le brouillard vers le relief lointain, à la mesure du relief, sans à-coup. */
  _followFar(delta) {
    const far = this.composer.far;
    const near = this._nearFogRadius;
    if (!far || !near || !this.environment) return;
    const target = near + Math.max(0, far.radiusMeters * FAR_FOG_REACH - near) * (far.shown ? far.farness : 0);
    const now = this.environment.fogRadius;
    const next = now + (target - now) * (1 - Math.exp(-delta / FOG_FOLLOW_S));
    this.environment.setFogRadius(Math.abs(target - next) < 1 ? target : next);
  }

  /**
   * Déclenche la traversée d'une bête devant l'observateur.
   *
   * Le seul geste du moteur qui ne soit pas une fonction du lieu : c'est un
   * événement que l'application choisit, pas un décor qu'elle retrouvera au
   * passage suivant. Voir `WorldComposer.crossFauna` pour les réglages.
   *
   * @param {Object} options `{ kind, at, forward, distanceM, side, spanM, scale }`.
   * @returns {Object|null} La bête lancée, ou `null`.
   */
  crossFauna(options) {
    return this.composer.crossFauna(options);
  }

  /**
   * Range un groupe de spectateurs qui encouragent au bord de la route la plus
   * proche de `(lng, lat)`, face à la chaussée. Un événement, comme
   * `crossFauna` : il s'oublie une fois l'observateur passé au large, sans
   * qu'il faille le retirer. Voir `WorldComposer.cheer`.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {Object} [options]
   * @param {number} [options.count] Spectateurs, 24 au plus.
   * @param {number} [options.side] `1` à droite du sens de marche, `-1` à
   *        gauche, `0` (défaut) des deux côtés.
   * @param {number} [options.spreadM] Longueur de route occupée, en mètres.
   * @param {number} [options.aheadLng] Point visé : fixe le sens de marche.
   * @param {number} [options.aheadLat]
   * @returns {Object|null} Le groupe (`composer.spectators.cancel` pour
   *          l'interrompre), ou `null` sans chaussée à portée.
   */
  cheer(lng, lat, { aheadLng, aheadLat, ...options } = {}) {
    const frame = this.composer.bubble?.frame;
    if (!frame) return null;
    const at = frame.toLocal(lng, lat);
    let ahead = null;
    if (aheadLng != null && aheadLat != null) {
      const there = frame.toLocal(aheadLng, aheadLat);
      ahead = { x: there.x - at.x, z: there.z - at.z };
    }
    return this.composer.cheer({ ...options, at, ahead });
  }

  /**
   * Lève un vol d'étourneaux de la cime d'une lisière boisée près de
   * `(lng, lat)` — le dortoir le plus proche s'il y en a un à 450 m, sinon le
   * bord de bois le plus proche, de préférence dans le regard. Un événement,
   * comme `crossFauna` : le vol s'oublie une fois fini, et remplace celui qui
   * serait déjà en l'air. Invisible la nuit.
   *
   * @param {Object} [options]
   * @param {{x:number, z:number}} [options.forward] Regard à plat, en scène.
   * @returns {{x:number, y:number, z:number, distanceM:number}|null} Le point
   *          de cime d'où il part (position de scène), ou `null` sans bois à
   *          portée.
   */
  raiseStarlings(lng, lat, { forward = null } = {}) {
    const frame = this.composer.bubble?.frame;
    if (!frame) return null;
    return this.composer.raiseStarlings({ at: frame.toLocal(lng, lat), forward });
  }

  /**
   * Tire un feu d'artifice à `(lng, lat)`. Un événement, comme `crossFauna` :
   * il se déroule au rythme d'`advance` et s'oublie une fois fini. Six au plus
   * en même temps, le plus ancien cède. Il se voit de loin, brume comprise ;
   * de jour il pâlit.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {Object} [options]
   * @param {number} [options.shells=30] Bombes, 160 au plus.
   * @param {number} [options.durationS=25] Durée des tirs, en secondes.
   * @param {number} [options.spreadM=50] Rayon de l'aire de tir, en mètres.
   * @param {number|number[]} [options.heightM=[110, 190]] Hauteur d'éclatement, ou `[min, max]`.
   * @param {number} [options.altitudeM=0] Départ au-dessus du sol : un toit, une tour.
   * @param {number} [options.size=1] Taille des bombes, de 0,3 à 3.
   * @param {string[]} [options.kinds] Parmi `FIREWORK_KINDS`.
   * @param {Array<string|number>} [options.colors] Teintes three.js (`'#ff0000'`), celles du thème sinon.
   * @param {boolean} [options.finale=true] Bouquet final, dès dix bombes.
   * @param {number} [options.seed] Le même programme à chaque tir.
   * @returns {{position:Object, durationS:number, bursts:Array<{atS:number, kind:string, x:number, y:number, z:number}>, done:boolean, stop:Function}|null}
   *          `bursts` donne l'instant (depuis le tir) et la position de scène de
   *          chaque éclatement, pour caler les sons ; `null` avant le premier
   *          `setCenter`, ou sans relief sous le point.
   */
  launchFireworks(lng, lat, options = {}) {
    return this.composer.launchFireworks({ ...options, lng, lat });
  }

  /**
   * Pose une rangée d'hirondelles sur la ligne aérienne la plus proche de
   * `(lng, lat)` — de préférence assez loin pour qu'elle ne s'envole pas
   * aussitôt. Un événement, comme `crossFauna` : la rangée s'oublie une fois
   * envolée. Invisible la nuit, comme toutes les hirondelles.
   *
   * @returns {{x:number, y:number, z:number, count:number, distanceM:number}|null}
   *          Le milieu de la rangée (position de scène), ou `null` sans ligne
   *          tendue dans le mobilier construit.
   */
  perchSwallows(lng, lat) {
    const frame = this.composer.bubble?.frame;
    if (!frame) return null;
    return this.composer.perchSwallows({ at: frame.toLocal(lng, lat) });
  }

  /**
   * Chaussée et intrados de la voûte au point de scène `(x, z)`, ou `null`
   * hors de tout tunnel ou passage couvert. `y`, l'altitude de scène du
   * sujet, choisit l'étage là où deux ouvrages se superposent. La chaussée
   * est celle que lit `roadPositionAt`, pour que coureur et caméra s'accordent
   * sur le même plancher. Voir `tunnelAt`.
   * @returns {{floor:number, roof:number, kind:string}|null}
   */
  tunnelAt(x, z, y = null) {
    const roads = this.composer.roads;
    const vault = tunnelAt(roads?.roadSegments, x, z, y);
    if (!vault) return null;
    const deck = platformPositionAt(roads, x, z, null, undefined, y);
    if (deck != null && deck > vault.floor - TUNNEL_FLOOR_MATCH_M && deck < vault.roof) vault.floor = deck;
    return vault;
  }

  /**
   * Garde le sujet visible : les arbres entre `from` (la caméra) et `to`
   * s'effacent par tramage. À rappeler à chaque image ; `null` désactive.
   * Voir `WorldComposer.setSightline`.
   */
  setSightline(from, to, options) {
    this.composer.setSightline(from, to, options);
  }

  /**
   * Avance l'heure du ciel et rend de quoi peindre le reste de l'image. Les
   * gestes vont dans cet ordre : dôme recalé sur la caméra, relief lointain
   * remis à l'ombre (`FarRelief.shadowGrid`), soleil replacé,
   * nuit propagée aux fenêtres/lampadaires, vent et mouillé propagés au
   * décor, puis boîte d'ombre posée devant l'observateur.
   *
   * @param {Object} options
   * @param {Object} options.camera  Caméra de l'application (le dôme la suit).
   * @param {Date} options.date      Heure représentée.
   * @param {number} options.lng
   * @param {number} options.lat
   * @param {{x:number,y:number,z:number}} [options.shadowAt] Centre de la boîte
   *        d'ombre. Défaut : `SHADOW_LEAD_M` devant la caméra, à l'horizontale.
   * @param {Object} [options.palette] Change la direction artistique en vol.
   * @param {Object} [options.weather] Change le temps qu'il fait en vol. Omis,
   *        le dernier reçu est reconduit.
   * @param {number} [options.dayForNight] Nuit américaine, de 0 à 1 — voir
   *        `SceneEnvironment.update`. Omise, la dernière valeur est reconduite.
   * @param {number} [options.duskForDay] Jour assombri, de 0 à 1, miroir de la
   *        nuit américaine — même source. Omis, la dernière valeur est reconduite.
   * @returns {{nightMix: number, wetness: number, weather: Object, clearColor: Object}|null}
   *        `null` sans ciel. Rendu pour que l'application applique la même
   *        mesure à ses propres objets (phares, véhicule, enseigne).
   */
  updateSky({ camera, date, lng, lat, shadowAt = null, palette = undefined, weather = undefined, dayForNight = undefined, duskForDay = undefined }) {
    const env = this.environment;
    if (!env) return null;
    env.followCamera(camera);
    env.setReliefGrid(this.composer.far?.shadowGrid ?? null);
    // L'air n'a pas la même couleur partout : laiteux et bleu sur une côte
    // atlantique, chaud et poussiéreux en Castille, presque transparent en
    // altitude. C'est la couleur la plus déterminante du décor, donc elle suit
    // le pays — sauf si l'application en impose une, ici ou au montage.
    env.update({ palette: palette ?? this._regionSky(), date, lat, lng, weather, dayForNight, duskForDay });
    this.composer.setNight(env.nightMix);
    this.composer.setWind(env.wind, env.weather);
    this.composer.setWetness(env.wetness);
    this.composer.setWaterLight(env.waterLight);
    env.followShadow(shadowAt || shadowLeadPoint(camera), camera);
    return {
      nightMix: env.nightMix,
      wetness: env.wetness,
      weather: env.weather,
      clearColor: env.clearColor,
    };
  }

  /**
   * Palette d'ambiance du pays courant, ou `undefined` — auquel cas
   * l'environnement garde celle qu'il a déjà (voir `skyPaletteFor`).
   *
   * Mémorisée par matrice : `updateSky` est appelée à chaque image, et composer
   * un objet par image pour une valeur qui change tous les deux kilomètres
   * serait du gaspillage pur.
   */
  _regionSky() {
    if (!this._skyFollowsRegion) return undefined;
    const matrix = this.composer.landscape?.region?.matrix ?? null;
    if (matrix !== this._skyMatrix) {
      this._skyMatrix = matrix;
      this._skyPalette = skyPaletteFor(matrix, this.theme.sky);
    }
    return this._skyPalette ?? undefined;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.environment?.dispose();
    this.composer.dispose();
    if (this._ownsElevation) this.elevation.dispose();
  }
}

/** La caméra regarde devant elle : une boîte centrée sur elle perdrait sa moitié arrière. */
function shadowLeadPoint(camera) {
  const p = camera.position;
  camera.updateMatrixWorld?.();
  const e = camera.matrixWorld?.elements;
  if (!e) return p;
  const fx = -e[8], fz = -e[10];
  const length = Math.hypot(fx, fz);
  if (!(length > 1e-3)) return p;
  return { x: p.x + (fx / length) * SHADOW_LEAD_M, y: p.y, z: p.z + (fz / length) * SHADOW_LEAD_M };
}

export { SKY_RADIUS, SKY_LAYER, SHADOW_LEAD_M, WORLD_ATTRIBUTION, FAUNA_CROSS_AHEAD_M };
