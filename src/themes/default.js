/*
 * defaultTheme — la direction artistique livrée avec le moteur. Décide du
 * quoi (couleurs, formes) ; le reste de `src/` décide du comment (où poser
 * un arbre, quand replanter une tuile).
 *
 * N'y vont pas, malgré les apparences : les plafonds/portées (budgets
 * d'images par seconde, pas des goûts), les règles de composition
 * (`TOWN_PATCH_M`, `FOREST_PATCH_M`, lecture des lisières — des trouvailles
 * du moteur), les encodages (`CROP_KINDS`, grille de l'atlas d'arbres — des
 * contrats entre deux morceaux de code).
 *
 * Seul thème existant aujourd'hui : une campagne européenne, plutôt
 * française, vue depuis une route — assumé.
 *
 * On n'a pas à le modifier pour en changer : une application donne ses
 * tranches à `createWorld({ theme })` (voir `resolveTheme`).
 */

import { srgb } from '../core/color.js';

// --- Le sol --------------------------------------------------------------------
/** Réglages de l'aspect du sol. Un seul endroit à toucher. */
export const TERRAIN_LOOK = {
  /**
   * Distances, en mètres, sur lesquelles le sol perd son grain et gagne sa
   * variation macro. Plus rien d'autre ne s'y accroche : la couche de bruit
   * « de détail » qui portait ces noms a été retirée — elle constellait le sol
   * de taches de 1 à 2 m à ±30 % de luminosité, ce qui était le défaut le plus
   * voyant du sol de près.
   */
  detailNear: 60,
  detailFar: 420,
  /**
   * Variation macro : période en mètres, amplitude en luminosité, dérive
   * chaud/froid.
   *
   * C'est ce qui empêche une prairie d'être un aplat. Le grain travaille au
   * mètre et ne se voit plus à cent ; passé cette distance, un albédo constant
   * par classe donne une carte routière — un vert uni jusqu'à l'horizon. Deux
   * cents mètres est l'échelle à laquelle un sol change réellement : un
   * versant plus sec, un creux plus gras, une parcelle fauchée l'an dernier.
   *
   * `macroStrength` porte la luminosité (0,3 = ±15 % au loin), `macroWarmth`
   * fait dériver la teinte vers le chaud dans les zones claires et vers le
   * froid dans les sombres — c'est la moitié de l'effet, et la moins voyante.
   *
   * « Au loin », parce que l'amplitude monte sur la rampe `detailNear` →
   * `detailFar` : à portée des touffes instanciées, qui ne connaissent pas
   * cette variation, le sol doit garder la couleur sur laquelle elles ont été
   * calées.
   */
  macroScaleM: 190,
  macroStrength: 0.3,
  macroWarmth: 0.07,
  /**
   * Matière retenue là où le vectoriel ne dit rien — un nom de `SURFACE_LOOK`,
   * là où c'étaient quatre poids. L'herbe est de loin le pari le plus souvent
   * gagnant en rase campagne : un accotement, une friche, une banquette en sont.
   *
   * C'est aussi le réglage qui décide de la couleur d'une **grande** part du
   * sol : la donnée se tait souvent, et elle se tait d'autant plus qu'on
   * s'éloigne des pays bien relevés.
   */
  unclassified: 'grass',
  /**
   * Le dessin d'une limite entre deux matières : une suite de segments
   * d'environ `edgeStepM` mètres, chaque sommet écarté du tracé d'au plus
   * `edgeJitterM` mètres de part et d'autre. Fixe au monde, tiré une fois.
   */
  edgeStepM: 2,
  edgeJitterM: 0.5,
  /**
   * Décalage horizontal des sommets du sol proche, au plus `grainShiftM`, tiré
   * d'un bruit de `grainShiftCellM` : la maille est une grille régulière, et
   * sans lui les facettes du grain low poly s'y alignent. Fixe au monde.
   */
  grainShiftCellM: 3,
  grainShiftM: 1.4,
  /**
   * Albédo par culture, dans l'ordre de `CROP_KINDS`. Une culture n'est pas une
   * matière : c'est un second axe, qui remplace la couleur de `farmland` là où
   * il est peint. Il a son propre canal, et il marche — on n'y touche pas.
   *
   * Ces valeurs ne sont pas choisies à l'œil : elles sont calées sur la couleur
   * que rend le motif instancié qui pousse dessus (`cropLayer`), sans quoi le
   * sol et ce qui y pousse divergent à la jointure premier plan/lointain — ce qui rend un champ
   * visible de loin (les tiges instanciées ne portent que les 50 premiers
   * mètres). `vineyard`/`orchard`/`lavender` n'ont pas de motif propre à
   * `cropLayer` (rangs de vigne, de haies de lavande ou alignement d'arbres,
   * via `furnitureLayer`) : leur albédo est calé sur les mêmes couleurs de
   * feuillage. Le labour garde l'albédo de `farmland` (`SURFACE_LOOK`), repli
   * de toute culture inconnue : son chaume est ras et clairsemé, c'est la terre
   * entre les tiges qui fait la couleur, pas la paille.
   */
  cropAlbedo: {
    wheat: [0.566, 0.439, 0.092],
    maize: [0.123, 0.251, 0.027],
    sunflower: [0.258, 0.243, 0.022],
    plough: [0.22, 0.13, 0.06],
    // La vigne vue de loin : ses rangs (`vineLeaf`) aux deux tiers, sur son
    // inter-rang (`cropNear`). C'est la couleur que garde la parcelle là où
    // ses rangs ne sont plus posés.
    vineyard: [0.184, 0.217, 0.046],
    orchard: [0.153, 0.219, 0.061],
    // Un champ de lavande vu de loin n'est pas violet vif : c'est un gris
    // bleuté que le feuillage tire vers le vert entre les rangs.
    lavender: [0.132, 0.118, 0.176],
    // Le colza en fleur, en revanche, est la tache la plus saturée d'un
    // paysage de printemps — plus jaune encore qu'un blé mûr.
    rapeseed: [0.604, 0.522, 0.061],
    // Vert soutenu de la feuille de riz : pas de
    // casier ni de diguette (voir `CONTRIBUTING.md`), seulement le
    // feuillage — la lame d'eau, elle, est rendue à part (`cropStandingWater`).
    rice: [0.09, 0.183, 0.081],
    // États de saison (`CROP_STAGE_OF`) : la paille d'un chaume ras, la terre
    // que verdit une levée, la terre sombre sous des tiges brisées.
    wheatStubble: [0.4, 0.3, 0.1],
    wheatSprouts: [0.13, 0.17, 0.05],
    sunflowerResidue: [0.19, 0.14, 0.07],
    // Couvert d'interculture : le vert d'un pré (`SURFACE_LOOK.grass`).
    coverCrop: [0.051, 0.135, 0.017],
  },
  /**
   * Lame d'eau par culture, sur le modèle de `standingWater` (`SURFACE_LOOK`)
   * mais pour le second axe : une culture n'a pas d'eau propre par défaut, une
   * absence vaut zéro. Seul le riz en porte — c'est une rizière, la lame
   * d'eau d'où les plants sortent en rangs, pas un champ vert ordinaire.
   */
  cropStandingWater: {
    rice: 0.55,
  },
  /**
   * Le sol entre les rangs d'une culture, vu de près : il remplace
   * `cropAlbedo` autour de l'observateur et lui rend la main sur
   * `cropNear.rangeM`. La rampe s'achève bien avant que les rangs posés
   * (`ROW_CROP_RADIUS_M`) ne s'arrêtent : là où il n'y a plus de
   * rang, la parcelle garde sa couleur de loin. À hauteur d'œil, un rang
   * cache l'inter-rang dès trois mètres en travers : cette couleur ne se lit
   * que de près, dans l'axe des rangs ou d'en haut.
   */
  cropNear: {
    rangeM: [30, 50],
    // Inter-rang mi-enherbé, mi-terre. Une seule culture : voir `cropNearOf`.
    albedo: { vineyard: [0.16, 0.14, 0.055] },
  },
  slopeStart: 0.22,
  slopeEnd: 0.62,
  /**
   * Pente de facette (1 − n.y, 0,29 ≈ 45°) au-delà de laquelle un triangle
   * pris entre deux facettes de roche le devient aussi (`terrain/rockFill.js`).
   */
  rockFillStart: 0.29,
  /**
   * Le trou d'une matrice qui déclare une matière de pente (`MATRIX_KINDS[…].steep`) :
   * `grade`, début et fin du fondu en pente relative (tangente : 0,27 ≈ 15°,
   * 0,36 ≈ 20°) — à mesurer sur le MNT, pas sur la normale de `slopeStart` ;
   * `bushes`, densité de broussaille qui y remplace celle de la matière.
   */
  gapSteep: { grade: [0.27, 0.36], bushes: 0.35 },
  rockStrength: 0.75,
  /**
   * Le manteau neigeux (`terrain/snowCover.js`) : `{ lineM, fadeM, steep,
   * strength, albedo, depthM, layerM, layerRiseM }`. `null` : pas de neige au
   * sol. `layerM` : épaisseur de la couche sur les toits, crêtes de muret et
   * houppes, nulle où le sol devient tout blanc et atteinte `layerRiseM` plus
   * haut (`snowLayerAt`).
   */
  snow: null,
  /**
   * La glace des eaux du sol (`terrain/iceCover.js`) : `{ albedo, sheen, snowDust }`,
   * reflet du ciel et part de neige poudrée. Prise là où la neige tient à la cote de l'eau.
   * `null` : l'eau ne gèle pas.
   */
  ice: null,

  /** Couleur de reflet de repli pour une scène sans environnement. */
  waterSheenColor: [0.42, 0.52, 0.6],
  /** Part du ciel renvoyée au ras de l’eau. */
  waterSheen: 1.0,
  /** Mètres couverts par un cycle de rides. */
  waterRippleM: 9,
  waterRippleRelief: 0.22,
  /** Intensité et concentration de la traînée solaire sur les rides. */
  waterGlintStrength: 0.8,
  waterGlintPower: 420,
  /**
   * La rive : part de sol mouillé au contact de l'eau, de 0 (rien) à 1.
   *
   * Une berge n'est pas une ligne où le sol s'arrête et l'eau commence : c'est
   * une bande de sol trempé, plus sombre et plus saturée, que l'eau recouvre
   * de moins en moins. Le film d'eau agit ici comme la pluie
   * (`setWetness`) — même formule, une autre cause.
   */
  shoreWet: 0.8,
  /**
   * Sol où l'eau affleure (`standingWater`), entre les flaques : l'herbe y est
   * trempée. `wet` la mouille comme la pluie (`wetGround`), `sheen` y met une
   * part du reflet de l'eau — assez pour qu'une prairie humide luise au
   * rasant, jamais assez pour se lire comme une nappe.
   */
  dampGround: { wet: 0.3, sheen: 0.22 },
  /**
   * La roselière qui borde les flaques d'une matière qui la demande
   * (`reedBelt` dans `SURFACE_LOOK`) : un vert paille, plus clair que le pré,
   * sur une bande prise dans le bruit des flaques, juste hors de l'eau
   * (`REED_BELT_WIDTH`, `groundClassMap.js`).
   */
  reedBelt: { albedo: [0.1, 0.13, 0.04] },
  /**
   * Période, en mètres, du bruit qui découpe les flaques d'une matière où l'eau
   * affleure (`standingWater`, dans `SURFACE_LOOK`). Une flaque en fait du
   * huitième à la moitié.
   */
  poolScaleM: 60,
};

// --- Les arbres ----------------------------------------------------------------
/**
 * Silhouettes communes au volume et à sa projection dans l'atlas. `hue`,
 * `bark` et `volume` règlent les couleurs, le port et les facettes ; `aspect`
 * donne la largeur rapportée à la hauteur. Les petites plantes ont leur
 * propre `heightM`, les arbres tirent leur hauteur du peuplement.
 *
 * L'indice est une clé (`TREE_SPECIES`, les plantations, `autumn.js`) : une
 * silhouette nouvelle s'ajoute en fin de liste.
 */
export const TREE_VARIANTS = [
  // Chêne : un fût court et épais qui se divise bas en trois charpentières, une
  // houppe plus large que haute en masses posées au bout de chacune.
  { aspect: 1.05, kind: 'broadleaf', hue: { r: 0.62, g: 1, b: 0.46 }, trunk: 0.1, volume: { trunkHeight: .14, mainLimbs: 3, limbAngle: .8, layout: 'limbs', crownY: .4, spread: 1, rise: .9, lobes: 5, asymmetry: .3, colorVariation: .09 }, bark: [.105, .068, .035] },
  // Vieux chêne : divisé plus bas, plus large, plus plat, un peu de travers.
  { aspect: 1.1, kind: 'broadleaf', hue: { r: 0.5, g: 1, b: 0.4 }, trunk: 0.12, volume: { trunkHeight: .1, mainLimbs: 3, limbAngle: .95, layout: 'limbs', lean: .08, crownY: .36, spread: 1.1, rise: .75, lobes: 5, asymmetry: .5, colorVariation: .11 }, bark: [.15, .12, .08] },
  // Frêne : un long fût qui fourche en V, un ovale haut et clair où le jour passe.
  { aspect: 0.6, kind: 'broadleaf', hue: { r: 0.72, g: 1, b: 0.5 }, trunk: 0.075, volume: { trunkHeight: .34, mainLimbs: 2, limbAngle: .45, layout: 'limbs', crownY: .6, spread: 1, rise: 1.15, lobes: 5, porosity: .4, colorVariation: .06 }, bark: [.38, .36, .3] },
  // Peuplier noir : une houppe haute et irrégulière, plus large en bas, déjetée.
  { aspect: 0.8, kind: 'broadleaf', hue: { r: 0.56, g: 1, b: 0.42 }, trunk: 0.08, volume: { trunkHeight: .45, layout: 'tiers', crownY: .74, spread: 1, rise: 1.05, lobes: 3, lobeSize: 1.1, asymmetry: .5, colorVariation: .09 }, bark: [.3, .27, .2] },
  // Peuplier d'Italie : un fuseau effilé, cinq fois plus haut que large, feuillé presque au sol.
  { aspect: 0.2, kind: 'column', hue: { r: 0.68, g: 1, b: 0.52 }, trunk: 0.1, volume: { trunkHeight: .3, crownY: .36, tierGap: .24, rise: 1.55, crownTop: 'pointed', colorVariation: .08 }, bark: [.26, .22, .16] },
  // Sapin : un cône large et bleuté, quatre étages francs aux branches horizontales, la cime émoussée.
  { aspect: 0.58, kind: 'conifer', hue: { r: 0.36, g: 0.92, b: 0.52 }, trunk: 0.07, volume: { tiers: 4, taper: .38, crownBase: .14, tierGap: .25, crownTop: 'flat' } },
  // Épicéa : une flèche étroite et sombre, des étages aux branches tombantes, feuillée jusqu'au sol.
  { aspect: 0.42, kind: 'conifer', hue: { r: 0.3, g: 0.8, b: 0.42 }, trunk: 0.055, volume: { tiers: 5, taper: .2, crownBase: .04, droop: .5 } },
  { aspect: 1.15, kind: 'bushy', hue: { r: 0.6, g: 1, b: 0.4 }, trunk: 0.05, crownBase: 0.86, spread: 0.4, volume: { trunkHeight: .25, crownY: .3, spread: 1.15 } },
  { aspect: 1.25, kind: 'bushy', hue: { r: 0.74, g: 1, b: 0.46 }, trunk: 0.04, crownBase: 0.9, spread: 0.44, volume: { trunkHeight: .25, crownY: .3, spread: 1.15 } },
  // Le tapis : ni tronc, ni houppe, et sa taille lui appartient.
  { kind: 'bramble', hue: { r: 0.46, g: 0.94, b: 0.42 }, trunk: 0, crownBase: 1, spread: 0.25,
    heightM: [0.7, 1.6], aspect: 1.7, volume: { lobes: 6, rise: .75, spread: 1.15,
      canes: { count: 3, foot: .25, from: .35, length: .45, rise: .1, droop: -.33, segments: 6, width: .06, shade: .7 } } },
  { kind: 'lowShrub', hue: { r: 0.36, g: 0.88, b: 0.4 }, trunk: 0, crownBase: 1, spread: 0.4,
    heightM: [1.2, 2.4], aspect: 1.3, volume: { lobes: 3, crownY: .3, rise: .8, spread: 1.35, asymmetry: .5,
      canes: { count: 3, foot: .05, length: .08, rise: .15, droop: .3, segments: 1, width: .14, bark: true } } },
  // Ajonc, genêt : le buisson d'une lande, compact et fleuri de jaune.
  { kind: 'gorse', hue: { r: 0.5, g: 0.84, b: 0.28 }, trunk: 0, crownBase: 1, spread: 0.4,
    heightM: [0.5, 1.3], aspect: 1.3, volume: { lobes: 4, lobeSize: 1.15, asymmetry: .4, tipColor: [.5, .42, .035] } },
  // Le buisson épineux d'un maquis : étalé, plus de vide que de feuille.
  { kind: 'thornyScrub', hue: { r: 0.7, g: 1, b: 0.42 }, trunk: 0, crownBase: 1, spread: 0.5,
    heightM: [0.5, 1.5], aspect: 1.6, volume: { lobes: 3 } },
  // La fougère d'un sous-bois : des frondes qui rayonnent, pas une canne.
  { kind: 'fern', hue: { r: 0.42, g: 1, b: 0.4 }, trunk: 0, crownBase: 1, spread: 0.35,
    heightM: [0.35, 0.8], aspect: 1.4, volume: { bladeWidth: .11, fronds: 7, tiers: 3 } },
  // L'oyat d'une dune : une touffe de lames, presque sans masse.
  { kind: 'marram', hue: { r: 0.6, g: 0.92, b: 0.74 }, trunk: 0, crownBase: 1, spread: 0.35,
    heightM: [0.35, 0.7], aspect: 1.1, volume: { bladeWidth: .02, fronds: 14, stiffness: .8 } },
  { kind: 'palm', hue: { r: .65, g: 1, b: .45 }, trunk: .1, crownBase: .3, spread: .45,
    volume: { trunkHeight: .75, fronds: 14, bladeWidth: .085 }, bark: [.24, .17, .095] },
  { kind: 'apple', aspect: 1.35, hue: { r: .65, g: 1, b: .42 }, trunk: .1,
    bark: [.16, .105, .055], volume: { trunkHeight: .32, crownY: .4, spread: 1.35, rise: .7 },
    fruit: { perLobe: 4, radius: .02, color: [.65, .025, .008] } },
  // Pin parasol : un fût nu qui s'ouvre en candélabre sous une large ombrelle plate.
  { aspect: 1.15, kind: 'broadleaf', hue: { r: 0.42, g: 0.9, b: 0.4 }, trunk: 0.09,
    volume: { trunkHeight: .5, mainLimbs: 3, limbAngle: .75, layout: 'limbs', crownTop: 'flat', crownY: .8, spread: 1.3, rise: .4, lobes: 5, lobeSize: 1.1, colorVariation: .05 }, bark: [.3, .17, .1] },
  // Pin maritime : un long fût brun-rouge épais et sinueux, une cime haute et irrégulière en gros bouquets.
  { aspect: 0.6, kind: 'pine', hue: { r: 0.4, g: 0.86, b: 0.42 }, trunk: 0.1,
    volume: { trunkHeight: .86, lean: .06, bend: .25, crownY: .88, crownDepth: .3, spread: 1.2, lobes: 5, lobeSize: 1.25, asymmetry: .5, limbWidth: .035, colorVariation: .06 }, bark: [.38, .16, .08] },
  // La bruyère d'une lande : un coussin bas et large, fleuri sur le dessus.
  { kind: 'heather', hue: { r: 0.6, g: 0.9, b: 0.5 }, trunk: 0, crownBase: 1, spread: 0.5,
    heightM: [0.25, 0.55], aspect: 2.2, volume: { tipColor: [.3, .07, .26] } },
  // Hêtre : un dôme massif, lisse et plein, descendu bas sur un fût gris clair et épais.
  { aspect: 0.9, kind: 'broadleaf', hue: { r: 0.56, g: 1, b: 0.4 }, trunk: 0.1,
    volume: { trunkHeight: .4, crownY: .52, spread: .95, rise: 1.15, lobes: 5, lobeSize: 1.15, colorVariation: .04 }, bark: [.42, .42, .39] },
  // Bouleau : deux fûts blancs, une houppe légère et claire aux masses qui retombent.
  { aspect: 0.48, kind: 'broadleaf', hue: { r: 0.8, g: 1.05, b: 0.48 }, trunk: 0.06,
    volume: { stems: 2, limbAngle: .24, layout: 'limbs', crownY: .62, spread: 1, rise: 1.25, lobes: 4, lobeSize: .8, porosity: .5, droop: .4, colorVariation: .1 }, bark: [.62, .6, .55] },
  // Chêne vert, chêne-liège : une boule sombre et persistante sur un fût court.
  { aspect: 1, kind: 'broadleaf', hue: { r: 0.4, g: 0.78, b: 0.4 }, trunk: 0.08, crownBase: 0.5, spread: 0.4,
    volume: { trunkHeight: .45, crownY: .52, spread: 1.05, rise: .9, lobes: 5, lobeSize: 1.05, colorVariation: .05 }, bark: [.13, .11, .09] },
  // Eucalyptus : un fût pâle et haut, des masses gris-bleu clairsemées qui pendent.
  { aspect: 0.6, kind: 'broadleaf', hue: { r: 0.68, g: 0.92, b: 1.02 }, trunk: 0.065,
    volume: { trunkHeight: .45, mainLimbs: 2, limbAngle: .3, lean: .05, layout: 'limbs', crownY: .72, spread: 1.1, rise: 1.2, lobes: 5, lobeSize: .75, porosity: .4, droop: .9, asymmetry: .3, barkTop: [.68, .64, .56], colorVariation: .08 }, bark: [.44, .39, .32] },
  // Mélèze : un cône clair et aéré, trois étages qui laissent voir le fût entre eux.
  { aspect: 0.46, kind: 'conifer', hue: { r: 0.7, g: 1.12, b: 0.5 }, trunk: 0.06, volume: { tiers: 3, taper: .3, crownBase: .2, tierGap: 1, droop: .25 } },
  // Olivier : un fût court, épais et noueux qui se divise bas en quatre
  // charpentières penchées (`mainLimbs`), sous une houppe gris-vert argenté en dôme irrégulier,
  // aussi large que haute ; ses lobes se chevauchent, le jour passe entre eux.
  { aspect: 1.1, kind: 'broadleaf', hue: { r: 0.8, g: 1, b: 1.15 }, trunk: 0.17,
    volume: { trunkHeight: .12, mainLimbs: 4, limbAngle: .5, lean: .06, crownY: .58, spread: 1, rise: .85, lobes: 7, lobeSize: .92, colorVariation: .07 }, bark: [.2, .18, .15] },
  // Charme : un ovale dressé, serré et sombre, sur une cépée de troncs gris.
  { aspect: 0.62, kind: 'broadleaf', hue: { r: 0.5, g: 0.94, b: 0.36 }, trunk: 0.07,
    volume: { stems: 3, limbAngle: .2, layout: 'limbs', crownY: .5, spread: .9, rise: 1.25, lobes: 5, colorVariation: .05 }, bark: [.33, .32, .29] },
  // Aulne : une pyramide étroite, vert sombre, sur une cépée à l'écorce noirâtre.
  { aspect: 0.5, kind: 'broadleaf', hue: { r: 0.42, g: 0.84, b: 0.36 }, trunk: 0.07,
    volume: { stems: 2, limbAngle: .12, layout: 'tiers', crownTop: 'pointed', crownY: .66, spread: .8, rise: 1.1, lobes: 5, lobeSize: .92, colorVariation: .05 }, bark: [.14, .12, .1] },
  // Pin sylvestre : un fût gris-brun qui vire à l'orange en haut ; sur sa moitié haute, de longues
  // branches orange coudées portent chacune un plateau plat bleu-vert.
  { aspect: 0.95, kind: 'pine', hue: { r: 0.3, g: 0.8, b: 0.84 }, trunk: 0.09,
    volume: { trunkHeight: .86, bend: .1, barkTop: [.6, .28, .1], layout: 'boughs', crownY: .9, crownDepth: .4, crownTop: 'flat', spread: 1.3, lobes: 5, lobeSize: 1.9, limbWidth: .06, colorVariation: .07 }, bark: [.3, .25, .21] },
  // Lentisque, arbousier, chêne vert en cépée : l'amas sombre et luisant d'un
  // maquis fermé, plus large que haut, lobes jointifs.
  { kind: 'maquisClump', hue: { r: 0.58, g: 0.82, b: 0.32 }, trunk: 0, crownBase: 1, spread: 0.5,
    heightM: [2, 4], aspect: 1.5, volume: { lobes: 6, spread: 1.25, lobeSize: 1.05, colorVariation: .1 } },
  // Genêt : plus clair, les pousses de l'année jaune-vert au sommet.
  { kind: 'broom', hue: { r: 0.7, g: 0.96, b: 0.34 }, trunk: 0, crownBase: 1, spread: 0.4,
    heightM: [1, 2.2], aspect: 1.1, volume: { lobes: 3, tipColor: [.26, .3, .05],
      canes: { count: 12, foot: .05, from: .25, length: .2, rise: .3, droop: .6, segments: 2, width: .022, shade: 1.05 } } },
  // Palmier nain : des palmes en éventail au ras du sol, sur une souche courte.
  { kind: 'palm', hue: { r: .62, g: .92, b: .5 }, trunk: .07, crownBase: .3, spread: .5,
    heightM: [1.2, 2.2], aspect: 1.3, volume: { stems: 3, limbAngle: .35, crownY: .28, fronds: 18, bladeWidth: .12, fan: true }, bark: [.2, .15, .09] },
  // Ampélodesme : une grosse touffe de lames paille-vert, plus haute que l'oyat.
  { kind: 'tussock', hue: { r: .85, g: .95, b: .52 }, trunk: 0, crownBase: 1, spread: .4,
    heightM: [1.4, 2.4], aspect: 2.2, volume: { bladeWidth: .05, fronds: 22 } },
  // Amandier : un petit arbre en vase ouvert, des charpentières qui s'évasent, une houppe claire et légère.
  { aspect: 0.95, kind: 'broadleaf', hue: { r: 0.66, g: 1, b: 0.46 }, trunk: 0.09, volume: { trunkHeight: .22, mainLimbs: 3, limbAngle: .6, layout: 'limbs', crownY: .55, spread: 1.05, rise: .8, lobes: 5, lobeSize: .85, porosity: .4, colorVariation: .08 }, bark: [.16, .12, .09] },
  // Châtaignier : un chêne plus haut, aux charpentières ascendantes.
  { aspect: 0.85, kind: 'broadleaf', hue: { r: 0.62, g: 1, b: 0.44 }, trunk: 0.1, volume: { trunkHeight: .24, mainLimbs: 3, limbAngle: .5, layout: 'limbs', crownY: .56, spread: 1, rise: 1.05, lobes: 5, asymmetry: .3, colorVariation: .09 }, bark: [.16, .12, .08] },
  // Pin noir jeune : un cône trapu, dense et très sombre, à la cime émoussée.
  { aspect: 0.6, kind: 'conifer', hue: { r: 0.28, g: 0.66, b: 0.4 }, trunk: 0.08, volume: { tiers: 3, taper: .55, crownBase: .22, crownTop: 'flat' }, bark: [.17, .16, .15] },
  // Pin noir adulte : un fût droit gris-noir, une cime tabulaire sombre en plateaux serrés.
  { aspect: 0.7, kind: 'pine', hue: { r: 0.28, g: 0.66, b: 0.4 }, trunk: 0.08, volume: { trunkHeight: .7, crownY: .88, crownDepth: .3, crownTop: 'flat', spread: 1.35, lobes: 5, lobeSize: 1.15, limbWidth: .035, colorVariation: .05 }, bark: [.17, .16, .15] },
  // Pin d'Alep : un fût gris, tordu et penché, sous des touffes claires gris-vert qui laissent passer le jour.
  { aspect: 0.85, kind: 'pine', hue: { r: 0.62, g: 0.9, b: 0.6 }, trunk: 0.07, volume: { trunkHeight: .7, lean: .18, bend: .4, crownY: .82, crownDepth: .35, spread: 1.4, lobes: 5, lobeSize: .85, porosity: .5, asymmetry: .4, colorVariation: .08 }, bark: [.4, .38, .35] },
  // Chêne-liège : une houppe ouverte sur un fût tordu, démasclé en bas (orange rouille), gris liégeux au-dessus.
  { aspect: 1.1, kind: 'broadleaf', hue: { r: 0.42, g: 0.8, b: 0.4 }, trunk: 0.11, volume: { trunkHeight: .3, mainLimbs: 3, limbAngle: .7, lean: .1, layout: 'limbs', crownY: .6, spread: 1.15, rise: .8, lobes: 5, porosity: .35, asymmetry: .3, barkTop: [.3, .27, .23], colorVariation: .06 }, bark: [.55, .22, .09] },
  // Agrumes : une boule dense, vert sombre et luisant, taillée bas, piquée de fruits orange.
  { aspect: 1, kind: 'broadleaf', hue: { r: 0.36, g: 0.82, b: 0.36 }, trunk: 0.08, volume: { trunkHeight: .22, crownY: .45, spread: .75, rise: 1, lobes: 4, lobeSize: 1.05, colorVariation: .05 }, bark: [.2, .17, .13],
    fruit: { perLobe: 2, radius: .035, color: [.85, .3, .01] } },
  // Genévrier : une flamme sombre et bleutée, irrégulière, feuillée presque au sol.
  { aspect: 0.5, kind: 'broadleaf', hue: { r: 0.34, g: 0.7, b: 0.68 }, trunk: 0.06, volume: { stems: 2, limbAngle: .15, layout: 'tiers', crownTop: 'pointed', crownY: .48, spread: .7, rise: 1.25, lobes: 5, lobeSize: .9, asymmetry: .5, colorVariation: .06 }, bark: [.3, .2, .14] },
  // Robinier : une houppe claire, légère et déjetée, sur un fût penché à l'écorce sombre et crevassée.
  { aspect: 0.8, kind: 'broadleaf', hue: { r: 0.72, g: 1.02, b: 0.46 }, trunk: 0.07, volume: { trunkHeight: .35, mainLimbs: 2, limbAngle: .35, lean: .1, layout: 'limbs', crownY: .6, spread: 1.1, rise: 1, lobes: 5, lobeSize: .8, porosity: .55, asymmetry: .4, colorVariation: .08 }, bark: [.3, .24, .17] },
  // Frêne têtard : un fût court et très épais, étêté à hauteur d'homme, d'où
  // jaillit une gerbe de rejets droits sous une houppe ronde et serrée.
  { aspect: 0.9, kind: 'broadleaf', hue: { r: 0.6, g: 1, b: 0.44 }, trunk: 0.17, volume: { trunkHeight: .4, mainLimbs: 7, limbAngle: .3, layout: 'limbs', crownY: .74, spread: .85, rise: .9, lobes: 6, lobeSize: .75, colorVariation: .07 }, bark: [.3, .27, .21] },
];
/**
 * Les strates basses et les buissons de biome, par indices de variantes.
 *
 * `undergrowth` est le tapis du sol, semé par le seul sous-étage
 * (`understoryStrata`). De loin, la strate basse reste faite d'arbustes
 * (`bushy`) — une ronce à un kilomètre coûte une instance et ne se voit pas.
 * Les autres sont nommées par `SURFACE_LOOK[kind].bush` et lues par
 * `coverBushesFor` (vegetationLayer.js) : une lande et un maquis ne sèment
 * pas le même buisson.
 */
export const TREE_ESSENCES = {
  bushy: [7, 8],
  undergrowth: [9, 10, 13],
  gorse: [11],
  // La lande mêle les deux : deux coussins de bruyère pour un ajonc.
  moorland: [19, 19, 11],
  thornyScrub: [12],
  // Le maquis fermé : surtout des amas, et du genêt.
  macchia: [29, 29, 29, 30],
  // La garrigue calcaire de l'ouest sicilien : palmier nain, ampélodesme, épineux.
  palmGarrigue: [31, 32, 32, 32, 12],
  marram: [14],
};

/**
 * Les essences d'arbre, par mot de `TREE_KINDS` : ses silhouettes
 * (`variants`, indices de `TREE_VARIANTS`), le peuplement qu'elle forme
 * quand elle domine un bois (`stand`, nom d'une entrée de `FOREST_TYPES`), et
 * l'arbre qu'elle donne une fois planté — alignement, parc, cour, crête
 * (`planted` : hauteur en mètres et largeur rapportée à la hauteur, sur sa
 * première silhouette). Un arbre qui pousse seul s'étale plus qu'en bois.
 * `heightM` (optionnel) est sa fourchette de hauteur, en mètres : elle l'emporte
 * sur celle du peuplement, en bois comme en compagnon, et donne aussi la hauteur
 * plantée (sa moyenne) ; sans elle, c'est `planted.height`.
 * `ceilingM` est l'altitude au-dessus de laquelle elle ne forme plus de bois
 * (`groveAt`) : la limite haute de son étage, prise au plus haut des massifs
 * d'Europe où elle pousse ; sans plafond, elle monte jusqu'à la limite des
 * arbres, que le vectoriel trace seul.
 * Une essence sans `stand` ne fait pas de bois : on ne la voit que plantée
 * (le palmier, arbre d'ornement en Europe).
 *
 * C'est une référence exacte, comme `region.stone` dans `STONE_LOOK` : le pays
 * nomme ses essences, chacune désigne son entrée entière. Deux essences
 * partagent une silhouette quand rien ne les sépare à distance de course.
 */
export const TREE_SPECIES = {
  oak: { variants: [0, 1], stand: 'futaie', ceilingM: 1500, planted: { height: 6, aspect: 1 } },
  beech: { variants: [20], stand: 'futaie', ceilingM: 1900, planted: { height: 6, aspect: .8 } },
  chestnut: { variants: [34], stand: 'taillis', ceilingM: 1100, planted: { height: 6, aspect: 1 } },
  ash: { variants: [2], stand: 'futaie', ceilingM: 1400, planted: { height: 6, aspect: .75 } },
  hornbeam: { variants: [26], stand: 'taillis', ceilingM: 1000, planted: { height: 6, aspect: .85 } },
  alder: { variants: [27], stand: 'taillis', ceilingM: 1200, planted: { height: 6, aspect: .7 } },
  holm_oak: { variants: [22], stand: 'chênaie verte', ceilingM: 1600, planted: { height: 5, aspect: .9 } },
  cork_oak: { variants: [38], stand: 'chênaie verte', ceilingM: 800, planted: { height: 5, aspect: .9 } },
  birch: { variants: [21], stand: 'bétulaie', ceilingM: 2000, planted: { height: 9, aspect: .5 } },
  poplar: { variants: [4, 3], stand: 'futaie', ceilingM: 1100, heightM: [22, 34], planted: { aspect: .22 } },
  eucalyptus: { variants: [23], stand: 'futaie', ceilingM: 700, planted: { height: 9, aspect: .55 } },
  scots_pine: { variants: [28], stand: 'pinède', ceilingM: 2100, planted: { height: 14, aspect: .9 } },
  maritime_pine: { variants: [18], stand: 'pinède', ceilingM: 1100, planted: { height: 9, aspect: .55 } },
  black_pine: { variants: [35, 36], stand: 'pinède de montagne', ceilingM: 2000, planted: { height: 9, aspect: .55 } },
  spruce: { variants: [6], stand: 'pessière', ceilingM: 2200, planted: { height: 9, aspect: .55 } },
  fir: { variants: [5], stand: 'sapinière', ceilingM: 1900, planted: { height: 9, aspect: .6 } },
  larch: { variants: [24], stand: 'mélézin', planted: { height: 9, aspect: .5 } },
  aleppo_pine: { variants: [37], stand: 'pinède méditerranéenne', ceilingM: 1200, planted: { height: 5, aspect: 1 } },
  stone_pine: { variants: [17], stand: 'pinède méditerranéenne', ceilingM: 900, planted: { height: 5, aspect: 1 } },
  olive: { variants: [25], stand: 'bosquet sec', ceilingM: 900, planted: { height: 5, aspect: 1.1 } },
  carob: { variants: [22], stand: 'bosquet sec', ceilingM: 600, planted: { height: 6, aspect: 1.2 } },
  juniper: { variants: [40], stand: 'bosquet sec', planted: { height: 5, aspect: 1.15 } },
  acacia: { variants: [41], stand: 'bosquet sec', ceilingM: 1000, planted: { height: 5, aspect: .9 } },
  palm: { variants: [15], planted: { height: 8, aspect: .7 } },
  // Le têtard ne fait pas de bois : on l'étête pour le fourrage et le
  // bois de chauffe, en rang le long des fossés (`region.waterside`).
  pollard_ash: { variants: [42], planted: { height: 6, aspect: .9 } },
};

/**
 * Les essences d'un lieu hors de tout pays (`region` nulle, ou qui ne nomme
 * aucune essence que le thème connaît) : le bois mêlé de plaine tempérée sur
 * lequel le thème a été réglé. Lues comme un `region.trees`, dans l'ordre.
 */
export const DEFAULT_TREE_SPECIES = ['oak', 'beech', 'scots_pine', 'birch'];

// --- Les peuplements -----------------------------------------------------------
/**
 * Les peuplements : la structure d'un bois, pas ses silhouettes. Chacun fixe
 * la hauteur, un facteur de densité, la part de sous-bois (comptée en plus des
 * arbres, pas à leur place — un bois sans strate basse se lit comme une
 * colonnade) et la teinte. Une essence le désigne par son nom
 * (`TREE_SPECIES[mot].stand`) quand elle domine une maille de
 * `FOREST_PATCH_M`.
 *
 * `purity` est la part des arbres faits de l'essence dominante ; le reste
 * revient aux autres essences du pays, au prorata de leur rang. Une pessière
 * est presque pure, un taillis mêlé.
 */
export const FOREST_TYPES = [
  {
    // Futaie de feuillus : de grands arbres, largement espacés, sous-bois clair.
    name: 'futaie',
    minHeight: 12,
    maxHeight: 22,
    density: 0.95,
    // Une futaie entretenue est dégagée au sol : c'est même ce qui la définit.
    understory: 0.12,
    purity: 0.7,
    tint: [0.95, 1, 0.86],
  },
  {
    // Pinède : haute, sombre, dense et serrée. Les Landes, la Sologne — une
    // plantation de pin maritime ou sylvestre, pas un bois spontané.
    name: 'pinède',
    minHeight: 15,
    maxHeight: 26,
    density: 1.45,
    // Sous les résineux, l'aiguille étouffe presque tout.
    understory: 0.08,
    purity: 0.85,
    tint: [0.84, 1, 0.92],
  },
  {
    // Taillis et bosquets : bas, très denses, c'est le fourré qu'on longe.
    name: 'taillis',
    minHeight: 3.5,
    maxHeight: 7,
    density: 1.75,
    // Un taillis *est* son sous-bois : la strate basse y pèse autant que la haute.
    understory: 0.55,
    purity: 0.65,
    tint: [1, 1, 0.8],
  },
  {
    // Pinède méditerranéenne : clairsemée, sur un sol de garrigue qu'on voit
    // entre les troncs. C'est le contraire d'une pinède landaise — l'ombre y
    // est trouée, pas continue.
    name: 'pinède méditerranéenne',
    minHeight: 7,
    maxHeight: 14,
    density: 0.85,
    // La garrigue pousse sous les pins : ciste, romarin, chêne kermès.
    understory: 0.45,
    purity: 0.7,
    tint: [1.02, 0.95, 0.72],
  },
  {
    // Chênaie verte : basse, dense, sombre, feuillage persistant. Le bois
    // méditerranéen qui n'est pas une pinède.
    name: 'chênaie verte',
    minHeight: 6,
    maxHeight: 11,
    density: 1.1,
    understory: 0.3,
    purity: 0.7,
    tint: [0.95, 0.98, 0.74],
  },
  {
    // Pin noir de montagne méditerranéenne : Olympe, Apennins, sierras. Haut,
    // droit, sur un sol sec et caillouteux.
    name: 'pinède de montagne',
    minHeight: 11,
    maxHeight: 20,
    density: 1.05,
    understory: 0.2,
    purity: 0.75,
    tint: [0.88, 0.98, 0.8],
  },
  {
    // Pessière : épicéas serrés, très hauts, presque rien au sol. Son
    // uniformité *est* son identité.
    name: 'pessière',
    minHeight: 9,
    maxHeight: 18,
    density: 1.44,
    understory: 0.17,
    purity: 0.85,
    tint: [0.8, 1, 0.94],
  },
  {
    // Bétulaie : bouleaux clairs et bas, la forêt de la limite — celle du
    // nord, celle de l'altitude, celle du vent.
    name: 'bétulaie',
    minHeight: 4,
    maxHeight: 11,
    density: 1.1,
    understory: 0.35,
    purity: 0.7,
    tint: [1.02, 1.02, 0.78],
  },
  {
    // Sapinière : sapins en pente, sombres, mêlés au hêtre en moyenne montagne.
    name: 'sapinière',
    minHeight: 8,
    maxHeight: 16,
    density: 1.2,
    understory: 0.16,
    purity: 0.7,
    tint: [0.82, 0.96, 0.88],
  },
  {
    // Mélézin : le bois clair de l'étage subalpin, où l'herbe pousse entre
    // les troncs.
    name: 'mélézin',
    minHeight: 8,
    maxHeight: 16,
    density: 0.85,
    understory: 0.22,
    purity: 0.75,
    tint: [1, 1.02, 0.86],
  },
  {
    // Bosquet sec : ce qui tient debout en steppe et en désert espagnol — des
    // arbres rabougris et des buissons, très espacés. La densité basse n'est
    // pas une économie, c'est le paysage.
    name: 'bosquet sec',
    minHeight: 3,
    maxHeight: 8,
    density: 0.55,
    understory: 0.55,
    purity: 0.6,
    tint: [1.06, 0.94, 0.66],
  },
];

// --- Les cultures --------------------------------------------------------------
/**
 * Hauteur et silhouette de chaque culture. `atlas` désigne la case de
 * l'atlas, `height` la hauteur en mètres, `density` la part des tirages
 * retenus — pas égale entre cultures : une touffe ne représente pas la même
 * chose selon la plante (l'atlas dessine 26 tiges de blé par case, contre 4
 * pieds de maïs), donc la densité est baissée d'autant.
 *
 * Une culture absente n'est qu'une couleur de sol (`cropAlbedo`) : ce qui est
 * ras — labour, riz, chaume, levée — ne porte pas de touffes.
 */
export const CROP_LOOK = {
  wheat: { atlas: 'wheat', height: 0.95, spread: 0.22, density: 1, tint: [1.02, 0.94, 0.62] },
  maize: { atlas: 'maize', height: 2.4, spread: 0.15, density: 0.22, tint: [0.82, 1, 0.62] },
  sunflower: { atlas: 'sunflower', height: 1.7, spread: 0.2, density: 0.3, tint: [0.96, 0.98, 0.6] },
  // Le colza : une masse serrée et haute, la seule culture dont la fleur, et
  // non le feuillage, fait la couleur du champ.
  rapeseed: { atlas: 'rapeseed', height: 1.3, spread: 0.24, density: 0.85, tint: [1.02, 0.98, 0.56] },
};

// --- Le sol d'un pays ---------------------------------------------------------
/**
 * Ce que le pays fait à la couleur du sol, par matrice (`region.matrix`).
 *
 * ## Pourquoi des facteurs et pas des couleurs
 *
 * Un sol est peint **deux fois** : par le shader de terrain, qui en donne
 * l'albédo lointain, et par les touffes et les tiges instanciées qui poussent
 * dessus, qui en donnent le premier plan. Les deux sont déjà calés l'un sur
 * l'autre (voir l'albédo de `grass` dans `SURFACE_LOOK`), et ce calage est ce qui empêche
 * de voir un disque de couleur différente autour de l'observateur.
 *
 * Deux palettes séparées — une pour le sol, une pour les plantes — le
 * défairaient au premier pays sec. Un **facteur multiplicatif** appliqué aux
 * deux, en espace linéaire, le préserve par construction : quoi que vaille
 * l'albédo de base, le sol et ce qui y pousse bougent du même rapport.
 *
 * ## Comment les lire
 *
 * Trois facteurs, canal par canal, en espace linéaire :
 *
 * - `grass` — la prairie ;
 * - `bare` — la terre nue et le minéral non couvert ;
 * - `farmland` — les champs, sol, albédo par culture **et** tiges.
 *
 * Les matières relevées ne sont pas touchées (colonne `wash` à `null`) : une lande, un maquis
 * ou un éboulis disent déjà leur pays, les teinter une seconde fois le dirait
 * deux fois.
 *
 * ## Ce qui est vrai et ce qui est un choix
 *
 * Vrai : une herbe sèche est **plus claire** qu'une herbe verte — la
 * réflectance d'une paille tourne autour de 0,25, celle d'une herbe grasse
 * autour de 0,08. C'est pour ça que les facteurs méditerranéens dépassent
 * largement 1 : ils n'éclaircissent pas une couleur, ils changent de matière.
 * Vrai aussi : la terre noire d'Ukraine est sombre, le podzol nordique gris,
 * le karst grec presque blanc.
 *
 * Choix : l'amplitude. Elle a été réglée sans jamais voir le rendu — c'est
 * exactement le genre de valeur qu'un graphiste doit reprendre en regardant
 * (voir `docs/regions.md`). Ce qui ne se reprend pas sans y penser, c'est le
 * plafond de la colonne `farmland` : au-delà de 3,5 environ, la tige de culture
 * du premier plan sature et vire au blanc, parce que sa couleur d'instance
 * multiplie une texture déjà éclairée. Un test le vérifie. `grass` et `bare`
 * ne teintent que le sol peint : rien d'instancié ne les lit.
 *
 * Une matrice absente vaut « pas de correction » : c'est celui du bocage
 * atlantique, sur lequel tout le reste du thème a été réglé.
 */
export const SOIL_LOOK = {
  /** Lande atlantique, fjell : tourbe, basalte, herbe rase. */
  moor_heath: {
    grass: [0.92, 0.95, 1.02],
    bare: [0.78, 0.8, 0.86],
    farmland: [0.95, 0.97, 1.0],
  },
  /** Prairie humide : herbe haute et drue, d'un vert plus frais que le bocage. */
  wet_grassland: {
    grass: [0.9, 1.06, 1.02],
    bare: [0.82, 0.86, 0.88],
    farmland: [0.94, 0.98, 0.98],
  },
  /** Openfield : terre travaillée, noire, et l'herbe du bocage. */
  openfield_cropland: {
    grass: [1.02, 1.0, 0.94],
    bare: [0.8, 0.74, 0.66],
    farmland: [0.95, 0.9, 0.82],
  },
  /**
   * Grande culture sèche du Midi : le chaume et l'herbe grillée font un fond
   * paille (≈ [0,50 ; 0,36 ; 0,14] d'albédo, le rouge au-dessus du vert) de
   * mai à novembre, d'après les vues de Street View en Sicile ; seuls vignes,
   * vergers et broussaille y restent verts. Des plaques d'herbe vert-jaune le
   * cassent, piquetées de buissons et d'arbres isolés.
   */
  dry_cropland: {
    grass: [9.804, 2.667, 8.235],
    bare: [1.15, 1.0, 0.82],
    farmland: [1.15, 1.05, 0.85],
    // Plaques d'une seconde couleur sur l'herbe, en albédo absolu.
    grassPatch: { albedo: [0.19, 0.24, 0.05], strength: 0.35 },
    // Arbustes semés dans le trou (densité de `SURFACE_LOOK.bushes`) et leur
    // essence : la charrue en laisse peu, moins qu'à la pâture.
    gapBushes: 0.06,
    gapBush: 'thornyScrub',
    // Arbres isolés dans le trou (`furniture/gapTrees.js`), par hectare.
    scatteredTreesPerHa: 1,
  },
  /**
   * Pâture sèche : herbe rase grillée, plus grise que le chaume voisin,
   * rongée jusqu'au calcaire qui affleure en plaques, buissons persistants.
   */
  dry_pasture: {
    grass: [8.627, 2.444, 8.235],
    bare: [1.4, 1.25, 1.0],
    farmland: [1.2, 1.08, 0.88],
    grassPatch: { albedo: [0.27, 0.26, 0.21], strength: 0.45 },
    gapBushes: 0.18,
    gapBush: 'thornyScrub',
    scatteredTreesPerHa: 1.5,
  },
  /** Taïga : podzol gris, granite, prairie froide. */
  boreal_taiga: {
    grass: [0.9, 0.96, 0.98],
    bare: [0.85, 0.86, 0.9],
    farmland: [0.92, 0.94, 0.95],
  },
  /** Provence, Grèce, Italie : le pré est jaune huit mois sur douze. */
  garrigue: {
    grass: [2.2, 1.35, 2.6],
    bare: [1.5, 1.25, 0.95],
    farmland: [1.25, 1.1, 0.85],
  },
  /**
   * Garrigue à palmier nain : le calcaire pâle affleure entre les touffes,
   * l'herbe est celle d'une garrigue, les arbustes ceux du pays.
   */
  palm_garrigue: {
    grass: [2.2, 1.35, 2.6],
    bare: [1.5, 1.25, 0.95],
    farmland: [1.25, 1.1, 0.85],
    gapBushes: 0.2,
    gapBush: 'palmGarrigue',
    // La broussaille relevée par la carte est la même garrigue.
    coverBush: { scrub: 'palmGarrigue' },
    scatteredTreesPerHa: 0.5,
  },
  /** Matorral, maquis d'arrière-pays : la même chose de moitié. */
  dry_scrub: {
    grass: [1.6, 1.2, 1.8],
    bare: [1.3, 1.15, 0.95],
    farmland: [1.12, 1.05, 0.92],
  },
  /**
   * Maquis fermé : les clairières restent vertes plus longtemps qu'en
   * garrigue, et des chênes verts percent le couvert.
   */
  macchia: {
    grass: [1.6, 1.2, 1.8],
    bare: [1.3, 1.15, 0.95],
    farmland: [1.12, 1.05, 0.92],
    scatteredTreesPerHa: 3,
  },
  /**
   * Terrasses : herbe vert olive entre les murets, plaques sèches, karst pâle,
   * et les oliviers des planches — plus serrés qu'en grande culture.
   */
  terraced_slope: {
    grass: [2.75, 1.55, 2.65],
    bare: [1.45, 1.35, 1.2],
    farmland: [1.15, 1.08, 0.95],
    grassPatch: { albedo: [0.26, 0.22, 0.1], strength: 0.35 },
    gapBushes: 0.2,
    gapBush: 'thornyScrub',
    scatteredTreesPerHa: 3,
  },
  /** Èbre, Castille, Murcie : la steppe. */
  dry_steppe: {
    grass: [2.8, 1.5, 3.2],
    bare: [1.7, 1.4, 1.0],
    farmland: [1.35, 1.15, 0.8],
  },
  /** Tabernas, Bardenas : plus d'herbe verte du tout. */
  desert_stone: {
    grass: [3.0, 1.55, 3.4],
    bare: [1.85, 1.5, 1.05],
    farmland: [1.4, 1.18, 0.8],
  },
  /** Alpage : pelouse rase jaune-vert, roche claire. */
  alpine_pasture: {
    grass: [1.35, 1.1, 1.5],
    bare: [1.3, 1.3, 1.35],
  },
  /** Roche nue, névé et moraine. */
  bare_rock: {
    grass: [1.2, 1.15, 1.3],
    bare: [2.2, 2.3, 2.5],
  },
  /** Erg : le sable ne se lave pas autrement que le reg. */
  desert_sand: {
    grass: [3.0, 1.55, 3.4],
    bare: [1.85, 1.5, 1.05],
    farmland: [1.4, 1.18, 0.8],
  },
};

// --- La pierre d'un pays ------------------------------------------------------
/**
 * Ce que la géologie fait à la couleur de la pierre, par `region.stone`.
 *
 * Deux choses la montrent, et elles doivent s'accorder : les matières minérales
 * du sol (celles que `SURFACE_LOOK` marque `stone`), que les fortes pentes et
 * les falaises reprennent, et ce qui est **bâti** dedans ou posé dessus —
 * muret de pierre sèche, mur de soutènement, paroi de déblai, rochers, église, château. Un causse blanc dont les
 * murets seraient gris se lirait comme deux pays superposés.
 *
 * ## Des facteurs, pas des couleurs
 *
 * Même raison que `SOIL_LOOK` : ces lectures partent de bases différentes —
 * deux albédos de matière, deux tons de nuancier — et une palette par géologie les ferait diverger. Un facteur
 * multiplicatif, en espace linéaire, les fait toutes bouger du même rapport.
 *
 * Le **calcaire est la référence** et n'a pas d'entrée : c'est sur lui que les
 * valeurs de base ont été réglées. Une géologie absente vaut « pas de
 * correction ».
 *
 * ## Comment elles ont été choisies
 *
 * Chaque ligne vise une couleur de roche mouillée de lumière du jour, et le
 * facteur en est déduit par division. La base étant beige (la matière `rock`),
 * un gris **neutre** demande un facteur qui monte vers le bleu : c'est pourquoi
 * le granit n'est pas [0,9 0,9 0,9]. Le plafond utile est 1,6 : au-delà, une
 * dalle claire part au blanc avant que la lumière rasante ne la modèle.
 *
 * Deux valeurs sont volontairement moins sombres que la réalité — un basalte
 * réel réfléchit autour de 0,12, un schiste guère plus. Prises au pied de la
 * lettre, elles rendent un muret presque noir, qui ne se lit plus comme un
 * ouvrage mais comme une ombre.
 */
export const STONE_LOOK = {
  /** Craie : le blanc le plus froid du lot, Champagne, Artois, Kent. */
  chalk: [1.19, 1.28, 1.39],
  /** Gypse : blanc à peine rosé, Bardenas, Monegros, Tabernas. */
  gypsum: [1.22, 1.25, 1.29],
  /** Granit : gris moyen à peine chaud — Bretagne, Massif central, Gredos. */
  granite: [0.74, 0.73, 0.74],
  /** Schiste : gris bleuté sombre, Ardenne, Cévennes, Alpujarra. */
  schist: [0.52, 0.57, 0.68],
  /** Basalte : la roche la plus sombre, Auvergne, Aubrac. */
  basalt: [0.27, 0.28, 0.31],
  /** Grès : ocre rouge, Vosges, Fontainebleau, Somontano. */
  sandstone: [1.0, 0.74, 0.6],
  /** Argile et marne : brun ocre, terres lourdes du nord et des campiñas. */
  clay: [0.92, 0.82, 0.68],
  /** Alluvions : galets et graves, gris beige clair. */
  alluvium: [0.97, 1.0, 1.02],
  /** Latérite : rouge brique des sols tropicaux ferrugineux. */
  laterite: [0.81, 0.44, 0.32],
  /** Lœss : limon éolien jaune pâle, bassins d'Europe centrale. */
  loess: [1.03, 0.97, 0.81],
};

// --- Les matières du sol ------------------------------------------------------
/**
 * **Toutes** les matières du sol, sur un pied d'égalité, et c'est tout ce
 * qu'une matière est : une couleur, un champ de grain, et ce qu'elle laisse
 * pousser.
 *
 * Il y avait deux catégories, et la différence était un accident d'histoire.
 * Quatre « matières » vivaient dans les canaux d'une carte de poids parce que
 * chacune avait sa texture dessinée (herbe, limon, litière) ; neuf
 * « couvertures » vivaient dans un identifiant et n'avaient qu'une teinte,
 * empruntant la texture d'une matière. Une plage avait donc le grain d'un
 * labour, et la teinte était le seul levier restant pour l'en distinguer —
 * alors que ce n'est pas la teinte qui les sépare. Les textures ont fini par
 * disparaître entièrement : une surface est une couleur, et plus rien ne
 * justifiait la hiérarchie. Il n'y a plus qu'une liste, et on y ajoute une
 * matière en ajoutant une ligne.
 *
 * - `albedo` : la couleur, en linéaire. C'est la seule chose qui se lise encore
 *   à cent mètres, donc la seule qui compte vraiment ;
 * - `stone` : vrai si la matière est la roche du socle, donc teintée par la
 *   géologie du pays (`STONE_LOOK`). C'est un second axe, indépendant du
 *   lavage : un éboulis ne jaunit pas parce qu'il fait sec, il est gris ou ocre
 *   parce que la roche l'est ;
 * - `wash` : quel lavage de pays s'applique (`SOIL_LOOK`), ou `null`. Une
 *   lande, un maquis, un éboulis disent déjà leur pays ; les teinter une
 *   seconde fois le dirait deux fois ;
 * - `follows` : la matière dont elle reprend le lavage par écart, pas par
 *   facteur — le facteur d'un pays sec, réglé pour jaunir un vert sombre,
 *   rendrait un vert clair lavande ou rose ;
 * - `bushes` est une densité
 *   d'arbustes semés hors des bois par `vegetationLayer` — c'est ce qui fait
 *   exister un maquis, ni prairie ni forêt mais un fourré bas ;
 * - `standingWater` : part du sol sous l'eau, de 0 à 1 — les flaques d'un
 *   marais ou d'une vasière, découpées par le shader de terrain et relues côté
 *   CPU par `poolShareAt` (`groundClassMap.js`) : les arbustes s'en
 *   écartent au lieu de sortir de l'eau, et la bordent en plus haut et plus
 *   dense sur les derniers mètres avant la flaque (`poolEdgeGain`).
 * - `reedBelt` : force, de 0 à 1, de la roselière peinte autour de ces flaques
 *   (`terrain.reedBelt`) et semée de cannes (`caneClump`). Absente : aucune.
 * - `macro` : multiplicateur de l'amplitude de la variation macro du terrain
 *   (`terrainMaterial`), défaut 1 — un stade tondu n'est pas aussi marbré
 *   qu'une tourbière ; `macroNear` : plancher de sa rampe de distance, défaut
 *   0 (la variation ne monte qu'avec l'éloignement). Sans lui, l'amplitude est
 *   quasi nulle à cent mètres.
 * - `grainCellM`, `grainAmplitudeM` : taille et hauteur du grain low poly du
 *   sol (`terrain/lowPolyGrain.js`), en mètres. Absents, la matière prend le
 *   réglage de repli (`LOW_POLY_GRAIN_DEFAULTS`, taillé pour une paroi
 *   rocheuse) — c'est le cas de tout ce qui n'est pas listé ici. Sur `rock` uniquement, `grain: { cellM,
 *   amplitudeM }` porte un second réglage : celui qu'une forte pente impose
 *   (`uRockGrain`) à toute matière sur une paroi, là où la carte du sol,
 *   plane, ne peut rien dire d'une verticale.
 *
 * - `trodden: 'self'` : un chemin y montre la même matière, éclaircie (`tread`
 *   du profil). Absent, il y montre la terre nue (`bare`) : le passage arrache
 *   ce qui couvre le sol.
 *
 * Un champ absent vaut le neutre : la table ne décrit que les écarts. Une
 * matière peinte de la bonne couleur mais couverte d'une prairie de quatre-
 * vingts centimètres reste une prairie, d'où la strate basse ici et pas ailleurs.
 */
export const SURFACE_LOOK = {
  // --- Le végétal ordinaire -------------------------------------------------
  grass: { albedo: [0.051, 0.135, 0.017], wash: 'grass', grainCellM: 4, grainAmplitudeM: 1.4 },
  // Un sol de forêt est une litière mêlée de mousse : entre le vert sombre et
  // le brun, jamais l'un des deux. Il ne se voit que d'un observateur en forêt
  // (ailleurs, c'est le couvert). Le pays ne le lave pas — une hêtraie se
  // ressemble d'un bout à l'autre. `turned` : la litière d'une saison où les
  // feuilles tombent, prise à proportion des essences qui virent.
  wood: {
    albedo: [0.06, 0.072, 0.012],
    wash: null,
    // Racines, souches, monticules de feuilles : un sol de forêt n'est jamais
    // plan. Cellule courte, amplitude modeste — c'est un désordre de détail,
    // pas le modelé d'un pré alpin.
    grainCellM: 2,
    grainAmplitudeM: 0.22,
    // Le couvert ferme le sol : partout, sauf autour d'un observateur en forêt
    // où il ne prend qu'entre `nearM` et `farM` — rampe par défaut, que le
    // compositeur remplace par celle où le sous-étage s'éteint. Sa couleur est
    // celle des feuillages éclairés, relevée sur les houppes rendues. `share` : la part du sol que ce couvert ferme vu de
    // loin. Toute matière qui porte des buissons déclare le sien ; la rampe,
    // `lift` et celle du relèvement (`riseNearM`, `riseFarM`) sont ceux-ci. Au
    // loin, le couvert monte de `riseM`, bosselé de `lumpM` par touffes de
    // `lumpCellM`, et les arbres y sont plantés de `sinkM` — voir
    // terrain/canopyRise.js. Ces trois cotes valent pour un peuplement de
    // `heightM` de haut et de densité 1 ; un bois plus bas ou plus clair
    // s'abaisse et se troue d'autant (`setCanopyStand`).
    canopy: {
      albedo: [0.08, 0.2, 0.05], share: 1, nearM: 150, farM: 250, lift: 0.2,
      riseM: 5, lumpM: 7, lumpCellM: 18, sinkM: 4, riseNearM: 260, riseFarM: 560, heightM: 17,
    },
  },
  farmland: { albedo: [0.22, 0.13, 0.06], wash: 'farmland', grainCellM: 4, grainAmplitudeM: 1.4 },
  // Lotissement : pelouses tondues et allées, plus claires et plus franchement
  // vertes qu'une prairie de rase campagne — l'entretien, pas l'herbe elle-même.
  // Un aplat, pas un terrain qui varie.
  // Pas de grain : le bâti lit une altitude sans bosse, et une bosse de
  // plus d'un mètre enterrerait les ouvertures du rez-de-chaussée.
  settled: { albedo: [0.12, 0.205, 0.08], follows: 'grass', macro: 0.3, grainCellM: 6, grainAmplitudeM: 0 },

  // --- Les couvertures végétales --------------------------------------------
  // Bruyère et molinie sèche : vert olive terne, la couleur d'un moor. Rase, dense,
  // et elle ne porte quasiment pas d'arbre.
  heath: {
    // Vert olive sourd, le vert dominant : bruyère hors floraison, molinie et
    // fougère mêlées, la teinte d'une lande dix mois sur douze. Plus terne
    // qu'un pré, jamais brune : une lande brune se lit comme un labour.
    albedo: [0.108, 0.128, 0.036],
    // La bruyère en fleur : des nappes mauves sur le fond vert, jamais un
    // mélange — c'est le mélange qui donne un brun.
    patch: { albedo: [0.16, 0.075, 0.125], strength: 0.75 },

    wash: null,
    bushes: 0.3,
    // Le buisson d'une lande, nommé : voir TREE_ESSENCES.
    bush: 'moorland',
    // Le tapis d'une lande est marbré fort, et ça doit se voir à portée
    // d'observation, pas seulement à l'horizon.
    macro: 2,
    macroNear: 0.35,
    // Petites touffes de bruyère serrées, pas les vagues d'une paroi.
    grainCellM: 1.4,
    grainAmplitudeM: 0.18,
  },
  // Maquis et garrigue : olive poussiéreux, jamais le vert d'un pré. Peu
  // d'herbe, beaucoup d'arbustes — l'inverse exact d'une prairie.
  scrub: {
    // Kaki clair : rouge et vert proches, beaucoup plus clair qu'une lande —
    // c'est le sol pierreux du maquis qui affleure entre les buissons.
    albedo: [0.235, 0.195, 0.08],

    wash: null,
    bushes: 0.9,
    // Le buisson épineux d'un maquis, distinct de celui d'une lande.
    bush: 'thornyScrub',
    // Plus de vide que de feuille : le couvert ne ferme qu'un tiers du sol.
    // Sa couleur est celle du buisson épineux, ombre propre comprise.
    canopy: { albedo: [0.066, 0.12, 0.027], share: 0.35 },
    macro: 1.8,
    macroNear: 0.35,
    // Touffes un peu plus larges que la lande, buissons épineux compris.
    grainCellM: 1.8,
    grainAmplitudeM: 0.24,
  },
  // Maquis fermé (macchia) : un couvert d'arbustes de deux à trois mètres,
  // sombre et persistant, où l'on ne passe pas. Le sol qu'on aperçoit entre
  // les amas est une litière brun-rouge ; de loin, c'est le couvert qu'on voit.
  maquis: {
    // Vert olive : le couvert bas — ciste, bruyère arborescente — qui ferme le
    // sol entre les amas, la couleur même de leurs feuillages.
    albedo: [0.105, 0.12, 0.025],
    patch: { albedo: [0.078, 0.098, 0.022], strength: 0.5 },
    wash: null,
    // Le couvert se lit par le sol et sa masse au loin ; les amas ne sont que
    // des accents, moins nombreux que sur un versant de terrasses.
    bushes: 0.2,
    bush: 'macchia',
    canopy: { albedo: [0.08, 0.165, 0.03], share: 0.85 },
    macro: 1.6,
    macroNear: 0.35,
    // Touffes jointives : la bosse d'un couvert, pas celle d'un pré.
    grainCellM: 3,
    grainAmplitudeM: 0.45,
  },
  // Marais, tourbière, roselière : une prairie humide, de l'eau entre les
  // touffes et des roseaux autour.
  wetland: {
    // Le vert d'un pré, plus frais et plus froid : une herbe gorgée d'eau.
    // Un olive brun s'y lisait comme de la vase. La mouillure de
    // `terrain.dampGround` l'assombrit, et son reflet fait le reste.
    albedo: [0.07, 0.175, 0.06],
    wash: null,
    bushes: 0.08,
    standingWater: 0.3,
    // Bande de roseaux autour des flaques (`terrain.reedBelt`), de 0 à 1.
    reedBelt: 0.85,
    // Touffes de jonc, sur la part qui n'est pas déjà de l'eau.
    grainCellM: 1.6,
    grainAmplitudeM: 0.16,
  },
  // Pré salé : salicorne et obione, gris-vert, ras. Les chenaux de marée y
  // laissent de l'eau.
  saltmarsh: {
    // Gris froid : le vert n'y descend jamais sous le rouge, à la différence
    // d'une lande ou d'une vasière, chaudes l'une comme l'autre.
    albedo: [0.118, 0.148, 0.17],
    wash: null,
    bushes: 0.12,
    standingWater: 0.15,
    // Salicorne et obione, rases : un grain discret.
    grainCellM: 1.5,
    grainAmplitudeM: 0.14,
  },
  // Pelouse d'altitude et toundra : vert jaune, rase et continue.
  alpine: {
    albedo: [0.205, 0.254, 0.107],
   
    wash: null,
    bushes: 0.04,
    // Les colinettes d'un pré alpin : une échelle bien plus large que le
    // grain d'une lande, avec une amplitude qui reste modérée.
    grainCellM: 9,
    grainAmplitudeM: 0.6,
  },

  // --- Le minéral -----------------------------------------------------------
  // Vasière : estran, fond d'étang asséché. Nappe claire et chaude, quasi
  // désaturée (rouge ≥ 1,25 × bleu) — c'est ce qui la distingue d'un pré salé,
  // froid sur le même registre de gris. Rien n'y pousse, l'eau y reste en
  // flaques.
  mud: {
    trodden: 'self',
    albedo: [0.155, 0.147, 0.097],
    wash: null,
    bushes: 0,
    standingWater: 0.35,
    macro: 1.6,
    macroNear: 0.35,
    // Vasière : quasi plane, juste assez de grain pour ne pas être un billard.
    grainCellM: 3.5,
    grainAmplitudeM: 0.08,
  },
  // Sol nu industriel ou en friche : terreux, plus saturé qu'un simple gris.
  bare: { albedo: [0.25, 0.21, 0.14], wash: 'bare', trodden: 'self', grainCellM: 3, grainAmplitudeM: 0.12 },
  // L'éboulis et la dalle sont deux paysages : une pente de cailloux qui bouge,
  // un plateau de pierre. Les confondre était le défaut du gris unique.
  scree: {
    trodden: 'self',
    albedo: [0.323, 0.292, 0.254],
    wash: null,
    stone: true,
    bushes: 0,
    macro: 2.2,
    // Un jumelage de blocs, cellule courte et amplitude marquée.
    grainCellM: 2.2,
    grainAmplitudeM: 0.35,
  },
  rock: {
    trodden: 'self',
    albedo: [0.371, 0.332, 0.27],
    wash: null,
    stone: true,
    grain: { cellM: 6, amplitudeM: 1.4 },
    bushes: 0.02,
    // La dalle : des blocs plus larges que l'éboulis, moins chaotiques.
    grainCellM: 4.5,
    grainAmplitudeM: 0.3,
  },
  // Glacier et névé : blanc bleuté, et rien n'y pousse.
  ice: {
    trodden: 'self',
    albedo: [0.6, 0.66, 0.72],
    wash: null,
    bushes: 0,
    // Un léger modelé, pas le poli d'un billard.
    grainCellM: 6,
    grainAmplitudeM: 0.12,
  },
  sand: {
    trodden: 'self',
    albedo: [0.624, 0.539, 0.361],

    wash: null,
    bushes: 0.05,
    // L'oyat d'une dune, jamais le buisson d'une lande ou d'un maquis.
    bush: 'marram',
    // L'ondulation d'une dune : grande échelle, amplitude franche.
    grainCellM: 5,
    grainAmplitudeM: 0.35,
  },

  // --- Les deux matières à part ---------------------------------------------
  // Le revêtement urbain lit `townStyle.pavementTone` ; cet albédo sert de repli.
  pavement: {
    albedo: srgb('#adaca5'),

    wash: 'pavement',
    bushes: 0,
    macro: 0.3,
    // Le sol de la ville est plan, pour la même raison que `settled`.
    grainCellM: 6,
    grainAmplitudeM: 0,
  },
  // L'eau, et c'est la seule matière que le shader traite à part : elle ne se
  // mélange pas aux autres, elle les remplace, et ce qui la fait lire est son
  // reflet (`waterSheen`), pas son albédo — presque noir. Rien n'y pousse, et
  // ce n'est pas un réglage d'aspect : une touffe sortant de la Seine se
  // verrait de loin.
  water: {
    albedo: [0.021, 0.045, 0.06],
   
    wash: null,
    bushes: 0,
  },
};

// --- Les bourgs ----------------------------------------------------------------
/** L'immeuble de rapport parisien : cotes en mètres, lues par `layers/cityBlock.js`. */
const PARIS_BLOCK = {
  minHeightM: 10,
  maxHeightM: 38,
  /** Teinte du terrasson, presque plat sous le ciel ; le brisis garde celle de la palette. */
  capColor: '#929aa1',
  /** Mitrons de terre cuite. */
  potColor: '#b5714f',
  railColor: '#454a50',
  /** Porte cochère de bois peint. */
  doorColor: '#4d5a50',
  mansard: { lowerM: 3, insetM: 0.95, capM: 0.9, capInsetM: 2.6 },
  cornice: { heightM: 0.45, outM: 0.45, shade: 1.07 },
  balcony: { outM: 0.5, slabM: 0.18, railM: 1, barM: 0.5, barWidthM: 0.07, minLengthM: 6, detailRadiusM: 110 },
  dormer: { widthM: 1.25, heightM: 1.75, sillM: 0.35, setbackM: 0.1 },
  stack: { lengthM: 2.6, thicknessM: 0.55, riseM: 1.5, potM: 0.45, share: 0.75, sinkM: 1.6 },
};

/**
 * Les palettes de bâti, une par clé de `region.building` : le dossier d'un pays
 * nomme la sienne, et elle s'applique telle quelle à tout le bâti du pays.
 *
 * Une palette, c'est un ton de mur, un ton de toit, un ton de volet et de
 * porte — un seul de chaque. La seule variation d'une maison à l'autre est la
 * modulation de clarté de `buildingStyleAt`, et la nuance de façade : celle du
 * thème, ou la gamme propre à la palette (`tints`) dans un pays de crépi peint. Le volet est le seul endroit du
 * bâti où une vraie couleur est admise : le mur et le toit sont donnés par la
 * carrière et la tuilerie du coin.
 *
 * `roofShapes` liste les formes admises (deux ou trois) ; la taille du
 * bâtiment tranche avant le tirage (`roofShapeFor`). `pitch` remplace la pente
 * par défaut, et c'est la couverture qui la décide : la tuile canal glisse
 * au-delà de 0,42, l'ardoise se pose raide, la lauze pèse sur la charpente,
 * le chaume ne pardonne pas la flaque, et le toit-terrasse n'a pas de pluie à
 * évacuer.
 *
 * `block` décrit l'immeuble de grande ville du pays (`layers/cityBlock.js`) :
 * comble à la Mansart, corniche, balcons filants, lucarnes et souches. Sans
 * lui, un bâtiment haut reste en terrasse.
 *
 * La clé est `<mur>_<couverture>`, dans le vocabulaire de `regions/`.
 */
export const TOWN_PALETTES = {
  light_stone_flat_tile: { wall: '#e6ddc9', roof: '#b0654a', shutter: '#93a6ab', roofShapes: ['gable', 'hip'] },
  light_stone_curved_tile: { wall: '#e6ddc9', roof: '#c07b4c', shutter: '#93a6ab', roofShapes: ['gable', 'hip', 'flat'], pitch: 0.42 },
  light_stone_slate: { wall: '#e6ddc9', roof: '#5b626b', shutter: '#93a6ab', roofShapes: ['gable', 'pyramid', 'hip'], pitch: 0.75 },
  // Pierre de taille et zinc : l'immeuble de rapport porte son comble brisé.
  light_stone_zinc: { wall: '#e4d8be', roof: '#838a8f', shutter: '#c9c6bd', roofShapes: ['flat', 'hip', 'gable'], pitch: 0.45, block: PARIS_BLOCK },
  light_stone_stone_slab: { wall: '#e6ddc9', roof: '#77726a', shutter: '#93a6ab', roofShapes: ['gable', 'hip'], pitch: 0.6 },
  light_stone_thatch: { wall: '#e6ddc9', roof: '#b89a5c', shutter: '#93a6ab', roofShapes: ['gable', 'hip'], pitch: 0.85 },
  // Moellon clair et toit presque plat des plateaux secs.
  light_stone_terrace: { wall: '#ddd4c1', roof: '#b06a44', shutter: '#3d6b86', roofShapes: ['flat', 'flat', 'gable'], pitch: 0.45 },
  dark_stone_flat_tile: { wall: '#b4ada3', roof: '#b0654a', shutter: '#3f5a78', roofShapes: ['gable', 'hip'] },
  dark_stone_curved_tile: { wall: '#b4ada3', roof: '#c07b4c', shutter: '#3f5a78', roofShapes: ['gable', 'hip', 'flat'], pitch: 0.42 },
  dark_stone_slate: { wall: '#b4ada3', roof: '#5b626b', shutter: '#3f5a78', roofShapes: ['gable', 'pyramid', 'hip'], pitch: 0.75 },
  dark_stone_stone_slab: { wall: '#b4ada3', roof: '#77726a', shutter: '#3f5a78', roofShapes: ['gable', 'hip'], pitch: 0.6 },
  // Pierre de lave et toit plat blanchi des îles volcaniques (dammuso).
  dark_stone_terrace: { wall: '#b4ada3', roof: '#ebe8df', shutter: '#3d6a78', roofShapes: ['flat', 'flat', 'gable'], pitch: 0.25 },
  granite_flat_tile: { wall: '#bdbcb8', roof: '#b0654a', shutter: '#3f5a78', roofShapes: ['gable', 'hip'] },
  granite_curved_tile: { wall: '#bdbcb8', roof: '#c07b4c', shutter: '#3f5a78', roofShapes: ['gable', 'hip', 'flat'], pitch: 0.42 },
  granite_slate: { wall: '#bdbcb8', roof: '#6a6f78', shutter: '#3f5a78', roofShapes: ['gable', 'pyramid'], pitch: 0.75 },
  granite_stone_slab: { wall: '#bdbcb8', roof: '#77726a', shutter: '#3f5a78', roofShapes: ['gable', 'hip'], pitch: 0.6 },
  red_brick_flat_tile: { wall: '#b86a52', roof: '#8d5f4c', shutter: '#415c48', roofShapes: ['gable', 'hip'], pitch: 0.7 },
  red_brick_slate: { wall: '#b86a52', roof: '#5b626b', shutter: '#415c48', roofShapes: ['gable', 'pyramid', 'hip'], pitch: 0.75 },
  red_brick_thatch: { wall: '#b86a52', roof: '#b89a5c', shutter: '#415c48', roofShapes: ['gable', 'hip'], pitch: 0.85 },
  // Pannes des Pays-Bas et de Flandre : le ton de la tuile canal, posé raide.
  red_brick_curved_tile: { wall: '#b86a52', roof: '#c07b4c', shutter: '#415c48', roofShapes: ['gable', 'gable', 'hip'], pitch: 0.8 },
  pale_brick_flat_tile: { wall: '#d4b08f', roof: '#6a4a3e', shutter: '#4a5f4a', roofShapes: ['gable', 'hip'], pitch: 0.85 },
  pale_brick_curved_tile: { wall: '#d4b08f', roof: '#c07b4c', shutter: '#4a5f4a', roofShapes: ['gable', 'hip', 'flat'], pitch: 0.42 },
  half_timber_flat_tile: { wall: '#efe6d4', roof: '#8a5a49', shutter: '#8e4034', roofShapes: ['gable', 'gable', 'hip'], pitch: 0.8 },
  half_timber_curved_tile: { wall: '#efe6d4', roof: '#c07b4c', shutter: '#8e4034', roofShapes: ['gable', 'hip', 'flat'], pitch: 0.42 },
  // Colombage et crépi sous ardoise (Sauerland, Harz, Moselle, Eifel) : la maison
  // de la tuile plate, le ton des palettes d'ardoise.
  half_timber_slate: { wall: '#efe6d4', roof: '#5b626b', shutter: '#8e4034', roofShapes: ['gable', 'gable', 'hip'], pitch: 0.8 },
  whitewash_curved_tile: { wall: '#eeeae0', roof: '#a9713f', shutter: '#9fb2b6', roofShapes: ['gable', 'flat'], pitch: 0.42 },
  whitewash_slate: { wall: '#eeeae0', roof: '#5b626b', shutter: '#9fb2b6', roofShapes: ['gable', 'pyramid', 'hip'], pitch: 0.75 },
  // Badigeon andalou : le seul endroit d'Europe où le mur est plus clair que le ciel.
  whitewash_terrace: { wall: '#f4f2ea', roof: '#c07a4e', shutter: '#3f6f8e', roofShapes: ['flat', 'gable'], pitch: 0.25 },
  // Crépi du Midi méditerranéen : une rue y alterne ocre, miel, rose passé et
  // terre cuite (`tints`, facteurs RVB linéaires sur le mur, à la place de
  // `facadeTints`), et les persiennes y sont vertes.
  rendered_curved_tile: {
    wall: '#e8cfa8', roof: '#c07b4c', shutter: '#5f7a5a', roofShapes: ['gable', 'hip', 'flat'], pitch: 0.42,
    tints: [[1, 1, 1], [1.12, 1.0, 0.76], [1.1, 1.06, 0.68], [1.13, 0.9, 0.86], [1.1, 0.84, 0.7], [1.15, 1.12, 1.06]],
  },
  // Tuile plate en queue de castor, posée raide, des bourgs d'Europe centrale.
  rendered_flat_tile: { wall: '#e8cfa8', roof: '#a85d45', shutter: '#7d8fae', roofShapes: ['gable', 'gable', 'hip'], pitch: 0.85 },
  rendered_thatch: { wall: '#e8cfa8', roof: '#b89a5c', shutter: '#7d8fae', roofShapes: ['gable', 'hip'], pitch: 0.85 },
  rendered_slate: { wall: '#e8cfa8', roof: '#5b626b', shutter: '#7d8fae', roofShapes: ['gable', 'gable', 'hip'], pitch: 0.85 },
  // Bois gris de vieillissement plutôt que goudronné : le goudron sort de la
  // plage claire du nuancier (voir l'en-tête de `townStyle`).
  timber_stone_slab: { wall: '#bb9d74', roof: '#77726a', shutter: '#e0d8c6', roofShapes: ['gable', 'hip'], pitch: 0.6 },
  // Pisé de Castille, monté avec la terre du champ voisin.
  adobe_curved_tile: { wall: '#c9a876', roof: '#a9754c', shutter: '#4a6b6a', roofShapes: ['gable', 'hip'], pitch: 0.42 },
  // Béton enduit ou laissé brut des immeubles du Sud, à toit-terrasse.
  concrete_terrace: { wall: '#cdc8be', roof: '#a9a39a', shutter: '#6f7f86', roofShapes: ['flat', 'flat', 'gable'], pitch: 0.3 },
};

/** Couronnement d'un château `crenellated`, repris par le clocher du même nom. */
const CASTLE_CROWN = {
  thicknessM: 0.6, overhangM: 0.45, parapetM: 1.1, merlonM: 0.9, gapM: 0.6, merlonHeightM: 0.8,
  corbelM: 0.9, corbelSpacingM: 1.5, shade: '#8a7656',
};

/**
 * Le clocher d'un pays (`region.belfry`), surcharge de l'église de
 * `BUILDING_PERSONALITIES` : mur, toit et tour. `spire` n'y est pas, c'est
 * l'église par défaut. `form` dit la tour : `spire`, une flèche ; `campanile`,
 * une tour carrée à corniche sous un toit bas ; `crenellated`, une tour carrée
 * sans toit, couronnée (`crown`) comme le château `crenellated` de
 * `FORTRESSES`. `crossingDome` pose une coupole
 * sur tambour au sommet du clocher des églises d'au moins `minLengthM` de
 * long : la chapelle de quartier n'en a pas. La majolique verte des coupoles siciliennes
 * et calabraises est la seule couleur franche du bâti religieux.
 */
export const BELFRIES = {
  campanile: {
    wall: '#e2cfa6', roof: '#b8704a',
    spire: { wall: '#e2cfa6', roof: '#b8704a', form: 'campanile' },
  },
  dome: {
    wall: '#e2cfa6', roof: '#b8704a',
    spire: { wall: '#e2cfa6', roof: '#b8704a', form: 'campanile' },
    crossingDome: { color: '#5f8d84', drum: '#e2cfa6', minLengthM: 20 },
  },
  crenellated: {
    wall: '#e2cfa6', roof: '#b8704a',
    spire: { wall: '#e2cfa6', roof: '#b8704a', form: 'crenellated', crown: CASTLE_CROWN },
  },
  // Mur de calcaire clair, cloches de bronze sur jougs de bois.
  bellgable: {
    wall: '#e2cfa6', roof: '#b8704a',
    spire: { wall: '#e2cfa6', roof: '#b8704a', form: 'bellgable', bell: '#4f5a44', yoke: '#5a3b28' },
  },
  // Tour blanchie sous un bulbe de cuivre vert-de-gris.
  bulb: {
    wall: '#eeeae0', roof: '#b8704a',
    spire: { wall: '#eeeae0', roof: '#5f8d84', form: 'bulb' },
  },
};

/** Pans de bois d'un mur à colombage : teinte, largeur des pièces, saillie sous l'encadrement des baies. */
export const TIMBER_FRAME = Object.freeze({ color: '#4e3a2b', beamM: 0.14, liftM: 0.02 });

/**
 * Les dépendances de montagne d'un pays (`region.barns`) : `wall` le bois des
 * murs, sans baies. La grange pose ses murs sur une étable de pierre `base`
 * haute de `baseM` (moins de la moitié du mur au plus) ; le raccard sur des pilotis `stilt` de `stiltM`.
 * Le toit reste celui du pays.
 */
export const BARNS = {
  grange: { wall: '#6b4a32', base: '#a49c8e', baseM: 2.3 },
  raccard: { wall: '#4e3523', stilt: '#8f877b', stiltM: 1.1 },
};

/**
 * Le château et l'enceinte d'un pays (`region.fortress`), surcharges du
 * château et du rempart de `BUILDING_PERSONALITIES` ; `keep` n'y est pas, c'est
 * le château par défaut. `crown` couronne le haut des murs : un parapet de
 * `thicknessM` qui déborde de `overhangM` sur des consoles (`corbelM` de haut,
 * tous les `corbelSpacingM`) — le mâchicoulis —, puis des merlons de `merlonM`
 * séparés de `gapM`. `shade` est la pierre à l'ombre des consoles. Les tours
 * `square` sont des tours carrées couronnées comme le mur, sans toit.
 */
export const FORTRESSES = {
  // Calcaire doré des forteresses normandes, souabes et chiaramontaines.
  crenellated: {
    castle: {
      wall: '#d2bc90', roof: '#b39d76', shape: 'flat',
      towers: { form: 'square', radiusRatio: 0.24, minRadiusM: 1.8, maxRadiusM: 3.6, riseM: 4 },
      crown: CASTLE_CROWN,
    },
    rampart: {
      wall: '#d2bc90', roof: '#b39d76',
      crown: { thicknessM: 0.5, overhangM: 0, parapetM: 0.4, merlonM: 0.9, gapM: 0.6, merlonHeightM: 0.8, corbelM: 0, shade: '#8a7656' },
    },
  },
};

// --- Les bâtiments qui ont une fonction ----------------------------------------
/**
 * Murs dans la pierre du pays (`region.stone`), toit de sa couverture
 * (`region.building`), sauf chaume et terrasse : église et château.
 */
const COUNTRY_MATERIALS = {
  keepRoofFor: [
    'light_stone_thatch', 'red_brick_thatch', 'rendered_thatch',
    'light_stone_terrace', 'dark_stone_terrace', 'whitewash_terrace', 'concrete_terrace',
  ],
};

/**
 * Ce qu'un bâtiment devient quand on sait à quoi il sert (la fonction vient
 * de la couche `poi`, nommée par `buildingLayer.buildingPersonalityFor`).
 *
 * Trois registres qui ne se mélangent pas : `wall`/`roof`/`shape`
 * remplacent la palette du pays (bâti hors matériau du pays — hôpital,
 * grande surface) ; `front` ne remplace rien, c'est le bandeau de
 * rez-de-chaussée d'un commerce ; `spire`/`dome`/`minaret` sont des volumes
 * ajoutés à l'empreinte. `windows` règle les baies propres à la fonction,
 * `minHeightM` son volume minimal, `towers` les tours d'un château ;
 * `country` accorde au pays les murs et le toit, que `wall`/`roof` ne font
 * alors que baser (`keepRoofFor` : les clés de bâti dont la couverture ne
 * monte ni sur une église ni sur un château).
 * `frontWithoutStreet` permet une entrée au-delà d'un parking ; `sign`
 * dimensionne l’enseigne de grande surface ; `heightM` impose la hauteur, comble compris ;
 * `mansard` (brisis, hauteurs) va avec `shape: 'mansard'` ; `word` (texte,
 * encre, hauteur, `font` facultative) se peint dans le trumeau des deux
 * derniers rangs de baies des pans de bout ; `shutter` teint les volets que `windows.shutters` impose ; `base` et
 * `baseM` font le soubassement ; `stripes` raye le mur de bandeaux tous les
 * `everyM`, plus un sous l'égout ; `door` ouvre une porte au milieu du pan qui
 * tourne le dos au plus long ; `dormers` pose des lucarnes sur les longs pans. Sous
 * `minAreaM2` ou au-dessus de `maxHeightM`, l'emprise garde l'habillage ordinaire ;
 * `order` lui donne pilastres, corniche et fronton (`layers/publicFacade.js`). Les clés
 * propres à un seul édifice (`belvedere…`) ne s'attribuent que par
 * `core/namedBuildings.js`.
 */
export const BUILDING_PERSONALITIES = {
  rampart: { wall: '#d3ccba', roof: '#d3ccba', shape: 'flat', windows: false },
  church: {
    wall: '#d3ccba', roof: '#4f555d', shape: 'gable', minHeightM: 10,
    windows: { widthM: 1.4, heightM: 4, sillM: 2, spacingM: 6, glass: '#536b80' },
    spire: { wall: '#d3ccba', roof: '#4f555d' },
    country: COUNTRY_MATERIALS,
    far: { lengthM: 30, widthM: 12, eavesM: 12 },
  },
  castle: {
    wall: '#d3ccba', roof: '#4f555d', shape: 'hip', minHeightM: 9,
    windows: { widthM: 0.65, heightM: 1.5, sillM: 1.8, levelM: 3.5, spacingM: 5 },
    towers: { radiusRatio: 0.22, minRadiusM: 1.4, maxRadiusM: 3, riseM: 3, roofRatio: 2 },
    country: COUNTRY_MATERIALS,
    far: { lengthM: 40, widthM: 26, eavesM: 14 },
  },
  // Hôtel de ville, palais de justice, parlement : pierre claire, grands étages.
  civic: {
    wall: '#d6cdb9', roof: '#5a626b', shape: 'hip', minHeightM: 13, minAreaM2: 350,
    maxHeightM: 45,
    windows: { widthM: 1.5, heightM: 2.7, sillM: 1.6, levelM: 4.8, spacingM: 3.7, mullion: true, shutters: false },
    base: '#b9b0a0', baseM: 1.4,
    order: { pilasterM: 0.6, reliefM: 0.22, corniceM: 0.8, corniceOutM: 0.55, shade: 1.07, pedimentMaxM: 20 },
    country: COUNTRY_MATERIALS,
  },
  // Musée, théâtre, bibliothèque : baies plus hautes et plus rares.
  culture: {
    wall: '#dbd1ba', roof: '#6c7476', shape: 'hip', minHeightM: 13, minAreaM2: 600, maxHeightM: 45,
    windows: { widthM: 1.7, heightM: 3.6, sillM: 1.7, levelM: 6, spacingM: 4.6, mullion: true, shutters: false },
    base: '#b9b0a0', baseM: 1.6,
    order: { pilasterM: 0.8, reliefM: 0.3, corniceM: 1, corniceOutM: 0.65, shade: 1.07, pedimentMaxM: 26 },
    country: COUNTRY_MATERIALS,
  },
  // Gare : grandes verrières de hall et l'horloge sur la façade d'entrée.
  station: {
    wall: '#d9ccb2', roof: '#737a7d', shape: 'hip', minHeightM: 11, minAreaM2: 500, maxHeightM: 45,
    windows: { widthM: 2.6, heightM: 4.6, sillM: 1.2, levelM: 7, spacingM: 5, mullion: true, shutters: false },
    base: '#b0a692', baseM: 0.9,
    order: { pilasterM: 0.9, reliefM: 0.3, corniceM: 0.8, corniceOutM: 0.6, shade: 1.06, pedimentMaxM: 0,
      clock: { radiusM: 1.5, dial: '#f3efe2', hands: '#2b2b2d' } },
    country: COUNTRY_MATERIALS,
  },
  // École, université : larges baies de classe, corniche simple, sans pilastre.
  school: {
    wall: '#dcd2bf', roof: '#8a6a58', shape: 'hip', minHeightM: 9, minAreaM2: 500, maxHeightM: 30,
    windows: { widthM: 2.1, heightM: 2, sillM: 1.3, levelM: 3.7, spacingM: 3.3, mullion: true, shutters: false },
    base: '#a99f90', baseM: 0.9,
    order: { pilasterM: 0, reliefM: 0, corniceM: 0.35, corniceOutM: 0.35, shade: 1.05, pedimentMaxM: 0 },
    country: COUNTRY_MATERIALS,
  },
  // Arc, colonne, porte monumentale : de la pierre, sans baie.
  monument: { wall: '#d8cdb4', roof: '#c3b89f', shape: 'flat', windows: false },
  ruin: { wall: '#d9c8a0', roof: '#b5a27c', shape: 'flat', windows: false, far: { lengthM: 24, widthM: 14, eavesM: 5 } }, // calcaire au soleil ; `roof` = pierre ombrée (degrés, tambours)
  mosque: { shape: 'flat', dome: '#4f8792', minaret: '#efe9db', far: { lengthM: 24, widthM: 24, eavesM: 9 } }, // coupole sur terrasse, flotterait sur un rampant
  hospital: { wall: '#eceff0', roof: '#c2c8ca', shape: 'flat' },
  retail: {
    wall: '#d8d4cb', roof: '#71767b', shape: 'flat', front: '#3f5560',
    windows: false, frontWithoutStreet: true,
    sign: { widthM: 14, heightM: 1.5, bottomM: 3.25, ink: '#f2eee4' },
  },
  bakery: { front: '#7d4a2a' }, // bois verni foncé
  shop: { front: '#5b7380' }, // se lit à sa valeur, pas sa teinte ; assez clair pour ne pas noircir à l'ombre
  fuel: { front: '#b3352f' }, // rouge d'enseigne, jamais confondu avec un commerce quelconque
  // Hôtel Belvédère de la Furka : corps de pierre grise à volets verts, deux
  // rangs de baies au-dessus de la rotonde et « HOTEL » rouge à empattements
  // dans leur trumeau, sous un haut comble à la Mansart de tôle pâle et ses
  // lucarnes ; devant, la rotonde basse du restaurant, blanche et vitrée entre
  // deux bandeaux brun-rouge.
  belvedere: {
    wall: '#b9b2a5', roof: '#d3d6d5', shape: 'mansard', heightM: 19,
    mansard: { breakM: 1.4, lowerM: 4.5, capM: 2 },
    windows: { widthM: 0.8, heightM: 1.6, sillM: 0.85, levelM: 3, spacingM: 2.1, shutters: true, mullion: true },
    shutter: '#2f5a3a',
    word: { text: 'HOTEL', ink: '#b8452c', heightM: 1.1, font: "Georgia, 'Times New Roman', serif" },
    dormers: { widthM: 1.2, heightM: 1.5, spacingM: 3.2, setbackM: 0.25, marginM: 0.6 },
  },
  belvedereRestaurant: {
    // Bardage rouge sur un rez-de-chaussée de pierre arasé de niveau malgré la
    // pente ; de grandes baies à cadre blanc entre piliers, et une bande rouge
    // sous le toit. Vitrage par étage : ses pans courts ne tiennent pas une grille.
    wall: '#7a3427', base: '#9b978f', baseM: 3.1, levelBase: true, roof: '#8d8a82', shape: 'flat', heightM: 7,
    windows: { kind: 'ribbon', heightM: 1.6, sillM: 1.4, levelM: 2.8, mullionM: 1.7, pierM: 0.3, marginM: 0.25 },
    door: { color: '#3a2a22', widthM: 1.6, heightM: 2.3 },
  },
};

/**
 * Édifices bâtis sur leur relevé (`layers/surveyedBuilding.js`). `colourShare` :
 * part de la couleur relevée dans la pierre et la couverture du thème ;
 * `stoneTopM2` : sous cette aire, un dessus plat sans couverture est de pierre ;
 * `finialM2`, de même pour une pointe ; `storeys` : les baies en arc d'un palais.
 */
export const SURVEYED = {
  colourShare: 0.7, stoneTopM2: 90, finialM2: 14,
  storeys: { levelM: 6, spacingM: 4.4, widthM: 1.9, heightM: 3.9, sillM: 1.2, glass: '#46525e' },
};

/** Couleur de façade des tuiles (`layers/buildingColour.js`) : sa part dans la palette, et la saturation où elle s'arrête. */
export const BUILDING_COLOUR = { share: 0.6, maxSaturation: 0.65 };

/**
 * Devanture : proportions de la façade commerçante, sur le seul pan le plus
 * long de l'empreinte (`buildingLayer._appendBuilding`) — les autres pans
 * gardent le bandeau plein. `doorWidthM` reste large : la vitrine sert d'entrée.
 */
export const SHOPFRONT_WINDOW_WIDTH_M = 1.1;
export const SHOPFRONT_DOOR_WIDTH_M = 1.7;
export const SHOPFRONT_MARGIN_M = 0.45;
export const SHOPFRONT_GAP_M = 0.3;
export const SHOPFRONT_SILL_M = 0.15;
/** Hauteur réservée à l'enseigne, au sommet du bandeau — voir `SHOPFRONT_HEIGHT_M`. */
export const SHOPFRONT_FASCIA_HEIGHT_M = 0.6;
export const SHOPFRONT_FASCIA_GAP_M = 0.14;

/**
 * Mot peint sous l'égout de la façade sur rue (`buildingCharacterGeometry.appendFacadeWord`),
 * par sous-classe de point d'intérêt : ce que dit la façade d'un hôtel sans
 * qu'il faille un modèle exprès. La sous-classe, pas la classe : `lodging`
 * couvre aussi chambres d'hôtes, refuges et dortoirs, qui ne s'affichent pas
 * ainsi. Un nom qui contient déjà le mot (« Hôtel du Glacier ») est peint à
 * sa place.
 */
export const FACADE_WORDS = {
  hotel: 'HOTEL',
  motel: 'MOTEL',
  restaurant: 'RESTAURANT',
};
/** Hauteur des lettres : cette part de la longueur du pan, bornée. */
export const FACADE_WORD_HEIGHT_SHARE = 0.06;
export const FACADE_WORD_MIN_HEIGHT_M = 0.7;
export const FACADE_WORD_MAX_HEIGHT_M = 1.6;
/** Écart sous l'égout, et marge à chaque bout du pan. */
export const FACADE_WORD_EAVES_GAP_M = 0.35;
export const FACADE_WORD_MARGIN_M = 0.8;
/** Mur à laisser entre la devanture et les lettres, sans quoi la façade est trop basse pour en porter. */
export const FACADE_WORD_CLEARANCE_M = 1;
/** Écart entre le haut des baies du pan et le bas des lettres. */
export const FACADE_WORD_WINDOW_GAP_M = 0.2;
/** Encre sombre sur un mur clair, claire sur un mur sombre (luminance linéaire du mur, seuil). */
export const FACADE_WORD_INK_DARK = '#2a2420';
export const FACADE_WORD_INK_LIGHT = '#efe6d2';
export const FACADE_WORD_LIGHT_WALL = 0.16;

/**
 * Pictogramme de l'enseigne perpendiculaire (`buildingLayer.appendShopSignBlade`),
 * par classe brute de point d'intérêt (`properties.class`, pas le `kind` déjà
 * agrégé de `buildingPersonalityFor`) : un nom d'icône Tabler (contour). Seules
 * les icônes extraites dans `materials/shopIcons.js` se dessinent — après un
 * ajout ici, relancer `node scripts/shop-icons.mjs`.
 */
export const SHOPFRONT_ICONS = {
  bakery: 'bread',
  alcohol_shop: 'glass-full',
  bar: 'beer',
  beer: 'beer',
  butcher: 'meat',
  cafe: 'coffee',
  restaurant: 'tools-kitchen-2',
  fast_food: 'burger',
  hairdresser: 'scissors',
  pharmacy: 'pill',
  bank: 'building-bank',
  bicycle: 'bike',
  clothing_store: 'shirt',
  ice_cream: 'ice-cream',
  laundry: 'wash-machine',
  lodging: 'bed',
  music: 'music',
  post: 'mail',
  grocery: 'shopping-cart',
  fuel: 'gas-station',
};
/** Repli d'une classe non répertoriée, ou d'un commerce sans point d'intérêt
 *  matché (`class` absent) : la façade, sans autre indice. */
export const SHOPFRONT_ICON_DEFAULT = 'building-store';

/**
 * Auvent de restaurant, de bar ou de café (`buildingLayer.appendAwning`) : une retombée
 * tendue sous le bandeau d’enseigne, en lés rayés à lambrequin ; les baies s’arrêtent dessous. `awningDropM` fixe sa
 * pente (chute verticale sur `awningDepthM` de saillie) ; `awningMarginM` le
 * retire du bout du pan opposé à l'enseigne en drapeau, qu'il ne touche pas.
 */
export const AWNING_DEPTH_M = 1.3;
export const AWNING_DROP_M = 0.25;
export const AWNING_THICKNESS_M = 0.06;
export const AWNING_MARGIN_M = 0.35;
/** Toiles d'auvent, une par bâtiment tirée de sa position : jamais la teinte du
 *  bandeau, contre lequel l'auvent se perdrait vu de face. */
export const AWNING_COLORS = ['#9b2d2a', '#2f6b45', '#b8862f', '#7a2340'];
/** Lés du store : largeur d'un lé, et teinte écrue alternée avec la toile. */
export const AWNING_STRIPE_M = 0.42;
export const AWNING_STRIPE_COLOR = '#ece4d2';
/** Lambrequin : retombée verticale de la rive avant. */
export const AWNING_VALANCE_M = 0.18;
/** Un store banne couvre au plus ceci ; au-delà, plusieurs, séparés d'un jour. */
export const AWNING_SEGMENT_MAX_M = 4.8;
export const AWNING_SEGMENT_GAP_M = 0.35;

/**
 * Terrasse d'un restaurant, d'un bar ou d'un café (`buildingLayer._appendTerrace`) :
 * tables et chaises posées entre la façade et la chaussée. `terraceDepthM`
 * les recule du mur, `terraceSpacingM` les espace le long du pan,
 * `terraceClearanceM` est la marge qu'on leur laisse avant la chaussée — en
 * deçà, une table empiéterait sur la voie.
 */
export const TERRACE_DEPTH_M = 1.9;
export const TERRACE_SPACING_M = 2.3;
export const TERRACE_CLEARANCE_M = 0.9;

/**
 * Pompes d'une station-service (`buildingLayer._appendPumps`) : même rôle que
 * `TERRACE_*` pour un commerce à tables, un autre mobilier posé le long du
 * même pan de façade. Un îlot de pompe est plus large qu'une table, donc plus
 * reculé et plus espacé.
 */
export const PUMP_DEPTH_M = 2.4;
export const PUMP_SPACING_M = 3.2;
export const PUMP_CLEARANCE_M = 1.1;

// --- Les toits -----------------------------------------------------------------
/**
 * Pente d'un toit, en part de sa demi-largeur.
 *
 * 0,55 vaut environ 29° — la pente d'une tuile canal du Midi. Les pays
 * d'ardoise montent bien plus haut, mais une pente forte sur un bâtiment large
 * donne un comble plus haut que ses murs, ce qui ne se voit qu'en Normandie.
 * Plafonné en mètres pour cette raison.
 */
export const ROOF_PITCH = 0.55;

/**
 * Fumée des cheminées de toit (`layers/chimneySmoke.js`) : la part des
 * cheminées qui fument, le gris des bouffées (dense à la sortie, plus pâle en
 * se diluant), leur opacité, combien par conduit, leur durée de vie, la
 * hauteur, la dérive et la largeur (naissance, fin) qu'elles atteignent, et ce
 * que la nuit leur retire de clarté. Aucune ne fume ici : on ne chauffe qu'en
 * hiver, et c'est `themes/winter.js` qui donne la part.
 */
export const CHIMNEY_SMOKE = {
  share: 0,
  dark: srgb('#55524f'),
  light: srgb('#8c8985'),
  opacity: 0.8,
  puffs: 6,
  lifeS: 7,
  riseM: 6,
  driftM: 3.5,
  sizeM: [0.6, 2.4],
  nightDim: 0.7,
};
export const ROOF_MAX_RISE_M = 4.2;
/**
 * Ce que vaut chaque mot de `region.roofPitch`, en facteur de la pente de la
 * palette : `low` pose la tuile canal du Midi (0,42) vers 0,3, environ 17°.
 */
export const ROOF_PITCH_FACTORS = { low: 0.7, steep: 1.25 };

// --- Les fenêtres --------------------------------------------------------------
/** Dimensions d'une fenêtre, en mètres. */
export const WINDOW_WIDTH_M = 0.85;
export const WINDOW_HEIGHT_M = 1.15;
/** Hauteur d'un niveau, et hauteur d'allège du premier. */
export const WINDOW_LEVEL_M = 3.2;
export const WINDOW_SILL_M = 1.1;
/** Porte d'entrée, en mètres : peinte dans le ton des volets du bourg. */
export const DOOR_WIDTH_M = 1.0;
export const DOOR_HEIGHT_M = 2.15;
/** Part des fenêtres allumées. Un village endormi n'est pas un village éteint. */
export const WINDOW_LIT_SHARE = 0.34;

/**
 * Familles de baies (`windowFamilies.js`), en mètres. Une famille remplace
 * les clés de `windows` qu'elle nomme. `spacingM` est une liste : chaque
 * bâtiment en tire un entraxe. `kind` absent : une grille de fenêtres ;
 * `ribbon` une bande vitrée par étage, `curtain` un mur-rideau, `clerestory`
 * une bande haute sous la toiture et une porte de quai.
 */
export const WINDOW_FAMILIES = {
  house: { widthM: 0.9, heightM: 1.35, spacingM: [2.6, 3.1], blindShare: 0.15 },
  townhouse: { widthM: 1.0, heightM: 1.6, sillM: 0.95, spacingM: [3.0, 3.4], blindShare: 0.08, mullion: true, shutterShare: 0.5 },
  cityBlock: { widthM: 1.1, heightM: 2.15, sillM: 0.45, groundSillM: 1.05, doorWidthM: 1.9, doorHeightM: 3, levelM: 3.3, groundLevelM: 4.2, spacingM: [2.6, 2.9], mullion: true },
  ribbon: { kind: 'ribbon', heightM: 1.4, sillM: 0.95, levelM: 3.0, mullionM: 1.8, marginM: 1.2 },
  curtain: { kind: 'curtain', levelM: 3.6, sillM: 0.15, heightM: 2.9, mullionM: 3.0, marginM: 0.4 },
  workshop: { kind: 'clerestory', heightM: 1.0, topM: 0.8, mullionM: 2.4, marginM: 2, doorWidthM: 4, doorHeightM: 4.2 },
};
/** Encadrements tirés par bâtiment : blanc cassé, pierre, sombre. */
export const WINDOW_FRAME_TONES = ['#f2eee4', '#cfc6b4', '#4a4e52'];
/** Variation des cotes d'une baie d'un bâtiment à l'autre (part, ±). */
export const WINDOW_SIZE_JITTER = 0.12;

// --- Les chaussées -------------------------------------------------------------
/**
 * Profils de chaussée, du plus grand au plus petit. Le marquage donne
 * l'échelle : une départementale portant les pointillés d'une nationale se
 * lirait comme une nationale rétrécie. `width` sert deux fois (section et
 * largeur du ruban), donc les deux ne peuvent pas diverger.
 *
 * `edgeLines` et `centerDash` disent ce que la classe **porte**, et c'est bien
 * une description du pays. Ils ne sont plus dessinés dans la texture : c'est
 * `roadMarkings` qui les lit et pose les lignes en géométrie, à la même place
 * qu'avant — en deçà de l'accotement pour la rive, sur l'axe pour l'autre.
 *
 * `directionArrows` dit si la classe peut porter la flèche de sens unique —
 * elle n'est posée que là où la donnée l'affirme (`oneway`), jamais par
 * défaut. Une desserte ou un chemin n'en portent pas : trop étroits pour que
 * le sens s'y peigne, à supposer que la donnée le dise.
 *
 * `oneway` dit ce que devient la classe quand la donnée la dit à sens unique :
 * une chaussée qui ne porte qu'un sens, le plus souvent l'une des deux moitiés
 * d'une route dédoublée. Ses clés remplacent celles du profil. Une voie rapide
 * n'en a pas : la donnée la relève toujours chaussée par chaussée, sa largeur
 * est déjà celle d'un sens.
 *
 * `ragged` est la profondeur, en mètres, sur laquelle le sol ronge le bord du
 * ruban (`createRoadEdgeCanvas`). Elle ne vaut que pour ce qui n'a pas de
 * rive : un chemin de terre est large de ce que les pas ont tassé, et cette
 * largeur-là n'est pas un trait droit. Une chaussée revêtue, elle, a un bord
 * franc, et le ronger la ferait lire comme un chemin.
 *
 * `tread` dit de combien le passage éclaircit un sol minéral : un chemin y est
 * la même matière, écrasée en poussière. Sur un sol couvert, il n'éclaircit
 * rien, il découvre la terre nue (`SURFACE_LOOK`, colonne `trodden`).
 */
export const ROAD_PROFILES = {
  express: { width: 12, shoulder: 1.2, edgeLines: true, centerDash: true, directionArrows: true, texture: 256 },
  major: {
    width: 8.5, shoulder: 0, edgeLines: true, centerDash: true, directionArrows: true, texture: 128,
    oneway: { width: 5, centerDash: false },
  },
  minor: {
    width: 5, shoulder: 0, edgeLines: true, centerDash: false, directionArrows: true, texture: 128,
    oneway: { width: 3.6 },
  },
  // Desserte, chemin revêtu : un bitume usé, pas celui des routes classées.
  lane: { width: 3.6, shoulder: 0, surface: 'worn', edgeLines: false, centerDash: false, texture: 64 },
  // `symbol` dit ce que la classe porte **peint au sol**, au même titre
  // qu'`edgeLines` : le vélo n'est pas une décoration, c'est la seule chose
  // qui distingue une piste cyclable d'une allée de service de même largeur.
  cycleway: { width: 2.2, shoulder: 0, edgeLines: false, centerDash: false, symbol: 'cycle', tint: '#56565c', texture: 64 },
  // Les deux chemins de terre, et les seuls à bord rongé. Le sentier est
  // mangé moins profond que le chemin d'exploitation, mais bien davantage en
  // part de sa largeur : c'est un passage, pas une voie.
  track: { width: 3, shoulder: 0, surface: 'dirt', ragged: 0.3, tread: 1.35, texture: 64 },
  path: { width: 1.4, shoulder: 0, surface: 'dirt', ragged: 0.2, tread: 1.2, texture: 64 },
  // Même gabarit que le sentier — c'en est un, en marches. `steps` dit à
  // `roadNetwork` de le balayer en contremarches (`appendSteps`) plutôt qu'en
  // ruban continu.
  steps: { width: 1.4, shoulder: 0, surface: 'dirt', ragged: 0.2, tread: 1.2, texture: 64, steps: true },
};
/**
 * Revêtements : une couleur de base, et rien d'autre. Chacun portait aussi une
 * amplitude de grain — un bruit par pixel semé dans la texture — retirée avec
 * celui du sol : une surface est une couleur, et une chaussée n'y fait pas
 * exception.
 *
 * `trodden` : la couleur n'est pas `base` mais celle du sol traversé, tassé
 * (`roadNetwork`, `setGround`) — la terre nue du pays sur un sol couvert, la
 * matière elle-même éclaircie sur un sol minéral. `base` ne sert que sans
 * terrain pour la lui donner.
 */
export const ROAD_SURFACES = {
  asphalt: { base: '#4a4a4e' },
  worn: { base: '#75726a' },
  dirt: { base: '#807056', trodden: true },
  ballast: { base: '#847d70' },
};
/** Terre claire de l'accotement. */
export const ROAD_SHOULDER_COLOR = '#8c8168';

/**
 * Blanc de marquage — un seul, pour tout ce qui est peint au sol.
 *
 * Il a existé deux fois : ici pour les hachures de comblement, et dans
 * `createRoadCanvas` pour les lignes de rive et l'axe, à deux nuances près et
 * sous une opacité. La texture n'en porte plus aucune : rive, axe, ligne
 * d'effet, passage piétons et hachures sont de la géométrie, et tous lisent
 * cette valeur-ci. Elle est donc devenue le seul réglage du marquage — et le
 * marquage est devenu **opaque**, là où la texture le mêlait au bitume à
 * quatre cinquièmes.
 */
export const ROAD_MARKING_COLOR = '#e9e7de';

// --- Les ouvrages d'art ---------------------------------------------------------
/**
 * Les familles d'ouvrage : de quoi sont faits les ponts et les têtes de tunnel
 * d'un pays. Les ouvrages d'une vallée sortent du même bureau d'études et de
 * la même carrière : la famille se tire donc sur une maille de terrain
 * (`worksStyleAt`, `TOWN_PATCH_M`), pas par ouvrage.
 *
 * Trois registres, qui se lisent de loin à leur silhouette plus qu'à leur
 * couleur : la maçonnerie porte épais sur des piles trapues, le béton porte
 * mince sur des piles-voiles, l'acier porte mince sur des fûts fins.
 *
 * Cotes en mètres. `deck.overhang` est le débord de la corniche au-delà de la
 * rive de la chaussée ; `pier.span` la part de la largeur du tablier que
 * couvre la pile (1 = toute la largeur) ; `parapet.kind` ne change que la
 * silhouette (`wall` plein, `rail` mince et haut). `parapet.grain`, facultatif,
 * est le grain low poly d'un parapet plein (`facetJitter`), côté chaussée
 * seulement : facteurs de hauteur et d'épaisseur, fruit en mètres par mètre.
 */
export const WORKS_STYLES = [
  {
    name: 'maçonnerie',
    deck: { thickness: 1.3, overhang: 0.55, edgeDepth: 0.5, color: '#8f8879', edge: '#b3aa97' },
    pier: { spacing: 26, thickness: 2.2, span: 0.55, colorFoot: '#7d766a', colorTop: '#9c9484' },
    abutment: { thickness: 2.6, colorFoot: '#7d766a', colorTop: '#9c9484' },
    parapet: {
      kind: 'wall', height: 0.95, thickness: 0.42, coping: 0.07, color: '#a49b89', colorTop: '#c0b6a1',
      grain: { height: [0.95, 1.05], thickness: [0.8, 1.3], batter: [0, 0.08] },
    },
    portal: { face: '#8b8477', arch: '#2c2a27', crown: 1.6, jamb: 2.4 },
  },
  {
    name: 'béton',
    deck: { thickness: 0.95, overhang: 0.8, edgeDepth: 0.32, color: '#8d8d8a', edge: '#b8b7b2' },
    pier: { spacing: 34, thickness: 1.5, span: 0.42, colorFoot: '#8a8a87', colorTop: '#a5a5a1' },
    abutment: { thickness: 2, colorFoot: '#8a8a87', colorTop: '#a5a5a1' },
    parapet: {
      kind: 'wall', height: 0.82, thickness: 0.3, coping: 0.05, color: '#adaca7', colorTop: '#c6c5bf',
      grain: { height: [0.97, 1.03], thickness: [0.9, 1.15], batter: [0, 0.04] },
    },
    portal: { face: '#9a9a96', arch: '#2a2b2d', crown: 1.4, jamb: 2 },
  },
  {
    name: 'acier',
    deck: { thickness: 0.7, overhang: 0.6, edgeDepth: 0.55, color: '#5c625f', edge: '#7d837f' },
    pier: { spacing: 30, thickness: 1.1, span: 0.3, colorFoot: '#6d6f6d', colorTop: '#8a8c89' },
    abutment: { thickness: 1.8, colorFoot: '#82807a', colorTop: '#9d9b94' },
    parapet: { kind: 'rail', height: 1.15, thickness: 0.11, coping: 0.05, color: '#7f8683', colorTop: '#9aa19d' },
    portal: { face: '#8e8c86', arch: '#26282a', crown: 1.3, jamb: 2.1 },
  },
];

/**
 * Les ouvrages légers, qui gardent les couleurs de la famille du pays mais
 * pas sa silhouette : la **passerelle** d'un sentier ou d'une piste cyclable,
 * et le **petit pont** d'une route — portée courte, faible hauteur — qui
 * prolonge la chaussée sans culée ni muret.
 *
 * Tablier mince, garde-corps à potelets et lisse (`railing`) au lieu du
 * parapet plein. `shortSpanM` et `lowRiseM` bornent le petit pont, et
 * `endRiseM` la hauteur de ses bouts, qui reposent sur les rives : au-delà,
 * la route reprend l'ouvrage de sa famille. La passerelle
 * n'a pas de culée ; ses piles sont des fûts minces.
 */
export const LIGHT_WORKS = {
  shortSpanM: 30,
  lowRiseM: 6,
  endRiseM: 1.5,
  footbridge: {
    deck: { thickness: 0.35, overhang: 0.12, edgeDepth: 0.28 },
    pier: { spacing: 18, thickness: 0.35, span: 0.55 },
  },
  culvert: {
    deck: { thickness: 0.6, overhang: 0.25, edgeDepth: 0.45 },
  },
  railing: { height: 1.05, spacing: 2, post: 0.07, rail: 0.07, color: '#6b706d', colorTop: '#8b908c' },
};

// --- La voirie -----------------------------------------------------------------
/** Bordure affleurante de section 20 × 20 cm et caniveau incliné vers le support. */
export const STREET_LOOK = {
  gutterWidth: 0.32,
  kerbHeight: 0.2,
  kerbWidth: 0.2,
  gutter: '#92928b',
  joint: '#494b43',
  contactWidth: 0.025,
  gutterSlabLength: 0.6,
  kerbBlockLength: 1,
  jointWidth: 0.008,
  /** Béton choisi par bourg ; le sol piéton relève du support. */
  surfaces: [
    { name: 'béton balayé', kerb: '#92948d' },
    { name: 'enrobé clair', kerb: '#888c87' },
    { name: 'pavé de grès', kerb: '#99988d' },
    { name: 'béton désactivé', kerb: '#93968d' },
  ],
  /**
   * Force du grain du revêtement, de 0 (aplat) à 1 (le grain du sol qu'il
   * remplace). Une dalle n'est pas lisse — elle garde quelque chose du grain
   * du bitume voisin — mais elle l'a plus sourd qu'une terre : à 1, un
   * trottoir se lirait comme une allée de gravier.
   */
  pavementGrain: 0.55,
  pavement: {
    default: '#adaca5',
    hedgerow_meadow: '#adaca5',
    moor_heath: '#77796f',
    garrigue: '#928b78',
    palm_garrigue: '#a39c88',
    dry_scrub: '#898371',
    terraced_slope: '#adaca5',
    dry_steppe: '#938b77',
    dry_cropland: '#8f8a78',
    dry_pasture: '#928b78',
    desert_stone: '#a09680',
    desert_sand: '#a09680',
    openfield_cropland: '#807d70',
    boreal_taiga: '#73786f',
    alpine_pasture: '#83857b',
    bare_rock: '#7d8077',
  },
};

// --- L’eau ---------------------------------------------------------------------
/** Largeur de la ripisylve, ajoutée de part et d'autre du lit dans la carte de classes (`groundClassMap`, voir `WATERWAY_CLASSES`). */
export const RIPARIAN_BUFFER_M = 7;

/**
 * Largeur des cours d'eau linéaires, en mètres, par `class` OpenMapTiles.
 * Les grands fleuves sont déjà des polygones dans la couche `water` ; ce qui
 * reste ici est trop étroit pour l'être.
 */
export const WATERWAY_CLASSES = {
  river: 9,
  canal: 6,
  stream: 3,
  drain: 1.6,
  ditch: 1.2,
};

/**
 * Barrage d'une retenue (`layers/waterSteps.js`), couleurs linéaires :
 * surplomb du couronnement sur l'eau, sa largeur, garde-corps, gradins du
 * parement aval (hauteur, fruit en mètres par mètre, fruit le plus doux
 * qu'il prenne pour couvrir le barrage du MNT), longueur d'un plot
 * et écart de nuance d'un plot à l'autre.
 */
export const WATER_STEPS = {
  dam: {
    crestM: 1.2, crestWidthM: 4, batter: 0.6, maxBatter: 1.5, stepM: 2, parapetM: 1, parapetWidthM: 0.35,
    blockM: 12, blockShade: 0.16,
    face: srgb('#a7a39a'), crest: srgb('#6f6c68'), parapet: srgb('#c9c5bc'),
  },
};

/** Feu du phare : teinte, blanc de la lanterne allumée, opacité du faisceau en pleine nuit, durée d'un tour en secondes. */
export const LIGHTHOUSE_LIGHT = { color: [1, 0.93, 0.74], lantern: '#ffffff', beamOpacity: 0.16, periodS: 12 };

/**
 * Feu des volcans actifs (`layers/volcanoFire.js`), couleurs linéaires. La
 * lave va de la croûte figée au jaune du cœur ; `day` et `night` dosent
 * l'éclat du feu, plus vif quand le ciel s'éteint.
 */
export const VOLCANO_FIRE = {
  lava: { crust: [0.05, 0.03, 0.025], red: [0.62, 0.07, 0.02], orange: [1, 0.32, 0.04], yellow: [1, 0.78, 0.32] },
  glow: [1, 0.36, 0.07],
  smoke: { dark: [0.12, 0.11, 0.11], light: [0.46, 0.45, 0.44], opacity: 0.6 },
  day: 1,
  night: 1.8,
};

/** Feux d'artifice (`layers/fireworks.js`) : teintes des bombes, dorure de la poudre, éclat de jour et de nuit. */
export const FIREWORKS = {
  colors: ['#ff3b30', '#ff8a1f', '#ffd447', '#49e06b', '#36b9ff', '#4f63ff', '#b35cff', '#ff5fb0', '#fff1d6'].map(srgb),
  gold: srgb('#ffb347'),
  glow: { day: 0.55, night: 1.25 },
};

/** Monuments modélisés (`core/monuments.js`) : palette du modèle, et la lumière de ses projecteurs la nuit. */
export const MONUMENT_LOOKS = {
  eiffelTower: {
    low: srgb('#846a4a'), high: srgb('#a78a62'), dark: srgb('#5a4a37'), stone: srgb('#b9ac93'),
    glass: srgb('#59646a'), pavilion: srgb('#6a4a3c'),
    floodlight: { color: [1, 0.5, 0.13], strength: 1.6 },
  },
  triumphalArch: {
    stone: srgb('#d6caaf'), light: srgb('#e2d8c0'), dark: srgb('#b3a688'), relief: srgb('#c9bb9c'),
    floodlight: { color: [1, 0.66, 0.32], strength: 0.75 },
  },
  columnGate: {
    stone: srgb('#cfc0a0'), light: srgb('#dccfb2'), dark: srgb('#a99a7c'), copper: srgb('#6fa08c'),
    floodlight: { color: [1, 0.68, 0.34], strength: 0.75 },
  },
  amphitheatre: {
    stone: srgb('#d0b991'), light: srgb('#dfcba6'), dark: srgb('#b09770'), shade: srgb('#6d5a43'),
    floodlight: { color: [1, 0.6, 0.26], strength: 0.75 },
  },
};

/** Antenne triangulée : gabarit en mètres, proportions des équipements le long du fût. */
export const RADIO_MAST = {
  heightM: 40, footRadiusM: 1.7, headRadiusM: 0.45, stages: 10,
  legM: 0.14, braceM: 0.075, spireM: 2.4, spireRadiusM: 0.09,
  footingM: 0.65, footingHeightM: 0.35,
  platformAt: 0.8, platformRadiusM: 1.25, platformThicknessM: 0.12, railHeightM: 0.85,
  panelAt: 0.89, panelHeightM: 2.4, panelWidthM: 0.32, panelDepthM: 0.18,
  dishes: [{ at: 0.55, yaw: 0.6, radiusM: 0.55 }, { at: 0.7, yaw: 2.3, radiusM: 0.4 }],
};

/** Balises d'obstacle : lentille rouge, halo lisible au loin et flash commun aux deux familles. */
export const OBSTACLE_LIGHT = {
  color: srgb('#ff3524'), lensM: 0.22, diameterM: 5, minPixels: 5,
  periodS: 2, flashS: 0.3, fadeS: 0.06,
};

/**
 * Mise en lumière des repères bâtis : teinte des projecteurs, éclat, pas entre
 * deux projecteurs le long d'un pan, part de la hauteur sur laquelle la lumière
 * s'éteint, marge autour de l'empreinte, part de nuit où ils s'allument.
 */
export const LANDMARK_FLOODLIGHT = {
  color: srgb('#ffc77e'), intensity: 1.5, spacingM: 3.5, riseShare: 0.45, marginM: 1.5, fromNight: 0.35,
};

/**
 * Fantômes de cimetière : blanc bleuté du corps, yeux sombres, gabarit en mètres,
 * part de nuit à partir de laquelle ils paraissent, part d'un cycle où chacun est
 * visible, et chance qu'un cimetière soit hanté.
 */
export const CEMETERY_GHOST = {
  body: srgb('#eef6ff'), eyes: srgb('#1c2440'),
  heightM: 1.5, floatM: 0.6, bobM: 0.25, roundM: 1.6,
  fromNight: 0.6, cycleS: 45, shownShare: 0.45,
  hauntedChance: 0.2, maxPerSite: 3,
};

// --- Ce qui vit ----------------------------------------------------------------
/**
 * Couleurs de la couche vivante. L'oiseau est une silhouette
 * (indépendante de l'éclairage).
 */
export const LIFE_COLORS = {
  bird: '#2b2f36',
  // Silhouette du rapace qui remplace le corvidé en pays de montagne — même
  // principe (une teinte plus sombre que le ciel, quelle que soit l'heure).
  raptor: '#332821',
  // La mouette du littoral : grise et non blanche — à contre-jour sur un ciel
  // clair, une silhouette blanche ne se voit pas.
  gull: '#5d646d',
  bat: '#08070b',
  starling: '#23272d',
  swallow: '#1b2130',
  // Éclat d'une luciole : vert-jaune, ajouté à ce qu'il y a derrière.
  firefly: '#d6ff7a',
  // Poussière soulevée derrière un tracteur : terre sèche.
  dust: [0.74, 0.66, 0.54],
  // Osier du panier de nacelle.
  balloonBasket: srgb('#7a5c3c'),
  /**
   * Couples de couleurs des montgolfières — enveloppe en fuseaux de deux
   * teintes alternées (voir `models/balloon.js`). Les couples sont mélangés et
   * distribués sans répétition : c'est ce qui fait qu'un vol en
   * porte plusieurs différentes plutôt qu'une flotte identique.
   */
  balloonColors: [
    [srgb('#c0392b'), srgb('#f4ead0')],
    [srgb('#2f5fa8'), srgb('#f2c94c')],
    [srgb('#2f8a4a'), srgb('#f4ead0')],
    [srgb('#d9691e'), srgb('#5b3a8a')],
    [srgb('#1c8c86'), srgb('#f4ead0')],
    [srgb('#b3352f'), srgb('#e9e6df')],
  ],
  /**
   * Nuancier des spectateurs (`models/people.js`) : chaque tenue y pioche une
   * peau, un haut, un bas et une chevelure. Des hauts francs, parce qu'on
   * s'habille pour être vu au bord d'une course.
   */
  people: {
    skins: [srgb('#f1c7a5'), srgb('#d9a07a'), srgb('#a86d4a'), srgb('#6e4430'), srgb('#e8b896')],
    tops: [
      srgb('#d8392b'), srgb('#f2c230'), srgb('#2f6fb3'), srgb('#f4f1ea'),
      srgb('#2e8b57'), srgb('#e5731f'), srgb('#1f2430'),
    ],
    bottoms: [srgb('#2d3a4f'), srgb('#3b3b3b'), srgb('#6b5a45'), srgb('#1e2a3a'), srgb('#8c8c86')],
    hair: [srgb('#2a1d15'), srgb('#5a3a22'), srgb('#b08850'), srgb('#1a1a1a'), srgb('#9a9590')],
  },
};

// --- Les bêtes -----------------------------------------------------------------
/** Convertit un nuancier de robes `{espèce: ['#rrggbb', …]}` en linéaire. */
function mapCoats(table) {
  const out = {};
  for (const [kind, list] of Object.entries(table)) out[kind] = list.map(srgb);
  return out;
}

/**
 * Ce qui, sur une bête, ne change pas d'un individu à l'autre.
 *
 * La robe, elle, est teintée par instance (voir `FAUNA_COATS`) : ces
 * couleurs-ci sont celles qui doivent **résister** à la teinte, faute de quoi
 * on obtient des vaches à sabots bruns et des cerfs à bois fauves.
 */
export const FAUNA_COLORS = {
  hoof: srgb('#2e2a24'),
  claw: srgb('#3a342c'),
  muzzle: srgb('#c2938c'), // mufle rose-gris du bovin
  nose: srgb('#2a2724'),
  horn: srgb('#b6aa8e'),
  antler: srgb('#8f8067'),
  eye: srgb('#141312'),
  iris: srgb('#b98a2c'), // œil ambré du chat, qu'on voit de près devant une porte
  tusk: srgb('#ded6c4'),
  cream: srgb('#e6dccb'), // poil blanc : gorge du renard, bout de sa queue, miroir du cerf
  comb: srgb('#a3372f'), // crête et caroncule de la poule
  beak: srgb('#c9a13f'), // bec et pattes, la même corne jaune
  udder: srgb('#d3a49d'),
  mane: srgb('#3a322a'), // crins : crinière et queue du cheval
  flamingoLeg: srgb('#d98a95'),
  flamingoBill: srgb('#e8c3c0'),
  billTip: srgb('#1c1a1a'),
  flight: srgb('#1e1c1c'), // rémiges noires du flamant
};

/**
 * Les robes, par espèce — une liste dans laquelle chaque bête tire la sienne.
 *
 * Une seule robe par espèce était le plus visible des défauts d'un troupeau
 * engendré : dix vaches rigoureusement identiques ne se lisent pas comme dix
 * vaches. Les listes restent courtes et **plausibles pour l'espèce** : ce sont
 * les robes qu'on rencontre, pas un nuancier. Un item répété pèse d'autant
 * plus lourd dans le tirage (même convention que les essences d'arbre).
 *
 * Ces couleurs multiplient le modelé du modèle (voir `robe`) : donner ici la
 * couleur du flanc en pleine lumière suffit, les ombres suivent.
 *
 * Converties en linéaire à la définition, comme tout le reste du nuancier :
 * elles partent telles quelles dans `setColorAt`, qui n'applique aucune
 * conversion.
 */
export const FAUNA_COATS = mapCoats({
  // Pie noire, froment, brune des Alpes, et la blanche du Charolais.
  cow: ['#ded7cb', '#ded7cb', '#a5714a', '#8d6a52', '#e6e0d2'],
  // La toison va du blanc sale au gris ; le brun est celui des races de lande.
  sheep: ['#ddd6c8', '#ddd6c8', '#cfc6b4', '#a8977f', '#7d6f5e'],
  goat: ['#cbbfa8', '#8a6f52', '#5d534a', '#ddd6c8'],
  // Alezan d'abord, puis bai, puis gris et noir — l'ordre des prés.
  horse: ['#8a5a3a', '#8a5a3a', '#6b4630', '#9a958c', '#4a423c'],
  donkey: ['#9a9488', '#9a9488', '#7d766c', '#b3ab9c'],
  // Races de pays (`HERD_KINDS`) : le blanc-gris du cheval de Camargue, le
  // noir du taureau.
  camargueHorse: ['#dcd8cf', '#d2cec5', '#e4e0d8', '#bcb7ad'],
  camargueBull: ['#1f1b18', '#29231f', '#1a1715'],
  chicken: ['#c9c2b4', '#a5714a', '#8d5a45', '#d8d2c4', '#4a423a'],
  flamingo: ['#f0b7b5', '#eaa8a8', '#f3c6c0', '#e79c9c'],

  // Le fauve du cervidé change avec la saison : roux l'été, gris l'hiver.
  deer: ['#a5714a', '#a5714a', '#8f6a4c', '#7f6e5c'],
  doe: ['#a5714a', '#9c7052', '#8f6a4c'],
  reindeer: ['#9a9082', '#8a7f70', '#b0a798'],
  boar: ['#3d3630', '#3d3630', '#4a423a', '#5a4f42'],
  fox: ['#b4602c', '#b4602c', '#a55a30', '#c47038'],
  wolf: ['#8a8378', '#6f685e', '#9c9488', '#5a544c'],
  bear: ['#5a4432', '#5a4432', '#4a3728', '#7a5c42'],

  // Robes de cour, pas de nuancier de race : tigré, noir, roux et blanc pour
  // le chat, les couleurs de corniaud les plus courantes pour le chien.
  cat: ['#8a8078', '#8a8078', '#2e2b28', '#b4602c', '#ddd6c8'],
  dog: ['#8d5a3f', '#8d5a3f', '#3a3128', '#c9c2b4', '#6b5442'],
});

// --- Le mobilier ---------------------------------------------------------------
/** Panneau d'entrée et case du nom, en mètres ; l'encre reste devant la face blanche. */
export const PLACE_NAME_SIGN = {
  widthM: 3.2, heightM: 0.8, borderM: 0.08, centerYM: 1.85,
  textWidthM: 2.95, labelHeightM: 0.56, labelMinHeightM: 0.22,
  labelZM: 0.05, ink: '#1c1c1c',
};

/** Nuancier du mobilier. Un seul endroit à toucher pour changer une matière. */
export const FURNITURE_COLORS = {
  steel: srgb('#9aa0a6'),
  steelDark: srgb('#6b7076'),
  galvanised: srgb('#b8bcc0'),
  wood: srgb('#7a5c3c'),
  woodPale: srgb('#a5835a'),
  concrete: srgb('#b9b5ac'),
  stone: srgb('#a09484'),
  stoneDark: srgb('#7d7264'),
  slate: srgb('#5b5f66'),
  tile: srgb('#a55b3f'),
  brick: srgb('#8d5a45'),
  plaster: srgb('#cdc4b4'),
  hay: srgb('#c9ac68'),
  hayDark: srgb('#9b8148'),
  pumpkin: srgb('#d9731f'),
  pumpkinDark: srgb('#a9521a'),
  pumpkinStem: srgb('#6a6a32'),
  leaf: srgb('#4a6b34'),
  leafDark: srgb('#33502a'),
  leafPale: srgb('#63834a'),
  white: srgb('#e9e6df'),
  red: srgb('#b3352f'),
  blue: srgb('#2f5fa8'),
  lamp: srgb('#d6d2c8'),
  // Verre chaud d'un lampadaire classique (sodium/incandescent), verre froid d'une tête LED.
  lampWarm: srgb('#f0c988'),
  lampLed: srgb('#dceeff'),
  // Chalet de marché : trois bois et trois toits tirés par graine, toile de l'auvent, guirlande.
  chaletWoodA: srgb('#8a5f38'),
  chaletWoodB: srgb('#b08a5c'),
  chaletWoodC: srgb('#5c4129'),
  chaletRoofA: srgb('#8e3a2e'),
  chaletRoofB: srgb('#3f6b4a'),
  chaletRoofC: srgb('#4a5560'),
  chaletCloth: srgb('#b8423a'),
  garland: srgb('#ffd58a'),
  garlandRed: srgb('#ff3b30'),
  garlandYellow: srgb('#ffc61a'),
  garlandGreen: srgb('#2fd15a'),
  garlandBlue: srgb('#2f8bff'),
  garlandPink: srgb('#ff4fc3'),
  garlandWire: srgb('#1d2320'),
  water: srgb('#4d6b78'),
  corrugated: srgb('#8f9498'),
  hide: srgb('#e4ded4'),
  hideDark: srgb('#4a3a2f'),
  fleece: srgb('#ddd6c8'),
  muzzle: srgb('#c49a94'),
  chestnut: srgb('#8a5a3a'), // robe alezane du cheval, se détache de l'herbe
  donkeyGrey: srgb('#9a9488'), // robe grise de l'âne, plus claire et froide que le cheval
  // Le gibier : trois robes qui doivent se détacher d'un sous-bois sombre sans
  // être des taches — un chevreuil fluo dans un bois se voit de trop loin.
  fawn: srgb('#a5714a'), // robe fauve du cervidé
  bristle: srgb('#3d3630'), // soies du sanglier, plus froides et plus sombres qu'un cuir
  antler: srgb('#8f8067'), // bois et andouillers, gris-beige
  feather: srgb('#c9c2b4'),
  comb: srgb('#a3372f'),
  linen: srgb('#e6e2d8'),
  cloth: srgb('#7fa6c4'),
  clothWarm: srgb('#c98f74'),
  signalGreen: srgb('#2f8a4a'),
  signalAmber: srgb('#d09a2a'),
  black: srgb('#22262b'),
  wallaceGreen: srgb('#2d4a3c'), // fonte peinte des fontaines Wallace
  // Fleurs des bacs de place : vives, pour se lire sur le vert du massif.
  bloomRed: srgb('#c8413a'),
  bloomPink: srgb('#d877a0'),
  bloomYellow: srgb('#e3b93a'),

  // Bonhomme de neige : boules blanches (ombre bleutée en bas), chapeau, carotte, écharpe.
  snowmanSnow: srgb('#f1f4f7'),
  snowmanShade: srgb('#cfd8e2'),
  snowmanHat: srgb('#2b2d33'),
  snowmanNose: srgb('#e8731d'),
  snowmanScarf: srgb('#b3352f'),
  snowmanTwig: srgb('#5a4330'),
  // Décorations de Noël : sapin décoré, guirlande éteinte et allumée (le verre allumé s'additionne au rendu).
  christmasGreen: srgb('#2c5a3b'),
  christmasGreenDark: srgb('#1f4431'),
  christmasBaubleRed: srgb('#c0362f'),
  christmasBaubleGold: srgb('#e0b43c'),
  christmasBaubleBlue: srgb('#3a63b0'),
  christmasBulbOff: srgb('#d8d1a6'),
  christmasStar: srgb('#e3b93a'),
  christmasLit: srgb('#ffcf6e'),

  // Verres de feu tricolore au repos (couleur assombrie derrière le verre, pas noir).
  redDark: srgb('#3a1f1e'),
  amberDark: srgb('#3a2f1a'),
  greenDark: srgb('#1c3226'),

  // --- Feuillages -----------------------------------------------------------
  // Plusieurs verts peu saturés : se croisent avec la couleur d'instance, ne doivent pas déjà être poussés.
  leafSpring: srgb('#86a95c'),
  leafOlive: srgb('#6d8146'),
  leafBlue: srgb('#4f7458'),
  leafDeep: srgb('#3e5c36'),
  fern: srgb('#5f7d42'),
  bramble: srgb('#55693a'),
  // Canne de Provence : feuille d'un vert franc, tige plus claire, pointes et
  // plumets à peine jaunis.
  caneLeaf: srgb('#4f7f2c'),
  caneStem: srgb('#7d9845'),
  caneTop: srgb('#a3a757'),
  // Figuier de Barbarie : raquettes vert franc, plus jaunes au pied, figues
  // rouge sombre sur les bords hauts.
  pricklyPearPad: srgb('#86b35f'),
  pricklyPearPadDeep: srgb('#80ad62'),
  pricklyPearPadOld: srgb('#a9b35c'),
  pricklyPearFruit: srgb('#9c4a3a'),
  // Euphorbe arborescente : vert-jaune vif, taché du jaune des cyathes.
  spurgeLeaf: srgb('#a2b52f'),
  spurgeFlower: srgb('#d9cf3f'),
  // Agave : feuilles bleu-vert, revers plus sombre, feuilles mortes paille ;
  // hampe séchée et fleurs jaunes.
  agaveLeaf: srgb('#7fb3a6'),
  agaveLeafUnder: srgb('#5f9488'),
  agaveDry: srgb('#b8955a'),
  agaveStalk: srgb('#8d7a4e'),
  agaveFlower: srgb('#d6ad35'),
  bark: srgb('#6d553c'),

  // --- Roche ---------------------------------------------------------------
  rock: srgb('#9e978a'),
  rockPale: srgb('#bab4a7'),
  rockDark: srgb('#6f6a60'),
  rockMoss: srgb('#7f8668'),

  // --- Signalisation -------------------------------------------------------
  signWhite: srgb('#ecebe4'),
  signRed: srgb('#b8322c'),
  signBlue: srgb('#2f5fa8'),
  signYellow: srgb('#e0b03a'),
  signGrey: srgb('#8d9298'),

  // --- Cultures ------------------------------------------------------------
  vineWood: srgb('#6b5540'),
  // Le bois de l'année, plus clair et plus roux que le vieux bois : il ne se voit que taillé (`hedges.vineRow.bare`).
  vineCane: srgb('#9c7a58'),
  // Vert olive de la vigne, plus jaune que celui des haies : un vignoble ne
  // doit pas se lire comme un bocage.
  vineLeafDeep: srgb('#637131'),
  vineLeaf: srgb('#7a8a3c'),
  vineLeafLight: srgb('#8c9a47'),
  // La lavande : un feuillage gris-vert bas, et l'épi qui le dépasse.
  lavenderLeaf: srgb('#6e7a5a'),
  lavenderBloom: srgb('#7f6ab6'),
};

// --- Le ciel -------------------------------------------------------------------
/**
 * Les trois couleurs d'ambiance. `fog` teinte le brouillard et le raccord
 * d'horizon du ciel (doivent rester identiques, sinon couture visible).
 * `nightZenith`/`nightHorizon` remplacent Preetham sous l'horizon.
 */
export const SKY_PALETTE = {
  /** Part de la teinte des précipitations conservée en pleine nuit. */
  precipitationNightTint: 0.55,
  fog: '#e8eef3',
  nightZenith: '#141d38', // une nuit sombre, pas noire (voir sceneEnvironment.js)

  nightHorizon: '#273a62',

  nightTraffic: {
    // Rayons angulaires : météore, satellite, feu d'avion, demi-envergure.
    sizes: [0.00065, 0.00115, 0.0013, 0.0024],
    colors: {
      uMeteorColor: [2.6, 2.8, 3.0],
      uSatelliteColor: [0.72, 0.78, 0.88],
      uPlaneWhite: [2.3, 2.3, 2.2],
      uPlaneRed: [0.8, 0.035, 0.02],
      uPlaneGreen: [0.02, 0.42, 0.12],
    },
  },

  /**
   * L'air d'un pays.
   *
   * Le brouillard est la couleur la plus déterminante du décor : il décide de
   * la distance apparente et de l'heure qu'il fait. C'est aussi ce qui distingue
   * le plus immédiatement deux régions à la même heure — l'air d'une côte
   * atlantique est laiteux et bleu, celui d'une plaine castillane est chaud et
   * poussiéreux, celui d'un col alpin est presque transparent.
   *
   * Ce n'est **pas** la météo, qui reste un état fourni par l'application
   * (`environment/weather.js`) : la palette dit de quelle couleur est l'air de
   * ce pays, la météo dit combien il y en a aujourd'hui.
   *
   * Une variante ne redit que ce qu'elle change ; le reste vient des valeurs
   * ci-dessus. Une famille absente garde la palette de base, qui est celle
   * d'avant que les variantes existent.
   */
  variants: [
    {
      name: 'atlantique',
      matrix: ['moor_heath'],
      // Plus gris et plus dense : c'est un air chargé d'eau, pas une brume.
      fog: '#dfe6ea',
    },
    {
      name: 'midi',
      matrix: ['garrigue', 'palm_garrigue', 'dry_scrub', 'dry_cropland', 'dry_pasture', 'terraced_slope'],
      fog: '#eeeadf',
      // Une lumière drue : soleil plus fort, ombre moins comblée, air sec
      // qui porte loin et ciel plus profond.
      sun: 1.6,
      ambient: 0.8,
      haze: 0.5,
      turbidity: 0.55,
      // Mer d'azur : la même pour toute l'eau du pays, faute de distance au rivage.
      water: [0.004, 0.09, 0.22],
    },
    {
      name: 'poussière',
      matrix: ['dry_steppe', 'desert_stone', 'desert_sand'],
      fog: '#efe6d6',
      // Une nuit de pays sec est plus chaude et plus claire : il n'y a pas de
      // couche d'eau pour l'éteindre.
      nightHorizon: '#383950',
    },
    {
      name: 'continental',
      matrix: ['openfield_cropland'],
      fog: '#e9eef1',
    },
    {
      name: 'boréal',
      matrix: ['boreal_taiga'],
      fog: '#e6edf2',
      nightZenith: '#111a34',
    },
    {
      name: 'altitude',
      matrix: ['alpine_pasture', 'bare_rock'],
      // L'air y est le plus clair d'Europe : le lointain reste lisible bien
      // plus loin qu'ailleurs, et c'est ce qui fait la montagne.
      fog: '#e2ecf4',
    },
  ],
};

/**
 * Ce qui fait la forme d'un feuillage en rang, par famille, en plus de sa
 * section (`furnitureKit`). La géométrie exécute ces cotes
 * (`hedgeGeometry.appendFoliageRow`) : pas des lobes et demi-longueur d'un lobe
 * en mètres, côtés, anneaux [hauteur, rayon], écart de clarté, quinconce, et
 * au besoin les hauteurs hors sol extrêmes.
 */
export const HEDGE_SHAPES = {
  /** Haie de bocage. */
  hedge: {
    /** Sel des tirages : deux familles ne doivent pas tirer la même chose. */
    salt: 601,
    foliage: { spacingM: 1.5, lengthM: 1.3, segments: 5, rings: [[0, 0.9], [0.45, 1.12], [0.82, 0.72]], shade: 0.14, stagger: 0.3, heightM: [0.6, 2] },
  },

  /** Rang de vigne. */
  vineRow: {
    salt: 733,
    foliage: { spacingM: 1.55, lengthM: 1.2, segments: 4, rings: [[0, 0.9], [0.45, 1.15], [0.82, 0.8]], shade: 0.07, stagger: 0.2 },
  },
};

/**
 * Le thème, groupé. Les constantes ci-dessus sont le câblage interne ; cet
 * objet est la vue qu'on donne à qui veut changer le décor. Les deux désignent
 * exactement les mêmes valeurs — il n'y a pas de copie.
 */
export const defaultTheme = Object.freeze({
  terrain: TERRAIN_LOOK,
  // `plantations` : les arbres qu'un usage choisit (le verger, dont
  // l'assolement nomme l'espèce) ; les autres arbres plantés prennent l'essence du
  // pays (`species[mot].planted`).
  trees: { variants: TREE_VARIANTS, essences: TREE_ESSENCES, species: TREE_SPECIES, defaultSpecies: DEFAULT_TREE_SPECIES, plantations: {
    treeApple: { variants: [16], height: 6, aspect: 1.35 },
    // Un olivier de culture est taillé bas : quatre à cinq mètres.
    treeOlive: { variants: [25], height: 5, aspect: 1.15 },
    treeAlmond: { variants: [33], height: 5, aspect: 1 },
    treeCitrus: { variants: [39], height: 3.5, aspect: 1 },
  }, volume: { bark: [0.105, 0.068, 0.035], leaf: [0.19, 0.25, 0.13] } },
  forests: FOREST_TYPES,
  tunnelLights: { color: srgb("#ffe3a1"), haloM: 2.6, spacingM: 18 },
  leaves: { lengthM: 0.12, widthM: 0.065, foldM: 0.012 },
  crops: CROP_LOOK,
  /**
   * États d'une culture selon la saison, en parts cumulées par parcelle
   * (`cropStageFor`) : `{ wheat: [['wheat', 0.5], ['wheatStubble', 0.5]] }`.
   * Vide : chaque champ montre sa culture.
   */
  cropStages: {},
  surfaces: SURFACE_LOOK,
  soils: SOIL_LOOK,
  stones: STONE_LOOK,
  towns: TOWN_PALETTES,
  // Nuances de façade autour de la couleur du pays (facteurs RVB linéaires) :
  // telle quelle, ocrée, rosée, grisée, pâlie. Une par bâtiment.
  facadeTints: [
    [1, 1, 1],
    [1.15, 1.04, 0.84],
    [1.12, 0.92, 0.88],
    [0.88, 0.93, 1.0],
    [1.18, 1.15, 1.1],
  ],
  personalities: BUILDING_PERSONALITIES,
  belfries: BELFRIES,
  barns: BARNS,
  timberFrame: TIMBER_FRAME,
  fortresses: FORTRESSES,
  /**
   * `snow` : la neige des toits (`layers/roofGeometry.js` `roofSnowColor`),
   * `{ albedo, steep }` — `steep` est la pente de pan (1 − n.y) où elle
   * glisse. La limite d'altitude et l'épaisseur (`roofSnowLift`) sont celles
   * du sol (`terrain.snow`).
   */
  roofs: { pitch: ROOF_PITCH, maxRiseM: ROOF_MAX_RISE_M, pitchFactors: ROOF_PITCH_FACTORS, snow: null },
  chimneySmoke: CHIMNEY_SMOKE,
  windows: {
    widthM: WINDOW_WIDTH_M,
    heightM: WINDOW_HEIGHT_M,
    levelM: WINDOW_LEVEL_M,
    sillM: WINDOW_SILL_M,
    doorWidthM: DOOR_WIDTH_M,
    doorHeightM: DOOR_HEIGHT_M,
    litShare: WINDOW_LIT_SHARE,
  },
  windowFamilies: WINDOW_FAMILIES,
  windowFrameTones: WINDOW_FRAME_TONES,
  windowSizeJitter: WINDOW_SIZE_JITTER,
  shopfront: {
    windowWidthM: SHOPFRONT_WINDOW_WIDTH_M,
    doorWidthM: SHOPFRONT_DOOR_WIDTH_M,
    marginM: SHOPFRONT_MARGIN_M,
    gapM: SHOPFRONT_GAP_M,
    sillM: SHOPFRONT_SILL_M,
    fasciaHeightM: SHOPFRONT_FASCIA_HEIGHT_M,
    fasciaGapM: SHOPFRONT_FASCIA_GAP_M,
    icons: SHOPFRONT_ICONS,
    facadeWords: {
      words: FACADE_WORDS,
      heightShare: FACADE_WORD_HEIGHT_SHARE,
      minHeightM: FACADE_WORD_MIN_HEIGHT_M,
      maxHeightM: FACADE_WORD_MAX_HEIGHT_M,
      eavesGapM: FACADE_WORD_EAVES_GAP_M,
      marginM: FACADE_WORD_MARGIN_M,
      clearanceM: FACADE_WORD_CLEARANCE_M,
      windowGapM: FACADE_WORD_WINDOW_GAP_M,
      inkDark: FACADE_WORD_INK_DARK,
      inkLight: FACADE_WORD_INK_LIGHT,
      lightWall: FACADE_WORD_LIGHT_WALL,
    },
    iconDefault: SHOPFRONT_ICON_DEFAULT,
    awningDepthM: AWNING_DEPTH_M,
    awningDropM: AWNING_DROP_M,
    awningThicknessM: AWNING_THICKNESS_M,
    awningMarginM: AWNING_MARGIN_M,
    awningColors: AWNING_COLORS,
    awningStripeM: AWNING_STRIPE_M,
    awningStripeColor: AWNING_STRIPE_COLOR,
    awningValanceM: AWNING_VALANCE_M,
    awningSegmentMaxM: AWNING_SEGMENT_MAX_M,
    awningSegmentGapM: AWNING_SEGMENT_GAP_M,
    terraceDepthM: TERRACE_DEPTH_M,
    terraceSpacingM: TERRACE_SPACING_M,
    terraceClearanceM: TERRACE_CLEARANCE_M,
    pumpDepthM: PUMP_DEPTH_M,
    pumpSpacingM: PUMP_SPACING_M,
    pumpClearanceM: PUMP_CLEARANCE_M,
  },
  roads: {
    profiles: ROAD_PROFILES,
    surfaces: ROAD_SURFACES,
    shoulderColor: ROAD_SHOULDER_COLOR,
    markingColor: ROAD_MARKING_COLOR,
  },
  works: WORKS_STYLES,
  lightWorks: LIGHT_WORKS,
  streets: STREET_LOOK,
  water: { waterways: WATERWAY_CLASSES, riparianBufferM: RIPARIAN_BUFFER_M, steps: WATER_STEPS },
  furniture: { placeNameSign: PLACE_NAME_SIGN, colors: FURNITURE_COLORS, hedges: HEDGE_SHAPES, hedgeTints: null, vineTints: null, pumpkins: null, snowmen: null, christmas: null, christmasMarket: null, lighthouse: LIGHTHOUSE_LIGHT, radioMast: RADIO_MAST, obstacleLight: OBSTACLE_LIGHT, ghost: CEMETERY_GHOST },
  volcanoes: VOLCANO_FIRE,
  monuments: MONUMENT_LOOKS,
  surveyed: SURVEYED,
  buildingColour: BUILDING_COLOUR,
  fireworks: FIREWORKS,
  floodlight: LANDMARK_FLOODLIGHT,
  life: LIFE_COLORS,
  fauna: { colors: FAUNA_COLORS, coats: FAUNA_COATS },
  sky: SKY_PALETTE,
});
