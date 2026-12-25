# WorldPaint — démo

Une démo autonome, en three.js pur (pas de framework, pas de build), qui
monte `createWorld`, pilote une caméra volante et met toute l'API publique sous
la main, sur ordinateur comme sur téléphone. C'est la
démo évoquée par la section « Status » du README principal.

## Lancer

```
npm install
npm run demo
```

Puis ouvrir <http://localhost:4173/demo/>.

Un serveur statique est nécessaire (les imports ES modules ne fonctionnent
pas sous `file://`) ; `npm run demo` lance un petit serveur sans dépendance
(`demo/server.mjs`). N'importe quel autre serveur statique servant la racine
du dépôt convient aussi (`npx serve .`, `python3 -m http.server`, …).

`three` est chargé depuis un CDN (jsDelivr) via un `<script type="importmap">`
dans `index.html` — la démo n'a pas de `node_modules/three` à installer.

## Bancs d'essai

`demo/lab/` rassemble des pages plus petites que la démo, sans réseau
(`three` pris dans `node_modules`), pilotées depuis la console ou par script :

- `lab/regions.html` — atlas des régions naturelles : couverture calculée par
  `regionAt`, repères de grandes villes, recherche, filtre par paysage et dossiers au clic. Le fond
  Natural Earth est embarqué, sans requête externe. `regionsLab.choisir('anjou')`
  centre la carte sur une région ; `regionsLab.cadrer()` rétablit la vue globale.

- `lab/sky.html` — ciel, soleil et brouillard sur un sol plat semé de blocs.
  `skyLab.set({ sunDeg: 8, lookDeg: 180, weather: { haze: 0.3 } })` dans la
  console ; `node scripts/sky-shot.mjs <dossier> '[{"sunDeg":8}]'` en fait une
  image par réglage (Chromium en rendu logiciel, `CHROMIUM_PATH` si besoin).

- `lab/furniture.html` — formes du catalogue, gabarit humain et feux nocturnes.
  `furnitureLab.set({ kinds: ['radioMast', 'windTurbine'], spacing: 100,
  distance: 240, target: 48, night: 1, seconds: 0.15 })` montre le flash ;
  `seconds: 1` montre son extinction. `scripts/furniture-shot.mjs` photographie
  une série de réglages.

- `lab/landmarks.html` — deux collines et un col synthétiques, vraie règle de
  pose des antennes, éoliennes et balises. `landmarksLab.set({ night: 1,
  seconds: 0.15 })`, puis `landmarksLab.advance(1)` pour avancer le flash et le
  rotor sans reconstruire. `yawDeg: 90, pitchDeg: -1` vérifie l'occultation
  par la colline au premier plan.

## Se déplacer

| | Clavier et souris | Doigt |
| --- | --- | --- |
| Avancer, se décaler | flèches | manche, en bas à gauche |
| Monter, descendre | <kbd>Espace</kbd>, <kbd>Maj</kbd> | boutons à droite, maintenus |
| Accélérer | <kbd>Alt</kbd> | vitesse de vol, onglet Lieu |
| Regarder autour | glisser | glisser |
| Se poser quelque part | clic au sol | toucher le sol |

Raccourcis : <kbd>R</kbd> suivre la route, <kbd>F</kbd> feu d'artifice,
<kbd>C</kbd> animal, <kbd>H</kbd> hirondelles, <kbd>E</kbd> étourneaux,
<kbd>P</kbd> spectateurs, <kbd>I</kbd> masquer l'interface, <kbd>Échap</kbd>
fermer la carte ou le panneau, ou retrouver l'interface masquée.

**La recherche** géocode le texte tapé et déplace la bulle (`setCenter` +
`refresh`) sur le résultat.

**La carte** est une seule carte de deux tailles (`demo/map.js`). Dans le coin,
elle suit la caméra ; un clic l'agrandit, et elle se glisse et se zoome alors du
quartier au monde entier. Toucher un point y mène : tout de suite s'il est dans
la bulle montée, en déplaçant la bulle sinon.

Le fond (`demo/mapBackdrop.js`) est pâle et presque sans couleur, dessiné à
partir des mêmes tuiles vectorielles que le décor. Dans le coin il ne lit que
celles que le moteur a déjà en mémoire ; seule la carte agrandie en charge
d'autres. Par-dessus viennent les routes montées par le moteur, en trait foncé,
le regard, et un émoji par **repère** : bâtiments à personnalité, mobilier
remarquable, bêtes. Le critère est la rareté, pas l'importance : on s'oriente
sur ce qui ne se répète pas. Un seul émoji par case d'écran, le premier arrivé
gagnant.

## Les onglets

- **Lieu** — des lieux tout prêts, les coordonnées et un lien vers la vue
  courante à copier, Street View sur la même position, la vitesse de vol, et
  « Suivre la route » (`demo/ride.js`) : la caméra roule sur sa voie en ne
  posant au moteur que `roadSnapAt`, `roadLaneAt` et `roadPositionAt`.
- **Ciel** — temps prêts à l'emploi et curseurs qui les composent, heure, date
  et défilement, brouillard, nuit américaine, jour assombri, teintes imposées.
  C'est la démo qui décide du temps qu'il fait : `src/` ne connaît aucun service
  météo, et une application passerait le même objet à `updateSky` depuis un
  relevé ou une simulation. « Sol mouillé » suit l'averse tant qu'on n'y touche
  pas, puis se détache.
- **Action** — ce qui n'est pas une fonction du lieu mais un **événement**,
  déclenché par l'application (`demo/events.js`) : feu d'artifice, traversée
  d'un animal (`crossFauna`), hirondelles et étourneaux, spectateurs au bord de
  la route, fontaines posées.
- **Décor** — la saison, le thème, la **région naturelle** et l'**afficheur**.
  Forcer la région (`world.setRegion`) garde le terrain, les routes et les
  parcelles et change tout le reste : c'est ainsi qu'on juge un pays, là où se
  téléporter changerait aussi le tracé et la pente. L'afficheur
  (`world.setRegionWord`) ne remplace qu'un mot du vocabulaire fermé
  (`src/core/regionInterpretation.js`). Un mot de terrain ne peint que le sol
  que la carte ne décrit pas ; un mot marqué ⚠ est `unsupported` et montre le
  repli du moteur.
- **Autour** — ce que le moteur sait dire des environs (`demo/around.js`) : la
  chaussée sous les pieds, monuments, volcans, terrasses, vitrines, fontaines.
  Chaque ligne y mène.
- **Rendu** — le coût (bâti détaillé, rayon des objets, ombres, portée, relief
  lointain), les données lues, l'exposition et la saturation.
- **Outils** — les calques de mise au point ci-dessous, la suspension de la
  construction, les mesures de performance.

Sur téléphone debout, les onglets passent en bas et le panneau devient un tiroir
dont la poignée règle la hauteur ; couché, ils restent sur le côté.

## Les calques de mise au point

- **Nom des objets** : `collectSceneLabels` (`src/inspect/objectLabels.js`),
  projeté à l'écran.
- **Emprise routière** : en rouge translucide, la chaussée **plus son
  accotement** (`CORRIDOR_MARGIN_M`). C'est la frontière que `roadCorridor` fait
  respecter aux haies, clôtures, jardins et cultures : un élément de décor posé
  *sur* la nappe est un défaut d'emprise, au ras du bord il est à sa place.
- **Maille du terrain** : les facettes du sol.
- **Effacer les arbres devant** : ce que fait le moteur quand un feuillage
  s'interpose entre la caméra et son sujet.
- **Réseau routier compris** : trace, en traits colorés,
  ce que le moteur **comprend** du réseau — à distinguer de
  l'emprise, qui montre ce que la chaussée **occupe**. Neuf familles, rendues
  par `collectRoadDebug` (`src/inspect/roadDebug.js`, pur — la géométrie de
  lignes se monte dans la démo) : l'axe de chaque tronçon *teinté par niveau de
  croisement*, ses deux rives, les nœuds d'ancrage, le cercle des carrefours
  relevés sur le graphe, une flèche par branche, **le contour de la chaussée de
  chaque carrefour** (là où les rubans s'arrêtent et où la surface commune
  prend le relais), **les vides de faisceau** (un trait jaune en travers,
  partout où deux voies sont jugées se longer), les plages de pont et de
  tunnel, et un trait vertical sur chaque ligne que la couture d'altitude a
  reprise (sa hauteur est le déplacement).

  C'est l'outil qui répond à « pourquoi ces deux voies n'ont-elles pas été
  raccordées ? ». Deux axes qui se croisent **sans marqueur de carrefour entre
  eux** sont un croisement en XY, pas une rencontre : leurs `layer` diffèrent,
  l'une passe au-dessus de l'autre. Un axe qui change de teinte au milieu d'un
  pont dit la même chose autrement. Et deux voies proches **sans trait jaune
  entre elles** ne se longent pas au sens du moteur : l'une des six conditions
  du faisceau manque — niveau, écart, parallélisme, longueur du voisinage,
  continuité du vis-à-vis, ou l'aire est close (un îlot de giratoire, qui
  reste le terrain).

  Le **marquage**, lui, n'a pas de calque de mise au point : il est visible tel
  quel, en géométrie blanche sur la chaussée (`roadMarkings`). Il se lit avec
  ce calque : les lignes de rive et l'axe s'arrêtent pile sur le contour vert
  d'un carrefour, et une **ligne d'effet** en travers d'une bouche dit que
  cette branche-là cède le passage — parce qu'une autre branche du même
  carrefour est plus large. Le panneau de cédez-le-passage se dresse au même
  endroit, et il n'y en a jamais un sans l'autre. Un carrefour de deux voies
  identiques n'a ni ligne d'effet ni panneau, ce qui est le bon résultat. Une
  **traversée piétonne** se peint là où un trottoir arrive des deux côtés
  d'une bouche, et nulle part ailleurs.

## Sources de données

- **Relief** : tuiles [Mapterhorn](https://mapterhorn.com/) par défaut, Terrarium
  (AWS Open Data) au choix dans l'onglet Rendu — ni l'un ni l'autre ne demande
  de clé.
- **Vectoriel** (routes, bâti, occupation du sol, fond de la carte) : le TileJSON public
  d'[OpenFreeMap](https://openfreemap.org/), lu au démarrage plutôt que codé
  en dur, pour ne pas dépendre d'un gabarit d'URL qui peut changer. En cas
  d'échec (réseau, service indisponible), la démo continue avec le relief nu
  et l'indique dans son bandeau de statut.
- **Recherche de lieu** : [Nominatim](https://nominatim.openstreetmap.org/),
  le service de géocodage public d'OpenStreetMap — une requête par
  validation, dans les limites de son
  [usage policy](https://operations.osmfoundation.org/policies/nominatim/).
  Une application qui déploie cette démo à grande échelle devrait pointer
  vers sa propre instance ou un service commercial.

## Ce que ça n'est pas

Un client de production. Pas de réessai réseau élaboré, pas de gestion
d'erreur exhaustive — juste assez de code applicatif pour que le moteur soit
*reviewable on its own*, comme le demande le CONTRIBUTING.

## Voirie en montagne, hors réseau

Les tuiles de Briançon et Saint-Gervais-les-Bains sont enregistrées dans
`demo/lab/places/`. Le banc des lieux utilise le moteur complet, le bâti et
le relief réels :

- `/demo/lab/place.html?lieu=briancon`
- `/demo/lab/place.html?lieu=saint-gervais`
- `/demo/lab/place.html?lieu=saint-michel-de-maurienne` — un échangeur, et une rue qui débouche à la sortie d'un passage sous l'autoroute

`demo/lab/roads.html` ajoute les scènes `montagne` et `montagne-carrefour` :
un réseau sur un versant à 32 %, avec un vallon et plusieurs carrefours.
La caméra vise la chaussée pour montrer aussi les tabliers relevés.

```sh
node scripts/roads-shot.mjs /tmp/voirie '[{"scene":"montagne","pitchDeg":32},{"scene":"montagne-carrefour","pitchDeg":28},{"scene":"devers"},{"scene":"pont"}]'
node scripts/place-shot.mjs /tmp/briancon '[{"yawDeg":225,"pitchDeg":30,"distance":120}]' briancon
node scripts/place-shot.mjs /tmp/saint-gervais '[{"yawDeg":70,"pitchDeg":28,"distance":100}]' saint-gervais
```

Le lissage strict d'une pente longue peut créer un viaduc très haut au-dessus
du bâti : ces deux villes servent aussi à juger cette conséquence visuelle.
