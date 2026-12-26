# src/layers — ce qui se pose sur le terrain

Une couche lit des entités de tuile (et parfois l'index publié par une autre
couche), décide ce qui existe, et ajoute des maillages à la scène. L'ordre et
les dépendances sont écrits **une seule fois**, dans `worldComposer.js` : on ne
les devine pas ici, et une couche n'en importe pas une autre pour lui demander
son état.

## Les familles

| Fichier | Ce qu'il fait |
| --- | --- |
| `roadGraph.js` | recoud les chaussées, arrondit leurs brisures, relève les carrefours (un carrefour est un **nœud**, pas une image) |
| `roadProfile.js` | le profil en long : aplanit le réseau au sol comme un seul graphe (`gradeRoadNetwork` — un nœud partagé n'a qu'une cote, les voies qui se longent un plan commun, la chaussée posée sur la tendance du relief lissé en mètres), lisse les ponts sous les contraintes de leurs accès, publie les portions suspendues et les lignes dont le terrain porte le remblai (`earthFill`) |
| `roadGraphMemo.js` | le graphe d'un jeu de tuiles gardé d'une reconstruction à la suivante : seul ce qui dépend de l'observateur se recalcule |
| `roadNetwork.js` | les rubans de chaussée, leur plate-forme, l'index publié |
| `roadStyle.js` | ce qu'une entité `transportation` dit de sa chaussée (profil, largeur, sens, retranchée en ville ou non) : lecture pure, partagée avec la carte du sol, le bâti et `townRoads.js` |
| `roadJunctions.js` | la surface d'un carrefour : les bandes de ses bras, leurs arrondis et joints, réunis ; ses bouches, la découpe des rubans, ses cotes, qui cède le passage |
| `junctionMemo.js` | les surfaces de carrefour gardées d'une construction à la suivante, reconnues à leurs morceaux posés au sol |
| `junctionPolygons.js` | géométrie plane des surfaces : union d'anneaux (îlots compris) et triangulation de Delaunay |
| `roadRoundabouts.js` | reconnaît un giratoire (une face du graphe petite et ronde) : il est publié comme **un** carrefour, dont l'anneau entier entre dans la surface |
| `roadEdges.js`, `roadCorridor.js` | la rive de la chaussée, et l'emprise que le décor ne franchit pas |
| `transportCrossings.js` | profils routiers et ferroviaires aux franchissements ; préserve les accès et les passages à niveau |
| `tunnelSeams.js` | fermeture des dégagements des portails par intersection avec les triangles du terrain publié |
| `transportTunnels.js`, `tunnelGeometry.js` | interprétation des passages, regroupement des galeries voisines et section de voûte partagée |
| `tileEntities.js` | une vue de la source de tuiles où les polygones `landuse`/`landcover` coupés par une frontière de tuile sont recousus en une entité, rendue une fois et partagée par la carte du sol et le mobilier |
| `townRoads.js` | le filtre unique des voies que l'habitat ne dessine pas : une vue de la source de tuiles sans chemins, voies piétonnes ni dessertes secondaires dans les emprises bâties (`roadUrban`) ; chaussées et emprise routière du sol la lisent |
| `roadWorks.js`, `bridgeLayer.js` | ponts et tunnels : un état de la chaussée, pas une classe de route ; la voie et la travée ne choisissent que l'habillage (passerelle, petit pont, ouvrage) |
| `roadMarkings.js`, `roadBundles.js` | marquage au sol, voies qui se longent |
| `railwayLayer.js` | la voie ferrée et sa caténaire ; publie sa propre emprise et les voies que parcourent les trains |
| `buildingLayer.js`, `buildingInterpretation.js`, `roofGeometry.js`, `buildingCharacterGeometry.js` | le bâti, la reconnaissance des murailles, les toitures, les baies religieuses et les tours de château |
| `buildingLooks.js` | l'habillage d'une personnalité en couleurs linéaires, surchargé par le pays ; lu par le bâti proche et la silhouette lointaine |
| `towerGeometry.js` | proportions et couronnements d'un clocher ou d'un minaret, partagés de même |
| `panelGeometry.js` | les pans d'un mur versés dans un accumulateur : vertical, en bande, quelconque |
| `cityBlock.js` | l'immeuble de grande ville, pour une palette qui porte un `block` : ce que regarde chaque pan (rue, cour, mitoyen), comble à la Mansart sur l'empreinte réelle, corniche, balcons filants ; `buildingLayer` l'appelle |
| `surveyedBuilding.js` | les grands édifices bâtis sur les volumes qu'OpenStreetMap leur relève (`core/landmarks/`, chargés par `core/surveyedLandmarks.js`) : plan pur gardé en mémoire, pose sur le terrain ; `buildingLayer` l'appelle et publie `surveyedSites` |
| `publicFacade.js` | pilastres, corniche, fronton et horloge d'un édifice public, pour une personnalité qui porte un `order` |
| `buildingColour.js` | la couleur de façade portée par les tuiles, mêlée à la palette |
| `monumentLayer.js` | les monuments qui ont leur propre modèle (`core/monuments.js`, `models/`) ; le bâti, le mobilier et les points nommés laissent leur carré libre |
| `footprintOverlap.js` | les emprises au sol qui se chevauchent, réglées avant `buildingLayer` : enveloppe creusée par sa partie, la plus basse qui cède, mur mitoyen épargné ; différence de polygones simples (Greiner–Hormann) |
| `ruinGeometry.js` | les ruines antiques sur leur emprise, ou sur un gabarit dans leur enclos historique (centré sur le point, sans enclos) quand elles n'en ont pas : temple, théâtre, amphithéâtre ou murs arasés, choisis par le nom puis la forme |
| `farLandmarkGeometry.js` | la silhouette lointaine d'une église, d'un château, d'une mosquée ou d'une ruine (masse seule, gabarit `personalities.<kind>.far` du thème sans emprise, clocher aux proportions du bâti proche), versée dans un tampon à facettes ; aucune couche ne la pose encore — banc `demo/lab/far-landmarks.html` |
| `windowFamilies.js` | la famille de baies d'un bâtiment (maison, bourg, immeuble de ville, barre, tour, atelier) et ses cotes tirées par bâtiment ; `buildingLayer` pose la grille (`appendOpenings`) ou le vitrage continu (`appendGlazing`) |
| `buildingInfill.js` | le semis des maisons là où le pays dit son bâti mal relevé (`sparse`) : rend des anneaux, que `buildingLayer` bâtit comme ceux des tuiles ; cotes contrôlées par `scripts/buildings-audit.mjs` |
| `streetLayer.js`, `streetMasonry.js` | bordures, caniveaux et joints des rues et des carrefours |
| `gardenLayer.js` | clôtures et buissons de maison |
| `vineGeometry.js` | le rang de vigne taillé, pour un thème qui pose `hedges.vineRow.bare` (aucun thème livré ne le pose) : un cep par lobe d'été — tronc, bras sur le fil, coursons — au budget d'un lobe |
| `facetBuffers.js` | les tampons des maillages fusionnés à facettes (bâti, fenêtres, jardins, voirie de rue) : accumulés en tableaux typés, normale sur un octet et couleur sur seize bits, pans indexés, copie côté page rendue après l'envoi au GPU — donc **illisibles ensuite** ; le mobilier linéaire (haies, vignes, murets) y passe aussi par `packColoredGeometry` |
| `terraceMeshes.js` | tables de terrasse du bâti, en instances par case |
| `cellMeshes.js` | un grand maillage fusionné (bâti, voirie de rue) dessiné par cases de 96 m : l'index est rangé par case, chaque case a son maillage aux tampons **partagés**, et three.js élague hors champ, caméra comme carte d'ombres. La case ne décide que de ce qui part au GPU, jamais de l'image |
| `lotMeshes.js` | les maillages d'une couche bâtie par lots (bâti, rues, jardins) : chaque relève n'ajoute que le sol nouveau et retire les colonnes rendues ; le partage du sol est dans `core/decorLot.js` |
| `visibleBlocks.js` | un maillage laissé d'un seul tenant (sol, lointain, voirie, rail, ouvrages, jardins, mobilier, blocs de végétation) dont seules les plages d'index ou d'exemplaires vues partent au GPU, image et ombre chacune avec son champ. L'ordre de dessin ne change jamais ; un sommet que le shader déplace doit tenir dans la marge des boîtes (`reach`, `rise`) |
| `vegetationLayer.js`, `cropLayer.js` | arbres, cultures |
| `standThinning.js` | l'éclaircie qui tient le budget d'arbres d'une tuile sans marche de densité à sa frontière |
| `vergeStrips.js` | la bande entre une chaussée et sa haie ou son muret de bas-côté : publiée par le mobilier, le champ n'y pousse pas et la carte du sol la repeint en herbe |
| `furnitureLayer.js` + `furniture/` | tout le mobilier — voir ci-dessous |
| `faunaLayer.js`, `faunaMotion.js`, `faunaCrossing.js`, `lifeLayer.js` (+ `batFlight.js`, `fireflies.js`, `starlings.js`, `swallows.js`), `tractorLayer.js`, `trainLayer.js` | ce qui bouge |
| `lighthouseLight.js` | le feu d'un phare : halo et faisceaux tournants, alimentés et avancés par `furnitureLayer` |
| `obstacleLights.js` | les balises rouges nocturnes des antennes et éoliennes : flash commun, halos occultés par le relief, alimentés et avancés par `furnitureLayer` |
| `chimneySmoke.js` | la fumée d'une cheminée de toit sur trois, l'hiver seulement (`share` du thème) : bouffées douces face caméra en une passe, montée et dérive au vent dans le shader, alimentées et avancées par `buildingLayer` |
| `fireworks.js` | les feux d'artifice lancés par l'application (`World.launchFireworks`) : un programme tiré d'une graine, un maillage instancé par tir, tout le mouvement dans le shader |
| `cemeteryGhosts.js` | les fantômes nocturnes des cimetières hantés : quads face caméra dessinés dans le shader, flottement sans réécriture de matrice, alimentés et avancés par `furnitureLayer` |
| `waterSteps.js` | le barrage des retenues (`terrain/waterLips.js`) : un maillage fusionné au matériau du mobilier |
| `coast.js` | la distance à la mer (nappes `ocean`) — c'est elle qui met des mouettes dans le ciel |
| `settlement.js` | l'habitat : emprises habitées, lieux nommés, `UrbanMask`, `FabricIndex` (compte de bâtiments, et « dans ou contre un bâtiment » par les anneaux publiés par `buildingLayer`) |

## Le mobilier

`furnitureLayer.js` **coordonne** : il tient les accumulateurs (une géométrie
fusionnée par matière linéaire, un `InstancedMesh` par forme ponctuelle),
l'emprise routière, la pose d'un objet (`_place`, `_placeBeside`), les haies,
le rendu et les animations. Il appelle chaque famille dans l'ordre, dans
`rebuild`.

**Ne lui ajoute pas une règle de famille.** Pour un nouveau type de mobilier,
identifie d'abord sa famille :

| Module | Sa question |
| --- | --- |
| `furniture/roadsideRelief.js` | ce que le **relief** impose à une chaussée : falaise de déblai, mur de soutènement, glissière et garde-corps |
| `furniture/roadsideFurniture.js` | ce qui accompagne une chaussée sur sa **longueur** : éclairage, poteaux et ligne aérienne, bornes, panneaux, balises, entrée d'agglomération, alignements, haies et murets de bas-côté |
| `furniture/junctionFurniture.js` | ce qu'un **carrefour** porte : feu tricolore, panneau de priorité |
| `furniture/parcels.js` | ce qui se lit sur une **parcelle** : contour (haie, muret, clôture), semis, rangs de vigne, cour de ferme, repères d'emprise urbaine |
| `furniture/townTrees.js` | ce qui **pousse** dans l'habitat : arbres clairsemés d'un parc, d'une place piétonne (avec ses bancs) et d'un bourg sur son sol d'habitat (`settled`), sur une maille mondiale, triés par distance |
| `furniture/townPlots.js` | ce qui garnit un **vide** de la ville et une place piétonne : piazza, parc, placette ou recoin selon la place libre et le sol, après recentrage du point semé dans son vide |
| `furniture/christmasMarket.js` | le **marché de Noël** d'une grande place piétonne de ville : disposition pure des chalets (allée ou U, centre libre) et pose, selon `theme.furniture.christmasMarket` |
| `furniture/christmasGarlands.js` | les **illuminations** de Noël : guirlandes de couleur des façades sur rue et traversées à motifs entre deux façades qui se font face, selon `theme.furniture.christmas.garlands` ; les façades viennent de `buildingLayer.garlandFacades` |
| `furniture/parcelFauna.js` | qui **vit** dans une parcelle : troupeau, gibier, carnassier — et le circuit qu'il suit ; et qui vit **hors** parcelle, sur les matières ouvertes (lande, pré salé, estive) qu'aucun contour ne ferme ; les colonies de flamants des zones humides |
| `furniture/cemetery.js` | l'habillage d'un cimetière : mur, portail, tombes, robinet, et ses fantômes s'il est hanté |
| `furniture/landmarks.js` | les **repères** : moulin et château d'eau d'un bourg, pierres, éoliennes, pylônes, antennes de sommet, phares, arbres de crête |
| `furniture/gapTrees.js` | l'**arbre isolé** du trou : semé sur une maille mondiale, à la densité du sol du pays |
| `furniture/caneBrakes.js` | la **canne de Provence** : massifs de touffes le long des routes de plaine et des berges, présence par matrice |
| `furniture/roadsideWild.js` | les plantes naturalisées du pays au **bord des routes**, en ville comme en campagne : un point par maille mondiale, retenu dans la bande de bas-côté |
| `furniture/roosts.js` | où **dort** un vol d'étourneaux : à la lisière du bois qui fait face à la route — `lifeLayer` ne fait que le lever |
| `furniture/biomeDebris.js` | ce qu'une **matière du sol** laisse traîner : blocs de lande et de maquis, souches de bois, joncs de marais, bois flotté — semé par nom de matière, pas par pente ; et, sur la même grille, les plantes naturalisées du pays (figuier de Barbarie, euphorbe, agave) sur les matières de sa matrice |
| `furniture/winterFurniture.js` | ce que l'**hiver** ajoute à l'habitat, selon le thème : bonshommes de neige (jardins, places, là où il y a de la neige), sapin de Noël des places, étoile de Noël de certains lampadaires |
| `furniture/pointsOfInterest.js` | ce que la couche `poi` porte nommément : abribus, fontaine, lavoir, monument, tour |
| `furniture/catalog.js` | les listes et les plafonds : `POINT_ITEMS`, `LINEAR_KINDS`, `FURNITURE_LIMITS`, les portées partagées |

Chaque module exporte des fonctions qui prennent la couche en premier argument
(`buildParcels(layer, context, builtUp)`) : elles lisent l'emprise et les
accumulateurs par `layer`, et n'écrivent nulle part ailleurs. Aucun de ces
modules n'importe `furnitureLayer.js` — la dépendance ne remonte jamais.

Deux fichiers restent gros, et volontairement :

- **`furnitureKit.js`** (~2500 lignes) est le **catalogue de formes** : une
  fonction par objet, aucune décision de placement. On y ajoute une forme, on
  n'y met jamais une condition géographique. Pour qu'elle soit posée, il faut
  aussi une ligne dans `furniture/catalog.js`.
- **`furniturePlacement.js`** (~1450 lignes) est le **recueil de règles pures** :
  qui porte quoi, à quel espacement, avec quelle probabilité, plus les
  utilitaires d'anneau et de semis. Tout y est sans état et testable seul ;
  n'y importe ni `THREE`, ni une couche.

`roadGraph.js`, `roadNetwork.js` et `buildingLayer.js` sont gros eux aussi.
Avant d'y toucher, lis la section correspondante de `CONTRIBUTING.md` : elle dit
ce qui y est invariant, et pourquoi une règle qu'on croit libre ne l'est pas.

## Rappels

- Une couche qui ne trouve rien ne dessine rien et **ne jette pas** : une
  exception avale tout ce qui devait être construit après elle.
- Tout ce qui décide de l'apparence (couleur, silhouette, profil) se lit dans
  le thème, jamais en dur.
- Une position au sol quantifiée est la seule source de graine admise, et elle
  se tire par `core/groundSeed.js`, repère à l'appui ; une grille de semis se
  prend dans `worldCellsIn`, jamais en arrondissant des mètres locaux.
