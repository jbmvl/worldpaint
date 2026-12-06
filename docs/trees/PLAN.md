# Arbres — plan de la refonte

Voir `AUDIT.md` pour l'état de départ et les mesures de référence.

## Principes

- On gagne par l'agencement des masses et par le tronc, pas par des polygones :
  chaque silhouette reste sous **son** compte de triangles + 15 %, à chaque
  niveau de détail. Une silhouette nouvelle tient sous le budget de celle dont
  elle est séparée.
- Aucun appel de dessin de plus : une espèce séparée prend une silhouette
  neuve **à la place** de celle qu'elle partageait ; aucune espèce ne gagne de
  silhouette. Les variations par instance passent par la matrice et la couleur
  d'instance.
- Pas de matériau nouveau : couleurs de sommet du prototype.
- Le déterminisme ne bouge pas : les tirages de prototype restent dans
  `seededUnit(index)` ; les tirages d'instance nouveaux viennent de
  `randomAt(frame, x, z, sel)`, jamais d'un rang de semis
  (`STAND_SLOTS` n'est pas touché : il redistribuerait tous les bois).

## Paramètres nouveaux (`variant.volume`)

| Paramètre | Effet |
| --- | --- |
| `trunkHeight` | hauteur de la fourche (existant) |
| `mainLimbs` | 0 à 5 charpentières visibles entre la fourche et la houppe (remplace `fork`) |
| `limbAngle` | inclinaison des charpentières (remplace `forkTilt`) |
| `stems` | troncs partant du sol (cépée) ; la fourche se fait au pied |
| `lean`, `bend` | inclinaison du fût, et sinuosité (fût en deux tronçons) |
| `barkTop` | couleur du haut du fût (fût en deux tronçons) |
| `layout` | répartition des masses : `cluster`, `limbs` (au bout des charpentières), `tiers` (étages) |
| `crownTop` | `round`, `flat`, `pointed` |
| `porosity` | masses plus petites et plus écartées : le jour passe |
| `droop` | masses qui retombent ; jupes festonnées des étages de conifère |
| `asymmetry` | masses déportées d'un côté |
| `tierGap` | écart entre étages de conifère (mélèze aéré) |

L'épaisseur du fût reste `variant.trunk` (relative à la largeur), relevée
espèce par espèce. Côté saisons, `hueTop` : la teinte des masses hautes et
extérieures, qui virent les premières.

## Espèces séparées (en fin de liste)

| Indice | Silhouette | Repointé depuis |
| --- | --- | --- |
| 33 | amandier | plantation `treeAlmond` (#0) |
| 34 | châtaignier | `chestnut` (#0) |
| 35, 36 | pin noir jeune, adulte | `black_pine` (#18, #5) |
| 37 | pin d'Alep | `aleppo_pine` (#17) |
| 38 | chêne-liège (pied démasclé) | `cork_oak` (#22) |
| 39 | agrumes | plantation `treeCitrus` (#22) |
| 40 | genévrier | `juniper` (#7) |
| 41 | robinier | `acacia` (#8) |

#7 et #8 sont aussi les buissons génériques du sous-étage de **tous** les bois
(`TREE_ESSENCES.bushy`) : les transformer en genévrier et en robinier
changerait le sous-bois partout. On sépare donc les deux espèces et on ne fait
qu'harmoniser #7 et #8.

## Lots

1. **Architecture** — les paramètres ci-dessus dans `treeKit.js`, sans changer
   l'image des silhouettes qui ne les portent pas ; outils de la planche.
2. **Chênes et assimilés** — #0, #1, châtaignier, #2, #20, #21, #26, #27, #3/#4.
3. **Conifères de montagne** — #5, #6, #24.
4. **Pins** — #17, #18, #28, pin noir, pin d'Alep.
5. **Méditerranéens** — #22, chêne-liège, agrumes, #23, #25, amandier, #16,
   genévrier, robinier.
6. **Arbustes et herbacées** — #7–#14, #29–#32.
7. **Couleurs** — palette par silhouette et par saison en un seul endroit,
   hétérogénéité dans l'arbre, hiver différencié.
8. **Variations** — inclinaison, asymétrie, classe d'âge, décalage
   phénologique, par instance.

Après chaque lot : planche couleurs et silhouettes dans `docs/trees/after/`,
`node scripts/tree-measure.mjs`, `npm test` ; un commit.

## Risques

- Le prototype est recadré dans sa boîte : une houppe déportée ou un fût
  penché élargissent la boîte et rétrécissent la houppe à l'écran. On garde
  ces écarts faibles.
- La ramure nue d'hiver (`bareCrown`) lit l'enveloppe d'été ; une houppe
  en `limbs` ou `tiers` doit rester dans l'enveloppe qu'elle calcule.
- L'atlas lointain projette les mêmes faces : une houppe plus poreuse s'y lit
  plus claire.
