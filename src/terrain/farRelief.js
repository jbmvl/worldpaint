/*
 * farRelief — le relief lointain : la silhouette des versants au-delà de la
 * bulle, là où le pays en a. Une seule nappe, lue dans un MNT plus grossier
 * que celui de la bulle. Ni entaille ni décor : à cette distance se lisent la
 * forme et ce qui couvre le sol — bois, prés, roche, glace —, et la
 * perspective aérienne fait le reste.
 *
 * Chaque sommet porte une matière (`farCover.js`) : l'occupation du sol des
 * tuiles vectorielles au zoom du MNT lointain, sinon le trou du pays, par les
 * mêmes règles que la carte du sol de la bulle. Les matières sont dans une
 * texture, un texel par sommet, que le shader ne mélange pas : chaque fragment
 * prend, en aplat, celle qui pèse le plus parmi les quatre sommets qui
 * l'entourent, et les lisières coupent les mailles au lieu d'en suivre les
 * triangles. L'eau n'entre pas dans ce vote, la côte est celle d'`aSea`. Sa couleur est celle que la bulle donne à la matière vue de loin,
 * couvert compris (`TerrainMaterials.farAlbedos`) ; une facette assez raide
 * vire à la roche, au même seuil que dans la bulle (`slopeStart`, `slopeEnd`).
 * Les tuiles vectorielles ne se chargent que si la nappe se monte : en plaine,
 * rien de plus n'est lu.
 *
 * La nappe est calée sur les tuiles de la bulle et trouée là où la bulle a une
 * tuile maillée. Les deux reliefs ne sortent pas du même MNT : au bord de la
 * bulle, la nappe prend la cote de la surface affichée, un rien dessous
 * (`FAR_EDGE_DROP_M`) pour ne pas la percer entre deux de ses sommets, puis
 * passe d'une maille sous la bulle en plongeant (`FAR_SKIRT_DROP_M`). Le
 * raccord est fermé sans être cousu.
 *
 * Les rivières sont un ruban à part, enfant de la nappe (`farRivers.js`), de la
 * même eau que la mer ; son décalage de profondeur le tient devant la nappe aux
 * distances où quelques mètres ne s'y distinguent plus.
 *
 * La mer est la seule exception à la couleur unique : là où le MNT est à
 * zéro ou dessous (il n'a pas de bathymétrie), la nappe prend l'eau du sol de
 * la bulle — même albédo, même reflet du ciel, uniformes partagés — sans les
 * rides ni l'éclat, illisibles à cette distance. La côte se coupe au milieu
 * des mailles mixtes (`aSea` interpolé), pas sur la grille.
 *
 * C'est le relief lu qui dit si la nappe sert : sous `FAR_RELIEF_MIN_M`
 * d'amplitude, elle ne se monte pas, et `farness` reste à zéro — c'est lui
 * que le brouillard suit pour s'écarter (`World.advance`). La mesure ne coûte
 * rien de plus que les altitudes qu'il fallait lire de toute façon.
 */

import { tilesCovering } from '../core/tileMath.js';
import { SURFACE_KINDS, surfaceId } from './groundClassMap.js';
import { paintFarCoverSteps, fillFarGap } from './farCover.js';
import { readFarRiversSteps, farRiverRibbon, heightOn } from './farRivers.js';
import { GenerationBudget } from '../core/generationBudget.js';
import { drawVisibleBlocks, gridBlocks, gridBoxes, setBlocks } from '../layers/visibleBlocks.js';
import { SNOW_COVER_GLSL, snowUniforms, snowOrigin } from './snowCover.js';
import { ICE_COVER_GLSL, iceUniforms } from './iceCover.js';

const ROCK_ID = surfaceId('rock');
const WATER_ID = surfaceId('water');

/** Écart entre le zoom de la bulle et celui du MNT lointain : une tuile de MNT en couvre trente-deux de côté. */
export const FAR_DEM_ZOOM_DROP = 5;
/** Mailles par tuile de la bulle et par côté : un pixel du MNT lointain. */
export const FAR_CELLS_PER_TILE = 8;
/** Côté d'un bloc de dessin (`visibleBlocks`), en mailles : huit cents mètres environ. */
const FAR_BLOCK_CELLS = 8;
/** Plongée de la nappe sous la bulle, en mètres. */
export const FAR_SKIRT_DROP_M = 120;
/** Retrait de la nappe sous la surface de la bulle, à son bord, en mètres. */
export const FAR_EDGE_DROP_M = 3;
/** Rôle d'un sommet de la grille : au large, au bord de la bulle, ou dessous. */
export const FAR_OPEN = 0;
export const FAR_EDGE = 1;
export const FAR_SUNK = 2;
/** Cote du MNT, en mètres, à laquelle et sous laquelle un sommet est en mer. */
export const FAR_SEA_LEVEL_M = 0;
/** Amplitude du relief, en mètres, sous laquelle le lointain ne sert à rien. */
export const FAR_RELIEF_MIN_M = 200;
/** Amplitude à partir de laquelle le brouillard s'écarte jusqu'au bord de la nappe. */
export const FAR_RELIEF_FULL_M = 500;

/** Part du lointain qu'une amplitude de relief justifie, de 0 (plaine) à 1 (montagne). */
export function farnessOf(amplitude) {
  const t = Math.min(1, Math.max(0, (amplitude - FAR_RELIEF_MIN_M) / (FAR_RELIEF_FULL_M - FAR_RELIEF_MIN_M)));
  return t * t * (3 - 2 * t);
}

/**
 * Mailles gardées et rôle des sommets d'une grille de `n` mailles de côté.
 * Un sommet est sous la bulle quand ses quatre mailles sont couvertes, à son
 * bord quand une partie l'est ; une maille tombe quand ses quatre sommets sont
 * dessous, ou qu'un seul manque d'altitude.
 *
 * @param {number} n
 * @param {(i:number, j:number) => boolean} covered Maille sous une tuile maillée de la bulle.
 * @param {Float32Array} heights `(n + 1)²` altitudes, `NaN` où le MNT manque.
 * @returns {{role: Uint8Array, index: Uint16Array|Uint32Array}}
 */
export function farGrid(n, covered, heights) {
  const side = n + 1;
  const under = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) under[j * n + i] = covered(i, j) ? 1 : 0;
  const at = (i, j) => (i >= 0 && j >= 0 && i < n && j < n ? under[j * n + i] : 0);

  const role = new Uint8Array(side * side);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const under = at(i - 1, j - 1) + at(i, j - 1) + at(i - 1, j) + at(i, j);
      role[j * side + i] = under === 4 ? FAR_SUNK : under ? FAR_EDGE : FAR_OPEN;
    }
  }
  const sunk = (v) => role[v] === FAR_SUNK;

  // Par blocs (`visibleBlocks`) : la nappe couvre tout l'horizon, le champ n'en voit qu'un secteur.
  const blocks = gridBlocks(n, FAR_BLOCK_CELLS);
  const starts = new Uint32Array(blocks.length / 4 + 1);
  // 65 535 est l'indice de coupure de WebGL2 : 16 bits tant qu'aucun sommet ne le porte.
  const index = new (side * side > 65535 ? Uint32Array : Uint16Array)(n * n * 6);
  let count = 0;
  for (let b = 0; b < starts.length - 1; b++) {
    for (let j = blocks[b * 4 + 1]; j < blocks[b * 4 + 3]; j++) for (let i = blocks[b * 4]; i < blocks[b * 4 + 2]; i++) {
      const a = j * side + i;
      const b = a + 1;
      const c = a + side;
      const d = c + 1;
      if (sunk(a) && sunk(b) && sunk(c) && sunk(d)) continue;
      if (Number.isNaN(heights[a] + heights[b] + heights[c] + heights[d])) continue;
      index[count++] = a; index[count++] = c; index[count++] = b;
      index[count++] = b; index[count++] = c; index[count++] = d;
    }
    starts[b + 1] = count;
  }
  return { role, index: index.slice(0, count), blocks, starts };
}

export class FarRelief {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.bubble     La bulle : repère, tuile centrale, tuiles maillées, surface affichée.
   * @param {Object} options.elevation  `ElevationField` du lointain. La nappe en devient propriétaire.
   * @param {number} options.blockSize  Côté de la nappe, en tuiles de la bulle (impair).
   */
  constructor({ THREE, scene, bubble, elevation, blockSize }) {
    this.THREE = THREE;
    this.bubble = bubble;
    this.elevation = elevation;
    this.blockSize = blockSize | 1;
    /** Amplitude du relief lu sous la nappe, en mètres. */
    this.amplitude = 0;
    /** Part du lointain que ce relief justifie (`farnessOf`). */
    this.farness = 0;
    /** Compte des nappes bâties : ce qui s'appuie sur la nappe se recale quand il change. */
    this.version = 0;
    this.disposed = false;

    this.material = new THREE.MeshLambertMaterial({ flatShading: true });
    /** Albédo linéaire par matière (`SURFACE_KINDS`), et la roche des facettes raides. */
    this._palette = {
      /** Matière par sommet de la grille, et son coin (x, z) avec l'inverse du pas. */
      uFarKinds: { value: null },
      uFarGrid: { value: new THREE.Vector3() },
      uFarAlbedo: { value: SURFACE_KINDS.map(() => new THREE.Vector3(0.1, 0.1, 0.1)) },
      uFarSlope: { value: new THREE.Vector3(1, 1, 0) },
      ...snowUniforms(THREE, null),
      ...iceUniforms(THREE, null),
    };
    /** Tuiles vectorielles au zoom du MNT lointain (`setCoverSource`), et règles du trou (`setGapRules`). */
    this._cover = null;
    this._rules = null;
    /** Matière lue dans les tuiles par sommet (0 : la carte se tait), puis comblée du trou du pays. */
    this._coverKinds = null;
    this._kinds = null;
    /** Uniformes de l'eau du sol de la bulle (`setWater`) ; repli tant qu'ils manquent. */
    this._water = {
      uWaterAlbedo: { value: new THREE.Vector3(0.021, 0.045, 0.06) },
      uWaterSheenColor: { value: new THREE.Vector3(0.42, 0.52, 0.6) },
      uWaterZenith: { value: new THREE.Vector3(0.42, 0.52, 0.6) },
      uWaterSheen: { value: 1 },
    };
    this.material.onBeforeCompile = (shader) => this._patchSea(shader);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.name = 'relief lointain';
    this.mesh.visible = false;
    // L'ombre du relief n'atteint que ce qui reçoit les ombres.
    this.mesh.receiveShadow = true;
    drawVisibleBlocks(THREE, this.mesh);
    scene.add(this.mesh);
    const riverMaterial = new THREE.MeshLambertMaterial({ flatShading: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    riverMaterial.onBeforeCompile = this.material.onBeforeCompile;
    this.rivers = new THREE.Mesh(new THREE.BufferGeometry(), riverMaterial);
    this.rivers.name = 'rivières lointaines';
    this.rivers.visible = false;
    this.rivers.receiveShadow = true;
    this.mesh.add(this.rivers);
    this._riverLines = [];

    this._abort = new AbortController();
    /** Ce que la nappe montée reflète, et ce qu'un chargement en vol prépare. */
    this._signature = null;
    this._pending = null;
    /** Altitudes de la grille, gardées tant que la tuile centrale ne change pas. */
    this._heights = null;
    this._heightsKey = null;
  }

  /** Vrai tant que la nappe est à l'image. */
  get shown() {
    return this.mesh.visible;
  }

  /** Retire la nappe de l'image (monde borné par une portée) ; `sync` la remonte. */
  hide() {
    this.mesh.visible = false;
    this._signature = null;
    this._pending = null;
  }

  /** Demi-côté de la nappe, en mètres. */
  get radiusMeters() {
    return this.bubble.frame ? (this.blockSize / 2) * this.bubble.frame.scale : 0;
  }

  /**
   * @param {Object|null} palette
   * @param {Array<{x:number, y:number, z:number}>} palette.albedos Couleur linéaire par matière, vue de loin.
   * @param {number[]} palette.slope `[slopeStart, slopeEnd]` du thème, en pente relative.
   * @param {number} palette.rockStrength
   * @param {{line:Object, albedo:Object, noise:number}} [palette.snow] Valeurs de `uSnowLine`, `uSnowAlbedo` et `uSnowNoise` de la bulle.
   * @param {{albedo:Object, look:Object}} [palette.ice] Valeurs de `uIceAlbedo` et `uIceLook` de la bulle.
   */
  setPalette(palette) {
    if (!palette) return;
    palette.albedos.forEach((a, i) => this._palette.uFarAlbedo.value[i].set(a.x, a.y, a.z));
    const [start, end] = palette.slope;
    this._palette.uFarSlope.value.set(start, end, palette.rockStrength);
    if (palette.snow) {
      this._palette.uSnowLine.value.copy(palette.snow.line);
      this._palette.uSnowAlbedo.value.copy(palette.snow.albedo);
      this._palette.uSnowNoise.value = palette.snow.noise;
    }
    if (palette.ice) {
      this._palette.uIceAlbedo.value.copy(palette.ice.albedo);
      this._palette.uIceLook.value.copy(palette.ice.look);
    }
  }

  /** Source des tuiles vectorielles du lointain ; la nappe en devient propriétaire. */
  setCoverSource(source) {
    if (this.disposed || this._cover || !source) return;
    this._cover = source;
    this._heightsKey = null;
    this._signature = null;
  }

  /** Règles du trou (`farGapRules`) : la matière change avec le pays, la grille non. */
  setGapRules(rules) {
    const key = JSON.stringify(rules);
    if (key === this._rulesKey) return;
    this._rules = rules;
    this._rulesKey = key;
    if (this._coverKinds) {
      this._fillGap();
      const texture = this._palette.uFarKinds.value;
      if (texture) {
        texture.image.data.set(this._kinds);
        texture.needsUpdate = true;
      }
    }
  }

  /** @param {Object|null} uniforms `TerrainMaterials.waterUniforms` : la mer lointaine suit l'eau de la bulle. */
  setWater(uniforms) {
    if (uniforms) Object.assign(this._water, uniforms);
  }

  /** La mer : l'albédo de l'eau, puis le reflet du ciel au poids de Fresnel, sur une normale verticale. */
  _patchSea(shader) {
    Object.assign(shader.uniforms, this._water, this._palette);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSea;\nuniform vec3 uFarGrid;\nvarying float vSea;\nvarying vec2 vFarCell;\nvarying vec3 vFarPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = aSea;\nvFarCell = (transformed.xz - uFarGrid.xy) * uFarGrid.z;\nvFarPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vSea;
        varying vec2 vFarCell;
        uniform highp sampler2D uFarKinds;
        varying vec3 vFarPos;
        uniform vec3 uFarAlbedo[${SURFACE_KINDS.length}];
        uniform vec3 uFarSlope;
        ${SNOW_COVER_GLSL}
        ${ICE_COVER_GLSL}
        uniform vec3 uWaterAlbedo;
        uniform vec3 uWaterSheenColor;
        uniform vec3 uWaterZenith;
        uniform float uWaterSheen;
        float farSea;
        float farIce;
        // La matière la plus lourde des quatre sommets autour du fragment, eau exclue
        // tant qu'une autre s'y trouve.
        int farKindAt(vec2 cell) {
          ivec2 c = clamp(ivec2(floor(cell)), ivec2(0), textureSize(uFarKinds, 0) - 2);
          vec2 f = clamp(cell - vec2(c), 0.0, 1.0);
          vec4 k = floor(255.0 * vec4(
            texelFetch(uFarKinds, c, 0).r,
            texelFetch(uFarKinds, c + ivec2(1, 0), 0).r,
            texelFetch(uFarKinds, c + ivec2(0, 1), 0).r,
            texelFetch(uFarKinds, c + ivec2(1, 1), 0).r) + 0.5);
          vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
          w = w * vec4(notEqual(k, vec4(${WATER_ID}.0))) + 1e-5;
          vec4 score = vec4(
            dot(w, vec4(equal(k, k.xxxx))), dot(w, vec4(equal(k, k.yyyy))),
            dot(w, vec4(equal(k, k.zzzz))), dot(w, vec4(equal(k, k.wwww))));
          float best = max(max(score.x, score.y), max(score.z, score.w));
          return int(score.x == best ? k.x : score.y == best ? k.y : score.z == best ? k.z : k.w);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        int farKind = farKindAt(vFarCell);
        if (farKind > 0) diffuseColor.rgb = uFarAlbedo[farKind - 1];
        // La pente de la facette, au seuil de la bulle : mi-chemin du fondu.
        vec3 farFacet = normalize(cross(dFdx(vFarPos), dFdy(vFarPos)));
        float farSteep = 1.0 - abs(farFacet.y);
        if (farKind != ${WATER_ID} && farSteep > 0.5 * (uFarSlope.x + uFarSlope.y))
          diffuseColor.rgb = mix(diffuseColor.rgb, uFarAlbedo[${ROCK_ID - 1}], uFarSlope.z);
        if (farKind != ${WATER_ID} && farKind != ${SURFACE_KINDS.indexOf('ice') + 1})
          diffuseColor.rgb = mix(diffuseColor.rgb, uSnowAlbedo.rgb, snowShare(vFarPos, farSteep));
        farSea = smoothstep(0.45, 0.55, vSea);
        farIce = farSea > 0.0 ? iceShare(vFarPos) : 0.0;
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(uWaterAlbedo, mix(uIceAlbedo.rgb, uSnowAlbedo.rgb, uIceLook.y * 0.5), farIce), farSea);`)
      .replace('#include <colorspace_fragment>', `
        if (farSea > 0.0) {
          vec3 toEye = normalize(cameraPosition - vFarPos);
          float rise = clamp(toEye.y, 0.0, 1.0);
          float fresnel = clamp((0.02 + 0.98 * pow(1.0 - rise, 5.0)) * mix(uWaterSheen, uIceLook.x, farIce), 0.0, 1.0);
          vec3 sky = mix(uWaterSheenColor, uWaterZenith, sqrt(rise));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, sky, farSea * fresnel);
        }
        #include <colorspace_fragment>`);
  }

  /**
   * Recale la nappe sur la bulle. Ne fait rien tant que ni le repère, ni la
   * tuile centrale, ni les tuiles maillées n'ont changé : s'appelle à chaque image.
   */
  async sync() {
    const { bubble } = this;
    const centre = bubble.centerTile;
    if (this.disposed || !bubble.frame || !centre) return;

    const frame = bubble.frame;
    const half = (this.blockSize - 1) / 2;
    const x0 = centre.x - half;
    const y0 = centre.y - half;
    const meshed = new Set();
    let stamp = 0;
    for (const tile of bubble.tiles.values()) {
      if (!tile.mesh) continue;
      const i = tile.x - x0;
      const j = tile.y - y0;
      meshed.add(j * this.blockSize + i);
      stamp += (i + 1) * 31 + (j + 1) * 1009;
    }
    const signature = `${frame.originLng}/${frame.originLat}/${x0}/${y0}/${meshed.size}/${stamp}`;
    if (signature === this._signature || signature === this._pending) return;
    this._pending = signature;

    const key = `${frame.originLng}/${frame.originLat}/${x0}/${y0}`;
    if (key !== this._heightsKey) {
      const wanted = tilesCovering(x0, y0, this.blockSize, bubble.zoom, this.elevation.zoom);
      await Promise.all(wanted.map((t) => this.elevation.load(t.x, t.y, this._abort.signal)));
      if (this.disposed || this._pending !== signature) return;
      this._readHeights(x0, y0);
      this._grid = null;
      this._coverKinds = null;
      this._kinds = null;
      this._riverLines = [];
      if (this.farness > 0) {
        const side = this.blockSize * FAR_CELLS_PER_TILE + 1;
        const coverKinds = new Uint8Array(side * side);
        if (this._cover) {
          const wanted = tilesCovering(x0, y0, this.blockSize, bubble.zoom, this._cover.zoom);
          const tiles = (await Promise.all(wanted.map((t) => this._cover.load(t.x, t.y, this._abort.signal)))).filter(Boolean);
          if (this.disposed || this._pending !== signature) return;
          const grid = { x0, y0, zoom: bubble.zoom, cells: FAR_CELLS_PER_TILE, side };
          const budget = new GenerationBudget({ gate: bubble.generation });
          const lines = [];
          for (const steps of [paintFarCoverSteps(coverKinds, tiles, grid), readFarRiversSteps(lines, tiles, grid)]) {
            while (!steps.next().done) {
              const pause = budget.checkpoint();
              if (pause) {
                await pause;
                if (this.disposed || this._pending !== signature) return;
              }
            }
          }
          this._riverLines = lines;
        }
        this._grid = { frame, x0, y0 };
        this._coverKinds = coverKinds;
        this._fillGap();
      }
      this._heightsKey = key;
    }

    this._build(frame, x0, y0, meshed);
    this._signature = signature;
    this._pending = null;
  }

  _readHeights(x0, y0) {
    const cells = FAR_CELLS_PER_TILE;
    const side = this.blockSize * cells + 1;
    const k = Math.pow(2, this.elevation.zoom - this.bubble.zoom);
    const heights = new Float32Array(side * side);
    let low = Infinity;
    let high = -Infinity;
    for (let j = 0; j < side; j++) {
      const ty = (y0 + j / cells) * k;
      for (let i = 0; i < side; i++) {
        const h = this.elevation.sampleTile((x0 + i / cells) * k, ty, NaN);
        heights[j * side + i] = h;
        if (h < low) low = h;
        if (h > high) high = h;
      }
    }
    this._heights = heights;
    this.amplitude = high > low ? high - low : 0;
    this.farness = farnessOf(this.amplitude);
  }

  /** Matière de chaque sommet : la carte lointaine, comblée du trou du pays. */
  _fillGap() {
    const cells = FAR_CELLS_PER_TILE;
    const side = this.blockSize * cells + 1;
    const { frame, x0, y0 } = this._grid;
    const kinds = this._coverKinds.slice();
    if (this._rules) {
      fillFarGap(kinds, this._heights, this._rules, { side, step: frame.scale / cells, origin: frame.tileToLocal(x0, y0), frame });
    }
    this._kinds = kinds;
  }

  _build(frame, x0, y0, meshed) {
    this._palette.uSnowOrigin.value.set(...snowOrigin(frame));
    const { THREE, mesh } = this;
    mesh.visible = this.farness > 0;
    if (!mesh.visible) return;

    const cells = FAR_CELLS_PER_TILE;
    const n = this.blockSize * cells;
    const side = n + 1;
    const heights = this._heights;
    const covered = (i, j) => meshed.has(Math.floor(j / cells) * this.blockSize + Math.floor(i / cells));
    const { role, index, blocks, starts } = farGrid(n, covered, heights);

    const origin = frame.tileToLocal(x0, y0);
    const step = frame.scale / cells;
    const vertical = this.bubble.verticalScale || 1;
    const positions = new Float32Array(side * side * 3);
    const sea = new Uint8Array(side * side);
    const kinds = this._kinds;
    for (let j = 0, v = 0, p = 0; j < side; j++) {
      for (let i = 0; i < side; i++, v++) {
        const x = origin.x + i * step;
        const z = origin.z + j * step;
        let h = heights[v];
        if (h <= FAR_SEA_LEVEL_M || kinds[v] === WATER_ID) {
          sea[v] = 255;
          if (h <= FAR_SEA_LEVEL_M) h = FAR_SEA_LEVEL_M;
        }
        if (role[v] === FAR_SUNK) h -= FAR_SKIRT_DROP_M;
        else if (role[v] === FAR_EDGE) h = this.bubble.surfaceElevationAtLocal(x, z, h) - FAR_EDGE_DROP_M;
        positions[p++] = x;
        positions[p++] = Number.isNaN(h) ? 0 : h * vertical;
        positions[p++] = z;
      }
    }

    const activeCells = new Uint8Array(n * n);
    for (let k = 0; k < index.length; k += 6) {
      const a = index[k];
      activeCells[Math.floor(a / side) * n + a % side] = 1;
    }
    this._surface = { x: origin.x, z: origin.z, step, n, cells: activeCells, positions, heights: this._heights };
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSea', new THREE.BufferAttribute(sea, 1, true));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    setBlocks(geometry, { starts, boxes: gridBoxes(blocks, side, positions) });
    mesh.geometry.dispose();
    mesh.geometry = geometry;
    this._palette.uFarGrid.value.set(origin.x, origin.z, 1 / step);
    this._layKinds(kinds, side);
    this._layRivers(covered);
    this.version++;
  }

  /** La texture des matières, gardée d'un montage à l'autre : la grille ne change pas de taille. */
  _layKinds(kinds, side) {
    const { THREE } = this;
    const uniform = this._palette.uFarKinds;
    uniform.value ??= new THREE.DataTexture(new Uint8Array(side * side), side, side, THREE.RedFormat, THREE.UnsignedByteType);
    uniform.value.image.data.set(kinds);
    uniform.value.needsUpdate = true;
  }

  _layRivers(covered) {
    const { THREE, rivers } = this;
    const { positions, index } = farRiverRibbon(this._riverLines, this._surface, covered);
    rivers.visible = index.length > 0;
    const geometry = new THREE.BufferGeometry();
    if (rivers.visible) {
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('aSea', new THREE.BufferAttribute(new Uint8Array(positions.length / 3).fill(255), 1, true));
      geometry.setIndex(new THREE.BufferAttribute(index, 1));
      geometry.computeBoundingSphere();
    }
    rivers.geometry.dispose();
    rivers.geometry = geometry;
  }

  /**
   * Le relief tel qu'il porte ombre : les cotes du MNT, mer à zéro, sans la
   * plongée sous la bulle. `null` tant que la nappe n'est pas à l'image.
   * Les cotes sont celles de la nappe affichée, pas la dernière lecture : une
   * lecture neuve n'a son coin qu'une fois maillée. Le même objet tant que ni
   * les cotes ni le coin ne changent.
   * @returns {{heights: Float32Array, side: number, step: number, x: number, z: number}|null}
   */
  get shadowGrid() {
    const surface = this._surface;
    if (!this.mesh.visible || !surface) return null;
    const last = this._shadowGrid;
    if (last?.source !== surface.heights || last.x !== surface.x || last.z !== surface.z) {
      const vertical = this.bubble.verticalScale || 1;
      const heights = surface.heights.map((h) => (h === h ? Math.max(h, FAR_SEA_LEVEL_M) * vertical : NaN));
      this._shadowGrid = { source: surface.heights, heights, side: surface.n + 1, step: surface.step, x: surface.x, z: surface.z };
    }
    return this._shadowGrid;
  }

  /** Appui sur les triangles affichés, sans relire ni charger le MNT. */
  positionAt(x, z, lift = 0) {
    const grid = this._surface;
    if (!this.mesh.visible || !grid) return null;
    const gx = (x - grid.x) / grid.step, gz = (z - grid.z) / grid.step;
    const i = Math.floor(gx), j = Math.floor(gz);
    if (i < 0 || j < 0 || i >= grid.n || j >= grid.n || !grid.cells[j * grid.n + i]) return null;
    return { x, y: heightOn(grid, gx, gz) + lift, z };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._surface = null;
    this._shadowGrid = null;
    this._abort.abort();
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this._palette.uFarKinds.value?.dispose();
    this.material.dispose();
    this.rivers.geometry.dispose();
    this.rivers.material.dispose();
    this.elevation.dispose();
    this._cover?.dispose();
  }
}
