/*
 * buildingLooks — l'habillage d'une personnalité (église, château, mairie…) :
 * la tranche du thème en couleurs linéaires, surchargée par le pays. Le bâti
 * proche et la silhouette lointaine (`farLandmarkGeometry`) le lisent ici, pour
 * montrer le même monument de part et d'autre du relais.
 */
import { srgb } from '../core/color.js';
import { stoneTintFor } from '../core/regionInterpretation.js';
import { townPaletteFor } from './townStyle.js';
import { defaultTheme } from '../themes/default.js';

/**
 * Habillage d'une personnalité, en couleurs linéaires, ou `null`. Vient du
 * thème (`theme.personalities`), pas du nuancier du mobilier. Mémorisé sur
 * la tranche de thème, comme `townStyle` pour les palettes.
 */
const LINEAR_PERSONALITIES = new WeakMap();

const LINEAR_REGIONAL = new WeakMap();

const LINEAR_BARNS = new WeakMap();

/** La dépendance de montagne `word` du thème (`theme.barns`), couleurs linéaires, ou `null`. */
export function barnLookFor(word, barns) {
  const barn = word && barns?.[word];
  if (!barn) return null;
  let out = LINEAR_BARNS.get(barn);
  if (!out) {
    out = { ...barn };
    for (const key of ['wall', 'base', 'stilt']) if (barn[key]) out[key] = srgb(barn[key]);
    LINEAR_BARNS.set(barn, out);
  }
  return out;
}

/** La surcharge du pays pour `kind` : le clocher (`region.belfry`), le château et l'enceinte (`region.fortress`). */
function regionalOverride(kind, region, theme) {
  if (!region) return null;
  if (kind === 'church') return theme.belfries?.[region.belfry] || null;
  if (kind === 'castle' || kind === 'rampart') return theme.fortresses?.[region.fortress]?.[kind] || null;
  return null;
}

const COUNTRY_LOOKS = new WeakMap();

/** `base` dans la pierre et sous la couverture du pays (`personalities.<kind>.country`). */
function countryLook(base, country, region, theme) {
  let memo = COUNTRY_LOOKS.get(region);
  if (memo?.base !== base || memo.theme !== theme) {
    const tint = stoneTintFor(region.stone, theme.stones);
    const ownRoof = !theme.towns?.[region.building] || country.keepRoofFor.includes(region.building);
    const roof = ownRoof ? base.roof : townPaletteFor(theme.towns, region).roof;
    let value = base;
    if (!ownRoof || tint.some((c) => c !== 1)) {
      const wall = base.wall.map((c, i) => Math.min(1, c * tint[i]));
      value = { ...base, wall, roof, spire: base.spire && { ...base.spire, wall, roof } };
    }
    memo = { base, theme, value };
    COUNTRY_LOOKS.set(region, memo);
  }
  return memo.value;
}

/**
 * Comme `personalityLookFor`, le pays surchargeant l'église, le château et
 * l'enceinte (`regionalOverride`) ou, à défaut, donnant à l'église et au
 * château sa pierre et sa couverture (`countryLook`) ; tout le reste est
 * inchangé.
 */
export function regionalLookFor(kind, region = null, theme = defaultTheme) {
  const base = personalityLookFor(kind, theme.personalities);
  const over = base && regionalOverride(kind, region, theme);
  if (!over) {
    const country = region && base && theme.personalities[kind].country;
    return country ? countryLook(base, country, region, theme) : base;
  }
  // Mémorisé par surcharge : la tranche du thème est figée.
  let memo = LINEAR_REGIONAL.get(over);
  if (!memo || memo.personalities !== theme.personalities) {
    memo = { personalities: theme.personalities, value: linearLook({ ...theme.personalities[kind], ...over }) };
    LINEAR_REGIONAL.set(over, memo);
  }
  return memo.value;
}

function linearLook(look) {
  return {
    wall: look.wall ? srgb(look.wall) : null,
    roof: look.roof ? srgb(look.roof) : null,
    shape: look.shape || null,
    minHeightM: look.minHeightM || 0,
    minAreaM2: look.minAreaM2 || 0,
    maxHeightM: look.maxHeightM || 0,
    heightM: look.heightM || 0,
    mansard: look.mansard || null,
    windows: look.windows ?? null,
    sign: look.sign || null,
    towers: look.towers || null,
    crown: look.crown ? { ...look.crown, shade: srgb(look.crown.shade) } : null,
    frontWithoutStreet: look.frontWithoutStreet || false,
    front: look.front ? srgb(look.front) : null,
    spire: look.spire
      ? {
        wall: srgb(look.spire.wall), roof: srgb(look.spire.roof), form: look.spire.form || 'spire',
        bell: look.spire.bell ? srgb(look.spire.bell) : null, yoke: look.spire.yoke ? srgb(look.spire.yoke) : null,
        crown: look.spire.crown ? { ...look.spire.crown, shade: srgb(look.spire.crown.shade) } : null,
      }
      : null,
    dome: look.dome ? srgb(look.dome) : null,
    minaret: look.minaret ? srgb(look.minaret) : null,
    crossingDome: look.crossingDome
      ? { color: srgb(look.crossingDome.color), drum: srgb(look.crossingDome.drum), minLengthM: look.crossingDome.minLengthM ?? 0 }
      : null,
    far: look.far || null,
    word: look.word || null,
    shutter: look.shutter ? srgb(look.shutter) : null,
    base: look.base ? srgb(look.base) : null,
    baseM: look.baseM || 0,
    levelBase: look.levelBase || false,
    stripes: look.stripes ? { ...look.stripes, color: srgb(look.stripes.color) } : null,
    door: look.door ? { ...look.door, color: srgb(look.door.color) } : null,
    dormers: look.dormers || null,
    order: look.order
      ? { ...look.order, clock: look.order.clock && { ...look.order.clock, dial: srgb(look.order.clock.dial), hands: srgb(look.order.clock.hands) } }
      : null,
  };
}

export function personalityLookFor(kind, personalities = defaultTheme.personalities) {
  if (!kind || !personalities) return null;
  let table = LINEAR_PERSONALITIES.get(personalities);
  if (!table) {
    table = {};
    for (const [name, look] of Object.entries(personalities)) {
      table[name] = linearLook(look);
    }
    LINEAR_PERSONALITIES.set(personalities, table);
  }
  return table[kind] || null;
}
