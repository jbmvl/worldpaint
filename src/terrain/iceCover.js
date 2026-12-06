/*
 * iceCover — la glace des eaux du sol, là où la neige tient à leur cote.
 *
 * La carte des matières ne distingue pas un lac d'une rivière ou de la mer
 * (une seule matière `water`) : la règle est donc posée sur la cote seule.
 * L'eau du sol gèle où `snowSettled` (pente nulle) dit neige, c'est-à-dire
 * là où le sol est tout blanc à sa cote ; la mer, à zéro, n'y est jamais, et une
 * rivière de montagne à cette hauteur est le plus souvent prise elle aussi.
 * La bulle et le lointain lisent les mêmes uniformes et le même seuil.
 * Réglages : `terrain.ice` du thème, `null` hors hiver (chemin inchangé).
 */
import { snowSettledAt } from './snowCover.js';

/** Part de neige (pente nulle) où la glace commence et celle où elle est prise. */
export const ICE_EDGE = [0.35, 0.65];

const NO_ICE = { albedo: [0, 0, 0], sheen: 0, snowDust: 0 };

/** Les réglages complets, ceux du thème par-dessus le repli ; `enabled` dit si une glace existe. */
export function iceLook(ice) {
  return ice ? { ...NO_ICE, ...ice, enabled: 1 } : { ...NO_ICE, enabled: 0 };
}

/** `uIceAlbedo` (rgb, 1 si glace) et `uIceLook` (reflet du ciel, poudrage de neige). */
export function iceUniforms(THREE, ice) {
  const s = iceLook(ice);
  return {
    uIceAlbedo: { value: new THREE.Vector4(...s.albedo, s.enabled) },
    uIceLook: { value: new THREE.Vector4(s.sheen, s.snowDust, 0, 0) },
  };
}

/** `iceShare(pos)` : part gelée de l'eau en `pos` (scène, y en mètres d'altitude). Suppose `SNOW_COVER_GLSL`. */
export const ICE_COVER_GLSL = `
  uniform vec4 uIceAlbedo;
  uniform vec4 uIceLook;
  float iceShare(vec3 pos) {
    if (uIceAlbedo.a <= 0.0) return 0.0;
    return smoothstep(${ICE_EDGE[0]}, ${ICE_EDGE[1]}, snowSettled(pos, 0.0));
  }
`;

const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Le pendant CPU de `iceShare`.
 * @param {Object|null} snow Tranche `terrain.snow`. @param {Object|null} ice Tranche `terrain.ice`.
 */
export function iceShareAt(snow, ice, origin, x, y, z) {
  if (!ice) return 0;
  return smoothstep(ICE_EDGE[0], ICE_EDGE[1], snowSettledAt(snow, origin, x, y, z, 0));
}
