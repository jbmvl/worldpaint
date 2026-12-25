/*
 * roadWorks — les ouvrages d'art de la chaussée : ponts et tunnels.
 *
 * Les drapeaux d'ouvrage suivent les chaînes de chaussée et leurs lignes.
 * Le calcul conjoint du passage supérieur et inférieur est dans
 * `transportCrossings` ; ce module fournit les cordes et raccords de profil.
 *
 * Ce module est le seul endroit où l'on sait ce qu'est un ouvrage :
 *
 *   - `workCodeFor` traduit `brunnel` en code entier (les drapeaux voyagent
 *     dans des tableaux typés, pas des chaînes) ;
 *   - `resampleWorks` reporte les drapeaux du tracé brut sur le tracé
 *     ré-échantillonné, et `resampleLevels` fait de même pour les niveaux ;
 *   - `roadLevelFor` lit le **niveau de croisement** (`layer`), la seule chose
 *     qui distingue un vrai carrefour d'un passage supérieur (voir plus bas :
 *     ce n'est pas une altitude) ;
 *   - `levelWorkSpans` remplace la plate-forme d'une travée par une corde
 *     tendue entre ses deux appuis, relevée si elle ne dégage pas ce qu'elle
 *     franchit ;
 *   - `groundedBridgeRuns` rend au sol ce qu'un pont trop long pour une
 *     corde ne franchit pas ;
 *   - `raiseApproaches` tire le remblai d'accès d'une travée relevée sur le
 *     **réseau** qui y aboutit, et non sur la seule chaîne du pont : une
 *     branche posée sur le remblai, une route qui change de classe en chemin,
 *     montent avec lui ;
 *   - `workRuns` découpe un tronçon en plages homogènes, pour tout le reste
 *     (le ruban qui saute un tunnel, le tablier qui suit un pont).
 *
 * Deux conventions dont dépend l'exactitude du découpage, décidées ici et
 * appliquées par `roadGraph` :
 *
 *   - un **sommet** porte le maximum des arêtes qui s'y rejoignent (une
 *     extrémité de pont est marquée pont) ;
 *   - un **intervalle** porte le minimum de ses deux sommets.
 *
 * Les niveaux voyagent par la même convention, d'où un seul corps de report
 * (`resampleCodes`) pour les deux.
 *
 * Le couple rend exactement les arêtes d'origine, sans déborder d'un segment
 * sur la route d'approche — ce que ferait un simple maximum, en posant un
 * tablier sur cinquante mètres de remblai.
 *
 * `levelWorkSpans` accepte des contraintes explicites de gabarit et de
 * plancher pour les appels isolés. Le réseau courant résout ses franchissements
 * conjointement et n'impose aucune revanche au-dessus de l'eau.
 * `raiseApproaches` propage une correction positive ou négative dans le graphe,
 * avec une pente bornée ; les chemins n'entrent pas dans ce graphe de terrassement.
 *
 * Module pur : aucun `three`, testable sous Node.
 */
import { RoadGrid } from './roadGrid.js';

/** Chaussée ordinaire, posée sur le terrain. */
export const WORK_NONE = 0;
/** Pont : la plate-forme est portée, le terrain ne la commande plus. */
export const WORK_BRIDGE = 1;
/** Tunnel : rien en surface, mais la chaîne continue sous la colline. */
export const WORK_TUNNEL = 2;

/**
 * Niveau de croisement, au sol.
 *
 * ## Ce que `layer` dit, et ce qu'il ne dit pas
 *
 * `layer` (et `level`, son cousin des tuiles) **n'est pas une altitude**. Il
 * n'ordonne que ce qui se superpose au même endroit : une route marquée
 * `layer=-1` en rase campagne est posée sur le sol comme les autres, et la
 * relever ou l'enfoncer de quoi que ce soit serait une faute. Rien, dans le
 * moteur, ne doit donc déduire une hauteur d'un niveau.
 *
 * Il ne répond qu'à une seule question, et c'est celle qui manquait :
 *
 *   - **proximité XY** — deux tracés passent près l'un de l'autre ;
 *   - **croisement XY** — leurs tracés se coupent en projection au sol ;
 *   - **connexion routière** — ils partagent un nœud **au même niveau** :
 *     c'est la seule des quatre qui autorise un carrefour, une couture
 *     d'altitude ou un rognage ;
 *   - **séparation verticale** — même endroit, niveaux différents : il n'y a
 *     pas de rencontre, quoi qu'en dise la géométrie plane.
 *
 * Jusqu'ici les deux dernières étaient confondues, et seul `brunnel` les
 * départageait : un passage supérieur non tagué `bridge` était traité comme un
 * carrefour. Le niveau est ce qui manquait pour trancher sans deviner.
 */
export const LEVEL_GROUND = 0;

/** Bornes du niveau : une donnée fantaisiste ne doit pas ouvrir mille nœuds distincts. */
export const LEVEL_MIN = -8;
export const LEVEL_MAX = 8;

/**
 * Niveau de croisement d'une entité vectorielle. Fonction pure.
 *
 * `layer` d'abord (l'ordre de superposition d'OpenStreetMap), `level` ensuite
 * (ce que certains jeux de tuiles servent à sa place). Absent ou illisible :
 * le sol, qui est le cas de l'immense majorité des chaussées.
 *
 * @param {Object} [properties] Attributs de l'entité.
 * @returns {number} entier borné à [`LEVEL_MIN`, `LEVEL_MAX`].
 */
export function roadLevelFor(properties = {}) {
  const raw = properties?.layer ?? properties?.level;
  const value = typeof raw === 'string' ? Number.parseInt(raw, 10) : raw;
  if (!Number.isFinite(value)) return LEVEL_GROUND;
  return Math.max(LEVEL_MIN, Math.min(LEVEL_MAX, Math.trunc(value)));
}

/**
 * Garde libre exigée au-dessus d'un **obstacle à gabarit** — une chaussée
 * croisée —, en mètres, mesurée sous la **plate-forme** : épaisseur du tablier
 * comprise, donc plus généreuse que le gabarit routier seul. Cote d'ingénieur,
 * pas de goût : elle reste dans le moteur.
 *
 * Elle ne s'applique **pas** au terrain nu : un pont ne survole pas un pré de
 * cinq mètres, il le franchit à l'altitude de ses appuis (voir l'en-tête).
 */
export const BRIDGE_CLEARANCE_M = 5.5;

/**
 * Revanche au-dessus de l'eau, en mètres, mesurée comme la garde :
 * sous la plate-forme. Le tablier pend en dessous (de soixante-dix centimètres
 * à un mètre trente selon la famille) : il reste donc à peu près un mètre d'air
 * entre l'eau et la sous-face, ce qu'a n'importe quel pont de campagne.
 *
 * Ce n'est pas un gabarit — rien ne passe sous un pont de rivière — mais une
 * revanche de crue : une travée posée sur l'eau à l'étiage y trempe à la
 * première pluie.
 */
export const BRIDGE_FREEBOARD_M = 2;

/**
 * Revanche minimale, en mètres : celle d'un pont de ruisseau.
 *
 * Deux mètres pour tout le monde, c'était le défaut des **petits** ponts. Le
 * relief est lu dans un MNT à trente mètres, qui ne résout pas le lit d'un
 * ruisseau : la cote « de l'eau » y est celle du pré autour. Une revanche fixe
 * jetait donc en l'air le moindre franchissement de rase campagne, avec ses
 * deux remblais d'accès, là où en vrai on passe un ruisseau sur une dalle.
 */
export const BRIDGE_FREEBOARD_MIN_M = 0.6;

/**
 * Part de la portée rendue en revanche. Ce n'est pas une règle d'ingénieur,
 * c'est le seul indice disponible : rien dans les tuiles ne dit le débit d'un
 * cours d'eau, mais la **longueur** de l'ouvrage dit ce qu'il franchit. Un
 * tablier de dix mètres passe un fossé, un tablier de deux cents passe un
 * fleuve, et les deux ne se tiennent pas à la même hauteur.
 */
export const BRIDGE_FREEBOARD_SLOPE = 0.06;

/**
 * Revanche exigée au-dessus de l'eau pour une travée d'une portée donnée,
 * bornée par `BRIDGE_FREEBOARD_MIN_M` et `BRIDGE_FREEBOARD_M`. Fonction pure.
 *
 * @param {number} span Portée de la travée, en mètres.
 */
export function bridgeFreeboardFor(span) {
  if (!(span > 0)) return BRIDGE_FREEBOARD_M;
  const wanted = span * BRIDGE_FREEBOARD_SLOPE;
  if (wanted < BRIDGE_FREEBOARD_MIN_M) return BRIDGE_FREEBOARD_MIN_M;
  return wanted > BRIDGE_FREEBOARD_M ? BRIDGE_FREEBOARD_M : wanted;
}

/**
 * Cosinus au-delà duquel deux chaussées superposées ne se croisent pas : elles
 * se suivent. Sert à distinguer le viaduc qui enjambe une nationale (à relever
 * du gabarit) de la travée qui prolonge sa propre route d'approche (à laisser
 * là où ses appuis la mettent). Trente degrés : une bretelle d'échangeur croise
 * plus franchement que ça.
 */
export const BRIDGE_CROSSING_COS = 0.87;

/**
 * Portée au-delà de laquelle on renonce à tendre une corde. Un `brunnel` posé
 * sur des kilomètres (une route de corniche, ça existe) lancerait sinon un
 * viaduc à travers toute la bulle : `groundedBridgeRuns` n'y garde l'ouvrage
 * que sur les creux qu'il franchit, et ce qui reste pont se tend alors d'une
 * corde, quelle que soit sa portée.
 */
export const BRIDGE_MAX_SPAN_M = 420;

/** Longueur minimale du remblai d'accès qui rattrape le relevage d'une travée, en mètres. */
export const BRIDGE_RAMP_M = 30;

/**
 * Pente de pointe d'un remblai d'accès. Cote de tracé, pas de goût : au-delà,
 * la dalle d'un carrefour posé sur le remblai ne peut plus raccorder une
 * branche sans pli.
 */
export const BRIDGE_RAMP_GRADE = 0.08;

/**
 * Longueur d'un raccord en `smoothstep` qui rattrape `rise` mètres sans
 * dépasser `BRIDGE_RAMP_GRADE` — sa pente de pointe vaut 1,5 fois la pente
 * moyenne. Jamais sous `minimum`.
 */
export function rampLengthFor(rise, minimum = BRIDGE_RAMP_M) {
  return Math.max(minimum, (1.5 * Math.abs(rise)) / BRIDGE_RAMP_GRADE);
}

/** Code d'ouvrage d'une entité vectorielle. Fonction pure. */
export function workCodeFor(brunnel) {
  if (brunnel === 'bridge') return WORK_BRIDGE;
  if (brunnel === 'tunnel') return WORK_TUNNEL;
  return WORK_NONE;
}

/**
 * Plages de lignes contiguës portant le même code. Une plage vaut `[from, to]`
 * inclus.
 *
 * @param {Uint8Array|number[]|null} works Un code par ligne.
 * @param {number} code Code recherché.
 * @returns {Array<{from:number, to:number}>}
 */
export function workRuns(works, code) {
  const runs = [];
  if (!works) return runs;
  let from = -1;

  for (let r = 0; r < works.length; r++) {
    const match = works[r] === code;
    if (match && from < 0) from = r;
    else if (!match && from >= 0) {
      runs.push({ from, to: r - 1 });
      from = -1;
    }
  }
  if (from >= 0) runs.push({ from, to: works.length - 1 });
  return runs;
}

/**
 * Plages de lignes que le ruban de chaussée doit dessiner : tout sauf les
 * tunnels. Un pont en fait partie — c'est la même chaussée, simplement portée.
 *
 * Le ruban avance d'une ligne **dans** le tunnel de chaque côté : sans ça il
 * s'arrête un pas d'échantillonnage avant la tête, et la chaussée disparaît
 * cinq mètres devant la bouche. On n'avance pas dans un tunnel d'une seule
 * ligne, où les deux morceaux se disputeraient la même bande.
 *
 * @param {Uint8Array|number[]|null} works
 * @param {number} rows Nombre de lignes du tronçon.
 * @returns {Array<{from:number, to:number}>}
 */
export function drawableRuns(works, rows) {
  if (!works) return rows >= 2 ? [{ from: 0, to: rows - 1 }] : [];

  const runs = [];
  let from = -1;
  for (let r = 0; r < rows; r++) {
    const solid = works[r] !== WORK_TUNNEL;
    if (solid && from < 0) from = r;
    else if (!solid && from >= 0) {
      runs.push({ from, to: r - 1 });
      from = -1;
    }
  }
  if (from >= 0) runs.push({ from, to: rows - 1 });

  /** Vrai si la ligne est un tunnel, et pas la dernière de ce tunnel-là. */
  const deepEnough = (r, step) =>
    works[r] === WORK_TUNNEL && works[r + step] === WORK_TUNNEL;

  for (const run of runs) {
    if (run.from > 1 && deepEnough(run.from - 1, -1)) run.from--;
    if (run.to < rows - 2 && deepEnough(run.to + 1, 1)) run.to++;
  }

  return runs.filter((run) => run.to > run.from);
}

/**
 * Reporte les drapeaux d'ouvrage d'une polyligne brute sur son tracé
 * ré-échantillonné. Chaque ligne reçoit le code de l'**intervalle** qui la
 * contient, c'est-à-dire le minimum de ses deux sommets (voir l'en-tête).
 *
 * @param {Array<{x:number,z:number}>} points Polyligne d'origine.
 * @param {Uint8Array|number[]|null} works Un code par sommet de `points`.
 * @param {Array<{distance:number}>} path Tracé ré-échantillonné, distances
 *        comptées depuis `points[0]` (c'est le contrat de `resamplePath`).
 * @returns {Uint8Array} un code par ligne de `path`.
 */
export function resampleWorks(points, works, path) {
  return resampleCodes(points, works, path, new Uint8Array(path?.length ?? 0));
}

/**
 * Le même report, pour les niveaux de croisement. Même convention, et pour la
 * même raison : un sommet de culée porte le maximum de ses deux arêtes, donc
 * le niveau du tablier ; l'intervalle en reprend le minimum, donc chaque arête
 * retrouve exactement le sien.
 *
 * Tableau signé : un niveau peut être négatif (`LEVEL_MIN`).
 *
 * @param {Array<{x:number,z:number}>} points
 * @param {Int8Array|number[]|null} levels Un niveau par sommet de `points`.
 * @param {Array<{distance:number}>} path
 * @returns {Int8Array} un niveau par ligne de `path`.
 */
export function resampleLevels(points, levels, path) {
  return resampleCodes(points, levels, path, new Int8Array(path?.length ?? 0));
}

/**
 * Reporte un sens de circulation (`-1`/`0`/`1`, voir `roadGraph.mergeRoadLines`)
 * d'une polyligne brute sur son tracé ré-échantillonné.
 *
 * Une convention différente de `resampleCodes` : un sens n'est pas un état qui
 * s'aggrave (le pont) ni se compare (le niveau), c'est une affirmation. Deux
 * sommets d'accord sur l'intervalle qui les sépare le portent ; en désaccord,
 * l'intervalle n'affirme rien plutôt que de pencher vers l'un des deux au
 * hasard de l'ordre des sommets.
 *
 * @param {Array<{x:number,z:number}>} points
 * @param {Int8Array|number[]|null} oneway Un sens par sommet de `points`.
 * @param {Array<{distance:number}>} path
 * @returns {Int8Array} un sens par ligne de `path`.
 */
export function resampleOneway(points, oneway, path) {
  const rows = path?.length ?? 0;
  const out = new Int8Array(rows);
  if (!oneway || !points || points.length < 2 || rows === 0) return out;

  const marks = new Float64Array(points.length);
  for (let i = 1; i < points.length; i++) {
    marks[i] = marks[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  }

  const between = (i) => {
    const a = oneway[i] || 0;
    const b = oneway[i + 1] || 0;
    return a === b ? a : 0;
  };

  let i = 0;
  for (let r = 0; r < rows; r++) {
    const d = path[r].distance;
    while (i < points.length - 2 && marks[i + 1] < d) i++;
    out[r] = between(i);
  }
  return out;
}

/**
 * Report d'un tableau de codes entiers d'une polyligne brute sur son tracé
 * ré-échantillonné : chaque ligne reçoit le code de l'**intervalle** qui la
 * contient, c'est-à-dire le minimum de ses deux sommets.
 *
 * Un seul corps pour les ouvrages et les niveaux : les deux voyagent par la
 * même convention (sommet = maximum, intervalle = minimum), et la seule chose
 * qui les distingue est le tableau qui les reçoit.
 */
function resampleCodes(points, codes, path, out) {
  const rows = path?.length ?? 0;
  if (!codes || !points || points.length < 2 || rows === 0) return out;

  // Abscisse curviligne des sommets d'origine, dans le même repère que `path`.
  const marks = new Float64Array(points.length);
  for (let i = 1; i < points.length; i++) {
    marks[i] = marks[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  }

  /** Code de l'intervalle `[i, i+1]` : le minimum de ses deux sommets. */
  const between = (i) => {
    const a = codes[i] || 0;
    const b = codes[i + 1] || 0;
    return a < b ? a : b;
  };

  let i = 0;
  for (let r = 0; r < rows; r++) {
    const d = path[r].distance;
    while (i < points.length - 2 && marks[i + 1] < d) i++;
    let code = between(i);
    // Une ligne tombée pile sur un sommet appartient aux deux intervalles : on
    // retient le plus fort, sinon la travée perdrait sa ligne de culée — celle
    // par laquelle le tablier rejoint le sol.
    if (d === marks[i + 1] && i + 1 <= points.length - 2) {
      const next = between(i + 1);
      if (next > code) code = next;
    }
    out[r] = code;
  }
  return out;
}

/**
 * Remplace la plate-forme des travées par une corde tendue entre leurs appuis.
 *
 * Une travée n'est plus commandée par le terrain : ses deux extrémités le
 * sont — la dernière ligne posée au sol de chaque côté — et tout ce qu'il y a
 * entre les deux s'interpole. Ces appuis sont lus **après** l'aplanissement du
 * profil en long (`roadProfile.gradeRoadNetwork`), jamais avant : ce que le
 * tablier rejoint est la route telle qu'elle sera, terrassement compris, et
 * non le terrain brut que le terrassier vient de quitter. Si la corde ne dégage pas le gabarit au-dessus
 * de ce qu'elle franchit, on relève **toute** la travée d'un bloc (un tablier
 * reste droit ; il n'ondule pas pour éviter un rocher) et on rattrape la
 * différence par un remblai d'accès de part et d'autre (`raiseApproaches`) —
 * remblai que `furnitureLayer` habillera de lui-même, puisque la plate-forme
 * y surplombe désormais le terrain.
 *
 * Un tunnel s'interpole comme un pont, mais sans gabarit : la corde traverse
 * la colline, ce qui est exactement ce qu'on lui demande. Elle ne sert pas au
 * ruban (qui saute ces lignes) mais aux têtes, qui doivent savoir où sortir.
 *
 * @param {Array<{x:number,z:number,distance:number}>} path
 * @param {Float32Array} platform Altitudes de plate-forme, modifiées sur place.
 * @param {Uint8Array|number[]|null} works Un code par ligne.
 * @param {Object} [options]
 * @param {Function} [options.clearanceAt] `(x, z, r) => altitude d'un obstacle
 *        à gabarit`, dans les mêmes unités que `platform` — une chaussée
 *        croisée. Rend une valeur non finie là où il n'y a rien à dégager, ce
 *        qui est le cas courant : au-dessus d'un pré, d'un ravin ou d'un
 *        village, une travée n'a rien à passer.
 * @param {Function} [options.floorAt] `(x, z, span) => altitude plancher` : le
 *        terrain naturel, ou la nappe augmentée de sa revanche. La plate-forme
 *        s'y pose sans garde ; elle ne descend simplement pas dessous. La
 *        **portée** de la travée lui est passée parce que la revanche en
 *        dépend (`bridgeFreeboardFor`) : un ruisseau et un fleuve ne se
 *        franchissent pas à la même hauteur.
 * @param {number} [options.clearance] Garde au-dessus d'un obstacle à gabarit.
 * @param {number} [options.maxSpan]
 * @param {Array|null} [options.abutments] Reçoit les deux lignes de rive de
 *        chaque travée relevée, avec son relevage (`{row, lift}`) : c'est de
 *        là que `raiseApproaches` tire le remblai d'accès.
 * @returns {number} nombre de travées reprises.
 */
export function levelWorkSpans(
  path,
  platform,
  works,
  {
    clearanceAt = null,
    floorAt = null,
    clearance = BRIDGE_CLEARANCE_M,
    maxSpan = BRIDGE_MAX_SPAN_M,
    abutments = null,
  } = {}
) {
  const rows = path?.length ?? 0;
  if (!works || !platform || rows < 2) return 0;

  let levelled = 0;

  for (const code of [WORK_BRIDGE, WORK_TUNNEL]) {
    for (const run of workRuns(works, code)) {
      // Appuis : la dernière ligne au sol de chaque côté. Une travée qui sort
      // de la portée n'en a qu'un — elle reste alors de niveau plutôt que de
      // pencher vers un appui inventé.
      const low = Math.max(0, run.from - 1);
      const high = Math.min(rows - 1, run.to + 1);
      const span = path[high].distance - path[low].distance;
      if (!(span > 0) || (code === WORK_BRIDGE && span > maxSpan)) continue;

      // Un pont qui entre dans un tunnel tient de la ligne au sol au-delà du
      // tunnel : le portail est dans la paroi, et le MNT y lit le fond du ravin.
      let first = low;
      let last = high;
      if (code === WORK_BRIDGE) {
        while (first > 0 && works[first] !== WORK_NONE) first--;
        while (last < rows - 1 && works[last] !== WORK_NONE) last++;
      }
      const before = run.from > 0 ? platform[first] : null;
      const after = run.to < rows - 1 ? platform[last] : null;
      if (before == null && after == null) continue;

      const a = before ?? after;
      const b = after ?? before;
      const chord = path[last].distance - path[first].distance;
      for (let r = run.from; r <= run.to; r++) {
        const t = (path[r].distance - path[first].distance) / chord;
        platform[r] = a + (b - a) * t;
      }
      levelled++;

      if (code !== WORK_BRIDGE || (!clearanceAt && !floorAt)) continue;

      // Relevage d'un bloc : le plus exigeant des deux, sur toute la travée.
      let lift = 0;
      for (let r = run.from; r <= run.to; r++) {
        if (clearanceAt) {
          const gauge = clearanceAt(path[r].x, path[r].z, r);
          if (Number.isFinite(gauge)) lift = Math.max(lift, gauge + clearance - platform[r]);
        }
        if (floorAt) {
          // La portée est passée : la revanche au-dessus de l'eau en dépend
          // (`bridgeFreeboardFor`), et c'est ici, et seulement ici, qu'on la
          // connaît.
          const floor = floorAt(path[r].x, path[r].z, span);
          if (Number.isFinite(floor)) lift = Math.max(lift, floor - platform[r]);
        }
      }
      if (!(lift > 0)) continue;

      for (let r = run.from; r <= run.to; r++) platform[r] += lift;
      // Le remblai d'accès n'appartient pas à la chaîne du pont mais au
      // réseau qui y aboutit : il est tiré par `raiseApproaches`.
      if (abutments) abutments.push({ row: run.from, lift }, { row: run.to, lift });
    }
  }

  return levelled;
}

/**
 * Lignes d'un pont trop long pour une corde qui ne franchissent aucun creux.
 *
 * Au-delà de `maxSpan`, `levelWorkSpans` ne tend plus de corde : la chaussée
 * resterait un tablier posé au ras du relief, sans entaille ni aplanissement.
 * On n'y garde l'ouvrage que là où la **rive amont** passe d'au moins `depth`
 * sous la plus haute corde, longue d'au plus `maxSpan / 2`, tendue entre deux
 * de ses points de part et d'autre — la rive amont, pas l'axe : à flanc de
 * versant, l'axe d'une corniche est sous son talus sans rien franchir. Une
 * corde et non le plus bas des deux sommets : sur une route qui descend, le
 * ravin se mesure à la pente qu'elle suit. Un creux s'étend jusqu'à ses appuis,
 * là où la rive remonte à `rise` de la corde ; deux creux à moins de `gap`
 * n'en font qu'un, de même que deux creux entre lesquels la rive reste à plus
 * de `rise` sous la corde de leurs culées, et un creux plus court que
 * `minLength` n'en est pas un.
 * L'appui ne se pose pas sur le flanc : il avance tant que l'axe monte plus
 * raide que `grade`, que la chaussée au sol suivrait sinon. Une ligne marquée
 * dans `crossed` passe au-dessus d'une autre voie : elle compte comme un creux,
 * quelle que soit sa longueur — le MNT ne voit pas la route d'en dessous. Une
 * ligne marquée dans `wet` passe au-dessus de l'eau et compte aussi comme un
 * creux : un fleuve plus large que la corde n'a pas de fond sous elle.
 *
 * @param {Array<{distance:number}>} path
 * @param {Uint8Array|number[]|null} works Un code par ligne.
 * @param {ArrayLike<number>} upper Altitude de la rive amont, par ligne.
 * @param {ArrayLike<number>} axis Altitude du terrain sous l'axe, par ligne.
 * @param {Object} options `rise` et `minLength` sont les seuils d'une portion
 *        suspendue (`ROAD_SUPPORT_DROP_M`, `ROAD_SUPPORT_LENGTH_M`) : un creux
 *        plus faible n'aurait pas d'appui à montrer ; `grade` est la pente
 *        cible des chaussées (`ROAD_MAX_GRADE`) ; `crossed` et `wet`,
 *        facultatifs, un drapeau par ligne qui passe au-dessus d'une autre
 *        voie, de l'eau.
 * @returns {Array<{from:number, to:number}>} plages de lignes à rendre au sol.
 */
export function groundedBridgeRuns(
  path,
  works,
  upper,
  axis,
  { rise, minLength, grade, maxSpan = BRIDGE_MAX_SPAN_M, depth = BRIDGE_CLEARANCE_M, gap = BRIDGE_RAMP_M, crossed = null, wet = null }
) {
  const grounded = [];
  const rows = path?.length ?? 0;
  const reach = maxSpan / 2;
  const at = (r) => path[r].distance;

  for (const run of workRuns(works, WORK_BRIDGE)) {
    const low = Math.max(0, run.from - 1);
    const high = Math.min(rows - 1, run.to + 1);
    if (!(at(high) - at(low) > maxSpan)) continue;

    const hollow = new Float32Array(run.to - run.from + 1);
    for (let r = run.from; r <= run.to; r++) {
      let chord = upper[r];
      for (let a = r - 1; a >= 0 && at(r) - at(a) < reach; a--) {
        for (let b = r + 1; b < rows && at(b) - at(a) <= reach; b++) {
          chord = Math.max(chord, upper[a] + ((upper[b] - upper[a]) * (at(r) - at(a))) / (at(b) - at(a)));
        }
      }
      hollow[r - run.from] = crossed?.[r] || wet?.[r] ? Math.max(depth, chord - upper[r]) : chord - upper[r];
    }

    const kept = [];
    for (let i = 0; i < hollow.length; i++) {
      if (hollow[i] < depth) continue;
      let j = i;
      while (j + 1 < hollow.length && hollow[j + 1] >= depth) j++;
      const last = kept[kept.length - 1];
      if (last && at(run.from + i) - at(run.from + last.to) < gap) last.to = j;
      else kept.push({ from: i, to: j });
      i = j;
    }
    const bridges = [];
    let cursor = 0;
    for (const span of kept) {
      let over = false;
      for (let i = span.from; i <= span.to && !over; i++) over = !!crossed?.[run.from + i];
      if (!over && at(run.from + span.to) - at(run.from + span.from) < minLength) continue;
      let { from, to } = span;
      while (from > cursor && hollow[from - 1] > rise) from--;
      while (to < hollow.length - 1 && hollow[to + 1] > rise) to++;
      const steep = (r, next) => axis[next] - axis[r] > grade * Math.abs(at(next) - at(r));
      while (from > cursor && steep(run.from + from, run.from + from - 1)) from--;
      while (to < hollow.length - 1 && steep(run.from + to, run.from + to + 1)) to++;
      const last = bridges[bridges.length - 1];
      if (last && from <= cursor) last.to = Math.max(last.to, to);
      else bridges.push({ from, to });
      cursor = Math.max(cursor, to + 1);
    }
    // Entre deux creux, le sol ne reprend la chaussée que s'il remonte à `rise`
    // de la corde qui joint leurs culées : un quai bas sous un pont de fleuve
    // reste franchi, l'éperon d'une corniche revient au sol.
    for (let k = bridges.length - 1; k > 0; k--) {
      const a = run.from + bridges[k - 1].from;
      const b = run.from + bridges[k].to;
      let clear = true;
      for (let r = run.from + bridges[k - 1].to + 1; r < run.from + bridges[k].from && clear; r++) {
        clear = upper[a] + ((upper[b] - upper[a]) * (at(r) - at(a))) / (at(b) - at(a)) - upper[r] > rise;
      }
      if (clear) bridges.splice(k - 1, 2, { from: bridges[k - 1].from, to: bridges[k].to });
    }
    cursor = 0;
    for (const { from, to } of bridges) {
      if (from > cursor) grounded.push({ from: run.from + cursor, to: run.from + from - 1 });
      cursor = to + 1;
    }
    if (cursor < hollow.length) grounded.push({ from: run.from + cursor, to: run.to });
  }

  return grounded;
}

/** Deux bouts de chaîne plus proches que ça sont une même route (nœud commun). */
export const APPROACH_WELD_M = 1.5;

/**
 * Ce qui relie les lignes entre elles pour `raiseApproaches` : aires de
 * carrefour et bouts soudés. Ne dépend pas des cotes : plusieurs relevages des
 * mêmes tronçons le partagent.
 */
export function approachGraph(segments, weld = APPROACH_WELD_M) {
  const offsets = new Int32Array(segments.length + 1);
  for (let s = 0; s < segments.length; s++) offsets[s + 1] = offsets[s] + (segments[s]?.path?.length ?? 0);
  const total = offsets[segments.length];
  const owner = new Int32Array(total);
  for (let s = 0; s < segments.length; s++) owner.fill(s, offsets[s], offsets[s + 1]);
  const levelOf = (s, r) => segments[s].levels?.[r] ?? LEVEL_GROUND;
  const isWork = (s, r) => (segments[s].works?.[r] ?? 0) !== 0;

  // Les aires de carrefour sont des nœuds à part, après les lignes.
  const members = new Map();
  for (let s = 0; s < segments.length; s++) {
    const junction = segments[s].junction;
    if (!junction) continue;
    for (let r = 0; r < junction.length; r++) {
      if (junction[r] < 0) continue;
      if (!members.has(junction[r])) members.set(junction[r], []);
      members.get(junction[r]).push(offsets[s] + r);
    }
  }
  // Les bouts de chaîne soudés aux lignes qu'ils touchent, au même niveau.
  const welds = new Map();
  const cell = Math.max(weld, 1) * 4;
  const grid = new RoadGrid(total);
  for (let s = 0; s < segments.length; s++) {
    const path = segments[s].path;
    for (let r = 0; r < path.length; r++) {
      grid.add(Math.floor(path[r].x / cell), Math.floor(path[r].z / cell), offsets[s] + r);
    }
  }
  const link = (a, b, w) => {
    if (!welds.has(a)) welds.set(a, []);
    if (!welds.has(b)) welds.set(b, []);
    welds.get(a).push([b, w]);
    welds.get(b).push([a, w]);
  };
  for (let s = 0; s < segments.length; s++) {
    const path = segments[s].path;
    for (const r of new Set([0, path.length - 1])) {
      const p = path[r];
      const cx = Math.floor(p.x / cell);
      const cz = Math.floor(p.z / cell);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (let entry = grid.first(cx + i, cz + j); entry >= 0; entry = grid.next[entry]) {
            const node = grid.items[entry];
            const s2 = owner[node];
            if (s2 === s) continue;
            const r2 = node - offsets[s2];
            if (!isWork(s, r) && !isWork(s2, r2) && levelOf(s2, r2) !== levelOf(s, r)) continue;
            const q = segments[s2].path[r2];
            const d = Math.hypot(q.x - p.x, q.z - p.z);
            // Un bout qui touche un autre bout n'est lié qu'une fois, depuis
            // le tronçon de plus petit indice.
            const endToEnd = r2 === 0 || r2 === segments[s2].path.length - 1;
            if (d <= weld && !(endToEnd && s2 < s)) link(offsets[s] + r, node, d);
          }
        }
      }
    }
  }

  return { offsets, total, owner, members, welds };
}

/**
 * Tire le remblai d'accès des travées relevées sur le réseau des chaussées.
 *
 * Le relevage d'une travée se rattrape en `smoothstep` sur `rampLengthFor`
 * mètres, mesurés **le long du réseau** : une ligne se relève d'après sa
 * distance de chemin à la rive de la travée, en passant par les carrefours
 * (une aire relie toutes les lignes qu'elle couvre, par son centre) et par
 * les bouts de chaînes qui se touchent (un changement de classe coupe la
 * chaîne, pas la route). Plusieurs travées : le plus fort relevage l'emporte.
 *
 * On ne traverse ni une ligne d'ouvrage — le remblai d'un pont ne fait pas
 * pencher le tablier d'un autre — ni un changement de niveau entre deux lignes
 * au sol.
 *
 * @param {Array<{path:Array, platform:Float32Array, works?:Uint8Array,
 *        levels?:Int8Array, junction?:Int32Array}>} segments Plate-formes
 *        modifiées sur place.
 * @param {Array<{segment:number, row:number, lift:number, reach?:number, followChain?:boolean, widest?:number, level?:number}>} abutments `level` : cote de l’ouvrage, que l’accès ne dépasse pas
 * @param {Object} [options]
 * @param {Array<{x:number,z:number}>} [options.centres] Centre de chaque aire
 *        de carrefour, dans l'ordre des indices de `junction`.
 * @param {number} [options.ramp] Longueur minimale du remblai.
 * @param {number} [options.weld]
 * @param {number} [options.direction] 1 pour remonter, -1 pour creuser.
 * @param {Object|null} [options.graph] `approachGraph` de ces tronçons, s'il est déjà connu.
 * @returns {number} lignes relevées.
 */
export function raiseApproaches(
  segments,
  abutments,
  { centres = null, ramp = BRIDGE_RAMP_M, weld = APPROACH_WELD_M, direction = 1, graph = null } = {}
) {
  if (!Array.isArray(segments) || !abutments?.some(({ lift }) => lift > 0)) return 0;

  const { offsets, total, owner, members, welds } = graph ?? approachGraph(segments, weld);
  const levelOf = (s, r) => segments[s].levels?.[r] ?? LEVEL_GROUND;
  const isWork = (s, r) => (segments[s].works?.[r] ?? 0) !== 0;

  const hubOf = (area) => total + area;
  const hubCost = (s, r, area) => {
    const c = centres?.[area];
    if (!c) return 0;
    const p = segments[s].path[r];
    return Math.hypot(p.x - c.x, p.z - c.z);
  };

  const best = new Float32Array(total);
  const distance = new Float64Array(total + (members.size ? Math.max(...members.keys()) + 1 : 0)).fill(Infinity);

  for (const { segment: s0, row: r0, lift, reach: localReach, followChain = false, widest = Infinity, level = direction * Infinity } of abutments) {
    if (!(lift > 0) || !segments[s0]) continue;
    const reach = localReach ?? rampLengthFor(lift, ramp);
    const start = offsets[s0] + r0;
    distance[start] = 0;
    const reached = [start];
    const heap = new MinHeap();
    heap.push(0, start);

    while (heap.size) {
      const [d, node] = heap.pop();
      if (d > distance[node] || d >= reach) continue;
      const visit = (next, w) => {
        const nd = d + w;
        if (nd < distance[next] && nd < reach) {
          if (distance[next] === Infinity) reached.push(next);
          distance[next] = nd;
          heap.push(nd, next);
        }
      };

      if (node >= total) {
        for (const member of members.get(node - total) ?? []) {
          const s = owner[member];
          const r = member - offsets[s];
          if (!isWork(s, r)) visit(member, hubCost(s, r, node - total));
        }
        continue;
      }

      const s = owner[node];
      const r = node - offsets[s];
      if (segments[s].halfWidth > widest) continue;
      const f = 1 - d / reach;
      if (!isWork(s, r)) {
        const room = Math.max(0, direction * (level - segments[s].platform[r]));
        best[node] = Math.max(best[node], Math.min(room, lift * f * f * (3 - 2 * f)));
      }

      const path = segments[s].path;
      for (const r2 of [r - 1, r + 1]) {
        if (r2 < 0 || r2 >= path.length || isWork(s, r2)) continue;
        // Le tablier porte le niveau de l'ouvrage, son approche celui du sol :
        // un accès de tunnel reste continu quand son tag layer revient au sol.
        if (!isWork(s, r) && levelOf(s, r2) !== levelOf(s, r) && !(followChain && s === s0)) continue;
        visit(node + (r2 - r), Math.abs(path[r2].distance - path[r].distance));
      }
      const area = segments[s].junction?.[r] ?? -1;
      if (area >= 0 && !isWork(s, r)) visit(hubOf(area), hubCost(s, r, area));
      for (const [next, w] of welds.get(node) ?? []) {
        const s2 = owner[next];
        if (!isWork(s2, next - offsets[s2])) visit(next, w);
      }
    }
    // Un accès n'atteint que quelques lignes : elles seules sont remises à zéro.
    for (const node of reached) distance[node] = Infinity;
  }

  let raised = 0;
  for (let s = 0; s < segments.length; s++) {
    const platform = segments[s].platform;
    for (let r = 0; r < platform.length; r++) {
      const lift = best[offsets[s] + r];
      if (lift > 0) {
        platform[r] += direction * lift;
        raised++;
      }
    }
  }
  return raised;
}

/** Tas binaire minimal : `[priorité, valeur]`. */
class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(priority, value) {
    const items = this.items;
    items.push([priority, value]);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent][0] <= items[i][0]) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }

  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && items[l][0] < items[m][0]) m = l;
        if (r < items.length && items[r][0] < items[m][0]) m = r;
        if (m === i) break;
        [items[m], items[i]] = [items[i], items[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Marge de l'index des tabliers (`RoadNetwork.deckIndex`), en mètres : le
 * rayon de la plus large des houppes qu'on lui présente.
 */
export const DECK_SHADOW_MARGIN_M = 6;

/**
 * Ce qu'un tablier occupe sous la plate-forme, en mètres : la dalle la plus
 * épaisse du thème et un peu d'air. Rien ne monte plus haut sous un pont.
 */
export const DECK_UNDERSIDE_M = 1.6;

/** Vrai si l'arête `row → row + 1` est portée : pont déclaré, ou chaussée suspendue (`findRoadSupports`). */
export function isDeckRow(segment, row) {
  const { works, supports } = segment;
  return (
    (works?.[row] === WORK_BRIDGE && works[row + 1] === WORK_BRIDGE) ||
    !!(supports?.[row] && supports[row + 1])
  );
}

/**
 * Altitude sous laquelle doit tenir ce qui se dresse en `(x, z)` : le dessous
 * du tablier le plus bas qui le surplombe, ou `Infinity` à ciel ouvert.
 *
 * Le sol sous un ouvrage reste au paysage (voir `RoadIndex`) — c'est sa
 * hauteur qui ne l'est plus : un saule de rive ne traverse pas le pont.
 *
 * @param {Object|null} index `RoadNetwork.deckIndex`, ou `null`.
 * @param {number} x Mètres locaux.
 * @param {number} z
 * @param {number} [margin] Débord autour du point (le rayon d'une houppe).
 * @returns {number}
 */
export function deckCeilingAt(index, x, z, margin = 0) {
  if (!index) return Infinity;
  const count = index.collect(x, z, margin);
  let lowest = Infinity;
  for (let i = 0; i < count; i++) {
    const deck = index.found.decks[i];
    if (deck < lowest) lowest = deck;
  }
  return lowest - DECK_UNDERSIDE_M;
}
