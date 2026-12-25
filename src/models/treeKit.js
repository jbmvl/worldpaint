/* Prototypes d'arbres normalisés : la géométrie et l'atlas partagent les
 * mêmes volumes. Les lobes ont des sommets désalignés et une orientation
 * propre. Les fruits font partie de la même géométrie et de sa projection,
 * sans instance supplémentaire ; le peuplement choisit la variante et sa rotation spatiale.
 * Les niveaux lointains échantillonnent les mêmes lobes et gardent le repère
 * normalisé du volume complet ; aucun nouveau tirage ne déplace une houppe. Ils
 * sortent donc du même dessin que le plein détail : `targets[niveau]`.
 * Une variante `bare` (hiver) n'a pas de lobes : sa ramure vient de `bareCrown.js`.
 * Un pin (`pine`) étage ses lobes en plateaux aplatis le long du haut du fût,
 * chacun porté par sa branche : au même budget qu'une houppe ronde. En
 * `layout: 'boughs'`, chaque plateau est au bout d'une branche coudée et a
 * moins de faces, pour tenir le même budget avec un plateau de plus.
 */
import { Kit, seededUnit } from './kit.js';
import { SNOW_GRIP_ATTRIBUTE } from '../terrain/snowCover.js';
import { defaultTheme } from '../themes/default.js';
import { bareCrown } from './bareCrown.js';

/**
 * Kit d'arbre : chaque triangle porte la rugosité (`grip`) qui retient la neige.
 * Les normales se lisent sur le volume mis à l'échelle, donc à la géométrie seulement.
 */
class TreeKit extends Kit {
  constructor() {
    super();
    this.grip = 0;
    this.grips = [];
  }

  tri(a, b, c, color) {
    this.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.colors.push(color[0], color[1], color[2], color[0], color[1], color[2], color[0], color[1], color[2]);
    this.grips.push(this.grip, this.grip, this.grip);
    return this;
  }

  toGeometry(THREE, name = 'tree-volume') {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.positions.length), 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute(SNOW_GRIP_ATTRIBUTE, new THREE.Float32BufferAttribute(this.grips, 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    geometry.name = name;
    return geometry;
  }
}

/** Un seul niveau de détail de l'arbre (0, le plein détail, à 2). */
export function treePrototype(variant, index = 0, look = defaultTheme.trees.volume, detail = 0) {
  return treeLevels(variant, index, look, detail + 1)[detail];
}

/** Les `count` premiers niveaux de détail de l'arbre, tirés et dessinés en une fois. */
export function treeLevels(variant, index = 0, look = defaultTheme.trees.volume, count = 3) {
  const targets = Array.from({ length: count }, () => new TreeKit());
  const kit = targets[0];
  const random = seededUnit(7901 + index * 131);
  const bark = variant.bark || look.bark;
  const profile = variant.volume || {};
  const leafAt = foliageColors(look, variant);
  const leaf = leafAt(0);
  const column = variant.kind === 'column';
  const conifer = variant.kind === 'conifer';
  const pine = variant.kind === 'pine';
  const bush = variant.kind === 'bushy' || variant.heightM;
  const fronds = ['fern', 'marram', 'tussock', 'palm'].includes(variant.kind);
  const trunk = bush ? .18 : conifer ? .23 : column ? .3 : .4;
  if (variant.bare && variant.trunk > 0) {
    // Sans feuilles : la ramure remplace les lobes, dans l'enveloppe de la houppe d'été.
    const { width, top } = bareCrown(targets, variant, profile, bark, random);
    for (const target of targets) fitToUnitBox(target, width, top, 0);
    return targets;
  }
  // Sans fonds : l'un est au sol, l'autre dans la houppe.
  const stem = variant.trunk > 0 ? drawStem(targets, variant, profile, bark, random) : { x: 0, z: 0, tips: [] };
  const forked = stem.tips.length > 0;
  if (variant.kind === 'palm') {
    palmCrown(targets, profile, leaf, random, stem);
  } else if (fronds) {
    groundFronds(targets, variant.kind, profile, leaf, random);
  } else if (conifer) {
    // Les aiguilles d'un étage retiennent la neige bien plus raide qu'une houppe lisse.
    for (const target of targets) target.grip = 1;
    coniferTiers(targets, profile, leafAt, stem);
    for (const target of targets) target.grip = 0;
  } else {
    const lobes = profile.lobes ?? (column ? 3 : 5);
    const layout = forked && profile.layout === 'limbs' ? 'limbs' : profile.layout === 'tiers' ? 'tiers' : 'cluster';
    const porosity = profile.porosity ?? 0;
    const asymmetry = profile.asymmetry ?? 0;
    const droop = profile.droop ?? 0;
    const flat = profile.crownTop === 'flat';
    const pointed = profile.crownTop === 'pointed';
    const boughs = pine && profile.layout === 'boughs';
    // Un plateau de pin est plat : moins de méridiens et de parallèles qu'une masse ronde.
    const segments = boughs ? 6 : 7, rings = boughs ? 3 : 4;
    const middle = Math.floor(rings / 2);
    for (let j=0; j<lobes; j++) {
      const size = (profile.lobeSize ?? 1) * (1 - .3 * porosity);
      let cx, cy, cz, rx, ry, apex = false, foot, elbow;
      if (boughs) {
        // Une flèche au-dessus du fût, puis des plateaux au bout de longues
        // branches qui montent depuis le fût et se couchent au coude.
        const top = (profile.crownY ?? .9);
        if (j === 0) {
          [cx, , cz] = stem.at(top);
          cy = top;
          rx = .15 * size;
        } else {
          const depth = (j - .5 + random() * .6) / (lobes - 1);
          const angle = j * 2.4 + (random() - .5) * .8;
          const reach = (.2 + .16 * depth) * (profile.spread ?? 1) * (.8 + random() * .4);
          cy = top - (profile.crownDepth ?? .25) * depth;
          foot = stem.at(cy - .14 - random() * .1);
          const dx = Math.cos(angle), dz = Math.sin(angle);
          elbow = [foot[0] + dx * reach * .3, cy - .02, foot[2] + dz * reach * .3];
          cx = foot[0] + dx * reach;
          cz = foot[2] + dz * reach;
          rx = (.13 + random() * .05) * size;
        }
        ry = rx * .45 * (profile.rise ?? 1);
      } else if (pine) {
        // Plateaux : le plus haut au-dessus du fût, les autres descendent de
        // `crownDepth` en s'écartant ; c'est le vide entre eux qui fait le pin.
        const depth = j ? (j - .5 + random() * .6) / (lobes - 1) * (flat ? .6 : 1) : 0;
        const angle = j * 2.4 + (random() - .5) * .8;
        const radius = j ? (.14 + .16 * depth) * (profile.spread ?? 1) * (1 + .5 * porosity) : asymmetry * .08;
        cx = Math.cos(angle) * radius;
        cz = Math.sin(angle) * radius;
        cy = (profile.crownY ?? .9) - (profile.crownDepth ?? .25) * depth;
        rx = (j ? .15 + random() * .06 : flat ? .21 : .17) * size;
        ry = rx * .32 * (profile.rise ?? 1);
      } else if (layout === 'limbs') {
        // Une masse au bout de chaque charpentière, les suivantes au-dessus du
        // cœur, en montant : le creux au-dessus de la fourche fait lire la ramure.
        const n = stem.tips.length;
        const top = Math.max(...stem.tips.map((t) => t[1]));
        if (j < n) {
          const tip = stem.tips[j];
          const angle = Math.atan2(tip[2] - stem.z, tip[0] - stem.x);
          const r = Math.hypot(tip[0] - stem.x, tip[2] - stem.z) * (1 + .5 * porosity) * (profile.spread ?? 1);
          cx = stem.x + Math.cos(angle) * r;
          cz = stem.z + Math.sin(angle) * r;
          cy = tip[1] + .04 + random() * .06;
          rx = .25 * size;
        } else {
          const m = j - n;
          const angle = j * 2.4;
          const r = (.08 + .04 * porosity) * (profile.spread ?? 1);
          cx = stem.x + Math.cos(angle) * r;
          cz = stem.z + Math.sin(angle) * r;
          cy = top + (.1 + m * .12) * (profile.rise ?? 1) + random() * .06;
          rx = .22 * size;
          apex = j === lobes - 1;
        }
        ry = .25 * (profile.rise ?? 1) * size;
      } else if (layout === 'tiers') {
        // Étages : de larges masses basses, de plus petites vers la cime.
        const f = lobes > 1 ? j / (lobes - 1) : 0;
        const angle = j * 2.4;
        const radius = (.16 * (1 - f) + .02) * (profile.spread ?? 1) * (1 + .5 * porosity);
        cx = Math.cos(angle) * radius;
        cz = Math.sin(angle) * radius;
        cy = (profile.crownY ?? .62) + (f - .5) * .5 * (profile.rise ?? 1) + random() * .04;
        rx = (.3 - .12 * f) * size;
        ry = (.22 - .04 * f) * (profile.rise ?? 1) * size;
        apex = j === lobes - 1;
      } else {
        const angle = j * 2.4;
        const radius = (column ? .05 : j ? .22 : .04) * (profile.spread ?? 1) * (1 + .5 * porosity);
        cx = Math.cos(angle)*radius;
        cz = Math.sin(angle)*radius;
        // Peuplier : houppe haute sur fût nu, plus large au-dessus du milieu et à
        // cime ronde ; effilée jusqu'au sol, elle se lirait en cyprès. Des lobes
        // allongés qui se recouvrent de moitié font un fuseau, pas une pile de boules.
        cy = column ? (profile.crownY ?? .58) + j * (profile.tierGap ?? .14) : (profile.crownY ?? (bush ? .3 : .62)) + (j ? random()*.1 : .1);
        // Des lobes petits devant leur écart laissent passer le jour (bouleau, olivier).
        rx = (column ? COLUMN_LOBES[j % 3][0] : j ? .25 : .32) * size;
        ry = (column ? COLUMN_LOBES[j % 3][1] : j ? .25 : .27) * (profile.rise ?? 1) * size;
        apex = column ? j === lobes - 1 : j === 0;
        if (!column) { cx += stem.x; cz += stem.z; }
      }
      if (pine && !boughs) { cx += stem.x; cz += stem.z; }
      if (layout === 'tiers') { cx += stem.x; cz += stem.z; }
      if (asymmetry && !pine) {
        // Un côté plus fourni que l'autre : le côté du jour, ou celui qui a gagné sur ses voisins.
        const side = Math.cos(Math.atan2(cz - stem.z, cx - stem.x));
        cx += asymmetry * .06;
        rx *= 1 + asymmetry * .25 * side;
      }
      if (droop && j > 0) cy -= droop * .06;
      // Haut et bas du lobe : un sommet aplati, une cime en pointe, des masses qui pendent.
      const up = ry * (flat ? .6 : pointed && apex ? 1.6 : 1);
      const down = ry * (1 + droop);
      if (pointed && apex) rx *= .85;
      const points=[];
      const lacet = random() * Math.PI * 2;
      const roulis = random() * Math.PI * 2;
      const cosL = Math.cos(lacet), sinL = Math.sin(lacet);
      const cosR = Math.cos(roulis), sinR = Math.sin(roulis);
      for(let r=0;r<=rings;r++) {
        const pole = r === 0 || r === rings;
        const row=[];
        for(let a=0;a<segments;a++) {
          const latitude=-Math.PI/2+(r+(pole ? 0 : (random()-.5)*.7))*Math.PI/rings;
          const azimuth=(a+(pole ? 0 : (random()-.5)*.7))*Math.PI*2/segments;
          const jitter=.88+random()*.22;
          const x = pole ? 0 : Math.cos(azimuth)*Math.cos(latitude)*jitter;
          const y = Math.sin(latitude);
          const z = pole ? 0 : Math.sin(azimuth)*Math.cos(latitude)*jitter;
          const xr = x*cosR-y*sinR, yr = x*sinR+y*cosR;
          row.push([cx+(xr*cosL-z*sinL)*rx, cy+yr*(yr > 0 ? up : down), cz+(xr*sinL+z*cosL)*rx]);
        }
        points.push(row);
      }
      // Les masses hautes et extérieures virent les premières (`hueTop`).
      const turn = lobeTurn(j, lobes, layout, pine, column);
      const tone = (r) => (profile.tipColor && r === rings - 1 ? profile.tipColor : leafAt(Math.min(1, turn + r / (rings - 1) * .4)));
      for(let r=0;r<rings;r++) for(let a=0;a<segments;a++) {
        const b=(a+1)%segments;
        const color=tone(r).map(v=>v*(1 + (r - middle) * (profile.colorVariation ?? .07)));
        if(r>0 && r<rings-1 && random()<.5) {
          kit.tri(points[r][a],points[r+1][a],points[r+1][b],color);
          kit.tri(points[r][a],points[r+1][b],points[r][b],color);
        } else {
          if(r>0) kit.tri(points[r][a],points[r+1][a],points[r][b],color);
          if(r<rings-1) kit.tri(points[r][b],points[r+1][a],points[r+1][b],color);
        }
      }
      for (let detail = 1; detail < count; detail++) {
        const reduced = targets[detail];
        const rows = boughs ? (detail === 1 ? [0, 1, 2, 3] : [0, 1, 3]) : detail === 1 ? [0, 1, 3, 4] : [0, 2, 4];
        const columns = boughs ? [0, 2, 4] : detail === 1 ? [0, 1, 3, 4, 6] : [0, 2, 4, 6];
        for (let r = 0; r < rows.length - 1; r++) for (let a = 0; a < columns.length; a++) {
          const b = (a + 1) % columns.length;
          const color = (profile.tipColor && r === rows.length - 2 ? profile.tipColor : leafAt(Math.min(1, turn + rows[r] / (rings - 1) * .4))).map(v => v * (1 + (rows[r] - middle) * (profile.colorVariation ?? .07)));
          if (r > 0) reduced.tri(points[rows[r]][columns[a]], points[rows[r + 1]][columns[a]], points[rows[r]][columns[b]], color);
          if (r < rows.length - 2) reduced.tri(points[rows[r]][columns[b]], points[rows[r + 1]][columns[a]], points[rows[r + 1]][columns[b]], color);
        }
      }
      if (variant.fruit) {
        const fruit = variant.fruit;
        for (let n = 0; n < fruit.perLobe; n++) {
          const point = points[2 + n % 2][(n * 2 + j) % segments];
          appendFruit(kit, point, fruit.radius, fruit.color);
        }
      }
      // Les charpentières ne se voient que de près : les niveaux lointains n'en ont pas.
      if (boughs && j > 0) {
        const width = (profile.limbWidth ?? .03) / Math.sqrt(3);
        const wood = profile.barkTop ?? bark;
        stick(kit, foot, elbow, width, width * .75, 3, wood);
        stick(kit, elbow, [cx, cy, cz], width * .75, width * .45, 3, wood);
      } else if (pine && j > 0) {
        const fromY = cy - (profile.crownDepth ?? .25) * .35;
        limb(kit, stem.at(fromY), cx, cy, cz, profile.limbWidth ?? .03, bark);
      } else if(variant.trunk > 0 && !column && !pine && !forked && j>0) {
        // Partie du haut du fût : plus bas, une charpentière presque droite doublerait le tronc.
        const fromY = Math.min(Math.max(trunk, (profile.trunkHeight ?? .7) - .12), cy - .05);
        limb(kit, stem.at(fromY), cx, cy, cz, profile.limbWidth ?? .025, bark);
      }
    }
    if (profile.canes) drawCanes(targets, profile.canes, profile.canes.bark ? bark : leaf.map(v => v * (profile.canes.shade ?? .8)), random);
  }
  // Même boîte pour la projection et le volume, sans rognage de la houppe.
  // Les folioles d'un niveau lointain, plus larges, peuvent déborder du plein détail : la boîte les couvre tous deux.
  const boxes = targets.map(({ positions }) => {
    let width = 0, height = 0, bottom = Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      width = Math.max(width, Math.abs(positions[i]) * 2, Math.abs(positions[i + 2]) * 2);
      height = Math.max(height, positions[i + 1]);
      bottom = Math.min(bottom, positions[i + 1]);
    }
    return { width, height, bottom };
  });
  targets.forEach((target, level) => {
    const own = boxes[level], full = boxes[0];
    fitToUnitBox(target, Math.max(full.width, own.width), Math.max(full.height, own.height), Math.min(full.bottom, own.bottom));
  });
  return targets;
}

/** Lobes d'un peuplier, par rang : demi-largeur et demi-hauteur. */
const COLUMN_LOBES = [[.17, .24], [.21, .27], [.15, .22]];

/**
 * Couleur des feuilles à un degré de virage `t` : `hue` au cœur, `hueTop` aux
 * masses hautes et extérieures. Sans `hueTop`, une seule teinte.
 */
function foliageColors(look, variant) {
  const { hue, hueTop } = variant;
  const base = look.leaf.map((v, i) => v * [hue.r, hue.g, hue.b][i]);
  if (!hueTop) return () => base;
  const top = look.leaf.map((v, i) => v * [hueTop.r, hueTop.g, hueTop.b][i]);
  return (t) => base.map((v, i) => v + (top[i] - v) * t);
}

/** Part de virage d'une masse : la plus haute et celles du pourtour avant le cœur. */
function lobeTurn(j, lobes, layout, pine, column) {
  if (layout === 'tiers' || column) return lobes > 1 ? .6 * j / (lobes - 1) : 0;
  if (pine || layout === 'limbs') return j ? .45 : .6;
  return j ? .45 : .3;
}

/** Pans d'un fût et d'un étage de conifère, par niveau de détail. */
const STEM_RADIAL = [6, 4, 3];
const CONE_RADIAL = [7, 5, 3];

/**
 * Le fût : droit, penché (`lean`), arqué (`bend`), bicolore (`barkTop`), ou
 * divisé en charpentières (`mainLimbs`) au-dessus d'un pied court, ou en
 * troncs dès le sol (`stems`, une cépée). Rend le haut du fût, le bout des
 * charpentières, et `at(y)`, le point du fût à une hauteur.
 */
function drawStem(targets, variant, profile, bark, random) {
  const count = profile.stems ?? profile.mainLimbs ?? 0;
  const lean = profile.lean ?? 0;
  const bend = profile.bend ?? 0;
  const barkTop = profile.barkTop ?? bark;
  const r = variant.trunk;
  const straight = !lean && !bend && !profile.barkTop;
  if (!count) {
    const height = profile.trunkHeight ?? .7;
    if (straight) {
      targets.forEach((target, level) => target.cylinder({radiusBottom: r * .45, radiusTop: r * .24, height, radial: STEM_RADIAL[level], color: bark, cap: false}));
      return { x: 0, z: 0, tips: [], at: (y) => [0, y, 0] };
    }
    // Penché vers +x : la rotation de l'instance choisit le côté.
    const top = [Math.sin(lean) * height, Math.cos(lean) * height, 0];
    const mid = [top[0] * .45, top[1] * .5, bend * height * .3];
    for (const [level, target] of targets.entries()) {
      // De loin, un seul tronçon : la sinuosité ne s'y lit plus.
      if (level === 2) { stick(target, [0, 0, 0], top, r * .45, r * .24, 3, bark); continue; }
      stick(target, [0, 0, 0], mid, r * .45, r * .34, STEM_RADIAL[level], bark);
      stick(target, mid, top, r * .34, r * .24, STEM_RADIAL[level], barkTop);
    }
    return { x: top[0], z: top[2], tips: [], at: (y) => along([0, 0, 0], mid, top, y) };
  }
  // Fût court, puis charpentières penchées qui s'écartent vers la houppe :
  // c'est la fourche, et non un mât, qui fait lire un olivier ou un chêne.
  const cepee = profile.stems !== undefined;
  const forkY = cepee ? 0 : profile.trunkHeight ?? .2;
  const length = Math.max(.1, (profile.crownY ?? .6) - forkY);
  const tilt = profile.limbAngle ?? .4;
  const turn = random() * Math.PI * 2;
  // Tirés une fois : le niveau lointain garde les mêmes charpentières.
  const tilts = Array.from({ length: count }, () => tilt * (.8 + random() * .4));
  const fork = [Math.sin(lean) * forkY, forkY, 0];
  const [bottom, top] = cepee ? [.42, .26] : [.3, .16];
  // Les troncs d'une cépée partent chacun de son côté de la souche.
  const feet = tilts.map((t, k) => {
    const yaw = turn + k * Math.PI * 2 / count;
    return cepee ? [fork[0] + Math.sin(yaw) * r * .7, 0, fork[2] + Math.cos(yaw) * r * .7] : fork;
  });
  const tips = tilts.map((t, k) => {
    const yaw = turn + k * Math.PI * 2 / count;
    const reach = length / Math.cos(tilt);
    return [feet[k][0] + Math.sin(t) * Math.sin(yaw) * reach, fork[1] + Math.cos(t) * reach, feet[k][2] + Math.sin(t) * Math.cos(yaw) * reach];
  });
  for (const [level, target] of targets.entries()) {
    // De loin, la fourche se fond dans la houppe : un seul fût jusqu'à elle.
    if (level === 2) {
      stick(target, [0, 0, 0], [fork[0], fork[1] + length * .5, fork[2]], r * .5, r * .3, 3, bark);
      continue;
    }
    const radial = level === 0 ? 6 : 3;
    if (!cepee) {
      if (lean) stick(target, [0, 0, 0], [fork[0], forkY + .02, 0], r * .5, r * .38, radial, bark);
      else target.cylinder({radiusBottom: r * .5, radiusTop: r * .38, height: forkY + .02, radial, color: bark, cap: false});
    }
    for (let k = 0; k < count; k++) {
      if (lean || cepee || profile.barkTop) stick(target, feet[k], tips[k], r * bottom, r * top, radial, barkTop);
      else target.cylinder({
        radiusBottom: r * bottom, radiusTop: r * top, height: length / Math.cos(tilt), radial, cap: false,
        y: forkY, tilt: tilts[k], yaw: turn + k * Math.PI * 2 / count, color: bark,
      });
    }
  }
  return { x: fork[0], z: fork[2], tips, at: (y) => [fork[0], y, fork[2]] };
}

/** Point d'une ligne brisée en deux tronçons, à une hauteur donnée. */
function along(a, b, c, y) {
  const [p, q] = y <= b[1] ? [a, b] : [b, c];
  const t = Math.max(0, Math.min(1, (y - p[1]) / ((q[1] - p[1]) || 1)));
  return [p[0] + (q[0] - p[0]) * t, y, p[2] + (q[2] - p[2]) * t];
}

/** Tronçon ouvert d'un point à un autre. */
function stick(target, from, to, radiusBottom, radiusTop, radial, color) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const reach = Math.hypot(dx, dz);
  target.cylinder({radiusBottom, radiusTop, height: Math.hypot(dy, reach), radial, cap: false,
    x: from[0], y: from[1], z: from[2], tilt: Math.atan2(reach, dy), yaw: Math.atan2(dx, dz), color});
}

/**
 * Conifère : des cônes pointus empilés, chacun deux fois plus haut que l'écart
 * entre deux étages : la moitié basse de chacun déborde de celui du dessus, et
 * c'est ce ressaut qui fait lire un sapin plutôt qu'un fuseau. Le dernier
 * dépasse seul, en pointe. `taper` : rayon du dernier rapporté au premier ;
 * `crownBase` : hauteur du premier étage ; `tierGap` : part de l'étage qui ne
 * recouvre pas le suivant (le jour passe entre les étages d'un mélèze) ;
 * `droop` : jupe festonnée qui retombe ; `crownTop: 'flat'` : cime émoussée.
 */
function coniferTiers(targets, profile, leafAt, stem) {
  const tiers = profile.tiers ?? 4;
  const taper = profile.taper ?? .3;
  const base = profile.crownBase ?? .12;
  const step = (.88 - base) / tiers;
  const cover = 2 - (profile.tierGap ?? 0);
  const droop = profile.droop ?? 0;
  const flat = profile.crownTop === 'flat';
  for (let i=0; i<tiers; i++) {
    const y = base + i * step;
    const last = i === tiers - 1;
    const leaf = leafAt(tiers > 1 ? .3 + .7 * i / (tiers - 1) : 1);
    const radiusBottom = .45 * (1 - (1 - taper) * i / (tiers - 1));
    // Cime émoussée : le dernier étage est un tronc de cône, fermé d'un plateau.
    const blunt = flat && last;
    const tier = {radiusBottom, radiusTop: blunt ? radiusBottom * .45 : 0, cap: blunt || undefined, height: !last ? cover * step : (1 - y) * (blunt ? .5 : 1), y, yaw: i * 2.1, color: leaf, colorTop: leaf.map(v=>v*1.15), x: stem.x, z: stem.z};
    for (const [level, target] of targets.entries()) {
      const radial = CONE_RADIAL[level];
      if (droop) skirtCone(target, tier, radial, droop * step);
      // Le plateau coûte des faces : le tronc de cône en prend moins autour, et finit en pointe au loin.
      else if (level === 2) target.cylinder({...tier, radiusTop: 0, cap: undefined, radial});
      else target.cylinder({...tier, radial: radial - (blunt ? 2 : 0)});
    }
  }
}

/** Cône dont un sommet sur deux de la base retombe de `drop` : les pointes d'une jupe de branches. */
function skirtCone(target, { radiusBottom, height, y, yaw, color, x = 0, z = 0 }, radial, drop) {
  const p = (px, py, pz) => Kit.transform([px, py, pz], { yaw, x, y, z });
  const ring = Array.from({ length: radial }, (_, i) => {
    const angle = -(i / radial) * Math.PI * 2;
    return p(Math.cos(angle) * radiusBottom, i % 2 ? -drop : 0, Math.sin(angle) * radiusBottom);
  });
  const apex = p(0, height, 0);
  const centre = p(0, -drop * .5, 0);
  const under = color.map((v) => v * .8);
  for (let i = 0; i < radial; i++) {
    const j = (i + 1) % radial;
    target.tri(ring[i], ring[j], apex, color);
    target.tri(centre, ring[j], ring[i], under);
  }
}

function fitToUnitBox(result, width, height, bottom) {
  for(let i=0;i<result.positions.length;i+=3) {
    result.positions[i]/=width/.94; result.positions[i+1]=.005+(result.positions[i+1]-bottom)/(height-bottom)*.975; result.positions[i+2]/=width/.94;
  }
  return result;
}

/**
 * Couronne de palmier : des palmes qui montent puis retombent, les jeunes au
 * centre plus dressées, les vieilles dessous presque pendantes. C'est la
 * retombée qui fait lire un palmier ; dressées, elles font un plumeau.
 * `fan` : palmes en éventail au bout d'un pétiole (palmier nain).
 */
function palmCrown(targets, profile, leaf, random, stem) {
  const base = profile.trunkHeight ?? .75;
  // En cépée, les palmes se partagent les stipes.
  const crowns = stem.tips.length ? stem.tips : [[0, base, 0]];
  const count = profile.fronds ?? 14;
  const width = profile.bladeWidth ?? .06;
  for (let i = 0; i < count; i++) {
    const age = i / (count - 1);
    const angle = i * 2.4;
    const length = .36 + random() * .1 + age * .06;
    const rise = .16 - age * .1;
    const droop = .04 - age * .26 + random() * .05;
    const roll = (random() - .5) * .6;
    const shade = leaf.map(v => v * (1.12 - age * .22));
    const frond = { origin: crowns[i % crowns.length], angle, length, rise, droop, width, roll, color: shade };
    for (const [level, target] of targets.entries()) {
      if (profile.fan) fanFrond(target, frond, level);
      else pinnateFrond(target, { ...frond, hang: .45, rounded: level < 2 }, FROND_SEGMENTS >> level);
    }
  }
}

/** Frondes qui partent du sol : fougère pennée, ou lames arquées d'une touffe. */
function groundFronds(targets, kind, profile, leaf, random) {
  const fern = kind === 'fern';
  const width = profile.bladeWidth ?? .035;
  const count = profile.fronds ?? 9;
  // Fougère aigle : des frondes presque horizontales, étagées sur une tige dressée.
  const tiers = fern ? profile.tiers ?? 0 : 0;
  const stiff = profile.stiffness ?? 0;
  const stalk = .36;
  if (tiers) for (const target of targets) bladeFrond(target, { origin: [0, 0, 0], angle: 0, length: .001, rise: stalk / 2, droop: stalk, bend: .5, width: .12, roll: 0, color: leaf.map(v => v * .7) }, 1);
  for (let i = 0; i < count; i++) {
    const tier = tiers ? Math.floor(i * tiers / count) / Math.max(1, tiers - 1) : 0;
    const length = fern ? (tiers ? .42 - tier * .16 : .38) + random() * .14 : .3 + random() * .2;
    const rise = fern ? (tiers ? .02 + random() * .03 : .13 + random() * .12) : .2 + random() * .2;
    // Une fronde qui passerait sous l'attache soulèverait la touffe : la boîte se cale sur le point le plus bas.
    // Droite quand `droop` vaut deux fois `rise` : une lame raide ne s'arque plus.
    const sag = fern ? .01 + random() * .05 : rise * (.3 + random() * .8);
    const droop = tiers ? sag - .04 : fern ? sag : sag + (rise * 1.6 - sag) * stiff;
    const origin = [0, tiers ? .12 + tier * (stalk - .12) : .02, 0];
    const frond = { origin, angle: i * 2.4, length, rise, droop, bend: fern ? .3 : .2 + .3 * stiff, width, roll: (random() - .5) * .6, color: leaf };
    for (const [level, target] of targets.entries()) {
      if (fern) pinnateFrond(target, { ...frond, hang: .3 }, FROND_SEGMENTS >> level);
      else bladeFrond(target, frond, Math.max(1, BLADE_SEGMENTS >> level));
    }
  }
}

/**
 * Tiges fines en ruban : les arcs d'une ronce qui débordent de la masse et
 * retombent au sol, les verges dressées d'un genêt, le pied d'un arbuste.
 * `segments` au plein détail, moitié moins à chaque niveau, aucune quand il n'en reste pas.
 */
function drawCanes(targets, canes, color, random) {
  for (let i = 0; i < canes.count; i++) {
    const angle = i * 2.4 + (random() - .5) * .8;
    const foot = canes.foot ?? 0;
    const frond = {
      origin: [Math.cos(angle) * foot, canes.from ?? 0, Math.sin(angle) * foot], angle,
      length: canes.length * (.8 + random() * .4), rise: canes.rise, droop: canes.droop,
      bend: canes.bend ?? .5, width: canes.width ?? .015, roll: 0, color,
    };
    for (const [level, target] of targets.entries()) {
      const segments = (canes.segments ?? 4) >> level;
      if (segments) bladeFrond(target, frond, segments);
    }
  }
}

/** Segments de rachis au plein détail ; chaque niveau lointain en divise le nombre par deux. */
const FROND_SEGMENTS = 8;
const BLADE_SEGMENTS = 6;

/**
 * Point du rachis à `t` : une courbe de Bézier qui monte de `rise` à mi-longueur
 * et finit à `droop` au-dessus de l'attache ; les mêmes `t` d'un niveau à l'autre.
 * Un `bend` faible fait partir la fronde droite vers le haut avant de s'arquer.
 */
function frondPoint({ origin, angle, length, rise, droop, bend = .38 }, t) {
  const lift = 2 * rise - droop / 2;
  const r = 2 * t * (1 - t) * length * bend + t * t * length;
  const y = 2 * t * (1 - t) * lift + t * t * droop;
  return [origin[0] + Math.cos(angle) * r, origin[1] + y, origin[2] + Math.sin(angle) * r];
}

/**
 * Palme pennée : des folioles en dents de scie de part et d'autre du rachis,
 * chacune un triangle qui part d'un segment et pend vers l'avant. Les creux
 * entre deux pointes découpent la silhouette en plume. `rounded` : folioles
 * lancéolées en trois faces au lieu d'une, pour les palmes vues de près.
 */
function pinnateFrond(target, frond, segments = FROND_SEGMENTS) {
  const { angle, width, roll, hang, color, rounded } = frond;
  const side = [-Math.sin(angle), 0, Math.cos(angle)];
  const points = Array.from({ length: segments + 1 }, (_, k) => frondPoint(frond, k / segments));
  for (let k = 0; k < segments; k++) {
    const t = (k + .5) / segments;
    const tip = frondPoint(frond, Math.min(1, (k + 1.4) / segments));
    // Nulle au pétiole et à la pointe, sans jamais l'être tout à fait : pas de triangle plat.
    const w = width * Math.max(.12, Math.sin(Math.PI * Math.min(1, t * 1.08)) ** .6);
    const tone = 1.1 - t * .2;
    for (const s of [1, -1]) {
      const drop = hang + roll * s;
      const leaflet = [tip[0] + side[0] * w * s, tip[1] - w * drop, tip[2] + side[2] * w * s];
      const shade = color.map(v => v * tone * (s > 0 ? 1 : .9));
      const face = (a, b, c) => s > 0 ? target.tri(a, b, c, shade) : target.tri(a, c, b, shade);
      if (!rounded) { face(points[k], points[k + 1], leaflet); continue; }
      // Foliole lancéolée : ses deux bords se bombent à mi-longueur et elle s'arque moins que sa pointe.
      const along = (p, f, bulge) => [
        p[0] + (leaflet[0] - p[0]) * f + side[0] * w * bulge * s,
        p[1] + (leaflet[1] - p[1]) * f * .7,
        p[2] + (leaflet[2] - p[2]) * f + side[2] * w * bulge * s,
      ];
      const back = along(points[k], .5, .12), front = along(points[k + 1], .55, -.08);
      face(points[k], points[k + 1], front);
      face(points[k], front, back);
      face(back, front, leaflet);
    }
  }
}

/** Lame arquée d'une touffe : un ruban qui s'effile vers sa pointe. */
function bladeFrond(target, frond, segments = BLADE_SEGMENTS) {
  const { angle, width, roll, color } = frond;
  const side = [-Math.sin(angle), 0, Math.cos(angle)];
  const edge = (t, s) => {
    const p = frondPoint(frond, t);
    const w = width * Math.max(.1, Math.min(.35 + t * 3, (1 - t) * 1.25)) * s;
    return [p[0] + side[0] * w, p[1] + w * roll, p[2] + side[2] * w];
  };
  for (let k = 0; k < segments; k++) {
    const t0 = k / segments, t1 = (k + 1) / segments;
    const tone = color.map(v => v * (.92 + t1 * .2));
    target.quad(edge(t0, -1), edge(t0, 1), edge(t1, 1), edge(t1, -1), tone);
  }
}

/**
 * Palme en éventail : un pétiole, puis des lames qui rayonnent dans le plan
 * de la palme, chacune pliée en gouttière ; les lames du bord retombent.
 */
function fanFrond(target, frond, level) {
  const { angle, length, width, roll, color } = frond;
  const stem = { ...frond, length: length * .4, rise: .05 + frond.rise * .6, droop: .08 + frond.rise, bend: .25 };
  const heart = frondPoint(stem, 1);
  const side = [-Math.sin(angle), 0, Math.cos(angle)];
  const lean = .9 + frond.droop * 2.5;
  const forward = [Math.cos(angle) * Math.cos(lean), Math.sin(lean), Math.sin(angle) * Math.cos(lean)];
  const stemBase = frondPoint(stem, 0);
  target.tri(stemBase, [heart[0] + side[0] * .008, heart[1], heart[2] + side[2] * .008], [heart[0] - side[0] * .008, heart[1], heart[2] - side[2] * .008], color.map(v => v * .85));
  const blades = [9, 5, 4][level] ?? 4;
  const radius = length * .5;
  for (let b = 0; b < blades; b++) {
    const phi = (b / (blades - 1) - .5) * 2.4 + roll * .3;
    const d = forward.map((f, j) => f * Math.cos(phi) + side[j] * Math.sin(phi));
    const tip = [heart[0] + d[0] * radius, heart[1] + d[1] * radius - radius * .35 * Math.sin(phi) ** 2, heart[2] + d[2] * radius];
    const half = width * 1.4 / blades;
    const across = [-d[2], 0, d[0]];
    const mid = t => [heart[0] + (tip[0] - heart[0]) * t, heart[1] + (tip[1] - heart[1]) * t, heart[2] + (tip[2] - heart[2]) * t];
    const m = mid(.45);
    const tone = color.map(v => v * (1.05 - Math.abs(phi) * .08));
    const left = [m[0] - across[0] * half, m[1] - half * .5, m[2] - across[2] * half];
    const right = [m[0] + across[0] * half, m[1] - half * .5, m[2] + across[2] * half];
    target.tri(heart, left, tip, tone);
    if (level < 2) target.tri(heart, tip, right, tone.map(v => v * .9));
  }
}

/** Charpentière du fût jusqu'au cœur de son lobe, dans sa direction : un prisme ouvert, ses bouts sont dans le tronc et dans la houppe. */
function limb(kit, from, x, y, z, width, color) {
  stick(kit, from, [x, y, z], width / Math.sqrt(3), width / Math.sqrt(3) * .6, 3, color);
}

function appendFruit(kit, [x, y, z], radius, color) {
  const top = [x, y + radius, z], bottom = [x, y - radius, z];
  const ring = [[x + radius,y,z], [x,y,z + radius], [x - radius,y,z], [x,y,z - radius]];
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    kit.tri(top, ring[next], ring[i], color);
    kit.tri(bottom, ring[i], ring[next], color.map(v => v * .75));
  }
}

/** Projection orthographique des mêmes faces, sans moteur WebGL ni asset. */
export function paintTreePrototype(ctx, size, prototype) {
  const {positions:p,colors:c}=prototype;
  const faces=[];
  for(let i=0;i<p.length;i+=9) faces.push(i);
  faces.sort((a,b)=>(p[a+2]+p[a+5]+p[a+8])-(p[b+2]+p[b+5]+p[b+8]));
  const srgb=v=>Math.round(255*(v<=.0031308 ? v*12.92 : 1.055*Math.pow(v,1/2.4)-.055));
  for(const i of faces) {
    ctx.fillStyle=`rgb(${srgb(c[i])},${srgb(c[i+1])},${srgb(c[i+2])})`;
    ctx.beginPath();
    ctx.moveTo((p[i]+.5)*size,(1-p[i+1])*size);
    ctx.lineTo((p[i+3]+.5)*size,(1-p[i+4])*size);
    ctx.lineTo((p[i+6]+.5)*size,(1-p[i+7])*size);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = .65; ctx.stroke();
  }
}
