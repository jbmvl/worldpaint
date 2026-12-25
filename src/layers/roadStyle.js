/*
 * roadStyle — ce qu'une entité `transportation` dit de sa chaussée : son
 * profil, sa largeur, son sens, et si l'habitat la dessine.
 *
 * Lecture pure, sans maillage : la carte du sol, le bâti et le filtre des voies
 * de ville jugent une voie ici, comme le réseau qui la dessine
 * (`roadNetwork`), et aucun n'a à importer ce dernier.
 */
import { workCodeFor, roadLevelFor } from './roadWorks.js';
import { defaultTheme } from '../themes/default.js';

/** Portée du réseau autour de l'observateur, en mètres. */
export const ROAD_RADIUS_M = 900;

/** Vrai si le profil de chaussée est revêtu : tout ce qui n'est pas un sol tassé. Fonction pure. */
export function isPaved(profile, roads = defaultTheme.roads) {
  return !roads.surfaces[profile?.surface || 'asphalt']?.trodden;
}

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
