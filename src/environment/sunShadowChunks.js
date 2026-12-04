/*
 * sunShadowChunks — ce que l'ombre du soleil devient dans les matières.
 * ---------------------------------------------------------------------
 * Deux ombres se partagent la lumière directe, et la plus sombre l'emporte :
 *
 * - la carte d'ombres de three, resserrée autour de l'observateur, pour le
 *   détail (arbres, bâti, mobilier). Son bord s'efface en cercle
 *   (`NEAR_SHADOW_FADE`) : un carré net d'ombres d'arbres posé sur le versant
 *   d'en face ne se lit pas comme une limite de distance mais comme un défaut ;
 * - l'ombre du relief (`terrain/reliefShadow.js`), sur toute l'étendue du
 *   lointain : chaque fragment compare son altitude à la cote d'ombre de la
 *   grille. Elle suit l'opacité de l'ombre du soleil (nuages) et ses
 *   conditions d'existence : sans ombre portée du soleil, pas de chunk compilé.
 *
 * Greffé dans les `ShaderChunk` de three, comme `aerialFog.js` et pour la même
 * raison : seul point d'entrée qui touche toutes les matières, y compris le
 * feuillage, dont le chunk d'éclairage est dérivé de celui-ci à la compilation.
 * Les uniforms sont publiés dans `ShaderLib` ; three les clone par matière, d'où
 * des valeurs en objets simples, et une texture dont `clone()` rend elle-même.
 */

import { RELIEF_UNSHADED } from '../terrain/reliefShadow.js';

/** Fondu du bord de la carte d'ombres, en part de son demi-côté : début et fin. */
export const NEAR_SHADOW_FADE = [0.7, 1.0];
/** Demi-largeur de la pénombre du relief, en part du pas de sa grille. */
export const RELIEF_PENUMBRA_CELLS = 0.3;

const MARK = '/* sunShadowChunks */';

const PARS_VERTEX = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	varying vec3 vReliefPos;
#endif
`;

const VERTEX = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	vReliefPos = worldPosition.xyz;
#endif
`;

const PARS_FRAGMENT = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	varying vec3 vReliefPos;
	uniform highp sampler2D uReliefShadow;
	// Coin (x, z) de la grille, inverse du pas, sommets par côté (0 : pas de relief).
	uniform vec4 uReliefGrid;
	// Demi-pénombre en mètres, début du fondu de la carte d'ombres.
	uniform vec2 uSunShadowShape;

	float reliefLight() {
		if ( uReliefGrid.w < 2.0 ) return 1.0;
		vec2 cell = ( vReliefPos.xz - uReliefGrid.xy ) * uReliefGrid.z;
		float last = uReliefGrid.w - 1.0;
		if ( any( lessThan( cell, vec2( 0.0 ) ) ) || any( greaterThanEqual( cell, vec2( last ) ) ) ) return 1.0;
		ivec2 c = ivec2( cell );
		vec2 f = cell - vec2( c );
		float top = mix(
			mix( texelFetch( uReliefShadow, c, 0 ).r, texelFetch( uReliefShadow, c + ivec2( 1, 0 ), 0 ).r, f.x ),
			mix( texelFetch( uReliefShadow, c + ivec2( 0, 1 ), 0 ).r, texelFetch( uReliefShadow, c + ivec2( 1, 1 ), 0 ).r, f.x ),
			f.y );
		// Pénombre toute sous la cote : le sol plat, juste au-dessus, reste en pleine lumière par soleil bas.
		return smoothstep( - 2.0 * uSunShadowShape.x, 0.0, vReliefPos.y - top );
	}

	float nearShadowFade( vec4 coord ) {
		return smoothstep( uSunShadowShape.y, ${NEAR_SHADOW_FADE[1].toFixed(2)}, length( coord.xy / coord.w * 2.0 - 1.0 ) );
	}
#endif
`;

const SUN_LOOP_SHADOW = /* glsl */ `directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;`;
const SUN_LOOP_DECLARATION = 'DirectionalLightShadow directionalLightShadow;';

/** Greffe les chunks une fois par module three. Rend faux si celui-ci a changé de forme. */
function patchChunks(THREE) {
  const chunk = THREE.ShaderChunk;
  if (chunk.shadowmap_pars_fragment.includes(MARK)) return true;
  const lights = chunk.lights_fragment_begin;
  if (!lights.includes(SUN_LOOP_SHADOW) || !lights.includes(SUN_LOOP_DECLARATION)) {
    console.warn('[worldpaint] chunk d’éclairage inattendu — ombre du relief absente');
    return false;
  }
  chunk.shadowmap_pars_vertex += PARS_VERTEX;
  chunk.shadowmap_vertex += VERTEX;
  chunk.shadowmap_pars_fragment += `${MARK}${PARS_FRAGMENT}`;
  chunk.lights_fragment_begin = lights
    .replace(SUN_LOOP_DECLARATION, `${SUN_LOOP_DECLARATION}\n\tfloat reliefLit = reliefLight();`)
    .replace(
      SUN_LOOP_SHADOW,
      `directLight.color *= ( directLight.visible && receiveShadow ) ? min(
			mix( getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ), 1.0, nearShadowFade( vDirectionalShadowCoord[ i ] ) ),
			mix( 1.0, reliefLit, directionalLightShadow.shadowIntensity ) ) : 1.0;`
    );
  return true;
}

const registry = new WeakMap();

/** Une texture et des uniforms par module three, publiés une fois dans `ShaderLib`. */
function shareUniforms(THREE) {
  const existing = registry.get(THREE);
  if (existing) return existing;
  const texture = new THREE.DataTexture(new Float32Array([RELIEF_UNSHADED]), 1, 1, THREE.RedFormat, THREE.FloatType);
  texture.clone = () => texture;
  texture.needsUpdate = true;
  const uniforms = {
    uReliefShadow: { value: texture },
    uReliefGrid: { value: { x: 0, y: 0, z: 0, w: 0 } },
    uSunShadowShape: { value: { x: 1, y: NEAR_SHADOW_FADE[0] } },
  };
  if (patchChunks(THREE)) {
    for (const shader of Object.values(THREE.ShaderLib)) {
      if (shader?.uniforms?.directionalLightShadows) Object.assign(shader.uniforms, uniforms);
    }
  }
  const shared = { texture, uniforms };
  registry.set(THREE, shared);
  return shared;
}

export class SunShadowChunks {
  /** @param {Object} THREE */
  constructor(THREE) {
    const { texture, uniforms } = shareUniforms(THREE);
    this.texture = texture;
    this.uniforms = uniforms;
  }

  /**
   * @param {Float32Array|null} heights Cotes d'ombre (`reliefShadowHeights`), `null` pour éteindre.
   * @param {{x:number, z:number, step:number, side:number}} [grid]
   */
  setRelief(heights, grid) {
    const value = this.uniforms.uReliefGrid.value;
    if (!heights) {
      value.w = 0;
      return;
    }
    const { texture } = this;
    const { side } = grid;
    if (texture.image.width !== side || texture.image.height !== side) {
      // La texture est partagée par toutes les matières : on change son image, pas la texture.
      texture.dispose();
      texture.image = { data: new Float32Array(side * side), width: side, height: side };
    }
    texture.image.data.set(heights);
    texture.needsUpdate = true;
    value.x = grid.x;
    value.y = grid.z;
    value.z = 1 / grid.step;
    value.w = side;
    this.uniforms.uSunShadowShape.value.x = grid.step * RELIEF_PENUMBRA_CELLS;
  }

  /** Éteint l'ombre du relief et rend la mémoire GPU ; la texture partagée se recharge à son prochain usage. */
  dispose() {
    this.uniforms.uReliefGrid.value.w = 0;
    this.texture.dispose();
  }
}
