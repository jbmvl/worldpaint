import { finishGeneration } from '../core/generationSteps.js';
/*
 * roadGraph — recoudre les chaussées entre elles avant de les dessiner. Une
 * tuile vectorielle livre des morceaux (découpés à la frontière de tuile et à
 * chaque changement d'attribut), et une même route revient plusieurs fois.
 * Non recousus, ça se voit : rubans superposés, décroché d'altitude aux
 * coutures, marquage à contretemps, mobilier espacé qui redémarre sa
 * numérotation, haie qui change de côté, glissière interrompue.
 *
 * Ce module reconstitue le graphe routier (nœuds soudés, arêtes
 * dédoublonnées), en extrait les plus longues chaînes continues (priorité à
 * ce qui va tout droit), puis recoud les chaussées en altitude entre elles.
 *
 * Le graphe est le seul endroit où un croisement existe comme tel (nœud de
 * degré trois) : `mergeRoadLines` publie la liste des carrefours avec les
 * chaînes, et `roadJunctions` en fait des **surfaces**. Les redécouvrir après
 * coup en cherchant où deux rubans se touchent en inventerait d'autres.
 *
 * Encore faut-il que le graphe porte le nœud. La tuile n'est pas le relevé :
 * elle simplifie les tracés (le sommet d'un carrefour, aligné avec ses
 * voisins, y est redondant et disparaît) et elle quantifie les coordonnées
 * tuile par tuile (le même nœud livré par deux tuiles voisines se retrouve à un
 * mètre de lui-même). Deux routes connectées dans la donnée d'origine y
 * arrivent donc régulièrement sans partager de sommet, et le carrefour est
 * perdu — pas rogné, pas mal dessiné : absent. `graftLooseNodes` le rétablit
 * avant tout le reste, en amenant sur la chaussée le sommet qui la borde et en
 * coupant l'arête d'accueil dessous. C'est le seul endroit où on peut le faire
 * sans inventer : sur le graphe, où le niveau de croisement et l'ouvrage d'art
 * sont connus, et où la différence entre « aborder » et « prolonger » est un
 * angle. `splitCrossings` fait de même pour deux axes qui se traversent en X
 * sans sommet commun.
 *
 * Ce module ne rogne plus rien. Il l'a fait — la voie la plus étroite
 * s'arrêtait sur un cercle centré sur le nœud —, et c'était la mauvaise
 * réponse à la bonne question : deux voies de même largeur ne se rognaient
 * pas du tout, un cercle coupe une rive courbe de travers, et rien ne
 * construisait la surface du carrefour. Elle se construit maintenant à partir
 * des branches, et les chaînes ressortent d'ici entières.
 *
 * Un carrefour est publié avec, pour chaque branche, sa direction sortante
 * **et sa polyligne** sur quelques dizaines de mètres. La direction se mesure
 * à la corde sur une longueur de rue et non sur la première arête : la tuile
 * pose souvent son premier sommet à quelques centimètres du nœud, où sa
 * quantification pèse plus lourd que le tracé. La polyligne, elle, est ce qui
 * permet à `roadJunctions` de poser ses bouches sur la chaussée telle qu'elle
 * part, et non sur un rayon dont elle s'écarte dès les premiers mètres.
 *
 * ## Le tracé qui sort d'ici est arrondi
 *
 * La tuile simplifie et quantifie : un virage y arrive en deux ou trois
 * brisures franches, et cette brisure se lit sur tout ce qui suit la chaussée
 * — la rive, la bordure du trottoir, le marquage, le mobilier. Les chaînes
 * sortent donc d'ici avec un arc inscrit dans chaque brisure
 * (`ribbonGeometry.roundCorners`), tableaux parallèles reportés avec elles, et
 * les branches d'un carrefour avec le même arc : la bouche va chercher la
 * chaussée sur la branche, et les deux doivent parler du même tracé.
 *
 * Deux sommets n'y bougent pas : l'**ancre** — un carrefour tourne au
 * carrefour, pas dix mètres avant, et la surface du carrefour se construit sur
 * le nœud — et la ligne où l'**ouvrage** change, qui porte le passage du sol au
 * tablier.
 *
 * Le mobilier espacé (bornes, lampadaires) se compte depuis le dernier nœud
 * d'ancrage rencontré (carrefour, cul-de-sac, changement de classe), pas
 * depuis le début de la chaîne : ce bout-là bouge avec le jeu de tuiles chargées.
 *
 * Les ouvrages d'art (`roadWorks.js`) voyagent ici comme un troisième tableau
 * parallèle aux sommets, à côté des points et des ancres. Ils ne sont pas dans
 * la clé d'arête, et c'est délibéré : une route reste **une seule chaîne** à
 * travers son pont, donc le mobilier ne recommence pas sa numérotation à
 * chaque culée. Un sommet porte le maximum des arêtes qui s'y rejoignent —
 * convention lue par `resampleWorks`, qui reprend le minimum par intervalle.
 *
 * ## Le niveau de croisement : un quatrième tableau, et une règle de soudure
 *
 * `layer` voyage de la même façon (`chain.levels`), mais il ne se contente pas
 * d'être transporté : il décide de la **soudure des nœuds** (`NodeIndex`).
 * Deux sommets ne deviennent le même nœud que s'ils sont au même niveau.
 *
 * Une exception, le **bout de ligne** : là où des lignes se terminent ensemble
 * à des niveaux différents, la route change de niveau — la sortie d'un tunnel,
 * la culée d'un pont — et ne croise rien. Ces bouts partagent un seul nœud, au
 * niveau le plus proche du sol (`endLevels`), et la rue qui débouche là y fait
 * carrefour.
 *
 * C'est ce qui manquait pour distinguer les quatre situations que le plan
 * confondait en une (voir l'en-tête de `roadWorks.js`) : proximité XY,
 * croisement XY, connexion routière, séparation verticale. Hors de ces bouts,
 * le graphe ne contient donc jamais de nœud à cheval sur deux niveaux, et tout
 * ce qui le lit — carrefours, rognage, couture d'altitude, feux — hérite de la
 * distinction sans avoir à porter de filtre. Un passage supérieur sans
 * `bridge` cesse d'être un carrefour, et il n'a pas fallu quatre exceptions
 * pour ça.
 */

// Les arêtes publiées rattachent bouches et chaînes sans recherche de voisinage.
import { WORK_NONE, WORK_TUNNEL, LEVEL_GROUND } from './roadWorks.js';
import { RoadGrid } from './roadGrid.js';
import { roundCorners } from './ribbonGeometry.js';
import { findRoundabouts } from './roadRoundabouts.js';

/** Distance en deçà de laquelle deux sommets sont le même nœud, en mètres. */
export const NODE_WELD_M = 1.2;
/** Distance maximale d'un raccord entre deux bouts libres, en mètres (couvre la marge de recouvrement des tuiles). */
export const LOOSE_JOIN_M = 8;
/** Écart latéral toléré sur un raccord lâche, en mètres. */
export const LOOSE_OFFSET_M = 2.5;
/** Cosinus de l'angle de virage au-delà duquel on ne prolonge plus une chaîne. */
export const CONTINUE_COS = Math.cos((72 * Math.PI) / 180);
/** Cosinus de l'angle toléré entre deux bouts libres qu'on recoud. */
export const COLLINEAR_COS = Math.cos((40 * Math.PI) / 180);
/** Distance en deçà de laquelle un sommet débouche sur la chaussée qu'il aborde, en mètres. */
export const GRAFT_REACH_M = 2.5;
/** Cosinus de l'angle en deçà duquel un sommet est dans l'axe de la chaussée qu'il touche (et n'y débouche donc pas). */
export const GRAFT_SKEW_COS = Math.cos((25 * Math.PI) / 180);
/**
 * Cosinus de l'angle au-delà duquel un bout libre d'une autre classe rejoint
 * en biais la chaussée qu'il touche : une bretelle s'y raccorde à 15 ou 20°.
 */
export const GRAFT_MERGE_COS = Math.cos((8 * Math.PI) / 180);

/** Jeu de la boîte d'une arête d'accueil, en mètres : l'arrondi ne l'écarte jamais à tort. */
const GRAFT_SLACK_M = 1e-6;

/** Décalage de cellule : les coordonnées locales sont signées. */
const CELL_BIAS = 1 << 14;

/** Clé numérique d'une cellule de grille. Fonction pure. */
export function cellKey(cx, cz) {
  return (cx + CELL_BIAS) * 32768 + (cz + CELL_BIAS);
}

/** Au-delà, une grille pleine coûterait plus de mémoire qu'elle n'épargne de lectures. */
const DENSE_CELLS_MAX = 1 << 22;

/**
 * Grille pleine des cellules d'un index rangé par `cellKey` : la lecture d'un
 * point y est un accès de tableau. Faite pour les index interrogés par sommet
 * de terrain, où la `Map` pèse plus que le calcul qu'elle sert.
 *
 * @param {Map<number, Array>} buckets
 * @returns {{at:(cx:number, cz:number) => Array|undefined}}
 */
export function denseCells(buckets) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const key of buckets.keys()) {
    const cx = Math.floor(key / 32768);
    const cz = key - cx * 32768;
    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cz < minZ) minZ = cz;
    if (cz > maxZ) maxZ = cz;
  }
  const width = maxX - minX + 1;
  const height = maxZ - minZ + 1;
  if (!(width * height <= DENSE_CELLS_MAX)) {
    return { at: buckets.size ? (cx, cz) => buckets.get(cellKey(cx, cz)) : () => undefined };
  }
  const cells = new Array(width * height).fill(undefined);
  for (const [key, bucket] of buckets) {
    const cx = Math.floor(key / 32768);
    cells[(cx - minX) * height + (key - cx * 32768 - minZ)] = bucket;
  }
  const offsetX = minX - CELL_BIAS;
  const offsetZ = minZ - CELL_BIAS;
  return {
    at(cx, cz) {
      const i = cx - offsetX;
      const j = cz - offsetZ;
      return i >= 0 && i < width && j >= 0 && j < height ? cells[i * height + j] : undefined;
    },
  };
}

/** Jeu sur la distance d'une cellule de soudure : l'arrondi ne l'écarte jamais à tort. */
const WELD_SLACK_M = 1e-3;

/**
 * Index de nœuds soudés : deux sommets distants de moins que la tolérance
 * **et au même niveau** sont le même nœud (le premier arrivé impose sa
 * position). Une simple quantification ne suffirait pas (frontière de
 * grille) : on regarde les cellules à portée et on compare des distances.
 *
 * ## Pourquoi le niveau soude, plutôt que d'être filtré plus loin
 *
 * La tolérance de soudure existe pour recoller **le même nœud** livré par deux
 * tuiles voisines, dont la quantification diffère de quelques décimètres. Elle
 * ne dit rien de deux nœuds *distincts* qui se trouvent à un mètre l'un de
 * l'autre — et c'est exactement ce qui se passe sous un passage supérieur, où
 * les deux chaussées ne partagent aucun nœud dans la donnée. Soudés quand
 * même, ils formaient un nœud de degré quatre : un carrefour inventé, avec sa
 * voie rognée, sa couture d'altitude et son feu tricolore.
 *
 * Refuser la soudure entre niveaux différents règle les quatre d'un coup, et
 * en amont : le graphe ne contient plus jamais de nœud à cheval sur deux
 * niveaux, donc rien de ce qui le lit n'a de filtre à porter. C'est la seule
 * façon de le corriger comme une règle plutôt que comme quatre exceptions.
 *
 * ## La culée, et pourquoi elle tient quand même
 *
 * Un pont porte `layer=1` et sa route d'approche `layer=0` : leurs sommets de
 * culée ne se soudent donc plus, et la chaîne se coupe là. C'est
 * `joinLooseEnds` qui la recoud — deux bouts libres qui se font face, alignés,
 * de même profil : la définition exacte d'une culée. La route reste donc une
 * seule chaîne à travers son pont (le mobilier espacé ne redémarre pas sa
 * numérotation), et on n'a pas eu à percer un trou dans la règle pour ça.
 *
 * Un croisement au **même** niveau reste soudé comme avant : la règle ne
 * retire rien à une donnée qui ne dit rien.
 */
class NodeIndex {
  constructor(tolerance = NODE_WELD_M, expected = 256) {
    this.tolerance = tolerance;
    // Large devant la tolérance : une seule cellule à lire, presque toujours.
    this.cell = Math.max(tolerance, 0.01) * 8;
    this.cells = new RoadGrid(expected);
    this.xs = [];
    this.zs = [];
    /** Niveau de croisement du nœud : un nœud n'en a qu'un. @type {number[]} */
    this.levels = [];
  }

  get size() {
    return this.xs.length;
  }

  /**
   * Identifiant du nœud à cette position et à ce niveau, créé au besoin.
   *
   * @param {number} x
   * @param {number} z
   * @param {number} [level] Niveau de croisement (`roadWorks.roadLevelFor`).
   */
  idFor(x, z, level = LEVEL_GROUND) {
    const { cell, cells, xs, zs, levels } = this;
    const { items, next } = cells;
    const reach = this.tolerance + WELD_SLACK_M;
    const maxX = Math.floor((x + reach) / cell);
    const minZ = Math.floor((z - reach) / cell);
    const maxZ = Math.floor((z + reach) / cell);
    let best = -1;
    let bestDistance = this.tolerance * this.tolerance;

    for (let cx = Math.floor((x - reach) / cell); cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        for (let i = cells.first(cx, cz); i >= 0; i = next[i]) {
          const id = items[i];
          if (levels[id] !== level) continue;
          const ex = xs[id] - x;
          const ez = zs[id] - z;
          const distance = ex * ex + ez * ez;
          if (distance < bestDistance || (distance === bestDistance && (best < 0 || this._after(id, best)))) {
            bestDistance = distance;
            best = id;
          }
        }
      }
    }

    if (best >= 0) return best;
    return this.create(x, z, level);
  }

  /** Départage deux nœuds à égale distance par leur position, pas par la taille des cellules. */
  _after(id, other) {
    const { tolerance, xs, zs } = this;
    const dx = Math.floor(xs[id] / tolerance) - Math.floor(xs[other] / tolerance);
    const dz = Math.floor(zs[id] / tolerance) - Math.floor(zs[other] / tolerance);
    return dx !== 0 ? dx > 0 : dz !== 0 ? dz > 0 : id > other;
  }

  /** Un nœud neuf à cette position, sans soudure. */
  create(x, z, level = LEVEL_GROUND) {
    const id = this.xs.length;
    this.xs.push(x);
    this.zs.push(z);
    this.levels.push(level);
    this.cells.add(Math.floor(x / this.cell), Math.floor(z / this.cell), id);
    return id;
  }
}

/** Direction unitaire de `a` vers `b`, ou `null` si les deux se confondent. */
function direction(ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  if (!length) return null;
  return { x: dx / length, z: dz / length };
}

/**
 * Prolonge une chaîne de nœuds tant qu'une arête inutilisée continue la marche.
 *
 * À un carrefour, plusieurs arêtes partent du même nœud : on retient celle qui
 * tourne le moins. C'est ce qui fait qu'une nationale traverse un croisement
 * sans se couper, et que la petite route qui s'y greffe reste une chaîne à
 * part.
 *
 * `reached[nœud] === mark` : le nœud est déjà dans cette chaîne.
 */
function extendChain(ids, { graph, used, reached, mark, nodes, rank, continueCos }) {
  const { edges } = graph;

  for (;;) {
    const head = ids[ids.length - 1];
    const previous = ids[ids.length - 2];
    const heading = direction(nodes.xs[previous], nodes.zs[previous], nodes.xs[head], nodes.zs[head]);
    if (!heading) break;

    let best = -1;
    let bestScore = continueCos;
    let bestNode = -1;
    for (let h = graph.firstAt(head); h >= 0; h = graph.next[h]) {
      const index = h >> 1;
      if (used[index]) continue;
      const edge = edges[index];
      if (edge.rank !== rank) continue;
      const other = edge.a === head ? edge.b : edge.a;
      const outgoing = direction(nodes.xs[head], nodes.zs[head], nodes.xs[other], nodes.zs[other]);
      if (!outgoing) continue;
      const score = heading.x * outgoing.x + heading.z * outgoing.z;
      if (score > bestScore) {
        bestScore = score;
        best = index;
        bestNode = other;
      }
    }

    if (best < 0) break;
    used[best] = 1;
    ids.push(bestNode);
    // Boucle refermée : le nœud est déjà dans la chaîne, on s'arrête après
    // l'avoir posé pour que l'anneau soit fermé et pas parcouru deux fois.
    if (reached[bestNode] === mark) break;
    reached[bestNode] = mark;
  }
}

/** Rangs distincts : profils et largeurs d'un jeu de tuiles. */
const RANK_SLOTS = 64;

/**
 * Le graphe en construction : ses arêtes, et pour chaque nœud la suite de
 * celles qui en partent, dans l'ordre où elles sont entrées.
 *
 * Une demi-arête vaut `2 * arête + (0 côté a, 1 côté b)` ; `next` chaîne celles
 * d'un même nœud. Un nœud n'en a qu'une poignée : les parcourir répond à la
 * fois à « quelles arêtes partent d'ici » et à « celle-ci existe-t-elle déjà ».
 */
class EdgeGraph {
  /** @param {Map<string, number>} [ranks] Rangs déjà attribués par le graphe dont celui-ci est repris. */
  constructor(ranks = new Map(), expected = 256) {
    this.edges = [];
    this.ranks = ranks;
    this.next = new Int32Array(expected * 2);
    this._head = new Int32Array(expected);
    this._tail = new Int32Array(expected);
    this._degree = new Int32Array(expected);
  }

  /**
   * Rang numérique d'un profil **et d'une largeur**, attribué à la volée. La
   * largeur en fait partie parce qu'elle est constante sur une chaîne : la
   * chaussée à double sens qui se dédouble en deux sens uniques, plus étroits,
   * s'arrête au nœud où elle se sépare, au lieu de prolonger sa largeur sur
   * celle des deux qui va le plus droit.
   */
  rankOf(profile, halfWidth) {
    const key = `${profile}|${halfWidth}`;
    let rank = this.ranks.get(key);
    if (rank === undefined) {
      // Au-delà, deux largeurs partagent un rang : leurs chaînes se recollent, rien ne casse.
      rank = this.ranks.size % RANK_SLOTS;
      this.ranks.set(key, rank);
    }
    return rank;
  }

  /** Nombre d'arêtes qui touchent ce nœud. */
  degree(node) {
    return node < this._degree.length ? this._degree[node] : 0;
  }

  /** Première demi-arête du nœud, ou -1. */
  firstAt(node) {
    return node < this._head.length ? this._head[node] - 1 : -1;
  }

  /** L'arête de ce rang entre deux nœuds, ou `undefined`. */
  between(a, b, rank) {
    for (let h = this.firstAt(a); h >= 0; h = this.next[h]) {
      const edge = this.edges[h >> 1];
      if (edge.rank === rank && (h & 1 ? edge.a : edge.b) === b) return edge;
    }
    return undefined;
  }

  /**
   * Ajoute une arête, en écartant les doublons entre tuiles. Le doublon garde
   * l'ouvrage le plus fort : la même arête livrée deux fois par deux tuiles ne
   * doit pas perdre son pont selon l'ordre de lecture.
   *
   * `edge.oneway` est le sens de circulation tel que la donnée le porte, compté
   * de `a` vers `b` : `1` n'autorise que ce sens-là, `-1` l'autre, `0` les
   * deux. Un doublon qui s'en dédit — deux tuiles pas d'accord sur le même
   * tronçon — retombe sur `0` : mieux vaut ne rien affirmer qu'inventer un sens.
   *
   * Le niveau ne distingue pas deux arêtes : les nœuds sont déjà séparés par
   * niveau (`NodeIndex`), donc deux arêtes entre les mêmes nœuds sont du même.
   */
  add(edge) {
    const { a, b } = edge;
    if (a === b) return;
    const seen = this.between(a, b, edge.rank);
    if (seen) {
      if (edge.works > seen.works) seen.works = edge.works;
      // Un doublon peut être livré à rebours : son sens se compare ramené à `seen.a → seen.b`.
      const directed = seen.a === a ? edge.oneway : -edge.oneway;
      if (seen.oneway !== directed) seen.oneway = 0;
      return;
    }
    const index = this.edges.length;
    this.edges.push(edge);
    if (index * 2 + 2 > this.next.length) this.next = widened(this.next, index * 2 + 2);
    this._attach(a, index * 2);
    this._attach(b, index * 2 + 1);
  }

  _attach(node, half) {
    if (node >= this._head.length) {
      for (const name of ['_head', '_tail', '_degree']) this[name] = widened(this[name], node + 1);
    }
    this.next[half] = -1;
    if (this._head[node] === 0) this._head[node] = half + 1;
    else this.next[this._tail[node] - 1] = half;
    this._tail[node] = half + 1;
    this._degree[node]++;
  }

  /** Un graphe vide de même taille, aux mêmes rangs : pour rebâtir celui-ci. */
  emptied() {
    return new EdgeGraph(this.ranks, Math.max(this._head.length, this.edges.length));
  }
}

function widened(array, size) {
  const next = new Int32Array(Math.max(size, array.length * 2));
  next.set(array);
  return next;
}

/**
 * Retire les éperons de découpe : le morceau d'une route qu'une tuile voisine
 * livre jusqu'au bord de sa marge, soudé à un sommet que l'autre tuile porte
 * aussi. Son arête se couche sur celle de la route entière, et le sommet
 * partagé passe au degré trois : un faux carrefour, où `branchPath` s'arrête.
 * Un bout libre posé sur une autre arête du même profil partant du même nœud
 * n'est que cette route une seconde fois.
 *
 * @param {EdgeGraph} state
 * @param {NodeIndex} nodes
 * @param {number} weld Écart toléré à l'arête recouverte, en mètres.
 * @returns {Object} le graphe, sans ces arêtes.
 */
function dropClippedSpurs(state, nodes, weld) {
  const { edges } = state;
  const drop = new Set();

  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    for (let end = 0; end < 2; end++) {
      const tip = end === 0 ? edge.a : edge.b;
      const root = end === 0 ? edge.b : edge.a;
      if (state.degree(tip) !== 1) continue;
      for (let h = state.firstAt(root); h >= 0; h = state.next[h]) {
        const j = h >> 1;
        const other = edges[j];
        if (j === i || other.rank !== edge.rank || drop.has(j)) continue;
        const far = other.a === root ? other.b : other.a;
        const { distance } = distanceToSegment(
          nodes.xs[tip],
          nodes.zs[tip],
          nodes.xs[root],
          nodes.zs[root],
          nodes.xs[far],
          nodes.zs[far]
        );
        if (distance <= weld) {
          drop.add(i);
          break;
        }
      }
    }
  }
  if (drop.size === 0) return state;

  const next = state.emptied();
  for (let i = 0; i < edges.length; i++) {
    if (!drop.has(i)) next.add(edges[i]);
  }
  return next;
}

/**
 * Greffe sur une chaussée les sommets qui y débouchent sans partager de nœud
 * avec elle.
 *
 * ## Pourquoi c'est nécessaire
 *
 * Un carrefour est un nœud du graphe, et le graphe est construit sur les
 * sommets que la tuile livre. Or la tuile n'est pas le relevé : deux routes
 * connectées dans la donnée d'origine y arrivent régulièrement **sans sommet
 * commun**, pour deux raisons qui n'ont rien à voir avec le terrain :
 *
 *   - la traversante est simplifiée. Le sommet du carrefour y est aligné avec
 *     ses voisins, donc redondant, donc retiré : il ne reste que la desserte
 *     qui bute au milieu d'une arête ;
 *   - les deux moitiés viennent de deux tuiles, dont les grilles de
 *     quantification ne tombent pas au même endroit. Le même nœud y est livré
 *     deux fois, à un ou deux mètres près — au-delà de la tolérance de soudure,
 *     qui ne peut pas être élargie sans souder des voies voisines distinctes.
 *
 * Dans les deux cas le carrefour existe sur le terrain, la donnée le dit, et
 * le graphe ne le voit pas : la desserte s'arrête en l'air, son ruban recouvre
 * la traversante, et rien n'est peint entre les deux. Le rattraper plus tard —
 * en cherchant où deux rubans se recouvrent — inventerait des carrefours
 * ailleurs (voir l'en-tête du module). C'est ici, sur le graphe, que ça se
 * répare : le sommet est amené sur la chaussée et l'arête d'accueil est
 * **coupée** sous lui. Le nœud est alors de degré trois, comme il l'aurait été
 * si la donnée avait porté le sommet.
 *
 * Un sommet **intérieur** est traité comme un bout libre, à une réserve près :
 * il ne se déplace que de la tolérance de soudure, parce qu'il tire deux arêtes
 * derrière lui et qu'un déplacement plus grand coderait un coude dans un tracé
 * continu. C'est ce qui rattrape la croisée dont les deux dessertes se sont
 * soudées entre elles à un demi-mètre de la traversante : leur nœud commun est
 * de degré deux, et il n'a rien d'un bout libre.
 *
 * ## Ce qui n'est pas une greffe
 *
 * Un sommet **dans l'axe** de la chaussée qu'il touche n'y débouche pas :
 * c'est la moitié amont d'une route qui recouvre sa moitié aval, à la
 * frontière des tuiles, ou une contre-allée qui la longe. La greffe y
 * planterait un carrefour au milieu d'une ligne droite, tous les cinq cents
 * mètres. C'est `joinLooseEnds` qui traite le premier cas, et le critère
 * d'angle (`GRAFT_SKEW_COS`) sépare les deux sans ambiguïté : au-delà de
 * vingt-cinq degrés on aborde, en deçà on prolonge.
 *
 * Sauf la bretelle : un **bout libre** d'une autre classe que la chaussée,
 * qui la rejoint en biais (au-delà de `GRAFT_MERGE_COS`, huit degrés). La
 * moitié d'une route recoupée par la tuile est de la même classe, et une
 * contre-allée reste parallèle ou s'arrête hors de portée ; laissée en l'air,
 * la bretelle posait son ruban et ses rives sur la chaussée.
 *
 * Un niveau différent n'est pas une greffe non plus : ce qui survole ne
 * rencontre pas (`NodeIndex`). Un ouvrage d'art non plus, `layer` ou pas : une
 * culée n'a rien à voir avec la chaussée qu'elle enjambe.
 *
 * @param {EdgeGraph} state
 * @param {NodeIndex} nodes
 * @param {Object} [options]
 * @returns {Object} le graphe, arêtes coupées et bouts amenés à leur place.
 */
function* graftLooseNodes(
  state,
  nodes,
  { reach = GRAFT_REACH_M, skewCos = GRAFT_SKEW_COS, mergeCos = GRAFT_MERGE_COS } = {}
) {
  const { edges } = state;
  if (!(reach > 0) || edges.length === 0) return state;

  // Cellule large devant la portée : la question se pose sur presque tous les
  // sommets du graphe (un sommet ordinaire est de degré deux), donc c'est le
  // **remplissage** de la grille qu'il faut tenir, pas la longueur des listes.
  const cell = Math.max(ROAD_INDEX_CELL_M, reach);
  const grid = new RoadGrid(edges.length * 4);

  for (let i = 0; i < edges.length; i++) {
    if (i % 128 === 0) yield;
    const { a, b, works } = edges[i];
    // Un ouvrage n'accueille aucune greffe.
    if (works !== WORK_NONE) continue;
    grid.addAlong(nodes.xs[a], nodes.zs[a], nodes.xs[b], nodes.zs[b], reach, cell, i);
  }

  // Tout est décidé sur la géométrie d'origine, puis appliqué : une greffe ne
  // déplace donc jamais le repère de la suivante, et l'ordre de parcours ne
  // change pas le résultat.
  const splits = new Map();
  const moves = [];
  // Les greffes déjà décidées sur chaque arête d'accueil. Deux dessertes qui se
  // font face — une croisée dont la donnée a perdu le sommet commun — se
  // projettent au même endroit : sans ça elles y planteraient deux nœuds
  // superposés, donc deux carrefours et deux dalles l'une sur l'autre.
  const decided = new Map();

  const own = [];
  for (let node = 0; node < nodes.size; node++) {
    if (node % 8 === 0) yield;
    // Un carrefour l'est déjà : seuls les bouts libres et les sommets d'une ligne sont greffés.
    const degree = state.degree(node);
    if (degree === 0 || degree > 2) continue;
    own.length = 0;
    for (let h = state.firstAt(node); h >= 0; h = state.next[h]) own.push(h >> 1);
    // Un sommet **intérieur** ne se déplace que de la tolérance de soudure :
    // au-delà, ce n'est plus le même point, et le tracé y prendrait un coude.
    // Un bout libre, lui, ne tire rien derrière lui et peut aller jusqu'au bout
    // de la portée.
    const span = own.length > 1 ? Math.min(reach, nodes.tolerance) : reach;
    // Un ouvrage d'art ne se greffe pas : la culée d'un pont n'a rien à voir
    // avec la chaussée qu'il enjambe, `layer` ou pas.
    if (edges[own[0]].works !== WORK_NONE || edges[own[own.length - 1]].works !== WORK_NONE) continue;

    const x = nodes.xs[node];
    const z = nodes.zs[node];
    const level = nodes.levels[node];

    // Les directions sortantes du nœud, calculées à la première question posée :
    // la plupart des sommets n'ont aucune chaussée à portée, et les calculer
    // d'avance reviendrait à en construire deux par sommet du graphe pour rien.
    let headings = null;
    const abords = (along, host) => {
      // Une bretelle : bout libre d'une autre classe, qui rejoint en biais.
      const limit = own.length === 1 && edges[own[0]].rank !== host.rank ? mergeCos : skewCos;
      if (!headings) {
        headings = [];
        for (const index of own) {
          const edge = edges[index];
          const other = edge.a === node ? edge.b : edge.a;
          const out = direction(nodes.xs[other], nodes.zs[other], nodes.xs[node], nodes.zs[node]);
          if (out) headings.push(out);
        }
      }
      // Dans l'axe : ce bout prolonge la chaussée, il n'y débouche pas. Il faut
      // qu'au moins une des voies qui se rejoignent ici l'aborde vraiment.
      return headings.some(
        (heading) => Math.abs(heading.x * along.x + heading.z * along.z) <= limit
      );
    };

    let best = null;
    const within = span + GRAFT_SLACK_M;
    for (let i = grid.first(Math.floor(x / cell), Math.floor(z / cell)); i >= 0; i = grid.next[i]) {
      const index = grid.items[i];
      const host = edges[index];
      if (host.a === node || host.b === node) continue;
      if (host.level !== level) continue;

      const ax = nodes.xs[host.a];
      const az = nodes.zs[host.a];
      const bx = nodes.xs[host.b];
      const bz = nodes.zs[host.b];
      // La boîte de l'arête d'abord : elle ne construit rien, et elle écarte
      // presque tout. L'angle en dernier, sur le seul candidat qui reste.
      if (x < Math.min(ax, bx) - within || x > Math.max(ax, bx) + within) continue;
      if (z < Math.min(az, bz) - within || z > Math.max(az, bz) + within) continue;
      const hit = distanceToSegment(x, z, ax, az, bx, bz);
      if (hit.distance > span) continue;
      if (best && !(hit.distance < best.distance)) continue;
      const along = direction(ax, az, bx, bz);
      if (!along || !abords(along, host)) continue;
      best = {
        index,
        distance: hit.distance,
        t: hit.t,
        x: ax + (bx - ax) * hit.t,
        z: az + (bz - az) * hit.t,
      };
    }

    if (!best) continue;

    const host = edges[best.index];
    const weld = nodes.tolerance;

    // Amené sur un sommet que l'arête d'accueil porte déjà, ou sur une greffe
    // déjà posée là : rien à couper, il suffit que les deux nœuds n'en fassent
    // plus qu'un.
    const toA = Math.hypot(best.x - nodes.xs[host.a], best.z - nodes.zs[host.a]);
    const toB = Math.hypot(best.x - nodes.xs[host.b], best.z - nodes.zs[host.b]);
    if (toA <= weld || toB <= weld) {
      const onto = toA <= toB ? host.a : host.b;
      moves.push({ node, x: nodes.xs[onto], z: nodes.zs[onto], onto });
      continue;
    }

    const done = decided.get(best.index);
    const twin = done?.find((g) => Math.hypot(g.x - best.x, g.z - best.z) <= weld);
    if (twin) {
      moves.push({ node, x: twin.x, z: twin.z, onto: twin.node });
      continue;
    }

    // Le sommet vient se poser sur la chaussée : c'est lui qui bouge, pas elle.
    moves.push({ node, x: best.x, z: best.z });
    const graft = { node, x: best.x, z: best.z };
    if (done) done.push(graft);
    else decided.set(best.index, [graft]);

    const cuts = splits.get(best.index);
    if (cuts) cuts.push({ t: best.t, node });
    else splits.set(best.index, [{ t: best.t, node }]);
  }

  if (moves.length === 0) return state;

  const merged = new Map();
  for (const move of moves) {
    nodes.xs[move.node] = move.x;
    nodes.zs[move.node] = move.z;
    if (move.onto !== undefined) merged.set(move.node, move.onto);
  }

  // Reconstruit d'un bloc : degrés, adjacence et doublons se recalculent tous
  // ensemble, et les rangs de profil déjà attribués sont conservés.
  const next = state.emptied();
  const at = (node) => (merged.has(node) ? merged.get(node) : node);

  for (let i = 0; i < edges.length; i++) {
    if (i % 128 === 0) yield;
    const edge = edges[i];
    const cuts = splits.get(i);
    if (!cuts) {
      edge.a = at(edge.a);
      edge.b = at(edge.b);
      next.add(edge);
      continue;
    }
    // Les morceaux se suivent de `a` vers `b` : le sens de l'arête vaut pour chacun.
    cuts.sort((p, q) => p.t - q.t);
    let from = at(edge.a);
    for (const cut of cuts) {
      next.add({ ...edge, a: from, b: cut.node });
      from = cut.node;
    }
    next.add({ ...edge, a: from, b: at(edge.b) });
  }

  return next;
}

/**
 * Coupe au point de rencontre deux arêtes qui se traversent sans nœud commun.
 *
 * C'est le cas que la greffe ne voit pas : un croisement en X dont la tuile a
 * retiré le sommet commun des deux côtés, ou l'a décalé au-delà de la
 * tolérance de soudure. Aucun sommet ne bute sur l'autre chaussée, et pourtant
 * les deux axes se coupent au même niveau : la donnée d'origine y porte un
 * nœud. Mêmes gardes que la greffe — même niveau, aucun ouvrage, plus de
 * vingt-cinq degrés entre les deux — et seules les chaussées revêtues comptent :
 * un chemin se pose sur la route, il ne s'y raccorde pas.
 *
 * Un croisement à moins de la tolérance de soudure d'un sommet est laissé à la
 * greffe, qui a déjà tranché.
 *
 * @param {EdgeGraph} state
 * @param {NodeIndex} nodes
 * @param {Object} [options]
 * @returns {Object} le graphe, arêtes coupées à leurs croisements.
 */
function* splitCrossings(state, nodes, { skewCos = GRAFT_SKEW_COS, unpaved = null } = {}) {
  const { edges } = state;
  const cell = ROAD_INDEX_CELL_M;
  const grid = new RoadGrid(edges.length * 3);
  for (let i = 0; i < edges.length; i++) {
    if (i % 128 === 0) yield;
    const edge = edges[i];
    if (edge.works !== WORK_NONE || unpaved?.has(edge.profile)) continue;
    grid.addAlong(nodes.xs[edge.a], nodes.zs[edge.a], nodes.xs[edge.b], nodes.zs[edge.b], 0, cell, i);
  }

  const weld = nodes.tolerance;
  const found = [];
  let visited = 0;
  for (let slot = grid.nextShared(); slot >= 0; slot = grid.nextShared(slot)) {
    if (++visited % 8 === 0) yield;
    const { cx: cellX, cz: cellZ, first } = grid.cellAt(slot);
    for (let m = first; m >= 0; m = grid.next[m]) {
      const p = edges[grid.items[m]];
      for (let n = grid.next[m]; n >= 0; n = grid.next[n]) {
        const q = edges[grid.items[n]];
        if (p.level !== q.level) continue;
        if (p.a === q.a || p.a === q.b || p.b === q.a || p.b === q.b) continue;
        const ax = nodes.xs[p.a];
        const az = nodes.zs[p.a];
        const ux = nodes.xs[p.b] - ax;
        const uz = nodes.zs[p.b] - az;
        const cx = nodes.xs[q.a];
        const cz = nodes.zs[q.a];
        const vx = nodes.xs[q.b] - cx;
        const vz = nodes.zs[q.b] - cz;
        const cross = ux * vz - uz * vx;
        const s = ((cx - ax) * vz - (cz - az) * vx) / cross;
        const t = ((cx - ax) * uz - (cz - az) * ux) / cross;
        // Presque aucune paire d'une cellule ne se coupe : les longueurs attendent.
        if (!(s > 0 && s < 1 && t > 0 && t < 1)) continue;
        const lengthP = Math.hypot(ux, uz);
        const lengthQ = Math.hypot(vx, vz);
        if (!(Math.abs(cross) > lengthP * lengthQ * Math.sqrt(1 - skewCos * skewCos))) continue;
        if (s * lengthP <= weld || (1 - s) * lengthP <= weld) continue;
        if (t * lengthQ <= weld || (1 - t) * lengthQ <= weld) continue;
        const x = ax + ux * s;
        const z = az + uz * s;
        // Une paire partage plusieurs cellules : elle n'est comptée que dans
        // celle qui contient le croisement.
        if (Math.floor(x / cell) !== cellX || Math.floor(z / cell) !== cellZ) continue;
        found.push({ p: grid.items[m], q: grid.items[n], s, t, x, z });
      }
    }
  }
  if (found.length === 0) return state;

  // Dans l'ordre des arêtes, pas celui de la grille : les nœuds neufs prennent
  // les mêmes identifiants d'une reconstruction à l'autre.
  found.sort((f, g) => Math.min(f.p, f.q) - Math.min(g.p, g.q) || Math.max(f.p, f.q) - Math.max(g.p, g.q));
  const splits = new Map();
  const cut = (index, t, node) => {
    const cuts = splits.get(index);
    if (cuts) cuts.push({ t, node });
    else splits.set(index, [{ t, node }]);
  };
  for (const { p, q, s, t, x, z } of found) {
    const node = nodes.create(x, z, edges[p].level);
    cut(p, s, node);
    cut(q, t, node);
  }

  const next = state.emptied();
  for (let i = 0; i < edges.length; i++) {
    if (i % 128 === 0) yield;
    const edge = edges[i];
    const cuts = splits.get(i);
    if (!cuts) {
      next.add(edge);
      continue;
    }
    let from = edge.a;
    for (const { node } of cuts.sort((f, g) => f.t - g.t)) {
      next.add({ ...edge, a: from, b: node });
      from = node;
    }
    next.add({ ...edge, a: from });
  }
  return next;
}

/**
 * Recolle les bouts libres qui se chevauchent sans se toucher.
 *
 * C'est le cas de toutes les frontières de tuile : la moitié amont déborde de
 * quelques mètres au-delà de la frontière, la moitié aval déborde d'autant en
 * deçà, et les deux extrémités se croisent au lieu de se rejoindre. Le raccord
 * n'est accepté que si les deux bouts se font franchement face et restent
 * alignés — sinon on recoudrait deux routes parallèles.
 */
function joinLooseEnds(chains, { join, offset, collinearCos }) {
  const count = chains.length;
  const partner = new Int32Array(count * 2).fill(-1);
  if (count < 2) return chains;

  const ends = [];
  const grid = new RoadGrid(count * 2);
  const cell = Math.max(join, 1);

  for (let c = 0; c < count; c++) {
    const points = chains[c].points;
    const last = points.length - 1;
    for (const at of [0, 1]) {
      const tip = at === 0 ? points[0] : points[last];
      const inner = at === 0 ? points[1] : points[last - 1];
      const outward = direction(inner.x, inner.z, tip.x, tip.z);
      const index = c * 2 + at;
      ends[index] = outward ? { chain: c, x: tip.x, z: tip.z, dir: outward } : null;
      if (!outward) continue;
      grid.add(Math.floor(tip.x / cell), Math.floor(tip.z / cell), index);
    }
  }

  for (let i = 0; i < ends.length; i++) {
    const a = ends[i];
    if (!a || partner[i] >= 0) continue;

    const cx = Math.floor(a.x / cell);
    const cz = Math.floor(a.z / cell);
    let best = -1;
    let bestDistance = join;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let n = grid.first(cx + dx, cz + dz); n >= 0; n = grid.next[n]) {
          const j = grid.items[n];
          if (j === i || partner[j] >= 0) continue;
          const b = ends[j];
          if (!b || b.chain === a.chain) continue;
          if (chains[a.chain].profile !== chains[b.chain].profile) continue;
          if (chains[a.chain].halfWidth !== chains[b.chain].halfWidth) continue;

          const distance = Math.hypot(b.x - a.x, b.z - a.z);
          if (distance > bestDistance) continue;
          // Les deux bouts doivent se prolonger l'un l'autre : leurs directions
          // sortantes sont donc opposées, à quarante degrés près.
          if (a.dir.x * b.dir.x + a.dir.z * b.dir.z > -collinearCos) continue;
          // Et rester alignés : deux routes parallèles distantes de trois
          // mètres ne sont pas la même route.
          const lateral = Math.abs(a.dir.x * (b.z - a.z) - a.dir.z * (b.x - a.x));
          if (lateral > offset) continue;

          bestDistance = distance;
          best = j;
        }
      }
    }

    if (best < 0) continue;
    partner[i] = best;
    partner[best] = i;
  }

  return assembleChains(chains, partner);
}

/**
 * Ajoute une chaîne à la suite d'une autre, en retirant ce qui repart en
 * arrière. Sans cette coupe, la bande de recouvrement des tuiles produirait un
 * crochet de quelques mètres au raccord — un repli visible sur le ruban.
 *
 * Les tableaux parallèles aux sommets (ancres, ouvrages, niveaux) suivent le
 * même découpage : ils voyagent groupés plutôt qu'en arguments séparés, sans
 * quoi en ajouter un revient à retoucher chaque appel.
 */
function appendChain(out, run) {
  const { points, anchors, works, levels, oneway } = run;

  const copy = (from) => {
    for (let i = from; i < points.length; i++) {
      out.points.push(points[i]);
      out.anchors.push(anchors[i]);
      out.works.push(works[i]);
      out.levels.push(levels[i]);
      out.oneway.push(oneway[i]);
    }
  };

  if (out.points.length === 0) {
    copy(0);
    return;
  }

  const head = out.points[out.points.length - 1];
  const previous = out.points[out.points.length - 2];
  const heading = direction(previous.x, previous.z, head.x, head.z);
  let start = 0;
  if (heading) {
    while (
      start < points.length - 2 &&
      (points[start].x - head.x) * heading.x + (points[start].z - head.z) * heading.z <= 0.25
    ) {
      start++;
    }
  }

  copy(start);
}

/** Suit les appariements de bouts libres et concatène ce qui va ensemble. */
function assembleChains(chains, partner) {
  const visited = new Uint8Array(chains.length);
  const merged = [];

  const walk = (startEnd) => {
    const out = { points: [], anchors: [], works: [], levels: [], oneway: [], graphEdges: new Set() };
    let end = startEnd;

    for (;;) {
      const c = end >> 1;
      const at = end & 1;
      if (visited[c]) break;
      visited[c] = 1;
      const chain = chains[c];
      for (const edge of chain.graphEdges || []) out.graphEdges.add(edge);
      // Entrer par le bout `at` revient à parcourir la chaîne dans ce sens-là.
      const flip = (array) => (at === 0 ? array : array.slice().reverse());
      // Le sens de circulation change de signe en même temps que d'ordre : lui
      // seul dépend du sens de parcours, pas de l'état qu'il décrit.
      const flipDirected = (array) => (at === 0 ? array : array.slice().reverse().map((v) => (v ? -v : 0)));
      appendChain(out, {
        points: flip(chain.points),
        anchors: flip(chain.anchors),
        works: flip(chain.works),
        levels: flip(chain.levels),
        oneway: flipDirected(chain.oneway),
      });

      const exit = c * 2 + (1 - at);
      const next = partner[exit];
      if (next < 0) break;
      end = next;
    }

    if (out.points.length >= 2) {
      merged.push({
        profile: chains[startEnd >> 1].profile,
        halfWidth: chains[startEnd >> 1].halfWidth,
        points: out.points,
        graphEdges: out.graphEdges,
        anchors: out.anchors,
        works: out.works,
        levels: out.levels,
        oneway: out.oneway,
      });
    }
  };

  // Les chaînes ouvertes d'abord, en partant d'un bout non apparié : commencer
  // au milieu d'une suite la couperait en deux.
  for (let i = 0; i < partner.length; i++) {
    if (partner[i] < 0 && !visited[i >> 1]) walk(i);
  }
  for (let c = 0; c < chains.length; c++) {
    if (!visited[c]) walk(c * 2);
  }

  return merged;
}

/**
 * Longueur sur laquelle on suit une branche au-delà du nœud, en mètres. Elle
 * couvre la profondeur qu'un carrefour peut prendre le long d'une branche
 * (`roadJunctions`, bouche comprise), y compris celle d'une fourche, qui
 * cherche la séparation de ses deux branches jusqu'à
 * `JUNCTION_FORK_REACH_M` : prolonger la polyligne en ligne droite l'y
 * ferait trouver trop tôt, là où les deux rubans se recouvrent encore.
 */
export const BRANCH_SIGHT_M = 100;

/**
 * Distance à laquelle se mesure la direction sortante d'une branche, en
 * mètres.
 *
 * Ce n'est pas la direction de la **première arête**, et c'est le correctif :
 * la tuile pose souvent son premier sommet à quelques centimètres du nœud, si
 * bien que cette arête-là ne dit rien de l'endroit où la route s'en va — la
 * quantification de la tuile y pèse autant que le tracé. La corde sur une
 * longueur de rue, elle, le dit.
 */
export const BRANCH_HEADING_M = 8;

/**
 * La branche telle qu'elle part vraiment : la polyligne depuis le nœud, sur
 * `sight` mètres au plus.
 *
 * On la suit tant qu'elle n'a pas le choix — un nœud de degré deux du même
 * profil n'est qu'un sommet de la ligne. Au premier nœud qui en a un
 * (carrefour, bout, changement de classe), on s'arrête : ce qui est au-delà
 * n'est plus cette branche.
 *
 * @returns {Array<{x:number,z:number}>} du nœud vers l'extérieur, nœud compris.
 */
function branchPath(graph, nodes, node, first, rank, sight, degrees) {
  const { edges } = graph;
  const points = [{ x: nodes.xs[node], z: nodes.zs[node] }];
  points.edges = new Set();
  const visited = [node];
  let previous = node;
  let current = first;
  let travelled = 0;

  for (;;) {
    const followed = graph.between(previous, current, rank);
    if (followed) points.edges.add(followed);
    travelled += Math.hypot(
      nodes.xs[current] - nodes.xs[previous],
      nodes.zs[current] - nodes.zs[previous]
    );
    points.push({ x: nodes.xs[current], z: nodes.zs[current] });
    points.endDegree = degrees[current];
    if (points.endDegree >= 3) points.junctionEnd = true;
    if (travelled >= sight || visited.includes(current)) break;
    visited.push(current);
    if (degrees[current] !== 2) break;

    let next = -1;
    for (let h = graph.firstAt(current); h >= 0; h = graph.next[h]) {
      const edge = edges[h >> 1];
      if (edge.rank !== rank) continue;
      const other = edge.a === current ? edge.b : edge.a;
      if (other === previous || other === current) continue;
      // Deux continuations possibles : il n'y a plus de branche unique à
      // suivre, et deviner laquelle rendrait la géométrie dépendante de
      // l'ordre de lecture des arêtes.
      if (next >= 0) return points;
      next = other;
    }
    if (next < 0) break;
    previous = current;
    current = next;
  }

  return points;
}

/**
 * Point d'une polyligne à une distance parcourue donnée, ou son dernier point
 * si elle s'arrête avant. Fonction pure.
 */
function pointAlong(points, distance) {
  let travelled = 0;
  for (let i = 1; i < points.length; i++) {
    const step = Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    if (travelled + step >= distance && step > 1e-9) {
      const k = (distance - travelled) / step;
      return {
        x: points[i - 1].x + (points[i].x - points[i - 1].x) * k,
        z: points[i - 1].z + (points[i].z - points[i - 1].z) * k,
      };
    }
    travelled += step;
  }
  return points[points.length - 1];
}

/**
 * Relève les carrefours du graphe : les nœuds où plus de deux arêtes se
 * rejoignent (degré deux = simple changement de classe, pas un carrefour).
 * Ne voit pas les chaussées qui se croisent sans partager de nœud (un pont) —
 * volontaire : mieux vaut ignorer un vrai carrefour que rogner sous un viaduc.
 *
 * Un nœud étant désormais propre à un niveau (`NodeIndex`), un passage
 * supérieur n'en produit plus du tout, même quand ses deux chaussées se
 * frôlent à moins d'un mètre : il n'y a pas de rencontre à un croisement XY.
 *
 * Une branche est publiée avec sa direction sortante **et sa polyligne**
 * (`path`). Les deux, parce qu'une branche n'est pas un rayon : elle oblique,
 * et souvent dès les premiers mètres. Le carrefour se construit sur les rayons
 * — c'est ce qui rend ses coins calculables — mais il pose ses bouches sur la
 * polyligne, là où la chaussée est vraiment (`roadJunctions.branchSection`).
 *
 * Un chemin ne fait pas carrefour avec une chaussée revêtue. À un nœud qu'une
 * revêtue atteint, seules les revêtues comptent : le chemin qui s'y embranche
 * ou la traverse n'ouvre ni bouche ni surface, il est dessiné dessous
 * (`roadNetwork.roadLiftFor`). Les chemins ne font pas carrefour entre eux
 * non plus : d'une même terre, leurs rubans se recouvrent sans dalle. Une
 * polyligne de branche suit la même règle : un chemin qui la coupe ne
 * l'arrête pas.
 *
 * Un giratoire (`roadRoundabouts`) est publié comme **un** carrefour, centré
 * sur son anneau et portant `roundabout` : ses branches sont celles qui en
 * sortent, jamais les arêtes de l'anneau lui-même.
 *
 * @param {Set<string>|null} [options.unpaved] Profils non revêtus.
 * @param {Array<Object>} [options.rings] Anneaux rendus par `findRoundabouts`.
 * @returns {Array<{x:number, z:number, degree:number, level:number,
 *          halfWidth:number, profile:string, branches:Array<{x:number,
 *          z:number, halfWidth:number, profile:string,
 *          path:Array<{x:number,z:number}>}>}>}
 *          Carrefours, direction sortante unitaire par branche. `halfWidth` et
 *          `profile` sont ceux de la branche dominante — la plus large.
 */
function* collectJunctions(
  graph,
  nodes,
  { sight = BRANCH_SIGHT_M, headingAt = BRANCH_HEADING_M, unpaved = null, rings = [] } = {}
) {
  const { edges } = graph;
  const byNode = new Map();
  const ringAt = new Map();
  for (const ring of rings) {
    const key = Math.min(...ring.nodes);
    for (const node of ring.nodes) ringAt.set(node, { ring, key });
  }

  const pavedDegree = new Int32Array(nodes.size);
  let visited = 0;
  for (const edge of edges) {
    if (++visited % 64 === 0) yield;
    if (unpaved?.has(edge.profile)) continue;
    pavedDegree[edge.a]++;
    pavedDegree[edge.b]++;
  }

  for (const edge of edges) {
    if (++visited % 64 === 0) yield;
    if (unpaved?.has(edge.profile)) continue;
    for (let end = 0; end < 2; end++) {
      const node = end === 0 ? edge.a : edge.b;
      const count = pavedDegree[node];
      if (count < 3) continue;
      const onRing = ringAt.get(node);
      if (onRing?.ring.edges.has(edge)) continue;
      const other = node === edge.a ? edge.b : edge.a;
      // La branche est arrondie comme la chaîne qu'elle décrit : c'est sur elle
      // que la bouche du carrefour va chercher la chaussée, et les deux doivent
      // parler du même tracé.
      const rawPath = branchPath(graph, nodes, node, other, edge.rank, sight, pavedDegree);
      const { points: path } = roundCorners(rawPath);
      // La corde sur une longueur de rue, et non la première arête : voir
      // `BRANCH_HEADING_M`.
      const ahead = pointAlong(path, headingAt);
      const heading = direction(nodes.xs[node], nodes.zs[node], ahead.x, ahead.z);
      if (!heading) continue;

      const key = onRing ? onRing.key : node;
      let junction = byNode.get(key);
      if (!junction && onRing) {
        const { ring } = onRing;
        junction = {
          x: ring.x,
          z: ring.z,
          degree: 0,
          level: LEVEL_GROUND,
          halfWidth: 0,
          profile: null,
          branches: [],
          ringEdges: ring.edges,
          roundabout: { inner: ring.inner, outer: ring.outer, halfWidth: ring.halfWidth, profile: ring.profile },
        };
        byNode.set(key, junction);
      }
      if (!junction) {
        junction = {
          x: nodes.xs[node],
          z: nodes.zs[node],
          degree: count,
          // Un nœud n'a qu'un niveau : celui des chaussées qui s'y rencontrent
          // vraiment. Ce qui passe au-dessus a son propre nœud, ailleurs.
          level: nodes.levels[node] ?? LEVEL_GROUND,
          halfWidth: 0,
          profile: null,
          branches: [],
        };
        byNode.set(node, junction);
      }
      const length = path.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-path[i].x,p.z-path[i].z),0);
      const middle = pointAlong(path, Math.max(0,length/2-.01));
      junction.branches.push({
        edges: rawPath.edges,
        endDegree: rawPath.endDegree,
        mouthLimit: rawPath.junctionEnd ? (middle.x-nodes.xs[node])*heading.x+(middle.z-nodes.zs[node])*heading.z : Infinity,
        edge,
        x: heading.x,
        z: heading.z,
        halfWidth: edge.halfWidth,
        profile: edge.profile,
        path,
      });
      if (edge.halfWidth > junction.halfWidth) {
        junction.halfWidth = edge.halfWidth;
        junction.profile = edge.profile;
      }
    }
  }

  // Par identifiant de nœud croissant, donc dans l'ordre où les arêtes ont été
  // lues : deux reconstructions du même jeu de tuiles rendent la même liste.
  const junctions = [...byNode.keys()].sort((a, b) => a - b).map((node) => byNode.get(node));
  for (const junction of junctions) if (junction.roundabout) junction.degree = junction.branches.length;
  return junctions;
}

/**
 * Niveau du nœud d'un bout de ligne : le plus proche du sol parmi ceux des
 * lignes qui se terminent là, le plus haut à égalité.
 *
 * @returns {(x:number, z:number) => number}
 */
function endLevels(lines, weld) {
  const ends = new NodeIndex(weld, (lines?.length ?? 0) * 2);
  const levels = [];
  for (const line of lines || []) {
    const points = line?.points;
    if (!Array.isArray(points) || points.length < 2) continue;
    const level = line.level || LEVEL_GROUND;
    for (const tip of [points[0], points[points.length - 1]]) {
      const id = ends.idFor(tip.x, tip.z);
      const known = levels[id];
      const nearer = Math.abs(level - LEVEL_GROUND) - Math.abs(known - LEVEL_GROUND);
      if (known === undefined || nearer < 0 || (nearer === 0 && level > known)) levels[id] = level;
    }
  }
  return (x, z) => levels[ends.idFor(x, z)];
}

/**
 * Fusionne des polylignes de chaussée en chaînes continues, et relève les
 * carrefours du graphe au passage (une propriété du graphe — nœud de degré
 * trois — qui n'existe qu'ici).
 *
 * @param {Array<{profile:string, halfWidth:number, paved?:boolean, points:Array<{x:number,z:number}>}>} lines
 *        Polylignes métriques, telles qu'elles sortent des tuiles. `paved:
 *        false` marque un chemin (voir `collectJunctions`).
 * @param {Object} [options]
 * @returns {{chains: Array<{profile:string, halfWidth:number, points:Array,
 *          anchors:Array<boolean>}>, junctions: Array<Object>}}
 *          `chains[].anchors[i]` marque les sommets qui peuvent servir
 *          d'origine stable : carrefours, culs-de-sac, extrémités.
 */
export function mergeRoadLines(lines, options = {}) { return finishGeneration(mergeRoadLinesSteps(lines, options)); }

export function* mergeRoadLinesSteps(lines, options = {}) {
  const {
    weld = NODE_WELD_M,
    join = LOOSE_JOIN_M,
    offset = LOOSE_OFFSET_M,
    continueCos = CONTINUE_COS,
    collinearCos = COLLINEAR_COS,
    graft = GRAFT_REACH_M,
    graftSkewCos = GRAFT_SKEW_COS,
  } = options;

  const vertices = (lines || []).reduce((sum, line) => sum + (line?.points?.length ?? 0), 0);
  const nodes = new NodeIndex(weld, vertices);
  const state = new EdgeGraph(undefined, vertices);

  const unpaved = new Set();
  const endLevel = endLevels(lines, weld);
  for (const line of lines || []) {
    yield;
    const points = line?.points;
    if (!Array.isArray(points) || points.length < 2) continue;
    if (line.paved === false) unpaved.add(line.profile);
    const works = line.works || WORK_NONE;
    const level = line.level || LEVEL_GROUND;
    const oneway = line.oneway || 0;
    const last = points.length - 1;
    let rank = -1;
    let previous = nodes.idFor(points[0].x, points[0].z, endLevel(points[0].x, points[0].z));
    for (let i = 1; i < points.length; i++) {
      const id = nodes.idFor(points[i].x, points[i].z, i === last ? endLevel(points[i].x, points[i].z) : level);
      if (id !== previous) {
        if (rank < 0) rank = state.rankOf(line.profile, line.halfWidth);
        state.add({ a: previous, b: id, profile: line.profile, rank, halfWidth: line.halfWidth, works, level, oneway });
      }
      previous = id;
    }
  }

  // Les sommets qui débouchent sur une chaussée y sont greffés avant tout le
  // reste : un carrefour que la donnée porte sans le dire doit exister dans le
  // graphe comme les autres, sans quoi rien de ce qui le lit ne le verra.
  const grafted = yield* graftLooseNodes(dropClippedSpurs(state, nodes, weld), nodes, {
    reach: graft,
    skewCos: graftSkewCos,
  });
  const graph = yield* splitCrossings(grafted, nodes, { skewCos: graftSkewCos, unpaved });
  const { edges } = graph;
  const used = new Uint8Array(edges.length);
  // Dernière chaîne passée par chaque nœud (son rang plus un).
  const reached = new Int32Array(nodes.size);
  const chains = [];

  for (let e = 0; e < edges.length; e++) {
    if (e % 128 === 0) yield;
    if (used[e]) continue;
    used[e] = 1;
    const edge = edges[e];
    const ids = [edge.a, edge.b];
    const mark = chains.length + 1;
    reached[edge.a] = reached[edge.b] = mark;
    const context = { graph, used, reached, mark, nodes, rank: edge.rank, continueCos };
    extendChain(ids, context);
    ids.reverse();
    extendChain(ids, context);

    const last = ids.length - 1;
    // Un sommet porte le maximum des arêtes de la chaîne qui s'y rejoignent :
    // les deux extrémités d'un pont sont marquées pont, et `resampleWorks`
    // retrouve l'arête exacte en reprenant le minimum par intervalle.
    const works = new Array(ids.length).fill(WORK_NONE);
    // Une chaîne ne change de niveau qu'à un bout de ligne (`endLevels`) ; le
    // sommet porte le maximum de ses arêtes, comme pour les ouvrages.
    const levels = new Array(ids.length).fill(edge.level ?? LEVEL_GROUND);
    // Le sens de circulation, lui, n'est affirmé que si les deux arêtes qui
    // rejoignent un sommet s'accordent : ce n'est pas un état qui s'aggrave
    // comme l'ouvrage, c'est une affirmation, et deux avis contraires n'en
    // valent aucun (voir `roadWorks.resampleOneway`).
    const oneway = new Array(ids.length).fill(0);
    const graphEdges = new Set();
    for (let i = 1; i < ids.length; i++) {
      const between = graph.between(ids[i - 1], ids[i], edge.rank);
      graphEdges.add(between);
      const code = between ? between.works : WORK_NONE;
      if (code > works[i - 1]) works[i - 1] = code;
      if (code > works[i]) works[i] = code;

      if (between) {
        if (i === 1 || between.level > levels[i - 1]) levels[i - 1] = between.level;
        levels[i] = between.level;
        // Le sens porté par l'arête est compté de `between.a` vers
        // `between.b` : il se lit à l'endroit si la chaîne la parcourt dans
        // ce sens-là, à l'envers sinon.
        const directed = between.a === ids[i - 1] ? between.oneway : between.oneway ? -between.oneway : 0;
        if (oneway[i - 1] === 0) oneway[i - 1] = directed;
        else if (oneway[i - 1] !== directed) oneway[i - 1] = 0;
        if (oneway[i] === 0) oneway[i] = directed;
        else if (oneway[i] !== directed) oneway[i] = 0;
      }
    }

    chains.push({
      graphEdges,
      profile: edge.profile,
      halfWidth: edge.halfWidth,
      works,
      levels,
      oneway,
      points: ids.map((id) => ({ x: nodes.xs[id], z: nodes.zs[id] })),
      // Un nœud de degré deux est un simple sommet de la ligne ; un
      // embranchement, un croisement, un changement de classe est un point
      // d'ancrage, et ne bouge pas d'une reconstruction à l'autre.
      //
      // Les **extrémités**, elles, n'en sont plus. Une chaîne s'arrête là où la
      // donnée s'arrête, c'est-à-dire au bord des tuiles chargées — un bord qui
      // avance avec l'observateur —, et le graphe seul ne distingue pas ce
      // bout-là d'un vrai cul-de-sac : les deux sont de degré un. L'ancrer
      // revenait donc à ancrer sur une position d'observateur, et c'est ce qui
      // faisait changer la ligne téléphonique de côté et l'alignement
      // d'essence à chaque reconstruction. `anchorDistances` sait maintenant se
      // rabattre sur le nœud **suivant** quand une tête de chaîne n'a rien
      // derrière elle.
      anchors: ids.map((id, i) => i > 0 && i < last && graph.degree(id) !== 2),
    });
  }

  const junctions = yield* collectJunctions(graph, nodes, { unpaved, rings: findRoundabouts(edges, nodes, { unpaved }) });
  const joined = joinLooseEnds(chains, { join, offset, collinearCos });

  // Orientation canonique : deux reconstructions successives doivent parcourir
  // la même chaîne dans le même sens, sinon tout ce qui dépend du côté de la
  // marche — la haie, la ligne téléphonique — changerait de bord.
  for (const chain of joined) {
    yield;
    const first = chain.points[0];
    const last = chain.points[chain.points.length - 1];
    if (first.x > last.x || (first.x === last.x && first.z > last.z)) {
      chain.points.reverse();
      chain.anchors.reverse();
      chain.works.reverse();
      chain.levels.reverse();
      // Un sens se lit relativement au parcours de la chaîne : le retourner
      // sans en inverser le signe ferait rouler tout le monde à l'envers.
      chain.oneway.reverse();
      for (let i = 0; i < chain.oneway.length; i++) {
        if (chain.oneway[i]) chain.oneway[i] = -chain.oneway[i];
      }
    }
  }

  for (const chain of joined) smoothChain(chain);

  return { chains: joined, junctions };
}

/**
 * Sommets qu'un arrondi ne doit pas déplacer : les ancres du graphe — un
 * carrefour tourne au carrefour, pas dix mètres avant — et les deux bouts d'un
 * ouvrage, dont la ligne porte le passage du sol au tablier.
 */
function rigidVertices(chain) {
  const count = chain.points.length;
  const rigid = new Array(count);
  for (let i = 0; i < count; i++) {
    const before = Math.max(0, i - 1);
    const after = Math.min(count - 1, i + 1);
    rigid[i] =
      Boolean(chain.anchors[i]) ||
      chain.works[i] !== chain.works[before] ||
      chain.works[i] !== chain.works[after] ||
      chain.levels[i] !== chain.levels[before] ||
      chain.levels[i] !== chain.levels[after];
  }
  return rigid;
}

/**
 * Arrondit une chaîne, tableaux parallèles compris : une ligne d'arc hérite de
 * l'état du sommet qu'elle remplace.
 */
function smoothChain(chain) {
  const { points, source } = roundCorners(chain.points, { keep: rigidVertices(chain) });
  const carry = (values) => {
    const carried = new Array(source.length);
    for (let i = 0; i < source.length; i++) carried[i] = values[source[i]];
    return carried;
  };
  chain.anchors = carry(chain.anchors);
  chain.works = carry(chain.works);
  chain.levels = carry(chain.levels);
  chain.oneway = carry(chain.oneway);
  chain.points = points;
}

/** Marge de requête au-delà de la chaussée couverte par l'index, en mètres. */
export const ROAD_INDEX_MARGIN_M = 3;
/** Côté d'une cellule de l'index, en mètres. */
export const ROAD_INDEX_CELL_M = 12;
/** Jeu des boîtes d'arête de l'index, rangées en simple précision : elles n'écartent jamais à tort. */
const BOX_SLACK_M = 0.01;

/** Distance d'un point au segment `[a, b]`, et abscisse du projeté. Pure. */
export function distanceToSegment(x, z, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  let t = 0;
  if (lengthSq > 0) {
    t = ((x - ax) * dx + (z - az) * dz) / lengthSq;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
  }
  const px = ax + dx * t;
  const pz = az + dz * t;
  return { distance: Math.sqrt((x - px) ** 2 + (z - pz) ** 2), t };
}

// Hors de la boîte de `[a, b]` élargie de `margin` : trop loin, sans calculer la distance.
function outsideBox(x, z, a, b, margin) {
  const ax = a.x, bx = b.x, az = a.z, bz = b.z;
  return (
    x < (ax < bx ? ax : bx) - margin || x > (ax > bx ? ax : bx) + margin ||
    z < (az < bz ? az : bz) - margin || z > (az > bz ? az : bz) + margin
  );
}

// L'emprise d'un accès s'arrête au plan du portail : sa terminaison ronde
// ne doit pas excaver le toit ni la voie portée au-dessus.
function beyondTunnel(segment, row, x, z) {
  const works = segment.works;
  if (!works) return false;
  const a = segment.path[row], b = segment.path[row+1];
  const along = (x-a.x)*(b.x-a.x)+(z-a.z)*(b.z-a.z);
  if (works[row] === WORK_TUNNEL && !works[row+1]) return along < 0;
  if (works[row+1] === WORK_TUNNEL && !works[row]) return along > (b.x-a.x)**2+(b.z-a.z)**2;
  return false;
}

function growHits(hits) {
  for (const key of ['rows', 'ts', 'distances', 'decks']) {
    const grown = new hits[key].constructor(hits[key].length * 2);
    grown.set(hits[key]);
    hits[key] = grown;
  }
}

/**
 * Index spatial des chaussées construites. Deux usages : savoir si un point
 * tombe sur une chaussée (herbe), et retrouver l'altitude qui y passe
 * (recoudre une voie sur une autre). Chaque arête est inscrite dans toutes
 * les cellules que couvre sa boîte élargie, pour qu'une interrogation n'ait
 * qu'une seule cellule à lire.
 *
 * **Un ouvrage d'art n'y entre pas.** L'emprise est une empreinte au sol, et
 * là où la chaussée est portée ou enterrée, le sol appartient au paysage :
 * l'herbe pousse sous un viaduc, les arbres poussent au-dessus d'un tunnel, et
 * le terrain ne se creuse ni jusqu'à la dalle de l'un ni jusqu'au tablier de
 * l'autre. Une seule arête reste inscrite à chaque culée — celle qui joint le
 * sol à l'ouvrage —, pour que l'emprise ne s'interrompe pas avant le pont.
 */
export class RoadIndex {
  /**
   * @param {Array<Object>} segments Tronçons produits par `collectRoadSegments`.
   * @param {Object} [options]
   * @param {boolean} [options.includeWorks] Inscrit aussi les lignes de pont et
   *        de tunnel. Réservé à l'index d'altitude (`RoadNetwork.elevationIndex`) :
   *        le tablier a une plate-forme à donner, quand l'emprise au sol
   *        (`RoadNetwork.index`, l'usage par défaut) doit au contraire les
   *        ignorer pour laisser l'herbe et les arbres au paysage qu'ils
   *        survolent ou traversent.
   * @param {Function|null} [options.keep] `(segment, row) => boolean` : n'inscrit
   *        que ces arêtes, ouvrages compris. C'est l'index des seuls tabliers
   *        (`RoadNetwork.deckIndex`), presque vide, donc presque gratuit à lire.
   */
  constructor(
    segments,
    { cell = ROAD_INDEX_CELL_M, margin = ROAD_INDEX_MARGIN_M, includeWorks = false, keep = null } = {}
  ) {
    this.segments = segments || [];
    this.includeWorks = includeWorks || !!keep;
    this.cell = cell;
    this.margin = margin;

    let edges = 0;
    for (const segment of this.segments) {
      if (Array.isArray(segment?.path)) edges += Math.max(0, segment.path.length - 1);
    }
    // Boîte de chaque arête élargie de sa demi-largeur, à plat : une cellule
    // écarte ses arêtes trop lointaines sans relire leur tracé.
    const boxes = (this._boxes = new Float32Array(edges * 4));
    // Tronçon et ligne de chaque arête.
    const refs = (this._refs = new Int32Array(edges * 2));
    // Plage de cellules de chaque arête ; vide (`min > max`) si elle n'est pas inscrite.
    const spans = new Int32Array(edges * 4);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let e = 0;

    for (let s = 0; s < this.segments.length; s++) {
      const segment = this.segments[s];
      const path = segment?.path;
      if (!Array.isArray(path) || path.length < 2) continue;
      const reach = segment.halfWidth + margin;
      const works = segment.works;

      for (let r = 0; r < path.length - 1; r++, e++) {
        refs[e * 2] = s;
        refs[e * 2 + 1] = r;
        spans[e * 4] = 1;
        if (keep ? !keep(segment, r) : !includeWorks && works?.[r] && works[r + 1]) continue;
        const a = path[r];
        const b = path[r + 1];
        const slack = segment.halfWidth + BOX_SLACK_M;
        boxes[e * 4] = Math.min(a.x, b.x) - slack;
        boxes[e * 4 + 1] = Math.max(a.x, b.x) + slack;
        boxes[e * 4 + 2] = Math.min(a.z, b.z) - slack;
        boxes[e * 4 + 3] = Math.max(a.z, b.z) + slack;
        const x0 = (spans[e * 4] = Math.floor((Math.min(a.x, b.x) - reach) / cell));
        const x1 = (spans[e * 4 + 1] = Math.floor((Math.max(a.x, b.x) + reach) / cell));
        const z0 = (spans[e * 4 + 2] = Math.floor((Math.min(a.z, b.z) - reach) / cell));
        const z1 = (spans[e * 4 + 3] = Math.floor((Math.max(a.z, b.z) + reach) / cell));
        if (x0 < minX) minX = x0;
        if (x1 > maxX) maxX = x1;
        if (z0 < minZ) minZ = z0;
        if (z1 > maxZ) maxZ = z1;
      }
    }

    // Les cellules à plat : `_starts[c]` ouvre, dans `_entries`, les arêtes de la
    // cellule `c`, rangées dans l'ordre des tronçons. Deux tableaux typés pour tout l'index, comptés avant d'être
    // remplis : il est rebâti plusieurs fois par reconstruction, et une liste
    // par cellule laissait autant de déchets que de cellules.
    const empty = minX > maxX;
    this._minX = empty ? 0 : minX;
    this._minZ = empty ? 0 : minZ;
    this._width = empty ? 0 : maxX - minX + 1;
    this._height = empty ? 0 : maxZ - minZ + 1;
    // Au-delà, une grille pleine coûterait plus qu'elle n'épargne : les cellules occupées seules.
    const sparse = (this._sparse = this._width * this._height <= DENSE_CELLS_MAX ? null : new Map());
    const height = this._height;
    const slotOf = sparse
      ? (cx, cz) => {
          const key = cellKey(cx, cz);
          let slot = sparse.get(key);
          if (slot === undefined) sparse.set(key, (slot = sparse.size));
          return slot;
        }
      : (cx, cz) => (cx - minX) * height + (cz - minZ);
    if (sparse) {
      for (let i = 0; i < edges * 4; i += 4) {
        for (let cx = spans[i]; cx <= spans[i + 1]; cx++) {
          for (let cz = spans[i + 2]; cz <= spans[i + 3]; cz++) slotOf(cx, cz);
        }
      }
    }
    const starts = (this._starts = new Int32Array((sparse ? sparse.size : this._width * height) + 1));
    for (let i = 0; i < edges * 4; i += 4) {
      for (let cx = spans[i]; cx <= spans[i + 1]; cx++) {
        for (let cz = spans[i + 2]; cz <= spans[i + 3]; cz++) starts[slotOf(cx, cz) + 1]++;
      }
    }
    for (let c = 1; c < starts.length; c++) starts[c] += starts[c - 1];
    const entries = (this._entries = new Int32Array(starts[starts.length - 1]));
    const cursor = starts.slice(0, -1);
    for (let edge = 0, i = 0; edge < edges; edge++, i += 4) {
      for (let cx = spans[i]; cx <= spans[i + 1]; cx++) {
        for (let cz = spans[i + 2]; cz <= spans[i + 3]; cz++) entries[cursor[slotOf(cx, cz)]++] = edge;
      }
    }
    this.found = {
      segments: [],
      rows: new Int32Array(32),
      ts: new Float64Array(32),
      distances: new Float64Array(32),
      decks: new Float64Array(32),
    };
  }

  /** Parcourt les arêtes inscrites, dans l'ordre des tronçons : `visit(segment, row)`. */
  forEachEdge(visit) {
    const boxes = this._boxes;
    let e = 0;
    for (const segment of this.segments) {
      const path = segment?.path;
      if (!Array.isArray(path) || path.length < 2) continue;
      // Une arête écartée à la construction a gardé une boîte vide.
      for (let r = 0; r < path.length - 1; r++, e += 4) if (boxes[e + 1] > boxes[e]) visit(segment, r);
    }
  }

  /** Rang de la cellule dans `_starts`, ou -1 si elle ne porte aucune arête. */
  _slot(cx, cz) {
    let slot;
    if (this._sparse) {
      slot = this._sparse.get(cellKey(cx, cz));
      if (slot === undefined) return -1;
    } else {
      const i = cx - this._minX;
      const j = cz - this._minZ;
      if (!(i >= 0 && i < this._width && j >= 0 && j < this._height)) return -1;
      slot = i * this._height + j;
    }
    return this._starts[slot + 1] > this._starts[slot] ? slot : -1;
  }

  /**
   * Chaussée la plus proche recouvrant le point, ou `null`.
   *
   * @param {number} x
   * @param {number} z
   * @param {number} [margin] Élargissement de la chaussée, en mètres.
   * @param {Function} [accept] `(segment, index) => boolean`, pour ne retenir
   *        que certaines chaussées (une plus large que soi, par exemple).
   * @returns {{segment:Object, index:number, row:number, t:number, distance:number}|null}
   */
  query(x, z, margin = 0, accept = null) {
    const reach = Math.min(margin, this.margin);
    const slot = this._slot(Math.floor(x / this.cell), Math.floor(z / this.cell));
    if (slot < 0) return null;

    let bestDistance = Infinity, bestSegment = null, bestIndex = -1, bestRow = -1, bestT = 0;
    const boxes = this._boxes;
    const bucket = this._entries;
    for (let i = this._starts[slot], end = this._starts[slot + 1]; i < end; i++) {
      const edge = bucket[i], e = edge * 4;
      if (x < boxes[e] - reach || x > boxes[e + 1] + reach || z < boxes[e + 2] - reach || z > boxes[e + 3] + reach) continue;
      const index = this._refs[edge * 2];
      const row = this._refs[edge * 2 + 1];
      const segment = this.segments[index];
      if (accept && !accept(segment, index)) continue;

      const a = segment.path[row];
      const b = segment.path[row + 1];
      const limit = segment.halfWidth + reach;
      if (outsideBox(x, z, a, b, limit)) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      let t = 0;
      if (lengthSq > 0) {
        t = ((x - a.x) * dx + (z - a.z) * dz) / lengthSq;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
      }
      const ex = x - (a.x + dx * t);
      const ez = z - (a.z + dz * t);
      // `Math.sqrt` : `Math.hypot` alloue à chaque appel, et l'index est lu par sommet de terrain.
      const distance = Math.sqrt(ex * ex + ez * ez);
      if (distance > limit) continue;
      if (distance >= bestDistance) continue;
      bestDistance = distance; bestSegment = segment; bestIndex = index; bestRow = row; bestT = t;
    }
    if (!bestSegment) return null;
    const best = { segment: bestSegment, index: bestIndex, row: bestRow, t: bestT, distance: bestDistance };
    if (!this.includeWorks && beyondTunnel(bestSegment, bestRow, x, z)) best.covered = true;
    return best;
  }

  /** Vrai si le point tombe sur une chaussée, marge comprise. */
  covers(x, z, margin = 0) {
    return this.query(x, z, margin) !== null;
  }

  /**
   * Toutes les chaussées qui recouvrent le point, de la plus proche à la plus
   * lointaine — `query` ne rend que la première. C'est ce qu'il faut à un
   * croisement en dénivelé : deux chaussées peuvent s'y superposer en plan, et
   * seul l'appelant sait laquelle des deux il suit.
   *
   * @param {number} x
   * @param {number} z
   * @param {number} [margin]
   * @returns {Array<{segment:Object, index:number, row:number, t:number, distance:number}>}
   */
  queryAll(x, z, margin = 0) {
    const reach = Math.min(margin, this.margin);
    const slot = this._slot(Math.floor(x / this.cell), Math.floor(z / this.cell));
    if (slot < 0) return [];

    const hits = [];
    const boxes = this._boxes;
    const bucket = this._entries;
    for (let i = this._starts[slot], end = this._starts[slot + 1]; i < end; i++) {
      const edge = bucket[i], e = edge * 4;
      if (x < boxes[e] - reach || x > boxes[e + 1] + reach || z < boxes[e + 2] - reach || z > boxes[e + 3] + reach) continue;
      const index = this._refs[edge * 2];
      const row = this._refs[edge * 2 + 1];
      const segment = this.segments[index];
      const a = segment.path[row];
      const b = segment.path[row + 1];
      const limit = segment.halfWidth + reach;
      if (outsideBox(x, z, a, b, limit)) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      let t = 0;
      if (lengthSq > 0) {
        t = ((x - a.x) * dx + (z - a.z) * dz) / lengthSq;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
      }
      const ex = x - (a.x + dx * t);
      const ez = z - (a.z + dz * t);
      const distance = Math.sqrt(ex * ex + ez * ez);
      if (distance > limit) continue;
      const hit = { segment, index, row, t, distance };
      if (!this.includeWorks && beyondTunnel(segment, row, x, z)) hit.covered = true;
      hits.push(hit);
    }
    if (hits.length > 1) hits.sort((p, q) => p.distance - q.distance);
    return hits;
  }

  /**
   * Les mêmes chaussées que `queryAll`, rangées à plat dans `this.found` et
   * sans ordre : `segments`, `rows`, `ts`, `distances`, et `decks` (`NaN` là
   * où `deckAt` rendrait `null`). Pour qui interroge l'index à chaque sommet
   * du terrain et ne retient qu'un minimum : la réserve est réécrite à
   * l'appel suivant. `into` et `count` rangent les réponses à la suite dans la
   * réserve d'un autre (`CombinedIndex`).
   *
   * @returns {number} nombre de chaussées rangées dans la réserve.
   */
  collect(x, z, margin = 0, into = this.found, count = 0) {
    const reach = Math.min(margin, this.margin);
    const slot = this._slot(Math.floor(x / this.cell), Math.floor(z / this.cell));
    if (slot < 0) return count;

    const { segments, includeWorks, _refs: refs, _boxes: boxes, _entries: bucket } = this;
    const lines = (this._lines ??= this._flatLines());
    let { rows, ts, distances, decks } = into;
    for (let i = this._starts[slot], end = this._starts[slot + 1]; i < end; i++) {
      const edge = bucket[i], e = edge * 4;
      if (x < boxes[e] - reach || x > boxes[e + 1] + reach || z < boxes[e + 2] - reach || z > boxes[e + 3] + reach) continue;
      const l = edge * 5;
      const ax = lines[l], az = lines[l + 1], dx = lines[l + 2], dz = lines[l + 3];
      const lengthSq = dx * dx + dz * dz;
      let t = 0;
      if (lengthSq > 0) {
        t = ((x - ax) * dx + (z - az) * dz) / lengthSq;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
      }
      const ex = x - (ax + dx * t);
      const ez = z - (az + dz * t);
      const distance = Math.sqrt(ex * ex + ez * ez);
      if (distance > lines[l + 4] + reach) continue;
      if (count === rows.length) {
        growHits(into);
        ({ rows, ts, distances, decks } = into);
      }
      const segment = segments[refs[edge * 2]];
      const row = refs[edge * 2 + 1];
      const platform = segment.platform;
      let deck = NaN;
      if (platform && (includeWorks || !beyondTunnel(segment, row, x, z))) {
        const h = platform[row];
        deck = h + (platform[Math.min(platform.length - 1, row + 1)] - h) * t;
      }
      into.segments[count] = segment;
      rows[count] = row;
      ts[count] = t;
      distances[count] = distance;
      decks[count] = deck;
      count++;
    }
    return count;
  }

  /**
   * Origine, vecteur et demi-largeur de chaque arête, à plat : `collect` les
   * relit des centaines de milliers de fois par maille. Faits à sa première
   * lecture, la plupart des index n'étant jamais lus ainsi.
   */
  _flatLines() {
    const refs = this._refs;
    const lines = new Float64Array((refs.length / 2) * 5);
    for (let i = 0, l = 0; i < refs.length; i += 2, l += 5) {
      const { path, halfWidth } = this.segments[refs[i]];
      const a = path[refs[i + 1]], b = path[refs[i + 1] + 1];
      lines[l] = a.x;
      lines[l + 1] = a.z;
      lines[l + 2] = b.x - a.x;
      lines[l + 3] = b.z - a.z;
      lines[l + 4] = halfWidth;
    }
    return lines;
  }

  /**
   * Parcourt toutes les arêtes dont l'emprise peut toucher une boîte.
   *
   * `query` répond « quelle chaussée recouvre ce point ? », donc une seule, la
   * plus proche. Une **surface** — l'empreinte d'un bâtiment — n'a pas de point
   * unique à interroger : il lui faut toutes les chaussées qui la traversent,
   * et c'est ce que celle-ci rend. Chaque arête n'est visitée qu'une fois,
   * quel que soit le nombre de cellules qu'elle occupe.
   *
   * @param {number} minX Coin de la boîte, en mètres locaux.
   * @param {number} minZ
   * @param {number} maxX
   * @param {number} maxZ
   * @param {Function} visit `(segment, row, index) => void`.
   * @param {number} [slack] Écart à la boîte au-delà duquel une emprise n'est pas
   *        rendue ; sans lui, tout ce que portent les cellules traversées l'est.
   */
  forEachNear(minX, minZ, maxX, maxZ, visit, slack = Infinity) {
    const cx0 = Math.floor(minX / this.cell);
    const cx1 = Math.floor(maxX / this.cell);
    const cz0 = Math.floor(minZ / this.cell);
    const cz1 = Math.floor(maxZ / this.cell);
    // Une marque par arête, sans rien allouer : la question est posée à chaque
    // pas d'un tracé. Un `visit` qui interroge le même index pendant le
    // parcours garde sa propre table, pour ne pas brouiller les marques.
    const stamps = this._walking ? null : (this._stamps ??= new Uint32Array(this._boxes.length / 4));
    const seen = stamps ? null : new Set();
    const stamp = stamps ? (this._stamp = (this._stamp || 0) + 1) : 0;
    if (stamps) this._walking = true;
    const bucket = this._entries;
    const boxes = this._boxes;
    const loX = minX - slack, hiX = maxX + slack, loZ = minZ - slack, hiZ = maxZ + slack;

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const slot = this._slot(cx, cz);
        if (slot < 0) continue;
        for (let i = this._starts[slot], end = this._starts[slot + 1]; i < end; i++) {
          const edge = bucket[i], e = edge * 4;
          if (boxes[e] > hiX || boxes[e + 1] < loX || boxes[e + 2] > hiZ || boxes[e + 3] < loZ) continue;
          const index = this._refs[edge * 2];
          const row = this._refs[edge * 2 + 1];
          if (stamps) {
            if (stamps[edge] === stamp) continue;
            stamps[edge] = stamp;
          } else {
            const key = index * 1048576 + row;
            if (seen.has(key)) continue;
            seen.add(key);
          }
          visit(this.segments[index], row, index);
        }
      }
    }
    if (stamps) this._walking = false;
  }

  /**
   * Chaussée la plus proche d'un point **à distance**, et le point de son axe
   * qui lui fait face.
   *
   * `query` répond à « suis-je dessus ? » et se borne donc à l'emprise. La
   * question posée ici est l'autre : « où est la route la plus proche ? »,
   * celle que se pose ce qui veut se **rapprocher** d'une chaussée sans y
   * monter — un troupeau qu'on veut voir depuis la route, par exemple. D'où
   * le balayage des cellules à portée plutôt que de la seule cellule du point.
   *
   * Le coût croît avec le carré de la portée : c'est une question qu'on pose
   * une fois par parcelle, pas une fois par objet.
   *
   * @param {number} x
   * @param {number} z
   * @param {number} radius Portée de la recherche, en mètres.
   * @param {Function} [accept] `(segment, row, index) => boolean`, pour écarter
   *        des arêtes dont on sait qu'elles ne répondent pas à la question —
   *        la rue qu'on traverse quand on cherche celle qu'on suit. Pure : une
   *        arête trop loin ne lui est pas soumise.
   * @returns {{segment:Object, index:number, row:number, t:number,
   *           distance:number, x:number, z:number}|null}
   */
  nearestWithin(x, z, radius, accept = null) {
    if (!(radius > 0)) return null;
    const span = Math.ceil(radius / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);

    // La boîte de l'arête écarte presque tout sans lire le tracé ; elle est déjà
    // élargie de la demi-largeur, donc n'écarte jamais à tort.
    //
    // Les cellules se lisent en anneaux, de celle du point vers l'extérieur :
    // une arête absente des anneaux déjà lus est au-delà de leur bord, marge
    // d'inscription en plus. Dès que la meilleure est plus près, c'est fini.
    let bestSegment = null, bestIndex = -1, bestRow = -1, bestT = 0, bestDistance = Infinity, room = radius;
    const boxes = this._boxes;
    const bucket = this._entries;
    for (let k = 0; k <= span; k++) {
      if (k > 0) {
        const gap = Math.min(
          x - (cx - k + 1) * this.cell, (cx + k) * this.cell - x,
          z - (cz - k + 1) * this.cell, (cz + k) * this.cell - z
        );
        if (gap + this.margin - BOX_SLACK_M > room) break;
      }
      for (let i = 0, count = k > 0 ? 8 * k : 1; i < count; i++) {
        // Les deux colonnes de bord en entier, puis les deux bouts des autres.
        const side = 2 * k + 1;
        const inner = i - 2 * side;
        const ix = inner < 0 ? (i < side ? cx - k : cx + k) : cx - k + 1 + (inner >> 1);
        const iz = inner < 0 ? cz - k + (i % side) : inner & 1 ? cz + k : cz - k;
        const slot = this._slot(ix, iz);
        if (slot < 0) continue;
        for (let at = this._starts[slot], end = this._starts[slot + 1]; at < end; at++) {
          const edge = bucket[at], e = edge * 4;
          if (x < boxes[e] - room || x > boxes[e + 1] + room || z < boxes[e + 2] - room || z > boxes[e + 3] + room) continue;
          const index = this._refs[edge * 2];
          const row = this._refs[edge * 2 + 1];
          const segment = this.segments[index];
          const a = segment.path[row];
          const b = segment.path[row + 1];
          const ax = a.x, az = a.z;
          const dx = b.x - ax;
          const dz = b.z - az;
          const lengthSq = dx * dx + dz * dz;
          let t = 0;
          if (lengthSq > 0) {
            t = ((x - ax) * dx + (z - az) * dz) / lengthSq;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
          }
          const distance = Math.sqrt((x - (ax + dx * t)) ** 2 + (z - (az + dz * t)) ** 2);
          if (distance > room) continue;
          if (distance === bestDistance && !this._before(cx - span, cz - span, index, row, bestIndex, bestRow)) continue;
          if (accept && !accept(segment, row, index)) continue;
          bestSegment = segment; bestIndex = index; bestRow = row; bestT = t;
          room = bestDistance = distance;
        }
      }
    }
    if (!bestSegment) return null;
    const a = bestSegment.path[bestRow];
    const b = bestSegment.path[bestRow + 1];
    return {
      segment: bestSegment,
      index: bestIndex,
      row: bestRow,
      t: bestT,
      distance: bestDistance,
      x: a.x + (b.x - a.x) * bestT,
      z: a.z + (b.z - a.z) * bestT,
    };
  }

  /**
   * Départage de deux arêtes à la même distance (elles partagent un sommet) :
   * celle de la première cellule de la fenêtre, colonne par colonne, puis la
   * première inscrite. La réponse ne dépend pas de l'ordre de lecture.
   */
  _before(fromX, fromZ, index, row, otherIndex, otherRow) {
    if (index === otherIndex && row === otherRow) return false;
    const first = (from, axis, i, r) => {
      const { path, halfWidth } = this.segments[i];
      return Math.max(from, Math.floor((Math.min(path[r][axis], path[r + 1][axis]) - (halfWidth + this.margin)) / this.cell));
    };
    const column = first(fromX, 'x', index, row) - first(fromX, 'x', otherIndex, otherRow);
    if (column !== 0) return column < 0;
    const line = first(fromZ, 'z', index, row) - first(fromZ, 'z', otherIndex, otherRow);
    if (line !== 0) return line < 0;
    return index !== otherIndex ? index < otherIndex : row < otherRow;
  }

  /**
   * Vrai si une chaussée pourrait couvrir un point de cette boîte. Test
   * grossier (occupation des cellules, sans distance) : peut rendre vrai à
   * tort, jamais faux à tort. Évite de sonder au mètre (`roadCorridor`) un
   * tronçon entier de rase campagne.
   *
   * @param {number} minX
   * @param {number} minZ
   * @param {number} maxX
   * @param {number} maxZ
   * @returns {boolean}
   */
  mayCover(minX, minZ, maxX, maxZ) {
    const cx0 = Math.floor(minX / this.cell);
    const cx1 = Math.floor(maxX / this.cell);
    const cz0 = Math.floor(minZ / this.cell);
    const cz1 = Math.floor(maxZ / this.cell);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        if (this._slot(cx, cz) >= 0) return true;
      }
    }
    return false;
  }

  /**
   * Altitude de plate-forme au point touché par `query`.
   *
   * Elle n'est jamais celle d'un ouvrage : l'index ne les inscrit pas (voir
   * l'en-tête de la classe). C'est ce qui empêche le terrain de se creuser
   * jusqu'à la dalle d'un tunnel, une voie de se recoudre sur le tablier qui
   * l'enjambe, et un feu tricolore de se poser à l'altitude du viaduc qui
   * survole son carrefour.
   */
  deckAt(hit) {
    if (!hit || hit.covered) return null;
    const { segment, row, t } = hit;
    const platform = segment.platform;
    if (!platform) return null;
    const a = platform[row];
    const b = platform[Math.min(platform.length - 1, row + 1)];
    return a + (b - a) * t;
  }
}

/** Sondages par côté du rectangle mesuré par `knownCoverage` (une grille 8 × 8). */
export const KNOWN_SAMPLES = 8;

/**
 * Part d'un rectangle qui tombe dans le disque où un réseau a été construit —
 * ce qu'il **sait**, à distinguer de ce qu'il **contient**. Hors de ce disque
 * un index ne répond pas « pas de route » : il ne répond rien, et qui sème
 * d'après lui (la végétation) doit pouvoir constater qu'il en sait davantage
 * qu'au moment où il a semé, sans quoi les arbres plantés sur une chaussée
 * ignorée y restent pour toujours.
 *
 * Mesurée par sondage régulier plutôt que par une aire exacte : le rectangle
 * est une tuile, la précision utile est celle d'un « ça a bougé ».
 *
 * Fonction pure.
 *
 * @param {number} minX Mètres locaux.
 * @param {number} minZ
 * @param {number} maxX
 * @param {number} maxZ
 * @param {{x:number,z:number}|null} anchor Centre du disque construit.
 * @param {number} radius Rayon de construction, en mètres.
 * @param {number} [samples] Sondages par côté.
 * @returns {number} de 0 (rien) à 1 (tout le rectangle).
 */
export function knownCoverage(minX, minZ, maxX, maxZ, anchor, radius, samples = KNOWN_SAMPLES) {
  if (!anchor || !(radius > 0) || !(maxX > minX) || !(maxZ > minZ)) return 0;
  const stepX = (maxX - minX) / samples;
  const stepZ = (maxZ - minZ) / samples;
  const reach = radius * radius;
  let inside = 0;
  for (let j = 0; j < samples; j++) {
    const z = minZ + (j + 0.5) * stepZ;
    for (let i = 0; i < samples; i++) {
      const x = minX + (i + 0.5) * stepX;
      const dx = x - anchor.x;
      const dz = z - anchor.z;
      if (dx * dx + dz * dz <= reach) inside++;
    }
  }
  return inside / (samples * samples);
}

/**
 * Plusieurs index d'emprise combinés, comme s'ils n'en faisaient qu'un.
 * Route et voie ferrée sont deux réseaux distincts, mais l'herbe, les
 * cultures, les jardins et le mobilier n'ont qu'une question à poser : « suis-je
 * dans une emprise, laquelle qu'elle soit ? ». `CombinedIndex` répond au même
 * contrat (`covers`, `query`, `collect`, `mayCover`) que `RoadIndex`.
 */
export class CombinedIndex {
  /** @param {Array<Object|null|undefined>} indexes */
  constructor(indexes) {
    this.indexes = (indexes || []).filter(Boolean);
    this.found = {
      segments: [],
      rows: new Int32Array(32),
      ts: new Float64Array(32),
      distances: new Float64Array(32),
      decks: new Float64Array(32),
    };
  }

  /** `RoadIndex.collect` sur toutes les emprises, réunies dans `this.found`, sans ordre. */
  collect(x, z, margin = 0, into = this.found, count = 0) {
    for (const index of this.indexes) count = index.collect?.(x, z, margin, into, count) ?? count;
    return count;
  }

  /** Vrai si le point tombe dans l'une des emprises, marge comprise. */
  covers(x, z, margin = 0) {
    return this.indexes.some((index) => index.covers(x, z, margin));
  }

  /** Emprise la plus proche recouvrant le point, toutes confondues. */
  query(x, z, margin = 0, accept = null) {
    let best = null;
    for (const index of this.indexes) {
      const hit = index.query(x, z, margin, accept);
      if (hit && (!best || hit.distance < best.distance)) best = hit;
    }
    return best;
  }

  /** Emprise la plus proche à distance, toutes confondues. */
  nearestWithin(x, z, radius) {
    let best = null;
    for (const index of this.indexes) {
      const hit = index.nearestWithin?.(x, z, radius);
      if (hit && (!best || hit.distance < best.distance)) best = hit;
    }
    return best;
  }

  /** Vrai si l'une des emprises pourrait couvrir un point de cette boîte. */
  mayCover(minX, minZ, maxX, maxZ) {
    return this.indexes.some((index) =>
      typeof index.mayCover === 'function' ? index.mayCover(minX, minZ, maxX, maxZ) : true
    );
  }
}

/**
 * Écart d'altitude au-delà duquel deux plate-formes ne se rejoignent pas.
 *
 * Ce n'est **plus** ce qui distingue un carrefour d'un passage supérieur — le
 * niveau de croisement s'en charge, en amont et sans deviner (`roadWorks`,
 * `NodeIndex`). Ce qui reste est le garde-fou qu'il aurait toujours dû être :
 * au-delà de deux mètres et demi, un raccord en trois lignes ferait une marche,
 * quelle que soit la raison de l'écart.
 */
export const STITCH_MAX_STEP_M = 2.5;
/** Longueur du raccordement en altitude, en lignes de ré-échantillonnage. */
export const STITCH_RAMP_ROWS = 3;

/**
 * Vrai si `a` l'emporte sur `b` à un carrefour : la plus large gagne. À
 * largeur égale, il faut trancher de la même façon à chaque reconstruction —
 * l'ordre des tronçons ne le permet pas (change avec le découpage), le nœud
 * d'ancrage si.
 */
function dominates(a, indexA, b, indexB) {
  if (a.halfWidth > b.halfWidth + 1e-6) return true;
  if (b.halfWidth > a.halfWidth + 1e-6) return false;

  const anchorA = a.anchor;
  const anchorB = b.anchor;
  if (anchorA && anchorB && (anchorA.x !== anchorB.x || anchorA.z !== anchorB.z)) {
    return anchorA.x !== anchorB.x ? anchorA.x < anchorB.x : anchorA.z < anchorB.z;
  }
  return indexA < indexB;
}

/**
 * Recoud les plate-formes là où une chaussée entre dans la largeur d'une
 * autre. Deux voies qui partagent un nœud y ont déjà la même cote
 * (`roadProfile.gradeRoadNetwork`) ; restent les lignes de la plus étroite
 * prises dans la largeur de l'autre, aux abords du nœud ou le long d'un
 * tracé qui la recouvre. La plus large commande : l'étroite épouse son profil,
 * en rampe sur quelques lignes. Au-delà de `STITCH_MAX_STEP_M`, ce n'est pas
 * une rencontre mais un pont ou un souterrain.
 *
 * Une ligne d'ouvrage ne se recoud jamais, dans aucun des deux sens : ni la
 * bretelle d'échangeur sur l'autoroute qu'elle survole (elle redescendrait s'y
 * coller), ni l'inverse. C'est `deckAt` qui refuse de servir l'altitude d'un
 * ouvrage ; ici on refuse d'y toucher.
 *
 * Deux chaussées de **niveaux différents** ne se recousent pas davantage,
 * ouvrage ou pas : un passage supérieur sans `bridge` reste un croisement en
 * XY, pas une rencontre.
 *
 * @param {Array<Object>} segments Tronçons, dont les `platform` sont modifiées.
 *        Un tronçon repris reçoit aussi `stitched` : le déplacement appliqué,
 *        ligne par ligne, pour que la mise au point puisse le montrer.
 * @param {RoadIndex} index        Index bâti sur ces mêmes tronçons.
 * @param {Object} [options]
 * @returns {number} nombre de tronçons retouchés.
 */
export function stitchPlatforms(segments, index, { maxStep = STITCH_MAX_STEP_M, rampRows = STITCH_RAMP_ROWS } = {}) {
  if (!Array.isArray(segments) || segments.length === 0 || !index) return 0;

  // De la plus large à la plus étroite : une voie déjà recousue sert de
  // référence à celle qui la rejoint, et jamais l'inverse.
  const order = segments.map((_, i) => i).sort((a, b) => {
    const wa = segments[a].halfWidth;
    const wb = segments[b].halfWidth;
    return wa === wb ? a - b : wb - wa;
  });

  let touched = 0;

  for (const si of order) {
    const segment = segments[si];
    const path = segment?.path;
    const platform = segment?.platform;
    if (!Array.isArray(path) || !platform || path.length < 2) continue;

    const rows = path.length;
    const delta = new Float32Array(rows);
    const anchored = new Uint8Array(rows);
    let count = 0;

    const works = segment.works;

    const levels = segment.levels;

    for (let r = 0; r < rows; r++) {
      if (works?.[r]) continue;
      const hit = index.query(path[r].x, path[r].z, 0, (other, oi) =>
        oi !== si && dominates(other, oi, segment, si)
      );
      if (!hit) continue;
      // Deux chaussées superposées ne se rejoignent pas : le croisement est en
      // XY seulement. `maxStep` reste ce qu'il aurait toujours dû être — un
      // garde-fou d'altitude —, et non le seul juge de la question.
      const mine = levels?.[r] ?? LEVEL_GROUND;
      const theirs = hit.segment.levels?.[hit.row] ?? LEVEL_GROUND;
      if (mine !== theirs) continue;
      const deck = index.deckAt(hit);
      if (deck == null) continue;
      const step = deck - platform[r];
      if (!Number.isFinite(step) || Math.abs(step) > maxStep) continue;
      delta[r] = step;
      anchored[r] = 1;
      count++;
    }

    if (!count) continue;

    // Distance à la ligne recousue la plus proche, dans les deux sens : c'est
    // elle qui étale le raccord au lieu de le concentrer sur une ligne.
    const nearest = new Int32Array(rows).fill(-1);
    const distance = new Int32Array(rows).fill(rows);
    for (let r = 0; r < rows; r++) {
      if (anchored[r]) {
        nearest[r] = r;
        distance[r] = 0;
      } else if (r > 0 && nearest[r - 1] >= 0) {
        nearest[r] = nearest[r - 1];
        distance[r] = distance[r - 1] + 1;
      }
    }
    for (let r = rows - 2; r >= 0; r--) {
      if (nearest[r + 1] >= 0 && distance[r + 1] + 1 < distance[r]) {
        nearest[r] = nearest[r + 1];
        distance[r] = distance[r + 1] + 1;
      }
    }

    // Ce que la couture a repris, ligne par ligne : le tronçon le publie, et
    // `inspect/roadDebug` le montre. Sans ça, une voie qui aurait dû être
    // cousue et ne l'a pas été est indiscernable d'une voie déjà à la bonne
    // altitude — les deux se dessinent pareil.
    const moved = new Float32Array(rows);
    for (let r = 0; r < rows; r++) {
      if (works?.[r]) continue;
      if (nearest[r] < 0 || distance[r] > rampRows) continue;
      const fade = 1 - distance[r] / (rampRows + 1);
      moved[r] = delta[nearest[r]] * fade;
      platform[r] += moved[r];
    }
    segment.stitched = moved;
    touched++;
  }

  return touched;
}
