/*
 * snowCover — le manteau neigeux du sol, décidé par l'altitude et la pente.
 *
 * Le même calcul, sur les mêmes uniformes, sert la bulle (`terrainMaterial.js`)
 * et le relief lointain (`farRelief.js`) : une limite qui différerait entre les
 * deux se lirait en marche à la jointure. La limite est cassée par un bruit de
 * valeur ancré au monde : le shader lit la position de scène décalée de
 * l'origine du repère (`uSnowOrigin`), ramenée modulo la période du bruit pour
 * rester dans la précision d'un flottant.
 *
 * Seul le sol nu de la carte prend la neige : la chaussée est un ruban posé
 * dessus (donc déneigée), l'eau garde son rendu, et une paroi trop raide pour
 * la retenir reste roche.
 */

/**
 * Réglages de repli : sans tranche `terrain.snow`, pas de neige.
 * `lineM` : altitude où la moitié du sol est blanche ; `fadeM` : demi-largeur
 * de la transition ; `steep` : pente de facette (1 − n.y) où la neige glisse ;
 * `depthM` : épaisseur du manteau là où le sol est tout blanc, sous laquelle
 * une plante disparaît ; `pathShare` : part du manteau que prend un chemin de
 * terre, qui garde une trace plus sombre que le sol.
 */
const NO_SNOW = { lineM: 0, fadeM: 1, steep: [0.3, 0.45], strength: 0, albedo: [0, 0, 0], depthM: 0, pathShare: 0 };

/** Les réglages complets, ceux du thème par-dessus le repli. */
export function snowLook(snow) {
  return snow ? { ...NO_SNOW, ...snow } : NO_SNOW;
}

/** Côtés des mailles des deux octaves du bruit, et nombre de mailles avant qu'il se répète. */
const OCTAVES_M = [320, 80];
const WRAP_CELLS = 256;
const PERIOD_M = OCTAVES_M[0] * WRAP_CELLS;

/**
 * Coin du repère en mètres du monde Web Mercator, modulo la période du bruit.
 * @param {{origin:{x:number,y:number}, scale:number}} frame
 */
export function snowOrigin(frame) {
  const wrap = (v) => ((v % PERIOD_M) + PERIOD_M) % PERIOD_M;
  return [wrap(frame.origin.x * frame.scale), wrap(frame.origin.y * frame.scale)];
}

/**
 * Uniformes du manteau : `uSnowLine` (ligne, fondu, pente début, pente fin),
 * `uSnowAlbedo` (rgb, force), `uSnowOrigin` (`snowOrigin`).
 */
export function snowUniforms(THREE, snow) {
  const s = snowLook(snow);
  return {
    uSnowOrigin: { value: new THREE.Vector2() },
    uSnowLine: { value: new THREE.Vector4(s.lineM, Math.max(1, s.fadeM), s.steep[0], s.steep[1]) },
    uSnowAlbedo: { value: new THREE.Vector4(...s.albedo, s.strength) },
  };
}

/** Recale des uniformes déjà créés (`snowUniforms`) sur d'autres réglages. */
export function setSnowUniforms(uniforms, snow) {
  const s = snowLook(snow);
  uniforms.uSnowLine.value.set(s.lineM, Math.max(1, s.fadeM), s.steep[0], s.steep[1]);
  uniforms.uSnowAlbedo.value.set(...s.albedo, s.strength);
}

/**
 * `snowShare(pos, steep)` : part de neige en `pos` (scène, y en mètres
 * d'altitude), pour une facette de pente `steep` (1 − |n.y|).
 * Deux octaves de bruit de valeur décalent la limite d'au plus un fondu : elle
 * festonne au lieu de suivre une courbe de niveau.
 */
export const SNOW_COVER_GLSL = `
  uniform vec4 uSnowLine;
  uniform vec4 uSnowAlbedo;
  uniform vec2 uSnowOrigin;
  float snowHash(vec2 p) {
    p = mod(p, ${WRAP_CELLS}.0);
    p = fract(p * vec2(0.1031, 0.1030));
    p += dot(p, p.yx + 33.33);
    return fract((p.x + p.y) * p.x);
  }
  float snowNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(snowHash(i), snowHash(i + vec2(1.0, 0.0)), u.x),
               mix(snowHash(i + vec2(0.0, 1.0)), snowHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float snowShare(vec3 pos, float steep) {
    if (uSnowAlbedo.a <= 0.0) return 0.0;
    vec2 ground = pos.xz + uSnowOrigin;
    float n = 0.65 * snowNoise(ground / ${OCTAVES_M[0]}.0) + 0.35 * snowNoise(ground.yx / ${OCTAVES_M[1]}.0) - 0.5;
    float height = smoothstep(-1.0, 1.0, (pos.y - uSnowLine.x) / uSnowLine.y + 2.0 * n);
    return height * (1.0 - smoothstep(uSnowLine.z, uSnowLine.w, steep)) * uSnowAlbedo.a;
  }
`;

const fract = (v) => v - Math.floor(v);
const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function snowHash(px, py) {
  const wrap = (v) => v - WRAP_CELLS * Math.floor(v / WRAP_CELLS);
  let x = fract(wrap(px) * 0.1031);
  let y = fract(wrap(py) * 0.103);
  const d = x * (y + 33.33) + y * (x + 33.33);
  x += d;
  y += d;
  return fract((x + y) * x);
}

function snowNoise(px, py) {
  const ix = Math.floor(px), iy = Math.floor(py);
  const fx = px - ix, fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const lerp = (a, b, t) => a + (b - a) * t;
  return lerp(lerp(snowHash(ix, iy), snowHash(ix + 1, iy), ux),
    lerp(snowHash(ix, iy + 1), snowHash(ix + 1, iy + 1), ux), uy);
}

/**
 * Le pendant CPU de `snowShare` : ce qui pousse, se pose ou se couvre sous la
 * neige lit la même limite que le sol. Calcul en double, le GLSL en simple :
 * l'écart reste sous le pour-cent de la transition.
 * @param {Object|null} snow Tranche `terrain.snow` du thème.
 * @param {[number, number]} origin `snowOrigin(frame)`.
 * @param {number} x @param {number} y Altitude, en mètres. @param {number} z
 * @param {number} [steep] Pente de facette (1 − |n.y|).
 */
export function snowShareAt(snow, origin, x, y, z, steep = 0) {
  const s = snowLook(snow);
  if (s.strength <= 0) return 0;
  const gx = x + origin[0], gz = z + origin[1];
  const n = 0.65 * snowNoise(gx / OCTAVES_M[0], gz / OCTAVES_M[0]) + 0.35 * snowNoise(gz / OCTAVES_M[1], gx / OCTAVES_M[1]) - 0.5;
  const height = smoothstep(-1, 1, (y - s.lineM) / Math.max(1, s.fadeM) + 2 * n);
  return height * (1 - smoothstep(s.steep[0], s.steep[1], steep)) * s.strength;
}

/**
 * Une plante de `height` mètres plantée en (x, y, z) est-elle sous la neige ?
 * L'épaisseur croît avec la part de neige : les plus basses disparaissent les
 * premières, et la limite des plantes suit celle du sol.
 * @param {Object|null} snow Tranche `terrain.snow` du thème.
 * @param {[number, number]} origin `snowOrigin(frame)`.
 */
export function snowBuriesAt(snow, origin, x, y, z, height) {
  const s = snowLook(snow);
  if (s.strength <= 0 || s.depthM <= 0) return false;
  return height <= snowShareAt(snow, origin, x, y, z) * s.depthM;
}
