# Arbres — rapport de la refonte

L'état de départ et les mesures de référence sont dans `AUDIT.md`. Les
principes et les paramètres sont dans `PLAN.md`. Les planches « avant » sont
dans `before/`, celles des lots dans `after/` : `lotN-*.png` pour les vignettes
en trois saisons, `lotN-silhouettes.png` pour les ombres chinoises.

## Lots

| Lot | Commit | Contenu |
| --- | --- | --- |
| 1 | `f5331f0` | architecture du fût et des masses : charpentières, cépée, inclinaison et sinuosité, étages, porosité, retombée, asymétrie, virage du haut (`hueTop`) |
| 2 | `4e8be07` | chênes et feuillus de plaine : chêne, châtaignier, frêne, hêtre, charme, bouleau, aulne, peupliers, amandier |
| 3 | `49108c7` | conifères de montagne : sapin à cime émoussée, épicéa à jupes tombantes, mélèze aéré |
| 4 | `04fd519` | pins : parasol en candélabre, maritime, sylvestre, pin noir jeune et adulte, pin d'Alep |
| 5 | `ea39251` | méditerranéens : chêne-liège, agrumes, eucalyptus, olivier, pommier, genévrier, robinier |
| 6 | `b578067` | arbustes et herbacées : ronce en arcs, arbuste bas sur tiges, ajonc, fougère aigle à étages, oyat raide, genêt à verges, palmier nain en touffe |
| 7 | `cc4b44e` | couleurs de saison : palette centrale (`themes/treePalette.js`), virage plus avancé en haut et à l'extérieur, ors, cuivre du hêtre, marcescents en hiver, sylvestre bleuté |
| 8 | `07942c1` | variations par instance : légère inclinaison, port selon l'âge, avance du virage d'un arbre à l'autre |

## Coût

- **Triangles.** Chaque prototype reste sous son compte de départ + 15 %, à
  chacun des trois niveaux de détail (contrôle sur `after/measure-lot6.json`
  contre `before/measure.json` : aucun dépassement). Les couleurs et les
  variations par instance ne touchent pas à la géométrie.
- **Appels de dessin.** Aucune silhouette ajoutée par espèce : une espèce séparée
  prend la place qu'elle partageait. Il n'y a pas de matériau nouveau.
- **Instances.** Les variations par instance passent par la matrice et la
  couleur d'instance déjà écrites. Elles ajoutent deux tirages `randomAt` par
  plante, à la construction seulement.
- **Forêt complète** (`after/measure-final.json` contre `before/measure.json`,
  mêmes plantes à l'unité) :

  | Pays | Vue | Appels | Triangles | ms médianes |
  | --- | --- | --- | --- | --- |
  | plaine | sol / lisière / haut | 868→867, 1695→1694, 865→863 | +2,3 %, +2,4 %, +2,2 % | 2,2→1,9, 2,7→2,5, 1,9→1,5 |
  | montagne | sol / lisière / haut | 800→800, 1585→1585, 796→797 | +0,3 %, +0,3 %, +0,6 % | 1,9→1,8, 3,2→2,6, 2,2→2,3 |
  | méditerranée | sol / lisière / haut | 766→766, 1519→1520, 765→763 | +1,3 %, +1,5 %, +0,5 % | 1,8→1,9, 3,3→3,5, 1,8→1,9 |

  Les triangles dessinés montent de 0,3 à 2,4 %, sous le plafond de 15 % par
  prototype. Les appels varient d'une ou deux unités dans les deux sens, ce
  qui relève du groupement par bloc et du niveau de détail selon la distance.
  Les temps restent dans le bruit du banc.

## Déterminisme

Les tirages de prototype restent dans `seededUnit(index)`. L'inclinaison et
l'avance du virage viennent de `randomAt(frame, x, z, sel)`. Le port selon
l'âge réutilise le tirage de hauteur déjà fait. `STAND_SLOTS` n'a pas bougé :
aucun bois n'est redistribué.

## Problèmes connus (§7)

Signalés sans bloquer, du plus visible au plus discret.

**Forme**

- #7 et #8 servent aussi de sous-bois générique : ils sont seulement
  harmonisés. #8 ressemble à #7, et #12 à #29.
- Bouleau en cépée : son jumeau nu d'hiver n'a qu'un fût.
- Mélèze et robinier : pas de jumeau nu d'hiver. Le mélèze garde des aiguilles
  passées.
- Olivier : deux charpentières visibles seulement, peu noueuses ; il perd sa
  fourche au niveau de détail 2.
- Chêne-liège : le fût est fourchu plus que tordu.
- Eucalyptus : peu pendant.
- Pommier : il garde sa hauteur de 6 m.
- Frêne : le V des charpentières est en partie caché par la houppe.
- Épicéa : contour un peu irrégulier.
- Pin noir jeune : il se lit comme un épicéa trapu.
- Pin d'Alep : les touffes semblent un peu flotter.
- Genévrier : il ressemble à l'aulne.
- Chêne vert #22 : inchangé.
- Fougère aigle : la tige se voit en couleur, mais pas en ombre chinoise. Les
  étages y paraissent flotter.
- Genêt : les verges ne dépassent que du dessus.
- L'atlas est passé en 7 × 7.

**Couleur**

- Ajonc : le jaune forme un bloc en bas, et reste le même en hiver (mécanisme
  `tipColor` existant).
- Genêt : aucune floraison possible, faute de saison de printemps (le thème par
  défaut couvre printemps et été).
- #32 est l'ampélodesme de la garrigue sicilienne, pas l'herbe de la pampa :
  il n'a pas de plumeaux.
- Automne : les ors (bouleau, peupliers), les orangés (mélèze, pommier,
  amandier) et les jaunes moutarde (charme, châtaignier, robinier) restent
  proches au sein de chaque groupe. Les essences s'y distinguent surtout par
  la forme.
- Chêne en automne : le vert du cœur ne se lit pas sur les vignettes.
- Le dégradé du haut de la houppe est illisible à la taille des planches.
- Bouleau d'hiver : sur la planche, le jumeau nu domine, et le mauve des
  rameaux n'y est pas perceptible.
- Sylvestre : bleu-vert sombre, à juger en vue rapprochée.

## Ce qui reste à voir dans la démo

Les planches et le banc de forêt ne remplacent pas le relief réel, les tuiles
et le mélange d'essences d'un vrai pays. Restent à voir dans la démo :

- les ors d'automne en forêt mélangée ;
- le vert au cœur du chêne ;
- le sylvestre en vue rapprochée ;
- le bouleau d'hiver ;
- les inclinaisons sur une pente.
