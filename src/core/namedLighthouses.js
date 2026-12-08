/*
 * namedLighthouses — les phares posés à la main, à leur vraie place.
 *
 * Les tuiles ne portent pas `man_made=lighthouse` : les phares du décor sont
 * devinés sur le trait de côte (`buildCoastalLandmarks`). Un phare loin de la
 * mer n'y apparaît donc jamais ; ceux qu'une course doit montrer sont tenus
 * ici, par coordonnées OSM.
 */

export const NAMED_LIGHTHOUSES = Object.freeze([
  // Réplique du phare de Hoek van Holland, au col de l'Oberalp (2 044 m), près
  // de la source du Rhin. OSM : « Leuchtturm Rheinquelle ». Petite tour rouge
  // d'une dizaine de mètres : `kind` et `scale` suivent le vrai.
  { id: 'oberalp', name: 'Phare du col de l’Oberalp', lng: 8.671083, lat: 46.658516, kind: 'lighthouseRed', scale: 0.45 },
].map(Object.freeze));
