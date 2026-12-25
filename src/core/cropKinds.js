/*
 * cropKinds — les cultures telles que la carte du sol les code, sans dépendance :
 * la finition de la carte les lit aussi hors du fil principal.
 */

/**
 * Les cultures, dans l'ordre de leur identifiant (`indice + 1`, zéro = aucune
 * culture). Peint dans la carte des cultures (`groundClassMap`) et relu par
 * le shader de terrain et `cropLayer` — l'ordre est gravé, le changer repeint
 * des champs d'une autre culture.
 */
export const CROP_KINDS = [
  'wheat',
  'maize',
  'sunflower',
  'plough',
  'vineyard',
  'orchard',
  'lavender',
  'rapeseed',
  'rice',
  'wheatStubble',
  'wheatSprouts',
  'sunflowerResidue',
  'coverCrop',
];

/**
 * Pas entre deux identifiants dans le canal vert : treize cultures tiennent à
 * 19 (13 × 19 = 247), avec huit de marge à l'arrondi de la texture. Un
 * quatorzième identifiant exige de baisser le pas.
 */
export const CROP_ID_STEP = 19;
