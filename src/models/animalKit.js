/*
 * animalKit — modeler une bête, et la rendre articulable.
 * ------------------------------------------------------
 * Corps en sections facettées, membres effilés et articulation hiérarchique.
 * Chaque sommet porte son membre, son pivot et, pour le bas d'une patte,
 * son genou. La flexion du genou précède celle de la hanche dans le shader ;
 * toutes les instances conservent une seule géométrie par espèce.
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
 *   - patte : `(y, z)` du genou, 1 si le genou plie, avance au galop (rad) ;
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
      this.knees.push(...this._knee);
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
   * Un corps, décrit par ses sections transversales de la queue au museau.
   *
   * Chaque section est une ellipse approchée par `sides` pans, dans le plan
   * (x, y) à une cote `z` donnée. Entre deux sections voisines, un anneau de
   * facettes ; aux deux bouts, un obturateur en éventail.
   *
   * C'est la seule façon d'obtenir un galbe sans lissage : ce sont les arêtes
   * entre pans qui donnent au flanc sa lecture, et un `computeVertexNormals`
   * les effacerait.
   *
   * @param {Array<{z:number,y:number,w:number,h:number}>} sections Cote,
   *        hauteur de l'axe, demi-largeur, demi-hauteur. Au moins deux.
   * @param {number} [options.sides] Pans — 6 pour une bête ordinaire, 8 pour
   *        celles qu'on regarde de près (le cheval, l'ours).
   * @param {number} [options.roll] Rotation du corps entier autour de Z.
   */
  loft({ sections, sides = 6, color, colorBelly = null, cap = true, ...t }) {
    if (!sections || sections.length < 2) return this;
    const belly = colorBelly || color;
    const p = (x, y, z) => Kit.transform([x, y, z], t);

    // Déphasage d'un demi-pan : sans lui, un pan tombe pile sur le dos et un
    // autre pile sous le ventre, et la bête a une arête dorsale. Décalée, elle
    // a deux pans qui se rejoignent en crête — ce qu'a un vrai garrot.
    const phase = Math.PI / sides;
    const ring = (s) => {
      const out = [];
      for (let i = 0; i < sides; i++) {
        const a = phase + (i / sides) * Math.PI * 2;
        out.push(p(Math.cos(a) * s.w, s.y + Math.sin(a) * s.h, s.z));
      }
      return out;
    };

    const rings = sections.map(ring);
    for (let s = 0; s < rings.length - 1; s++) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        // Le bas du corps est plus sombre : un ventre ne reçoit pas le ciel.
        const a = phase + ((i + 0.5) / sides) * Math.PI * 2;
        this.quad(rings[s][i], rings[s][j], rings[s + 1][j], rings[s + 1][i], Math.sin(a) < -0.3 ? belly : color);
      }
    }

    if (cap) {
      const back = p(0, sections[0].y, sections[0].z);
      for (let i = 0; i < sides; i++) {
        this.tri(back, rings[0][(i + 1) % sides], rings[0][i], color);
      }
      const last = rings.length - 1;
      const front = p(0, sections[last].y, sections[last].z);
      for (let i = 0; i < sides; i++) {
        this.tri(front, rings[last][i], rings[last][(i + 1) % sides], color);
      }
    }
    return this;
  }

  /**
   * Tronçon effilé entre deux points du plan (y, z), à `x` constant.
   *
   * La brique de tout ce qui est allongé. `strutYZ` fait déjà ça pour la
   * crosse d'un lampadaire, mais à section constante : une patte à section
   * constante est un tube, et un tube n'a pas de genou.
   *
   * @param {{y:number,z:number}} options.from Extrémité fixe (l'épaule).
   * @param {{y:number,z:number}} options.to   Extrémité libre (le pied).
   */
  bone({ x = 0, from, to, width, depth = null, widthEnd = null, depthEnd = null, color, colorEnd = null }) {
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const length = Math.hypot(dy, dz);
    if (length <= 1e-6) return this;
    return this.taper({
      x,
      y: from.y,
      z: from.z,
      tilt: Math.atan2(dz, dy),
      width,
      depth: depth ?? width,
      widthTop: widthEnd ?? width,
      depthTop: depthEnd ?? depth ?? width,
      height: length,
      color,
      colorTop: colorEnd,
    });
  }

  /**
   * Une patte complète : cuisse, canon, pied — et le pivot à l'épaule.
   *
   * Le coude (ou le jarret) est ce qui distingue une patte d'un pilotis : la
   * cuisse part vers l'arrière, le canon revient vers l'avant. `bend` porte
   * cet écart, en mètres, compté vers +Z ; il est **négatif pour une patte
   * arrière**, dont le jarret pointe en arrière — c'est ce qui donne à un
   * cheval sa ligne de croupe et à un chien son allure.
   *
   * @param {number} options.limb Membre (`LIMB.LEG_*`), qui porte aussi le
   *        pivot : c'est autour de l'attache que la patte balance.
   */
  leg({
    limb,
    x,
    z,
    top,
    bend = 0.05,
    knee = 0.52,
    width,
    widthFoot = null,
    foot = null,
    footHeight = 0.1,
    color,
    footColor,
  }) {
    const thin = widthFoot ?? width * 0.62;
    const kneeY = top * (1 - knee);
    const footY = footHeight;
    return this.part(limb, [x, top, z], (k) => {
      k.bone({
        x,
        from: { y: top, z },
        to: { y: kneeY, z: z + bend },
        width,
        widthEnd: thin * 1.15,
        color,
      });
      // Le volume du joint couvre la jonction lorsque le canon se replie.
      k.loft({ sections: [
        { z: z + bend - thin * 0.8, y: kneeY, w: thin * 0.25, h: thin * 0.25 },
        { z: z + bend, y: kneeY, w: thin * 0.56, h: thin * 0.56 },
        { z: z + bend + thin * 0.8, y: kneeY, w: thin * 0.25, h: thin * 0.25 },
      ], x, sides: 5, color });
      const previousKnee = k._knee;
      k._knee = [x, kneeY, z + bend, 1];
      k.bone({
        x,
        from: { y: kneeY, z: z + bend },
        to: { y: footY, z },
        width: thin * 1.15,
        widthEnd: thin,
        color,
      });
      // Sabot, patte ou serre : un talon plus large que le canon, posé au sol.
      // Sans lui la jambe se termine en pointe et la bête flotte.
      k.taper({
        x,
        z,
        width: (foot ?? thin) * 1.2,
        depth: (foot ?? thin) * 1.35,
        widthTop: foot ?? thin,
        depthTop: (foot ?? thin) * 1.1,
        height: footHeight,
        color: footColor,
      });
      k._knee = previousKnee;
    });
  }

  /**
   * Paire d'oreilles, symétriques, articulées à leur base.
   *
   * Elles sont sur `LIMB.EAR` et non sur la tête : une bête qui broute garde
   * la tête au sol et remue les oreilles, c'est même à peu près le seul
   * mouvement qu'on lui voit de loin.
   */
  ears({ x, y, z, length, width, depth = null, tilt = 0, spread = 0.4, tip = 0.45, yaw = 0, color }) {
    for (const side of [-1, 1]) {
      this.part(LIMB.EAR, [side * x, y, z], (k) => {
        k.taper({
          x: side * x,
          y,
          z,
          roll: side * spread,
          tilt,
          yaw: side * yaw,
          width,
          depth: depth ?? width * 0.5,
          widthTop: width * tip,
          depthTop: (depth ?? width * 0.5) * 0.5,
          height: length,
          color,
        });
      });
    }
    return this;
  }

  /** Paire de cornes recourbées : deux tronçons par côté, sur la tête. */
  horns({ x, y, z, length, width, sweep = 1, color }) {
    for (const side of [-1, 1]) {
      const midY = y + length * 0.6;
      const midZ = z - length * 0.25 * sweep;
      this.bone({
        x: side * x,
        from: { y, z },
        to: { y: midY, z: midZ },
        width,
        widthEnd: width * 0.8,
        color,
      });
      this.bone({
        x: side * x * 1.35,
        from: { y: midY, z: midZ },
        to: { y: midY + length * 0.3, z: midZ - length * 0.55 * sweep },
        width: width * 0.8,
        widthEnd: width * 0.45,
        color,
      });
    }
    return this;
  }

  /**
   * Bois de cervidé : un merrain montant et ses andouillers.
   *
   * Ce sont eux qu'on lit avant tout le reste dans un sous-bois — plus tôt
   * que la robe, plus tôt que la taille. Ils valent donc les quelques dizaines
   * de triangles qu'ils coûtent.
   *
   * @param {number} options.tines Andouillers par merrain.
   * @param {number} options.rake  Rabattement vers l'avant, en mètres au bout
   *        du merrain — nul pour un chevreuil, franc pour un renne.
   */
  antlers({ x, y, z, length, width, tines = 2, spread = 0.3, rake = 0, color }) {
    for (const side of [-1, 1]) {
      const tipY = y + length;
      const tipX = side * (x + spread * length);
      const tipZ = z + rake;
      this.bone({
        x: side * x,
        from: { y, z },
        to: { y: tipY, z: tipZ },
        width,
        widthEnd: width * 0.55,
        color,
      });
      // Le merrain penche en s'élevant : les andouillers sont posés le long de
      // la corde, pas sur une verticale, sinon ils partent du vide.
      for (let i = 0; i < tines; i++) {
        const t = 0.35 + (i / Math.max(1, tines)) * 0.5;
        const baseY = y + length * t;
        const baseZ = z + rake * t;
        const baseX = side * (x + spread * length * t);
        const grow = length * (0.4 - i * 0.08);
        this.bone({
          x: baseX,
          from: { y: baseY, z: baseZ },
          to: { y: baseY + grow * 0.55, z: baseZ + grow * 0.8 },
          width: width * 0.7,
          widthEnd: width * 0.35,
          color,
        });
      }
    }
    return this;
  }

  /**
   * Queue articulée à sa naissance, en un ou plusieurs tronçons.
   * `droop` est la part de la longueur qui tombe plutôt qu'elle ne suit le
   * corps : nulle pour un renard qui la porte à l'horizontale, franche pour un
   * cheval dont elle balaie près du sol.
   *
   * Une queue en plusieurs tronçons (`segments`) se courbe : le shader la
   * plie progressivement de la naissance au bout, d'après `wave` (amplitude
   * du battement, en radians au bout) et `shape` — voir `SHAPE_ATTRIBUTE`.
   * D'un seul tronçon, elle balaie d'un bloc, comme avant.
   */
  tail({ y, z, length, width, widthEnd = null, droop = 0.8, tuft = null, segments = 1, wave = 0, shape = null, color }) {
    const endY = y - length * droop;
    const endZ = z - length * Math.sqrt(Math.max(0, 1 - droop * droop));
    const tailBefore = this._tail;
    const shapeBefore = this._tailShape;
    const dy = (endY - y) / length;
    const dz = (endZ - z) / length;
    this._tail = [dy, dz, length, wave];
    this._tailShape = shape ? [shape.lift ?? 0, shape.curl ?? 0, shape.droop ?? 0, shape.wrap ?? 0] : [0, 0, 0, 0];
    const end = widthEnd ?? width * 0.6;
    this.part(LIMB.TAIL, [0, y, z], (k) => {
      for (let i = 0; i < segments; i++) {
        const a = i / segments;
        const b = (i + 1) / segments;
        k.bone({
          from: { y: y + (endY - y) * a, z: z + (endZ - z) * a },
          to: { y: y + (endY - y) * b, z: z + (endZ - z) * b },
          width: width + (end - width) * a,
          widthEnd: width + (end - width) * b,
          color,
        });
      }
      // Le toupet : la vache et le cheval en ont un, le mouton non. C'est lui
      // qui fait qu'une queue se termine au lieu de s'arrêter.
      if (tuft) {
        k.taper({
          y: endY - tuft.length,
          z: endZ,
          width: tuft.width,
          depth: tuft.width,
          widthTop: tuft.width * 1.3,
          depthTop: tuft.width * 1.3,
          height: tuft.length,
          color: tuft.color || color,
        });
      }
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
