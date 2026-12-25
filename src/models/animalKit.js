/*
 * animalKit — modeler une bête, et la rendre articulable.
 * ------------------------------------------------------
 * Tout volume est une peau (`skin`) : des anneaux tendus le long d'une ligne,
 * tronc, encolure, tête, patte ou queue. Une patte est d'un seul tenant de la
 * hanche au sabot et une encolure du poitrail à la nuque : chaque anneau dit
 * quelle part de la flexion il suit, si bien que la peau plie sans s'ouvrir.
 * Aucun triangle ne sert donc à cacher un joint, et c'est ce qui paie le galbe.
 *
 * Chaque sommet porte son membre, son pivot et, sur une patte, son genou. La
 * flexion du genou précède celle de la hanche dans le shader ; toutes les
 * instances conservent une seule géométrie par espèce.
 */

import { Kit } from './kit.js';

/**
 * Les membres articulés. L'ordre compte : le shader teste des intervalles
 * (`aLimb` entre 1 et 4 = une patte), donc les quatre pattes doivent rester
 * contiguës et les antérieures avant les postérieures.
 */
export const LIMB = {
  /** Tronc, tête morte, tout ce qui ne bouge pas par rapport au corps. */
  BODY: 0,
  LEG_FRONT_LEFT: 1,
  LEG_FRONT_RIGHT: 2,
  LEG_REAR_LEFT: 3,
  LEG_REAR_RIGHT: 4,
  /** Encolure et tête d'un bloc : elles plient ensemble pour brouter. */
  HEAD: 5,
  TAIL: 6,
  EAR: 7,
};

/** Les quatre pattes, dans l'ordre où une bête les pose. */
export const LEGS = [LIMB.LEG_FRONT_LEFT, LIMB.LEG_FRONT_RIGHT, LIMB.LEG_REAR_LEFT, LIMB.LEG_REAR_RIGHT];

/**
 * Attributs de sommet propres à la faune. WebGL n'en permet que seize, three
 * en prend huit : la faune tient dans les huit autres en tassant ce qui ne
 * sert que sur un membre.
 *
 * - `aPivot` : `(x, y, z)` du pivot du membre, puis `membre + 8 × robe` — le
 *   membre (`LIMB`) et la robe (1 si la teinte d'instance y porte, 0 sinon).
 * - `aJoint`, selon le membre :
 *   - patte : `(y, z)` du genou, part de sa flexion suivie par le sommet (0
 *     à la cuisse, un demi sur le joint, 1 au canon), avance au galop (rad) ;
 *   - tête : `(0, 0, 0, part de la rotation)` — 0 à la base de l'encolure,
 *     qui reste soudée au poitrail, 1 de la nuque au museau ;
 *   - oreille : `(y, z)` du pivot de la tête (sur l'axe), 0, 0 ;
 *   - queue : `(t, axe latéral y, axe latéral z, battement)` — `t` va de 0 à
 *     la naissance à 1 au bout ; l'axe latéral est celui autour duquel la
 *     queue balaie, perpendiculaire à sa direction au repos.
 * - `aShape`, selon le membre :
 *   - patte : `(hanche assise, genou assis, hanche couchée, genou couché)` ;
 *   - queue : `(levée au pas, enroulement au pas, tombée au repos,
 *     enroulement latéral au repos)`, en radians.
 * - `aSeat`, constant sur l'espèce : `(y, z)` du point autour duquel le
 *   tronc bascule, puis la bascule assise et la bascule couchée, en radians.
 */
export const PIVOT_ATTRIBUTE = 'aPivot';
export const JOINT_ATTRIBUTE = 'aJoint';
export const SHAPE_ATTRIBUTE = 'aShape';
export const SEAT_ATTRIBUTE = 'aSeat';
/** Pas de la robe dans `aPivot.w`, au-delà du dernier membre. */
export const COAT_STEP = 8;

/** Le membre (`LIMB`) du sommet `i`. */
export function limbAt(attributes, i) {
  return Math.round(attributes[PIVOT_ATTRIBUTE].getW(i)) % COAT_STEP;
}

/** 1 si la teinte d'instance porte sur le sommet `i`, 0 sinon. */
export function coatAt(attributes, i) {
  return attributes[PIVOT_ATTRIBUTE].getW(i) >= COAT_STEP - 0.5 ? 1 : 0;
}
/**
 * Nom de l'attribut d'instance : `vec4` (phase de foulée, amplitude, tête
 * baissée, part de bond). La quatrième composante fond le trot — les
 * diagonales alternent — vers le bond — les trains appariés ; voir
 * `FAUNA_SPECIES.bound`.
 */
export const MOTION_ATTRIBUTE = 'aMotion';
/** Composantes de `aMotion`, pour dimensionner le tampon d'instance. */
export const MOTION_SIZE = 4;
/**
 * Attribut d'instance de la pose : `vec4` (assis, couché, regard latéral, sol
 * dans le repère du modèle). Les deux premiers vont de 0 à 1 et ne sont
 * jamais non nuls ensemble ; le sol sert à poser la queue dessus plutôt
 * qu'à travers.
 */
export const POSE_ATTRIBUTE = 'aPose';
/** Attribut d'instance du repos : `vec4` (graine, côté de la queue, 0, 0). */
export const IDLE_ATTRIBUTE = 'aIdle';

/**
 * Couleur de robe, teintable par instance.
 *
 * Rend un gris — pas une couleur — parce que la teinte réelle vient de
 * l'instance (`setColorAt`) et que le shader **multiplie** les deux. Le
 * niveau de gris sert donc de modelé : `robe(1)` prend la teinte telle
 * quelle, `robe(0.55)` en donne une version assombrie au même endroit sur
 * toutes les bêtes — la croupe sombre d'une pie noire, l'ombre d'un ventre.
 *
 * Le drapeau voyage sur le tableau lui-même plutôt que dans un état de
 * l'assembleur : une couleur sait ainsi seule si elle est de la robe, et on
 * ne peut pas oublier de refermer un mode.
 *
 * @param {number} [shade] Modelé, de 0 (noir) à 1 (la teinte pleine).
 * @returns {number[]} Triplet marqué comme robe.
 */
export function robe(shade = 1) {
  const c = [shade, shade, shade];
  c.coat = 1;
  return c;
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unitVector(v) {
  const length = Math.hypot(...v) || 1;
  return v.map((c) => c / length);
}

/**
 * Anneaux d'une peau, écrits en table : `[z, y, w, h, b, bend]`, les trois
 * derniers facultatifs — voir `AnimalKit.skin`.
 */
export function rings(table) {
  return table.map(([z, y, w, h, b, bend]) => ({ z, y, w, h, b, bend }));
}

/** Assembleur d'animaux : les primitives de `Kit`, plus membres et robe. */
export class AnimalKit extends Kit {
  constructor(palette) {
    super(palette);
    /** @type {number[]} un membre par sommet. */
    this.limbs = [];
    /** @type {number[]} un pivot (x, y, z) par sommet. */
    this.pivots = [];
    /** @type {number[]} 1 si le sommet est de la robe. */
    this.coats = [];
    this.knees = [];
    this._knee = [0, 0, 0, 0];
    /** @type {number[]} part de la rotation du membre que suit le sommet, de 0 à 1. */
    this.bends = [];
    this._bends = [1, 1, 1];
    /** Par sommet : direction de la queue au repos `(dy, dz)`, longueur, battement. */
    this.tails = [];
    this.tailShapes = [];
    this._tail = [0, 0, 0, 0];
    this._tailShape = [0, 0, 0, 0];
    /** Postures au repos de l'espèce (voir `pose`), ou `null` : elle reste debout. */
    this.poseSpec = null;

    this._limb = LIMB.BODY;
    this._pivot = [0, 0, 0];

    /**
     * Bout du museau au repos, et articulation de l'encolure.
     *
     * Déclarés par l'espèce, ils servent à **calculer** l'angle de broutage
     * plutôt qu'à le régler à la main (voir `grazeAngleFor`). Sans eux, il
     * faudrait tenir un nombre par bête et le refaire à chaque retouche
     * d'encolure — et rien ne dirait qu'on l'a oublié, sinon une vache qui
     * broute trente centimètres au-dessus de l'herbe.
     *
     * Le museau seul est visé, et pas le point le plus bas de la tête : chez
     * un renne, ce sont les bois rabattus qui descendent le plus.
     */
    this.muzzlePoint = null;
    this.headPivot = null;
  }

  /** Déclare le bout du museau, au repos, en coordonnées du modèle. */
  muzzle(point) {
    this.muzzlePoint = point;
    return this;
  }

  /**
   * Pose ce qui suit sur un membre donné, tournant autour d'un pivot.
   *
   * @param {number} limb Un membre de `LIMB`.
   * @param {number[]} pivot Articulation `[x, y, z]` — épaule, hanche, garrot,
   *        naissance de la queue, base de l'oreille.
   * @param {Function} build Reçoit l'assembleur.
   */
  part(limb, pivot, build) {
    const limbBefore = this._limb;
    const pivotBefore = this._pivot;
    this._limb = limb;
    this._pivot = pivot;
    if (limb === LIMB.HEAD) this.headPivot = pivot;
    build(this);
    this._limb = limbBefore;
    this._pivot = pivotBefore;
    return this;
  }

  /** Comme `tri`, plus le membre, le pivot et l'appartenance à la robe. */
  tri(a, b, c, color, spin = 0) {
    const before = this.vertexCount;
    super.tri(a, b, c, color, spin);
    const coat = color && color.coat ? 1 : 0;
    for (let i = before; i < this.vertexCount; i++) {
      this.limbs.push(this._limb);
      this.pivots.push(this._pivot[0], this._pivot[1], this._pivot[2]);
      this.coats.push(coat);
      const bend = this._bends[i - before];
      this.bends.push(bend);
      this.knees.push(this._knee[0], this._knee[1], this._knee[2], this._knee[3] * bend);
      this.tails.push(...this._tail);
      this.tailShapes.push(...this._tailShape);
    }
    return this;
  }

  /**
   * Déclare les postures de repos de l'espèce : assise et couchée.
   *
   * Le tronc bascule autour de `seat` — l'épaule, pour une assise : l'avant
   * reste où il est, la croupe descend — et chaque patte ajoute à sa hanche
   * et à son genou les angles donnés, dans la convention du shader (un angle
   * positif envoie le pied vers l'arrière). Une antérieure qui doit rester
   * d'aplomb sous un tronc basculé reprend donc exactement la bascule.
   *
   * La hauteur à laquelle la bête se pose n'est pas déclarée : elle se déduit
   * de la géométrie pliée (`postureFloors`), pour que les pattes touchent le
   * sol quelle que soit la retouche du modèle.
   *
   * @param {Object} spec
   * @param {number[]} spec.seat `[y, z]` du point de bascule.
   * @param {{pitch:number, front:number[], rear:number[]}} [spec.sit]
   * @param {{pitch:number, front:number[], rear:number[]}} [spec.lie]
   */
  pose(spec) {
    this.poseSpec = spec;
    return this;
  }

  /**
   * Une peau tendue sur des anneaux, le long d'une ligne du plan (y, z).
   *
   * Chaque anneau est une ellipse à `sides` pans, perpendiculaire à la ligne :
   * `w` est sa demi-largeur, `h` sa demi-hauteur du côté du dos, `b` du côté du
   * ventre (`h` par défaut). Sur une patte, qui descend, `h` est l'avant et
   * `b` l'arrière. Un anneau de largeur nulle est une pointe : c'est lui qui
   * ferme un bout.
   *
   * Les facettes restent franches : leurs arêtes donnent sa lecture au flanc,
   * un lissage les effacerait.
   *
   * @param {Array<{y:number, z:number, w:number, h?:number, b?:number, x?:number,
   *        flat?:boolean, bend?:number}>} options.rings `flat` pose l'anneau à
   *        l'horizontale (une sole) ; `bend` est la part de la flexion suivie.
   * @param {number[]|function({s:number,i:number,up:number,x:number,at:number[]}):number[]} options.color
   *        Couleur, ou fonction du tronçon `s`, du pan `i`, de l'orientation du
   *        pan (`up` de −1 au ventre à 1 au dos, `x` de −1 à 1) et du centre
   *        `at` de la facette.
   * @param {number} [options.lump] Relief irrégulier de la peau (la toison).
   * @returns {{points:number[][][], sides:number, phase:number}} La peau,
   *          pour y poser un œil ou une oreille (`spot`).
   */
  skin({ rings, sides = 6, x = 0, color, lump = 0 }) {
    // Cette phase garde la gauche et la droite symétriques. Dos plat à quatre et
    // huit pans, arête dorsale à cinq, six et sept.
    const phase = sides % 2 ? Math.PI / 2 : Math.PI / sides;
    const last = rings.length - 1;
    const points = rings.map((r, s) => {
      const before = rings[Math.max(0, s - 1)];
      const after = rings[Math.min(last, s + 1)];
      // Bissectrice des deux tronçons voisins, chacun pesant autant.
      const unit = (p, q) => {
        const l = Math.hypot(q.y - p.y, q.z - p.z) || 1;
        return [(q.y - p.y) / l, (q.z - p.z) / l];
      };
      const u = unit(before, r);
      const v = unit(r, after);
      const length = Math.hypot(u[0] + v[0], u[1] + v[1]) || 1;
      const ty = r.flat ? -1 : (u[0] + v[0]) / length;
      const tz = r.flat ? 0 : (u[1] + v[1]) / length;
      const h = r.h ?? r.w;
      const b = r.b ?? h;
      const ring = [];
      for (let i = 0; i < sides; i++) {
        const a = phase + (i / sides) * Math.PI * 2;
        const grow = 1 + lump * Math.sin(i * 2.4 + s * 4.1);
        const out = Math.sin(a) * (Math.sin(a) > 0 ? h : b) * grow;
        ring.push([(r.x ?? x) + Math.cos(a) * r.w * grow, r.y + tz * out, r.z - ty * out]);
      }
      return ring;
    });

    const bendsBefore = this._bends;
    for (let s = 0; s < last; s++) {
      const p = points[s];
      const q = points[s + 1];
      const bp = rings[s].bend ?? 1;
      const bq = rings[s + 1].bend ?? 1;
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        const a = phase + ((i + 0.5) / sides) * Math.PI * 2;
        const paint = (...corners) => {
          if (typeof color !== 'function') return color;
          const at = [0, 1, 2].map((n) => (corners[0][n] + corners[1][n] + corners[2][n]) / 3);
          return color({ s, i, up: Math.sin(a), x: Math.cos(a), at });
        };
        if (rings[s].w > 0) {
          this._bends = [bp, bp, bq];
          this.tri(p[i], p[j], q[j], paint(p[i], p[j], q[j]));
        }
        if (rings[s + 1].w > 0) {
          this._bends = [bp, bq, bq];
          this.tri(p[i], q[j], q[i], paint(p[i], q[j], q[i]));
        }
      }
    }
    this._bends = bendsBefore;
    return { points, sides, phase, bends: rings.map((r) => r.bend ?? 1) };
  }

  /**
   * Un point de la surface d'une peau et sa normale : là où se pose un œil,
   * une corne, une oreille — au ras de la facette, ni noyé ni flottant.
   *
   * @param {number} s Position le long de la ligne, en anneaux (1,5 = à
   *        mi-chemin du deuxième et du troisième).
   * @param {number} angle Autour de la ligne : 0 à droite, π/2 sur le dos.
   */
  static spot(skin, s, angle) {
    const { points, sides, phase, bends } = skin;
    const k = Math.min(points.length - 2, Math.floor(s));
    const f = s - k;
    const turn = (((angle - phase) / (Math.PI * 2)) * sides + sides * 2) % sides;
    const i = Math.floor(turn);
    const g = turn - i;
    const j = (i + 1) % sides;
    const mix = (p, q, t) => p.map((v, n) => v + (q[n] - v) * t);
    const [a, b, c, d] = [points[k][i], points[k][j], points[k + 1][j], points[k + 1][i]];
    const along = mix(d, c, g).map((v, n) => v - mix(a, b, g)[n]);
    const across = mix(b, c, f).map((v, n) => v - mix(a, d, f)[n]);
    return {
      at: mix(mix(a, b, g), mix(d, c, g), f),
      normal: unitVector(cross(across, along)),
      along: unitVector(along),
      bend: bends[k] + (bends[k + 1] - bends[k]) * f,
    };
  }

  /**
   * Paire d'yeux posés sur une peau de tête : une amande bombée, quatre
   * facettes par œil. `iris` ajoute une pupille à un œil clair.
   */
  eyes(skin, { s, angle = 0.35, size, color, iris = null }) {
    const almond = (spot, side, half, lift, c, narrow) => {
      const { at, normal } = spot;
      const along = spot.along;
      const up = cross(normal, along);
      const p = (u, v, w) => {
        const q = at.map((o, n) => o + along[n] * u + up[n] * v + normal[n] * w);
        return [q[0] * side, q[1], q[2]];
      };
      const sink = -half * 0.25;
      const rim = [p(half * narrow, 0, sink), p(0, half * 0.75, sink), p(-half * narrow, 0, sink), p(0, -half * 0.75, sink)];
      const top = p(0, 0, lift);
      for (let i = 0; i < 4; i++) {
        const [a, b] = side > 0 ? [rim[i], rim[(i + 1) % 4]] : [rim[(i + 1) % 4], rim[i]];
        this.tri(a, b, top, c);
      }
    };
    for (const side of [-1, 1]) {
      const spot = AnimalKit.spot(skin, s, angle);
      almond(spot, side, size, size * 0.45, iris || color, 1);
      if (iris) almond(spot, side, size * 0.72, size * 0.6, color, 0.4);
    }
    return this;
  }

  /** Pointe à trois pans : andouiller, défense, griffe, doigt, dent de crête. */
  spike(from, to, width, color) {
    return this.horn([from, to], width, color);
  }

  /** Corne ou merrain : une ligne de points de l'espace, effilée jusqu'à sa pointe. */
  horn(line, width, color) {
    const last = line.length - 1;
    const ring = (i) => {
      const d = unitVector(line[Math.min(last, i + 1)].map((v, n) => v - line[Math.max(0, i - 1)][n]));
      const u = unitVector(cross(Math.abs(d[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], d));
      const v = cross(d, u);
      const r = (width / 2) * (1 - (i / last) * 0.75);
      return [0, 1, 2].map((k) => {
        const a = (k / 3) * Math.PI * 2;
        return line[i].map((o, n) => o + (u[n] * Math.cos(a) + v[n] * Math.sin(a)) * r);
      });
    };
    let base = ring(0);
    for (let i = 1; i <= last; i++) {
      const next = i < last ? ring(i) : null;
      for (let k = 0; k < 3; k++) {
        const j = (k + 1) % 3;
        if (next) this.quad(base[k], base[j], next[j], next[k], color);
        else this.tri(base[k], base[j], line[last], color);
      }
      base = next;
    }
    return this;
  }

  /**
   * Une feuille pliée le long de sa nervure, à deux faces : oreille, aile,
   * plume. Dressée selon +Y et ouverte vers +Z avant transformation.
   * `blunt` arrondit le bout ; `sink` enfonce la racine sous l'attache.
   */
  leaf({ length, width, fold = 0.25, belly = 0.4, blunt = 0, sink = 0, color, colorInner = color, ...t }) {
    const p = (x, y, z) => Kit.transform([x, y - sink, z], t);
    const w = width / 2;
    const root = p(0, 0, 0);
    const side = [p(-w, length * belly, width * fold), p(w, length * belly, width * fold)];
    const tip = blunt
      ? [p(-w * blunt, length, width * fold * 0.5), p(w * blunt, length, width * fold * 0.5)]
      : [p(0, length, 0), p(0, length, 0)];
    this.tri(root, side[1], tip[1], colorInner).tri(root, tip[0], side[0], colorInner);
    this.tri(root, tip[1], side[1], color).tri(root, side[0], tip[0], color);
    if (blunt) this.tri(root, tip[1], tip[0], colorInner).tri(root, tip[0], tip[1], color);
    return this;
  }

  /**
   * Une aile repliée contre le flanc, pointe en arrière. `x` est le côté, signé ;
   * `tuck` rapproche la pointe du corps, en radians.
   */
  wing({ x, tuck = 0, ...leaf }) {
    const side = Math.sign(x);
    return this.leaf({ fold: 0.15, ...leaf, x, roll: (side * Math.PI) / 2, yaw: -side * (Math.PI / 2 - tuck) });
  }

  /**
   * Une patte complète, de la hanche au sabot, d'une seule peau.
   *
   * Le coude (ou le jarret) distingue une patte d'un pilotis : `bend` porte
   * son écart, en mètres, compté vers +Z ; il est **négatif pour une patte
   * arrière**, dont le jarret pointe en arrière. Le haut de la cuisse
   * (`haunch`, demi-profondeurs avant et arrière) affleure le flanc : c'est
   * l'épaule ou la fesse qu'on lit sous la robe.
   *
   * @param {number} options.limb Membre (`LIMB.LEG_*`), qui porte aussi le
   *        pivot : c'est autour de l'attache que la patte balance.
   * @param {number} [options.plant] Avancée du pied par rapport à l'attache.
   * @param {number} [options.toe] Longueur du pied vers l'avant, en part de sa
   *        largeur : un sabot est rond, une patte de fauve allongée.
   * @param {boolean} [options.sole] Ferme le dessous du pied, pour les bêtes
   *        qui se couchent et le montrent.
   * @param {number[]} [options.shank] Couleur sous le genou (balzane).
   */
  leg({
    limb, x, z, top,
    bend = 0.05, knee = 0.52, plant = 0,
    width, haunch = null, widthFoot = null, foot = null, footHeight = 0.1, toe = 0.65,
    sides = 5, sole: closed = false, color, shank = color, footColor,
  }) {
    const thin = widthFoot ?? width * 0.62;
    const sole = foot ?? thin * 1.2;
    const kneeY = top * (1 - knee);
    const kneeZ = z + bend;
    const footZ = z + plant;
    const [front, back] = haunch || [width * 0.62, width * 0.62];
    const colors = [color, color, shank, shank, footColor, footColor];
    return this.part(limb, [x, top, z], (k) => {
      const kneeBefore = k._knee;
      k._knee = [x, kneeY, kneeZ, 1];
      const calf = 0.24;
      k.skin({
        x,
        sides,
        rings: [
          { y: top + front * 0.08, z, x: x - Math.sign(x) * width * 0.5, w: width * 0.26, h: front * 0.6, b: back * 0.6, bend: 0 },
          { y: top - (top - kneeY) * 0.3, z: z + bend * 0.12, x: x - Math.sign(x) * width * 0.08, w: width * 0.54, h: front, b: back, bend: 0 },
          { y: kneeY, z: kneeZ, w: thin * 0.6, h: thin * 0.66, bend: 0.5 },
          { y: kneeY + (footHeight - kneeY) * calf, z: kneeZ + (footZ - kneeZ) * calf, w: thin * 0.44, h: thin * 0.5 },
          { y: footHeight, z: footZ, w: thin * 0.52, h: thin * 0.56, flat: true },
          { y: 0, z: footZ, w: sole * 0.55, h: sole * toe, b: sole * 0.5, flat: true },
          ...(closed ? [{ y: 0, z: footZ, w: 0, flat: true }] : []),
        ],
        color: ({ s }) => colors[s],
      });
      k._knee = kneeBefore;
    });
  }

  /**
   * Les quatre pattes : `front` et `rear` se règlent à part, le reste est
   * commun. Leurs `x` et `z` sont ceux de l'attache, côté droit.
   */
  legs({ front, rear, ...common }) {
    LEGS.forEach((limb, i) => {
      const own = i < 2 ? front : rear;
      this.leg({ ...common, ...own, limb, x: (i % 2 ? 1 : -1) * own.x });
    });
    return this;
  }

  /**
   * Paire d'oreilles, symétriques, articulées à leur base.
   *
   * Elles sont sur `LIMB.EAR` et non sur la tête : une bête qui broute garde
   * la tête au sol et remue les oreilles, c'est même à peu près le seul
   * mouvement qu'on lui voit de loin. `spread` les ouvre vers l'extérieur :
   * 0 dressées, π/2 à l'horizontale, au-delà tombantes.
   */
  ears({ x, y, z, tilt = 0, spread = 0.4, yaw = 0, length, belly = 0.35, ...leaf }) {
    // La racine d'une feuille est une pointe : noyée dans le crâne, l'oreille
    // en sort déjà large. `length` est ce qui dépasse.
    const buried = 0.65 * belly;
    const whole = length / (1 - buried);
    for (const side of [-1, 1]) {
      this.part(LIMB.EAR, [side * x, y, z], (k) => {
        k.leaf({ ...leaf, length: whole, belly, sink: whole * buried, x: side * x, y, z, roll: -side * spread, tilt, yaw: side * yaw });
      });
    }
    return this;
  }

  /**
   * Crête à deux pentes : crinière, soies du sanglier. `line` va du garrot à
   * la nuque, chaque point portant sa hauteur et la part de la flexion suivie.
   *
   * @param {Array<{y:number,z:number,rise:number,lean?:number,bend?:number}>} line
   *        `lean` décale le faîte le long de Z.
   */
  crest({ line, width, color }) {
    const w = width / 2;
    const bendsBefore = this._bends;
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1];
      const q = line[i];
      const top = (r) => [0, r.y + r.rise, r.z + (r.lean ?? 0)];
      const bp = p.bend ?? 1;
      const bq = q.bend ?? 1;
      for (const side of [-1, 1]) {
        const a = [side * w, p.y, p.z];
        const b = [side * w, q.y, q.z];
        const order = side > 0
          ? [[a, top(p), top(q)], [a, top(q), b]]
          : [[a, top(q), top(p)], [a, b, top(q)]];
        this._bends = side > 0 ? [bp, bp, bq] : [bp, bq, bp];
        this.tri(...order[0], color);
        this._bends = [bp, bq, bq];
        this.tri(...order[1], color);
      }
    }
    this._bends = bendsBefore;
    return this;
  }

  /**
   * Bois de cervidé : un merrain courbe et ses andouillers.
   *
   * Ce sont eux qu'on lit avant tout le reste dans un sous-bois — plus tôt
   * que la robe, plus tôt que la taille.
   *
   * @param {number[][]} options.beam Ligne du merrain, côté droit.
   * @param {Array<{at:number, to:number[]}>} options.tines Andouillers :
   *        point du merrain d'où il part (indice, fractionnaire admis) et
   *        déplacement de la base à la pointe.
   */
  antlers({ beam, tines, width, color }) {
    for (const side of [-1, 1]) {
      const flip = ([x, y, z]) => [side * x, y, z];
      this.horn(beam.map(flip), width, color);
      for (const { at, to } of tines) {
        const i = Math.min(beam.length - 2, Math.floor(at));
        const base = beam[i].map((v, n) => v + (beam[i + 1][n] - v) * (at - i));
        this.spike(flip(base), flip(base.map((v, n) => v + to[n])), width * 0.7, color);
      }
    }
    return this;
  }

  /**
   * Queue articulée à sa naissance.
   * `droop` est la part de la longueur qui tombe plutôt qu'elle ne suit le
   * corps : nulle pour un renard qui la porte à l'horizontale, franche pour un
   * cheval dont elle balaie près du sol, négative pour une queue relevée.
   *
   * `profile` donne la demi-épaisseur le long de la queue, `[t, r]` avec `t`
   * de 0 à la naissance à 1 au bout : c'est lui qui fait le toupet d'une vache
   * ou le panache d'un renard. Une queue qui porte un battement (`wave`, en
   * radians au bout) se courbe et ondule, d'après `shape` — voir
   * `SHAPE_ATTRIBUTE` ; sans lui, elle balaie d'un bloc.
   */
  tail({ y, z, length, profile, droop = 0.8, wave = 0, shape = null, sides = 4, color }) {
    const dy = -droop;
    const dz = -Math.sqrt(Math.max(0, 1 - droop * droop));
    const tailBefore = this._tail;
    const shapeBefore = this._tailShape;
    this._tail = [dy, dz, length, wave];
    this._tailShape = shape ? [shape.lift ?? 0, shape.curl ?? 0, shape.droop ?? 0, shape.wrap ?? 0] : [0, 0, 0, 0];
    this.part(LIMB.TAIL, [0, y, z], (k) => {
      k.skin({ sides, color, rings: profile.map(([t, r]) => ({ y: y + dy * length * t, z: z + dz * length * t, w: r })) });
    });
    this._tail = tailBefore;
    this._tailShape = shapeBefore;
    return this;
  }

  /** Les attributs propres à la faune, posés au moment de figer la géométrie. */
  decorate(THREE, geometry) {
    const head = this.headPivot || [0, 0, 0];
    // Le pivot de la tête n'a pas de place pour son x : il est sur l'axe.
    if (head[0] !== 0) throw new Error('animalKit: pivot de tête hors de l’axe');
    const count = this.limbs.length;
    const spec = this.poseSpec;
    const sit = spec?.sit || { pitch: 0, front: [0, 0], rear: [0, 0] };
    const lie = spec?.lie || { pitch: 0, front: [0, 0], rear: [0, 0] };
    const seat = spec?.seat || [0, 0];
    const pivots = new Float32Array(count * 4);
    const joints = new Float32Array(count * 4);
    const shapes = new Float32Array(count * 4);
    const seats = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const limb = this.limbs[i];
      pivots.set([this.pivots[i * 3], this.pivots[i * 3 + 1], this.pivots[i * 3 + 2], limb + COAT_STEP * this.coats[i]], i * 4);
      seats.set([seat[0], seat[1], sit.pitch, lie.pitch], i * 4);
      if (limb >= LIMB.LEG_FRONT_LEFT && limb <= LIMB.LEG_REAR_RIGHT) {
        const rear = limb >= LIMB.LEG_REAR_LEFT;
        const s = rear ? sit.rear : sit.front;
        const l = rear ? lie.rear : lie.front;
        joints.set([this.knees[i * 4 + 1], this.knees[i * 4 + 2], this.knees[i * 4 + 3], 0], i * 4);
        shapes.set([s[0], s[1], l[0], l[1]], i * 4);
      } else if (limb === LIMB.HEAD) {
        joints.set([0, 0, 0, this.bends[i]], i * 4);
      } else if (limb === LIMB.EAR) {
        joints.set([head[1], head[2], 0, 0], i * 4);
      } else if (limb === LIMB.TAIL) {
        // `t` est la projection sur l'axe de la queue au repos : un sommet du
        // pourtour et un sommet de l'axe, à la même cote, plient ensemble.
        const [dy, dz, length, wave] = this.tails.slice(i * 4, i * 4 + 4);
        const py = this.positions[i * 3 + 1] - this.pivots[i * 3 + 1];
        const pz = this.positions[i * 3 + 2] - this.pivots[i * 3 + 2];
        const t = length > 0 ? Math.max(0, Math.min(1.2, (py * dy + pz * dz) / length)) : 0;
        // L'axe latéral : direction × X, dans le plan (y, z).
        joints.set([t, dz, -dy, wave], i * 4);
        shapes.set(this.tailShapes.slice(i * 4, i * 4 + 4), i * 4);
      }
    }
    geometry.setAttribute(PIVOT_ATTRIBUTE, new THREE.Float32BufferAttribute(pivots, 4));
    geometry.setAttribute(JOINT_ATTRIBUTE, new THREE.Float32BufferAttribute(joints, 4));
    geometry.setAttribute(SHAPE_ATTRIBUTE, new THREE.Float32BufferAttribute(shapes, 4));
    geometry.setAttribute(SEAT_ATTRIBUTE, new THREE.Float32BufferAttribute(seats, 4));
  }
}
