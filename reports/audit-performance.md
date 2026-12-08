# Audit de performance

Cet audit n'implémente rien, et aucun fichier suivi n'a été modifié.

- **Les mesures** viennent d'une copie figée de l'arbre : un worktree au HEAD
  `d31399d`, avec le diff du chantier non commité appliqué et les fichiers non
  suivis copiés.
- **Les essais** viennent d'une seconde copie.
- **Ces copies et les sondes** vivent dans le dossier temporaire de la session,
  `/private/tmp/claude-501/s/962237823463/scratchpad`. Il disparaît au
  redémarrage.

Machine : Apple M4 Pro, Chrome sous SwiftShader. Ce sont les proportions qui
comptent, pas les valeurs absolues. Un téléphone est plus lent et tue l'onglet
bien plus tôt.

D'une passe à l'autre, la durée d'une même phase varie presque du simple au
double. Le montage en campagne, par exemple, prend de 11,4 à 20,6 s. Aucune
piste n'est donc classée sur un gain de durée de phase.

## 1. Où vont le temps et la mémoire

### Montage puis un trajet, par lieu (sonde CDP)

La sonde fait deux choses :

- elle monte le banc des coûts ;
- elle parcourt 400 images de trajet en ligne droite, soit ≈ 267 m et une
  relève du décor.

Pendant les mesures :

- le GC est forcé avant et après chaque phase ;
- le tas est relevé toutes les 50 ms ;
- WebGL est enveloppé pour suivre la mémoire GPU.

Les profils CPU et d'allocation sont actifs en montagne, en ville, et sur une
des trois passes de campagne.

| | campagne (`station-montreuil-bellay`) | forêt en montagne (`saint-gervais`) | ville (`lyon`) |
| --- | --- | --- | --- |
| montage : durée | 11,4–20,6 s | 22,9 s | 11,4 s |
| montage : pic tas / tas + tampons | 77–90 / 180–216 Mo | 109 / 292 Mo | 122 / 242 Mo |
| montage : retenu après GC, tas / tampons | 27,3–28,6 / 103,3 Mo | 53,1 / 124,1 Mo | 40,6 / 107,4 Mo |
| montage : GPU en fin de phase, programmes | 91 Mo, 41 | 111 Mo, 44 | 91 Mo, 38 |
| appels de dessin de la dernière image : montage / trajet 1 | 247 / 123 | 718 / 324 | 143 / 63 |
| trajet 1 : durée | 7,9–8,9 s | 7,6 s | 4,8 s |
| trajet 1 : pic tas / tas + tampons | 246–271 / 450–475 Mo | 114 / 300 Mo | 110 / 251 Mo |
| trajet 1 : tampons retenus | 181 Mo | 171 Mo | 136 Mo |
| trajet 1 : GPU en fin de phase (pic de la phase) | 71 (94) Mo | 78 (116) Mo | 72 (92) Mo |
| trajet 1 : image p95 / p99 / max | 7,2–8,0 / 10,2–12,1 / 13,3–16,8 ms | 9,7 / 15,6 / 21,5 ms | 8,1 / 13,2 / 45,8 ms |
| trajet 1 : `advance` p95 / p99 | 0,2–0,3 / 2,7–3,4 ms | 4,2 / 7,5 ms | 0,3 / 2,9 ms |
| trajet 1 : alloué (déchets compris) | 1 615 Mo | 1 161 Mo | 614 Mo |
| trajet 1 : premiers postes (inclusifs par fichier, ils se recouvrent) | `furnitureLayer` 706 Mo, `parcels` 475, `hedgeGeometry` 472 | `roadNetwork` 445 Mo (38 %) | `roadNetwork` 129 Mo (21 %) |
| `copyValues`, montage / trajet 1 | 15 / 303 ms | 69 / 88 ms | 5 / 1 ms |

La mémoire GPU de fin de phase ne compte pas le décor que la relève vient de
construire : il ne part qu'au rendu suivant. Les envois le montrent. En
campagne, 3 Mo partent au trajet 1, 57 Mo au trajet 2 et 103 Mo au trajet 3,
ce qui correspond chaque fois au décor construit à la phase précédente. En fin
de trajet 1, le GPU porte, selon le lieu, 13 à 21 Mo de tampons et 57 Mo de
textures.

**Campagne.** Le pic de la relève vient du feuillage (haies, rangs de vigne).
Il grandit à chaque trajet, parce que le paysage traversé compte de plus en
plus de vigne (tableau suivant). Voir les pistes 1, 3 et 4.

**Montagne.**
- La voirie fait l'essentiel des allocations :
  - `spread` (`roadProfile.js:256`) : 34 Mo ;
  - `appendMarkingQuad` (`roadMarkings.js:221`) : 29 Mo ;
  - `unionRings` (`junctionPolygons.js:87`) : 14 Mo.
- Ce sont des déchets, et le pic de tas reste bas : 114 Mo.
- C'est le lieu où l'`advance` est le plus lourd (section 4).
- C'est aussi le lieu où la mémoire GPU et le nombre d'appels de dessin sont
  les plus hauts.

**Ville.**
- C'est la relève la plus courte et celle qui alloue le moins. Aucun poste n'y
  domine.
- Au trajet 1, une image isolée monte à 45,8 ms, et deux images dépassent
  16 ms. Elle n'a pas été examinée (section 5).

### Campagne sur trois trajets (copie figée, trois passes, minimum–maximum)

| Phase | Pic de tas | Pic tas + tampons | Tampons retenus | Tas retenu | `vineRow` construit (format final) |
| --- | --- | --- | --- | --- | --- |
| montage | 77–90 Mo | 180–216 Mo | 103 Mo | 27,3–28,6 Mo | 2,4 Mo (0,12 M sommets) |
| trajet 1 | 246–271 Mo | 450–475 Mo | 181 Mo | 29,4–30,5 Mo | 30 Mo (1,5 M sommets) |
| trajet 2 | 490–601 Mo | 680–856 Mo | 219–224 Mo | 29,4–30,7 Mo | 76 Mo |
| trajet 3 | 999–1268 Mo | 1410–1499 Mo | 311–316 Mo | 31,1–32,2 Mo | 170 Mo (≈ 8,5 M sommets) |

Aux trajets 2 et 3 :

- le p95 des images va de 9,3 à 11,3 ms, et le p99 de 11,8 à 14,9 ms ;
- le max va de 13,9 à 59,2 ms ;
- sur 400 images, 0 à 3 dépassent 16 ms. Une image dépasse 50 ms dans trois
  phases sur six.

Au trajet 3 :

- la relève alloue 4,0 Go ;
- 2,7 Go passent par `hedgeGeometry.js`, dont 2,1 Go sont alloués par la seule
  fonction `face` ;
- `copyValues` prend 1 642 ms de fil principal, soit 30 % du temps actif de la
  phase.

### Banc court (`costs-bench --court`, montage, une passe)

| Lieu | Tas retenu | Pic de tas | Tuiles |
| --- | --- | --- | --- |
| campagne | 28 Mo | 227 Mo | 13, 0,72 Mo |
| montagne | 52 Mo | 334 Mo | 19, 1,64 Mo |
| ville | 40 Mo | 259 Mo | 17, 3,10 Mo |

Ce pic n'a pas été rapproché de celui de la sonde, qui mesure autrement.

### Ce qui reste en mémoire après le montage (inventaire des tampons retenus)

Les postes suivants sont les mêmes sur les trois lieux :

| Poste | Taille |
| --- | --- |
| réserve de la carte des sols (10 tableaux) | 42,8 Mo, dont 9,0 Mo pour la fenêtre `published` |
| `_data` | 9,0 Mo |
| `demCache` | 6,4 Mo |
| MNT proche, MNT lointain | 4,0 Mo chacun |
| terrain : position, normale, index | 3,8 Mo chacun |
| `roadMask` | 1,3 Mo |

Tampons retenus et tampons attribués par le parcours :

| Lieu | Retenus | Attribués |
| --- | --- | --- |
| campagne | 103,3 Mo | 98,1 Mo |
| montagne | 124,1 Mo | 119,0 Mo |
| ville | 107,4 Mo | 101,7 Mo |

### Commandes

Préparation de la copie figée :

- `git worktree add --detach` ;
- appliquer le diff du chantier ;
- copier les fichiers non suivis ;
- lier `node_modules`.

Le banc court se lance depuis cette copie, une fois par lieu :

```bash
cd /private/tmp/claude-501/s/962237823463/scratchpad/wp-base && node scripts/costs-bench.mjs --court --lieu station-montreuil-bellay
```

La sonde, avec ses valeurs par défaut (trois trajets, profils CPU et
allocations) :

```bash
node /private/tmp/claude-501/s/962237823463/scratchpad/sonde.mjs /private/tmp/claude-501/s/962237823463/scratchpad/wp-base station-montreuil-bellay /private/tmp/claude-501/s/962237823463/scratchpad/sonde/station
```

Variantes :

- montagne et ville : mêmes arguments, avec `saint-gervais` ou `lyon` et
  `--moves 1` ;
- passes sans profileur : ajouter `--alloc 0 --prof 0`.

La lecture d'un profil donne le temps propre et inclusif par fonction et par
fichier, puis les octets. `--alloc 0` limite au CPU, et `--filtre copyValues`
à une seule fonction :

```bash
node /private/tmp/claude-501/s/962237823463/scratchpad/analyse.mjs /private/tmp/claude-501/s/962237823463/scratchpad/sonde/station/trajet3 --top 6 --inclusif 1
```

Empreintes FNV-1a et inventaire des tampons retenus :

1. Lancer la commande ci-dessous sur `wp-base`.
2. La relancer sur `wp-essai`, avec la sortie `emp2/essai`.
3. Comparer les deux sorties avec `diff`.

```bash
node /private/tmp/claude-501/s/962237823463/scratchpad/inventaire.mjs /private/tmp/claude-501/s/962237823463/scratchpad/wp-base station-montreuil-bellay /private/tmp/claude-501/s/962237823463/scratchpad/emp2/base --moves 1
```

Le micro-banc de `copyValues` (piste 3) se relance aussi avec `sansU32` en
dernier argument :

```bash
node /private/tmp/claude-501/s/962237823463/scratchpad/copyvalues-bench.mjs 3000000 7
```

## 2. Pistes classées

Les pistes sont classées par gain sur effort, dans l'ordre des priorités.
Aucune ne change le nombre de maillages ni d'appels de dessin. C'est mesuré
pour les pistes 1 et 2, et vrai par construction pour les autres.

### Piste 1 — haies et rangs de vigne accumulés en tableaux typés

**Symptôme mesuré.** En campagne, le pic de la relève grandit à chaque trajet :

| Phase | Pic de tas | Pic tas + tampons |
| --- | --- | --- |
| trajet 1 | 246–271 Mo | 450–475 Mo |
| trajet 3 | 999–1268 Mo | 1410–1499 Mo |

Le tas retenu après GC reste pourtant entre 27,3 et 32,2 Mo.

**Cause.** Trois étapes s'additionnent :

- `src/layers/furnitureLayer.js:577` donne à chaque linéaire un
  `createProfileBuffer()` (`src/layers/ribbonGeometry.js:430`), fait de
  tableaux JS. La règle de l'en-tête de `facetBuffers.js` (« on accumule dans
  le format final ») ne s'applique pas aux linéaires du mobilier.
- `face` (`src/layers/hedgeGeometry.js:252`) y pousse chaque valeur comme un
  nombre de 8 octets. Elle crée en plus un tableau par face, pour sa boucle
  `for (const p of [a, b, c])`.
- `coloredProfileGeometrySteps` (`src/layers/profileGeometry.js:47`) recopie
  ensuite le tout.

**Correctif.** Il a été essayé sur copie : ≈ 35 lignes ajoutées dans deux
fichiers.

- Les genres `hedge` et `vineRow` (`FOLIAGE_LINEAR_KINDS`,
  `src/layers/furniture/catalog.js:286`) reçoivent trois accumulateurs
  `GrowingArray` (`src/layers/facetBuffers.js:28`), en Float32, Float32 et
  Uint32.
- `face` écrit directement dans `.data` après `reserve`.
- Avant `_applyLinearSteps` (`furnitureLayer.js:694`), la conversion reçoit
  des `subarray`.
- Les autres linéaires ne changent pas.

Deux écarts entre l'essai et la version à retenir :

- l'essai créait les accumulateurs d'avance, à 4 096 valeurs chacun. Il faut
  les créer à la première face, sinon chaque relève coûte 3 × 16 Ko par genre,
  même sans haie ;
- il garde aussi une table de tailles (`_foliageSizes`) et une variable
  `previous` qui ne servent à rien.

**Gain, mesuré par essai.**

En campagne, la copie figée a fait trois passes et l'essai une seule. L'essai
inclut la piste 2, soit 9 Mo de tampons retenus en moins.

| Phase | Pic de tas, figée → essai | Pic tas + tampons, figée → essai |
| --- | --- | --- |
| montage | 77–90 → 84 Mo | 180–216 → 201 Mo |
| trajet 1 | 246–271 → 68 Mo | 450–475 → 323 Mo |
| trajet 2 | 490–601 → 67 Mo | 680–856 → 486 Mo |
| trajet 3 | 999–1268 → 78 Mo | 1410–1499 → 871 Mo |

Ne changent pas, à part l'effet de la piste 2 :

- le tas retenu ;
- la mémoire GPU (91, 71, 76, 76 Mo) ;
- les appels de dessin (247, 123, 107, 48) ;
- le nombre de géométries ;
- le nombre de programmes.

La durée des trajets ne permet pas de conclure. L'essai a été plus court sur
les trois trajets, mais les passes de la copie figée s'écartent davantage
entre elles :

| | Trajet 1 | Trajet 2 | Trajet 3 |
| --- | --- | --- | --- |
| essai | 6,1 s | 7,2 s | 9,7 s |
| copie figée | 7,9–8,9 s | 7,9–12,7 s | 12,0–19,7 s |

En montagne et en ville, il y a peu de haies et pas de vigne : le gain y est
faible. Il n'y a de hausse nulle part, à condition que l'accumulateur naisse
à la première face. Ces deux lieux n'ont pas été mesurés avec l'essai
(section 5).

**Effort et risque** faibles. `appendBareVineRow`
(`src/layers/vineGeometry.js:76`) écrit par `push` dans le même tampon. Il sert
à l'option `hedges.vineRow.bare`, qu'aucun thème livré ne pose. D'après la
lecture du code, `GrowingArray.push` accepte ces arguments et arrondit de la
même façon. Ce cas n'a pas été exercé.

**Paysage.** L'empreinte FNV-1a de chaque linéaire, prise juste après sa
construction, couvre tous ses attributs et son index. Celle de la carte des
sols est prise en plus. Toutes sont identiques avant et après : 25 lignes au
montage, 13 au trajet 1. Une première série, sans la carte des sols, donnait
déjà 24 et 12 lignes identiques.

### Piste 2 — la fenêtre de publication de la carte des sols, gardée après l'élargissement

**Symptôme mesuré.** Après le montage, 103,3 Mo de tampons restent retenus. La
réserve de la carte des sols en garde 42,8 Mo, dans 10 tableaux. Parmi eux, la
fenêtre `published` (9,0 Mo) ne sert plus dès la seconde passe du montage.

**Cause.** `src/terrain/groundClassMap.js:1583-1585` ne prend la fenêtre que si
`size < CLASS_PIXELS`, donc en portée courte, à la première passe. À pleine
portée (`setReach(null)`, `src/worldComposer.js:506-510`), la carte publie son
image telle quelle. La fenêtre reste pourtant dans la réserve jusqu'à la fin
de la session.

**Correctif.** Il a été essayé sur copie : 6 lignes dans deux fichiers.

- Une méthode `drop(key)` dans `src/core/scratchArrays.js`, à côté de
  `clear()` (`:34`).
- Une branche `else { this._scratch.drop('published'); }` sur le `if` de
  `groundClassMap.js:1583`.

**Gain, mesuré par essai.** La réserve passe de 42,8 à 33,8 Mo (9 tableaux).
Tampons retenus en campagne :

| Phase | Avant → après |
| --- | --- |
| montage | 103 → 94 Mo |
| trajet 1 | 181 → 172 Mo |
| trajet 2 | 219–224 → 210 Mo |
| trajet 3 | 311–316 → 302 Mo |

L'inventaire trouve la même fenêtre de 9 Mo sur les trois lieux. Son retrait
n'a été mesuré qu'en campagne.

**Effort et risque** très faibles. Si le monde repasse en portée courte, la
fenêtre se réalloue une fois, comme aujourd'hui à la première passe.

**Paysage.** L'empreinte de `groundClass._data` est identique : `9bff35d6` au
montage, `22f95576` au trajet 1.

### Piste 3 — l'encodage des normales et des couleurs dans une fonction à part

**Symptôme mesuré.** `copyValues` (`src/layers/profileGeometry.js:8`) est la
première fonction du profil CPU des relèves en campagne. Son temps propre :

| Phase | `copyValues` |
| --- | --- |
| montage | 15 ms |
| trajet 1 | 303 ms |
| trajet 2 | 738 ms |
| trajet 3 | 1 642 ms, 30 % du temps actif |

Ce temps peut être rapporté au nombre de valeurs encodées pour le mobilier
linéaire, c'est-à-dire les sommets relevés par les empreintes × 6. Le coût par
valeur triple, puis quadruple :

| | `copyValues` | valeurs encodées | coût par valeur (borne haute) |
| --- | --- | --- | --- |
| campagne, montage | 15 ms | 1,45 M | ≤ 10 ns |
| campagne, trajet 1 | 303 ms | 9,58 M | ≤ 32 ns |
| montagne, montage | 69 ms | 1,53 M | ≤ 45 ns |

C'est une borne haute. Le temps compte aussi les copies simples (index, uv,
sol, voirie comprise), que le décompte des valeurs ignore.

**Cause.** La même boucle sert cinq usages :

| Ligne | Usage | Type de la cible |
| --- | --- | --- |
| `:78` | index | Uint16 ou Uint32 |
| `:108` | normales | Int8 |
| `:113` | couleurs | Uint16 |
| `:128` | uv | Float32 |
| `:133` | sol | Uint8 |

Une fois que `target[i] = …` a vu cinq types de tableau, V8 rend l'écriture
mégamorphe. Tout appel suivant paie alors l'accès générique, encodage du
feuillage compris.

Le cinquième type est vraisemblablement l'index Uint32 (`:77`, au-delà de
65 535 sommets) d'un ruban de voirie (`src/layers/roadNetwork.js:2030`,
`:2074`, `:2109`). Cela n'a pas été vérifié dans la page.

**Correctif.** Il n'a pas été essayé dans la page : ≈ 10 lignes, un fichier.

- Une seconde fonction, au même corps, sert aux deux encodages (`:108`,
  `:113`).
- `copyValues` garde les copies simples et perd `scale` et `minimum`.
- Une ligne de commentaire dit pourquoi les deux fonctions sont séparées.

**Gain.**

*Mesuré par essai, hors page.* Le micro-banc tourne sous node 22 :

- la boucle est reprise telle quelle ;
- les six usages de la page la préchauffent ;
- il traite 3 M sommets en 7 tours alternés.

Résultats :

- après une cible Uint32, la fonction partagée prend 808 ms, et la fonction à
  part 193 ms (× 4,2) ;
- sans cible Uint32, les deux sont à égalité : 194 contre 192 ms.

*Estimé à partir du profil, dans la page*, en ramenant le coût par valeur à
≈ 10 ns, celui du montage en campagne (gain sur le fil principal) :

| Lieu | Gain estimé |
| --- | --- |
| campagne | ≈ −200 ms au trajet 1, ≈ −500 ms au trajet 2, ≈ −1,1 s au trajet 3 |
| montagne | ≈ −50 ms au montage, ≈ −65 ms au trajet 1 |
| ville | rien (5 et 1 ms) |

Ce temps est découpé en pas coopératifs. Le gagner raccourcit la relève, donc
la bulle complète arrive plus tôt. Il ne retire pas de pic d'image.

**Effort et risque** très faibles : l'arithmétique reste la même, sans aucune
allocation de plus. Le gain sous JavaScriptCore (Safari) n'est pas connu.

**Paysage.** Le micro-banc produit des sorties identiques octet pour octet :
Int8 et Uint16, 9 M valeurs chacune. L'empreinte dans la page n'a pas été
prise (section 5).

### Piste 4 — faces plates écrites directement au format final (estimée)

**Symptôme.** Même avec la piste 1, le pic tas + tampons du trajet 3 en
campagne reste à 871 Mo, alors que le tas seul ne dépasse jamais 78 Mo. Les
tampons portent donc au moins 793 Mo à cet instant. On estime, sans l'avoir
mesuré, qu'il s'agit pour l'essentiel de ceux du feuillage. Au moment de la
conversion, un sommet plat cumule trois coûts :

| Poste | Taille par sommet |
| --- | --- |
| l'accumulateur | 28 octets, jusqu'à 56 avec la marge de croissance |
| les tableaux Float32 de la conversion (positions, couleurs, normales) | 36 octets |
| l'encodage | 9 octets |

**Cause.** La conversion (`src/layers/profileGeometry.js:47`) désindexe
(`:49`, `:57`), recalcule une normale par sommet et encode après coup. Or
`face` connaît déjà ses trois sommets.

**Correctif.** Il n'a pas été essayé (≈ 80 lignes). Pour les genres plats,
`face` écrit directement :

- les positions en Float32 ;
- la normale en Int8 ;
- la couleur en Uint16.

Cela fait 21 octets par sommet, sans index ni conversion. Il faut reproduire
à l'identique :

- la normale : `cross(c − b, a − b)` sur les positions arrondies en float32,
  stocké en float32, multiplié par 1/longueur, puis `round(×127)` et borné ;
- la couleur : `fround`, puis `round(×65535)` ;
- le repli en Float32 quand une teinte sort de [0, 1] (`unitColors`). Dans
  `face`, la lumière peut devenir négative dès que `shade` dépasse 2,25 ;
- la normale nulle d'une face dégénérée.

**Gain, estimé à partir du profil.**

- Au pire moment, doublement de l'accumulateur ou fin de conversion : 21 à
  38 octets par sommet. Pour les ≈ 8,5 M sommets du trajet 3, cela fait
  ≈ 0,2 à 0,3 Go.
- À l'instant de la conversion : plus de 50 octets par sommet.
- En temps : la piste retire la conversion du feuillage et sa part
  d'encodage. `coloredProfileGeometrySteps` prend 51 ms au trajet 1, 121 ms au
  trajet 2 et 336 ms au trajet 3.

**Effort et risque** moyens : il faut reproduire l'arrondi bit à bit. La piste
ne couvre les cinq autres genres plats (`FLAT_SHADED_LINEAR_KINDS`,
`catalog.js:275`) que si leurs écrivains posent eux aussi un index identité.
Cela n'a pas été vérifié.

**Paysage.** À prouver avec les mêmes empreintes que pour la piste 1.

### Hypothèses (non essayées)

**Piste 5 — les autres linéaires facettés en tableaux typés.**

- *Symptôme* : `roadsideRelief` (déblais, murs, glissières) alloue 50 Mo au
  trajet 1 en montagne et 59 Mo en campagne, en inclusif, déchets compris. Il
  passe par le même `createProfileBuffer` (`furnitureLayer.js:577`).
- *Correctif* : celui de la piste 1, étendu aux genres dont l'écrivain peut
  écrire en tableau typé.
- *Gain* : un ordre de grandeur sous la piste 1. En fin de montage en
  montagne, `rockCut` (61 590), `fillWall` (90 360) et `dryStoneWall`
  (42 396) font ≈ 194 000 sommets. Au trajet 1 en campagne, `vineRow` en fait
  1,5 M.
- *Effort* : selon les écrivains (`facetJitter`).
- *Paysage* : mêmes empreintes que pour la piste 1.

**Piste 6 — le marquage au sol.**

- *Symptôme* :
  - `appendMarkingQuad` (`src/layers/roadMarkings.js:221`) crée cinq tableaux
    par quad, pour sa boucle sur `[[a, from], [a, to], [b, from], [b, to]]`.
    Cela fait 29 Mo de déchets par relève en montagne.
  - `markingBuffer` (`src/layers/roadNetwork.js:1742`) est un
    `createProfileBuffer` en tableaux JS. `streetLayer.js:178-180` passe déjà
    par `createProfileStore`.
- *Gain* : une hypothèse, bornée par le coût total du GC (section 4).
- *Dans la même famille, non lus* : `spread` (34 Mo), `openToTrend` (12 Mo)
  et `pop` (10 Mo), dans `src/layers/roadProfile.js:256`, `:321` et `:597`.

## 3. Pistes qui touchent l'image (décision de l'auteur)

**Rangs de vigne sans plafond.** `rowsFull`
(`src/layers/furniture/parcels.js:459`) ne plafonne ni la vigne ni le verger.
La portée est `FURNITURE_RADIUS_M` (`parcels.js:59`, `:520`).

À ≈ 800 m du départ du banc, au trajet 3, le maillage `vineRow` atteint :

- ≈ 8,5 M sommets, soit ≈ 2,8 M triangles et 170 Mo au format final ;
- contre 1,5 M sommets au trajet 1.

La scène passe de 29 M triangles au trajet 1 à 34 M au trajet 3. Le GPU suit
avec une relève de retard : 57 Mo envoyés au trajet 2, 103 Mo au trajet 3, et
un pic à 174 Mo.

Trois options réduiraient la mémoire, l'envoi et les triangles :

- un plafond ;
- une portée plus courte ;
- un rang lointain simplifié.

Toutes changeraient le paysage.

## 4. Examiné et écarté

- **Garder les tuiles décodées d'une passe à l'autre** (`vectorTileSource.js`) :
  moins de décodage contre plus de mémoire, ce que la règle interdit.
- **Fuite apparente** (tampons retenus 103 → 316 Mo) : ce n'est pas une fuite.
  - La sonde mesure à la fin de la relève, avant le rendu qui envoie le
    nouveau décor au GPU et libère sa copie (`releaseAfterUpload`). Les envois
    GPU de la phase suivante le montrent.
  - Les tampons retenus comptent donc ce décor, vigne comprise (30, 76,
    170 Mo).
  - Le tas retenu et le nombre de géométries restent stables.
- **Pré-réserver l'accumulateur d'après la relève précédente** (en-tête de
  `facetBuffers.js`) : essayé. Cela réserve ≈ 45 Mo pour un rang de vigne vide
  à la seconde passe du montage. C'est une hausse de RAM.
- **Les 33,8 Mo de réserve restants** de la carte des sols : voulus, car
  WebKit garde le plus haut niveau atteint.
- **MNT proche et lointain** (4,0 Mo chacun) : deux zooms distincts
  (`atZoom`), pas un doublon.
- **Maillage du terrain et matrices d'instances gardés côté page** : voulu,
  car ils sont relus après l'envoi.
- **Allocations éphémères** : zone saine. Le GC coûte 108 à 193 ms par relève
  au trajet 1, et 305 ms au trajet 3 en campagne, pour des phases de 4,8 à
  19,7 s. Sont concernés :
  - `randomStream`, dans `groundSeed.js:44` : 180 Mo au trajet 3 ;
  - `distanceToSegment`, `collect`, `nearestWithin` et `_roadCutWithMask`.
- **`advance` en montagne, au p95 (4,2 ms)** : c'est le budget de
  reconstruction du terrain (4 ms, `src/terrain/terrainBubble.js:72`),
  consommé en entier.
  - Accélérer `_roadCutWithMask` (27 ms échantillonnés) réduirait le nombre
    d'images concernées, pas ce p95.
  - Le p99 (7,5 ms) dépasse le budget. Ce dépassement n'a pas été attribué
    (section 5).
- **Tout précompiler** (programmes) : cela déplace le coût vers la première
  image et garde des programmes inutiles. C'est contraire à la règle.
- **Couper `checkShaderErrors`** : cela déplace l'attente sans la réduire.
- **`bufferData` et `getProgramInfoLog` en tête des profils** : ce sont des
  artefacts du rendu logiciel (SwiftShader).
- **Nombre de géométries qui varie** (82 à 91 selon la passe) : il dépend du
  moment de la mesure, pas de l'essai.
- **`GrowingArray`** (`facetBuffers.js:28`) : rien à gagner aujourd'hui.
  - Il écrit dans quatre types de tableaux (Float32, Int8, Uint16, Uint32) et
    reste donc polymorphe, sous la limite de V8.
  - Un cinquième type ferait basculer `push` et `pushFrom`, comme
    `copyValues` (piste 3).

## 5. Ce qui n'a pas pu être mesuré, et comment le faire

- **Piste 3 dans la page.**
  1. Appliquer la séparation sur une troisième copie.
  2. Lancer la sonde (`--moves 3`) sur la campagne.
  3. Comparer le temps propre de `copyValues` et du nouvel encodeur, trajet
     par trajet.
  4. Prendre les empreintes avec `inventaire.mjs` et les comparer avec `diff`.
  5. Pour savoir ce qui rend la fonction mégamorphe, compter les index Uint32
     créés à `profileGeometry.js:77`, en enveloppant la conversion dans la
     page.
- **Pistes 1 et 2 en montagne et en ville.** Elles sont établies par
  construction, pas mesurées. Il faut la même sonde et le même
  `inventaire.mjs` sur chaque lieu.
- **Piste 4** : jamais essayée.
- **Gain de temps de la piste 1** : la variation des durées entre passes le
  masque. Il faudrait des profils CPU sur l'essai, pour comparer le temps
  propre de `face`, de la conversion et du GC.
- **Les images lentes isolées** : 45,8 ms en ville au trajet 1, 41 à 59 ms aux
  trajets 2 et 3 en campagne, et `advance` au-delà du budget en montagne (p99
  7,5 ms). Leur cause n'a pas été établie ; un GC majeur, un envoi au GPU ou
  une compilation de programme sont possibles. La sonde ne garde que des
  centiles. Il faudrait relever l'instant de chaque image lente, puis lire le
  profil CPU sur cette fenêtre (`analyse.mjs --de <ms> --a <ms>`).
- **Coût GPU d'une image** (`scripts/frame-bench.mjs`) : lancé sur aucun lieu.
  Seul l'inventaire de scène est connu. En montagne, la dernière image du
  montage compte 60 M triangles dans la scène, 4 080 maillages et 718 appels.
- **Ralentissement « téléphone »** (`--cpu 3` de la sonde) : non lancé.
- **Vrai téléphone et Safari** : on ne connaît ni le seuil où l'onglet est
  tué, ni le comportement de JavaScriptCore pour la piste 3. Il faut les
  relever avec l'inspecteur web de Safari (Timelines, mémoire) sur un iPhone
  branché, en campagne, avant et après les pistes 1 et 3.
- **Réseau** : le banc sert les tuiles en local, sans latence. Le coût réel du
  chargement des tuiles n'a pas été mesuré.
- **Banc long** : non lancé, comme demandé. Le banc des coûts n'a tourné
  qu'avec `--court`.
