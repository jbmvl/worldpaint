/*
 * Le filtre unique des voies que l'habitat ne dessine pas.
 *
 * `filterTownRoads` rend une vue de la source de tuiles où les entités
 * `transportation` que `hiddenInTown` écarte (voies piétonnes, chemins,
 * sentiers, escaliers, dessertes secondaires) ont disparu des lieux couverts
 * par le masque. Tout lecteur de la vue — chaussées, emprise routière du sol —
 * ne voit donc jamais ces voies : elles n'entrent ni dans le graphe, ni dans le
 * déblai, ni dans la carte.
 *
 * Le lieu est jugé au milieu de chaque ligne, une fois : sonder chaque sommet
 * coûterait un lancer de rayon par mètre. Les tunnels ne sont retirés que si
 * `tunnelUrban` est donné, et seulement là où lui couvre : la voirie les juge
 * elle-même, parce qu'elle garde ceux qui passent sous un bâtiment.
 */
import { lngToTileX, latToTileY } from '../core/tileMath.js';
import { roadStyleFor, roadLines, hiddenInTown } from './roadNetwork.js';
import { WORK_TUNNEL } from './roadWorks.js';

/**
 * @param {Object} source Source de tuiles (`forEachFeature` et/ou `forEachFeatureSteps`).
 * @param {Object} options
 * @param {Object|null} options.urban `UrbanMask` de la voirie, où les voies piétonnes, chemins et dessertes secondaires disparaissent.
 * @param {Object} options.profiles `theme.roads.profiles`.
 * @param {Object} options.frame Repère local de la bulle.
 * @param {Object|null} [options.tunnelUrban] `UrbanMask` de la ville, où les tunnels disparaissent aussi.
 * @returns {Object} la même source si aucun masque ne s'applique.
 */
export function filterTownRoads(source, { urban, profiles, frame, tunnelUrban = null }) {
  const byKind = !!urban?.any;
  const byTunnel = !!tunnelUrban?.any;
  if (!source || (!byKind && !byTunnel)) return source;
  const { origin, scale, zoom } = frame;

  const covered = (mask, line) => {
    const [lng, lat] = line[Math.floor(line.length / 2)];
    return mask.covers((lngToTileX(lng, zoom) - origin.x) * scale, (latToTileY(lat, zoom) - origin.y) * scale);
  };

  const visible = (geometry, properties) => {
    const style = roadStyleFor(properties, profiles);
    if (!style) return geometry;
    const mask = byKind && hiddenInTown(properties, style) ? urban
      : byTunnel && style.works === WORK_TUNNEL ? tunnelUrban : null;
    if (!mask) return geometry;
    const lines = roadLines(geometry);
    const kept = lines.filter((line) => !Array.isArray(line) || line.length < 2 || !covered(mask, line));
    if (kept.length === lines.length) return geometry;
    return kept.length ? { type: 'MultiLineString', coordinates: kept } : null;
  };
  const through = (layer, callback) => (layer !== 'transportation' ? callback : (geometry, properties, ...rest) => {
    const shown = visible(geometry, properties);
    if (shown) callback(shown, properties, ...rest);
  });

  const view = Object.create(source);
  if (source.forEachFeatureSteps) {
    view.forEachFeatureSteps = function* (layer, tiles, callback, keep) {
      return yield* source.forEachFeatureSteps(layer, tiles, through(layer, callback), keep);
    };
  }
  if (source.forEachFeature) {
    view.forEachFeature = (layer, tiles, callback, keep) => source.forEachFeature(layer, tiles, through(layer, callback), keep);
  }
  return view;
}
