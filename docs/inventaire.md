# L'inventaire : ce que le décor contient, et d'où ça vient

Ce document répond à une seule question, objet par objet : **qu'est-ce qui a
mis ça là ?** Il complète `docs/surfaces.md` (le sol, en détail) et
`docs/regions.md` (comment le pays est décidé et ce qu'il porte).

Les mots du métier sont définis en fin de document, dans le [glossaire](#glossaire).

## Les trois régimes

Tout ce qui apparaît à l'écran relève de l'un des trois, et savoir lequel est
la première chose à savoir devant un objet qui surprend.

| Régime | Ce que ça veut dire | Exemple |
| --- | --- | --- |
| **Relevé** | l'objet est dans les tuiles, à ses vraies coordonnées | un bâtiment, une route, un lac, un sommet, un arrêt de bus |
| **Déduit** | rien ne le dit, mais ce qui est relevé l'implique | le trottoir d'une rue, la ferme d'un parcellaire, la ripisylve d'un ruisseau |
| **Inventé** | tiré au sort, sous conditions | un lampadaire, une haie, un troupeau, une éolienne, un panneau |

Le troisième régime obéit à un **invariant dur** : toute graine dérive d'une
position au sol quantifiée en coordonnées Web Mercator absolues
(`core/groundSeed.js`), jamais de l'ordre de parcours ni de la position de
l'observateur — ni du point de départ, dont dépend le repère local. La même donnée rend donc le même
paysage, et repasser au même endroit y retrouve la même vache.

## Ce qu'on lit

**Tuiles vectorielles** OpenMapTiles (servies par OpenFreeMap), zoom 14. Neuf
couches sont ouvertes, et **elles seules** :

| Couche | Qui la lit | Pour quoi |
| --- | --- | --- |
| `landcover` | `groundClassMap`, `furnitureLayer` | matière du sol, cultures, contours de parcelle |
| `landuse` | `groundClassMap`, `settlement`, `furnitureLayer` | occupation, zones bâties, vert urbain |
| `water` | `groundClassMap`, `furnitureLayer` | lacs, fleuves larges, mer, trait de côte |
| `waterway` | `groundClassMap` | ruisseaux, canaux, fossés, et leur ripisylve |
| `transportation` | `roadNetwork`, `railwayLayer` | chaussées, voies ferrées, ponts et tunnels |
| `building` | `buildingLayer`, `settlement` | empreintes bâties, densité du tissu |
| `poi` | `buildingLayer`, `furnitureLayer` | fonction d'un bâtiment, abribus, fontaines, châteaux |
| `place` | `settlement` | nom et rang d'une agglomération |
| `mountain_peak` | `furnitureLayer` | sommets, pour les antennes |
| `park` | `furnitureLayer` | espaces sauvages protégés, où ne se posent ni éolienne, ni pylône, ni antenne |

La couche `park` ne peint **rien au sol** : au schéma OpenMapTiles elle ne
contient aucun parc de ville mais des périmètres de protection (Natura 2000,
parcs nationaux), qui ne disent rien de la matière du sol. Voir
`docs/surfaces.md`. Sa classe est le titre de protection en texte libre ; seuls
`national_park`, `nature_reserve`, `wildlife_refuge` et `wilderness_preserve`
écartent les repères d'horizon — un parc régional (`conservation`) ou un site
Natura 2000 couvre des campagnes entières, éoliennes comprises.

**Relief** : tuiles Mapterhorn, un MNT de sol nu assemblé des relevés nationaux
(lidar de 0,5 à 5 m en France et dans la plupart de l'Europe) et de Copernicus
GLO-30 ailleurs ; repli sur Terrarium d'AWS. Un remblai, une digue,
un muret relevés au sol sont donc dans le relief lu ; un tablier de pont ou un
toit n'y sont pas.

**Région naturelle** : une table de dossiers embarquée (liste des pays en tête
de `src/core/regions/`). Le pays d'un lieu est celui dont une ancre est la
plus proche ; au-delà de 150 km de toute ancre, aucun pays n'est décidé et le
décor s'éteint. Ce qui est boisé en altitude est relevé par le vectoriel ;
l'altitude ne fait que retirer d'un bois les essences du pays qui ne montent
pas si haut (voir « Les bois »).

---

## Les falaises

Une falaise n'est **pas un objet posé** ni une déformation du relief : c'est
la pente que le MNT donne, rendue comme toute pente raide — teinte de roche du
pays et grain de roche, venus de la pente (`terrainMaterial`), facettes de la
maille lues à toute distance. Un trait `natural=cliff` d'OSM n'y ajoute rien :
le MNT porte déjà la paroi, et une marche tirée de ces traits dressait des
aiguilles là où plusieurs se suivent.

## Le relief lointain

Au-delà de la bulle (1,3 km), `terrain/farRelief` pose une nappe de quinze
tuiles de côté — 6,5 km de rayon — lue dans un MNT seize fois plus grossier,
à 54 m de maille. Chaque sommet y porte une **matière** (`terrain/farCover`) :
celle de l'occupation du sol des tuiles vectorielles au zoom du MNT lointain
(`landuse`, `landcover`, l'eau), sinon celle que le pays met là où la carte se
tait, par les règles de la bulle — bois planté sous 2 000 m pour une matrice
boisée, matière de pente d'un versant raide. Un triangle prend en aplat la
matière d'un de ses sommets, dans la couleur que le matériau du terrain lui
donne vue de loin, couvert compris ; une facette plus raide que le seuil de
roche de la bulle vire à la roche. Ni route ni arbre : la perspective
aérienne bleuit le tout. La **mer** et les lacs y prennent l'eau du sol de la
bulle (albédo et reflet du ciel, sans rides ni éclat) : la mer là où le MNT
est à zéro ou dessous, la côte coupée au milieu des mailles.

Elle ne se monte que **là où il y a du relief à voir** : l'amplitude des
altitudes lues sous la nappe doit dépasser 200 m (`FAR_RELIEF_MIN_M`). Entre
200 et 500 m, le brouillard s'écarte en proportion, du bord de la bulle au
bord de la nappe ; en plaine il ne bouge pas, et rien n'est maillé. Une
application qui fixe `sky.fogRadius` garde son brouillard. Les tuiles
vectorielles du lointain (une à quatre) ne se chargent que si la nappe se
monte.

La nappe est trouée sous les tuiles maillées de la bulle. À son bord elle
prend la cote du terrain affiché, trois mètres dessous, puis plonge d'une
maille sous la bulle : le raccord est fermé, pas cousu, et une arête de la
bulle peut dépasser de la nappe de quelques mètres.

`createWorld({ view: { farBlockSize } })` règle son côté, zéro la retire. Elle
n'est à l'image que sans portée (`reach`, `setReach`).

### Les volcans actifs

Sur la nappe, et seulement avec elle, `layers/volcanoFire` allume les volcans
de `core/volcanoes.js` — une liste tenue à la main (Vésuve, Etna, Stromboli,
Teide, Hekla…), car les tuiles marquent un volcan (`class=volcano`) sans dire
s'il est actif. Le cratère est le point le plus haut du relief à 700 m du
sommet relevé. De là : une lueur qui palpite, des gerbes de lave par salves,
deux à quatre coulées qui suivent la plus forte pente jusqu'au replat, et un
panache que le vent du volcan couche. `activity` dose le tout. Le feu passe le
brouillard et ne s'éteint qu'au bord de la nappe ; il n'éclaire rien.

### Barrages

Les tuiles ne relèvent pas le barrage linéaire : il se déduit de la marche que
le relief de l'eau dresse au bord d'un lac (`terrain/waterLips.js`), et
seulement pour un lac qui porte un indice d'ouvrage — point `poi` `reservoir`
ou `basin` dans la nappe, emprise `landuse=dam` à 30 m. Le contour est sondé
tous les 3 m ; la marche court là où, juste dehors, l'eau est plus basse de
3 m ou le sol (24 m dehors) de 6 m, dès 8 m de long, et deux sondes de plus à
chaque bout l'encastrent dans le versant. Le mur (`layers/waterSteps.js`,
une coupe tous les 6 m) a un couronnement 1,2 m au-dessus de l'eau, bordé de
deux garde-corps, et un parement aval en gradins de 2 m jusqu'au pied ; une
nuance par plot de 12 m. Chaque gradin recule jusqu'où le sol passe sous son
niveau, au fruit de 1,5 au plus : le MNT porte souvent le barrage, lissé, et
son parement percerait sinon les marches. Cotes et teintes :
`theme.water.steps.dam`.

Une grande retenue n'en reçoit pas : son contour sort de la fenêtre de
tuiles, elle n'a pas de cote, et c'est le MNT qui dresse le barrage, peint par
son emprise `landuse=dam` (Verzasca, Grande Dixence, Mattmark, Serre-Ponçon,
Tseuzier). Le mur ne vient que sur une retenue entière dans la fenêtre
(Oberalp, Lucendro).

Un lac sans indice garde sa marche telle que le relief la donne : à son
exutoire, la face du terrain entre le lac et l'eau d'en bas reste peinte en
eau, et c'est la cascade.

## Les chaussées parallèles

`roadBundles` retire avant le graphe certaines voies urbaines de desserte
(`lane`, `minor`) longeant des voies de rang supérieur sur au moins 75 % de
leur longueur. Les pistes cyclables, les voies de même rang et les ouvrages
restent distincts. L'absorption mesure un voisinage, pas une identité OSM :
elle ne garantit pas la conservation des raccordements d'une desserte retirée.

Après le graphe, `roadWidths` réduit proportionnellement les largeurs des
chaînes revêtues dont les rubans se chevauchent sur un longement d'au moins
15 m hors des surfaces de carrefour, avec un écart dont le minimum reste
au moins égal à 80 % du maximum. Un axe entrant dans la largeur nominale de
l'autre voie rend la paire ambiguë : aucune réduction n'en est déduite,
même si une autre portion de cette paire semble parallèle. Les convergences
et les axes presque confondus ne donnent pas le gabarit de toute une route.
Les axes et les valeurs du thème ne changent pas. Chaque chaîne garde
une largeur constante, également transmise aux bouches des carrefours, aux
index et au terrassement : une contrainte locale peut donc réduire toute la
chaîne. Une chaîne portant un pont ou un tunnel, deux niveaux distincts,
des axes qui se croisent ou partagent un sommet sont exclus du partage.

Les intervalles positifs restants relèvent du comblement de `roadBundles` ;
les îlots restent du terrain. Les courbes serrées, les raccordements et les
superpositions exclues du partage demandent un contrôle dans la démo.

Les voies qui se longent à moins de 4 m de rive à rive se rejoignent sur un
plan commun : le profil en long les lie en travers (`roadBundles.facingRows`,
`roadProfile.gradeRoadNetwork`), chacune dans la limite de son terrassement
consenti. Hors des deux sens uniques d'une même route, deux voies dont le sol
diffère de plus d'un mètre ne sont pas liées (`ROAD_FACING_STEP_M`) : deux rues
en terrasse sur un versant restent deux rues, et une branche qui rejoint une
route en biais ne la creuse pas. Le surplomb d'une
rive se lit au bout de sa place libre (`roadsideRelief.boundOverhang`).

Le profil en long suit la tendance du relief, pas son grain : le relief relevé
sous chaque chaussée est lissé en mètres le long du graphe (écart type de 30 m,
`ROAD_TREND_SIGMA_M`) et la chaussée s'y pose, à 2,5 m au plus du sol
(`ROAD_TREND_MAX_M`). Une bosse d'un ou deux mètres du MNT ne fait donc plus
un pic de 25 % sur 20 m ; une rampe régulière garde sa pente.

## Le sol

Les matières du sol, décrites en détail dans `docs/surfaces.md`. En résumé :

| Matière | Condition |
| --- | --- |
| `grass` | `landcover class=grass`, `landuse` cemetery/pitch/playground/stadium, **et tout le non-classé** |
| `settled` | `landuse` residential/suburb/neighbourhood/quarter |
| `farmland` | `landcover class=farmland` |
| `wood` | `landcover class=wood`, et la ripisylve des cours d'eau |
| `heath`, `scrub`, `alpine` | `class=grass` + sous-classe heath / scrub·shrubbery / fell·tundra |
| `wetland` | `landcover class=wetland` ; 30 % d'eau libre en flaques |
| `saltmarsh` | `class=wetland` + sous-classe `saltmarsh` ; 15 % d'eau libre |
| `mud` | polygones `water` intermittents, `class=wetland` + `tidalflat` ; 35 % d'eau libre |
| `bare` | `landuse` industrial/commercial/retail/railway/quarry/construction/parking/garages/bus_station/dam |
| `scree`, `rock` | `class=rock` selon la sous-classe `scree` |
| `ice` | `landcover class=ice` (glacier, ice_shelf) |
| `sand` | `landcover class=sand` (beach, sand, dune) |
| `pavement` | **déduit** : bâti ∩ disque urbain, moins le vert urbain |
| `water` | polygones `water` permanents, traits `waterway` élargis |

Les altitudes de l’eau sont corrigées par `terrain/waterRelief.js` : niveau
commun des lacs complets, profil des rivières reporté en travers du lit, mer à
zéro et raccord des berges côté terre. Voir `docs/surfaces.md`, « Les niveaux
de l’eau et les berges », pour les données nécessaires et les limites.

Le pays ne lave que quatre d'entre elles (`grass`, `farmland`, `bare`,
`pavement`) : une lande ou un maquis disent déjà leur pays. La dalle et
l'éboulis prennent un autre axe, la **géologie** (`STONE_LOOK`), qui teinte
aussi la roche des fortes pentes et des falaises, les rochers posés, et le
mobilier en pierre — muret de pierre sèche, mur de soutènement, paroi de
déblai, calvaire, lavoir, moulin. Pas le bâti.

### Les cultures

Second axe, indépendant de la matière : un champ est du `farmland` **et** du
blé. La culture est tirée une fois, au centre de la parcelle, dans l'assolement
du pays — la liste `farming` de son dossier, **ordonnée du plus répandu au
moins répandu**. Il n'y a pas de table intermédiaire : la part de chaque
culture se déduit de son rang, à peu près la moitié pour la première, le quart
pour la deuxième (`sharesFor`). La carte des cultures et le mobilier font le
même tirage (`parcelCropLook`) ; les rangs d'une parcelle s'arrêtent là où la
carte peint par-dessus elle une autre culture.

Neuf cultures existent (`CROP_KINDS`) : blé, maïs, tournesol, colza, vigne,
verger, lavande, riz, labour. Ce que le pays nomme passe par `cropForFarming` —
l'olive et l'amande rendent un verger, le rang décide du reste. Sans région,
c'est l'assolement français par défaut (`DEFAULT_CROP_MIX`).

Un thème de saison peut montrer une culture à un autre stade, parcelle par
parcelle (`cropStages`, tiré au centre de la parcelle par `cropStageFor`) : à
l'automne, un blé moissonné est déjà levé, ou porte un couvert d'interculture
du vert des prés. Les petites parcelles (moins d'un hectare et demi) au ras du
sol — couvert, levée, labour — portent des citrouilles, seulement à moins de
quarante mètres de la route (`theme.furniture.pumpkins`, semées par
`scatterInside`). Un stade
(`CROP_STAGE_OF` : chaume, levée, résidus) reste la culture de sa parcelle pour
tout le reste (clôture, tracteur, étiquette) ; le couvert est une culture à
part entière.

Ce qui est ras n'a pas de touffes : labour, riz, chaume, levée, couvert, et à
l'automne le blé moissonné et le colza, ne sont qu'une couleur de sol
(`cropAlbedo`). Seules les cultures sur pied (`CROP_LOOK`) sont semées par
`cropLayer`.

Deux sous-classes court-circuitent le tirage : `vineyard` donne une vigne,
`orchard`/`plant_nursery` un verger. Ces deux-là, et la lavande avec elles,
sont semées **en rangs** (`ROW_CROPS`), les autres en vrac.

Un champ s'arrête à l'emprise de la route, ou à la haie ou au muret de bas-côté
quand il y en a un : la bande entre chaussée et haie reste nue (`vergeStrips`, publiée par
le mobilier).

---

## La végétation

### Les arbres (`vegetationLayer`)

Ils poussent là où la carte du sol dit « bois », et nulle part ailleurs — même
donnée que le shader, donc jamais de contradiction. Dans un pays dont la
matrice est boisée, la carte dit « bois » partout où le vectoriel se tait,
sauf au-dessus de 2000 m, dans les emprises habitées et à 15 m d'un bâtiment
(voir `docs/surfaces.md`).

Chaque maille de 420 m tire son **essence dominante** parmi celles du pays
(`region.trees`), selon les parts que donne leur rang : à peu près la moitié
des mailles pour la première, le quart pour la deuxième. Cette essence désigne
par clé, dans le thème (`TREE_SPECIES`), ses silhouettes et son
**peuplement**. La maille est faite de **bosquets** d'une seule essence, qui
sont aussi les blocs de rendu (huit par côté de tuile, environ 105 m à 47°) :
un bosquet a la chance `purity` d'être de l'essence dominante, sinon d'une
autre essence du pays au prorata de son rang, et il garde le peuplement de la
maille (hauteurs, densité, sous-bois). Une essence par bloc borne les maillages
d'un bloc, donc ses appels de dessin, quel que soit le nombre d'essences du
pays. Hors de tout pays, les essences sont celles de `DEFAULT_TREE_SPECIES`
(chêne, hêtre, pin sylvestre, bouleau).

Le pays vaut pour toute la bulle, qui en montagne va du fond de vallée au haut
du versant. Chaque essence a donc un **plafond d'altitude** (`ceilingM` dans
`TREE_SPECIES`) : au-dessus, lu au centre du bosquet dans le MNT, à ±150 m près
selon le bosquet, elle ne le domine plus, et les autres se partagent sa part
dans leur ordre. Au-dessus de tous les plafonds, reste l'essence qui monte le
plus haut. Le mélèze et le genévrier n'en ont pas.

| Peuplement | Formé par | Hauteur | Densité | Sous-bois | Pureté |
| --- | --- | --- | --- | --- | --- |
| futaie | chêne, hêtre, frêne, peuplier, eucalyptus | 12–22 m | 0,95 | 0,12 | 0,7 |
| pinède | pin maritime, pin sylvestre | 11–19 m | 1,45 | 0,08 | 0,85 |
| taillis | châtaignier, charme, aulne | 3,5–7 m | 1,75 | 0,55 | 0,65 |
| pinède méditerranéenne | pin d'Alep, pin parasol | 7–14 m | 0,85 | 0,45 | 0,7 |
| chênaie verte | chêne vert, chêne-liège | 6–11 m | 1,1 | 0,3 | 0,7 |
| pinède de montagne | pin noir | 11–20 m | 1,05 | 0,2 | 0,75 |
| pessière | épicéa | 9–18 m | 1,44 | 0,17 | 0,85 |
| bétulaie | bouleau | 4–11 m | 1,1 | 0,35 | 0,7 |
| sapinière | sapin | 8–16 m | 1,2 | 0,16 | 0,7 |
| mélézin | mélèze | 8–16 m | 0,85 | 0,22 | 0,75 |
| bosquet sec | olivier, genévrier, acacia | 3–8 m | 0,55 | 0,55 | 0,6 |

Silhouettes propres : chêne (houppe large et basse), hêtre (houppe haute et
lisse, fût gris), bouleau (fût blanc, houppe légère), chêne vert et chêne-liège
(boule sombre), eucalyptus (fût pâle, cime grise clairsemée), olivier (bas,
gris-vert argenté), frêne (houppe claire), charme (houppe ovale serrée, fût
gris), aulne (houppe étroite et haute, écorce noirâtre), sapin (quatre étages
francs, cône large), épicéa (cinq étages, plus sombre, pointe fine), mélèze
(trois étages, clair), pin maritime (long fût brun-rouge, cime haute et
sombre), pin sylvestre (fût orange, cime bleu-vert en bouquets), pin d'Alep et
pin parasol (parasol). Le châtaignier prend la silhouette du chêne, le peuplier
une colonne, le genévrier et l'acacia un arbuste. Un conifère est une pile de
cônes pointus dont chacun déborde de celui du dessus : c'est le ressaut des
étages qui le distingue d'un fuseau. `demo/lab/trees.html?essences` les montre
par leur nom.

### Les arbres plantés

Hors des bois, un arbre posé par le mobilier est un **arbre planté** (la forme
`tree` du catalogue, un seul plafond pour tous) : il porte son essence, et part
dans la végétation, en instances, par blocs de six par côté de tuile. Son
essence se lit dans la même table que la forêt (`TREE_SPECIES`, première
silhouette, et `planted` : hauteur et largeur d'un arbre poussé seul), tirée
parmi celles du pays aux mêmes parts que ses bois (`plantedSpeciesShares`).

| Qui plante | Ce qu'il lit |
| --- | --- |
| alignement de route, arbres de rue (`roadsideFurniture.js`) | une essence du pays par chaîne |
| arbres de parc, de place, de bourg (`townTrees.js`) | une essence du pays par maille |
| arbre de crête (`landmarks.js`) | une essence du pays par arbre |
| arbre isolé du trou (`gapTrees.js`) | une essence du pays par arbre, à `SOIL_LOOK[matrice].scatteredTreesPerHa` (0,5/ha en grande culture sèche, 0,8 en pâture sèche), sur le trou en pente douce seulement : ni versant cédé à la broussaille, ni parcelle relevée, ni emprise routière, ni à moins de 25 m d'un bâtiment |
| verger (`parcels.js`) | l'arbre que l'assolement du pays nomme parmi ses mots de verger — olivier, amandier, agrume, pommier (`trees.plantations`, via `FARMING_KINDS[mot].plantation`) ; le pommier sans pays |
| buissons de jardin (`gardenLayer.js`) | les arbustes `bushy` : un usage, pas une région |
| berges des fossés et canaux (`watersideTrees.js`) | les mots de `region.waterside` (frêne têtard du Marais poitevin) : un arbre tous les 9 m, sur 70 % des tronçons de 120 m, plafond `watersideTrees` |

La **lisière** conserve la hauteur des arbres adultes et augmente la part de
strate basse (+55 %).

### La ripisylve : les arbres que personne n'a plantés

**Déduite**, et c'est le seul endroit où du bois apparaît sans qu'aucune entité
ne dise « bois ». Chaque trait de la couche `waterway` reçoit de part et d'autre
une bande de 7 m (`RIPARIAN_BUFFER_M`) peinte en `wood` dans la carte du sol —
et ce qui est peint en bois est **planté comme une vraie forêt**, avec les
mêmes silhouettes, la même densité et le même peuplement qu'un massif.

La bande totale est donc large : le lit plus deux fois sept mètres.

| Classe `waterway` | Lit | Bande de bois |
| --- | --- | --- |
| `river` | 9 m | 23 m |
| `canal` | 6 m | 20 m |
| `stream` | 3 m | 17 m |
| `drain` | 1,6 m | **aucune** |
| `ditch` | 1,2 m | **aucune** |

Le fossé et le drain n'en portent pas (`BARE_WATERWAY_CLASSES`) : ce sont des
traits creusés — en bord de champ, en bord de route — et non des cours d'eau
bordés d'arbres. Ils en portaient, et c'était l'origine des bosquets qui
suivaient les routes : dans OSM, le fossé d'assainissement d'une chaussée est
très souvent un `waterway=drain`, et l'ourlet lui plantait quinze mètres de bois
le long du bitume. Leur lit, lui, reste : c'est un fait de la carte.

Un cours d'eau souterrain (`brunnel=tunnel`) ou intermittent n'a ni lit ni
ourlet.

### Les arbustes hors des bois

Semés d'après la matière du sol seule (colonne `bushes` de `SURFACE_LOOK`) :
maquis 0,9, lande 0,3, pré salé 0,12, marais 0,08, sable 0,05, pelouse
d'altitude 0,04, dalle 0,02 ; éboulis, vasière et glace 0. C'est ce qui fait exister un maquis — ni prairie ni forêt, mais
un fourré bas.

Trois matières nomment en plus leur propre silhouette (`bush` de
`SURFACE_LOOK`, lu par `coverBushesFor` puis `essenceStrata`,
vegetationLayer.js) plutôt que de tirer dans le tapis générique du
sous-bois : la lande sème de l'ajonc/genêt (`gorse`), le maquis un buisson
épineux étalé (`thornyScrub`), le sable de l'oyat (`marram`). Une matière
sans `bush` garde le tapis générique.

Là où la matière porte de l'eau libre (marais, pré salé, vasière), rien ne se
sème au milieu d'une flaque (`poolShareAt`, `groundClassMap.js`), et le fourré
se densifie sur les derniers mètres qui la bordent (`poolEdgeGain`).

Sur le versant qu'une matrice sèche cède à sa matière de pente (voir
`docs/surfaces.md`), le maquis ne sème que `theme.terrain.gapSteep.bushes`
(0,35) : en culture et pâture sèches, un sol de maquis olive piqueté d’arbustes, pas un fourré (`coverBushesAt`).

Le sol entre les objets est la seule matière du terrain : aucun tapis de brins
n'y est semé.

---

## Le bâti

### Le volume

Empreintes relevées (`building`), extrudées à leur hauteur réelle.

Une emprise de moins de 20 m², qui n'en touche aucune autre, n'est pas
construite (`buildingInterpretation.isolatedTinyFootprintsSteps`) : sauf si un
point d'intérêt l'habille ou si sa hauteur relevée dépasse 8 m.

Deux emprises posées au sol qui se disputent le même terrain sont réglées
avant d'être bâties (`layers/footprintOverlap.js`) : une enveloppe qui en
contient une autre (à 15 % près de la surface) est creusée par elle, et la partie, si elle est plus basse, prend un toit plat
contre le mur de l'enveloppe (une emprise ainsi adossée n'a jamais de jardin) ; une
partie entièrement intérieure, qui y laisserait un trou, est écartée si elle
n'est pas plus haute que l'enveloppe, gardée sinon (tour sur socle). En
chevauchement partiel, la plus basse cède (la plus petite à hauteur égale),
sauf une bande de moins de 5 % de sa surface : le mur mitoyen relevé de deux
maisons en bande reste tel quel. Les parties surélevées (`min_height`) ne sont
pas touchées. Une emprise creusée garde son tout pour le style de l'édifice :
le clocher d'une église en reste une partie.

Quelques édifices sont **tenus à la main** (`core/namedBuildings.js`) :
l'hôtel Belvédère de la Furka, son corps de pierre et la rotonde de son
restaurant. Chaque point OSM désigne la plus petite emprise qui le contient ;
elle prend la personnalité nommée du thème (`personalities.belvedere`,
`belvedereRestaurant` : hauteur, murs, comble à la Mansart et ses lucarnes,
soubassement, baies, volets, bandeaux, porte, et `word` peint entre les deux derniers rangs
de baies des pans de bout), et ses parties contenues ou qui la
touchent aussi, sauf celles qu'un autre point désigne. Elle passe avant tout
point d'intérêt de la couche `poi`.

**Inventées**, sous conditions, dans un pays dont le dossier de région porte
`sparse: ['buildings']` (liste et mesures dans `docs/regions.md`) : une maison, parfois
une annexe d'un niveau au fond de la cour, dans une parcelle vide d'une rue
`major` ou `minor` qui traverse une emprise résidentielle, commerciale ou de
commerce — hors vert urbain, eau, marais et pente de plus de 3 m sous
l'empreinte (`layers/buildingInfill.js`). Rien n'est semé à moins d'un
intervalle de façade d'un bâtiment relevé, ni là où le quartier est déjà
relevé (quatre bâtiments dans 60 m, ou 40 % du bâti attendu dans 200 m). Recul,
taille, proportion, pignon sur rue et intervalle sont mesurés sur des villages
roumains et contrôlés par `scripts/buildings-audit.mjs`. Un point d'intérêt
`poi` sans empreinte (église, commerce, boulangerie, station-service, grande
surface) reçoit la sienne à sa position — l'église axée est-ouest, le commerce
façade sur rue — et la personnalité vient du point, comme pour un bâtiment
relevé. Une maison semée ne reçoit jamais de fonction. Ces empreintes portent
`synthetic: true`.
La lecture vectorielle limite routes et bâtiments à l’emprise de chaque tuile :
leurs marges de débordement ne sont pas construites deux fois. Les bâtiments
traversant une couture restent découpés ; aucune fusion des empreintes n’est faite. Une empreinte
est d'abord **rabotée** de ce qu'elle pose sur une chaussée : le tracé de la
voie et le contour du bâti viennent de deux relevés que rien ne réconcilie.

Le toit tient sa forme (axe du faîtage, pente) du rectangle englobant orienté
de l'empreinte, mais n'est posé que sur l'empreinte elle-même : pas de débord.
Au-dessus d'un mur où le toit n'est pas à l'égout — pignon, flanc d'une aile —
un panneau vertical ferme le comble. Une empreinte trop mal remplie (moins de
62 % du rectangle) retombe sur le toit plat.

Quand le thème porte `roofs.snow` (hiver), les pans de toit et les toits plats
se couvrent de neige là où le sol est tout blanc à l'égout, au centre de
l'emprise (`snowSettledAt`), sans neige à demi dans la transition du sol ; un pan trop raide la laisse glisser.
La couche a une épaisseur (`roofSnowLift`) qui croît avec l'altitude
(`terrain.snow.layerM`, `snowLayerAt`) : nulle où le sol devient tout blanc,
une simple peinture, 0,5 m en hiver 600 m plus haut. Le toit entier monte d'autant et une bande blanche ferme son pourtour, au-dessus
de l'égout et des pignons ; pas sur un toit à la Mansart.
Flèches, clochers, coupoles et pignons verticaux gardent leur couleur.

L'assise est le point le plus bas du sol relevé le long des murs (tous les 2 m,
pas seulement aux angles). Sur une pente, le décor du rez-de-chaussée suit le
sol de chaque pan : le soubassement en épouse la ligne, une fenêtre dont
l'encadrement descendrait sous lui n'est pas posée, une devanture se cale sur
le point le plus haut de sa façade et chacune de ses baies part du sol qu'elle
surplombe. Le sol de la ville (`settled`, `pavement`) n'a pas de grain low
poly : c'est l'altitude sans bosse que le bâti lit.

### Les baies

**Inventées** : la couche `building` ne porte que la hauteur. La famille se
déduit du bâtiment et de la carte du sol sous lui (`windowFamilies.js`) ;
une personnalité qui a ses propres baies (église, château) les garde.

| Famille | Quand | Baies |
| --- | --- | --- |
| maison | maison (`townStyle.isHouse`) | fenêtres à volets, une travée aveugle sur sept environ |
| bourg | ni maison ni ville | fenêtres plus hautes, à meneau, volets un bâtiment sur deux |
| immeuble de ville | sur `pavement`, au moins 9 m | portes-fenêtres à meneau, rez-de-chaussée de 4,2 m |
| barre | toit plat, au moins 12 m, plus long côté d'au moins 30 m | une bande vitrée par étage, meneaux tous les 1,8 m |
| tour, bureaux | au moins 45 m, au moins 15 m sur `bare`, ou façade relevée en verre | mur-rideau, un étage de 3,6 m vitré presque en entier |
| atelier | sur `bare`, au plus 14 m, pas une maison | une bande haute sous la toiture, une porte de quai au milieu du pan d'entrée |

Par bâtiment, tirés de son centre : l'entraxe (une valeur de la liste de la
famille), la baie à ±12 %, l'encadrement (blanc cassé, pierre ou sombre). Les
travées sont centrées sur le pan. La nuit, une bande s'allume par travée de
meneaux.

### La porte

Sur le pan le plus long, une porte remplace la fenêtre du rez-de-chaussée la
plus centrale où elle tient, seuil posé sur le sol, sous l'encadrement de
l'étage — sur une pente, elle glisse donc vers le bas du mur. Elle est peinte
dans le ton des volets du bourg. Pas de porte là où une devanture occupe la
façade (sa baie centrale en tient lieu), ni sous un passage couvert.

### L'immeuble de grande ville (`cityBlock`)

Là où la palette du pays porte un `block` (Paris : `light_stone_zinc`), une
emprise de ville comprise entre `minHeightM` et `maxHeightM` devient un immeuble
d'îlot. Chaque pan est jugé sur ce qu'il regarde : un **mitoyen** est aveugle,
une **cour** n'a que ses baies, la **rue** porte corniche et balcons filants. Le
comble à la Mansart suit l'empreinte réelle ; un contour qui ne se rentre pas
proprement reste en terrasse. Garde-corps et souches ne sont montés que de
près. L'église, le château et un édifice à l'allure propre gardent la leur.

### Les édifices publics (`publicFacade`)

Mairie, palais de justice, théâtre, musée, gare, école, monument : la nature
vient du `poi` qui tombe dans l'emprise, l'allure de sa personnalité dans le
thème (`civic`, `culture`, `station`, `school`, `monument`). Une personnalité
qui porte un `order` reçoit pilastres entre les travées, corniche, fronton sur
la façade d'entrée, horloge pour une gare. **Inventé** : rien dans les tuiles
ne décrit une façade. Une emprise trop petite (`minAreaM2`) ou trop haute
(`maxHeightM`) garde l'habillage ordinaire.

### Les grands édifices relevés (`surveyedBuilding`)

**Lus**, mais pas dans les tuiles : `core/landmarks/` embarque, par ville, les
volumes qu'OpenStreetMap relève à des cathédrales, hôtels de ville et palais
(`building:part` : cotes, formes de toit, couleurs). L'emprise des tuiles
qu'un relevé couvre n'est pas bâtie. Une ville n'est chargée que si
l'observateur en approche, sans requête à un service tiers. La liste est dans
`scripts/landmarks/list.mjs`, le relevé dans `scripts/landmarks/extract.mjs` :
un édifice dont OpenStreetMap ne décrit pas les volumes est écarté, et garde
l'allure de sa personnalité. **Déclarés** à la main dans la liste, quand
OpenStreetMap les tait : la hauteur d'un corps, le comble d'un palais, une
coupole, une flèche, la teinte des murs, le tracé des baies (plein cintre ou ogive).

### Les monuments (`monumentLayer`)

`core/monuments.js` liste à la main les ouvrages que leurs emprises ne peuvent
pas rendre : la tour Eiffel (`models/eiffelTower.js`), l'Arc de triomphe, le
Colisée et la porte de Brandebourg (`models/stoneMonuments.js`). Le bâti ne
dessine rien dans leur carré, et ils se voient bien au-delà du décor proche.

### La couleur : un village, pas une maison

Les tuiles ne portent ni matériau ni forme de toit, et une couleur (`colour`)
pour une minorité de bâtiments seulement : **lue**, elle se mêle à la palette
(`layers/buildingColour.js`, dosage dans `theme.buildingColour`). La palette est
tirée **par bourg** (maille de 1400 m), parmi celles dont un matériau
figure dans le `building` du pays :

| Palette | Matériaux |
| --- | --- |
| calcaire | light_stone, flat_tile_roof |
| ocre | rendered, curved_tile_roof |
| granit | granite, slate_roof |
| brique | red_brick, flat_tile_roof |
| colombage | half_timber |
| chaux | whitewash, curved_tile_roof |
| ardoise | slate_roof, dark_stone |
| lauze | stone_slab_roof, dark_stone |
| bois rouge | red_timber |
| bois vieilli | timber |
| badigeon | whitewash, flat_roof |
| brique balte | pale_brick |
| pierre grecque | light_stone, flat_roof |
| crépi alpin | rendered, stone_slab_roof |

Le mur prend une des cinq nuances de `facadeTints` (telle quelle, ocrée,
rosée, grisée, pâlie), toutes tirées de la couleur du pays, une par bâtiment.
76 % des maisons portent des volets ; le volet est le seul endroit du bâti où
une vraie couleur est admise. Une « maison » est une empreinte de moins de
320 m² et moins de 11,5 m de haut.

### Colombage

**Déduit du matériau des murs** (`half_timber`, dit par la palette du pays ou
tiré de `walls`) : une maison à toit en pente (ni annexe, ni emprise sous 30 m² ; toutes en ville
et à 600 m d'un village, une sur deux ailleurs) reçoit des pans de bois — poteaux aux
bouts et entre les travées (tous les 2,2 m environ sur un mur sans baies),
lisses aux rangs de baies, écharpes dans les travées de rive
(`appendTimberFrame`, `theme.timberFrame`). Posés sous les encadrements, au même
rayon que les baies ; ni commerce reconnu, ni église, ni grange, ni baies
modernes. Le crépi (`rendered`) n'est qu'une couleur.

### Granges et raccards

**Déduits de l'emprise**, dans un pays qui déclare ses dépendances de montagne
(`region.barns`, voir `docs/regions.md`) : hors du bourg, un bâti de 20 à
320 m² devient une grange — fenil de bois sombre sans baies sur une étable
de pierre de 2,3 m ; en Valais et à Aoste (`raccard`), un bâti compact de
40 m² au plus devient un grenier posé sur des pilotis (`stiltsKit`) — au pré
toujours, au village une fois sur trois. Ni cheminée, ni balcon, ni jardin.

### Cheminée de toit et balcon

**Inventés**, sous conditions, sur une maison ordinaire — jamais une église,
un commerce ou une grange (`buildingPersonalityFor` n'y a rien reconnu).

| Objet | Condition | Part |
| --- | --- | --- |
| cheminée de toit | maison hors ville, toit pentu | 22 % |
| souches de faîtage | toit pentu d'un immeuble, ou de tout bâtiment en ville (`pavement`) | une tous les 8 m de faîtage, 5 au plus, enduites comme la façade ; une antenne sur l'une d'elles, 40 % |
| balcon | mur d'au moins 5,4 m (l'ordre d'un étage), façade d'au moins 4 m, **emprise habitée** | 24 % |
| édicule d'escalier | toit-terrasse d'au moins 100 m² | 80 %, un de plus par 500 m², 4 au plus |
| climatiseurs | toit-terrasse d'au moins 40 m², 4 m de large | 2 à 16, un par 50 m² au plus |
| antenne | toit-terrasse d'au moins 40 m² | une sur deux, une de plus par 300 m², 3 au plus |

L'hiver seulement, une cheminée sur trois fume (`chimneySmoke` du thème, `layers/chimneySmoke.js`) :
six bouffées douces face caméra, d'un gris sombre qui pâlit en montant, qui
s'élargissent, se couchent sous le vent et s'effacent ; le mouvement est dans le shader. Le balcon —
plancher et garde-corps sur trois côtés — se pose sur le pan le plus long de
l'empreinte, sous l'égout, jamais au-dessus.

### La fonction, quand la donnée la dit

Un point d'intérêt ne pose jamais un modèle à côté : il **transforme**
l'empreinte qui le contient. Les parties contenues d’un château ou
d’un édifice religieux partagent son style ; seul le volume principal porte
le clocher. Les contours `hide_3d` servent à cette association sans être extrudés.
Lorsque le tag d’un mur a disparu des tuiles, une bande droite d’au plus
2,5 m d’épaisseur et d’au moins 25 m de long reste un mur plein. Un tracé
sinueux exige au moins 40 m de demi-périmètre, une largeur moyenne `2A/P`
d’au plus 2,5 m et une emprise remplissant moins de 50 % de sa boîte orientée.
Une bande ponctuée de volumes plus larges exige 80 m, une largeur moyenne
d’au plus 3,2 m et un remplissage inférieur à 30 %.
Cette déduction ne remplace pas une fonction connue, sauf les bandes d’un
château. Dans une empreinte mixte de château, chaque baie est aussi écartée
lorsque l’épaisseur intérieure du pan à sa position ne dépasse pas 3,2 m. Elle n’invente pas de créneaux sur un mur dont la fonction est inconnue.

Une grande surface garde une entrée sur son plus long pan lorsque son parking
la sépare de la rue.

La nuit, les trente et un repères les plus proches de l'observateur parmi les églises,
mosquées, châteaux, murailles, ruines, mairies, musées et théâtres, gares et monuments sont mis en lumière par des
projecteurs encastrés au pied des pans, tous les 3,5 m : un point vif au sol,
un cône qui s'évase en montant, les toits laissés dans l'ombre
(`materials/landmarkFloodlight`). Ce n'est pas de la géométrie : le matériau du
bâti s'émet lui-même sur les seuls sommets du repère, marqués dans leur couleur.

| `poi` | Effet |
| --- | --- |
| `place_of_worship` | murs dans la pierre du pays, comble de nef sous sa couverture, hautes baies en pointe et clocher ; minaret et coupole si `subclass=muslim` |
| `castle` | murs dans la pierre du pays, comble sous sa couverture (ardoise du thème pour les pays de chaume ou de terrasses), baies étroites et tours coiffées aux angles de l’empreinte |
| `city_wall`, `citywalls`, `castle_wall`, `town_wall`, `rampart`, `barrier=wall` | mur plein de pierre, sommet plat, sans fenêtres ni comble |
| `subclass=ruins`, ou `attraction`/`theatre` au nom antique (« Tempio », « Teatro Greco », « Anfiteatro ») | ruine sans toit dessinée sur l’emprise, jamais rabotée par les chemins qui la traversent (`ruinGeometry`) ; sans emprise, sur un gabarit posé dans le plus petit enclos `park/historic` qui contient le point, et qui lui prête son nom (« Tempio di Apollo ») — sans enclos, sur le plus petit gabarit (14 × 10 m) centré sur le point. Formes : temple (nom, ou rectangle plein allongé ≥ 1,9) à péristyle debout ou ruiné, théâtre adossé à la pente, amphithéâtre, sinon murs arasés |
| `hospital` | murs clairs, toit plat |
| `mall`, `department_store`, `supermarket` | grande surface, toit plat, entrée vitrée et enseigne, sans fenêtres résidentielles |
| `bakery` | devanture en bois verni |
| dix-neuf classes de commerce (dont `lodging`, l’hôtel) | devanture au rez-de-chaussée, avec enseigne et drapeau (icône et nom) |

Devanture, enseigne, auvent et terrasse se posent sur le pan qui **fait face à
une chaussée** (la plus proche, à moins de 20 m de son axe) ; un commerce sans
rue en face garde ses couleurs mais ne porte ni enseigne ni terrasse, sauf
une grande surface qui peut ouvrir sur son parking. Son nom est porté par
une large enseigne en façade, sans drapeau de boutique.

Un hôtel, un motel ou un restaurant (`subclass` du point) porte aussi son mot
(« HOTEL », « RESTAURANT ») peint en capitales sous l'avant-toit du pan sur
rue, au-dessus de la devanture ; quand son nom contient déjà le mot, c'est le
nom qui est peint. Encre sombre sur mur clair, claire sur mur sombre ; les
fenêtres de ce pan s'arrêtent sous la bande. Pas de mot si la façade n'a pas
la hauteur ou la largeur de le porter (`theme.shopfront.facadeWords`).

L'enseigne est double : le nom peint sur le bandeau, et un drapeau planté en
travers du mur près d'un bout du pan, qui porte une icône Tabler (une par
classe, `theme.shopfront.icons`) et le nom dessous. Le nom au mur et l'auvent
s'arrêtent avant la colonne du drapeau. Les deux enseignes ne sont pas
éclairées par la scène : elles luisent la nuit. L'auvent (restaurant, bar,
café) prend une toile tirée de la position du bâtiment, jamais la teinte de la
devanture, rayée de lés écrus et terminée par un lambrequin ; au-delà de
4,8 m il se partage en plusieurs stores. Il s'accroche au pied du bandeau et
les baies s'arrêtent sous lui. La baie d'entrée descend au seuil, en deux
vantaux à poignées sous une imposte. La nuit, toutes les baies de la devanture
restent éclairées, d'une lumière chaude. Les tracés des icônes sont extraits du paquet `@tabler/icons` dans
`src/materials/shopIcons.js` par `node scripts/shop-icons.mjs`, à relancer
après un changement de nom d'icône dans le thème.

Château, monument, tour, moulin et grande roue restent du mobilier posé à part :
ce sont de grandes structures qu'une empreinte ordinaire ne recouvre pas.
Le stade du catalogue (terrain de 68 × 105 m, tribunes, pylônes) ne se pose
sur une emprise `stadium` que si elle tient le terrain et qu'aucun bâtiment
relevé ne l'occupe : une arène ou un vélodrome sont alors leur propre bâtiment.

### Le jardin (`gardenLayer`)

**Inventé**, sous conditions : une maison isolée (pas mitoyenne), à moins de
170 m, dans 62 % des cas — une clôture basse à piquets et deux à cinq buissons,
cadrés sur le rectangle du toit. La clôture ne se voit que de près : elle
s'enfonce dans le sol au bout de sa distance visible (voir ci-dessous).

### Ce qui s'efface au loin

Clôtures de jardin, bordures et traversées de rue, tables de terrasse et petit
mobilier (`FAR_SUNK_ITEMS`) s'enfoncent dans le sol sur les vingt derniers mètres
de leur distance visible, lue contre la caméra (`materials/farSink.js`) ; les
fenêtres y perdent encadrement et meneaux. Une distance par famille, toutes dans
`FAR_VISIBLE_M` (`core/decorReach.js`). Ce qu'un lot bâtit
une fois (clôtures, rues, encadrements) est complet partout, et son maillage ne
se dessine pas au-delà de cette distance (`visibleM`) ; tables et petit mobilier,
reposés à chaque relève, ne le sont que jusqu'à cette distance plus un pas de
relève (`farReach`).

---

## La voirie

### La chaussée

Six profils, tirés de `transportation.class` :

| Profil | Classes OSM | Largeur |
| --- | --- | --- |
| express | motorway, trunk | 12 m |
| major | primary, secondary, et les bretelles | 8,5 m |
| minor | tertiary, unclassified, residential | 5 m |
| lane | service, pedestrian | 3,6 m |
| track | track | 3 m, terre, bord rongé |
| path | path | 1,4 m, terre, bord rongé |
| cycleway | cycleway, `bicycle=designated` | 2,2 m, avec pictogramme au sol |

Sur une piste cyclable, le vélo peint se lit face au cycliste, roues en
travers de la marche. À double sens, deux vélos occupent les deux moitiés
droites dans des sens opposés ; à sens unique, un seul vélo centré se lit
dans le sens porté par `oneway`, même s'il est contraire au tracé.

Les deux profils en terre sont les seuls dont le **bord est rongé** : un chemin
n'a pas de rive, sa largeur est celle que les pas ont tassée, et elle varie d'un
mètre à l'autre. Un masque à part (`createRoadEdgeCanvas`) mange le ruban sur
quelques décimètres depuis chaque bord, par plaques, et le matériau tranche au
seuil — un texel est du chemin ou du terrain. Une chaussée revêtue garde son
bord franc : le ronger la ferait lire comme un chemin. Le bout libre d'un chemin
est rongé de la même façon, et recule d'un mètre : posé sur une route, il n'en
déborde pas.

Les morceaux livrés par les tuiles (coupés à chaque frontière et à chaque
changement d'attribut) sont **recousus en graphe** avant qu'on en fasse quoi que
ce soit, faute de quoi le marquage, le mobilier et les haies redémarrent à
chaque couture. Le tracé en ressort **arrondi** : la tuile rend un virage par
deux ou trois brisures franches, un arc est inscrit dans chacune, et tout ce qui
suit la chaussée — bordure, trottoir, marquage — le suit. Restent francs le
carrefour, où la route tourne vraiment, et la culée d'un pont. Les carrefours
sont des **surfaces**, pas des points : la chaussée des routes qui s'y
rencontrent, réunie, avec un rayon de bordure dans chaque angle. Deux
carrefours dont les surfaces se touchent n'en font qu'une ; dans un échangeur
dense, les courtes liaisons entre nœuds sont prises dans la place, sans
marquage. Un anneau petit et rond est un
**giratoire** : un seul carrefour en couronne, une bouche par branche, un
cédez-le-passage à chaque entrée, l'îlot laissé au terrain, jamais de feu.
Une route qui se dédouble est une **fourche** : la surface suit les deux
moitiés jusqu'à ce qu'elles se séparent, puis la pointe de l'îlot ; personne
n'y cède le passage. Une chaussée à sens unique a la largeur d'un sens
(`oneway` du profil, dans le thème), sans axe peint.
Un chemin de terre n'entre pas dans le carrefour d'une route revêtue : il passe
dessous, la route et son marquage restent entiers.

Un chemin de terre a la **couleur du sol tassé** qu'il traverse, relue sommet
par sommet dans la carte du sol (`roadNetwork`, `treadGround`) : sur un sol
couvert (herbe, culture, bois, lande, maquis), la terre nue du pays ; sur un
sol minéral (`trodden: 'self'` dans `SURFACE_LOOK` : éboulis, roche, sable,
glace, vase, sol nu), la même matière éclaircie — de 1,35 pour un chemin
d'exploitation, de 1,2 pour un sentier (`tread` du profil). Sur l'éboulis
basaltique de l'Etna, il est donc gris de cendre, pas brun.

Chemins et sentiers sont **aplanis** comme les routes, sur un graphe à part et
une fois le terrain des routes posé : la section est de niveau en travers, le
profil en long lissé dans un terrassement court (`pathGradeAllowance`), et le
terrain les porte, déblai comme remblai, sans falaise ni mur. Leur banquette a
la largeur de la maille du terrain ; au-delà de leur emprise, ils ne déplacent
pas le sol de plus de 1,5 m (`PATH_EARTHWORK_MAX_M`), et un sommet de la maille
n'obéit qu'au chemin le plus proche — sans quoi un lacet creuserait sous celui
du dessus. Une piste cyclable, revêtue, en reste une branche.

`brunnel` décide de l'ouvrage : un pont reçoit tablier, piles, culées et
parapets — sauf la passerelle d'un sentier ou d'une piste cyclable et le petit
pont d'une route courte et basse (`bridgeKindFor`, seuils dans
`theme.lightWorks`), qui n'ont qu'un tablier mince et un garde-corps à potelets
et lisse, avec des fûts minces pour la passerelle ; un tunnel, sa chaussée continue, sa voûte ouverte aux extrémités et ses têtes.
Un pont relevé sur plus de 420 m (`BRIDGE_MAX_SPAN_M`), comme une corniche
marquée `brunnel` d'un bout à l'autre, ne reste pont que sur les creux que sa
rive amont franchit et au-dessus des voies qu’il croise
(`groundedBridgeRuns`) ; le reste est une route au sol,
aplanie et entaillée comme les autres.
Le front remplit les écoinçons entre l’arc et la façade. Des lanternes sont
espacées de 18 m, chacune avec le halo des lampadaires et aucune vraie lumière
(`theme.tunnelLights`) : une lumière allumée à l'approche recompilait tout le décor.
Les entrées publiées par `bridgeLayer` découpent le matériau du relief sous la
voûte (24 entrées simultanées au maximum). Une limite de tuile ne crée pas de portail.
Seuls les portails situent une galerie, jamais la cote du relief à la limite de
la scène : sans portail visible, la galerie est aveugle — elle garde la forme
de sa plate-forme, s'enfonce d'un bloc sous le relief et n'a ni bouche, ni butte,
ni accès, mais coureur et caméra y passent (`tunnelAt`) ; avec un seul, la galerie
file de niveau depuis lui et s'arrête où le relief cesse de la couvrir
(`tunnelHidden`, les lignes non dessinées). Une voûte ne se voit pas de
l'extérieur : là où le relief naturel la laisse à nu, le terrain la couvre d'une
butte d'un mètre au-dessus de l'extrados (`structure.cover`, appliquée par
`transportEarthworks`), arrêtée au plan des portails ; sur les 24 premiers
mètres derrière une tête, le déblai d'un accès ne creuse pas plus bas. Le radier
qui ferme le dégagement devant un seuil ne remonte jamais au-dessus du sol affiché.
Devant le seuil, le plancher de la découpe suit la montée de l'accès : un sol qui
monte reste en place, et les coutures ne ferment que ce qui est découpé.

### Le trottoir (`streetLayer`)

**Déduit** sur les chaussées de desserte et de traversée (`major`, `minor`,
`lane`). En ville, le masque urbain autorise les deux rives sans exiger des
bâtiments proches à chaque point. Hors de ce masque, une emprise habitée,
au moins deux bâtiments dans le disque de 30 m du côté examiné et un dévers
inférieur à 14 % restent nécessaires.

Les chaussées au sol gardent les cotes de leur assise terrassée, y compris
lorsque la pente dépasse la cible de 12 %. Cette cible ne relève pas les
rues ni leurs carrefours pour fabriquer des viaducs. Les ponts peuvent être
lissés sans perdre leur dégagement ; leurs accès, les tunnels et les
chaussées inférieures des franchissements gardent leurs altitudes. Une
contrainte incompatible reste publiée dans `roads.profileConstraints.constrained`.

Une portion revêtue qui domine le sol de 2,5 m sur au moins 15 m reçoit un
tablier, des piles et des parapets, même sans `brunnel=bridge`. Le tablier et
ses parapets suivent les rampes jusqu'au premier échantillon au contact du
sol, même lorsque leur hauteur passe sous le seuil de 2,5 m. Ces supports
sont publiés par `segment.supports`, séparément des drapeaux cartographiques ;
ils ne commandent aucun terrassement. Les piles évitent les chaussées
inférieures publiées par le réseau. Les dalles de carrefour suspendues ont
une sous-face commune ; leurs bouches restent ouvertes. Le mobilier de rive
et les trottoirs au sol s'interrompent sur ces portions. Une simple corniche,
encaissée côté amont, garde son soutènement au lieu de devenir un pont.

Les rebords utilisent les repères et les altitudes de la chaussée, sans second
lissage du profil imposé.
Un lampadaire ou panneau posé à la cote de la route exige un sol affiché à
moins de 35 cm : sinon, il est omis. Les objets au sol lisent le support
triangulé lorsqu'il est disponible.

La chaussée conserve 2 cm de marge technique au-dessus de sa plate-forme
pour les écarts d’interpolation du terrain. Le déblai couvre au moins la
diagonale d’une maille afin qu’un triangle oblique ne traverse pas la route. Les marquages, raccords de
carrefour et ouvrages suivent cette cote commune. Les plates-formes de pont
restent distinctes du terrain naturel. Les remblais des accès aux ponts sont
intégrés au terrain, avec ses matières et un raccord doux, sans talus rapporté.
Il en va de même de tout remblai en terre : là où ni mur de soutènement ni
tablier ne porte une chaussée revêtue, le terrain se relève jusqu'à sa
plate-forme, sur le même fond plat et le même raccord que le déblai
(`roadCut.fillElevationAt`), sans jamais recouvrir une chaussée voisine. Un
versant franc (14 % en travers) long d'au moins cinq lignes garde son mur sur
les profils qui en portent un (`roadProfile.findEarthFills`). Dans une rampe,
le sol retient la cote la plus basse à 5 m le long du tracé
(`EARTH_ROAD_WINDOW_M`) : la chaussée y domine encore son sol de sa pente fois
cette portée, ce que la maille du terrain impose pour ne pas la percer.
La voie ferrée au sol est entaillée et remblayée de la même façon, sur son
profil naturel non lissé (`roadNetwork.cutIndexFor`), dans le même index que
les chaussées. Sous un pont routier, les rails reçoivent une tranchée locale ;
un passage à niveau reste un croisement au sol. Sur autoroute, le dégagement combine un
léger déblai et un remblai supérieur, sauf lorsque les carrefours du réseau
supérieur imposent de conserver ses accès. L'eau ne relève pas les ponts.

La géométrie se limite à un caniveau de 32 cm et une bordure en béton de
section 20 × 20 cm. Son dessus suit le support (avec 3 mm de décollement
technique) ; le caniveau incliné le rejoint depuis la rive de la chaussée.
Le caniveau gris pierre porte des joints tous les 60 cm ; le béton gris neutre,
tous les mètres. Les joints de 8 mm suivent l'abscisse du réseau et la pente
du caniveau. Une ligne sombre de 2,5 cm marque le contact entre les deux.
Le support urbain utilise des gris chauds, déclinés selon la région.
Le reste du trottoir est le support lui-même, revêtu ou enherbé : aucune dalle,
contre-pente ni jupe arrière n'est ajoutée. L'index d'exclusion ne couvre que
le caniveau et le béton.

Les petites portions sont conservées. Les interruptions correspondent aux
bouches de carrefour, aux ouvrages, à la limite de portée (450 m), aux critères
de lieu ou à une place libre inférieure aux 52 cm de la section. Les coins de
rue utilisent la même section et la même règle urbaine.

### Le mobilier de bord de route

Tout **inventé** — le schéma OpenMapTiles ne porte ni lampadaire, ni panneau,
ni borne, ni poteau. Les espacements sont ceux du terrain, desserrés d'environ
un tiers par rapport aux minimums réglementaires (un plan large paraît saturé) :

| Objet | Où | Espacement |
| --- | --- | --- |
| lampadaire | en agglomération | 38 m (major), 44 m (minor), 48 m (lane) |
| poteau électrique | hors agglomération | 62 m (major), 68 m (minor) |
| borne hectométrique | major | 100 m |
| borne kilométrique | express, major | 1000 m |
| alignement d'arbres | major hors agglomération | 16 m, en quinconce, une route sur trois sans |
| arbres de rue | major en agglomération | 11 m, des deux côtés, à 2,2 m de la rive, jamais à moins de 2,5 m d'une façade |
| panneau | major 620 m, minor 900 m | — |
| feu tricolore | major et minor, en agglomération | aux carrefours, sauf giratoire |
| haie | minor, lane et track hors agglomération | continue, une portion sur deux en bocage, une sur dix en openfield et en pays de barrière de bois, jamais en openfield du Midi, en pierre sèche ni sans clôture |
| haie de bas-côté | toute route hors agglomération sauf voie rapide, piste cyclable et sentier | continue, d'un seul côté : 34 % des portions en bocage, 10 % en barrière de bois, 6 % en openfield, aucune ailleurs |
| muret de pierre sèche | minor, lane et track hors agglomération | continu, chaque côté tiré à part, à 1,2 m de la rive, là où ne court pas déjà une haie : 55 % des côtés en pierre sèche, 20 % en openfield du Midi, 10 % sans clôture, jamais ailleurs |

Le **lampadaire** posé dépend du lieu : le modèle courant partout, sauf à
moins d'un kilomètre d'un lieu de culte relevé (`poi.class=place_of_worship`),
où il est remplacé par un modèle de style (lanterne à pans sur une colonne de
fonte de 4 m, sans crosse — halo et nappe sont alors au-dessus du pied), et
sur un sol peint `bare` — zone industrielle, commerciale et assimilée —, où
c'est un modèle LED sans vasque (`furniturePlacement.streetLampKindFor`).

Le **panneau** qu'une portion porte dépend de ce qui s'y passe : au-delà de
0,02 rad/m de courbure c'est une balise de virage, entre 0,009 et 0,02 un
danger ou une balise ; en agglomération, passage piéton (30 %), limitation
(42 %), danger ; sur grand axe, priorité (30 %), interdiction de dépasser
(28 %), limitation (24 %), danger.

Le **panneau d’entrée** exige une portion hors bâti d’au moins 150 m avant
la portion habitée et au moins un bâtiment à 80 m. Son nom vient d’abord du
lieu `city` ou `town` le plus proche dans sa portée urbaine (3 km ou 1,2 km),
puis, à défaut, du village-centre le plus proche à 1,2 km et enfin du hameau
local à 450 m. Les quartiers
sont exclus. Ces portées ne remplacent pas les limites communales absentes
des tuiles ; un centre non chargé ne peut pas fournir son nom.
La lame et le texte partagent le gabarit `theme.furniture.placeNameSign` :
3,2 × 0,8 m, avec une case de texte haute de 0,56 m, réduite pour les noms longs.

La **glissière** protège l'extérieur des virages (courbure ≥ 0,012 rad/m),
même sur terrain plat, et chaque rive qui combine au moins 90 cm de surplomb
et un versant franc (14 %). Les voies de desserte (`lane`) exigent ce surplomb
même en virage : elles sont donc moins souvent équipées.
En climat alpin ou glacial, le seuil de surplomb est divisé par deux et celui
de courbure multiplié par 0,6.
L’acier est le matériau par défaut, y compris sur les routes `minor`.
Le bois est réservé aux dessertes (`lane`) hors agglomération
ou dans une région d’estive alpine. Sans contexte connu, l’acier est retenu.
Chemins, sentiers et escaliers (`track`, `path`, `steps`) n'ont qu'une
**rambarde de bois**, et seulement à pic : versant de plus de 45° en travers,
2,5 m de vide sous la rive, sur quatre lignes au moins. Au-delà de 100 % de
pente en long, le tracé longe une paroi plutôt qu'il ne la parcourt, et n'en a
pas. Les protections
s'interrompent aux bouches des carrefours et devant une chaussée voisine.

Une haie n'est pas un balayage mais une chaîne de lobes de feuillage, éclairée
comme les buissons. Elle s'interrompt là où rien ne s'enracine
(`BARREN_SURFACES` : pierrier, rocher, glace, sable, vase, sol nu, revêtement,
eau), contrairement au muret.

Les **haies de bord de route** suivent le style de limite du pays
(`BOUNDARY_MIXES[…].roadside`) : la parcelle et la route d'un même pays se
closent de la même façon. Le **muret de bord de route** aussi :
en pays de pierre sèche, il tient la place de la haie de bocage, souvent des deux
côtés d'un chemin, et s'interrompt aux carrefours et aux bois comme elle.

La **canne de Provence** (Arundo donax, `furniture/caneBrakes.js`) borde les
routes de campagne de terrain doux (pente moyenne ≤ 0,1 : pas un lacet à flanc
de versant ; ni sentier, piste cyclable ou voie express), d'un côté tiré par
maille du sol de 240 m — rien si une haie ou un muret y court déjà —, et les berges des cours d'eau linéaires (rivière, ruisseau,
fossé, drain, intermittents compris). Le massif est un fourré de touffes
instanciées (`caneClump` : douze tiges de 3 à 4 m, feuilles alternes
retombantes vert-gris, pointes et plumets secs), deux ou trois rangées au pas
de 1,5 m (`caneClumpsAlong`), sur des mailles du sol de 24 m dont quatre sur
dix sont gardées (`caneBrakeRuns`) ; aux bouts, sur 7 m, les touffes
rapetissent jusqu'au tiers et s'éclaircissent. Tout se tire au sol, jamais au
début d'une route ou d'un trait : le massif ne change pas d'une
reconstruction à l'autre. Touffes posées des plus proches aux plus lointaines,
plafond `caneClumps`. Présence par matrice (`CANE_BRAKE_SHARES`) : grande
culture et pâture sèches, maquis, garrigue, terrasses, steppe (au bord de
l'eau seulement), marais à peine ; aucune ailleurs. Cette part se tire par
maille de 240 m.

La **roselière** (`furniture/reedBelts.js`) borde l'eau des marais : sur les
matières qui portent `reedBelt` (`wetland`), grille de 3 m sur 220 m, une
maille prend une canne de rivage (`caneClump`) quand l'eau OSM est à 3,5 m ou quand
elle tombe dans la bande que le shader peint autour des flaques
(`reedBeltShareAt`, même bruit). Plus loin de l'eau, la prairie humide n'a que
les joncs épars de `BIOME_DEBRIS`. Plafond `reedBelt`.

Les **plantes naturalisées** poussent éparses dans les pays qui les nomment
dans `naturalized` : semées sur la grille de `biomeDebris.js`, sur la matière
de la matrice (trou de la carte compris, `coverAt`) et sur celle qu'elle cède
en pente, à la densité de `NATURALIZED_SOWING`, plafond `naturalized`. Les
mêmes bordent les routes (`roadsideWild.js`) : un point par maille mondiale de
10 m, retenu s'il tombe entre 1,2 et 4,5 m de la rive, à `roadPerKm` pieds par
kilomètre (moitié en ville). Leur taille penche vers les jeunes pieds, avec
quelques vieux très gros (`naturalizedScale`), hors haie et muret, à 1,5 m des façades, plafond
`roadsideWild`, les plus proches d'abord. Elles
suivent le grain low poly du sol comme la citrouille (`GROUND_GRAIN_ITEMS`), et
leur géométrie n'est construite qu'au premier pied posé (`ON_DEMAND_ITEMS`).

- le **figuier de Barbarie** (Opuntia, `pricklyPear`, 0,3 par hectare, 0,5 à
  4 m, 5 par km de route ; toute la Sicile sous la montagne) : un dôme de raquettes ovales bombées nées les
  unes sur le bord des autres, vert-de-gris, les basses plus jaunes, quelques
  figues rouge sombre en haut ;
- l'**euphorbe arborescente** (Euphorbia dendroides, `treeSpurge`, 0,6 par
  hectare, 3 par km de route ; coteaux en terrasses de Sicile, Ligurie, Côte
  sorrentine, Madère, promontoires calcaires et Iblei) :
  un buisson vert-jaune plus large que haut, taché du jaune des cyathes, bâti
  des mêmes lobes que les buissons de la lande ;
- l'**agave** (Agave americana, `agave`, 0,21 par hectare et 2,5 par km
  de route, et `agaveFlowering`, 0,03 et 0,35 : sa hampe de 6,5 m en candélabre
  à grappes jaunes ; mêmes coteaux, côtes de Sicile, Alpujarra) : une rosette bleu-grise de feuilles larges en gouttière, deux
  feuilles mortes couchées dessous.

---


## Le paysage agraire

### Le contour d'une parcelle

C'est ce qui se lit de plus loin — un bocage compartimente l'horizon, un
openfield le laisse filer. Tiré par style de limite — la matrice du pays en
nomme un (`BOUNDARY_MIXES`) —, et seulement sur les parcelles cultivées ou
pâturées :

| Style | Labour | Pâture |
| --- | --- | --- |
| bocage | haie 62 %, rien 38 % | haie 20 %, barrière 38 %, barbelé 42 % |
| openfield | **rien 82 %**, haie 18 % | barbelé 50 %, barrière 30 % |
| dry_openfield | **rien 82 %**, mur de pierre sèche 18 % | barbelé 50 %, barrière 30 % |
| drystone | **mur de pierre sèche 50 %**, rien 50 % | mur 60 %, barbelé 25 % |
| wood_fence | rien 75 %, haie 25 % | **barrière de bois 60 %**, barbelé 25 % |
| none | rien 85 %, mur 15 % | rien 60 %, barbelé 25 %, mur 15 % |

Deux règles priment sur le tirage : au-delà d'un certain **dévers** (de 5 % en
pays de pierre sèche à 28 % en pays de barrière de bois), c'est le mur, parce que la pierre
sort du premier pli de terrain ; et une parcelle **en culture** ne se clôt pas —
le blé ne s'échappe pas.

Le contour tiré n'est posé que là où il sépare deux terrains ouverts : on lit
le sol à 8 m de part et d'autre (`BOUNDARY_SIDE_PROBE_M`), et le tronçon qui
longe un bois ou une zone bâtie est retiré — la lisière et le village tiennent
lieu de limite. Le rocher et l'éboulis ne reçoivent rien.

### Ce qui est semé dans une parcelle

| Contenu | Condition | Densité |
| --- | --- | --- |
| bottes de foin | `farmland`, ou culture en labour | 0,4/ha |
| troupeau | `grass`, `meadow`, `grassland` | 2,4 bêtes/ha, groupées |
| tas de bois | `wood`, rangés en lisière | 0,8/ha |
| gibier | `wood` | 0,3/ha, un massif sur deux en porte |
| arbres de parc | `grass` sous-classe `park` | une maille de 13 m sur 0,45 (≈ 27/ha), hors allées, eau, bois et bâtiments |
| arbres de place | polygone `transportation` path/pedestrian | une maille de 15 m sur 0,4, un banc au pied de 35 % d'entre eux |
| arbres de bourg | `landuse` d'habitation, sur sol `settled` (jamais sur le revêtement d'une ville) | une maille de 18 m sur 0,3 (≈ 9/ha), à 3 m au moins d'une façade |

### Les vides de la ville

Un terrain nu au milieu du bâti — ni bâtiment, ni rue, ni vert relevé — et une
place piétonne relevée sont garnis par `furniture/townPlots.js`. Un point est
semé par maille mondiale de 40 m, puis **recentré** dans son vide (poussé du
côté où ses sondes vont le plus loin) avant qu'on mesure la place libre autour
de lui : sans quoi seuls les vides où le tirage tombe par chance au milieu
seraient garnis. Deux disques libres qui se recoupent sont le même vide.

| Place libre | Sol | Ce qui y est posé |
| --- | --- | --- |
| 22 m et plus (16 m sur une place piétonne) | revêtu (`pavement`), ou place piétonne | **piazza**, une disposition sur quatre tirée par place : *anneau* (bancs tournés vers le centre à 7 m, bacs entre eux, arbres et lampadaires au pourtour), *mail* (allée de 10 m entre deux rangées d'arbres tous les 8 m, bancs tournés vers elle, lampadaires dans les rangées, un bac à chaque bout), *quinconce* (arbres en rangées décalées de 8 m, 10 au plus, milieu dégagé, un banc au pied d'un sur trois, lampadaires au pourtour), *croix* (deux allées croisées, un lampadaire au bout et un banc près du centre de chacune, un arbre et un bac par quart). Sauf le mail, le centre porte une fontaine (toujours sur une place relevée, 35 % ailleurs, un arbre sinon ; jamais si une fontaine ou un monument y est déjà). Lampadaires allumés la nuit |
| 22 m et plus | habitat, ou rien de relevé | **parc** : arbres serrés, massifs, bacs, bancs tournés vers le milieu |
| 10 à 22 m | tous | **placette** (55 % des vides) : un arbre, un ou deux bancs dos au tronc, un bac |
| 6 à 10 m | tous | **recoin** (50 %) : un bac à fleurs, un banc dos à lui |

Hors place piétonne, le vide doit être en ville : six bâtiments à 90 m, ou des
rues sur trois côtés. Les places, parcs et placettes sont plafonnés à 60, les
recoins à 60 à part, les plus proches d'abord.

Le **marché de Noël** (`furniture/christmasMarket.js`, réglage
`theme.furniture.christmasMarket`, nul sauf en hiver) : les tuiles n'exposent
ni `amenity=marketplace` ni `place=square`, donc une grande place piétonne
relevée (1 200 m² et plus) entourée d'au moins 16 bâtiments à 90 m de son bord
porte des chalets de bois (`marketChalet`, `marketChaletGreen`,
`marketChaletSlate` : bois et toit tirés par position) alignés en deux rangées
face à face séparées de 5 m, ou en U sur les places de plus de 2 600 m² (40 %).
Le centre de la place reste libre sur 4 m (le sapin y est posé par ailleurs).
Rien sur une place de hameau ou de rase campagne. Les chalets évitent bâti,
chaussée, eau et arbres ; la meilleure de dix-huit dispositions (deux axes,
neuf décalages du centre) est gardée, et un chalet resté seul est écarté. Trois
marchés au plus, 96 chalets au plus, les plus proches d'abord. Une guirlande
court le long des égouts et s'allume la nuit comme le verre des lampadaires.

Le **troupeau** : la pente tranche d'abord (au-delà de 34 %, chèvre ou mouton),
la matrice du pays déplace ensuite la bascule — 28 % d'ovins en bocage, 72 %
en lande, 85 % en désert. Sinon vache, et rarement cheval (8 %)
ou âne (7 %).

### Le vivant hors parcelle

Une lande, un pré salé ou une estive n'ont pas de contour fermé — pas de
`landuse=farmyard` ni de clôture à lire — et restaient vides pour cette seule
raison, alors que c'est justement le paysage où le mouton fait le décor.
`buildOpenPastureFauna` (`furniture/parcelFauna.js`) pose le même troupeau
(`placeHerd`, même choix d'espèce) sur les matières `heath`, `saltmarsh` et
`alpine`, sur une grille ancrée au monde (400 m de portée, maille de 70 m)
plutôt que dans un contour — un petit carré de dispersion en tient lieu, sans
prétendre à une clôture.

Les bêtes se regardent depuis la route. Hors parcelle, un groupe est ramené au
bord de la chaussée la plus proche (150 m au plus) et n'existe pas sans elle ;
dans une parcelle, troupeau et gibier se tiennent au premier point du contour
face à la route, cherchée jusqu'à 250 m du centre (`roadwardFocus`).

| Contenu | Condition | Densité |
| --- | --- | --- |
| troupeau hors parcelle | `heath`, `saltmarsh`, `alpine` ; `wetland` dans un pays à `herds` | 0,06 groupe/ha, 2 à 4 têtes ; dans un pays à `herds`, en `wetland` et `saltmarsh` (manade) : 0,2 groupe/ha, 4 à 8 têtes |
| colonie de flamants | `wetland`, `mud`, `saltmarsh`, bord de l'eau (10 m), dans un pays à `colonies` ; ramenée au bord de la route la plus proche (150 m au plus, à plus de 22 m d’elle) ; sans route à portée, pas de colonie | une maille de 120 m sur quatre, 8 à 20 têtes, 72 au plus |

Les flamants ont leur sous-plafond (`FURNITURE_LIMITS.flamingos`) pour qu'une
colonie proche ne prenne pas les places animées des manades.

Un pays qui nomme ses troupeaux (`region.herds`) les pose à la place du tirage
ordinaire : chevaux gris et taureaux noirs en Camargue (robes `camargueHorse`,
`camargueBull`).

Le plafond est celui de toute la faune (`FURNITURE_LIMITS.fauna`, **partagé**) :
sur une bulle très riche en lande, un groupe de plus peut évincer une vache de
pré clos posée par ailleurs. La portée choisie (400 m) et la densité basse
(0,06/ha) rendent ce cas rare en pratique, sans budget séparé pour l'exclure.

Le **gibier** : 42 % des massifs ne portent rien du tout, et c'est voulu — un
chevreuil dans chaque bois est un parc animalier. Un massif habité tire d'abord
s'il abrite un carnassier (14 %), puis lequel :

| Matrice | Gibier | Carnassiers |
| --- | --- | --- |
| hedgerow_meadow | chevreuil, biche, sanglier | renard |
| garrigue | sanglier surtout | renard |
| broadleaf_woodland, openfield_cropland | cerf, biche, sanglier | renard, loup |
| boreal_taiga | **renne**, biche, cerf | renard, loup, **ours** |
| alpine_pasture | cerf, biche | renard, loup, ours |
| desert_stone, desert_sand, bare_rock | rien | rien |

### La ferme (`_placeFarmstead`)

**Déduite**, faute de `landuse=farmyard` dans cette donnée : une parcelle
cultivée ou pâturée de moins de 3 ha, avec au moins deux bâtiments relevés dans
les 80 m. Elle reçoit une grange, un hangar, un ou deux silos, des serres, et ce
qui la rend habitée — du linge qui sèche, des poules.

> **À reprendre** : le tirage des serres est forcé à 1 dans le code, avec le
> commentaire « TEMPORAIRE (inspection visuelle) […] à remettre à 0,4 ».
> Toutes les exploitations en portent donc aujourd'hui.

---

## Les repères du paysage

| Objet | Régime | Condition |
| --- | --- | --- |
| **éolienne** | inventé | maille de 320 m, 8 % — hors bâti, hors route, hors espace sauvage protégé, sur un point haut |
| **pylône** | inventé | mêmes conditions, 6 % |
| **antenne de sommet** | relevé | sur un `mountain_peak` de classe `peak`, un sur trois ; recalée sur le maximum du relief naturel à moins de 100 m, contrôlé tout autour jusqu'à 140 m ; ni col, ni route, ni eau, ni bâti, ni espace sauvage protégé |
| **phare** | relevé | phares tenus à la main (`core/namedLighthouses.js`, coordonnées OSM : col de l'Oberalp, petite tour rouge à bande blanche `lighthouseRed` à l'échelle 0,45) à leur place exacte, base dégagée de la chaussée ; sinon sur le trait de côte d'une nappe `ocean`, un point sur quarante (~2,5 km), monté au point le plus haut dans un rayon de 500 m, à moins de 120 m du rivage, hors bourg et hors enclos historique (`park` `class=historic`) ; la nuit, un halo à la lanterne et deux faisceaux qui tournent (`lighthouseLight`) |
| **arbre de crête** | inventé | maille de 140 m, 3,5 %, sur un point haut dégagé — une essence du pays |
| **moulin à vent** | inventé | hameau (moins de 20 bâtiments), 10 % |
| **moulin à eau** | inventé | hameau, 6 % |
| **château d'eau** | inventé | bourg (20 à 150 bâtiments), 30 % |
| **rocher** | inventé | sol minéral (> 55 %) et pente, ou pente > 28 % — trois tailles |

Une éolienne s'oriente **face au vent** courant, pas au hasard.
Les antennes ont un treillis triangulé, une galerie, des panneaux et deux
paraboles. La nuit, leur pointe et le toit des nacelles d'éoliennes portent
un feu rouge : un flash de 0,3 seconde toutes les deux secondes, avec un halo
visible au loin mais occulté par le relief (`obstacleLights`). Les feux suivent
la part de nuit du ciel et s'éteignent le jour.

Un cimetière sur cinq (tirage au centroïde du site) est **hanté** : un à trois
fantômes blancs, dôme et ourlet ondulé, yeux sombres, flottent au-dessus des
tombes (`cemeteryGhosts`). Ils ne paraissent qu'en pleine nuit (part de nuit
au-delà de 0,6), et chacun n'est visible que 45 % d'un cycle de 45 secondes.
Un site sans tombe n'en porte pas.

Les repères de bourg sont posés **hors** du périmètre bâti, à 1,25 fois son
rayon : si le point tiré retombe dans un bâti voisin ou sur une route, on
renonce plutôt que de le déplacer — un repère qui bouge d'une reconstruction à
l'autre est pire que pas de repère.

### Bonhommes de neige et décorations de Noël

Posés seulement quand le thème les règle (`theme.furniture.snowmen` et
`theme.furniture.christmas`, `null` hors hiver), par `furniture/winterFurniture.js`.

- **Bonhomme de neige** (`snowman`, ~1,6 m) : devant une part des maisons d'un lieu
  habité (`snowmen.perHouse`) et à l'écart d'une part des places, parcs et placettes
  de `townPlots` (`snowmen.perPlot`), seulement où le sol est tout
  blanc (`snowSettledAt`). Hors chaussée, eau, bâti.
- **Sapin de Noël** (`christmasTree`, ~5,5 m) : un par place ou placette dont le
  genre est dans `christmas.plotKinds`, au centre, sinon au premier point libre
  d'un cercle de 3,5 m ; avec ou sans neige. Guirlande et étoile allumées la nuit.
- **Étoile de lampadaire** (`lampOrnament`) : un lampadaire de rue de l'habitat sur
  `christmas.lampEvery`, tiré sur sa position ; allumée la nuit.
- **Guirlandes de façade** (`furniture/christmasGarlands.js`, réglage
  `christmas.garlands`) : ampoules de cinq couleurs en festons sous l'égout (au
  plus haut à `heightMaxM` du sol) de la façade sur rue d'une part des bâtiments
  (`share`), en festons arrondis, sans descente le long des arêtes. Ni les
  monuments (église, château, rempart, ruine, mosquée) ni les granges.
- **Traversées de rue** : un câble d'ampoules entre deux façades qui se font face
  de part et d'autre d'une chaussée (4 à 22 m, 3,8 m de hauteur libre), portant
  étoile, flocon, sapin ou cloche ; au moins 14 m entre deux traversées, et
  aucune dont le câble passerait à travers un bâtiment.

Les guirlandes sont une seule géométrie, rallumée la nuit par un second maillage
qui la partage.

Le feu nocturne passe par la surcouche de verre des lampadaires (`LAMP_GLASS`,
`furnitureLayer.setNight`) : même géométrie, additive, sans lumière three.js.

### Les feux d'artifice

Ils ne viennent d'aucune donnée : `World.launchFireworks` les tire où et quand
l'application le demande (`layers/fireworks.js`), et ils s'oublient une fois finis.

## Les objets de biome

**Inventés**, sur une seconde grille — plus courte (300 m) que celle du
mobilier ordinaire — qui choisit par **nom de matière** plutôt que par pente
ou sol nu : `buildBiomeDebris` (`furniture/biomeDebris.js`), qui lit la table
`BIOME_DEBRIS` (`furniture/catalog.js`).

| Objet | Biome (matière) | Densité |
| --- | --- | --- |
| bloc (`rockSmall`, `rockBoulder`, `rockOutcrop`) | lande (`heath`) | 0,12/ha |
| bloc, surtout des petits | maquis (`scrub`) | 0,15/ha |
| souche, tas de bois mort | bois (`wood`) | 0,2/ha |
| touffe de joncs | marais (`wetland`) | 0,08/ha |
| bois flotté | vasière (`mud`), sable (`sand`) | 0,05/ha |
| bloc erratique (`rockBoulder`, `rockSmall`) | pelouse d'altitude (`alpine`) | 0,1/ha |

Les blocs de lande, de maquis et d'alpage reprennent les formes de `buildRocks`
(le rocher de pente et de sol nu) : même catalogue, deux semis indépendants —
l'un lit la pente, l'autre le nom de la matière.

## Ce que la couche `poi` donne vraiment

Ce sont les seuls objets de mobilier que le schéma porte nommément, donc les
seuls qui soient à leur vraie place : abribus (`bus`, `bus_stop`), fontaine
(`drinking_water`, `fountain`), lavoir (`wash_house`, `watermill`), monument,
tour, grande roue (`theme_park`). Les châteaux habillent leur empreinte bâtie. L'abribus est repoussé hors de
l'emprise routière — il est souvent porté par le tracé de la voie elle-même —
et tourné vers la chaussée.

L'abri qu'OSM relève comme un bâtiment n'est pas extrudé : une emprise de
15 m² au plus, à moins de 25 m d'un arrêt de bus ou de tramway, est écartée
du bâti (`buildingInterpretation.isTransitShelter`). Les tuiles ne portent pas
le type de la construction ; la taille et l'arrêt voisin en tiennent lieu.

La **fontaine** posée dépend du lieu (`furniturePlacement.fountainKindFor`) :
fontaine Wallace (socle octogonal, quatre cariatides sous un dôme, fonte
verte, 2,70 m) sur le sol revêtu (`pavement`) d'une grande ville ; vasque octogonale
et colonne dans un bourg (emprise bâtie, sol par défaut) ; robinet sur dalle,
le même qu'au cimetière (`cemeteryTap`), hors de toute agglomération.

La couche `poi` ne garde qu'une petite part des fontaines d'OSM (sur un
échantillon de fontaines françaises, une sur vingt-cinq). Une application qui
en connaît d'autres les fournit par `world.setExtraFountains([{ lng, lat }])`
(`pointsOfInterest.placeExtraFountains`) : posées de la même façon, sauf si une
fontaine des tuiles est déjà à moins de `EXTRA_FOUNTAIN_MERGE_M`, et rendues
par `world.fountainsNear` comme les autres.

L'**abribus** posé dépend lui aussi du lieu (`busShelterKindFor`) : mini
chalet en climat de montagne (`alpine`, `mediterraneanMontane`,
`oceanicUpland`), quelle que soit l'agglomération — la montagne l'emporte sur
tout le reste ; sinon abri de plaine en emprise bâtie ; tôle et poteaux
d'acier, plus sommaire, hors agglomération.

---

## Le vivant

| Objet | Nombre | Comportement |
| --- | --- | --- |
| bêtes au sol | 240 animées au plus | haltes et trajets sur un circuit fermé, jusqu'à 8 traversées de route en cours |
| tracteurs | 12 animés au plus | aller-retour sur un passage de labour, 1,1 à 1,8 m/s |
| spectateurs | 96 au plus, 24 par groupe | seulement sur demande de l'application (`world.cheer`) : rangés sur l'accotement face à la chaussée, sautillent et agitent les bras ; un groupe s'oublie à 600 m de l'observateur |
| trains | 4 en circulation au plus, une locomotive et 3 voitures | naît à 350 m en amont de l'observateur sur une voie à moins de 500 m, roule à 22 m/s jusqu'au bout de la voie ou à 1,4 km de l'observateur |
| fumée de cheminée | toutes les cheminées qui fument, 6 bouffées chacune | montent de 6 m et dérivent de 3,5 m sous le vent en 7 s |
| oiseaux | 22 | dérivent entre 16 et 52 m au-dessus de l'observateur, 3 à 9 m/s |
| montgolfières | 5 | dérivent entre 90 et 240 m au-dessus de l'observateur, 0,5 à 1,6 m/s, chacune avec ses deux couleurs propres et l'un des 5 motifs de toile (fuseaux, bandes, spirale, zigzag, damier) ; fuseaux bombés, bouche ouverte, nacelle suspendue avec brûleur (`models/balloon.js`) |
| chauves-souris | 6, de nuit | un passage de 13 s dans 60 % des fenêtres de 40 s, en troupe à 3–9 m au-dessus de l'observateur et à moins de 10 m de lui, vol heurté |
| lucioles | 180 au plus, de nuit | une maille de 4 m sur 2,5 dans le bois (part ≥ 0,5), à moins de 45 m de l'observateur, ancrées au sol ; un bref éclat toutes les 2,5 à 6 s |
| étourneaux | 48, de jour | un dortoir par maille de 120 m sur 3 environ, à la lisière du bois qui fait face à la route la plus proche (à moins de 150 m) ; levé quand l'observateur passe à moins de 45 m du point de route qui lui fait face, le vol fuit en montant pendant 14 s ; le même dortoir se repose 10 min. Aussi sur demande de l'application (`world.raiseStarlings`) : le dortoir le plus proche à 450 m, sinon la lisière boisée la plus proche, de préférence dans le regard |
| hirondelles | 48 posées et 48 en vol au plus, de jour | 3 à 10 en rangée, à 0,45–1,55 m l'une de l'autre, sur une portée de ligne aérienne sur 28 environ (tirée de son milieu), à moins de 160 m de l'observateur, ou sur demande de l'application (`world.perchSwallows`) sur la portée la plus proche ; silhouettes grossies 2,2 fois (posées, environ 30 cm de haut ; 73 cm d'envergure en vol) ; levées quand il passe à moins de 30 m d'elles, en vague depuis le bout le plus proche de lui : chacune bascule en avant, tombe du fil dans le sens où elle regarde, nez bas, accélère jusqu'à 14 m/s en virant à l'opposé, inclinée dans ses virages, puis file en crochets, piqués et ressources, battues (9 par seconde) et glissés alternés, 9 s ; la portée reste vide 5 min |
| poussière de tracteur | 16 bouffées par tracteur animé | levée à l'arrière, monte à 0,3 m/s, dérive au vent à 0,9 m/s, s'étale de 1,6 à 11 m en 9 s |

Les bêtes, les tracteurs, les trains et les spectateurs sont les seules choses posées au sol
qui bougent d'une image à l'autre ; tout le reste du décor est reconstruit tous les 250 m
et immobile entre deux reconstructions. Un tracteur n'est pas une bête
(`tractorLayer`, pas `faunaLayer`) : rien en lui n'est articulé, il ne fait
qu'un aller-retour entre deux points composés une fois par
`furniture/parcels.placeTractor`, sur un champ en labour (`plough`), 12 % du
temps. Sa poussière se déduit du même aller-retour : une bouffée d'âge `a` est
partie de là où était le tracteur il y a `a` secondes.

Un **train** (`trainLayer`) parcourt les voies que `railwayLayer` publie :
tronçons `rail` recousus par-delà les bords de tuile, hors tunnel et hors voie
de service (garage, faisceau, embranchement). Il naît à chaque reconstruction
de la voie ferrée sur une voie proche qui n'en porte pas (`TRAIN_SPAWN_CHANCE`
règle la part des voies qui en reçoivent un), et suit sa propre route : à
chaque reconstruction il reprend devant lui la voie neuve qui passe sous sa
tête, et au bout d'une voie il enchaîne sur celle qui la prolonge. Il ne
disparaît qu'au vrai bout de la voie chargée — entrée de tunnel, bord des
tuiles — ou loin de l'observateur. Ses trois phares avant restent allumés
jour et nuit ; les baies de ses voitures s'allument la nuit, avec la même
opacité que les fenêtres du bâti.

Ces mêmes voies portent une **caténaire** (`railwayLayer`), faute de savoir
lesquelles sont électrifiées : les tuiles ne le disent pas. Un poteau à
potence tous les 54 m, à 2,8 m de l'axe, du côté que le ballast d'une voie
voisine laisse libre — aucun sur une voie médiane de faisceau ; un fil de
contact à 5,5 m au-dessus du rail, un porteur à 6,7 m aux appuis qui pend de
0,9 m à mi-portée.

L'**oiseau** change d'espèce avec le lieu : un corvidé qui dérive au vent
partout, un rapace qui tourne en rond au-dessus d'un relief de montagne
(pente ou altitude — `lifeLayer.setRelief`), une mouette qui tourne à moins
d'un kilomètre d'une nappe `ocean` (`layers/coast.js`,
`lifeLayer.setSeaDistance`). La mer passe avant le relief.
C'est un remplacement, jamais deux espèces à la fois.

Les **chauves-souris**, les **lucioles**, les **étourneaux** et les
**hirondelles** s'y ajoutent sans rien remplacer (`batFlight.js`,
`fireflies.js`, `starlings.js`, `swallows.js`, animés par `lifeLayer`). Les
chauves-souris suivent l'observateur comme les oiseaux ; les lucioles sont
tirées de la grille mondiale et de la part de bois de la carte du sol
(`GroundClassMap.woodAt`). Les dortoirs d'étourneaux et les hirondelles sont
composés par le mobilier, qui seul connaît la route : dortoirs adossés à la
route comme les troupeaux (`furniture/roosts.js`, `furnitureLayer.roosts`),
portées de ligne aérienne (`furnitureLayer.wireSpans`) ; `worldComposer` les
passe à `lifeLayer.advance`.

## Le ciel et le temps

Le ciel suit le modèle de Preetham, avec les nuages natifs de three : rien n'y
est peint à la main. Le **temps** n'est pas une direction artistique — il ne vit
pas dans le thème mais arrive de l'application, clé par clé : couverture
nuageuse, précipitation (`rain` ou `snow`) et intensité, vent.

Ce qu'il change : la source de lumière (voûte plutôt que disque solaire quand
c'est couvert, donc ombres effacées et relief moins modelé), la portée du
brouillard, la teinte du sol (mouillé, il fonce et sature), et deux couches de
particules — la pluie ou la neige, et les feuilles arrachées par le vent, qui
s'éteignent dès qu'il pleut.

---

La lune est celle de la date et du lieu : position et phase sont calculées
(`moonDirection`, dans `environment/shadowFrame.js`), sans rien télécharger. Elle
peut donc être un croissant, ou ne pas être levée du tout. En nuit américaine,
c'est elle qui éclaire quand elle est assez haute.

Le ciel nocturne porte des étoiles filantes fines et brèves, des satellites
ponctuels à lumière constante et des avions lents à feux rouge/vert et doubles
éclats blancs. `environment/nightTraffic.js` calcule leurs trajectoires sur la
sphère, sans dépendre de la caméra. Ils avancent en secondes réelles via
`advance()`, même si la date simulée est figée ; crépuscule, horizon et couverture
nuageuse les effacent. Le thème `sky.nightTraffic` règle dimensions et couleurs.
Les nuages de jour restent la nuit, repeints d'un gris tiré de `nightHorizon`
et éclairés près de la lune ; pluie et couvert y tendent un plafond continu
(`nightCloudVeil`, dans `weather.js`) qui cache étoiles, lune et passages.
Le banc `demo/lab/sky.html` les fige avec `time`.

## Les cadences

Savoir à quel rythme chaque chose est refaite explique la plupart des « ça a
bougé tout seul » :

| Ce qui est refait | Tous les |
| --- | --- |
| tout ce qui vient du vectoriel : carte du sol, falaises, chaussées, ponts, rails, bâti, voirie, jardins, mobilier, bêtes, tracteurs, arbres | 250 m (`DECOR_STEP_M`), d'un bloc ; moins en ville, voir plus bas |
| éclaircie du sous-bois au-delà de 150 m | 8 m |
| cultures, semées autour de l'observateur | 10 m |
| oiseaux, montgolfières, fumée de cheminée, chauves-souris, étourneaux, hirondelles, pluie, vent | chaque image |
| lucioles, semées autour de l'observateur | 4 m |

Le décor se refait toutes couches ensemble, jamais une seule : quand
l'observateur s'est éloigné de 250 m du dernier point de reconstruction, quand
la région, le repère ou la surface affichée du terrain ont changé, ou quand
des tuiles nouvelles sont arrivées (`core/decorReach.js`). Chaque couche
construit son détail sur au moins 800 m autour de ce point, et aucun plafond
n'y retire rien en deçà ; la carte du sol est calée sur une grille de texels
fixe dans le monde. Une reconstruction redonne donc, à moins de 500 m de l'observateur, ce
qui y était déjà peint. Le banc `placeLab.walk()` le mesure.

En ville, le détail se resserre. Avant chaque reconstruction, les murs bâtis
sont comptés par couronne de 50 m autour de l'observateur ; le rayon de toutes
les couches (bâti, voirie, chaussées, jardins, mobilier) s'arrête là où leur
cumul dépasse 60 km (`DETAIL_WALL_BUDGET_M`), jamais sous 300 m. Au-delà, rien
n'est posé : il reste le relief, la carte du sol et les arbres. Les trois
distances gardent leurs proportions — pour un rayon de 400 m, la relève a lieu
tous les 117 m et rien ne se repeint à moins de 233 m. Un village n'atteint pas
le budget et garde toute sa portée. `createWorld({ detail: { budget } })` le
règle, `Infinity` le retire.

## Les limites connues

Ce sont des manques constatés dans le code, pas des jugements sur le rendu.

1. **Le non-classé est ce que le pays y met** (`matrix`). Un désert
   cartographié nulle part reste donc une prairie, à l'intérieur même d'une
   région qui ne le décrit pas.
2. **La table des régions ne couvre que les pays listés en tête de
   `src/core/regions/`.** Ailleurs, le décor s'éteint : rien n'est chargé ni posé, on voit le ciel et
   rien dessous.
   Imposer une région (`world.setRegion`) le rallume n'importe où.
3. **La ville est un disque**, pas un contour : sa portée se tire d'un point
   `place` (3 km pour une `city`, 1,2 km pour une `town`), seule chose que la
   donnée dise du rang d'une agglomération. Une banlieue loin du point nommé
   n'est pas pavée.
4. **Un marais n'a qu'une forme** : les tuiles servies ne transmettent presque
   jamais la sous-classe d'une zone humide (seul `saltmarsh` a été vu). Un
   marais boisé est peint comme une roselière, sans arbres.
5. `natural=shingle` et `mud` **n'arrivent jamais** jusqu'à nous en tant que
   couverture : le tableau de correspondance de `landcover` est fermé et ne les
   retient pas. `rock` y est en revanche bien présent (sous-classes `bare_rock`
   et `scree`), et `cliff` arrive par une autre porte que celle où on le
   cherche : ce n'est pas une couverture mais une **polyligne** de la couche
   `mountain_peak`, servie à partir du zoom 13 aux côtés de `ridge` et `arete`.
   Le moteur ne la lit pas : la falaise est celle du MNT.
6. **Un cours d'eau plus étroit qu'un texel** (2,7 m) ne peut pas être rasterisé
   proprement : le drain (1,6 m) et le fossé (1,2 m) se rendent en pointillé.
   Voir `docs/surfaces.md`.
7. Le dispatch des points d'intérêt au-delà des trois premières lignes
   (abribus, fontaine, lavoir) suit le schéma `poi.yaml` **sans avoir été
   vérifié** sur les tuiles réellement servies.

## Comment vérifier ce que la donnée dit, sans deviner

Dans la démo, cocher **« étiquettes »**. Chaque couche nomme ses maillages et
`objectLabels` les traduit : une étiquette dit ce que l'objet est *pour le
code*. Les cultures et les surfaces, qui n'ont pas d'objet, sont retrouvées par
échantillonnage de la carte du sol. Pas d'étiquette : la donnée ne dit rien à
cet endroit, et c'est le repli qu'on voit.

---

## Glossaire

Les mots qui reviennent dans ce document et dans le code, par ordre
alphabétique. Chacun dit aussi *pourquoi* la chose existe : c'est ce qui manque
le plus souvent quand on lit un terme pour la première fois.

**Albédo** — la couleur d'une matière, exprimée en lumière réfléchie plutôt
qu'en couleur d'écran (0,05 pour une herbe grasse, 0,62 pour du sable). C'est la
seule chose d'une surface qui se lise encore à cent mètres, donc la seule qui
compte vraiment.

**Assolement** — la répartition des cultures d'une région : ce qu'on a une
chance de trouver dans un champ tiré au hasard. Le nôtre est la liste `farming`
du dossier de région, ordonnée du plus répandu au moins répandu.

**Balayage** (`appendProfile`) — construire un volume en promenant une section
constante le long d'une ligne. C'est ainsi que sont faits les murets,
les glissières et les murs : une forme en travers, répétée tout du long.

**Bocage / openfield** — les deux trames agraires opposées. Le bocage
compartimente l'horizon en chambres closes de haies ; l'openfield le laisse
filer sans limite visible. C'est ce qui se lit de plus loin dans un paysage
agricole, avant toute couleur.

**Brunnel** — mot du schéma OpenMapTiles, contraction de *bridge* et *tunnel* :
l'attribut qui dit qu'un tronçon de route passe au-dessus ou au-dessous du
terrain. C'est lui qui décide qu'on construit un pont ou une voûte de tunnel.

**Bulle** — la portion de monde chargée et affichée autour de l'observateur.
Elle a un rayon fini, elle suit l'observateur, et tout le décor est reconstruit
quand elle se déplace assez.

**Canopée / strate basse / sous-bois** — les étages d'un bois. La canopée est le
couvert des grands arbres, la strate basse ce qui pousse au sol (herbe,
litière), le sous-bois ce qui pousse entre les deux (ronces, jeunes pousses,
arbustes). Un taillis *est* son sous-bois ; une futaie entretenue n'en a
presque pas.

**Carte du sol** (carte de classes, `groundClassMap`) — une image de 1536 × 1536
points couvrant 4 km de côté autour de l'observateur, où l'on peint l'occupation
du sol avant de l'afficher. Chaque point y porte un numéro de matière et un
numéro de culture. Tout le reste du décor la relit : le sol y prend sa couleur,
la forêt ses arbres. C'est la source unique — d'où le fait
que rien ne peut se contredire.

**Classe / sous-classe** — les deux attributs par lesquels une tuile décrit une
entité (`class: 'grass'`, `subclass: 'heath'`). Ce ne sont **pas** les tags
OpenStreetMap : c'est OpenMapTiles qui range les tags d'origine dans une liste
fermée de classes, et ce qui n'y entre pas ne nous parvient jamais.

**Couche** (*source layer*) — un des tiroirs d'une tuile vectorielle :
`landcover`, `building`, `transportation`… Neuf sont ouvertes, et une entité qui
n'est dans aucune n'existe pas pour nous.

**Dévers** — la pente du terrain **en travers** d'une route, par opposition à la
pente dans son axe. C'est ce qui décide si une chaussée mérite un mur de
soutènement ou une glissière.

**Emprise** (routière) — la bande que la chaussée occupe réellement : le bitume
plus son accotement creusé. Rien n'a le droit de la franchir — ni haie, ni
botte de paille, ni arbre. C'est la frontière partagée du paysage, et elle est
tenue en un seul endroit pour que toutes les couches disent la même chose.

**Essence** — l'espèce d'un arbre, au sens forestier. Nous n'en distinguons que
quatre silhouettes : feuillu, résineux, colonne (peuplier, bouleau), buissonnant.

**Matrice** — le paysage là où la carte se tait (bocage, openfield, garrigue,
steppe, alpage…). C'est le champ le plus lourd de conséquences d'un dossier de
région : en rase campagne, le vectoriel se tait sur la plus grande part du sol.
Elle décide aussi du lavage du sol, de la trame des limites, de la couleur de
l'air, du revêtement urbain et du troupeau.

**Graine / tirage** — un nombre pseudo-aléatoire *reproductible*, calculé à
partir d'une position au sol arrondie à 50 cm. C'est ce qui fait qu'un objet
« tiré au hasard » retombe toujours au même endroit avec la même apparence :
sans ça, chaque reconstruction redistribuerait tout le décor.

**Instance** — une même forme dessinée des milliers de fois avec une position,
une taille et une teinte différentes, en un seul ordre donné à la carte
graphique. Les tiges de culture, les arbres et les lampadaires sont des instances
— c'est ce qui rend leur nombre abordable.

**Région naturelle** — un pays au sens paysager (l'Anjou, la Mancha, les
Landes), décrit par un dossier fermé : sa matrice, sa pierre, son bâti, son
assolement, ses essences. Le pays d'un lieu est celui dont une ancre est la plus
proche.

**Lisière** — le bord d'un bois, vu du dehors. Traité à part : la canopée y
baisse et la strate basse y monte, parce qu'un bois vu de l'extérieur est un mur
de feuilles et non une coupe dans une futaie.

**Litière** — le sol d'un bois : feuilles mortes et herbe rase, pas une prairie
à l'ombre.

**Maille** — une case d'une grille imaginaire posée sur le monde (1400 m pour le
rebord de voirie et les ponts, 320 m pour les éoliennes).
Tout ce qui est tiré au sort l'est **par maille**, ce qui donne au tirage un
ancrage au sol.

**MNT** (modèle numérique de terrain) — le relevé d'altitude du terrain, lu dans
des tuiles d'élévation. Il est bruité au mètre près, d'où les lissages
partout où une route ou une berge doit rester droite.

**OpenStreetMap / OpenMapTiles / OpenFreeMap** — trois choses différentes qu'il
vaut mieux ne pas confondre. OpenStreetMap est la base de données mondiale ;
OpenMapTiles est un **schéma** qui décide comment ses tags sont rangés en
classes et découpés en tuiles ; OpenFreeMap est un hébergeur qui sert des tuiles
à ce schéma. Nous lisons le schéma, pas OSM : c'est pourquoi certains tags
existants ne nous parviennent jamais.

**Ourlet** — une bande de matière ajoutée le long d'une ligne (ici, les sept
mètres de bois de part et d'autre d'un cours d'eau). Voir *ripisylve*.

**Peuplement** — la structure d'un massif forestier : à
quelle hauteur, à quelle densité, avec quel sous-bois. Désigné par l’essence
qui domine la maille de 420 m, tirée selon le rang des essences du pays.

**Plate-forme** — l'assise horizontale sur laquelle une route est posée, une
fois le terrain entaillé ou remblayé. Une route ne suit pas le terrain brut :
elle se creuse une plate-forme, et le terrain s'y raccorde de part et d'autre.

**Profil** — la catégorie d'une chaussée pour nous (express, major, minor, lane,
track, path, cycleway), déduite de sa classe OSM. Il donne la largeur, le
revêtement, le marquage et tout le mobilier qui l'accompagne.

**Rasteriser** — transformer un contour (un polygone, une ligne) en points d'une
image. C'est ce que fait la carte du sol, et c'est de là que vient sa limite :
un objet plus petit qu'un point de l'image ne peut pas s'y écrire.

**Ripisylve** — la végétation qui pousse spontanément le long d'un cours d'eau.
Chez nous, une bande de 7 m de part et d'autre du lit, peinte en « bois » dans
la carte du sol et donc plantée d'arbres comme une vraie forêt.

**Rive** — le bord de la chaussée, en tant qu'objet à part entière : la
frontière de l'union des rubans et des surfaces de carrefour. La bordure de
trottoir s'y pose, et rien d'autre ne la calcule dans son coin.

**Ruban** — une bande plaquée sur le terrain le long d'une ligne : c'est la
forme d'une chaussée, d'une voie ferrée. Plusieurs colonnes en travers, pour
qu'un côté ne se retrouve pas en l'air sur un dévers.

**Shader** — le petit programme qui s'exécute sur la carte graphique pour chaque
point de l'écran, et qui décide de sa couleur. Celui du terrain lit la carte du
sol et compose la matière du sol jusqu'à l'horizon.

**Signature** — un nombre écrit dans la carte du sol à côté de chaque
identifiant de matière, qui certifie que ce point a été peint et non fabriqué
par le lissage du dessin. Voir `docs/surfaces.md`.

**Texel** — un point de la carte du sol, et l'unité de sa finesse : ici 2,67 m
de côté. C'est la taille du plus petit détail que la carte sache décrire, et
elle explique la plupart de ses limites.

**Tuile vectorielle** — un carré de carte livré en formes géométriques (et non
en image), à un niveau de zoom donné. Nous lisons le **zoom 14**, soit des
carrés de 2,45 km de côté à l'équateur, 1,7 km à la latitude de la France. Une
entité qui traverse une frontière de tuile est livrée en morceaux ; `landuse` et
`landcover` sont recousus à la lecture (`layers/tileEntities.js`) : un champ n'a
qu'une culture, qu'un sens de rangs, qu'un contour.

**Vert urbain / masque urbain** — le vert urbain, ce sont les cimetières,
stades et terrains de jeu, qu'on retire du revêtement d'une ville pour qu'un
parc reste un parc. Le masque urbain est l'emprise de la ville elle-même : le
bâti relevé, borné par un disque autour d'une agglomération nommée.

### Représentations des arbres

Les dix-sept variantes (arbres, buissons, tapis, palmier et pommier) sont des
volumes facettés de `models/treeKit.js`, un prototype par silhouette. Le thème
règle le port, la largeur, les teintes de feuillage, leurs variations et
l'écorce. Les arbres isolés du mobilier et les buissons de jardin publient
leurs placements ; `worldComposer` les transmet au même rendu que le
peuplement. Rotation, taille et teinte varient selon un tirage ancré au sol.
L'hiver, les feuillus gardent leur houppe aux teintes passées de la fin
d'automne, et la neige se pose sur leurs faces tournées vers le ciel
(`installFoliageSnow`, `terrain/snowCover.js`), comme sur les haies et les
rangs de vigne : d'abord les dessus les plus plats là où le sol commence à
blanchir, puis la houppe entière à mesure que le sol l'est. Sur les arbres et
le sous-bois, la neige a aussi l'épaisseur de la couche à sa cote
(`snowLayer`, comme les toits) : le dessus de chaque lobe monte d'autant, selon la normale moyenne de
ses sommets (`snowLiftWeights`), sans fendre la maille. Un feuillu sur
`trees.bareShare` prend la variante nue que sa variante désigne (`bareTwin`,
tirage ancré au sol) : une variante `bare` n'a pas de houppe,
`models/bareCrown.js` y dessine le fût, 4 à 6 charpentières courbes, leurs
branches et des rameaux fourchus, couleur d'écorce éclaircie vers les
rameaux, dans l'enveloppe de la houppe d'été ; les niveaux lointains en gardent
les ordres les plus gros.
Un verger est planté d'une seule espèce, tirée par parcelle parmi les mots de
verger de l'assolement du pays (`orchardPlantationFor`) : olivier, amandier,
agrume ou pommier. Le pommier, qui sert aussi sans pays, porte des pommes
facettées intégrées au prototype, sans objet ni instance par fruit. Les autres
reprennent une silhouette existante (l'olivier, le feuillu bas, la boule du
chêne vert pour l'agrume) : aucune saison de fructification n'est simulée.
Les arbres de verger ont leur propre liste (`orchardTrees`), posée des plus
proches aux plus lointains sur `ORCHARD_RADIUS_M`, et s'éclaircissent comme le
sous-étage, plante par plante, entre 150 et 250 m de l'observateur. La culture
d'une parcelle se lit en un point intérieur tiré de sa forme
(`ringInteriorPoint`), jamais sous l'observateur.

Les plantes restent en volume à toute distance. Les blocs éloignés emploient
deux géométries simplifiées des mêmes lobes, au-delà de 150 et 280 m du point
le plus proche de leur sphère, avec une marge de 20 m entre aller et retour.
Le volume complet est conservé sous 130 m ; les semis, couleurs et matrices
ne changent pas avec le niveau de détail. Les instances sont rangées par bloc
(`VEGETATION_BLOCKS_PER_TILE` par côté de tuile, une grille du sol) et par
silhouette ; l'élimination hors champ, celle de
l'image comme celle de la passe d'ombre, écarte les blocs invisibles. Un bloc
plus grand que la boîte d'ombre (220 m) y ferait entrer tous ses arbres. Le
peuplement projette son ombre, le sous-étage la reçoit seulement. Le
sous-étage ne pose que la strate basse (arbustes, tapis du sol), jamais un
arbre en réduction : ses blocs ne portent aucune silhouette d'essence.

Peuplement et sous-étage sont semés par tuile, sur la même grille ancrée au
sol, et ne dépendent jamais de la position de l'observateur ; le semis d'une
tuile est étalé sur plusieurs images (4 ms par image), l'ancien maillage
restant affiché jusqu'à la relève. Le sous-étage est complet à moins de
500 m de l'observateur et s'éclaircit jusqu'à disparaître à 700 m, plante par
plante : chacune a un poids fixe (son orientation), et seules celles dont le
poids est sous la part du moment restent dessinées. Une plante proche ne
disparaît donc jamais, et une plante lointaine ne réapparaît qu'à sa place.

Le banc hors réseau `demo/lab/trees.html` permet d'examiner chaque variante et
l'arbre planté de chaque essence ; `treesLab.set()` accepte `variant`, `angle`,
`plantations` et `dense`. Le banc `demo/lab/forest.html` sème une forêt pleine
par la vraie couche, peuplement et sous-étage, sur neuf tuiles autour de
Montreuil-Bellay, et en mesure le coût (`forestLab.measure()`,
`forestLab.sowing()`) ; `?essences=spruce,fir,larch` lui donne les essences
d'un pays, et `view: 'lisiere'` regarde le bois depuis un pré, à hauteur
d'homme.

### Vent et feuilles emportées

Le vent du feuillage est directionnel en coordonnées du monde, indépendamment
de la rotation des instances. Des rafales partagées traversent les masses
végétales ; à vent nul, l'amplitude est nulle. Les ombres des arbres utilisent
la même déformation.
Les feuilles emportées sont des surfaces pliées de taille métrique
(`theme.leaves`, 12 × 6,5 cm), dans une fenêtre de 120 m de côté. Leur déplacement
est intégré dans le monde : recentrer la fenêtre ne déplace pas les feuilles.
Aucune feuille jusqu'à 30 % de vent ; elles glissent ensuite sur le relief,
puis prennent de la hauteur au-delà de 45 %. Le plafond est de 180 feuilles.
Leur teinte et leur géométrie ne dépendent pas d'une taille en pixels.

### Articulation des animaux

Les modèles du catalogue partagent une flexion de hanche puis de genou.
Chaque patte est une peau continue de la hanche au sabot, qui plie au genou ;
l'encolure fléchit peu à peu du poitrail à la nuque. Les oreilles suivent le rabattement de la
tête tout en conservant leur mouvement propre ; oreilles et queue utilisent
une horloge même quand la distance parcourue reste nulle.
Les espèces marquées `bound` alternent appui et trajectoire aérienne parabolique,
avec tangage du corps. Renards, cervidés et chèvres couvrent 3,8 à 6 mètres
par foulée de course, durant au moins 1,2 seconde. Loups, chats et chiens
trottinent à allure calme ; les ours marchent, y compris en traversée et en
éloignement. Les autres quadrupèdes peuvent passer du trot au galop.
Les ombres utilisent les mêmes articulations.
La marche reste une animation procédurale : elle ne résout pas le contact
individuel de chaque sabot sur les irrégularités du terrain.

### Détails du mobilier proche

Les poteaux portent des jambes de force et des isolateurs à deux collerettes.
Les bancs d'abribus ont piétement et dossier ; l'abri rural porte ses poutres
de rive et un panneau d'horaire sans texte. Les bottes rondes portent des
anneaux sur leurs deux faces, les bottes rectangulaires des liens ; les granges
ont encadrement et contreventement de porte. Les souches ont cinq racines et
une coupe à deux tons. Ces détails font partie de la géométrie instanciée,
sans matériau ni appel de dessin supplémentaire.

Les tunnels sont interprétés par `transportTunnels` : plafond plat sous une
voie pour les passages courts, voûte sous le relief, passage bâti sans déblai.
Des galeries parallèles proches et de même niveau peuvent partager une seule
entrée et leur enveloppe. Les passages courts restent sans lampes, avec une
marge non éclairée devant chaque entrée des galeries longues.
