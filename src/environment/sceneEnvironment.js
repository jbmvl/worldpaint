/*
 * sceneEnvironment — ciel, soleil et brouillard de la bulle. Le ciel suit le
 * modèle de Preetham (SIGGRAPH 1999), livré par three : diffusion de Rayleigh
 * et de Mie pour la direction regardée, disque solaire et nuages procéduraux
 * compris — un dégradé peint à la main ne reproduit ni l'assombrissement du
 * zénith, ni le halo au soleil rasant, ni le rougissement au couchant.
 * Les nuages sont ceux, natifs, du `Sky.js` de three (uniforms écrits, pas de
 * shader maison), disponibles depuis three 0.183.0.
 *
 * Les couleurs du ciel et la lumière solaire sont aussi publiées pour le
 * reflet de l’eau ; le terrain ne relit pas les objets de l’environnement.
 *
 * Le brouillard fond la bordure du terrain dans l'horizon (sinon la bulle se
 * voit), coloré par une palette fournie par l'application ; le ciel est forcé
 * à converger vers cette même couleur au ras de l'horizon, sinon la couture
 * se verrait. Cette couleur est celle de l'air à l'horizontale ; `aerialFog.js`
 * en dérive celle du haut de la voûte et celle de l'axe du soleil.
 *
 * L'application donne l'heure et la palette (forme `{ fog, nightZenith,
 * nightHorizon }`) ; elle seule sait d'où vient sa direction artistique.
 *
 * La nuit porte une lune, des étoiles fixes et les passages de nightTraffic.js.
 * La lune est à sa vraie place à cette date et en ce lieu ; sa phase n'est pas
 * un réglage : le shader éclaire une sphère par le soleil. Une nuit peut donc
 * être sans lune.
 * Ceux-ci sont calculés sur la sphère (sans couture UV) et avancent en temps
 * réel, indépendamment de l'heure simulée. Leur finesse tient compte du pixel.
 * Les nuages de Preetham y restent, repeints en gris de nuit (leur masque est
 * relu, pas recalculé), et la pluie ou le couvert tendent un voile continu
 * (`nightCloudVeil`) : ce qu'ils couvrent ne laisse voir ni étoile, ni lune,
 * ni passage.
 *
 * Entre le coucher et la fin du crépuscule nautique, une lueur (`twilightGlow`)
 * éclaire ce ciel de nuit et le brouillard, et masque les étoiles : Preetham
 * s'éteint dès ~2° sous l'horizon, bien avant la nuit réelle.
 *
 * `update()` calcule `nightMix` avant la couleur de brouillard et la mélange
 * dedans, pour que la voûte et l'horizon basculent ensemble.
 *
 * La météo arrive par le même chemin que l'heure : un état, pas une direction
 * artistique. Ce module l'applique (ciel, soleil, brouillard, chute d'eau)
 * sans jamais aller la chercher — voir `weather.js`.
 */

import { TONE_MAPPING } from './toneMapping.js';
import {
  skyParameters,
  lightingFor,
  sunlightColor,
  preethamRadiance,
  acesFilmic,
  skyAdaptation,
  liftNightColor,
  duskSkyFactor,
  DAY_FOR_NIGHT_ZENITH_LUMINANCE,
  DAY_FOR_NIGHT_HORIZON_LUMINANCE,
  DUSK_FOR_DAY_HORIZON_LUMINANCE,
} from './skyModel.js';
import {
  resolveWeather,
  weatherLighting,
  weatherSkyParameters,
  castsShadow,
  fogScale,
  fogColorFor,
  hazeWhiteness,
  hazeClosure,
  overcastOf,
  nightCloudVeil,
  windField,
} from './weather.js';
import { AerialFog, aerialSkyColor, aerialSunColor, sunTintAmount } from './aerialFog.js';
import { Precipitation } from './precipitation.js';
import { Debris } from './debris.js';
import {
  sunDirection,
  moonDirection,
  moonIllumination,
  snapToShadowTexels,
  SHADOW_RADIUS_M,
  SHADOW_DISTANCE_M,
  SHADOW_MIN_SUN_Y,
  SHADOW_FADE_SUN_Y,
} from './shadowFrame.js';
import { NIGHT_TRAFFIC_GLSL, updateNightTraffic } from './nightTraffic.js';
import { SunShadowChunks } from './sunShadowChunks.js';
import { ShadowCasters } from './shadowCasters.js';
import { reliefShadowHeights } from '../terrain/reliefShadow.js';
import { defaultTheme } from '../themes/default.js';

// Ré-exportés pour que la scène n'ait qu'un seul point d'entrée sur l'ambiance.
export { sunDirection, SHADOW_RADIUS_M, SHADOW_LEAD_M } from './shadowFrame.js';
export { DEFAULT_WEATHER, resolveWeather, PRECIPITATION_TYPES } from './weather.js';

/** Rayon du dôme (le dôme suit la caméra, donc toujours à cette distance exacte). */
export const SKY_RADIUS = 8000;

/**
 * Calque three.js que le dôme occupe en plus du calque 0. Une caméra réglée sur
 * lui seul (`camera.layers.set(SKY_LAYER)`) ne voit que le ciel : de quoi
 * montrer un ciel juste pendant que le décor se construit, sans le voir
 * apparaître morceau par morceau.
 */
export const SKY_LAYER = 31;
/** Rang de dessin du dôme : après le sol, dernier des opaques. */
const SKY_RENDER_ORDER = 30;
/** Cosinus du quart de degré dont la lumière tourne avant que l'ombre du relief se recalcule. */
const RELIEF_TURN_COS = Math.cos((0.25 * Math.PI) / 180);
/**
 * Octaves du bruit des nuages au niveau économe, sur les cinq de `Sky.js` : les
 * deux dernières ne portent qu'un huitième puis un seizième de l'amplitude, le
 * frisé du bord, et le bruit se paie à chaque pixel de ciel.
 */
export const CLOUD_OCTAVES_LIGHT = 3;

/**
 * Le ciel de Preetham est forcé à rejoindre la couleur du brouillard au ras
 * de l'horizon (bande étroite, ~10° d'élévation, poids non total à 0,7 pour
 * laisser survivre le halo du soleil couchant).
 *
 * Sous ciel bouché ou dans la brume, il n'y a plus de halo à préserver, et
 * les nuages natifs s'effacent sous ~0,2 d'élévation : le raccord devient
 * total et monte au-dessus de ce fondu. La brume blanche remonte plus haut
 * encore, pour rester visible quand le regard se lève.
 */
const HORIZON_BLEND = 0.7;

/**
 * Gain de la radiance de Preetham avant tone mapping, soleil haut. À
 * l'exposition de l'exemple three (0,5), le ciel de jour sature l'ACES : il
 * sort blanc, le halo du soleil mange la voûte, le bleu ne tient qu'au zénith.
 * Multiplié par `skyAdaptation` quand le soleil baisse.
 */
const SKY_GAIN = 0.4;
const HORIZON_BAND = 0.18;
const MURKY_HORIZON_BAND = 0.3;
const HAZE_HORIZON_BAND = 0.8;
const CLOSED_HAZE_BAND = 8;

/**
 * Palette d'ambiance : les trois couleurs que ce module attend d'une
 * application (`theme.sky`, alias public pour qui monte un
 * `SceneEnvironment` sans `createWorld`), et l'air d'un pays en facteurs
 * facultatifs (1 par défaut) : `sun` et `ambient` sur la lumière directe et
 * diffuse, `haze` sur la densité du brouillard par ciel clair, `turbidity` sur celle du ciel ;
 * `water`, albédo linéaire, remplace celui de l'eau du thème.
 *
 * @typedef {{fog: string, nightZenith: string, nightHorizon: string, water?: number[]|null,
 *   sun?: number, ambient?: number, haze?: number, turbidity?: number}} SkyPalette
 */
export const DEFAULT_SKY_PALETTE = defaultTheme.sky;

/**
 * Palette d'ambiance d'une matrice de paysage, ou `null` si elle n'en a pas de
 * propre.
 *
 * `null` compte : `update({ palette: undefined })` garde la dernière palette
 * reçue, donc une application qui a choisi la sienne ne se la fait pas
 * remplacer par le pays. Une variante ne redit que ce qu'elle change.
 */
export function skyPaletteFor(matrix, sky = DEFAULT_SKY_PALETTE) {
  if (!matrix || !Array.isArray(sky?.variants)) return null;
  const variant = sky.variants.find((entry) => entry?.matrix?.includes(matrix));
  if (!variant) return null;
  return {
    fog: variant.fog ?? sky.fog,
    nightZenith: variant.nightZenith ?? sky.nightZenith,
    nightHorizon: variant.nightHorizon ?? sky.nightHorizon,
    water: variant.water ?? null,
    sun: variant.sun ?? 1,
    ambient: variant.ambient ?? 1,
    haze: variant.haze ?? 1,
    turbidity: variant.turbidity ?? 1,
  };
}

/**
 * Crépuscule : Preetham s'éteint ~2° sous l'horizon, bien avant la fin du
 * jour réel. Entre le coucher et `TWILIGHT_END_Y` (~12°, fin du crépuscule
 * nautique), le ciel de nuit garde une lueur, tirée de la couleur de
 * brouillard de jour teintée par le soleil rasant — sinon une voûte déjà
 * noire et étoilée surmonte un horizon encore pâle.
 */
const TWILIGHT_END_Y = -0.21;
/** Part de la couleur de brouillard de jour que garde la lueur, au coucher. */
const TWILIGHT_GLOW = 1;
/**
 * Décroissance de la lueur sous l'horizon (hauteur de soleil pour un facteur
 * e) : ~1/8 à la fin du crépuscule civil. Plus lente, le ciel s'éclaircissait
 * après le coucher ; les étoiles, elles, suivent la fin nautique.
 */
const TWILIGHT_FALLOFF_Y = 0.05;
/** Part de cette lueur qui atteint le zénith, où elle prend la teinte du ciel haut plutôt que celle du soleil. */
const TWILIGHT_ZENITH_SHARE = 0.5;
/** Côté opposé au soleil, en part de la lueur côté soleil. */
const TWILIGHT_ANTISOLAR = 0.6;

/** Hauteur de soleil où la nuit commence à gagner le ciel. */
const NIGHT_START_Y = 0.06;

/**
 * Nuage de nuit : la couleur d'horizon nocturne, désaturée de moitié et un
 * peu relevée — un plafond renvoie la lueur du sol, il ne se noie pas dans le noir.
 */
const NIGHT_CLOUD_DESATURATION = 0.5;
const NIGHT_CLOUD_GAIN = 1.6;

/** Part des étoiles éteinte par la nuit américaine : un ciel éclairci les noie. */
const DAY_FOR_NIGHT_STAR_FADE = 0.6;
/**
 * Hauteur d'astre sur laquelle la lumière directe s'efface quand elle change
 * de source, en nuit américaine (soleil → lune, lune qui se couche) : sans ce creux, l'éclairage du relief
 * basculerait d'un côté à l'autre d'une image à la suivante.
 */
const DAY_FOR_NIGHT_HANDOVER_Y = 0.05;

/** Hauteur de lune, de part et d'autre de l'horizon, où sa lueur s'éteint. */
const MOON_SET_Y = 0.05;

/** Échelle du bruit de nuages (la valeur par défaut de three, 0,0002, couvre tout le ciel d'une seule valeur : aucun nuage n'apparaît). */
const CLOUD_SCALE = 0.0015;
/**
 * Dérive des nuages par seconde écoulée, par temps ordinaire, dans le plan du
 * bruit ; le vent l'oriente et la module (`windField`). Comptée en temps
 * écoulé et non en heure simulée : une heure figée ne fige pas le ciel.
 */
const CLOUD_DRIFT = 0.00002;

/** Distance à laquelle on pose le soleil : `vSunfade` lit son altitude. */
const SUN_DISTANCE = 400000;

/** Transition douce, décroissante quand `edge0 > edge1`. */
function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const mix = (a, b, t) => a + (b - a) * t;

/** Plancher de teinte de la pluie, linéaire — 45 % en sRGB, sinon elle se confondait avec une chaussée mouillée sous ciel bouché. */
const RAIN_GREY_LINEAR = [0.1703, 0.1703, 0.1703];

const luminance = (rgb) => rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;

/** Écarts au soleil où l'on lit le ciel d'horizon du brouillard : de travers, puis dos à lui (face au soleil, la perspective aérienne a sa propre teinte). */
const HORIZON_SAMPLE_AZIMUTHS = [Math.PI / 2, Math.PI];

/**
 * Part de la teinte du brouillard prise à la palette plutôt qu'au ciel : le
 * ciel seul donne un lointain bleu saturé, la palette seule une bande grise.
 */
const PALETTE_HUE_SHARE = 0.5;

/**
 * Couleur du brouillard de jour : la lumière du ciel d'horizon affiché, dans
 * une teinte partagée entre ce ciel (teinté par la palette) et la palette
 * elle-même. Le ciel dit combien de lumière ; la palette, la couleur propre de l'air du pays.
 *
 * @param {[number,number,number]} sky Ciel d'horizon affiché, linéaire.
 * @param {[number,number,number]} palette Couleur de brouillard de la palette, linéaire.
 */
export function tintByPalette(sky, palette) {
  const weight = luminance(palette);
  if (weight <= 0) return [sky[0], sky[1], sky[2]];
  const tinted = sky.map((c, i) => (c * palette[i]) / weight);
  const scale = luminance(sky) / (luminance(tinted) || 1);
  const flat = palette.map((c) => (c * luminance(sky)) / weight);
  return tinted.map((c, i) => Math.min(1, mix(c * scale, flat[i], PALETTE_HUE_SHARE)));
}

/** #rrggbb → [r, g, b] linéaires approximés (sRGB → linéaire, gamma 2.2). */
function hexToLinear(hex) {
  const clean = String(hex || '#000000').replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  const srgb = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  return srgb.map((c) => Math.pow(c, 2.2));
}

/**
 * three.js adosse à la carte d'ombre une cible de couleur RGBA que personne ne
 * lit (l'ombre vient de la profondeur) : un canal suffit, trois octets de moins
 * par texel. Un accesseur, car la carte renaît à chaque changement de taille.
 */
function slimShadowMap(THREE, shadow) {
  let map = shadow.map;
  Object.defineProperty(shadow, 'map', {
    configurable: true,
    enumerable: true,
    get: () => map,
    set(target) {
      map = target;
      if (map) map.texture.format = THREE.RedFormat;
    },
  });
}

/**
 * Lueur du crépuscule, linéaire, éteinte à mesure que le soleil descend : à
 * l'horizon, la couleur de brouillard de jour teintée comme la lumière
 * rasante ; au zénith, le ciel haut qui en dérive.
 *
 * @param {[number,number,number]} dayFog Couleur de brouillard de jour, linéaire.
 * @param {number} twilight 1 au coucher, 0 à la fin du crépuscule.
 * @returns {{horizon:[number,number,number], zenith:[number,number,number]}}
 */
export function twilightGlow(dayFog, twilight) {
  const warm = sunlightColor(1);
  const high = aerialSkyColor(dayFog);
  const k = TWILIGHT_GLOW * twilight;
  return {
    horizon: [0, 1, 2].map((i) => dayFog[i] * warm[i] * k),
    zenith: [0, 1, 2].map((i) => high[i] * k * TWILIGHT_ZENITH_SHARE),
  };
}

export class SceneEnvironment {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Function} options.Sky Classe `Sky` de three, injectée plutôt
   *        qu'importée : un import statique ferait entrer three dans le lot de
   *        la scène et casserait son chargement paresseux.
   * @param {Object} options.scene
   * @param {number} [options.fogRadius] Distance de disparition, en mètres.
   * @param {number} [options.shadowMapSize] Côté de la carte d'ombres, en texels.
   * @param {number} [options.toneMappingExposure] Doit valoir celle du renderer
   *        (`toneMapping.js`) : le brouillard, composité après le tone mapping,
   *        prend la luminance que le ciel affiche une fois passé par elle.
   * @param {number} [options.toneMappingSaturation] Idem, pour la saturation.
   * @param {Object} [options.weather] État météo de départ (voir `weather.js`).
   *        Omis, c'est le temps ordinaire — celui qui reproduit exactement le
   *        rendu d'avant l'existence de ce réglage.
   * @param {number} [options.cloudCoverage] Couverture nuageuse, de 0 à 1.
   *        Raccourci historique sur `weather.cloudCover` ; `weather` prime s'il donne la clé.
   * @param {number} [options.cloudDensity] Idem, sur `weather.cloudDensity`.
   * @param {SkyPalette} [options.palette] Palette d'ambiance de départ (fixe
   *        la couleur de fond avant le premier `update()`).
   * @param {[number,number,number]} [options.debrisTint] Couleur linéaire des
   *        feuilles/graminées emportées par le vent, par défaut la teinte de
   *        feuillage du thème (éclaircie avant usage, voir plus bas).
   * @param {'full'|'light'} [options.level] Niveau de détail du monde : `'light'`
   *        ne garde que les `CLOUD_OCTAVES_LIGHT` premières octaves du bruit des nuages.
   */
  constructor({
    THREE,
    Sky,
    scene,
    fogRadius = 2200,
    shadowMapSize = 2048,
    toneMappingExposure = TONE_MAPPING.exposure,
    toneMappingSaturation = TONE_MAPPING.saturation,
    cloudCoverage = undefined,
    cloudDensity = undefined,
    weather = null,
    palette = DEFAULT_SKY_PALETTE,
    debrisTint = defaultTheme.furniture.colors.leaf,
    leaves = defaultTheme.leaves,
    level = 'full',
  }) {
    this.THREE = THREE;
    this.scene = scene;
    /** Dernière palette reçue : `update()` peut donc être appelé sans elle. */
    this.palette = palette;
    this.fogRadius = fogRadius;
    this.shadowMapSize = shadowMapSize;
    /** Densité de brouillard par temps ordinaire ; la météo la multiplie plutôt que la remplacer. */
    this.baseFogDensity = 1.7 / fogRadius;
    /** Unité du brouillard météo, ancrée au rayon de départ : le lointain écarte l'horizon, pas la brume. */
    this.weatherFogUnit = 1.7 / fogRadius;
    this.exposure = toneMappingExposure;
    this.saturation = toneMappingSaturation;
    /** @type {Object} état météo résolu et gelé. Voir `weather.js`. */
    this.weather = resolveWeather({
      cloudCover: cloudCoverage,
      cloudDensity,
      ...(weather || {}),
    });
    this._shadowCenter = { x: 0, y: 0, z: 0 };
    /** Part de nuit, de 0 (plein jour) à 1. Lue par tout l'éclairage artificiel. */
    this.nightMix = 0;
    /** Part de nuit américaine, de 0 à 1 : voir `update()`. */
    this.dayForNight = 0;
    /** Part de jour assombri, de 0 à 1 : voir `update()`. */
    this.duskForDay = 0;
    /** Ce que le vent fait au feuillage, publié pour les couches végétales — même raison que `nightMix`. @type {{amplitude:number, speed:number}} */
    this.wind = windField(this.weather);
    /** Part de sol mouillé, de 0 à 1. Lue par le terrain, la chaussée, la voirie. */
    this.wetness = this.weather.wetness;

    this.sky = new Sky();
    this.sky.name = 'sky-dome';
    this.sky.scale.setScalar(SKY_RADIUS);
    this.sky.frustumCulled = false;
    // Après tout ce qui est opaque : le dôme, posé au plan lointain, ne calcule que le ciel visible.
    this.sky.renderOrder = SKY_RENDER_ORDER;
    this.sky.layers.enable(SKY_LAYER);
    scene.add(this.sky);

    this.uniforms = this.sky.material.uniforms;
    this.uniforms.uHorizonColor = { value: new THREE.Color(palette.fog) };
    this.uniforms.uHorizonBlend = { value: HORIZON_BLEND };
    this.uniforms.uHorizonBand = { value: HORIZON_BAND };
    this.uniforms.uSkyGain = { value: SKY_GAIN };
    this.uniforms.uNightZenith = { value: new THREE.Color(palette.nightZenith) };
    this.uniforms.uNightHorizon = { value: new THREE.Color(palette.nightHorizon) };
    this.uniforms.uNightMix = { value: 0 };
    this.uniforms.uTwilight = { value: 0 };
    this.uniforms.uTwilightHorizon = { value: new THREE.Color(0, 0, 0) };
    this.uniforms.uTwilightZenith = { value: new THREE.Color(0, 0, 0) };
    // À l'opposé du soleil (pas la vraie position, mais elle se lève quand il se couche).
    this.uniforms.uMoonDirection = { value: new THREE.Vector3(0, 1, 0) };
    this.uniforms.uMoonGlow = { value: 0 };
    this.uniforms.uStarGain = { value: 1 };
    this.uniforms.uNightCloud = { value: new THREE.Color(0, 0, 0) };
    this.uniforms.uNightVeil = { value: 0 };
    const traffic = { ...defaultTheme.sky.nightTraffic, ...palette.nightTraffic };
    this.uniforms.uTrafficSize = { value: new THREE.Vector4(...traffic.sizes) };
    for (const [name, color] of Object.entries(traffic.colors)) {
      this.uniforms[name] = { value: new THREE.Color().setRGB(...color) };
    }
    for (const name of ['uMeteor', 'uSatellite', 'uPlane']) {
      this.uniforms[name] = { value: new THREE.Vector4(0, 1, 0, 0) };
    }
    this.uniforms.uMeteorTail = { value: new THREE.Vector3(0, 1, 0) };
    this.uniforms.uPlaneRight = { value: new THREE.Vector3(1, 0, 0) };
    this.uniforms.uPlaneFlash = { value: 0 };
    this._trafficTime = 0;
    this.uniforms.cloudScale.value = CLOUD_SCALE;
    this.uniforms.uCloudOffset = { value: new THREE.Vector2(0, 0) };
    this._sunPosition = new THREE.Vector3(0, 1, 0);

    // Greffe du raccord d'horizon, après le tone mapping : les matières du décor
    // composent le brouillard après le leur, la couleur doit arriver pareille des deux côtés.
    const skyMaterial = this.sky.material;
    skyMaterial.fragmentShader = skyMaterial.fragmentShader
      .replace(
        'varying vec3 vWorldPosition;',
        `varying vec3 vWorldPosition;
         uniform vec3 uHorizonColor;
         uniform float uHorizonBlend;
         uniform float uSkyGain;
         uniform float uHorizonBand;
         uniform vec3 uNightZenith;
         uniform vec3 uNightHorizon;
         uniform float uNightMix;
         uniform float uTwilight;
         uniform vec3 uTwilightHorizon;
         uniform vec3 uTwilightZenith;
         uniform vec3 uMoonDirection;
         uniform float uMoonGlow;
         uniform float uStarGain;
         uniform vec3 uNightCloud;
         uniform float uNightVeil;
         uniform vec2 uCloudOffset;
         ${NIGHT_TRAFFIC_GLSL}`
      )
      .replace(
        'vec3 texColor = ( Lin + L0 ) * 0.04 + vec3( 0.0, 0.0003, 0.00075 );',
        `vec3 texColor = ( Lin + L0 ) * 0.04 + vec3( 0.0, 0.0003, 0.00075 );
         float skyCloudMask = 0.0;`
      )
      // Décalage cumulé (`driftClouds`) : un vent qui tourne ne fait pas sauter le ciel.
      .replace('cloudUV += time * cloudSpeed;', 'cloudUV += uCloudOffset;')
      .replace(
        'cloudMask *= horizonFade;',
        `cloudMask *= horizonFade;
         skyCloudMask = cloudMask;`
      )
      .replace(
        'cloudColor *= vSunE * 0.00002;',
        `// Correctif du calcul d'origine (three <= 0.185.1) : ce facteur
         // écrasait cloudColor à ~1/100e de la luminance de texColor (nuage
         // bleu marine sombre au lieu de gris clair). Corrigé en amont
         // (mrdoob/three.js#33942) mais pas encore publié — voir CHANGELOG.md.
         // On reconstruit avec Lin/Fex (ambiance et atténuation du ciel déjà
         // calculées), pour qu'un nuage reste dans la gamme de luminance du ciel qui l'entoure.
         cloudColor = Lin * 0.04 + vec3( 0.0, 0.0003, 0.00075 ) + vSunE * Fex * 0.0088 * sunInfluence;`
      )
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `texColor *= uSkyGain;

         // Le modèle de Preetham n'a pas de nuit : sous l'horizon, on bascule
         // sur la palette nocturne fournie, sombre sans être noire.
         vec3 night = mix(uNightHorizon, uNightZenith, pow(clamp(direction.y, 0.0, 1.0), 0.45));

         // Lueur du crépuscule : pleine à l'horizon côté soleil, réduite en face et vers le zénith.
         vec2 twilightSun = normalize(vSunDirection.xz + vec2(1e-5));
         vec2 twilightLook = normalize(direction.xz + vec2(1e-5));
         float twilightSide = mix(${TWILIGHT_ANTISOLAR.toFixed(2)}, 1.0, dot(twilightLook, twilightSun) * 0.5 + 0.5);
         vec3 twilightLight = mix(uTwilightHorizon * twilightSide, uTwilightZenith, smoothstep(0.0, 0.6, direction.y));
         night += twilightLight;

         // Ce que les nuages cachent : leur masque de jour, ou le voile de pluie et de couvert.
         float nightCloud = max(skyCloudMask * cloudDensity, uNightVeil * smoothstep(-0.05, 0.1, direction.y));
         float skyOpen = 1.0 - clamp(nightCloud, 0.0, 1.0);

         // Lune : une sphère éclairée par le soleil, d'où la phase et
         // l'inclinaison du croissant. right/up forment un repère local
         // perpendiculaire à la lune, où direction se projette en 2D.
         vec3 moonDir = normalize(uMoonDirection);
         vec3 moonUpHint = abs(moonDir.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
         vec3 moonRight = normalize(cross(moonUpHint, moonDir));
         vec3 moonUp = cross(moonDir, moonRight);
         vec3 moonRel = direction - moonDir * dot(direction, moonDir);
         // Rayon angulaire choisi pour se voir, sans viser le réalisme (le vrai fait ~0,25°).
         vec2 moonLocal = vec2(dot(moonRel, moonRight), dot(moonRel, moonUp)) / 0.02;
         float moonDisc = smoothstep(0.05, -0.05, length(moonLocal) - 1.0);
         // Le terminateur est une demi-ellipse, dans l'axe du soleil ; la marge
         // de 0.05 laisse la pleine lune entière et la nouvelle lune éteinte.
         float moonPhase = dot(moonDir, vSunDirection);
         vec2 moonSunward = normalize(vec2(dot(vSunDirection, moonRight), dot(vSunDirection, moonUp)) + vec2(1e-5));
         vec2 moonFace = moonLocal / max(1.0, length(moonLocal)); // le liseré adouci se lit comme le limbe
         float moonAcross = dot(moonFace, vec2(-moonSunward.y, moonSunward.x));
         float moonEdge = moonPhase * (sqrt(max(0.0, 1.0 - moonAcross * moonAcross)) + 0.05);
         float moonShape = moonDisc * smoothstep(-0.05, 0.05, dot(moonFace, moonSunward) - moonEdge);
         // Halo large et faible sur l'astre entier, affaibli deux fois (trop lumineux au premier passage).
         float moonGlow = pow(clamp(dot(direction, moonDir), 0.0, 1.0), 60.0);
         night += vec3(0.85, 0.9, 1.0) * (moonShape * 0.9 + moonGlow * 0.18 * uMoonGlow) * skyOpen;

         // Étoiles : un point rond par cellule d'une grille fine, pas la
         // cellule entière allumée par seuil (ça dessinerait des carrés).
         // uv est la projection équirectangulaire de la direction regardée —
         // indispensable : direction.xz s'effondre vers zéro près du zénith et étire les cellules en traits.
         vec2 starUv = uv * vec2(900.0, 450.0);
         vec2 starId = floor(starUv);
         vec2 starLocal = fract(starUv) - 0.5;
         float starSeed = hash(starId);
         vec2 starJitter = vec2(hash(starId + 11.7), hash(starId + 53.9)) - 0.5;
         float starDist = length(starLocal - starJitter * 0.6);
         float starSize = mix(0.1, 0.2, fract(starSeed * 71.3));
         float starPoint = smoothstep(starSize, 0.0, starDist);
         float starPresence = step(0.9935, starSeed);
         float starVeil = skyOpen * skyOpen * (1.0 - uTwilight) * (1.0 - moonDisc);
         float starMask = smoothstep(0.05, 0.35, direction.y);
         night += vec3(starPresence * starPoint * starVeil * starMask * uStarGain); // éclat fixe, pas de scintillement

         // Les dérivées restent hors des branches : finesse stable à toute résolution.
         float trafficPixel = max(length(fwidth(direction)), 0.0001);
         if (uNightMix > 0.0 && direction.y > 0.02) {
           night += nightTraffic(direction, trafficPixel) * skyOpen * (1.0 - uTwilight) * starMask * uStarGain;
         }

         // Le nuage reçoit la lueur du crépuscule et, près d'elle, celle de la lune.
         float moonLining = pow(clamp(dot(direction, moonDir), 0.0, 1.0), 6.0);
         vec3 cloudNight = uNightCloud + twilightLight + vec3(0.85, 0.9, 1.0) * moonLining * 0.12 * uMoonGlow * (1.0 - uNightVeil);
         night = mix(night, cloudNight, clamp(nightCloud, 0.0, 1.0));

         texColor = mix( texColor, night, uNightMix );

         gl_FragColor = vec4( texColor, 1.0 );`
      )
      .replace(
        '#include <tonemapping_fragment>',
        `#include <tonemapping_fragment>
         float horizonWeight = uHorizonBlend * (1.0 - smoothstep(0.0, uHorizonBand, direction.y));
         gl_FragColor.rgb = mix( gl_FragColor.rgb, uHorizonColor, horizonWeight );`
      );
    if (level === 'light') {
      skyMaterial.fragmentShader = skyMaterial.fragmentShader.replace(
        'for ( int i = 0; i < 5; i ++ )',
        `for ( int i = 0; i < ${CLOUD_OCTAVES_LIGHT}; i ++ )`
      );
    }
    skyMaterial.needsUpdate = true;

    /** Greffé avant la première compilation, comme la perspective aérienne. */
    this.sunShadow = new SunShadowChunks(THREE);
    this._relief = null;
    this._reliefDir = null;

    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun.name = 'sun';
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);

    const shadowCamera = this.sun.shadow.camera;
    shadowCamera.left = -SHADOW_RADIUS_M;
    shadowCamera.right = SHADOW_RADIUS_M;
    shadowCamera.top = SHADOW_RADIUS_M;
    shadowCamera.bottom = -SHADOW_RADIUS_M;
    shadowCamera.near = 10;
    shadowCamera.far = SHADOW_DISTANCE_M * 2; // marge large, sans coût de précision (profondeur orthographique linéaire)
    shadowCamera.updateProjectionMatrix();

    // Biais porté par la normale : décolle l'échantillon des grandes faces obliques sans détacher les ombres de contact.
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    slimShadowMap(THREE, this.sun.shadow);
    this.casters = new ShadowCasters(THREE);
    this.casters.attach(this.sun.shadow);
    /** Rendu de l'application, vu passer au ciel : `followShadow` lui redemande la carte d'ombre. */
    this._renderer = null;
    this.sky.onBeforeRender = (renderer) => { this._renderer = renderer; };

    scene.add(this.sun);
    scene.add(this.sun.target);

    // Ambiance hémisphérique généreuse plutôt qu'un second soleil dur (porte le ciel réfléchi et le rebond du terrain).
    this.ambient = new THREE.HemisphereLight(0xcfe4ff, 0x4a4433, 1.1);
    scene.add(this.ambient);

    this.fog = new THREE.FogExp2(new THREE.Color(palette.fog), this.baseFogDensity);
    scene.fog = this.fog;
    /** Monté avant la première image, pour que les matières du décor emportent ses uniforms. Voir `aerialFog.js`. */
    this.aerialFog = new AerialFog(THREE);
    this._publishAerialFog(
      fogColorFor(hexToLinear(palette.fog), this.weather),
      [1, 1, 1],
      { x: 0, y: 1, z: 0 },
      0
    );

    // Montée même sans précipitation : tampons alloués une fois pour toutes, pas de saccade au premier orage.
    this.precipitation = new Precipitation({ THREE, scene });
    this.precipitation.setWeather(this.weather);

    // Teinte de feuillage du thème mélangée à un gris moyen (45% sRGB) plutôt
    // que remplacée : la teinte brute se confondait avec le décor à la taille d'un point.
    const DEBRIS_GRAY_LINEAR = 0.1703;
    const lightenedDebrisTint = [
      mix(debrisTint[0], DEBRIS_GRAY_LINEAR, 0.75),
      mix(debrisTint[1], DEBRIS_GRAY_LINEAR, 0.75),
      mix(debrisTint[2], DEBRIS_GRAY_LINEAR, 0.75),
    ];
    this._debrisBaseTint = lightenedDebrisTint;
    this.debris = new Debris({ THREE, scene, tint: lightenedDebrisTint, look: leaves });
    this.debris.setWeather(this.weather);
  }

  /**
   * Change le temps qu'il fait. Sans effet de bord sur la palette : la météo
   * module ce que la direction artistique a décidé, elle ne le remplace jamais.
   * @param {Object|null} weather Clés à substituer au temps ordinaire.
   */
  setWeather(weather) {
    this.weather = resolveWeather(weather);
    this.wind = windField(this.weather);
    this.wetness = this.weather.wetness;
    this.precipitation.setWeather(this.weather);
    this.debris.setWeather(this.weather);
  }

  /**
   * Anime les passages nocturnes, la dérive des nuages, la pluie et les débris en temps réel.
   * Séparé d'`update()` : l'heure du ciel peut être simulée ou figée.
   * @param {number} delta Secondes écoulées.
   * @param {{x:number,y:number,z:number}} at Position de l'observateur.
   */
  advance(delta, at, sampleGround, sheltered = false) {
    if (Number.isFinite(delta) && delta > 0) this._trafficTime += delta;
    updateNightTraffic(this.uniforms, this._trafficTime);
    this.driftClouds(delta);
    this.precipitation.advance(delta);
    if (at) this.precipitation.follow(at, sheltered);
    this.debris.advance(delta);
    if (at) this.debris.follow(at, sampleGround);
  }

  /** Pousse les nuages de `seconds` de vent, dans sa direction et à son allure. */
  driftClouds(seconds) {
    if (!(Number.isFinite(seconds) && seconds > 0)) return;
    const { direction, speed } = this.wind;
    const step = CLOUD_DRIFT * speed * seconds;
    this.uniforms.uCloudOffset.value.x += direction[0] * step;
    this.uniforms.uCloudOffset.value.y += direction[1] * step;
  }

  /** Garde le dôme centré sur la caméra : il ne doit jamais être « atteint ». */
  followCamera(camera) {
    this.sky.position.copy(camera.position);
  }

  /**
   * Recentre la boîte d'ombres sur un point, aligné sur la grille de texels.
   * @param {{x:number,y:number,z:number}} point Généralement devant l'observateur.
   * @param {Object} [camera] Celle de l'image à venir : seuls les projeteurs dont
   *        l'ombre peut y tomber seront dessinés. Omise, tous ceux de la boîte.
   */
  followShadow(point, camera = null) {
    this.casters.camera = camera;
    // Carte gardée d'une image à l'autre par l'application : un plan qui saute la périme.
    if (camera && this._renderer && !this.casters.covers(camera)) this._renderer.shadowMap.needsUpdate = true;
    this._shadowCenter = snapToShadowTexels(
      point,
      this._lightDir || this._sunDir || { x: 0, y: 1, z: 0 },
      SHADOW_RADIUS_M,
      this.shadowMapSize
    );
    this._placeSun();
  }

  /**
   * Relief qui porte ombre sur toute son étendue (`FarRelief.shadowGrid`), ou `null`.
   * @param {{heights: Float32Array, side: number, step: number, x: number, z: number}|null} grid
   */
  setReliefGrid(grid) {
    if (grid === this._relief) return;
    this._relief = grid;
    this._reliefDir = null;
    this._shadeRelief();
  }

  /** Recalcule les cotes d'ombre quand la grille change ou que la lumière a tourné d'un quart de degré. */
  _shadeRelief() {
    const grid = this._relief;
    const dir = this._lightDir;
    if (!grid || !dir) {
      this.sunShadow.setRelief(null);
      return;
    }
    const last = this._reliefDir;
    if (last && last.x * dir.x + last.y * dir.y + last.z * dir.z > RELIEF_TURN_COS) return;
    this._reliefOut = reliefShadowHeights(grid, dir, this._reliefOut?.length === grid.heights.length ? this._reliefOut : undefined);
    this.sunShadow.setRelief(this._reliefOut, grid);
    this._reliefDir = { ...dir };
  }

  /**
   * Pose la lumière au-dessus du centre d'ombres, dans la direction du soleil.
   * Une lumière directionnelle n'a pas de position au sens physique : seule
   * compte la direction position → cible. La position sert uniquement à placer
   * la caméra d'ombres, qui, elle, doit rester collée à ce qu'on regarde.
   */
  _placeSun() {
    const dir = this._lightDir || this._sunDir;
    if (!dir) return;
    const c = this._shadowCenter;
    this.sun.position.set(
      c.x + dir.x * SHADOW_DISTANCE_M,
      c.y + Math.max(dir.y, 0.05) * SHADOW_DISTANCE_M,
      c.z + dir.z * SHADOW_DISTANCE_M
    );
    this.sun.target.position.set(c.x, c.y, c.z);
    this.sun.target.updateMatrixWorld();
  }

  /**
   * Applique l'ambiance : palette de l'application + soleil réel.
   *
   * @param {Object} options
   * @param {SkyPalette} [options.palette] Palette d'ambiance. Omise, la dernière reçue est reconduite.
   * @param {Date}   options.date Heure à simuler.
   * @param {number} options.lat
   * @param {number} options.lng
   * @param {Object} [options.weather] Change le temps qu'il fait en vol. Omis, le dernier reçu est reconduit.
   * @param {number} [options.dayForNight] Nuit américaine, de 0 à 1 : la nuit
   *        reste la nuit (voûte, lune, fenêtres, `nightMix` inchangé), mais le
   *        décor y est éclairé par la lune, avec ses ombres, et le ciel
   *        éclairci. Sans effet de jour. Omis, la dernière valeur est reconduite.
   * @param {number} [options.duskForDay] Jour assombri, de 0 à 1, miroir de la
   *        nuit américaine : le jour reste le jour (soleil, `nightMix` inchangé,
   *        lampes éteintes), mais la voûte et le brouillard descendent ensemble
   *        à la luminance d'un soleil bas, et l'éclairage est plafonné. Sans
   *        effet de nuit. Omis, la dernière valeur est reconduite.
   */
  update({ palette, date, lat, lng, weather = undefined, dayForNight = undefined, duskForDay = undefined }) {
    if (palette) this.palette = palette;
    if (weather !== undefined) this.setWeather(weather);
    if (dayForNight !== undefined) this.dayForNight = Math.min(1, Math.max(0, Number(dayForNight) || 0));
    const americanNight = this.dayForNight;
    if (duskForDay !== undefined) this.duskForDay = Math.min(1, Math.max(0, Number(duskForDay) || 0));
    const dimDay = this.duskForDay;

    const dir = sunDirection(date, lat, lng);
    this._sunDir = dir;

    // Calculée avant la couleur de brouillard, pour la corriger (sinon la
    // voûte bascule sur sa palette nocturne pendant que l'horizon reste
    // éclairé de jour). Bien avant que le soleil soit très bas, sinon le ciel resterait noir au crépuscule.
    const nightMix = smoothstep(NIGHT_START_Y, -0.12, dir.y);
    this.nightMix = nightMix;
    this.uniforms.uNightMix.value = nightMix;
    const moon = moonDirection(date, lat, lng);
    this._moonDir = moon;
    this.uniforms.uMoonDirection.value.set(moon.x, moon.y, moon.z);
    this.uniforms.uMoonGlow.value = moonIllumination(dir, moon) * smoothstep(-MOON_SET_Y, MOON_SET_Y, moon.y);
    this.uniforms.uStarGain.value = 1 - DAY_FOR_NIGHT_STAR_FADE * americanNight;
    this.uniforms.uNightVeil.value = nightCloudVeil(this.weather);

    const nightZenith = liftNightColor(
      hexToLinear(this.palette.nightZenith),
      DAY_FOR_NIGHT_ZENITH_LUMINANCE,
      americanNight
    );
    const nightHorizon = liftNightColor(
      hexToLinear(this.palette.nightHorizon),
      DAY_FOR_NIGHT_HORIZON_LUMINANCE,
      americanNight
    );
    this._nightZenith = nightZenith;
    // Le ciel et l'horizon recalculé ici lisent la même turbidité : sinon couture.
    const sky = weatherSkyParameters(skyParameters(dir.y), this.weather);
    sky.turbidity *= this.palette.turbidity ?? 1;
    this._skyGain = SKY_GAIN * skyAdaptation(dir.y);
    const overcast = overcastOf(this.weather);
    const hazeWhite = hazeWhiteness(this.weather);
    const murk = Math.max(overcast, hazeWhite);
    // Élévation où la couleur d'horizon est lue : un sinus, donc jamais au-delà de 1.
    const sampleBand = Math.max(
      mix(HORIZON_BAND, MURKY_HORIZON_BAND, overcast),
      mix(HORIZON_BAND, HAZE_HORIZON_BAND, hazeWhite)
    );
    // Brume fermée : la bande monte au-delà du zénith, le ciel disparaît.
    // Le gain porte à la fois la voûte (`uSkyGain`) et l'horizon lu ci-dessous
    // pour le brouillard : les baisser ensemble évite toute couture.
    if (dimDay > 0) {
      const horizonLum = luminance(
        HORIZON_SAMPLE_AZIMUTHS.reduce((sum, azimuth) => {
          preethamRadiance(dir.y, sampleBand, azimuth, sky).forEach((c, i) => (sum[i] += (c * this._skyGain) / HORIZON_SAMPLE_AZIMUTHS.length));
          return sum;
        }, [0, 0, 0])
      );
      this._skyGain *= duskSkyFactor(horizonLum, DUSK_FOR_DAY_HORIZON_LUMINANCE, dimDay);
    }
    const horizonBand = Math.max(sampleBand, mix(HORIZON_BAND, CLOSED_HAZE_BAND, hazeClosure(this.weather)));
    const paletteFog = hexToLinear(this.palette.fog);
    const weatheredFog = fogColorFor(paletteFog, this.weather);
    const dayFogColor = fogColorFor(
      tintByPalette(this._horizonSkyColor(dir.y, sampleBand, sky, HORIZON_SAMPLE_AZIMUTHS), paletteFog),
      this.weather
    );
    this._sunwardSky = this._horizonSkyColor(dir.y, sampleBand, sky, [0]);
    const twilight = smoothstep(TWILIGHT_END_Y, 0, dir.y);
    const dusk = twilightGlow(weatheredFog, twilight * Math.exp(Math.min(0, dir.y) / TWILIGHT_FALLOFF_Y));
    this._twilightGlow = dusk;
    this.uniforms.uTwilight.value = twilight;
    this.uniforms.uSkyGain.value = this._skyGain;
    this.uniforms.uTwilightHorizon.value.setRGB(...dusk.horizon);
    this.uniforms.uTwilightZenith.value.setRGB(...dusk.zenith);
    // nightHorizon, pas nightZenith : le brouillard occupe la bande basse du
    // ciel ; la lueur y est prise en moyenne entre côté soleil et côté opposé.
    const side = (1 + TWILIGHT_ANTISOLAR) / 2;
    const nightFog = acesFilmic(
      [0, 1, 2].map((i) => nightHorizon[i] + dusk.horizon[i] * side),
      this.exposure,
      this.saturation
    );
    const fogColor = [0, 1, 2].map((i) => mix(dayFogColor[i], nightFog[i], nightMix));

    this.fog.color.setRGB(fogColor[0], fogColor[1], fogColor[2]);
    this.fog.density = this.fogDensity();
    this.uniforms.uHorizonColor.value.setRGB(fogColor[0], fogColor[1], fogColor[2]);
    this.uniforms.uHorizonBlend.value = mix(HORIZON_BLEND, 1, murk);
    this.uniforms.uHorizonBand.value = horizonBand;
    this.uniforms.uNightZenith.value.setRGB(nightZenith[0], nightZenith[1], nightZenith[2]);
    this.uniforms.uNightHorizon.value.setRGB(nightHorizon[0], nightHorizon[1], nightHorizon[2]);
    const horizonGrey = luminance(nightHorizon);
    this.uniforms.uNightCloud.value.setRGB(
      ...nightHorizon.map((c) => mix(c, horizonGrey, NIGHT_CLOUD_DESATURATION) * NIGHT_CLOUD_GAIN)
    );

    // Le modèle lit la position du soleil, pas seulement sa direction.
    this._sunPosition.set(dir.x, dir.y, dir.z).multiplyScalar(SUN_DISTANCE);
    this.uniforms.sunPosition.value.copy(this._sunPosition);

    this.uniforms.turbidity.value = sky.turbidity;
    this.uniforms.rayleigh.value = sky.rayleigh;
    this.uniforms.mieCoefficient.value = sky.mieCoefficient;
    this.uniforms.mieDirectionalG.value = sky.mieDirectionalG;
    this.uniforms.cloudCoverage.value = this.weather.cloudCover;
    this.uniforms.cloudDensity.value = this.weather.cloudDensity;

    // Soleil rasant : l'ombre d'un arbre dépasserait la boîte et se coupe net.
    // Ciel entièrement bouché : plus de disque solaire pour un contour net.
    // En nuit américaine, la lumière directe passe à la lune une fois le soleil
    // couché, et porte ses ombres : c'est l'éclairage franc et froid qui fait
    // lire la scène comme une nuit plutôt que comme un jour terne. Lune trop
    // basse ou absente, la lumière vient de l'opposé du soleil : le réglage
    // promet une nuit éclairée, toutes les nuits.
    const moonlit = americanNight > 0 && dir.y < 0;
    const moonUp = moon.y > SHADOW_MIN_SUN_Y;
    this._lightDir = !moonlit ? dir : moonUp ? moon : { x: -dir.x, y: -dir.y, z: -dir.z };
    this.sun.castShadow = this._lightDir.y > SHADOW_MIN_SUN_Y && castsShadow(this.weather);
    this._shadeRelief();

    const clearLight = lightingFor(dir.y, americanNight, dimDay);
    const light = weatherLighting(clearLight, this.weather);
    const [r, g, b] = sunlightColor(light.warmth, light.nightBlend);
    this.sun.color.setRGB(r, g, b);
    const handover =
      smoothstep(0, DAY_FOR_NIGHT_HANDOVER_Y, Math.abs(dir.y)) *
      (moonlit ? smoothstep(0, DAY_FOR_NIGHT_HANDOVER_Y, Math.abs(moon.y - SHADOW_MIN_SUN_Y)) : 1);
    // L'air du pays ne règle que le jour : la nuit garde la lumière de la lune.
    const day = 1 - clearLight.nightBlend;
    this.sun.intensity = light.sun * mix(1, handover, americanNight) * mix(1, this.palette.sun ?? 1, day);
    this.ambient.intensity = light.ambient * mix(1, this.palette.ambient ?? 1, day);

    // La perspective aérienne lit la couleur de jour, pas déjà mélangée à la
    // nuit : la part de nuit est appliquée ensuite, comme le fait la voûte.
    this._publishAerialFog(dayFogColor, [r, g, b], dir, nightMix);

    // L’ombre s’efface en opacité avant de s’éteindre en tout ou rien : sinon un nuage ou le soleil qui descend la ferait disparaître d’un coup.
    if (this.sun.shadow && 'intensity' in this.sun.shadow) {
      const low = smoothstep(SHADOW_MIN_SUN_Y, SHADOW_FADE_SUN_Y, this._lightDir.y);
      this.sun.shadow.intensity = light.shadow * low * (moonlit ? americanNight : 1);
    }

    // La pluie prend la couleur de la lumière qui la traverse, avec un second
    // facteur pour la nuit (le brouillard ne s'assombrit pas seul au coucher).
    // `RAIN_GREY_LINEAR` est un plancher, pas une teinte fixe.
    const glow = 1 - this.nightMix * 0.72;
    const rainGlow = mix(1, this.palette.precipitationNightTint ?? DEFAULT_SKY_PALETTE.precipitationNightTint, this.nightMix);
    this.precipitation.setTint({
      r: Math.max(RAIN_GREY_LINEAR[0], Math.min(1, fogColor[0] + 0.18)) * rainGlow,
      g: Math.max(RAIN_GREY_LINEAR[1], Math.min(1, fogColor[1] + 0.18)) * rainGlow,
      b: Math.max(RAIN_GREY_LINEAR[2], Math.min(1, fogColor[2] + 0.2)) * rainGlow,
    });

    // Même assombrissement nocturne, sans le rapprochement vers le brouillard (une feuille n'est pas de l'eau).
    this.debris.setTint({
      r: this._debrisBaseTint[0] * glow,
      g: this._debrisBaseTint[1] * glow,
      b: this._debrisBaseTint[2] * glow,
    });

    this._placeSun();
  }

  /**
   * Repasse à la perspective aérienne les trois couleurs qu'elle ne sait pas
   * dériver seule : l'air vers le haut, l'air dans l'axe du soleil, la part
   * de nuit. Vers le haut, la nuit vise `nightZenith`, pas `nightHorizon`
   * (déjà la couleur d'horizon du brouillard).
   *
   * @param {[number,number,number]} dayFog Couleur d'horizon de jour, linéaire.
   * @param {[number,number,number]} sunRgb Couleur de la lumière directe, linéaire.
   * @param {{x:number,y:number,z:number}} sunDir Direction du soleil.
   * @param {number} nightMix Part de nuit, de 0 à 1.
   */
  _publishAerialFog(dayFog, sunRgb, sunDir, nightMix) {
    const nightZenith = this._nightZenith || hexToLinear(this.palette.nightZenith);
    const sky = aerialSkyColor(dayFog);
    const glow = this._twilightGlow?.zenith || [0, 0, 0];
    const nightSky = acesFilmic([0, 1, 2].map((i) => nightZenith[i] + glow[i]), this.exposure, this.saturation);
    const skyColor = [0, 1, 2].map((i) => mix(sky[i], nightSky[i], nightMix));
    const sunColor = aerialSunColor(this._sunwardSky || dayFog, sunRgb);
    this.waterLight = {
      horizon: [this.fog.color.r, this.fog.color.g, this.fog.color.b],
      zenith: skyColor,
      sunward: sunColor,
      sunAmount: sunTintAmount(overcastOf(this.weather), nightMix),
      sunDirection: sunDir,
      sunColor: sunRgb,
      sunIntensity: sunDir.y > 0 ? this.sun.intensity * (1 - overcastOf(this.weather)) : 0,
      albedo: this.palette.water ?? null,
    };
    this.aerialFog.update({
      skyColor,
      // Luminance du ciel face au soleil, pas du brouillard : sinon le lointain
      // à contre-jour sort plus sombre que le ciel qui le surmonte.
      sunColor,
      sunDir,
      sunAmount: sunTintAmount(overcastOf(this.weather), nightMix),
      whiteness: hazeWhiteness(this.weather),
    });
  }

  /**
   * Couleur affichée du ciel de Preetham au haut de la bande d'horizon, là où
   * le raccord cède la place au ciel pur, moyennée sur des écarts au soleil.
   */
  _horizonSkyColor(sunY, band, params, azimuths) {
    const sum = [0, 0, 0];
    for (const azimuth of azimuths) {
      const radiance = preethamRadiance(sunY, band, azimuth, params).map((c) => c * this._skyGain);
      acesFilmic(radiance, this.exposure, this.saturation).forEach((c, i) => (sum[i] += c));
    }
    return sum.map((c) => c / azimuths.length);
  }

  /** Couleur de fond à donner au renderer (évite un flash noir au montage). */
  get clearColor() {
    return this.fog.color;
  }

  /**
   * L'air du pays (`palette.haze`) ne règle que le ciel clair, qui suit le
   * rayon courant ; la météo (couvert, pluie, brume) s'y ajoute entière, à
   * l'unité du rayon de départ, pour qu'un brouillard reste dense quel que
   * soit le pays ou le relief lointain.
   */
  fogDensity() {
    const weatherExtra = fogScale(this.weather) - 1;
    return this.baseFogDensity * (this.palette.haze ?? 1) + this.weatherFogUnit * weatherExtra;
  }

  /** Change la distance de disparition : le brouillard suit ce qu'il y a à voir. */
  setFogRadius(radius) {
    if (!(radius > 0) || radius === this.fogRadius) return;
    this.fogRadius = radius;
    this.baseFogDensity = 1.7 / radius;
    this.fog.density = this.fogDensity();
  }

  dispose() {
    this.precipitation.dispose();
    this.debris.dispose();
    this.scene.remove(this.sky);
    this.scene.remove(this.sun);
    this.scene.remove(this.sun.target);
    this.scene.remove(this.ambient);
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.sun.dispose?.();
    this.sunShadow.dispose();
    this.ambient.dispose?.();
    this.scene.fog = null;
  }
}
