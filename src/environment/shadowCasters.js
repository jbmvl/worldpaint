/**
 * shadowCasters — ce qui peut porter une ombre visible, et rien d'autre.
 *
 * La boîte d'ombre fait 220 m de côté ; un écran de téléphone tenu droit n'en
 * voit qu'un secteur d'une trentaine de degrés. three.js y dessine pourtant tout
 * ce qui touche la boîte. On n'y garde que les projeteurs dont l'ombre peut
 * tomber dans l'image : ceux du champ de la caméra, étiré vers la lumière. Les
 * coins de la carte partent aussi : l'ombre s'y est déjà fondue
 * (`NEAR_SHADOW_FADE`).
 *
 * L'application peut garder une carte plusieurs images. Le champ est donc élargi
 * de `MARGIN_RAD` et `MARGIN_M`, et `covers` dit quand la caméra en est sortie :
 * la carte est alors à refaire (`SceneEnvironment.followShadow`).
 */

/** Marge autour du champ, en radians par côté. */
const MARGIN_RAD = (8 * Math.PI) / 180;
/** La même, en mètres, tout autour. */
const MARGIN_M = 5;
/** Distance où `covers` juge les bords du champ : au-delà de la portée des ombres. */
const COVER_M = 300;
/** L'octogone autour du cercle où l'ombre s'éteint, élargi pour le filtre et le biais. */
const FADE_ROOM = 1.02;
/** Coins du champ, en tournant. */
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

export class ShadowCasters {
  constructor(THREE) {
    this.THREE = THREE;
    /** Caméra de l'image à venir ; `null` : tout ce qui touche la boîte est dessiné. */
    this.camera = null;
    /** Champ élargi, tel qu'il était à la dernière carte. */
    this._view = null;
    this._volume = new THREE.Frustum();
    // three.js n'en teste que six ; ici leur nombre dépend de la lumière.
    this._volume.intersectsSphere = function intersectsSphere({ center, radius }) {
      for (const plane of this.planes) if (plane.distanceToPoint(center) < -radius) return false;
      return true;
    };
  }

  /** Pose le tri sur l'ombre d'une lumière directionnelle. */
  attach(shadow) {
    const boxOf = shadow.getFrustum.bind(shadow);
    shadow.getFrustum = () => {
      const box = boxOf();
      const light = shadow.camera;
      const cone = this.camera?.isPerspectiveCamera ? viewCone(this.THREE, this.camera, MARGIN_RAD) : null;
      this._view = cone && this._conePlanes(cone.apex, cone.rays);
      // Lu par le tirage par plages (`layers/visibleBlocks.js`), qui juge bloc par bloc.
      light.userData.casterPlanes = cone && [
        ...this._conePlanes(cone.apex, [...cone.rays, new this.THREE.Vector3().setFromMatrixColumn(light.matrixWorld, 2)]),
        ...this._fadePlanes(light),
        ...box.planes,
      ];
      if (!cone) return box;
      this._volume.planes = light.userData.casterPlanes;
      return this._volume;
    };
  }

  /**
   * Plans du cône convexe tendu sur `rays`, vers l'intérieur, écartés de
   * `MARGIN_M` : ceux qui passent par deux arêtes et laissent les autres du même
   * côté. Aucun si les arêtes font le tour de l'espace (soleil dans le dos).
   */
  _conePlanes(apex, rays) {
    const planes = [];
    for (let i = 0; i < rays.length; i++) for (let j = i + 1; j < rays.length; j++) {
      const normal = new this.THREE.Vector3().crossVectors(rays[i], rays[j]);
      if (normal.lengthSq() < 1e-8) continue;
      normal.normalize();
      const sides = rays.map((ray, k) => (k === i || k === j ? 0 : normal.dot(ray)));
      if (Math.min(...sides) < -1e-6) {
        if (Math.max(...sides) > 1e-6) continue;
        normal.negate();
      }
      planes.push(new this.THREE.Plane(normal, MARGIN_M - normal.dot(apex)));
    }
    return planes;
  }

  /** Les quatre coins de la carte, hors du cercle où l'ombre s'éteint. */
  _fadePlanes(light) {
    const { Vector3, Plane } = this.THREE;
    const right = new Vector3().setFromMatrixColumn(light.matrixWorld, 0);
    const up = new Vector3().setFromMatrixColumn(light.matrixWorld, 1);
    const centre = new Vector3().setFromMatrixPosition(light.matrixWorld);
    return CORNERS.map(([x, y]) => {
      const normal = right.clone().multiplyScalar(x).addScaledVector(up, y).normalize();
      return new Plane(normal, light.right * FADE_ROOM - normal.dot(centre));
    });
  }

  /** `false` si la carte en place peut manquer d'un projeteur dans le champ de `camera`. */
  covers(camera) {
    if (!this._view) return true;
    if (!camera.isPerspectiveCamera) return false;
    camera.updateMatrixWorld();
    const { apex, rays } = viewCone(this.THREE, camera, 0);
    const edges = [apex, ...rays.map((ray) => ray.multiplyScalar(COVER_M).add(apex))];
    return this._view.every((plane) => edges.every((point) => plane.distanceToPoint(point) >= 0));
  }
}

/** Le champ : la caméra, et ses quatre arêtes en directions du monde, chaque bord écarté de `margin`. */
function viewCone(THREE, camera, margin) {
  const m = camera.projectionMatrix.elements;
  // Le champ peut être décentré (`setViewOffset`).
  const slope = (side, scale, shift) => Math.tan(Math.max(-1.5, Math.min(1.5, Math.atan((side + m[shift]) / m[scale]) + side * margin)));
  return {
    apex: new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld),
    rays: CORNERS.map(([x, y]) => new THREE.Vector3(slope(x, 0, 8), slope(y, 5, 9), -1).transformDirection(camera.matrixWorld)),
  };
}
