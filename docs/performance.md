# Mesurer la génération

Dans la démo, cocher **Mesures de performance** affiche les temps CPU par
couche (dernier appel et maximum), les appels de rendu, les triangles et le
nombre de ressources Three.js. Le panneau ne mesure pas le temps GPU.
Dans une application :

```js
world.setProfiling(true);
console.table(world.generationStats);
world.resetGenerationStats();
```

Le profilage est désactivé par défaut et sa mémoire est bornée par le nombre
de couches. `node scripts/benchmark-terrain.mjs` mesure hors navigateur une
tuile de 192 × 192 mailles, reconstruite douze fois sur un DEM fixe.

Les cinq relevés DEM par sommet (altitude et gradient) sont conservés tant
que la résolution, les coutures et la révision du DEM restent identiques.
Une reconstruction du déblai recalcule le déblai, pas les relevés inchangés.
Les buffers GPU de même taille sont réutilisés. Le cache est libéré avec la
tuile ; une source d'altitude externe sans `revision` ne l'utilise pas.
Sur l'anneau dont la maille fait deux pas de pente (96 pour 192), un sommet
intérieur reprend à l'ouest et au nord les cotes lues par ses voisins : deux
lectures de pente au lieu de quatre. Les bords gardent les leurs, pour
s'accorder au bit près avec la tuile voisine.

L’herbe conserve les instances
des mailles communes à deux fenêtres ; les arbres proches et les fleurs
conservent aussi leurs emplacements. Seuls les ajouts et les trous comblés
lors des retraits sont transférés au GPU. Les cultures recopient leurs
cellules communes. Les caches sont invalidés par un changement de repère,
de surface ou d’emprise routière.

Le partage des largeurs de chaussée (`roadWidths`) écarte les abords d'un
carrefour par un disque autour de son nœud, pas par sa surface dessinée : il
ne construit aucune surface de carrefour sur le réseau lu, et son résultat ne
dépend ni de l'observateur ni des carrefours voisins.

Mesure locale de référence du banc : médiane chaude autour de 41 ms avant
cache, autour de 2 ms après, sans changement des 73 728 triangles. Les
lectures DEM passent de 2 239 548 à 186 629 sur les douze reconstructions.
Cette mesure concerne le terrain CPU et ne prédit pas le gain de FPS global.
Le premier calcul reste autour de 80 ms sur cette machine.

Le profilage navigateur montre aussi des appels lourds de routes, bâtiments
et mobilier lors d'une reconstruction complète. Leurs temps doivent être
mesurés sur les parcours et appareils cibles ; le cache DEM ne les supprime
pas. Vérifier les images lentes et la mémoire pendant une session longue,
pas seulement les FPS moyens à l'arrêt.

Arbres et buissons restent en volume, rangés par bloc (huit par côté de tuile,
environ 105 m à 47°, six pour les arbres plantés) pour l'élimination hors
champ. Au-delà de 150 puis 280 m du point le plus proche
du bloc (`VEGETATION_DETAIL_M`), deux prototypes simplifiés reprennent les
sommets des mêmes lobes ; une marge de 20 m empêche les bascules répétées.
Positions, couleurs, matrices et densités restent identiques.
Le bouton **Comparer les maillages** du banc de forêt compare volume complet
et détail automatique à cadrage identique ; `?view=haut` prend de la hauteur. Une forêt pleine (neuf tuiles de bois plein, peuplement et sous-étage) sème
environ 390 000 plantes, dont 132 478 instances visibles pour la couche après
éclaircie, avant élimination exacte par la caméra. Le banc
`demo/lab/forest.html?view=haut` compte 10 668 984 triangles avec les volumes
complets, 9 037 116 avec le détail automatique, dans les deux cas 467 appels.
Ces compteurs incluent les ombres et ne prédisent pas les FPS sur téléphone.
Le semis
d'une telle tuile coûte 20 à 40 ms, étalés par étapes de quelques
millisecondes. Les lampadaires n'ont pas de lumière ponctuelle : halo et
nappe au sol, additifs. Le coût GPU est à contrôler sur les appareils cibles, il n'est
pas couvert par le banc CPU du terrain.

Les neuf corrections de racine occupent 36 octets par maille dans les attributs
GPU, soit 2,7 Mo pour la capacité de 75 000 mailles, plus leur cache CPU.
Elles ne sont sondées sur le CPU que pour le repli hors atlas : une racine
entièrement couverte est déjà recalée par le shader.

L’atlas des plantes porte les positions/normales du terrain (32 octets par
sommet). Une passe GPU prépare les déformations indépendantes de la caméra
(16 octets supplémentaires par sommet, avec arrondi aux lignes de texture).
Le shader des plantes lit ces déformations et applique encore le fondu de
distance à chaque image. Il ne recalcule plus le bruit pour chaque sommet
de chaque brin. La préparation est invalidée par le terrain, les paramètres
de grain, la carte du sol ou le repère. Sans cible flottante disponible, le
calcul direct reste utilisé. Les ressources sont libérées avec l’atlas.

La reconstruction vectorielle passe par toutes les couches ensemble, à
chaque pas de 250 m de l'observateur ou à l'arrivée de données nouvelles
(`core/decorReach.js`). En ville, le rayon du détail est borné par un budget
de murs bâtis (60 km) et le pas de relève se resserre avec lui : le coût d'une
reconstruction suit la densité du lieu, pas sa seule étendue. Une tentative de téléchargement sans nouvelle donnée
ne relance pas la génération. Le compositeur cède après un
budget CPU de 8 ms, entre couches et entre étapes des routes, bâtiments, jardins et
familles de mobilier. Une vue entière à rebâtir (`refresh({ force: true })`,
changement de portée) suit ce que l'image laisse libre, entre 8 et 12 ms
(`ImageRoom`), et jusqu'à l'image d'après quand 8 ms font déjà manquer la
suivante ; un recentrage garde 8 ms, car une image manquée s'y voit plus
que l'attente. Les étapes publient les maillages à la fin de leur
couche ; les semis par image attendent la fin de la génération.
Les couches gardent aussi leur méthode synchrone `rebuild`.
Le bâti, les rues et les jardins ne rebâtissent que le sol nouveau : une relève
y est un **lot** (`core/decorLot.js`), dont la géométrie s'ajoute à celle des
précédents (`layers/lotMeshes.js`). Tout repart de zéro si le repère, la région,
le thème ou une tuile déjà lue changent. Les autres couches se refont entières.
Le long des voies ferrées, l'entaille des chaussées est gardée d'une relève à
l'autre (`terrain/keptCut.js`, 16 octets par point, environ 150 ko en gare) :
elle n'est refaite que si le tracé, le terrain naturel ou le déblai alentour ont
changé.
Au montage (`mountAt`), que personne ne regarde encore, la cession rend la main
aux événements sans attendre l'image suivante (`pauseBetweenTasks`), et les
tuiles vectorielles se demandent en même temps que le relief.
Le budget est un seuil de cession, pas une durée maximale garantie : la
collecte/décodage des entités, le graphe routier ou une famille de mobilier
peuvent encore le dépasser. Un recentrage attend la reconstruction en cours ;
une destruction interrompt les étapes restantes.

Pour un relevé reproductible, ouvrir la démo avec `?mesure=1`. L’heure est
fixée à 13 h le 21 juin 2026 : cinq secondes de chauffe, dix secondes immobile,
quinze secondes vers l’est à 22 m/s, puis une reconstruction forcée. Les lignes
`[worldpaint mesure]` de la console indiquent médiane, p95, maximum, images de
plus de 50 ms, temps JS, triangles et mesures par couche. Les compteurs
`routesEtape`, `batimentsEtape` et `mobilierEtape` mesurent les morceaux CPU,
sans inclure les pauses ; les compteurs de couche additionnent ces morceaux.
Une pause de plus d’une seconde invalide le relevé. Garder l’onglet actif et
ne pas naviguer pendant la mesure. Ce parcours ne remplace pas un essai sur
iPhone et ne constitue pas une mesure du temps GPU.

Le relief lointain (`terrain/farRelief.js`) se recale quand la tuile centrale
de la bulle change ou qu'une de ses tuiles vient d'être maillée, jamais par
image. Sur le banc `demo/lab/far.html`, la lecture des 58 081 altitudes prend
4 à 7 ms et le maillage (111 000 triangles, un seul appel de dessin) 2 à 8 ms.
Il charge une à quatre tuiles de MNT au zoom 11, et la bulle une marge de MNT
autour de son bloc — jusqu'à cinq tuiles de plus au zoom 14 — pour que les
normales de son bord, que le brouillard ne cache plus, soient justes. Monté, il
lit aussi une à quatre tuiles vectorielles au zoom 10 (100 à 150 Ko chacune) ;
leur relevé aux sommets (`farCover.js`, une vingtaine de millisecondes à
Disentis) passe par le budget de génération, par étapes d'une entité.

Le banc `demo/lab/performance.html?lieu=lyon` détaille les étapes des routes,
du bâti et des familles de mobilier sur les tuiles enregistrées du lieu.
`?lieu=lyon&budget=0` emploie les rayons propres aux couches sans le budget
de murs. `node scripts/benchmark-place.mjs <dossier> lyon courant` conserve
les mesures brutes et les vues prises après chaque reconstruction ; `etendu`
remplace `courant` pour le second scénario. Playwright est requis par le
script, avec `PLAYWRIGHT_MODULE` et `CHROMIUM_PATH` pour une installation
externe ; `SOFTWARE_RENDER=0` emploie le rendu matériel. Le relevé distingue
CPU, pauses, buffers et compteurs de dessin sans mesurer le temps GPU.
Voir [le rapport lyonnais](../reports/lyon/rapport.md) pour les paramètres,
les sous-totaux et les limites de cette mesure.

## Ce qu'une reconstruction alloue

En ville, une reconstruction alloue plusieurs centaines de mégaoctets qui ne
restent pas en scène ; c'est ce volume qui fait le pic du tas. Deux règles :

- **pas d'appel par sommet vers un accumulateur typé.** Un appel non
  incorporé de `GrowingArray.push` emballe ses nombres et ses arguments. Un
  pan, une pièce du catalogue ou un joint se versent d'un seul `pushFrom` par
  attribut (`pushValues`), ou s'écrivent droit dans `data` ;
- **le point de cession ne crée rien tant que le budget tient.**
  `GenerationBudget.checkpoint` rend `undefined` sans attente ; seule la pause
  rend une promesse. Une reconstruction de Lyon compte environ 80 000 étapes.

Mesure : reconstruction forcée de Lyon (rayon 375 m), alternée dans la même
page avec la version précédente, allocations échantillonnées par
`HeapProfiler.startSampling`. Le pic du tas relevé par le banc des trois
coûts varie de plusieurs dizaines de mégaoctets d'une passe à l'autre selon
le moment des collectes : le volume alloué est le chiffre qui se compare.

## Ce qui se fait hors du fil principal

La finition de la carte du sol (`groundClassFinish.js`) passe par un worker,
piloté par `GroundFinisher`. Les pixels partent et reviennent par transfert, et
les tableaux de travail ne vivent que d'un côté. Trois règles :

- rien n'attend le chargement du worker : tant qu'il n'a pas dit `ready`, ou
  s'il disparaît, le même code finit sur le fil principal ;
- seul le composeur demande `offload: true` : une étape rend alors une promesse,
  que `rebuild` attend. `finishGeneration` (tests, Node) ne doit jamais en voir ;
- le worker n'importe que des modules relatifs et légers : un import nu ne s'y
  résout pas sans bundler, et chaque module y pèse une seconde fois.

## Le coût d'une image

`node scripts/frame-bench.mjs --lieu lyon` mesure ce que le GPU dessine depuis
une caméra de poursuite, bulle montée et immobile (`demo/lab/frame.html`), sur
le GPU de la machine : temps d'image par cap, puis, sur le cap le plus cher,
appels et triangles par couche (passe d'ombre à part) et temps gagné en
éteignant chaque couche. Le temps est pris file GPU vidée, par la relecture
d'un pixel : `finish()` ne bloque pas quand le rendu vit dans un autre
processus. Un Mac n'est pas un téléphone : on y lit des proportions.

Quatre règles en sortent, à ne pas défaire :

- **Le sol se dessine après ce qui le cache, le ciel en dernier.** La matière
  du sol est la plus chère de l'image, et une rue la couvre presque partout :
  voirie et bâti passent d'abord (`TERRAIN_RENDER_ORDER`), puis le sol, puis le
  dôme (`SKY_RENDER_ORDER`), posé au plan lointain. Le test de profondeur
  écarte alors les pixels cachés avant de les calculer. Une couche opaque
  ajoutée garde un rang inférieur à celui du sol.
- **La carte du sol ne se départage qu'au bord d'un trait.** Quatre texels
  centraux de la même matière, sans trait à portée, donnent la matière sans
  lire les douze autres ni classer quoi que ce soit (`surfaceAt`). Une ville
  est un damier de matières : sans ce raccourci, chaque pixel de sol y payait
  le classement complet, et l'image de Lyon coûtait le double de celle d'une
  campagne. Les tableaux d'uniformes se lisent par indice, jamais par une
  boucle qui compare.
- **Un maillage fusionné se dessine par cases** (`layers/cellMeshes.js`) : le
  bâti et la voirie de rue, quelques centaines de milliers de triangles
  chacun, ne partent au GPU que pour les cases dans le champ, et dans le carré
  de la carte d'ombres.
- **Un maillage dont l'ordre compte se dessine par plages**
  (`layers/visibleBlocks.js`) : sol, lointain, voirie, rail, ouvrages, jardins
  et mobilier gardent un seul maillage, et ne tirent que les blocs dans le
  champ. Quatre appels au plus par maillage, et un trou de moins de 700
  triangles se dessine : un appel coûte plus que lui. Un bloc de végétation
  lourd range ses plantes par cases d'une trentaine de mètres, deux appels au
  plus, et le sous-étage s'y éclaircit case par case.
- **La carte d'ombres ne reçoit que les projeteurs utiles**
  (`environment/shadowCasters.js`) : un bloc dont l'ombre ne peut tomber sur
  rien de visible n'est pas dessiné. Sa cible de couleur, jamais lue, tient
  sur un seul canal.
- **Un index tient sur 16 bits jusqu'à 65 535 sommets** : une couche qui bâtit
  son index choisit le tableau selon le nombre de sommets.
- **Pas de `discard` dans une matière opaque qui couvre l'image**, pas même
  derrière un test qui ne passe jamais : sa seule présence dans le programme
  prive un GPU à tuiles du rejet des fragments cachés. Le sol percé par les
  bouches de tunnel a donc sa propre matière (`terrain-pierced`), portée par
  les seules tuiles qu'une bouche atteint (`mouthsPierce`).

Relevé de Lyon (Presqu'île, 2560 × 1600, Apple M4 Pro, moyenne de huit caps,
plancher du banc de 2,5 ms compris) : 6,8 → 3,2 ms par image, 1,30 M → 0,79 M
de triangles, dont ceux de la carte d'ombres 331 k → 157 k. L'image rendue est
la même au pixel près, à quelques dizaines de pixels de bord d'arête sur un
million.

`--meteo sec|pluie-legere|forte-pluie|neige|orage` (ou un état en JSON) rejoue
la météo que le jeu envoie, repassée à `updateSky` à chaque image ; le banc
compte alors les fragments de la pluie (`frameLab.fragments('rain')`) et le
temps CPU d'`advance` et d'`updateSky`. La pluie est un seul appel de
quelques milliers de rubans, animés dans le sommet sans tampon réécrit : de
l'ordre de 0,03 fragment par pixel d'écran, autant de temps GPU qu'un dôme de
ciel. L'ombre, elle, coûte sous une pluie ordinaire ce qu'elle coûte par
temps sec (le sixième de l'image de Lyon), alors qu'elle n'y garde que le
tiers de son opacité : elle ne s'éteint qu'au-delà de
`SHADOW_CUTOFF_OVERCAST`, sous un orage.

## Les trois coûts

`node scripts/costs-bench.mjs` mesure ensemble la RAM, la génération initiale
et la fluidité au mouvement, sur un lieu enregistré et dans les conditions de
la démo (`demo/lab/costs.html`). La règle d'emploi est dans `AGENTS.md`. La
RAM y est lue par le protocole DevTools (`HeapProfiler.collectGarbage` puis
`Runtime.getHeapUsage`) et dans `/proc` pour la PSS des processus ; la
fluidité est le temps du fil principal par image, sur un trajet cadencé par le
banc pour que la trajectoire soit la même d'une version à l'autre.

Les shaders compilent dans le processus GPU, l'un après l'autre, et three.js
ne bloque qu'au premier usage d'un programme (`getProgramInfoLog`). Sur un
appareil qui découvre le décor, c'est le gros de l'attente : ce qui compte est
le nombre de programmes demandés avant la première image, pas l'heure où on
les lance. La démo appelle donc `world.warmShaders` dès `createWorld` puis
toutes les 200 ms pendant `mountAt`, et `world.shadersReady` avant la première
image (`materials/shaderWarmup.js`) : seulement ce que la scène montre, ombres
comprises ; le reste compile pendant l'élargissement (`hidden`). Un maillage
instancié vide est masqué (`layers/instanceCount.js`), car three.js installe
son programme même à zéro instance.

Compilé n'est pas encore prêt : au premier dessin d'un programme, Metal
fabrique son état de pipeline, propre aussi aux attributs du maillage et au
format de la cible (de 10 à 180 ms chacun, près de 0,9 s sur la première image).
`materials/pipelineWarmup.js` dessine donc d'avance un triangle réduit à un
point par combinaison, dans une cible d'un pixel, pendant que le montage laisse
le GPU libre. Un dessin n'est demandé que lorsque le précédent est fini, et
`shadersReady` n'attend pas ceux qui restent : les vider avant la première image
allonge le total, parfois de plus d'une seconde.

Ce coût ne se mesure que sur un vrai GPU et sans cache de shaders : le
navigateur garde les programmes déjà vus, SwiftShader les compile en parallèle.

`--cpu 3` ralentit le processeur par le protocole DevTools : la génération y
prend à peu près ce qu'un iPhone en économie d'énergie met à monter le même
lieu. `--near 0` monte la bulle d'un trait au lieu du proche d'abord.
`--jeu` prend les réglages d'une course de 1230 bornes (portée, tranches de
montage, cadence) : c'est lui qui juge un gain destiné au jeu.

Le tas mesuré est celui du fil principal : la mémoire du worker de la carte
du sol (une trentaine de Mo pendant une relecture) n'y figure sans doute pas.

### Le proche d'abord

`setReach(300)` avant `mountAt(lng, lat)` ne bâtit que ce qui tient dans
300 mètres, puis `setReach(null)` et `refresh(lng, lat, { force: true })`
bâtissent le reste comme une relève ordinaire, avec ses pauses : on rend
pendant ce temps. C'est la portée du monde, la même option qu'une scène figée. La démo monte
ainsi à 300 m. Le reste de la bulle coûte plus cher qu'un montage d'un trait
(le proche est bâti deux fois), mais la main est rendue bien plus tôt.

### Ce qui pèse sur un téléphone

- **Le GPU.** Une campagne compte plus de quatre millions de triangles, dont
  plus d'un million projette une ombre et se dessine donc deux fois. La démo
  abaisse sa résolution quand la médiane des intervalles entre images passe
  40 ms, puis ne refait la carte d'ombres qu'une image sur deux. Safari
  plafonne à 30 images/s en économie d'énergie : 33 ms n'y est pas un échec.
- **La mémoire.** Safari ferme un onglet WebGL qui dépasse sa limite, sans
  `webglcontextlost` ni erreur. Les maillages fusionnés qu'on ne relit plus
  (bâti, voirie, mobilier linéaire) sont resserrés (`facetBuffers.js`) et
  leur copie côté page est rendue après l'envoi au GPU.

### Le niveau économe (`detail.level`)

`detail: { level: 'light' }` allège l'image pour un appareil sur batterie ;
`'full'`, le défaut, rend exactement la même géométrie et les mêmes
programmes que sans l'option. Le niveau économe ne sème ni ne pose rien
d'autre, il dessine moins des mêmes objets :

- les arbres basculent vers leurs prototypes simplifiés à 60 puis 120 m
  (`VEGETATION_DETAIL_LIGHT_M`), passe d'ombre comprise ;
- le sous-étage est complet jusqu'à 90 m et éteint à 150 m
  (`UNDERSTORY_LIGHT_M`) : la même éclaircie par poids, donc un sous-ensemble
  du sous-étage complet ;
- les nuages ne calculent que trois octaves de bruit sur cinq
  (`CLOUD_OCTAVES_LIGHT`), à chaque pixel de ciel.

Le niveau se choisit à la création du monde : les seuils sont écrits dans les
shaders du sous-étage et du ciel.

Relevé `node scripts/frame-bench.mjs --lieu <lieu> --niveau full|light
--detail 375 --dpr 2 --ombre 1024 --taille 393x852 --caps 8 --sans-ablation`
(Apple M4 Pro, plancher du banc compris, moyenne des huit caps, cinq ou six
passes alternées) :

| Lieu | niveau | image (ms, médiane des passes) | triangles | appels |
| --- | --- | ---: | ---: | ---: |
| station-montreuil-bellay (campagne) | full | 2,23–3,31 (méd. 2,69) | 601 k | 121,5 |
| | light | 2,15–2,96 (méd. 2,39) | 588 k | 121,5 |
| saint-gervais (forêt, montagne) | full | 2,96–4,51 (méd. 3,15) | 905 k | 203,0 |
| | light | 2,90–4,07 (méd. 3,23) | 712 k | 191,5 |

Sur le cap le plus chargé de saint-gervais : peuplement 122 k → 64 k
triangles, sous-étage 179 k → 58 k, carte d'ombres 253 k → 182 k.

Sur ce GPU l'écart de temps se perd dans le bruit d'une passe à l'autre :
ce sont les triangles et les appels qu'on lit, le temps reste à relever sur
un téléphone. Le ciel ne se voit pas dans ces compteurs : son coût suit le
nombre de pixels de ciel (au banc, en campagne, cinq octaves → trois rendent
0,1 à 0,2 ms sur 4,2 à densité 4). Ce qui pèse le plus reste la densité
d'écran, qui appartient à l'application.

### Les objets dans un rayon fixe (`detail.radius`)

`detail: { radius: 375 }` borne voirie, bâti, mobilier et arbres sans toucher
au terrain, à la carte du sol ni au relief lointain. Relevé du banc des trois
coûts (SwiftShader, `--near 0`, médianes de 2 à 3 passes), bulle complète →
rayon de 375 m :

| Lieu | génération initiale | triangles | appels | tas retenu |
| --- | --- | --- | --- | --- |
| station-montreuil-bellay (campagne) | 7 882 → 6 903 ms | 2,37 M → 1,75 M | 168 → 100 | 28 → 26 Mo |
| saint-gervais (forêt, montagne) | 11 844–12 212 → 6 230–6 485 ms | 15,1 M → 3,3 M | 593 → 146 | 53 → 29 Mo |
| lyon (ville, déjà resserrée par le budget de murs) | 8 533–8 916 → 8 292–8 645 ms | 4,1 M → 1,5 M | 95 → 61 | 45 → 42 Mo |

Fluidité au mouvement (fil principal, campagne) inchangée : p95 11,9 → 12,4 ms,
p99 26,4 → 24,4 ms. Le gain de génération suit ce que le lieu a d'objets au-delà
du rayon (forêts surtout) ; ce qui reste est fixe : terrain (0,9 s), carte du
sol (0,4 s), et les pauses de la génération coopérative, que seule une relève
paie à la cadence de l'image.
