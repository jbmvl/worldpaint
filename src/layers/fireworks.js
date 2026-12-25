/*
 * fireworks — un feu d'artifice tiré sur demande (`world.launchFireworks`).
 *
 * Un événement, comme `crossFauna` : l'application choisit le lieu et le
 * moment, le spectacle s'oublie une fois fini.
 *
 * Tout le mouvement est dans le shader. Un spectacle est un seul maillage
 * instancé — une traînée par étincelle, couchée sur le chemin qu'elle vient de
 * parcourir — et un uniforme de temps ; rien n'est réécrit par
 * image, et rien n'existe tant qu'aucun feu n'est tiré.
 *
 * Le programme (`planFireworks`) est pur et suit sa graine. Il est publié
 * (`bursts`) pour que l'application cale ses sons.
 *
 * Pas de vraie lumière : comme les phares et les volcans, le feu se voit, il
 * n'éclaire pas le sol. Il passe le brouillard.
 */
import { randomStream } from '../core/groundSeed.js';
import { defaultTheme } from '../themes/default.js';

/** Spectacles simultanés : le plus ancien cède. */
export const MAX_SHOWS = 6;
/** Bombes d'un spectacle, au plus. */
export const MAX_SHELLS = 160;
/** Étincelles d'un spectacle, au plus : au-delà, chaque bombe s'allège. */
export const MAX_SPARKS = 16000;
/** Part des bombes gardée pour le bouquet, et part de la durée qu'il occupe. */
const FINALE_SHELLS = 0.35;
const FINALE_TIME = 0.18;
const GRAVITY = 9.81;
/** Traînées d'une bombe qui monte. */
const COMET_SPARKS = 3;
/** Tronçons d'une traînée : ce qu'il faut pour qu'une branche de saule se courbe. */
const TRAIL_SEGMENTS = 5;
/** Largeur apparente minimale d'une traînée : le feu se lit encore à plusieurs kilomètres. */
const MIN_ANGULAR_WIDTH = 0.0016;

/**
 * Les bombes : étincelles, vitesse de sortie (m/s), frottement (1/s), durée
 * (s), traînée (s), scintillement, largeur (m).
 */
export const FIREWORK_KINDS = Object.freeze({
  peony: { sparks: 120, speed: 96, drag: 1.5, lifeS: 2.4, trailS: 0.2, twinkle: 0, widthM: 0.9 },
  chrysanthemum: { sparks: 120, speed: 104, drag: 1.4, lifeS: 3, trailS: 0.7, twinkle: 0.25, widthM: 0.7 },
  willow: { sparks: 72, speed: 62, drag: 0.95, lifeS: 5.6, trailS: 2.6, twinkle: 0.15, widthM: 0.8 },
  palm: { sparks: 14, speed: 76, drag: 1, lifeS: 4, trailS: 2.4, twinkle: 0, widthM: 2.6 },
  ring: { sparks: 44, speed: 84, drag: 1.4, lifeS: 2.3, trailS: 0.32, twinkle: 0, widthM: 1.5 },
  strobe: { sparks: 90, speed: 78, drag: 1.7, lifeS: 3.4, trailS: 0.06, twinkle: 1, widthM: 1 },
});
const KIND_NAMES = Object.keys(FIREWORK_KINDS);
/** Bombes dont les branches gardent la teinte dorée de la poudre. */
const GOLDEN = new Set(['willow', 'palm']);

const clamp = (value, min, max, fallback) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);

/**
 * Le programme d'un spectacle.
 *
 * @param {Object} [options] Voir `World.launchFireworks`.
 * @param {number} seed
 * @returns {{shells:Array<Object>, durationS:number}} Chaque bombe : départ
 *          `x, z` et éclatement `bx, by, bz` (mètres, depuis le point de tir),
 *          `at` et `fuse` (secondes), `kind`, `color`, `size`. `durationS` va
 *          jusqu'à la dernière étincelle éteinte.
 */
export function planFireworks(options = {}, seed = 1) {
  const random = randomStream(seed);
  const count = Math.round(clamp(options.shells, 1, MAX_SHELLS, 30));
  const durationS = clamp(options.durationS, 0, 600, 25);
  const spreadM = clamp(options.spreadM, 0, 1000, 50);
  const [low, high] = Array.isArray(options.heightM) ? options.heightM : [options.heightM, options.heightM];
  const minHeight = clamp(low, 20, 600, 110);
  const maxHeight = Math.max(minHeight, clamp(high, 20, 600, 190));
  const finale = options.finale !== false && count >= 10;
  const kinds = (options.kinds ?? []).filter((kind) => FIREWORK_KINDS[kind]);
  const allowed = kinds.length ? kinds : KIND_NAMES;
  const steady = finale ? Math.round(count * (1 - FINALE_SHELLS)) : count;
  const shells = [];
  let end = 0;
  for (let i = 0; i < count; i++) {
    const closing = i >= steady;
    const slot = closing
      ? 1 - FINALE_TIME + (FINALE_TIME * (i - steady + random() * 0.8)) / (count - steady)
      : ((finale ? 1 - FINALE_TIME : 1) * (i + random() * 0.8 * (i > 0))) / steady;
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * spreadM;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const by = minHeight + (maxHeight - minHeight) * (closing ? 0.4 + 0.6 * random() : random());
    const kind = allowed[Math.floor(random() * allowed.length) % allowed.length];
    const shell = {
      kind,
      at: slot * durationS,
      fuse: 1.1 + by / 130,
      x, z,
      bx: x + (random() - 0.5) * by * 0.16,
      by,
      bz: z + (random() - 0.5) * by * 0.16,
      color: random(),
      accent: random(),
      size: (0.8 + random() * 0.45) * clamp(options.size, 0.3, 3, 1),
    };
    shells.push(shell);
    end = Math.max(end, shell.at + shell.fuse + FIREWORK_KINDS[kind].lifeS * 1.15);
  }
  return { shells, durationS: end };
}

/** Directions régulières sur la sphère (spirale de Fibonacci), un peu remuées. */
function sphere(count, random) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const turn = random() * Math.PI * 2;
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count;
    const r = Math.sqrt(1 - y * y);
    const a = i * golden + turn;
    const k = 0.93 + random() * 0.14;
    return [Math.cos(a) * r * k, y * k, Math.sin(a) * r * k];
  });
}

/** Cercle incliné au hasard. */
function hoop(count, random) {
  const tilt = (random() - 0.5) * 2;
  const turn = random() * Math.PI;
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    const [u, v] = [Math.cos(a), Math.sin(a)];
    const [x, y, z] = [u, v * Math.sin(tilt), v * Math.cos(tilt)];
    const k = 0.92 + random() * 0.16;
    return [(x * Math.cos(turn) + z * Math.sin(turn)) * k, y * k, (-x * Math.sin(turn) + z * Math.cos(turn)) * k];
  });
}

/**
 * Les tampons d'instances d'un programme.
 *
 * @param {Array<Object>} shells
 * @param {Array<number[]>} colors Teintes des bombes, linéaires.
 * @param {number[]} gold Teinte de la poudre : comètes, saules, palmiers.
 */
export function fireworkBuffers(shells, colors, gold, seed = 1) {
  const random = randomStream(seed ^ 0x5bd1e995);
  const wanted = shells.reduce((sum, s) => sum + FIREWORK_KINDS[s.kind].sparks + COMET_SPARKS + 1, 0);
  const lighten = Math.min(1, MAX_SPARKS / wanted);
  const data = { aOrigin: [], aVelocity: [], aTiming: [], aStyle: [], aColor: [], aTip: [] };
  const push = (origin, velocity, timing, style, color, tip) => {
    data.aOrigin.push(...origin);
    data.aVelocity.push(...velocity);
    data.aTiming.push(...timing);
    data.aStyle.push(...style);
    data.aColor.push(...color);
    data.aTip.push(...tip);
  };
  for (const s of shells) {
    const kind = FIREWORK_KINDS[s.kind];
    const golden = GOLDEN.has(s.kind);
    const color = golden ? gold : colors[Math.floor(s.color * colors.length) % colors.length];
    const tip = golden ? gold : colors[Math.floor(s.accent * colors.length) % colors.length];
    // Montée : `aVelocity` porte alors le déplacement jusqu'à l'éclatement, et un frottement nul le dit au shader.
    for (let i = 0; i < COMET_SPARKS; i++) {
      push([s.x, 0, s.z], [s.bx - s.x, s.by, s.bz - s.z], [s.at, s.fuse, 0, 0.3 + i * 0.5], [0.9 - i * 0.22, 0.2, 1, random()], gold, gold);
    }
    const birth = s.at + s.fuse;
    // Éclair : une seule tache large et brève.
    push([s.bx, s.by, s.bz], [0, 0, 0], [birth, 0.32, 1, 0], [26 * s.size, 0, 0, 0], [1, 0.95, 0.85], color);
    const count = Math.max(8, Math.round(kind.sparks * lighten));
    const directions = s.kind === 'ring' ? hoop(count, random) : sphere(count, random);
    for (const d of directions) {
      const speed = kind.speed * s.size;
      push([s.bx, s.by, s.bz], d.map((v) => v * speed), [birth, kind.lifeS * (0.85 + random() * 0.3), kind.drag, kind.trailS],
        [kind.widthM * s.size, kind.twinkle, 1, random()], color, tip);
    }
  }
  return { data, count: data.aStyle.length / 4 };
}

export function createFireworkMaterial(THREE) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: { uTime: { value: 0 }, uGlow: { value: 1 } },
    vertexShader: `
      attribute vec3 aOrigin;
      attribute vec3 aVelocity;
      attribute vec4 aTiming; // naissance, durée, frottement, traînée
      attribute vec4 aStyle;  // largeur, scintillement, traînée (1) ou tache (0), tirage
      attribute vec3 aColor;
      attribute vec3 aTip;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vStreak;

      vec3 pathAt(float t) {
        if (aTiming.z < 0.001) {
          float u = t / aTiming.y;
          return aOrigin + aVelocity * vec3(u, 1.0 - (1.0 - u) * (1.0 - u), u);
        }
        float k = aTiming.z;
        float slowed = (1.0 - exp(-k * t)) / k;
        vec3 p = aOrigin + aVelocity * slowed;
        p.y -= ${GRAVITY.toFixed(2)} / k * (t - slowed);
        return p;
      }

      void main() {
        vUv = uv;
        vStreak = aStyle.z;
        float age = uTime - aTiming.x;
        float life = age / aTiming.y;
        if (life <= 0.0 || life >= 1.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float fade = aTiming.z < 0.001 ? 0.32 * (1.0 - smoothstep(0.8, 1.0, life)) : 1.0 - smoothstep(0.45, 1.0, life);
        float blink = step(0.45, fract(age * 7.0 + aStyle.w * 13.0));
        float shimmer = 0.6 + 0.4 * sin(age * 31.0 + aStyle.w * 40.0);
        fade *= mix(1.0, mix(shimmer, blink, step(0.9, aStyle.y)), aStyle.y * smoothstep(0.15, 0.4, life));
        vColor = mix(aColor, aTip, smoothstep(0.4, 0.75, life));
        // Le coeur de l'éclatement est blanc de chaleur ; toutes les traînées s'y superposent, d'où sa retenue.
        if (aTiming.z >= 0.001 && aStyle.z > 0.5) fade *= mix(0.12, 1.0, smoothstep(0.0, 0.16, life));
        vColor = mix(vec3(1.0, 0.95, 0.85), vColor, aTiming.z < 0.001 ? 1.0 : smoothstep(0.0, 0.14, life)) * fade * 1.5;

        vec3 head = (modelViewMatrix * vec4(pathAt(age), 1.0)).xyz;
        float width = max(aStyle.x * 0.5, -head.z * ${MIN_ANGULAR_WIDTH.toFixed(5)});
        // Élargir une traînée lointaine ne doit pas l'éclaircir : superposées, elles virent au blanc.
        if (aStyle.z > 0.5) vColor *= sqrt(aStyle.x * 0.5 / width);
        if (aStyle.z < 0.5) {
          head.xy += position.xy * 2.0 * aStyle.x;
          vColor *= 0.3 * (1.0 - life);
        } else {
          float at = mix(max(0.0, age - aTiming.w), age, uv.y);
          head = (modelViewMatrix * vec4(pathAt(at), 1.0)).xyz;
          vec2 along = (modelViewMatrix * vec4(pathAt(at + 0.02) - pathAt(max(0.0, at - 0.02)), 0.0)).xy;
          float reach = length(along);
          along = reach > 0.001 ? along / reach : vec2(0.0, 1.0);
          float cap = step(0.999, uv.y) - step(uv.y, 0.001);
          head.xy += along * cap * width + vec2(-along.y, along.x) * (position.x * 2.0) * width;
        }
        gl_Position = projectionMatrix * vec4(head, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uGlow;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vStreak;
      void main() {
        float across = abs(vUv.x - 0.5) * 2.0;
        float streak = (1.0 - across * across) * pow(vUv.y, 1.4) * smoothstep(0.0, 0.08, 1.0 - vUv.y);
        float r = min(1.0, length(vUv - 0.5) * 2.0);
        float blob = exp(-r * r * 5.0) * (1.0 - r);
        vec3 light = vColor * mix(blob, streak, vStreak) * uGlow;
        gl_FragColor = vec4(light, 0.0);
        #include <colorspace_fragment>
      }
    `,
  });
  material.name = 'fireworks';
  return material;
}

const ITEM_SIZES = { aOrigin: 3, aVelocity: 3, aTiming: 4, aStyle: 4, aColor: 3, aTip: 3 };

export class Fireworks {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} [options.theme]
   */
  constructor({ THREE, scene, theme = defaultTheme }) {
    this.THREE = THREE;
    this.scene = scene;
    this.look = theme.fireworks ?? defaultTheme.fireworks;
    this.shows = [];
    this._launched = 0;
    this._night = 0;
  }

  /**
   * @param {{lng:number, lat:number, x:number, y:number, z:number}} site Point de tir, en scène.
   * @param {Object} frame Repère local au moment du tir.
   * @param {Object} [options] Voir `World.launchFireworks`.
   */
  launch(site, frame, options = {}) {
    const { THREE } = this;
    if (this.shows.length >= MAX_SHOWS) this._remove(this.shows[0]);
    const seed = (Number.isFinite(options.seed) ? options.seed : Math.imul(++this._launched, 0x9e3779b1) ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    const { shells, durationS } = planFireworks(options, seed);
    const palette = options.colors?.length ? options.colors.map((c) => new THREE.Color(c).toArray()) : this.look.colors;
    const { data, count } = fireworkBuffers(shells, palette, this.look.gold, seed);

    const plane = new THREE.PlaneGeometry(1, 1, 1, TRAIL_SEGMENTS);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.attributes.position);
    geometry.setAttribute('uv', plane.attributes.uv);
    for (const [name, size] of Object.entries(ITEM_SIZES)) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(data[name]), size));
    }
    geometry.instanceCount = count;
    const mesh = new THREE.Mesh(geometry, createFireworkMaterial(THREE));
    mesh.name = 'fireworks';
    mesh.frustumCulled = false;
    mesh.renderOrder = 8;
    mesh.position.set(site.x, site.y, site.z);
    this.scene.add(mesh);

    const show = { mesh, site, frame, time: 0, durationS };
    this.shows.push(show);
    this._applyNight(show);
    return {
      position: { x: site.x, y: site.y, z: site.z },
      durationS,
      bursts: shells.map((s) => ({ atS: s.at + s.fuse, kind: s.kind, x: site.x + s.bx, y: site.y + s.by, z: site.z + s.bz })),
      get done() { return !show.mesh; },
      stop: () => this._remove(show),
    };
  }

  /** @param {Object} [frame] Repère courant : un recentrage de la bulle déplace les feux avec le monde. */
  advance(delta, frame = null) {
    for (let i = this.shows.length - 1; i >= 0; i--) {
      const show = this.shows[i];
      show.time += delta || 0;
      if (show.time > show.durationS) {
        this._remove(show);
        continue;
      }
      show.mesh.material.uniforms.uTime.value = show.time;
      if (frame && frame !== show.frame) {
        show.frame = frame;
        const p = frame.toLocal(show.site.lng, show.site.lat);
        show.mesh.position.set(p.x, show.site.y, p.z);
      }
    }
  }

  /** @param {number} mix 0 en plein jour, 1 en pleine nuit. */
  setNight(mix) {
    this._night = Math.min(1, Math.max(0, mix || 0));
    for (const show of this.shows) this._applyNight(show);
  }

  _applyNight(show) {
    const { day, night } = this.look.glow;
    show.mesh.material.uniforms.uGlow.value = day + (night - day) * this._night;
  }

  _remove(show) {
    if (!show.mesh) return;
    this.scene.remove(show.mesh);
    show.mesh.geometry.dispose();
    show.mesh.material.dispose();
    show.mesh = null;
    this.shows.splice(this.shows.indexOf(show), 1);
  }

  clear() {
    while (this.shows.length) this._remove(this.shows[0]);
  }

  dispose() {
    this.clear();
  }
}
