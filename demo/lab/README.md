# demo/lab — les bancs

Bancs sans réseau, pilotables depuis la console ou par script. Règles d'emploi
(quand regarder, quoi rapporter) : `AGENTS.md` à la racine.

- `demo/lab/sky.html` — ciel, soleil et brouillard seuls sur un sol plat semé
  de blocs ; `skyLab.set({ sunDeg, lookDeg, pitchDeg, weather })` dans la
  console, ou `node scripts/sky-shot.mjs <dossier> '<réglages JSON>'` pour une
  image par réglage. `matrix` y prend l'air d'un pays, `fogRadius` écarte le
  brouillard comme le relief lointain ; `visibilityM` (rendu) dit où il
  couvre 95 %. `birds: 'corvid' | 'raptor' | 'gull'` y fait voler une
  espèce de `LifeLayer`, à l'instant `time` ; `clouds: <secondes>` pousse
  les nuages d'autant de vent (`weather.wind`, `windDirection`).
  `night: 'bats' | 'fireflies'` et `starlings: <secondes après l'envol>`
  montrent les bêtes de nuit et le vol d'étourneaux (le sol y est tout entier
  un bois) ; `swallows: 'perched' | <secondes après l'envol>` des hirondelles
  sur une ligne aérienne ; `aim` (`'bats'`, `'fireflies'`, `'starlings'`,
  `'swallowsPerched'`, `'swallowsFlying'`) vise leur centre.
  `date: '2026-12-26T21:00Z'` impose l'instant à la place de `sunDeg`, donc la
  phase et la place de la lune ; `aim: 'moon'` la vise, `fov` resserre le champ.
  `balloons: { distance, y, count, first }` aligne les montgolfières, une par
  motif.
- `demo/lab/roads.html` — chaussées, ponts, carrefours et falaises construits
  par les vraies couches sur un relief et des tuiles synthétiques : pont relevé
  avec un T et un X sur son remblai, pont dont la branche est plus large,
  changement de classe sur un remblai, carrefour en pente, route à flanc de
  versant, falaise longée au pied et à l'arase et franchie par une rampe,
  chemin et sentier sur un versant, passerelles sur l'autoroute, petit pont
  et passerelle sur un ravin (`passerelle`, `ponceau`) ;
  `roadsLab.set({ scene, yawDeg, pitchDeg, distance, stone })` et `roadsLab.info()`
  (cotes des bouches), ou `node scripts/roads-shot.mjs <dossier> '<réglages
  JSON>' ['?saison=hiver']`. `?saison=hiver` donne le thème d'hiver, limite des
  neiges ramenée à -600 m (`&neige=<m>` pour une autre) : chemins enneigés. Le mobilier de rase campagne y est posé (murs, glissières,
  alignements), pas le bâti ni les parcelles.
- `demo/lab/place.html?lieu=<lieu>` — un lieu réel rejoué par `createWorld`
  depuis ses tuiles enregistrées dans `demo/lab/places/<lieu>/` ;
  `set()` rend aussi `decor` (nombre de bonshommes, sapins, étoiles, façades illuminées et traversées posés) ;
  `placeLab.set({ lng, lat | x, z, yawDeg, pitchDeg, distance, hour, word, region })`
  (`word: ['matrix', 'conifer_forest']` impose un mot comme l'afficheur, `region: 'harz'`
  une région entière au même terrain ; `&saison=automne|hiver` dans l'adresse), ou
  `node scripts/place-shot.mjs <dossier> '<réglages JSON>' <lieu>`.
  `await placeLab.walk({ toX, step })`, ou `node scripts/place-walk.mjs
  '<réglages JSON>' <lieu>`, fait avancer l'observateur et mesure à chaque pas
  ce qui se repeint à moins de 500 m de lui (pixels, couches) et la pire tâche.
  `placeLab.roads()`, ou `node scripts/roads-audit.mjs [lieu ...]` (Chrome sans
  tête, aucune dépendance), mesure le réseau du lieu : pentes, marches,
  terrassement, bouches, chaussées superposées, empreinte.
  Un lieu
  s'enregistre, réseau ouvert, par `node scripts/capture-place.mjs <lieu> <lng>
  <lat>` ; sans ses tuiles vectorielles, il se rejoue en relief nu. Seul son
  `place.json` est versionné, pas ses tuiles : après un clone,
  `node scripts/capture-place.mjs <lieu>` les retélécharge.
  `height`, `date` et `fov` posent l'œil d'une voiture de Street View ;
  `node scripts/roadside-views.mjs <dossier>` tire des routes par région,
  les enregistre et les photographie ainsi (à lancer depuis une copie : les
  lieux s'écrivent dans `demo/lab/places/`).
- `demo/lab/furniture.html` — des formes du catalogue de mobilier côte à côte,
  à côté d'un gabarit humain de 1,75 m ; `furnitureLab.set({ kinds, yawDeg,
  pitchDeg, distance, target, stone, night })`, ou `node scripts/furniture-shot.mjs`.
  `night` et `beamDeg` y allument le feu d'un `lighthouse` et l'orientent ; `night` allume aussi le verre d'un lampadaire, du sapin de Noël, de l'étoile de lampadaire et la guirlande des chalets de marché.
- `demo/lab/roundabout.html` — un giratoire synthétique (anneau à sens unique,
  branches simples ou dédoublées) passé tel quel dans `RoadNetwork` sur un sol
  plat ; `roundaboutLab.set({ radius, branches, splitDeg, splitLength, axes,
  view, span })`, ou `node scripts/roundabout-shot.mjs`.

- `demo/lab/costs.html` — les trois coûts (voir la règle absolue ci-dessus) ;
  `await costsLab.mount()`, `await costsLab.move({ turnFrames, runFrames,
  speed, height })`, ou `node scripts/costs-bench.mjs`.

- `demo/lab/palette.html?lieu=<lieu>&opt=<JSON>` — un lieu enregistré rendu
  comme la démo (tonemapping, « grand beau »), thème retouché : `exposure`,
  `saturation`, `air` (l'air du pays, comme une variante de `SKY_PALETTE`),
  `soil`, `asphalt`, `light` (gains sur soleil et ambiance), `grade` (filtre
  CSS d'aperçu) ; `palLab.set({ lng, lat, y | height, yawDeg, pitchDeg, hour })`,
  ou `node scripts/palette-shot.mjs <dossier> '<réglages JSON>' <lieu> '<opt>'`.

- `demo/lab/mount.html` — chronomètre une scène figée (`createWorld({ reach })`
  + `mountAt`) sur un lieu enregistré, de la création à la première image ;
  `await mountLab.run({ reach, lieu, budgetMs })` rend les temps par phase,
  les couches les plus lentes et ce qui a été bâti (`reach: null` : la bulle
  complète, pour comparer).

- `demo/lab/permanence.html` — la permanence : un même lieu monté directement,
  remonté, retrouvé après un aller-retour, puis abordé d'un autre départ (donc
  dans un autre repère), comparé maillage par maillage ;
  `await permanenceLab.run({ away, radius })`, ou
  `node scripts/permanence-audit.mjs --lieu lyon [--depart=-700,0]
  [--radius 150]`. Le remontage direct est le témoin. La fumée de cheminée
  (`chimney-smoke`) peut y différer : elle est animée.

- `node scripts/buildings-audit.mjs [site ...]` — le semis du bâti
  (`buildingInfill`) confronté au bâti réel de dix carrés roumains de
  `demo/lab/infill/` (bâtiments OSM en entrée, OSM + bâtiments détectés en
  vérité) : maisons par 100 m de rue, rappel, fantômes, recul, taille, pignon,
  durée ; `--dims '<cotes JSON>'` essaie d'autres cotes. Le lieu
  `village-roumain` le montre à l'œil sur `place.html` (tuiles tirées
  d'Overture, bâti OSM seul).

- Pentes de chaussée sur des lieux réels : `node scripts/draw-places.mjs
  --graine N` tire des lieux (relief, rivière, lac, côte) qui portent routes ou
  chemins, `node scripts/slope-bench.mjs <liste>` les enregistre (réseau
  ouvert) et relève les endroits raides par contexte, `node
  scripts/slope-shot.mjs <dossier> <lieu>` les photographie depuis la selle et
  de côté. Seules les chaussées revêtues sont mesurées.

- `demo/lab/contours.html` — les limites entre matières : la vraie
  `GroundClassMap` et le vrai matériau de terrain sur un sol plat, avec un
  champ à bord de pente faible, une parcelle à angles vifs, un étang, un bois
  à lisière courbe et un ruisseau d'un texel ; `contoursLab.set({ x, z,
  yawDeg, pitchDeg, distance, jitter, step })` (`jitter`, `step` remplacent
  `edgeJitterM`, `edgeStepM`) et `contoursLab.info()` (durée de la relecture).

- `demo/lab/far.html` — le relief lointain et le brouillard qui le suit, par
  `createWorld` sur un relief calculé (vallée de montagne, collines, plaine) ;
  `await farLab.set({ relief, far, x, z, yawDeg, pitchDeg, height, dx, dz,
  matrix, wood, cover })` et `farLab.info()` (amplitude, part du lointain, rayon du
  brouillard, durée du recalage). `wood: 'conifer_forest' | 'macchia'` impose
  ce mot de matrice sur des tuiles vides : tout le relief se couvre, arbres et
  buissons semés — c'est le banc du couvert vu de loin ; `cover: true` pose
  des tuiles calculées au zoom lointain (lisières découpées, rivière étroite,
  lac) ; `?lng=&lat=` déplace
  le relief pour la région (essences). `node scripts/far-shot.mjs <dossier>
  '<réglages JSON>' [lng=…&lat=…]`, une page par appel : d'une vue à la
  suivante dans la même page, le brouillard garde l'état de la précédente.
- `demo/lab/belfry.html` — les clochers du pays (`theme.belfries`) par le vrai
  `_appendSteeple`, sur des nefs nues : flèche, campanile, crénelé, bulbe,
  clocher-mur sur une collégiale et sur une chapelle ;
  `belfryLab.set({ distance, yawDeg, pitchDeg, angleDeg, only })`, ou
  `node scripts/belfry-shot.mjs <dossier> '<réglages JSON>'`.
- `demo/lab/far-landmarks.html` — les silhouettes lointaines des repères bâtis
  (`farLandmarkGeometry`) sur une colline ; `farLandmarksLab.set({ distance,
  yawDeg, pitchDeg, fog, angleDeg, spacing })`.
- `place.html?lieu=paris-tour-eiffel` et `?lieu=paris-opera` — la grande ville :
  le monument modelé, les îlots haussmanniens. `fireworks` y tire un feu
  d'artifice par l'API et le montre à `atS` secondes :
  `placeLab.set({ hour: 23.5, fireworks: { lng, lat, atS: 12, seed: 7 } })`.
- `demo/lab/volcano.html` — la vraie `VolcanoFire` de nuit sur un cône
  synthétique ; `volcanoLab.set({ distance, height, orbitDeg, lookDeg,
  pitchDeg, night, time })` (`lookDeg` pivote le regard caméra immobile), ou
  `node scripts/volcano-shot.mjs <dossier> '<réglages JSON>'`.
- `demo/lab/shop.html` — le bâti seul le long d'une rue plate, avec des
  commerces en pignon, en long pan ou sans rue devant ;
  `shopLab.set({ yawDeg, pitchDeg, distance, night, building })`, ou
  `node scripts/shop-shot.mjs <dossier> '<réglages JSON>'`.
- `demo/lab/smoke.html` — un hameau de maisons (`BuildingLayer` réel) sur un
  sol plat, pour la fumée des cheminées ; `smokeLab.set({ yawDeg, pitchDeg,
  distance, targetX, targetZ, time, windDeg, night, fog })` (`fog` : densité
  du brouillard aérien, 0 sans) rend le nombre de maisons et de conduits qui fument, ou
  `node scripts/smoke-shot.mjs <dossier> '<réglages JSON>'`.
- `demo/lab/trees.html` — les silhouettes du catalogue en volume, une à une
  (`treesLab.set({ variant, angle })`) ou par essence ; `&saison=hiver` dans
  l'adresse ; `node scripts/trees-shot.mjs <dossier> '<réglages JSON>' [hiver]`,
  où `eye` et `at` posent la caméra (palmes, frondes, touffes vues de près).
- `demo/lab/tree-board.html` — la planche : chaque silhouette du catalogue en
  été, automne, hiver et sous la neige côte à côte (plus le jumeau nu d'hiver
  quand il existe), titrée des essences et vergers qui la
  portent (`?variants=0,5&cols=2&cell=320` pour un sous-ensemble de près) ;
  `node scripts/tree-board-shot.mjs <fichier.png> ['<paramètres>']`.
- `demo/lab/forest.html` — une forêt pleine de neuf tuiles semée par la vraie
  `VegetationLayer` (peuplement et sous-étage) ; `forestLab.set({ wood, view,
  x, trees })` (`view: 'lisiere'` : le bois vu d'un pré ; `?essences=` : les
  essences d'un pays), `await forestLab.measure()` (ms par image, appels, triangles) et
  `forestLab.sowing()` (durée de semis par tuile et plus longue étape).
- `demo/lab/crops.html` — la `CropLayer` réelle sur un champ plat traversé par
  une route sinueuse, avec une lisière entre deux cultures ;
  `cropLab.set({ crop, next, height, pitchDeg })` dans la console.
- `demo/lab/hedge.html` — haies et une parcelle de vigne sur un sol plat, bâtis par
  `FurnitureLayer` et `buildRows`, avec des buissons témoins ; `?nuit`, `?saison=automne|hiver` ; `hedgeLab.set({ x, y, z, lookX, lookY, lookZ })`.
- `demo/lab/verge.html` — un champ plat traversé par une route droite et sa
  haie de bas-côté, avec la vraie `CropLayer` et la vraie `VergeStrips` ;
  `vergeLab.set({ crop, hedge, lookDeg, pitchDeg, height, x })` dans la console.
