/*
 * Fumée de cheminée : des bouffées douces, panneaux face caméra où le shader
 * dessine un disque gris aux bords fondus. Elles montent d'un conduit,
 * s'élargissent, se couchent sous le vent et s'effacent — jamais de volume
 * à facettes, qui se lirait comme des pierres empilées.
 *
 * Tout le mouvement se calcule dans le shader à partir de la source et d'une
 * phase par bouffée : une bouffée coûte seize octets, la fumée entière une
 * passe de dessin, et une image n'écrit qu'un uniforme. Elle prend le
 * brouillard de la scène et s'assombrit avec la nuit (`setNight`).
 */
import { defaultTheme } from '../themes/default.js';
import { aerialFogUniforms } from '../environment/aerialFog.js';

export class ChimneySmoke {
  constructor({ THREE, scene, theme = defaultTheme }) {
    this.THREE = THREE;
    this.scene = scene;
    this.look = theme.chimneySmoke ?? defaultTheme.chimneySmoke;
    const look = this.look;
    this.uniforms = {
      ...aerialFogUniforms(THREE),
      uTime: { value: 0 },
      uLife: { value: look.lifeS },
      uRise: { value: look.riseM },
      uDrift: { value: look.driftM },
      uSize: { value: new THREE.Vector2(...look.sizeM) },
      uWind: { value: new THREE.Vector2(1, 0) },
      uDark: { value: new THREE.Vector3(...look.dark) },
      uLight: { value: new THREE.Vector3(...look.light) },
      uOpacity: { value: look.opacity },
      uTint: { value: 1 },
    };
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: this.uniforms,
      vertexShader: `
        attribute vec4 aPuff;
        uniform float uTime, uLife, uRise, uDrift;
        uniform vec2 uSize, uWind;
        varying vec2 vUv;
        varying float vAge;
        #include <fog_pars_vertex>
        void main() {
          float t = fract(uTime / uLife + aPuff.w);
          vAge = t;
          vUv = uv;
          // Montée lente au pied, où les bouffées se fondent, dérive qui croît : le panache se couche en s'élevant.
          float wobble = sin(t * 7.0 + aPuff.w * 40.0) * 0.25 * t;
          vec3 centre = aPuff.xyz + vec3(
            uWind.x * uDrift * t * t - uWind.y * wobble,
            uRise * t * (0.5 + 0.5 * t),
            uWind.y * uDrift * t * t + uWind.x * wobble
          );
          vec4 mvPosition = modelViewMatrix * vec4(centre, 1.0);
          mvPosition.xy += position.xy * mix(uSize.x, uSize.y, sqrt(t));
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        uniform vec3 uDark, uLight;
        uniform float uOpacity, uTint;
        varying vec2 vUv;
        varying float vAge;
        #include <fog_pars_fragment>
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          float alpha = (1.0 - smoothstep(0.25, 1.0, r))
            * smoothstep(0.0, 0.08, vAge) * (1.0 - smoothstep(0.45, 1.0, vAge)) * uOpacity;
          if (alpha < 0.004) discard;
          // Dense et sombre à la sortie du conduit, plus pâle en se diluant ; le haut du disque prend le jour.
          vec3 colour = mix(uDark, uLight, smoothstep(0.0, 0.8, vAge) * 0.7 + vUv.y * 0.3) * uTint;
          gl_FragColor = vec4(colour, alpha);
          #include <fog_fragment>
        }
      `,
    });
    this.material.name = 'chimney-smoke';
    this.mesh = null;
    this.geometry = null;
  }

  /**
   * Remplace les conduits qui fument.
   * @param {Array<{x:number,y:number,z:number,phase:number}>} sources Sommet du
   *        conduit en coordonnées de scène, et sa phase (0 à 1, tirée au sol).
   */
  set(sources) {
    this.clear();
    if (!sources?.length) return;
    const { THREE } = this;
    const puffs = this.look.puffs;
    const data = new Float32Array(sources.length * puffs * 4);
    let i = 0;
    for (const source of sources) {
      for (let p = 0; p < puffs; p++) {
        data[i++] = source.x;
        data[i++] = source.y;
        data[i++] = source.z;
        data[i++] = (source.phase + p / puffs) % 1;
      }
    }
    const base = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = base.index;
    geometry.setAttribute('position', base.getAttribute('position'));
    geometry.setAttribute('uv', base.getAttribute('uv'));
    geometry.setAttribute('aPuff', new THREE.InstancedBufferAttribute(data, 4));
    geometry.instanceCount = sources.length * puffs;
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.name = 'chimney-smoke';
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    // Les sommets sont placés dans le shader : la sphère de la géométrie ne dit rien de la fumée.
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.mesh = mesh;
    this.geometry = geometry;
  }

  /** @param {number} delta Secondes écoulées. */
  advance(delta) {
    if (!this.mesh) return;
    this.uniforms.uTime.value = (this.uniforms.uTime.value + delta) % (this.uniforms.uLife.value * 600);
  }

  /** Direction du vent, en radians — même convention que `tractorLayer`. */
  setWindDirection(direction) {
    const angle = Number.isFinite(direction) ? direction : 0;
    this.uniforms.uWind.value.set(Math.cos(angle), Math.sin(angle));
  }

  /** @param {number} mix 0 en plein jour, 1 en pleine nuit. */
  setNight(mix) {
    const night = Math.min(1, Math.max(0, Number(mix) || 0));
    this.uniforms.uTint.value = 1 - night * this.look.nightDim;
  }

  clear() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.geometry.dispose();
    this.mesh = null;
    this.geometry = null;
  }

  dispose() {
    this.clear();
    this.material.dispose();
  }
}
