/*
 * surveyedLandmarks — les grands édifices relevés dans OpenStreetMap, chargés
 * par ville quand l'observateur en approche.
 *
 * Les tuiles ne disent ni la forme d'un toit ni la flèche d'un clocher ; les
 * relevés (`landmarks/`, écrits par `scripts/landmarks/extract.mjs`) les portent
 * avec la bibliothèque, sans requête à un service tiers. Une ville hors de
 * portée n'est jamais lue.
 */
import { LANDMARK_CITIES } from './landmarks/index.js';

const LOADED = new Map();

const metresBetween = (lng, lat, city) => Math.hypot(
  (city.lng - lng) * 111320 * Math.cos((lat * Math.PI) / 180), (city.lat - lat) * 110570);

/**
 * Nombre de relevés en cours de chargement, lisible par la page. Vite signale
 * tout fichier manquant par `vite:preloadError`, qu'une application peut traiter
 * en se rechargeant : tant que ce compteur n'est pas nul, le fichier manquant
 * est un décor facultatif et la page doit laisser passer.
 */
export const OPTIONAL_LOADS = Symbol.for('worldpaint.optionalLoads');

async function loadOptional(load) {
  globalThis[OPTIONAL_LOADS] = (globalThis[OPTIONAL_LOADS] ?? 0) + 1;
  try {
    return await load();
  } finally {
    globalThis[OPTIONAL_LOADS]--;
  }
}

/**
 * Les édifices des villes à portée. Un fichier qui ne se charge pas laisse le
 * bâti des tuiles en place : il n'arrête pas la construction.
 * @returns {Promise<Object[]>}
 */
export async function surveyedNear(lng, lat, rangeM, cities = LANDMARK_CITIES) {
  const near = cities.filter((city) => metresBetween(lng, lat, city) <= city.radiusM + rangeM);
  const lists = await Promise.all(near.map((city) => {
    if (!LOADED.has(city.load)) {
      LOADED.set(city.load, loadOptional(city.load).then((module) => module.default, () => {
        LOADED.delete(city.load);
        return [];
      }));
    }
    return LOADED.get(city.load);
  }));
  return lists.flat();
}
