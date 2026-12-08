/*
 * namedBuildings — les bâtiments tenus à la main, reconnus par un point.
 *
 * Un édifice qu'une course doit faire reconnaître, et que sa seule emprise
 * OSM rend quelconque, reçoit ici sa personnalité (`theme.personalities`).
 * Le point, en coordonnées OSM, désigne la plus petite emprise qui le
 * contient : elle prend l'allure, et ses parties contenues ou qui la touchent
 * aussi, sauf celles qu'un autre point désigne.
 */

export const NAMED_BUILDINGS = Object.freeze([
  // Hôtel Belvédère, dans le lacet de la Furka au-dessus du glacier du Rhône :
  // le corps de pierre (OSM, emprise longue de 11 m) et, au bout du lacet, la
  // rotonde basse du restaurant (OSM, partie de 8 m).
  { id: 'belvedere', name: 'Hotel Belvédère', lng: 8.38839, lat: 46.57666, kind: 'belvedere' },
  { id: 'belvedere-restaurant', name: 'Gletscher-Restaurant Belvedere', lng: 8.38820, lat: 46.57682, kind: 'belvedereRestaurant' },
].map(Object.freeze));
