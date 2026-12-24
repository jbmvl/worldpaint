# Les dalles

Le décor est fait de carrés de sol permanents, les **dalles**. Leur contenu ne
dépend que du lieu, des données et du thème : ni de l'endroit où se tient
l'observateur, ni du chemin qu'il a pris. L'observateur décide seulement
quelles dalles vivent, et laquelle se fabrique la première.

## Ce qu'est une dalle

Une tuile de zoom 16 (`core/dalles.js`), environ 425 m de côté sous nos
latitudes. Elle se compose sur son carré élargi de 300 m (`DALLE_MARGIN_M`),
puis ne garde que ce qui est à elle :

- une surface continue (chaussée, talus, haie, glissière) est **coupée** au bord
  (`core/clipRect.js`) ; la dalle voisine porte l'autre moitié, à la même cote ;
- un objet (maison, arbre, banc) appartient **en entier** à la dalle qui tient
  son centre.

La marge n'est pas du confort : à 200 m, le profil en long d'une route arrive
au bord avec jusqu'à 40 cm d'écart entre deux dalles ; à 300 m, l'écart est nul
sur les trois lieux enregistrés.

Une dalle est **proche** (tout le détail) ou **lointaine** (le bâti en masse, le
sol qu'il corrige et les voies ferrées). Une dalle posée porte aussi son terrassement : la tuile
de terrain se creuse et se remblaie avec elle.

`src/dalleComposer.js` fabrique, pose et retire. `worldComposer` dit lesquelles
et dans quel ordre, puis réunit ce qu'elles publient (chaussées, façades,
repères) pour ce qui se lit d'un seul tenant.

## Ce qui n'est pas dans une dalle

| Quoi | Où ça vit |
| --- | --- |
| terrain, arbres | par tuile, posés avec la dalle ou dans leur propre file |
| carte du sol, cultures, lointains, repères lointains | autour de l'observateur, mais calés sur des positions du monde |
| trains, bêtes, tracteurs, oiseaux | animés par image, à partir de ce que les dalles publient |

## Le couloir

`world.setPath([{ lng, lat }, …])` donne le parcours à venir. Le détail se
bâtit alors aussi le long de la ligne, sur 1 200 m devant et 150 m de chaque
côté, en commençant par ce qui sera atteint le plus tôt. Au-delà de 300 m de la
ligne, le parcours est ignoré. `null` le retire. L'effet arrive au `refresh`
suivant. En ville, l'horizon se limite à deux fois le rayon du détail.

## Le disque

`createWorld({ cache: { version } })` garde les dalles finies dans le
navigateur (IndexedDB, base `worldpaint`, 240 dalles au plus) et les relit au
lieu de les refaire. La clé d'une dalle contient la `version`, le thème, la
région, les réglages qui la changent et l'empreinte des tuiles lues.

Le code du moteur n'est pas dans la clé. **La `version` change donc à chaque
publication de l'application, de WorldPaint ou de ses données** ; sinon
l'ancien décor revient. Sans `cache`, rien n'est gardé.

Les arbres et la carte du sol ne sont pas gardés : ils se refont à chaque
visite. Une dalle à qui il manquait une tuile n'est pas gardée non plus.

## Les recettes

Une fenêtre, une table de terrasse, un piquet de clôture ne sont pas stockés en
triangles : le maillage garde une ligne par travée (`layers/bayGeometry.js`,
`layers/facadeBays.js`), et la carte graphique y déroule un modèle partagé.
C'est ce qui allège le bâti et les jardins, en mémoire comme sur le disque.

Haies, vignes, glissières et marquage restent des triangles : ils sont coupés
au bord des dalles, et une recette ne se coupe pas au milieu d'une travée.

## Ce qu'une application doit savoir

- **Le départ n'est pas à (0, 0).** Le repère de la scène est ancré à une
  grille mondiale. Passer par `world.frame.toLocal(lng, lat)` et
  `world.frame.toLngLat(x, z)`, jamais par l'hypothèse d'une origine sous
  l'observateur.
- **Le zoom du terrain ne se règle pas.** Un carreau de terrain est une dalle,
  toujours au zoom 16 ; `createWorld` refuse une autre valeur de `view.zoom`.
  Trois carreaux de zoom 15 subdivisés en 192, 96 et 48 se redemandent par
  `{ blockSize: 5, segmentsByRing: [96, 48, 48] }`.
- **Le détail se demande par sa distance, et se rend par dalles entières.** Il
  va jusqu'où le sol fin est garanti autour de l'observateur, où qu'il se tienne
  dans sa dalle, donc parfois moins loin que `detail.radius`.
- **`refresh` ne refait que ce qui manque.** `{ force: true }` relance un tour
  sans attendre, mais garde les dalles déjà posées ; seul un changement de
  région, de portée ou de repère en écarte.
- **`roadRevision` change plus souvent, pour moins** : à chaque dalle posée ou
  retirée, et non une fois pour tout le voisinage.
- **`world.bubble`** est le terrain monté autour de l'observateur
  (`terrain/terrainBubble.js`), et rien d'autre. Son nom est public.

## Vérifier

`node scripts/permanence-audit.mjs --lieu lyon` compare un lieu abordé
directement, après un aller-retour et depuis un autre départ, maillage par
maillage. Une dalle qui diffère dit que quelque chose y dépend de l'observateur.
