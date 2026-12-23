/*
 * dalles — le découpage permanent du monde.
 *
 * Une dalle est une tuile `DALLE_ZOOM` : un carré de sol dont les bords ne
 * dépendent que du lieu. Tout le décor détaillé se fabrique dalle par dalle, et
 * le contenu d'une dalle ne dépend ni de l'observateur, ni de l'ordre des
 * dalles, ni de ses voisines vivantes : il se compose sur la dalle et sa marge,
 * puis ne garde que ce qui tombe dedans (`holds` pour un objet, `clipRect` pour
 * une surface continue).
 *
 * L'observateur ne décide que d'une chose : quelles dalles vivent, et laquelle
 * se fabrique la première.
 */

/** Zoom des dalles : environ 425 m de côté sous nos latitudes. */
export const DALLE_ZOOM = 16;

/**
 * Distance supplémentaire avant qu'une dalle vivante ne soit rendue, en
 * mètres : sans elle, un observateur qui longe un bord ferait naître et mourir
 * la même rangée.
 */
export const DALLE_HYSTERESIS_M = 120;

/** Clé d'une dalle, la même que celle de sa tuile de terrain. */
export const dalleKey = (x, y) => `${DALLE_ZOOM}/${x}/${y}`;

/** Une dalle : ses indices de tuile et son carré dans le repère de la scène. */
export class Dalle {
  constructor(frame, x, y) {
    this.x = x;
    this.y = y;
    this.key = dalleKey(x, y);
    const k = 2 ** (frame.zoom - DALLE_ZOOM);
    const a = frame.tileToLocal(x * k, y * k);
    const b = frame.tileToLocal((x + 1) * k, (y + 1) * k);
    this.minX = Math.min(a.x, b.x);
    this.maxX = Math.max(a.x, b.x);
    this.minZ = Math.min(a.z, b.z);
    this.maxZ = Math.max(a.z, b.z);
    this.centre = { x: (this.minX + this.maxX) / 2, z: (this.minZ + this.maxZ) / 2 };
    /** Demi-diagonale : le rayon du cercle qui contient la dalle. */
    this.halfDiagonal = Math.hypot(this.maxX - this.minX, this.maxZ - this.minZ) / 2;
  }

  /** Vrai si le point appartient à cette dalle — et donc à aucune autre. */
  holds(x, z) {
    return x >= this.minX && x < this.maxX && z >= this.minZ && z < this.maxZ;
  }

  /** Distance du point au carré, nulle à l'intérieur. */
  distanceTo(x, z) {
    return Math.hypot(
      Math.max(this.minX - x, 0, x - this.maxX),
      Math.max(this.minZ - z, 0, z - this.maxZ),
    );
  }

  /** Vrai si une boîte `{minX, minZ, maxX, maxZ}` touche la dalle élargie. */
  touches(box, margin = 0) {
    return box.maxX >= this.minX - margin && box.minX <= this.maxX + margin
      && box.maxZ >= this.minZ - margin && box.minZ <= this.maxZ + margin;
  }
}

/** Indices de la dalle qui tient un point de la scène. */
export function dalleIndexAt(frame, x, z) {
  const k = 2 ** (DALLE_ZOOM - frame.zoom);
  return {
    x: Math.floor((frame.origin.x + x / frame.scale) * k),
    y: Math.floor((frame.origin.y + z / frame.scale) * k),
  };
}

/**
 * Le couloir : la dalle vaut d'autant plus qu'on va l'atteindre tôt. Le long
 * d'un parcours connu, sa distance est celle qui reste à courir ; hors du
 * parcours, on ajoute l'écart à la ligne.
 *
 * @param {Dalle} dalle
 * @param {{x, z}} here
 * @param {{x, z}[]} [path] Points à venir, du plus proche au plus lointain.
 * @returns {number} Mètres avant d'y être ; plus c'est petit, plus c'est pressé.
 */
export function dalleUrgency(dalle, here, path = null) {
  const direct = dalle.distanceTo(here.x, here.z);
  if (!path?.length) return direct;
  let best = Infinity;
  let run = 0;
  let from = here;
  for (const to of path) {
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const steps = Math.max(1, Math.ceil(length / 50));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const off = dalle.distanceTo(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t);
      best = Math.min(best, (run + length * t) * 0.5 + off);
    }
    run += length;
    from = to;
  }
  return Math.min(direct, best);
}

/**
 * Les dalles qui doivent vivre, de la plus pressée à la moins pressée.
 *
 * @param {object} frame Repère de la scène.
 * @param {{x, z}} here
 * @param {number} radius Portée du décor autour de l'observateur.
 * @param {object} [options]
 * @param {{x, z}[]} [options.path] Parcours à venir.
 * @param {number} [options.corridor] Demi-largeur du couloir autour du parcours.
 * @param {Map<string, Dalle>} [options.alive] Dalles vivantes, gardées un peu
 *        au-delà de la portée (`DALLE_HYSTERESIS_M`).
 */
export function wantedDalles(frame, here, radius, { path = null, corridor = 0, alive = null } = {}) {
  const wanted = new Map();
  const collect = (point, reach) => {
    const a = dalleIndexAt(frame, point.x - reach, point.z - reach);
    const b = dalleIndexAt(frame, point.x + reach, point.z + reach);
    for (let y = a.y; y <= b.y; y++) {
      for (let x = a.x; x <= b.x; x++) {
        const key = dalleKey(x, y);
        if (wanted.has(key)) continue;
        const dalle = alive?.get(key) ?? new Dalle(frame, x, y);
        if (dalle.distanceTo(point.x, point.z) <= reach) wanted.set(key, dalle);
      }
    }
  };
  collect(here, radius);
  if (path?.length && corridor > 0) {
    let from = here;
    for (const to of path) {
      const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 100));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        collect({ x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t }, corridor);
      }
      from = to;
    }
  }
  for (const [key, dalle] of alive ?? []) {
    if (!wanted.has(key) && dalle.distanceTo(here.x, here.z) <= radius + DALLE_HYSTERESIS_M) {
      wanted.set(key, dalle);
    }
  }
  return [...wanted.values()]
    .map(dalle => ({ dalle, urgency: dalleUrgency(dalle, here, path) }))
    .sort((a, b) => a.urgency - b.urgency || (a.dalle.key < b.dalle.key ? -1 : 1))
    .map(entry => entry.dalle);
}
