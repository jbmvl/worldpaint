/*
 * regions — les régions naturelles, et à quoi ressemble le pays dans chacune.
 *
 * De la **donnée sur le monde**, au même titre qu'une tuile vectorielle : ce
 * fichier dit ce qu'on trouve dans un pays, jamais de quelle couleur c'est. Un
 * mot y est une clé, que `regionInterpretation` traduit en concepts de moteur
 * et que le thème peint. Aucune valeur artistique n'a sa place ici.
 *
 * ## Le dossier
 *
 *   id       identifiant stable, en minuscules sans accent
 *   name     le nom du pays, tel qu'on le dit
 *   anchors  [[lng, lat], …] — un point au moins, posé dans l'épaisseur de la
 *            région. La région d'un lieu est celle dont une ancre est la plus
 *            proche (voir `../region.js`) : une vallée, un littoral ou un couloir
 *            en demandent trois ou quatre, un plateau compact une seule.
 *   matrix   le paysage là où la carte se tait — le champ qui porte le plus
 *   stone    la géologie dominante, c'est-à-dire la couleur de la pierre
 *   building la palette du bâti, une clé `<mur>_<couverture>` du thème
 *   farming  l'assolement, **du plus répandu au moins répandu** : le rang est
 *            l'information, il n'y a pas de poids à écrire
 *   trees    les essences dominantes, trois ou quatre
 *   sparse   facultatif : ce que la carte relève mal dans ce pays, mesuré et
 *            non supposé. `['buildings']` autorise le semis des maisons dans
 *            les rues habitées sans bâti relevé (`layers/buildingInfill.js`).
 *
 * Facultatifs, pour le bâti qui ne tient pas dans une palette ; absents, la
 * palette décide :
 *
 *   roofs       les formes de toit, **de la plus répandue à la moins répandue**
 *   roofPitch   `low` ou `steep` : la pente du pays, rapportée à sa couverture
 *   walls       les murs du pays, le plus répandu d'abord — celui de `building`
 *   townStoreys [min, max] niveaux du bâti de ville dont la hauteur n'est pas
 *               relevée
 *   townForm    `detached` (défaut : maisons isolées en retrait) ou `compact`
 *               (façades mitoyennes à l'alignement, maisons de ville)
 *   belfry      le clocher : `spire` (défaut), `campanile`, `dome`,
 *               `crenellated` ou `bulb`
 *   barns       les dépendances de montagne : `grange` (étable de pierre
 *               sous fenil de bois, hors du bourg) ou `raccard` (de même, et
 *               les petits greniers sur pilotis)
 *   fortress    le château et l'enceinte : `keep` (défaut) ou `crenellated`
 *   planted     les essences plantées en ville, si ce ne sont pas celles des
 *               bois (`trees`)
 *   naturalized ce qui pousse en sauvage sur la matrice sans être une essence
 *               des bois (figuier de Barbarie, euphorbe arborescente, agave)
 *   herds       les troupeaux qui font le pays (chevaux et taureaux de
 *               Camargue) : ils remplacent le tirage ordinaire en plaine et
 *               paissent aussi la prairie humide
 *   waterside   les arbres plantés en rang sur les berges des fossés et des
 *               canaux (frênes têtards du Marais poitevin)
 *
 * Facultatif, pour une région en bande (un littoral) :
 *
 *   reachKm  la région n'est retenue qu'à cette distance d'une de ses ancres,
 *            posées serrées le long de la bande (voir `../region.js`) ; au-delà,
 *            le lieu garde la région qu'il aurait sans elle
 *
 * Rien d'autre. Pas d'altitude, pas d'humidité, pas de score : ce qui existe
 * réellement à un endroit est relevé par le vectoriel, et une région qui le
 * redirait le contredirait un jour.
 *
 * ## Le pays
 *
 * Chaque pays a son fichier : `country` (code ISO 3166-1 alpha-2), `regions`
 * et `defaults`, les champs facultatifs vrais pour toutes ses régions. Un
 * dossier de `REGIONS` est la région, complétée des `defaults` de son pays
 * qu'elle ne redit pas, et porte `country`.
 *
 * L'ordre des pays et des régions est celui du départage : à égale distance
 * de deux ancres, `regionAt` garde la première rencontrée.
 *
 * ## Le vocabulaire est fermé
 *
 * Un mot hors des listes de `regionInterpretation.js` est une erreur, et le
 * test la lève. Les listes sont rappelées dans `docs/regions.md`.
 *
 * ## Couverture
 *
 * France, Espagne, Portugal, Italie, Royaume-Uni, Belgique, Luxembourg,
 * Pays-Bas, Allemagne, Suisse, Slovaquie, Hongrie, Roumanie, Slovénie, Croatie,
 * Bosnie-Herzégovine, Serbie, Kosovo, Monténégro et Macédoine du Nord.
 * Ailleurs, `regionAt` rend `null` et le décor s'éteint (voir
 * `worldComposer.refresh`) — le seul état honnête tant que le pays n'est pas
 * écrit.
 */

import france from './france.js';
import espagne from './espagne.js';
import royaumeUni from './royaume_uni.js';
import slovaquie from './slovaquie.js';
import hongrie from './hongrie.js';
import roumanie from './roumanie.js';
import portugal from './portugal.js';
import italie from './italie.js';
import slovenie from './slovenie.js';
import croatie from './croatie.js';
import bosnieHerzegovine from './bosnie_herzegovine.js';
import serbie from './serbie.js';
import kosovo from './kosovo.js';
import montenegro from './montenegro.js';
import macedoineDuNord from './macedoine_du_nord.js';
import belgique from './belgique.js';
import luxembourg from './luxembourg.js';
import paysBas from './pays_bas.js';
import allemagne from './allemagne.js';
import suisse from './suisse.js';

const COUNTRIES = [
  france,
  espagne,
  royaumeUni,
  slovaquie,
  hongrie,
  roumanie,
  portugal,
  italie,
  slovenie,
  croatie,
  bosnieHerzegovine,
  serbie,
  kosovo,
  montenegro,
  macedoineDuNord,
  belgique,
  luxembourg,
  paysBas,
  allemagne,
  suisse,
];

export const REGIONS = COUNTRIES.flatMap(({ country, defaults, regions }) =>
  regions.map((region) => ({ ...defaults, ...region, country })),
);
