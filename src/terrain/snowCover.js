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
 * terre, qui garde une trace plus sombre que le sol ; `noise` : décalage
 * maximal de la limite par le bruit, en fondus (0 : la limite suit la courbe
 * de niveau) ; `layerM` : épaisseur de la couche posée sur les toits, murets et
 * houppes, atteinte `layerRiseM` au-dessus de la cote où le sol devient tout
 * blanc (`snowLayerAt`) ; à cette cote, elle n'est qu'une peinture.
 */
const NO_SNOW = { lineM: 0, fadeM: 1, steep: [0.3, 0.45], strength: 0, albedo: [0, 0, 0], depthM: 0, pathShare: 0, noise: 1, layerM: 0, layerRiseM: 1 };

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
 * `uSnowAlbedo` (rgb, force), `uSnowNoise` (`noise`), `uSnowOrigin` (`snowOrigin`).
 */
export function snowUniforms(THREE, snow) {
  const s = snowLook(snow);
  return {
    uSnowOrigin: { value: new THREE.Vector2() },
    uSnowLine: { value: new THREE.Vector4(s.lineM, Math.max(1, s.fadeM), s.steep[0], s.steep[1]) },
    uSnowAlbedo: { value: new THREE.Vector4(...s.albedo, s.strength) },
    uSnowNoise: { value: s.noise },
  };
}

/** Recale des uniformes déjà créés (`snowUniforms`) sur d'autres réglages. */
export function setSnowUniforms(uniforms, snow) {
  const s = snowLook(snow);
  uniforms.uSnowLine.value.set(s.lineM, Math.max(1, s.fadeM), s.steep[0], s.steep[1]);
  uniforms.uSnowAlbedo.value.set(...s.albedo, s.strength);
  uniforms.uSnowNoise.value = s.noise;
}

/**
 * `snowShare(pos, steep)` : part de neige en `pos` (scène, y en mètres
 * d'altitude), pour une facette de pente `steep` (1 − |n.y|).
 * Deux octaves de bruit de valeur décalent la limite d'au plus `noise` fondus :
 * elle festonne au lieu de suivre une courbe de niveau.
 * `snowSettled(pos, steep)` : la même part, mais nulle tant que le sol n'est pas
 * tout blanc à cette cote. Seul le sol se fond dans la transition ; ce qui se
 * pose dessus (toits, chemins, glace, plantes ensevelies) n'y prend
 * pas de neige à demi, qui se lirait en transparence.
 */
export const SNOW_COVER_GLSL = `
  uniform vec4 uSnowLine;
  uniform vec4 uSnowAlbedo;
  uniform float uSnowNoise;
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
  float snowLevel(vec3 pos) {
    vec2 ground = pos.xz + uSnowOrigin;
    float n = 0.65 * snowNoise(ground / ${OCTAVES_M[0]}.0) + 0.35 * snowNoise(ground.yx / ${OCTAVES_M[1]}.0) - 0.5;
    return (pos.y - uSnowLine.x) / uSnowLine.y + 2.0 * uSnowNoise * n;
  }
  float snowHeight(vec3 pos) {
    return smoothstep(-1.0, 1.0, snowLevel(pos));
  }
  float snowLayer(vec3 pos, float riseM) {
    return clamp((snowLevel(pos) - 1.0) * uSnowLine.y / riseM, 0.0, 1.0);
  }
  float snowSlope(float steep) {
    return (1.0 - smoothstep(uSnowLine.z, uSnowLine.w, steep)) * uSnowAlbedo.a;
  }
  float snowShare(vec3 pos, float steep) {
    if (uSnowAlbedo.a <= 0.0) return 0.0;
    return snowHeight(pos) * snowSlope(steep);
  }
  float snowSettled(vec3 pos, float steep) {
    if (uSnowAlbedo.a <= 0.0) return 0.0;
    return step(1.0, snowHeight(pos)) * snowSlope(steep);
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
  return snowHeightAt(s, origin, x, y, z) * snowSlopeAt(s, steep);
}

/**
 * Le pendant CPU de `snowSettled` : la part de neige de ce qui se pose sur le
 * sol, nulle tant que le sol n'est pas tout blanc à cette cote.
 */
export function snowSettledAt(snow, origin, x, y, z, steep = 0) {
  const s = snowLook(snow);
  if (s.strength <= 0 || snowHeightAt(s, origin, x, y, z) < 1) return 0;
  return snowSlopeAt(s, steep);
}

function snowLevelAt(s, origin, x, y, z) {
  const gx = x + origin[0], gz = z + origin[1];
  const n = 0.65 * snowNoise(gx / OCTAVES_M[0], gz / OCTAVES_M[0]) + 0.35 * snowNoise(gz / OCTAVES_M[1], gx / OCTAVES_M[1]) - 0.5;
  return (y - s.lineM) / Math.max(1, s.fadeM) + 2 * s.noise * n;
}

function snowHeightAt(s, origin, x, y, z) {
  return smoothstep(-1, 1, snowLevelAt(s, origin, x, y, z));
}

/**
 * Épaisseur, en mètres, de la couche posée sur ce qui est à cette cote : nulle
 * où le sol devient tout blanc, croissant linéairement jusqu'à `layerM`
 * `layerRiseM` plus haut. Le pendant GLSL est `snowLayer`.
 * @param {Object|null} snow Tranche `terrain.snow` du thème.
 * @param {[number, number]} origin `snowOrigin(frame)`.
 */
export function snowLayerAt(snow, origin, x, y, z) {
  const s = snowLook(snow);
  if (s.strength <= 0 || s.layerM <= 0) return 0;
  const above = (snowLevelAt(s, origin, x, y, z) - 1) * Math.max(1, s.fadeM);
  return s.layerM * Math.min(1, Math.max(0, above / Math.max(1, s.layerRiseM)));
}

function snowSlopeAt(s, steep) {
  return (1 - smoothstep(s.steep[0], s.steep[1], steep)) * s.strength;
}

/**
 * Une plante de `height` mètres plantée en (x, y, z) est-elle sous la neige ?
 * Seulement là où le sol est tout blanc (`snowSettledAt`), sous l'épaisseur
 * `depthM`.
 * @param {Object|null} snow Tranche `terrain.snow` du thème.
 * @param {[number, number]} origin `snowOrigin(frame)`.
 */
export function snowBuriesAt(snow, origin, x, y, z, height) {
  const s = snowLook(snow);
  if (s.strength <= 0 || s.depthM <= 0) return false;
  return height <= snowSettledAt(snow, origin, x, y, z) * s.depthM;
}

/**
 * Un chaperon de neige sur le couronnement d'un balayage (`profile`, sommets à
 * partir de `base`) : les sommets du haut de la section prennent la part du sol
 * tout blanc à leur cote, comme les toits, et montent de l'épaisseur de la
 * couche ; les flancs gardent leur matière.
 * @param {{positions: number[], colors: number[]}} buffer
 */
export function snowOnSweptCrest(buffer, base, profile, snow, origin) {
  if (!snow?.strength) return;
  const top = Math.max(...profile.map((p) => p.up));
  const crest = profile.flatMap((p, c) => (p.up === top ? [c] : []));
  const { positions, colors } = buffer;
  const cols = profile.length;
  const [ar, ag, ab] = snow.albedo;
  for (let v = base; v < positions.length / 3; v += cols) {
    for (const c of crest) {
      const i = (v + c) * 3;
      const t = snowSettledAt(snow, origin, positions[i], positions[i + 1], positions[i + 2]);
      if (t <= 0) continue;
      positions[i + 1] += snowLayerAt(snow, origin, positions[i], positions[i + 1], positions[i + 2]) * t;
      colors[i] += (ar - colors[i]) * t;
      colors[i + 1] += (ag - colors[i + 1]) * t;
      colors[i + 2] += (ab - colors[i + 2]) * t;
    }
  }
}

/**
 * Normale (cosinus au zénith) où la neige commence à tenir, puis couvre, sous
 * un sol tout blanc ; part de blanc au plus. Dans la transition du sol, le seuil
 * remonte vers le zénith : seuls les dessus les plus plats sont blancs.
 */
const FOLIAGE_SNOW_UP = ['0.0', '0.2'];
const FOLIAGE_SNOW_COVER = '0.88';
/** Ce qu'une surface rugueuse (aiguilles d'un étage de sapin) ajoute à son cosinus : elle retient la neige sur une pente plus raide. */
const FOLIAGE_SNOW_GRIP = '0.4';

/** Attribut par sommet, de 0 (lisse) à 1 (rugueux), lu quand `installFoliageSnow` le demande. */
export const SNOW_GRIP_ATTRIBUTE = 'aSnowGrip';

/** Attribut par sommet, de 0 à 1 : part de l'épaisseur de neige qui le soulève (`snowLiftWeights`). */
export const SNOW_LIFT_ATTRIBUTE = 'aSnowLift';
/** Cosinus au zénith de la normale moyenne où la calotte commence à monter, puis monte toute. */
const SNOW_LIFT_UP = [0.35, 0.8];

/**
 * Poids de soulèvement de chaque sommet d'une maille à facettes non indexée.
 * La normale est moyennée sur toutes les faces qui partagent la position : deux
 * copies d'un même point montent d'autant, et la maille ne se fend pas.
 * @param {ArrayLike<number>} positions
 * @param {ArrayLike<number>} normals
 * @returns {Float32Array}
 */
export function snowLiftWeights(positions, normals) {
  const count = positions.length / 3;
  const sums = new Map();
  const keys = new Array(count);
  for (let v = 0; v < count; v++) {
    const key = `${Math.round(positions[v * 3] * 1e4)},${Math.round(positions[v * 3 + 1] * 1e4)},${Math.round(positions[v * 3 + 2] * 1e4)}`;
    keys[v] = key;
    const sum = sums.get(key) ?? [0, 0, 0];
    sum[0] += normals[v * 3];
    sum[1] += normals[v * 3 + 1];
    sum[2] += normals[v * 3 + 2];
    sums.set(key, sum);
  }
  const weights = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const [x, y, z] = sums.get(keys[v]);
    const length = Math.hypot(x, y, z);
    weights[v] = length > 0 ? smoothstep(SNOW_LIFT_UP[0], SNOW_LIFT_UP[1], y / length) : 0;
  }
  return weights;
}

/**
 * La neige posée sur une masse végétale (houppes, haies, rangs de vigne) :
 * blanche sur les faces tournées vers le ciel, et d'autant plus de faces que
 * le sol est blanc à sa cote (`snowHeight`) : elle gagne la houppe dans la
 * même transition que le sol, avec la même part de blanc que lui. Les flancs gardent leur teinte : c'est la masse
 * colorée sous un dessus blanc qui fait lire l'hiver. Sans neige au thème,
 * rien n'est injecté. À installer après les matériaux d'ombre qui reprennent
 * `onBeforeCompile`, qui n'en ont pas besoin.
 * @param {Object} material Matériau à sommets colorés (`color_fragment`).
 * @param {Object|null} snow Uniformes partagés du manteau (`surfaceUniforms.snow`).
 * @param {boolean} [grip] Toutes les géométries du matériau portent `SNOW_GRIP_ATTRIBUTE`.
 * @param {{layerM:number, layerRiseM:number}|null} [layer] Couche de la calotte
 * (`terrain.snow`) : les sommets montent de `SNOW_LIFT_ATTRIBUTE` × l'épaisseur
 * à leur cote (`snowLayer`). Toutes les géométries du matériau portent alors
 * l'attribut.
 */
export function installFoliageSnow(material, snow, grip = false, layer = null) {
  if (!snow) return;
  const lift = layer?.layerM > 0;
  const previous = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.uSnowLine = snow.line;
    shader.uniforms.uSnowAlbedo = snow.albedo;
    shader.uniforms.uSnowNoise = snow.noise;
    shader.uniforms.uSnowOrigin = snow.origin;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SNOW_COVER_GLSL}\nvarying float vFoliageSnow;${grip ? `\nattribute float ${SNOW_GRIP_ATTRIBUTE};` : ''}${lift ? `\nattribute float ${SNOW_LIFT_ATTRIBUTE};` : ''}`)
      .replace('#include <project_vertex>', `${lift ? liftGlsl(layer) : ''}#include <project_vertex>
  vec4 snowAt = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  snowAt = instanceMatrix * snowAt;
  #endif
  float snowUp = dot(normalize(transformedNormal), normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0)))${grip ? ` + ${SNOW_GRIP_ATTRIBUTE} * ${FOLIAGE_SNOW_GRIP}` : ''};
  float snowGround = snowHeight((modelMatrix * snowAt).xyz);
  float snowFrom = mix(1.0, ${FOLIAGE_SNOW_UP[0]}, snowGround);
  vFoliageSnow = snowSlope(0.0) * snowGround * smoothstep(snowFrom, snowFrom + ${FOLIAGE_SNOW_UP[1]} - ${FOLIAGE_SNOW_UP[0]}, snowUp);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uSnowAlbedo;\nvarying float vFoliageSnow;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  diffuseColor.rgb = mix(diffuseColor.rgb, uSnowAlbedo.rgb, vFoliageSnow * ${FOLIAGE_SNOW_COVER});`);
  };
  material.customProgramCacheKey = () => `${key()}-foliage-snow${grip ? '-grip' : ''}${lift ? `-lift${layer.layerM}-${layer.layerRiseM}` : ''}`;
}

/**
 * Le seul soulèvement de `installFoliageSnow`, sans la teinte : pour la matière
 * d'ombre d'un feuillage, dont l'ombre doit suivre la houppe chargée.
 */
export function installFoliageSnowLift(material, snow, layer) {
  if (!snow || !(layer?.layerM > 0)) return;
  const previous = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.uSnowLine = snow.line;
    shader.uniforms.uSnowAlbedo = snow.albedo;
    shader.uniforms.uSnowNoise = snow.noise;
    shader.uniforms.uSnowOrigin = snow.origin;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SNOW_COVER_GLSL}\nattribute float ${SNOW_LIFT_ATTRIBUTE};`)
      .replace('#include <project_vertex>', `${liftGlsl(layer)}#include <project_vertex>`);
  };
  material.customProgramCacheKey = () => `${key()}-snow-lift${layer.layerM}-${layer.layerRiseM}`;
}

/** Soulève `transformed` (repère de l'objet) de l'épaisseur de la couche à sa cote, en mètres du monde. */
function liftGlsl({ layerM, layerRiseM }) {
  return `{
  vec4 snowLiftAt = vec4(transformed, 1.0);
  float snowScaleY = 1.0;
  #ifdef USE_INSTANCING
  snowLiftAt = instanceMatrix * snowLiftAt;
  snowScaleY = max(length(instanceMatrix[1].xyz), 1e-3);
  #endif
  float snowLayerM = ${layerM.toFixed(3)} * snowLayer((modelMatrix * snowLiftAt).xyz, ${Math.max(1, layerRiseM).toFixed(1)});
  transformed.y += snowLayerM * ${SNOW_LIFT_ATTRIBUTE} * snowSlope(0.0) / snowScaleY;
}
`;
}
