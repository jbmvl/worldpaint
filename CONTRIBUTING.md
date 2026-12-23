# Contributing to WorldPaint

Thanks for looking at the code. This is a small, young project — the bar for
contributing is "does it work and does it fit", not process.

## Setup

```
git clone https://github.com/jbmvl/worldpaint.git
cd worldpaint
npm install
npm test
```

No build step, no browser needed for the test suite: `node --test` against plain
ES modules. `npm run demo` serves the standalone demo; anything visual is only
really verified by looking at it there, or in a consuming application.

## Project structure

```
src/
  core/         geography and low-level primitives (tiles, elevation, natural
                regions, the landscape profile of a place)
  terrain/      the ground mesh: tiles, material, ground-class map, road cut,
                and what a tile feature says about the ground
  layers/       everything built on the terrain — roads, bridges and tunnels,
                kerbing, buildings, gardens, vegetation, crops, animals, and
                furniture (whose families live in layers/furniture/)
  models/       geometry catalogues, apart from the layers that place them:
                kit.js assembles volumes, animalKit.js adds articulation,
                fauna/ holds one file per family of animal
  materials/    procedural textures and shared materials
  environment/  sky, sun, shadows, fog
  inspect/      debug helpers for labelling what's on screen
  themes/       the art direction — see below
  worldComposer.js   decides which ground tiles live, and in what order
  dalleComposer.js   builds one ground tile: every layer, in a fixed order
  dalleArchive.js    keeps finished ground tiles on disk
  world.js           createWorld() and the five verbs
  index.js           the public surface
```

`src/layers/AGENTS.md` and `src/terrain/AGENTS.md` map those two directories
file by file, and say what not to add to the big ones. `docs/` explains what
the landscape contains (`inventaire.md`), how the ground is read
(`surfaces.md`), how a place decides its content (`regions.md`), and the
permanent ground tiles it is built in (`dalles.md`).

## Adding or changing a layer

A "layer" is a class in `src/layers/` that reads vector-tile features (and
sometimes the ground-class map or another layer's published index) and adds
meshes to the scene. Before adding one, read the build-order comment at the top
of `src/worldComposer.js` — the single place that says which layer may depend on
which. A dependency is expressed there, never by importing across layers or
reaching into another layer's internals.

A layer that finds nothing draws nothing and returns quietly. It must not throw:
`worldComposer.js` wraps the whole sequence in one `try`/`catch`, so one
exception cancels every layer that runs after it.

## Where theme changes go

Anything that decides what things *look like* — a colour, a palette, a
silhouette, a profile, a shape option — is a slice of `defaultTheme` in
`src/themes/default.js`, never hardcoded in a layer. A layer receives its slice
as a parameter (or reads `this.theme.<slice>`) with `defaultTheme.<slice>` as
the default; it never imports `defaultTheme` to fetch a colour it should have
been handed.

Anything that decides *how* a landscape is composed — streaming ranges,
performance budgets, which tile plants what, how field edges are read out of the
ground-class map — is engine, not theme, and stays out of `themes/default.js`.

## Architecture invariants

- **A ground tile (*dalle*) depends on the place, the data and the theme, never
  on the viewer.** A layer builds for the tile it is handed, on its square
  widened by 300 m, then keeps its own share: a continuous surface is clipped
  at the edge (`core/clipRect.js`), an object belongs whole to the tile holding
  its centre. Nothing in there reads the viewer's position, a load order or
  what another tile did. `scripts/permanence-audit.mjs` checks it; see
  `docs/dalles.md`.

Breaking one of these needs a very good reason, stated in the PR description.

- **Deterministic spatial generation.** No `Math.random()`: every seed derives
  from a quantised ground position, never from traversal order or the viewpoint.
  Scene coordinates depend on where the viewer started (the local frame is
  centred there), so seeds and seeding grids go through `core/groundSeed.js`
  with the frame (`randomAt(frame, x, z, salt)`, `worldCellsIn`), which
  quantises absolute Web Mercator coordinates. `test/groundSeed.test.mjs`
  checks that two frames give the same draws for the same ground. The same goes
  for shader noise (`uGroundOrigin`), raster grids (`snapToGround`) and anything
  that rounds a scene coordinate; two candidates at equal distance are told
  apart by a stable key, never by float noise. `scripts/permanence-audit.mjs`
  compares a real place reached by different paths.

- **What is painted near the viewer is never repainted.** The vector décor is
  rebuilt in one block, all layers together, every `DECOR_STEP_M` (250 m) or
  when new data arrives — never one layer on its own threshold. Every layer
  builds its detail at least `DECOR_STABLE_RADIUS_M` (800 m) around the rebuild
  point, a cap never removes anything inside that radius, and rasters sit on a
  fixed texel grid, so a rebuild reproduces exactly what lies within `NEAR_M`
  (500 m) of the viewer (`core/decorReach.js`, measured by `placeLab.walk`).
  Where the wall budget tightens the detail radius in a town, the step and the
  stable zone shrink in the same proportions (`decorStepFor`).

- **No dependency on generation order** beyond what `worldComposer.js` declares.
  A layer reads what an earlier layer published — an index, a segment list — and
  never reaches into another layer's live state.

- **The road corridor is the one shared spatial boundary.** Anything decorative
  that could land on a carriageway asks `roadCorridor` (`inCorridor`,
  `clipOutsideCorridor`) rather than reading `roadSegments` or inventing a
  margin. Kerb furniture (guardrails, lamps, signs, lights) deliberately stands
  inside the corridor of the road it serves — but only its own, which it checks
  with `roadEdges.edgeClearance`, its own segment ignored.

  `clipOutsideCorridor` **cuts**, which suits anything with two real ends. A
  line that merely runs alongside a road — a parcel boundary from survey data —
  never leaves the corridor, so cutting deletes it whole: use
  `pushOutsideCorridor`, which displaces each point clear and keeps one run.

- **The carriageway arrives broken, and leaves rounded.** A tile simplifies and
  quantises: a bend reaches us as two or three hard corners, and that corner is
  read by everything that follows the road — kerb, pavement, markings, spaced
  furniture. `mergeRoadLines` therefore publishes chains, and junction branches,
  with an arc inscribed in every corner (`ribbonGeometry.roundCorners`). Two
  vertices never move: a graph **anchor** (a crossroads turns at the crossroads,
  and its surface is built on the node) and the row where a **brunnel** changes.
  The sampling step of a road is a **maximum**, not a constant
  (`ribbonGeometry.subdividePath`): an arc keeps its own chords, so a row is
  never found by dividing a distance — a point laid along the path carries the
  row it comes from.

- **A junction is a graph node, not a picture.** `roadGraph` is the only place a
  crossroads exists as such — a node where more than two edges meet **at the
  same level** — and `mergeRoadLines` publishes the list everything else reads.
  Never rediscover junctions from overlapping ribbons: that finds one per
  overlapping row, in the wrong place.

  A roundabout is the one exception to "one node, one junction": its ring is
  a small, round face of the graph (`layers/roadRoundabouts.js`), and every
  node on it folds into a single junction centred on the ring. Its surface is
  a crown — the whole ring, one mouth per branch, island left as terrain —
  and every branch yields on entering.

  A **fork** — three branches, two of them leaving at a closed angle (a two-way
  road splitting into two one-way legs, a slip road leaving a carriageway) —
  needs no shape of its own: its legs' mouths simply wait until the legs have
  separated, and their inner edges meet at the nose of the island. Nobody
  yields at a fork, and it carries no traffic light.

  A one-way carriageway is one direction of a road, not the whole road: a
  profile's `oneway` keys (theme) replace its own when the data says one-way,
  width and centre line included. Width being part of a chain's identity, a
  chain never runs from a two-way road onto one of its one-way legs.

  Only paved ways count at a node a paved way reaches. A track or footpath
  never opens a mouth onto a road: it is laid over it, markings included
  (`roadNetwork.roadLiftFor`). Unpaved ways still meet each other where no
  paved way arrives.

  Tiles simplify and quantise, so two ways sharing a node in the source often
  arrive without a common vertex. `graftLooseNodes` repairs that on the graph,
  under three guards: same level, no `brunnel`, and an angle past 25° (below
  that a way continues rather than meets — `joinLooseEnds`, the tile seam).
  Two paved axes that cross in an X with no vertex near the crossing are cut
  there by `splitCrossings`, under the same guards.

  The picture is built in `roadJunctions.js` from the **arms** of each node —
  every carriageway leaving it — and nothing else. An arm lends the junction
  the strip of its own ribbon, from the node to its **mouth**; the mouth is
  the first section that touches neither another arm's strip nor a corner
  fillet. Between neighbouring arms a re-entrant sector gets a kerb fillet, a
  salient one the joint filling the notch between two ends cut at the node,
  and two edges that never meet ahead of the node a straight taper. The
  surface is the **union** of those pieces (`junctionPolygons.js`): junctions
  whose pieces touch share one surface, the graph keeping its nodes, and a
  hole of the union is an island. Nothing depends on how the graph chained
  its lines: an arm ends at the next node of its carriageway, and its strip
  starts on a section square to its first step (`nodeCap`).

  The ribbon stops on the very section the strip ends on (`capAt`), and every
  vertex of the surface takes its height from the platforms it comes from,
  read once the platforms are stitched and raised (`updateDecks`). The surface
  is **not horizontal**, or a crossroads on a slope steps against every
  ribbon: its interior vertices are the carriageways' own axes. Render,
  height reads and the terrain cut (`TerrainBubble.setRoadCut`) share one
  Delaunay triangulation, and one set of heights: a row has a single height,
  graded on the whole graph within the consented earthwork
  (`roadProfile.gradeRoadNetwork`), so a shared node needs no stitching and
  lanes running alongside settle on a common plane. `roadProfile` conserve
  ensuite les cotes des chaussées au sol, même lorsque la pente cible est
  impossible, et ne lisse que les ponts sous les contraintes de leurs accès.
  Un carrefour réellement suspendu reçoit une sous-face portée. Les drapeaux `supports` ne sont pas des niveaux ni des `brunnel` et
  ne modifient pas le terrain.

- **A junction interrupts a ribbon, not a road.** Corridor, terrain cut,
  platform stitching, spaced furniture and kerbs keep reading one whole chain;
  only the ribbon is laid in pieces at junctions. Tunnel carriageways remain continuous.

- **The carriageway has one edge**, and it is a single object
  (`layers/roadEdges.js`) covering ribbons and junction surfaces alike. A kerb
  run ends where its ribbon ends (`junctionBoundaryAt`), a street corner is
  bordered from `area.edges`, and room beyond an edge is a **width**
  (`edgeClearance`), never a yes/no probe — the gutter and concrete kerb must fit without narrowing their section.
  Roadside relief (retaining wall, rock cut, guardrail) asks the
  same question row by row (`roadsideRelief.measureRoom`): it never extends
  over another carriageway or across a junction mouth. An earth embankment is
  not roadside relief: the terrain itself rises to the platform
  (`roadCut.fillElevationAt`) on the rows `roadProfile.findEarthFills` names.

- **Two ways are near each other for three reasons**, and only one is a bundle:
  they cross (the graph knows), one flies over the other (`layer`), or they run
  alongside (`layers/roadBundles.js`). The third is never `distance < X` but six
  conditions together. The void inside a bundle is **painted**, never closed: no
  carriageway is widened, moved or covered. Before surfaces are built,
  `roadWidths` may reduce overlapping parallel paved chains proportionally
  to their available spacing, only across stable gaps outside junction areas.
  A pair whose axis enters the other's nominal carriageway is ambiguous and
  imposes no width constraint. Junction mouths read the retained widths.
  Width stays constant per chain. Works, shared vertices and crossing axes
  are excluded. An area enclosed by carriageways is
  an island, not a bundle — it stays terrain, with its trees.

- **Road markings are geometry**, never painted into a texture: triangles laid
  over `roadWorks.drawableRuns` and `roadJunctions.junctionRibbonRuns`, so they
  stop at a junction outline and continue through tunnels, with no clipping rule of their
  own (`layers/roadMarkings.js`). A dash phase comes from the curvilinear
  abscissa from the chain's graph anchor, never a loop index. One white for all
  of it: `theme.roads.markingColor`.

- **Priority is decided at the junction, once, and read twice.** The data
  carries none, so `roadJunctions.branchYields` derives it from each branch's
  class, hence width: a branch yields when a strictly wider one meets it. The
  painted bar and the posted sign read that same function — and a sign is never
  placed merely because an intersection exists.

- **A bridge is a state of the carriageway, not a class of road.** `brunnel`
  travels as a per-row flag (`segment.works`, `layers/roadWorks.js`), keeping a
  road one chain across its bridge while the deck leaves the ground. Platform
  heights go through `RoadIndex.deckAt`, which returns `null` on a works row:
  never carve the terrain down to a tunnel slab, nor stitch a road up to the
  viaduct flying over it.

  Les franchissements sont calculés ensemble par `transportCrossings`, avant
  les maillages : tranchée ferroviaire sous un pont routier, déblai inférieur
  privilégié autour des carrefours, déblai limité et remblai supérieur sur une
  autoroute isolée. Un passage à niveau ne déclenche aucun terrassement et
  ancre le raccord ferroviaire. L'eau n'impose aucune revanche.

  `transportTunnels` conserve le sens des passages inférieurs et mesure leur
  couverture. Les galeries parallèles compatibles partagent une enveloppe,
  sans fusionner les chaussées. Leurs accès seuls sont excavés à ciel ouvert.

  Les remblais des accès font partie du terrain et portent ses matières.
  `transportEarthworks` publie le relief final ; le déblai inférieur prime sur
  le remblai. La couture des routes précède ces corrections. Les chemins ne
  propagent aucune rampe : ils sont aplanis sur le terrain final, sans donner
  leur cote aux routes (`gradeUnpavedNetwork`). La maille est reconstruite
  avant la pose du décor ; les arbres sont resemés à leur place quand le décor se refait.

  Platforms are laid on the **natural** terrain (`naturalElevationAtLocal`):
  the DEM with roofs removed and water levels applied, road cut excluded.

- **Layers don't mutate each other implicitly.** A layer publishes what it
  produces; nothing writes into another layer's data uninvited.

- **Performance budgets are not theme parameters.** Frame budgets, streaming
  radii and segment counts are frames per second, not taste.

- **Engine and application stay separate.** `src/` imports nothing from an
  embedding application, and `three` is injected via `options.THREE` so two
  copies in one page never collide.

- **Avoid unnecessary abstraction.** A new interface, base class or plugin point
  needs two real call sites before it is worth adding.

- **L’eau reste une matière du terrain commun.** `terrain/waterRelief.js`
  corrige les altitudes avant les routes et le décor : cote commune des lacs
  entièrement connus, profil longitudinal lissé des rivières reporté en
  travers du lit, mer à zéro. Les berges se raccordent côté terre. Un morceau
  de tuile ne choisit jamais seul le niveau d’un lac. Les lectures d’altitude
  et le maillage utilisent les mêmes cotes ; aucun plan d’eau séparé n’est posé.

## Submitting a PR

- Keep it focused — one layer, one bug, one theme addition.
- Add or update a test in `test/` for anything behavioural. Plain `node --test`,
  no framework to learn.
- Run `npm test` before opening the PR. All tests must pass.
- Describe *why*, not just *what*, especially for build order, determinism or
  the theme/engine boundary — what a reviewer can't infer from the diff.

## Good first issues

Based on what exists today, not on a wishlist:

- **Forest edges / clearings.** `layers/vegetationLayer.js` plants a stand type
  per ground-class cell with a hard boundary; a softer transition where a wood
  meets a field is a named, unimplemented gap.
- **A second theme.** `themes/default.js` is the only one. A second — even rough
  — is the fastest way to find where the engine still assumes its shape.
- **Schema documentation for a theme slice.** Each slice is documented next to
  its own definition, but there is no single reference of every slice and what
  each key means, for someone writing a theme from scratch.
