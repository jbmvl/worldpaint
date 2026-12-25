# src/terrain — le sol

| Fichier | Ce qu'il fait |
| --- | --- |
| `terrainBubble.js` | la bulle de terrain : maillage, anneaux, marche des falaises et déblai de la chaussée |
| `farRelief.js` | le relief lointain : une nappe grossière au-delà de la bulle, une matière par sommet, en aplat aux lisières coupées dans les mailles, montée seulement là où le relief a de l'amplitude |
| `farCover.js` | la matière de chaque sommet du lointain : occupation du sol des tuiles au zoom du MNT lointain, sinon le trou du pays par les règles de la carte du sol |
| `reliefShadow.js` | l'ombre que le relief porte, sur toute l'étendue du lointain : pour chaque sommet de sa grille, la cote au-dessus de laquelle on voit le soleil, lue au fragment par `environment/sunShadowChunks.js` |
| `farRivers.js` | les rivières du lointain : un ruban continu posé sur la nappe, tiré des traits `waterway` |
| `terrainMaterial.js` | le shader du sol — il lit la carte des matières |
| `snowCover.js` | le manteau neigeux (`terrain.snow` du thème) : part de neige par l'altitude, festonnée, si le thème le règle (`noise`), par un bruit ancré au monde, refusée aux pentes raides et aux glaciers (matière `ice`, déjà blanche) ; le même GLSL dans la bulle et le lointain, et sa jumelle CPU (`snowShareAt`, `snowBuriesAt`) pour ce qui se pose ou pousse au sol |
| `iceCover.js` | la glace des eaux du sol (`terrain.ice` du thème) : l'eau gèle où `snowSettled` (pente nulle) dit le sol tout blanc à sa cote ; mêmes uniformes dans la bulle et le lointain |
| `canopyRise.js` | le couvert relevé au loin : la hauteur moutonneuse qu'un bois prend au-delà de quelques centaines de mètres, lue par le sol et par les arbres qui s'y plantent |
| `lowPolyGrain.js` | le grain low poly géométrique du sol (bruit, fondu de distance, bosse le long de la normale) — câblé par matière dans `terrainMaterial.js`, réglages dans `SURFACE_LOOK` |
| `transportEarthworks.js` | remblais doux et tranchées des franchissements, dans le terrain commun ; butte au-dessus des voûtes à nu, plancher du déblai derrière les portails |
| `roadCut.js` | l'entaille du terrain sous une chaussée ou une voie ferrée, et son remblai en terre |
| `waterRelief.js` | niveaux des lacs, profil des rivières et raccord terrestre des berges |
| `waterLips.js` | la marche d'une retenue (lac à indice d'ouvrage) : où court son barrage |
| `roofCut.js` | le sol rendu sous une emprise de bâtiment dont le MNT a gardé le toit |
| `groundClassMap.js` | la carte des matières et des cultures, rasterisée pour toute la scène |
| `groundClassFinish.js` | la finition de la carte relue : identifiants et signatures, bords réparés, lits et emprises reposés, contours. Sans three ni thème : il se charge aussi dans le worker |
| `groundFinisher.js`, `groundFinishWorker.js` | cette finition hors du fil principal quand un worker est chargé, sur le fil sinon, au même résultat |
| `surfaceContours.js` | les limites de la carte redessinées en traits : chaînes, simplification, distance au trait |
| `surfaceClassification.js` | ce qu'une entité de tuile **dit** du sol |
| `rockFill.js` | quels triangles de la bulle sont de la roche, triangle entier, par la pente de leur facette (et les facettes raides prises entre deux de roche) : marqués à la construction, passés au shader dans `roadMask` au-delà de 1 |
| `steepGap.js` | le versant que la matrice sèche cède à sa matière de pente : pente du MNT pur, seuil bruité ancré au monde, isoligne peinte par `groundClassMap` |

## Avant de modifier `groundClassMap.js` (~1800 lignes)

C'est la source unique de ce dont le sol est fait : le shader, la végétation,
l'herbe, les cultures et le mobilier lisent tous la même carte au même endroit.
Elle fait trois choses qui tiennent ensemble et qu'on ne sépare pas à la
légère — peindre (`rebuildSteps`, `_paintPavementSteps`), encoder et réparer
(`surfaceFill`, `SURFACE_SIGNATURES`, `repairSurfaceEdges`), échantillonner
(`surfaceAt`, `shareOf`, `woodAt`, `cropAt`…). La signature et la réparation
sont l'une la raison d'être de l'autre : elles défont le lissage du canevas, et
les lire séparément ne veut rien dire.

Une fois réparée, la carte passe par `surfaceContours.js`, qui ne connaît que
des étiquettes entières : il retrace chaque limite en trait et écrit la distance
au trait (bleu) et la matière d'en face (alpha), là où étaient la signature et
l'alpha plein du canevas. Le shader interpole cette distance signée, puis casse
le trait en segments de `edgeStepM` (`edgeWarp`). Le détail est dans
`docs/surfaces.md`, « le pas de la carte ».

À part de la carte elle-même : `poolShareAt`, le pendant CPU du bruit de
flaque que `terrainMaterial.js` découpe en GLSL — même champ, mêmes constantes
partagées (`POOL_NOISE_STRETCH`, `POOL_SCALE_RATIO`, `POOL_EDGE_SOFTNESS`),
pour que `vegetationLayer` sache où l'eau affleure sans
relire une seconde vérité.

Ce qui en est sorti, parce que c'est de la lecture pure et qu'on y va souvent :
**`surfaceClassification.js`**. Pour changer ce qu'une classe `landuse` ou
`landcover` peint au sol, quelle eau compte, ou ce qu'un cours d'eau pose,
c'est là — pas dans la carte. Les fonctions y sont pures et testables seules.

Deux pièges :

- **l'ordre de `SURFACE_KINDS` est gravé** : l'identifiant est peint dans un
  canal 8 bits et relu par le shader comme par les couches. Le changer repeint
  une lande en éboulis. Ajouter une matière veut dire : une ligne ici, une
  ligne dans `SURFACE_LOOK` (thème), et une signature qui tient le test d'écart.
- **l'eau est une matière du sol**, pas une surface posée dessus. Il n'y a pas
  de plan d'eau dans la scène.
- **la rugosité d'une matière est géométrique**, pas une texture : le sommet
  est bosselé le long de sa normale (`lowPolyGrain`), et la facette qui en
  résulte est lue par dérivées d'écran. Une matière se règle par
  `grainCellM`/`grainAmplitudeM` dans le thème, jamais par un relief inventé au
  fragment — celui-là avait été retiré parce qu'un relief sans relevé
  d'altitude fourmille avec l'observateur. La roche a en plus une entrée
  `grain` à part (`uRockGrain`) : celle que toute paroi prend sur la seule foi
  de sa pente, quelle que soit la matière lue.
- **la carte des matières est plane, et ne peut rien dire d'une paroi
  verticale.** Un texel fait 2,67 m ; une falaise de quarante mètres n'occupe
  que trois mètres d'emprise au sol, soit un liseré que le tracé du contour
  noie dans ce qui l'entoure — et toute la hauteur de la paroi se texture
  depuis ce liseré, donc s'étire. Ce qu'une surface raide doit porter se décide
  par la **pente** (`slopeStart`, `slopeEnd` dans le thème), qui la décrit
  exactement : c'est par là qu'arrivent la teinte de roche et son grain.
  La teinte se décide par triangle entier, sur sa facette (`rockFill.js`) :
  lue aux sommets, la pente se moyenne avec le plat voisin sur une paroi
  qu'une maille ne tient pas, et une coupe dans le triangle y dessine des
  dents. Le grain de roche, lui, suit encore la pente aux sommets.

## Ce qui déforme le relief lu

Dans cet ordre : le **sol sous un toit** que le MNT a gardé (`roofCut`, sous
une emprise `building` d'OSM seulement : sans elle, une citadelle aux murs
verticaux ne se distingue pas d'une tour), les
**niveaux d’eau** (`waterRelief`), les **terrassements des franchissements** (`transportEarthworks`), puis le
**remblai** et le **déblai** des chaussées (`roadCut`). Le remblai passe avant : le déblai de toute chaussée
voisine le reprend, il ne recouvre jamais une voie.

Une falaise n'en fait pas partie : le MNT la porte déjà, et une marche tirée
des traits `natural=cliff` dressait des aiguilles là où plusieurs traits se
suivent. Une falaise, relevée ou non, est la pente que le MNT donne, avec la
teinte et le grain de roche que cette pente appelle.

Trois lectures en découlent : le **MNT brut** (`rawSurfaceElevationAtLocal`) ;
le **terrain naturel** (`naturalElevationAtLocal`), toits retirés et niveaux
d’eau compris, déblai exclu, sur lequel se dressent les plates-formes et que
lit le relief de rive ; la **surface affichée** (`surfaceElevationAtLocal`),
tout compris, pour le reste du décor.

Dans l’emprise de l’eau, sa cote prime aussi sur un terrassement voisin.

Ces déformations sont des fonctions **pures de la position au sol** : c'est ce qui
permet à deux tuiles voisines de s'accorder au bord sans se consulter. Une
déformation qui dépendrait de la tuile courante, de l'ordre de parcours ou de
la position de l'observateur ouvrirait une crevasse à chaque jointure.

## Deux largeurs de déblai, et on ne les confond pas

`roadCut.js` en porte deux :

- `ROAD_CUT_M` — l'**emprise**, l'accotement excavé tel qu'un terrassier le
  laisse. C'est ce que le paysage garde libre, et ce dont `roadCorridor` tire
  sa marge.
- `cutBenchAt(pas)` — le **fond plat réellement creusé**, au moins une maille
  de terrain. Plus étroit, il peut ne contenir aucun sommet de la maille : le
  triangle enjambe alors la chaussée et sa corde passe au-dessus.

Le pas est celui de la maille la plus grossière qui soit entaillée
(`ROAD_CUT_MAX_RING`), et non celui de la tuile où l'on creuse — sinon la
largeur du fond plat changerait avec l'anneau, donc avec la caméra.
`terrainBubble` publie la cote une fois pour toutes en `cutBenchM`, et ce qui
borde une chaussée la lit là : l'index des routes (`roadNetwork`) pour sa
marge, la falaise du déblai (`roadsideRelief`) pour le pied de sa paroi, le
masque du grain low poly (`roadCutMaskAt`) pour son emprise.
