/*
 * treePalette — les teintes de saison du feuillage, par indice de
 * `TREE_VARIANTS`. La teinte d'été reste avec la silhouette (`hue`, dans
 * `default.js`) ; ici, ce que l'automne et la fin d'automne en font.
 *
 * Toutes multiplient `volume.leaf` (un vert sombre : pour un or, le facteur rouge vaut
 * environ deux fois le vert, et au moins 2 : un jaune sombre se lit olive). Les persistants (pins, sapin,
 * épicéa, genévrier, chêne vert, chêne-liège, olivier, eucalyptus, agrumes,
 * palmiers, ajonc) et l'aulne, qui tombe vert, n'ont pas d'entrée.
 *
 * En automne, `hue` est le cœur de la houppe, où du vert subsiste, et
 * `hueTop` les masses hautes et extérieures, qui ont viré les premières.
 */

/** Automne : `{ hue, hueTop }` par silhouette. */
export const AUTUMN_PALETTE = {
  0: { hue: { r: 0.85, g: 0.95, b: 0.4 }, hueTop: { r: 1.55, g: 0.74, b: 0.22 } }, // chêne : roux tardif, du vert au cœur
  1: { hue: { r: 0.85, g: 0.95, b: 0.4 }, hueTop: { r: 1.55, g: 0.74, b: 0.22 } }, // chêne
  2: { hue: { r: 1.7, g: 1.12, b: 0.42 }, hueTop: { r: 1.85, g: 1.12, b: 0.45 } }, // frêne : jaune-vert pâle
  3: { hue: { r: 2.2, g: 1.0, b: 0.12 }, hueTop: { r: 2.45, g: 1.0, b: 0.1 } }, // peuplier : or
  4: { hue: { r: 2.2, g: 1.0, b: 0.12 }, hueTop: { r: 2.45, g: 1.0, b: 0.1 } }, // peuplier : or
  7: { hue: { r: 1.2, g: 0.78, b: 0.25 } },
  8: { hue: { r: 1.6, g: 0.6, b: 0.2 } }, // cornouiller, merisier : rouge
  9: { hue: { r: 0.95, g: 0.72, b: 0.35 } }, // ronce
  10: { hue: { r: 1.2, g: 0.7, b: 0.3 } },
  13: { hue: { r: 1.25, g: 0.72, b: 0.26 }, hueTop: { r: 1.5, g: 0.66, b: 0.2 } }, // fougère : rouille
  16: { hue: { r: 2.0, g: 0.95, b: 0.2 }, hueTop: { r: 2.2, g: 0.88, b: 0.16 } }, // pommier : jaune-orangé
  20: { hue: { r: 1.42, g: 0.78, b: 0.22 }, hueTop: { r: 1.68, g: 0.68, b: 0.17 } }, // hêtre : cuivre
  21: { hue: { r: 2.2, g: 1.0, b: 0.12 }, hueTop: { r: 2.45, g: 1.0, b: 0.1 } }, // bouleau : or vif
  24: { hue: { r: 1.85, g: 0.85, b: 0.14 }, hueTop: { r: 1.95, g: 0.78, b: 0.12 } }, // mélèze : orange doré, le seul résineux qui vire
  26: { hue: { r: 1.9, g: 1.0, b: 0.2 }, hueTop: { r: 1.9, g: 0.85, b: 0.18 } }, // charme : jaune, puis brun
  33: { hue: { r: 2.0, g: 0.95, b: 0.2 }, hueTop: { r: 2.2, g: 0.88, b: 0.16 } }, // amandier : jaune-orangé
  34: { hue: { r: 1.6, g: 0.95, b: 0.22 }, hueTop: { r: 1.55, g: 0.78, b: 0.2 } }, // châtaignier : jaune doré, puis brun
  41: { hue: { r: 2.1, g: 1.15, b: 0.45 }, hueTop: { r: 2.3, g: 1.2, b: 0.5 } }, // robinier : jaune pâle
};

/** Fin d'automne, sous la neige : tons passés, une teinte par essence. */
export const LATE_PALETTE = {
  0: { r: 1.05, g: 0.74, b: 0.74 }, // chêne : brun-gris, gardé sec
  1: { r: 1.05, g: 0.74, b: 0.74 }, // chêne
  2: { r: 1.1, g: 0.72, b: 0.92 }, // frêne : beige gris
  4: { r: 1.16, g: 0.72, b: 0.69 }, // peuplier : ocre éteint
  7: { r: 0.95, g: 0.56, b: 1.0 }, // taupe mauve
  8: { r: 1.05, g: 0.56, b: 0.85 }, // cornouiller : rose passé
  10: { r: 0.95, g: 0.6, b: 0.9 },
  16: { r: 1.05, g: 0.65, b: 0.85 }, // pommier
  20: { r: 1.45, g: 0.66, b: 0.45 }, // hêtre : roux marcescent
  21: { r: 1.3, g: 0.5, b: 1.5 }, // bouleau : mauve-pourpre des rameaux
  24: { r: 1.1, g: 0.7, b: 0.75 }, // mélèze : aiguilles passées
  26: { r: 1.35, g: 0.72, b: 0.52 }, // charme : roux, gardé sec
  33: { r: 1.2, g: 0.66, b: 0.6 }, // amandier
  34: { r: 1.2, g: 0.66, b: 0.6 }, // châtaignier
  41: { r: 1.1, g: 0.7, b: 0.75 }, // robinier : brun passé
};
