/*
 * bareCrown — la houppe d'un arbre sans feuilles : le fût, 4 à 6 charpentières
 * courbes, des branches qui s'en détachent de part et d'autre, et des rameaux
 * qui se fourchent en éventail vers le haut au bout de chacune. `variant.bare`
 * remplace les lobes. Le bois s'éclaircit et se grise de l'écorce vers les
 * rameaux, comme une ramure vue contre le ciel.
 *
 * L'enveloppe est celle de la houppe d'été de la même variante (`crownY`,
 * `spread`, `rise`, `lobeSize`) : un chêne nu reste large, un peuplier nu
 * reste en colonne. Un mélèze (`conifer`) garde sa pointe et son cône.
 * La ramure entière est tirée avant tout dessin, dans le même ordre à chaque
 * niveau de détail ; un niveau lointain en dessine les ordres les plus gros,
 * jamais d'autres pièces.
 */

/** Rang d'élévation de la charpentière k : les premières déjà réparties du bas au haut de la houppe. */
const RANKS = [.45, .9, .05, .7, .25, .55, .8, .15];


/** Enveloppe de la houppe d'été, dans le repère du prototype avant normalisation. */
function envelope(variant, profile) {
  if (variant.kind === 'conifer') return { cone: true, hw: .45, top: 1, taper: profile.taper ?? .3, tiers: profile.tiers ?? 3 };
  const rise = profile.rise ?? 1;
  const size = profile.lobeSize ?? 1;
  const hw = .22 * (profile.spread ?? 1) + .25 * size;
  if (variant.kind === 'column') return { hw: hw + .1, cy: .75, hy: .15 + .2 * rise, top: .9 + .2 * rise * size, column: true };
  const crownY = profile.crownY ?? .62;
  const top = crownY + .1 + .27 * rise * size;
  const bottom = crownY + .05 - .25 * rise * size;
  return { hw, cy: (top + bottom) / 2, hy: (top - bottom) / 2, top };
}

const lerp = (a, b, t) => a + (b - a) * t;

/** Charpentières tirées une fois : pied sur le fût, bout sur l'enveloppe, coude et rameaux. */
function drawLimbs(env, random) {
  const count = env.cone ? Math.min(6, env.tiers * 2) : 4 + Math.floor(random() * 3);
  const turn = random() * Math.PI * 2;
  const limbs = [];
  for (let k = 0; k < count; k++) {
    const frac = RANKS[k];
    const azimuth = turn + k * 2.4 + (random() - .5) * .5;
    let foot, reach, tipY;
    if (env.cone) {
      foot = .15 + .75 * frac;
      reach = .95 * env.hw * (1 - (1 - env.taper) * frac);
      tipY = foot + .03;
    } else {
      const phi = -.15 + frac * 1.15;
      foot = env.cy + env.hy * (-.75 + frac * .85);
      reach = .88 * env.hw * Math.cos(phi);
      tipY = env.cy + .88 * env.hy * Math.sin(phi);
    }
    limbs.push({
      azimuth, foot, reach, tipY, frac,
      bend: (random() - .5) * 2,
      side: random() < .5 ? 1 : -1,
      fan: .5 + random() * .5,
    });
  }
  return limbs;
}

/** Cylindre d'un point à un autre, sans fonds. */
function stick(target, a, b, radiusBottom, radiusTop, radial, color) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const height = Math.hypot(dx, dy, dz);
  if (height < 1e-6) return;
  target.cylinder({
    radiusBottom, radiusTop, height, radial, color, cap: false,
    tilt: Math.acos(dy / height), yaw: Math.atan2(dx, dz), x: a[0], y: a[1], z: a[2],
  });
}

/** Point à `length` de `from`, dans l'azimut donné, relevé de `lift` (sinus de l'angle au plan). */
function toward(from, azimuth, lift, length) {
  const flat = Math.sqrt(1 - lift * lift) * length;
  return [from[0] + Math.cos(azimuth) * flat, from[1] + lift * length, from[2] + Math.sin(azimuth) * flat];
}

const bezier = (a, c, b, t) => a.map((v, i) => (1 - t) * (1 - t) * v + 2 * (1 - t) * t * c[i] + t * t * b[i]);

/**
 * Rameau parti de `from`, fourché en deux brindilles qui s'ouvrent
 * en montant : c'est cette dentelle qui fait la silhouette d'un arbre nu.
 */
function spray(parts, from, azimuth, lift, length, radius) {
  const to = toward(from, azimuth, lift, length);
  parts.push({ a: from, b: to, r0: radius, r1: radius * .4, near: 0, far: 0 });
  for (const side of [-1, 1]) {
    parts.push({ a: to, b: toward(to, azimuth + side * .55, Math.min(.92, lift + .2), length * .55), r0: radius * .4, r1: 0, near: 0, far: 0 });
  }
}

/**
 * Toute la ramure, en pièces `{a, b, r0, r1, near, far}` : chacune n'est
 * dessinée qu'aux niveaux de détail `near` à `far`. Au loin, une charpentière
 * est sa corde ; les rameaux ne sont dessinés que de près.
 */
function grow(env, trunk, random) {
  const parts = [];
  const limbs = drawLimbs(env, random);
  const leaderTop = env.cone || env.column ? env.top * 1.05 : env.cy + env.hy * .45;
  parts.push({ a: [0, 0, 0], b: [0, leaderTop, 0], r0: trunk * .45, r1: trunk * .06, near: 0, far: 2, trunk: true });
  const twigLength = env.cone ? .3 * env.hw : .3 * Math.min(env.hw, env.hy * 1.5);
  for (const { azimuth, foot, reach, tipY, frac, bend, side, fan } of limbs) {
    const c = Math.cos(azimuth), s = Math.sin(azimuth);
    const from = [0, foot, 0];
    const tip = [c * reach, tipY, s * reach];
    const base = trunk * .28 * (1 - .35 * frac);
    const length = Math.hypot(tip[0], tip[1] - foot, tip[2]);
    // Tirés pour chaque charpentière, cône compris : l'ordre des tirages ne dépend pas de la forme.
    const spread = [.7 + random() * .4, .7 + random() * .4];
    const lifts = [.35 + random() * .3, .35 + random() * .3];
    const sway = (random() - .5) * .4;
    if (env.cone) {
      // Le mélèze peuple des versants entiers : une branche droite, un rameau au bout.
      parts.push({ a: from, b: tip, r0: base, r1: base * .3, near: 0, far: 2, limb: true });
      spray(parts, tip, azimuth + sway, .35, twigLength, trunk * .08);
      continue;
    }
    // Le bois ne monte jamais droit : une courbe, en trois tronçons.
    const control = [tip[0] * .5 - s * bend * length * .12, lerp(foot, tipY, .5) + length * .12, tip[2] * .5 + c * bend * length * .12];
    const knots = [from, bezier(from, control, tip, .35), bezier(from, control, tip, .7), tip];
    const radii = [base, base * .72, base * .48, base * .22];
    for (let k = 0; k < 3; k++) parts.push({ a: knots[k], b: knots[k + 1], r0: radii[k], r1: radii[k + 1], near: 0, far: 0, limb: true });
    parts.push({ a: from, b: tip, r0: base, r1: base * .3, near: 1, far: 2, limb: true });
    // Deux branches de part et d'autre, chacune finie en éventail de rameaux.
    for (let j = 0; j < 2; j++) {
      const at = knots[j + 1];
      const way = (j === 0 ? -side : side);
      const az = azimuth + way * spread[j];
      const reachB = length * (.42 - .1 * j);
      const end = toward(at, az, lifts[j], reachB);
      const r = radii[j + 1] * .55;
      parts.push({ a: at, b: end, r0: r, r1: r * .35, near: 0, far: 1 - j });
      for (const turn of [-.5, .45]) spray(parts, end, az + turn * fan, lifts[j] + .2, twigLength * .7, trunk * .05);
    }
    // Au bout, un bouquet qui monte.
    for (const turn of [-.65, 0, .6]) spray(parts, tip, azimuth + turn * fan + sway, turn === 0 ? .8 : .5, twigLength, trunk * .06);
  }
  return parts;
}

/** Chaque niveau lointain épaissit un peu : un rameau fin disparaîtrait avant d'être lu. */
const THICKEN = [1, 1.3, 1.7];
const TRUNK_RADIAL = [6, 4, 3];
const LIMB_RADIAL = [4, 3, 3];

/**
 * Dessine le fût et la ramure sur chaque niveau de détail de `targets`.
 * @returns {{width: number, top: number}} Largeur et hauteur de l'enveloppe,
 *   pour normaliser comme la houppe d'été.
 */
export function bareCrown(targets, variant, profile, bark, random) {
  const env = envelope(variant, profile);
  const parts = grow(env, variant.trunk, random);
  // Vers les rameaux, l'écorce se grise et s'éclaircit d'au plus 1,3 fois.
  const twig = bark.map(v => v * 1.3);
  const branch = bark.map((v, i) => (v + twig[i]) / 2);
  for (const part of parts) {
    const color = part.trunk || part.limb ? bark : part.r1 > 0 ? branch : twig;
    for (let level = part.near; level <= part.far && level < targets.length; level++) {
      const thick = THICKEN[level];
      const radial = part.trunk ? TRUNK_RADIAL[level] : part.limb ? LIMB_RADIAL[level] : 3;
      stick(targets[level], part.a, part.b, part.r0 * thick, part.r1 * thick, radial, color);
    }
  }
  // Les rameaux dépassent l'enveloppe des bouts de charpentières : la boîte les contient.
  return { width: env.hw * 2.3, top: env.top * 1.08 };
}
