/*
 * waterSteps — le barrage des retenues (`terrain/waterLips.js`). Un seul
 * maillage fusionné, au matériau du mobilier : aucun programme de plus à
 * compiler, un appel de dessin.
 *
 * Le terrain interpole la marche entre un sommet à la cote du lac et un
 * sommet au pied : sa face penche sur une maille, et c'est elle qu'il faut
 * couvrir. Le mur se tient donc en aval du bord, et son parement descend sous
 * le pied le plus bas à portée. Ses bouts, sondés dans le versant, s'y
 * enfouissent.
 */
import { randomAt } from '../core/groundSeed.js';
import { createFurnitureMaterial } from './furnitureKit.js';

/** Portée de la recherche du pied, en mètres le long de la normale. */
const FOOT_REACH_M = 40;

/** Profil du sol le long de la normale, au mètre (`heights[d - 1]`), et son point le plus bas. */
function groundProfile(p, groundAt) {
  const heights = new Float64Array(FOOT_REACH_M);
  let bottom = Infinity;
  for (let d = 1; d <= FOOT_REACH_M; d++) {
    heights[d - 1] = groundAt(p.x + p.nx * d, p.z + p.nz * d);
    bottom = Math.min(bottom, heights[d - 1]);
  }
  return Number.isFinite(bottom) ? { heights, bottom } : null;
}

/**
 * Coupe d'un barrage, de l'amont vers l'aval : parement amont, garde-corps,
 * chaussée du couronnement, garde-corps, puis le parement aval en gradins
 * jusqu'à `base`, d'où le fond revient à plat sous le parement amont. Les
 * rangs 3→4 sont la chaussée, 1→3 et 4→6 les garde-corps. `base` est commune
 * à tout le barrage : les coupes voisines ont le même nombre de rangs.
 *
 * Le MNT porte souvent le barrage lui-même, lissé : chaque gradin recule
 * jusqu'où le sol passe sous son niveau, sans quoi ce parement-là percerait
 * les marches — jusqu'au fruit `maxBatter` : au-delà, c'est le versant.
 */
function damSection(top, base, look, ground) {
  const crest = top + look.crestM, rail = crest + look.parapetM;
  const w = look.crestWidthM, t = look.parapetWidthM, h = look.stepM, tread = look.batter * h;
  const rows = [
    [-t, NaN], [-t, rail], [0, rail], [0, crest],
    [w - t, crest], [w - t, rail], [w, rail], [w, crest],
  ];
  let d = 1;
  for (let x = w, y = crest; y > base; x += tread) {
    y -= h;
    while (d < FOOT_REACH_M && ground.heights[d - 1] >= y) d++;
    x = Math.max(x, Math.min(d, w + look.maxBatter * (crest - y)));
    rows.push([x, y], [x + tread, y]);
  }
  // Le parement amont descend au fond, à plat : la coupe est fermée, sous l'eau et le sol.
  rows[0][1] = rows[rows.length - 1][1];
  return rows;
}

const ROAD = 3, RAILS = new Set([1, 2, 4, 5]);

export class WaterSteps {
  constructor({ THREE, scene, theme }) {
    this.THREE = THREE;
    this.scene = scene;
    this.look = theme.water.steps.dam;
    this.material = createFurnitureMaterial(THREE);
    this.mesh = null;
    this.lips = [];
  }

  /**
   * @param {object[]} lips Barrages de `findWaterLips`.
   * @param {(x:number,z:number)=>number} groundAt Surface affichée, en unités de scène.
   * @param {number} verticalScale Exagération du relief : `top` est en mètres du MNT.
   * @param {object} frame Repère, pour les graines.
   */
  rebuild(lips, { groundAt, verticalScale = 1, frame }) {
    this.lips = lips;
    this.clear();
    const look = this.look;
    const positions = [], colors = [];
    const put = (p, [d, y]) => positions.push(p.x + p.nx * d, y, p.z + p.nz * d);
    const paint = (c, k) => { for (let i = 0; i < k; i++) colors.push(c[0], c[1], c[2]); };
    for (const lip of lips) {
      const top = lip.top * verticalScale;
      // Une coupe sur deux sondes : la courbe d'un barrage tient à six mètres près.
      const points = lip.points.filter((_, i, all) => i % 2 === 0 || i === all.length - 1);
      const grounds = points.map(p => groundProfile(p, groundAt));
      const base = Math.min(top - 1, ...grounds.filter(Boolean).map(g => g.bottom)) - 1;
      const sections = grounds.map(g => (g ? damSection(top, base, look, g) : null));
      // Le rang où chaque coupe passe sous son propre pied : plus bas, tout est enfoui.
      const depth = sections.map((rows, i) => {
        if (!rows) return 0;
        const k = rows.findIndex(([, y], r) => r > 7 && y < grounds[i].bottom - 1);
        return k < 0 ? rows.length - 1 : k;
      });
      // Les plots de bétonnage : une nuance par plot, tirée du sol à son départ.
      let along = 0, block = -1, shade = look.face;
      for (let i = 0; i < points.length; i++) {
        const a = sections[i], b = sections[i + 1], p = points[i], q = points[i + 1];
        if (i && a) along += Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z);
        if (!a) continue;
        if (Math.floor(along / look.blockM) !== block) {
          block = Math.floor(along / look.blockM);
          const k = 1 + look.blockShade * (randomAt(frame, p.x, p.z, 0xda4) - 0.5);
          shade = look.face.map(c => c * k);
        }
        if (b) {
          for (let r = 0, end = Math.max(depth[i], depth[i + 1]); r < end; r++) {
            put(p, a[r]); put(q, b[r]); put(q, b[r + 1]);
            put(p, a[r]); put(q, b[r + 1]); put(p, a[r + 1]);
            paint(r === ROAD ? look.crest : RAILS.has(r) ? look.parapet : shade, 6);
          }
        }
        // Les bouts se ferment : le corps, puis chaque garde-corps.
        if (!sections[i - 1] || !b) {
          const rect = (x0, y0, x1, y1) => {
            put(p, [x0, y0]); put(p, [x1, y0]); put(p, [x1, y1]);
            put(p, [x0, y0]); put(p, [x1, y1]); put(p, [x0, y1]);
          };
          // Une tranche par gradin, du parement amont à sa contremarche.
          let bands = 0;
          for (let r = 7; r < depth[i]; r += 2, bands++) rect(a[0][0], a[r + 1][1], a[r][0], a[r][1]);
          paint(shade, 6 * bands);
          rect(a[1][0], a[3][1], a[2][0], a[1][1]);
          rect(a[4][0], a[3][1], a[6][0], a[5][1]);
          paint(look.parapet, 12);
        }
      }
    }
    if (!positions.length) return;
    const { THREE } = this;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'waterSteps';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.scene.add(this.mesh);
  }

  clear() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }

  /** Lâche les mailles construites sans les détruire : elles sont à qui les range. */
  release() {
    this.mesh = null;
  }

  dispose() {
    this.clear();
    this.material.dispose();
  }
}
