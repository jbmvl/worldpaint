/*
 * settings — les lieux de l'essai « décor préparé » et les réglages du monde.
 * Lu par la page (`demo/decor.html`) et par `scripts/prepare-decor.mjs` : un
 * décor préparé ne s'installe que dans un monde aux mêmes réglages.
 */
export const PLACES = {
  ventoux: { label: 'Ventoux', lng: 5.31908, lat: 44.15238, eye: { away: 95, up: 48 } },
  lyon: { label: 'Lyon', lng: 4.832, lat: 45.764, eye: { away: 130, up: 75 } },
};

/** Réglages d'une course de 1230 bornes. */
export const WORLD_OPTIONS = {
  elevation: { maxTiles: 24 },
  detail: { radius: 375 },
  view: { zoom: 15, blockSize: 3, segmentsByRing: [192, 96, 48] },
};
/** Portée du premier montage quand le décor se bâtit sur place ; le reste suit à l'image. */
export const NEAR_M = 150;

/** Source vectorielle, lue sur son TileJSON : ses adresses portent une date d'édition. */
export async function vectorSource() {
  const res = await fetch('https://tiles.openfreemap.org/planet');
  if (!res.ok) throw new Error(`tuiles vectorielles : HTTP ${res.status}`);
  const { tiles, maxzoom } = await res.json();
  return { tiles, maxZoom: maxzoom ?? 14 };
}
