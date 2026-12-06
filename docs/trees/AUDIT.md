# Arbres — audit de l'existant

État du code à la base de la refonte (commit `0734785`). Planche « avant » :
`docs/trees/before/board.png` (toutes saisons) et
`docs/trees/before/silhouettes.png` (ombres chinoises, été). Mesures brutes :
`docs/trees/before/measure.json`.

## Le pipeline

```
themes/default.js            TREE_VARIANTS (33 silhouettes), TREE_SPECIES,
                             TREE_ESSENCES, FOREST_TYPES, plantations
themes/autumn.js, winter.js  surcharges : `hue` par indice, `turns`, jumeaux nus
        │
models/treeKit.js            treePrototype(variant, index, look, detail)
models/bareCrown.js          ramure nue (variante `bare`)
        │  un prototype par silhouette et par niveau de détail (0, 1, 2),
        │  normalisé dans une boîte unité (largeur .94, hauteur .975)
        ▼
layers/vegetationLayer.js    describeTree : silhouette, hauteur, aspect, teinte
                             _meshSteps   : un InstancedMesh par bloc et par silhouette
                             _compose     : matrice (largeur = hauteur × aspect)
                             foliageTint  : dérive par bosquet (55 m) et par arbre
layers/plantedTrees.js       arbres plantés (alignements, vergers)
materials/proceduralTextures atlas lointain : paintTreePrototype
```

- **Une silhouette = un appel de dessin par bloc où elle pousse.** Les
  essences d'un bois tirent leurs silhouettes dans `TREE_SPECIES[mot].variants`.
  Séparer une espèce qui partageait une silhouette ne coûte rien (une espèce
  par bosquet) ; donner deux silhouettes à une espèce en coûte une par bloc.
- **La matière est unique** : couleur de sommet × couleur d'instance. Pas de
  texture, pas de matériau par espèce.
- **La hauteur n'appartient pas à la silhouette** : elle vient du peuplement
  (`FOREST_TYPES`), de `planted` ou de la plantation. Seules les petites plantes
  portent `heightM`. La largeur réelle est `hauteur × aspect`, `aspect` tiré à
  ±25 % autour de la valeur de la silhouette.
- **L'indice est une clé** (espèces, plantations, saisons, jumeaux nus
  `summer.length + k`) : une silhouette nouvelle s'ajoute en fin de liste.
- **Déterminisme** : le prototype tire dans `seededUnit(7901 + index × 131)` ;
  l'instance dans des tirages attachés à sa maille (`groundSeed`).

## Les paramètres existants

| Où | Paramètre | Effet |
| --- | --- | --- |
| variante | `aspect` | largeur / hauteur de l'instance |
| variante | `trunk` | rayon du fût, relatif à la largeur du prototype |
| variante | `hue`, `bark` | facteurs de `volume.leaf`, couleur d'écorce |
| variante | `kind` | broadleaf, column, conifer, pine, bushy, fern, marram, tussock, palm… |
| `volume` | `trunkHeight`, `crownY`, `spread`, `rise`, `lobes`, `lobeSize` | port de la houppe en lobes |
| `volume` | `colorVariation`, `tipColor` | nuances entre anneaux de lobe |
| `volume` | `fork`, `forkTilt` | fût court et charpentières (olivier seul) |
| `volume` | `tiers`, `taper` | cônes empilés (conifer) |
| `volume` | `crownDepth` | plateaux (pine) |

`crownBase` et `spread` au niveau de la variante ne sont lus par aucun code.

## Les limites constatées

- Tronc partout trop fin (rayon 4 à 9 % de la largeur), une seule hauteur de
  fourche, aucune inclinaison ni courbure : effet sucette sur #0, #2, #22.
- Une seule disposition des masses (un lobe central et une couronne) :
  houppes en boule ; le chêne n'est pas plus large que haut à la planche.
- #3 et #4 sont le même ovale trapu, pas un fuseau.
- #17 (pin parasol et pin d'Alep) est un feuillu plat sur fût nu : pas de
  candélabre ; les deux espèces sont identiques.
- #18 et #28 : plateaux grêles sur un tronc fin.
- #5 sert au sapin et au pin noir ; #22 au chêne vert, chêne-liège, caroubier
  et agrumes ; #0 au chêne, châtaignier et amandier.
- #24 mélèze : cône plein, lisse, aussi dense qu'un sapin.
- #7, #8 : boules.
- Automne : couleurs par indice, une teinte unie par arbre ; le commentaire
  « hêtre » de l'indice 1 désigne en réalité un chêne.
- Hiver : jumeaux nus à 612–732 triangles au plein détail.

## Mesures de référence

Triangles par silhouette (plein / niveau 1 / niveau 2) :

| # | tri | # | tri | # | tri |
| --- | --- | --- | --- | --- | --- |
| 0–2 | 246/108/46 | 13 | 112/56/28 | 24 | 54/38/24 |
| 3–4 | 138/68/30 | 14 | 156/78/26 | 25 | 342/172/80 |
| 5 | 68/48/30 | 15 | 684/344/62 | 26–27 | 246/108/46 |
| 6 | 82/58/36 | 16 | 406/108/46 | 28 | 198/88/38 |
| 7–8 | 246/108/46 | 17–18 | 246/108/46 | 29 | 252/120/48 |
| 9 | 294/140/56 | 19 | 210/100/40 | 30 | 168/80/32 |
| 10, 12 | 126/60/24 | 20, 22, 23 | 246/108/46 | 31 | 354/206/96 |
| 11 | 210/100/40 | 21 | 198/88/38 | 32 | 264/132/44 |

Forêt pleine (`demo/lab/forest.html`, 40 images, détail automatique) :

| Mélange | Vue | Appels | Triangles | Médiane ms | Pire ms |
| --- | --- | --- | --- | --- | --- |
| plaine | sol | 868 | 3 394 670 | 2,2 | 2,7 |
| plaine | lisière | 1695 | 6 938 144 | 2,7 | 3,2 |
| plaine | haut | 865 | 3 052 236 | 1,9 | 2,2 |
| montagne | sol | 800 | 1 626 544 | 1,9 | 2,3 |
| montagne | lisière | 1585 | 2 948 070 | 3,2 | 19,8 |
| montagne | haut | 796 | 1 556 742 | 2,2 | 2,7 |
| méditerranée | sol | 766 | 2 652 914 | 1,8 | 2,2 |
| méditerranée | lisière | 1519 | 4 771 940 | 3,3 | 11,7 |
| méditerranée | haut | 765 | 2 610 432 | 1,8 | 2,4 |

Le « pire » est sensible aux à-coups de la machine ; la médiane et les
triangles font foi.

## Colliders et physique

Il n'y en a pas : aucun code ne donne de volume de collision aux arbres
(recherche `collider`, `collision`, `physics` dans `src/` : rien sur la
végétation). Un tronc plus épais ne change donc aucune physique.

## Outils

- `demo/lab/tree-board.html` : la planche, avec `?seasons=0,1` (saisons
  gardées) et `?silhouette=1` (ombres chinoises sur fond clair).
- `node scripts/tree-board-shot.mjs <png> '<paramètres>'` : capture.
- `node scripts/tree-measure.mjs [<json>] [--sans-foret]` : triangles par
  silhouette, puis la forêt pleine par mélange.
