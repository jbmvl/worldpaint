/*
 * bareCrown — la houppe d'un arbre sans feuilles : le fût, 4 à 6 charpentières
 * qui s'écartent en montant, et des rameaux plus fins à leur milieu et à leur
 * bout, le tout de la couleur de l'écorce. `variant.bare` remplace les lobes.
 *
 * L'enveloppe est celle de la houppe d'été de la même variante (`crownY`,
 * `spread`, `rise`, `lobeSize`) : un chêne nu reste large, un peuplier nu
 * reste en colonne. Un mélèze (`conifer`) garde sa pointe et son cône.
 * Tous les tirages se font avant tout dessin et dans le même ordre à chaque
 * niveau de détail ; un niveau lointain dessine un sous-ensemble des mêmes
 * charpentières, jamais d'autres.
 */

/** Rang d'élévation de la charpentière k : les premières déjà réparties du bas au haut de la houppe. */
const RANKS = [.45, .9, .05, .7, .25, .55, .8, .15];

/** Chaque niveau lointain épaissit un peu : un rameau fin disparaîtrait avant d'être lu. */
const THICKEN = [1, 1.25, 1.6];
const TRUNK_RADIAL = [6, 4, 3];
const LIMB_RADIAL = [4, 3, 3];
const LIMB_COUNT_MAX = [6, 4, 3];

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

/**
 * Rameau en pointe (trois faces), parti de `from` dans le sens de la
 * charpentière écarté de `turn` radians et relevé ; `forks` le prolonge de
 * deux brindilles plus courtes.
 */
function twig(target, from, azimuth, turn, length, radius, color, lift = .5, forks = false) {
  const a = azimuth + turn;
  const flat = Math.sqrt(1 - lift * lift);
  const to = [from[0] + Math.cos(a) * length * flat, from[1] + length * lift, from[2] + Math.sin(a) * length * flat];
  stick(target, from, to, radius, 0, 3, color);
  if (forks) for (const side of [-1, 1]) twig(target, to, a, side * .7, length * .6, radius * .55, color, .55);
}

/**
 * Dessine le fût et la ramure sur `target` au niveau `detail` (0, 1, 2).
 * @returns {{width: number, top: number}} Largeur et hauteur de l'enveloppe,
 *   pour normaliser comme la houppe d'été.
 */
export function bareCrown(target, variant, profile, bark, random, detail = 0) {
  const env = envelope(variant, profile);
  const limbs = drawLimbs(env, random);
  const level = Math.min(2, detail);
  const thick = THICKEN[level];
  const trunk = variant.trunk;
  const fine = bark.map(v => v * 1.3);
  const leaderTop = env.cone || env.column ? env.top * 1.05 : env.cy + env.hy * .45;
  stick(target, [0, 0, 0], [0, leaderTop, 0], trunk * .45 * thick, trunk * .06 * thick, TRUNK_RADIAL[level], bark);
  const twigLength = env.cone ? .3 * env.hw : .38 * Math.min(env.hw, env.hy * 1.5);
  for (const limb of limbs.slice(0, LIMB_COUNT_MAX[level])) {
    const { azimuth, foot, reach, tipY, frac, bend, side, fan } = limb;
    const c = Math.cos(azimuth), s = Math.sin(azimuth);
    const from = [0, foot, 0];
    const tip = [c * reach, tipY, s * reach];
    const base = trunk * .28 * (1 - .35 * frac) * thick;
    if (level === 0 && env.cone) {
      // Le mélèze peuple des versants entiers : une branche droite et un rameau au bout.
      stick(target, from, tip, base, base * .3, LIMB_RADIAL[0], bark);
      twig(target, tip, azimuth, -side * .5 * fan, twigLength, trunk * .1, fine);
      twig(target, tip, azimuth, side * .5 * fan, twigLength, trunk * .1, fine);
    } else if (level === 0) {
      // Un coude : le bois ne monte jamais droit.
      const length = Math.hypot(tip[0], tip[1] - foot, tip[2]);
      const mid = [tip[0] * .5 - s * bend * length * .07, lerp(foot, tipY, .5) + length * .08, tip[2] * .5 + c * bend * length * .07];
      stick(target, from, mid, base, base * .62, LIMB_RADIAL[0], bark);
      stick(target, mid, tip, base * .62, base * .25, 3, bark);
      const small = trunk * .09;
      const along = [lerp(from[0], mid[0], .5), lerp(from[1], mid[1], .5), lerp(from[2], mid[2], .5)];
      twig(target, along, azimuth, -side * (.6 + fan * .4), twigLength * .8, small, fine, .5);
      twig(target, mid, azimuth, side * (.7 + fan * .4), twigLength, small, fine, .5);
      twig(target, tip, azimuth, -side * .6 * fan, twigLength, small, fine, .5, true);
      twig(target, tip, azimuth, 0, twigLength * 1.1, small, fine, .8, true);
      twig(target, tip, azimuth, side * .65 * fan, twigLength, small, fine, .5, true);
    } else {
      stick(target, from, tip, base, base * .3, LIMB_RADIAL[level], bark);
      const small = trunk * .1 * thick;
      if (level === 1) {
        twig(target, tip, azimuth, -side * .55 * fan, twigLength, small, fine);
        twig(target, tip, azimuth, side * .55 * fan, twigLength, small, fine);
      } else if (!env.cone) twig(target, tip, azimuth, 0, twigLength, small, fine, .8);
    }
  }
  // Les rameaux dépassent l'enveloppe des bouts de charpentières : la boîte les contient.
  return { width: env.hw * 2.3, top: env.top * 1.08 };
}
