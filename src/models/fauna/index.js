/*
 * fauna — le catalogue du vivant, et ce qui le fait bouger.
 * ---------------------------------------------------------
 * Rassemble les modèles (`livestock`, `wildlife`), les constantes de
 * locomotion de chaque espèce, et le matériau qui anime les membres dans le
 * shader.
 *
 * ## Ce qui est ici et ce qui n'y est pas
 *
 * Ici : la **forme** et ce qui s'en déduit mécaniquement — la foulée d'une
 * bête tient à la longueur de ses pattes, l'angle de broutage à celle de son
 * encolure. Ailleurs : où la bête se pose (`furniturePlacement`), ce qu'elle
 * décide de faire (`faunaMotion`), et sa robe (`theme.fauna.coats`).
 *
 * ## L'angle de broutage n'est pas un réglage
 *
 * Il est **calculé** à partir du pivot d'encolure et du museau déclarés par
 * le modèle (`grazeAngleFor`). C'est délibéré : à chaque fois qu'une encolure
 * a été retouchée, un angle tenu à la main aurait cessé d'être juste sans que
 * rien ne le signale — sauf une vache broutant trente centimètres au-dessus
 * de l'herbe, ce qui ne se voit qu'à l'œil et trop tard. Ne pas le remplacer
 * par une constante.
 *
 * ## L'animation vit dans le shader
 *
 * Voir l'en-tête d'`animalKit` pour le pourquoi. Ici, le comment : chaque
 * instance porte `aMotion = (phase, swing, head, bound)` —
 *
 * - `phase` : où en est la foulée, en radians, avancée par `faunaLayer` au
 *   prorata du chemin **réellement** parcouru (sinon les pattes patinent) ;
 * - `swing` : l'amplitude du balancier, en radians. Nulle, la bête est
 *   immobile ; c'est donc aussi le curseur marche/galop ;
 * - `head` : le tangage de l'encolure, en radians. Nul, la tête est haute ;
 * - `bound` : de 0 (les diagonales alternent — le trot) à 1 (les antérieures
 *   ensemble, les postérieures ensemble — le bond). Voir `FAUNA_SPECIES.bound`
 *   pour qui bondit, et `faunaLayer` pour le fondu entre les deux allures.
 *
 * Quatre flottants par bête et par image, un seul appel de dessin par espèce.
 */

import { defaultTheme } from '../../themes/default.js';
import {
  PIVOT_ATTRIBUTE, JOINT_ATTRIBUTE, SHAPE_ATTRIBUTE, COAT_STEP, MOTION_ATTRIBUTE,
  POSE_ATTRIBUTE, IDLE_ATTRIBUTE, SEAT_ATTRIBUTE,
} from '../animalKit.js';
import { cow, sheep, goat, horse, donkey, chicken } from './livestock.js';
import { deer, doe, reindeer, boar, fox, wolf, bear, flamingo } from './wildlife.js';
import { cat, dog } from './pets.js';
import { postureFloors } from './pose.js';

/** Les modèles, par espèce. */
export const FAUNA_BUILDERS = {
  cow, sheep, goat, horse, donkey, chicken,
  deer, doe, reindeer, boar, fox, wolf, bear,
  cat, dog,
  flamingo,
};

/** Les espèces du catalogue, dans l'ordre du fichier. */
export const FAUNA_KINDS = Object.keys(FAUNA_BUILDERS);

/**
 * Hauteur à laquelle le museau doit descendre pour qu'on lise « elle broute »,
 * en mètres. Pas zéro : le museau d'une bête qui broute ne touche pas le sol,
 * et au ras du terrain il s'y enfoncerait.
 */
export const GRAZE_TARGET_M = 0.09;

/**
 * Rabattement maximal d'une encolure, en radians. Au-delà, la tête traverse
 * le poitrail — un tour de cou qu'aucune bête ne fait et que rien ici
 * n'empêcherait autrement.
 */
export const GRAZE_MAX_RAD = 2.0;

/**
 * Angle de rabattement qui amène le museau à `target`, en radians.
 *
 * Le museau décrit un cercle autour du pivot d'encolure. Sa hauteur vaut
 * `pivot.y + R·cos(θ + φ)` avec `R` la distance pivot→museau et `φ` son
 * inclinaison au repos : l'angle cherché s'en tire en forme close, sans
 * balayage. Quand l'encolure est trop courte pour atteindre la cible, on rend
 * l'angle qui descend le plus bas — une bête qui tend le cou au maximum, ce
 * qui reste juste, plutôt qu'une bête qui ne bouge pas.
 *
 * Fonction pure.
 *
 * @param {{headPivot:number[]|null, muzzlePoint:number[]|null}} model
 * @param {number} [target] Hauteur visée pour le museau, en mètres.
 * @returns {number} Angle dans [0, `GRAZE_MAX_RAD`].
 */
export function grazeAngleFor(model, target = GRAZE_TARGET_M) {
  const pivot = model?.headPivot;
  const muzzle = model?.muzzlePoint;
  if (!pivot || !muzzle) return 0;

  const dy = muzzle[1] - pivot[1];
  const dz = muzzle[2] - pivot[2];
  const reach = Math.hypot(dy, dz);
  if (reach <= 1e-6) return 0;

  const phase = Math.atan2(dz, dy);
  const wanted = (target - pivot[1]) / reach;
  // Hors de [-1, 1] : la cible est hors d'atteinte, l'angle du plus bas est
  // celui qui met le museau à l'opposé exact du pivot.
  const angle = wanted < -1 ? Math.PI - phase : Math.acos(Math.max(-1, Math.min(1, wanted))) - phase;
  return Math.max(0, Math.min(GRAZE_MAX_RAD, angle));
}

/**
 * Ce qu'il faut savoir d'une espèce pour la faire marcher.
 *
 * - `family`  décide des conduites possibles (voir `faunaMotion`) ;
 * - `strideM` est la distance parcourue en un cycle complet de foulée. C'est
 *   elle qui accorde les pattes au déplacement : trop courte, la bête
 *   trottine sur place ; trop longue, elle patine ;
 * - `swingRad` est l'ouverture du balancier au pas. Le galop la multiplie ;
 * - `walkMS` / `runMS` sont les allures, en mètres par seconde ;
 * - `bound` apparie les trains pour le bond ; `gallop` décale les battues
 *   gauche/droite pour la course des autres quadrupèdes ; au pas, les
 *   diagonales alternent dans les deux cas ;
 * - `roam`    étire ou resserre le rayon des circuits (`faunaMotion`). Les
 *   conduites sont décrites en mètres absolus, ce qui va pour du bétail et
 *   pas du tout pour une poule : la même « marche » de vingt mètres emmène
 *   une vache au bout de son pré et une poule à l'autre bout du hameau.
 *
 * Les valeurs viennent des proportions du modèle, pas d'un catalogue
 * zoologique : ce qui compte est qu'un pas fasse avancer d'une longueur de
 * patte, et une longueur de patte se lit dans le fichier d'à côté.
 */
export const FAUNA_SPECIES = {
  cow: { roam: 1, family: 'grazer', strideM: 1.5, swingRad: 0.4, walkMS: 1.0, runMS: 3.4, bound: false, gallop: true },
  sheep: { roam: 0.85, family: 'grazer', strideM: 0.85, swingRad: 0.45, walkMS: 0.8, runMS: 3.0, bound: false, gallop: true },
  // La chèvre apparie les pattes ; la brebis décale ses battues au galop.
  goat: { roam: 0.85, family: 'grazer', strideM: 0.85, swingRad: 0.48, walkMS: 0.85, runMS: 3.2, bound: true, runStrideM: 4.5 },
  horse: { roam: 1.25, family: 'grazer', strideM: 2.0, swingRad: 0.42, walkMS: 1.5, runMS: 6.5, bound: false, gallop: true },
  donkey: { roam: 1, family: 'grazer', strideM: 1.4, swingRad: 0.42, walkMS: 1.2, runMS: 4.5, bound: false, gallop: true },
  // La poule n'a que deux pattes et picore au lieu de brouter : sa foulée est
  // courte et rapide, et elle ne quitte pas la cour — d'où le plus petit
  // rayon d'errance du catalogue, et de loin.
  chicken: { roam: 0.18, family: 'fowl', strideM: 0.32, swingRad: 0.55, walkMS: 0.45, runMS: 1.6, bound: false },

  // Les cervidés bondissent : une foulée longue, deux battues, et le dos qui
  // travaille. C'est la seule allure à laquelle on les reconnaît en lisière.
  deer: { roam: 1.2, family: 'cervid', strideM: 1.6, swingRad: 0.46, walkMS: 1.2, runMS: 4.5, bound: true, runStrideM: 6 },
  doe: { roam: 1.2, family: 'cervid', strideM: 1.45, swingRad: 0.46, walkMS: 1.2, runMS: 4.2, bound: true, runStrideM: 5.5 },
  reindeer: { roam: 1.2, family: 'cervid', strideM: 1.7, swingRad: 0.44, walkMS: 1.2, runMS: 4.2, bound: true, runStrideM: 6 },
  boar: { roam: 0.9, family: 'boar', strideM: 1.0, swingRad: 0.42, walkMS: 0.9, runMS: 5.5, bound: false, gallop: true },

  // Les carnivores ne broutent pas : leur tête plonge pour flairer, moins bas
  // et bien moins longtemps. `faunaMotion` en tire des conduites différentes.
  fox: { roam: 1.1, family: 'fox', strideM: 0.8, swingRad: 0.58, walkMS: 1.0, runMS: 2.6, bound: true, runStrideM: 3.8 },
  wolf: { roam: 1.4, family: 'canid', strideM: 1.4, swingRad: 0.56, walkMS: 1.4, runMS: 1.8, bound: false, gallop: false},
  bear: { roam: 1.2, family: 'bear', strideM: 1.5, swingRad: 0.34, walkMS: 0.8, runMS: 0.8, bound: false, gallop: false},

  // Bêtes du bâti, pas du pré : rayon d'errance court, elles ne s'éloignent
  // pas de la maison. Chat et chien conservent un trot tranquille.
  // `postures` : chances de s'asseoir ou de se coucher à une halte assez
  // longue. Seules les bêtes dont le modèle déclare ses postures (`pose`) en ont.
  cat: { roam: 0.35, family: 'cat', strideM: 0.4, swingRad: 0.42, walkMS: 0.55, runMS: 1.1, bound: false, postures: { sit: 0.45, lie: 0.35 } },
  dog: { roam: 0.55, family: 'dog', strideM: 0.75, swingRad: 0.5, walkMS: 0.9, runMS: 1.6, bound: false, gallop: false, postures: { sit: 0.4, lie: 0.4 } },

  // `sit` est ici le repos sur une patte (voir `flamingo`).
  flamingo: { roam: 0.45, family: 'grazer', strideM: 0.9, swingRad: 0.4, walkMS: 0.6, runMS: 1.8, bound: false, postures: { sit: 0.5 } },
};

/**
 * Une espèce du catalogue : sa géométrie, l'angle de broutage et les hauteurs
 * de posture (`postureFloors`) qu'elle seule détermine.
 *
 * @returns {{geometry:Object, grazeRad:number, floors:Object}}
 */
export function createFaunaSpecies(THREE, name, colors = defaultTheme.fauna.colors) {
  const model = FAUNA_BUILDERS[name](colors);
  const geometry = model.toGeometry(THREE, `fauna-${name}`);
  // L'avance au galop des pattes droites, dans la case libre du genou.
  if (FAUNA_SPECIES[name].gallop) {
    const joint = geometry.attributes[JOINT_ATTRIBUTE];
    model.limbs.forEach((limb, i) => { if (limb === 2 || limb === 4) joint.setW(i, 0.55); });
  }
  return { geometry, grazeRad: grazeAngleFor(model), floors: postureFloors(geometry) };
}

/** Le catalogue entier, par espèce (`createFaunaSpecies`). */
export function createFaunaGeometries(THREE, colors = defaultTheme.fauna.colors) {
  const geometries = {};
  const grazeRad = {};
  const floors = {};
  for (const name of Object.keys(FAUNA_BUILDERS)) {
    const species = createFaunaSpecies(THREE, name, colors);
    geometries[name] = species.geometry;
    grazeRad[name] = species.grazeRad;
    floors[name] = species.floors;
  }
  return { geometries, grazeRad, floors };
}

/**
 * Le matériau du vivant : lambertien à couleurs de sommet, comme le mobilier,
 * plus deux choses que le mobilier n'a pas.
 *
 * ## L'articulation
 *
 * Chaque sommet tourne autour du pivot de son membre, d'un angle déduit de
 * `aMotion`. Position **et** normale : sans la seconde, une patte pliée
 * garde l'éclairage de la patte droite et le mouvement se voit à peine.
 *
 * ## La teinte d'instance, mais pas partout
 *
 * three multiplie `instanceColor` dans **toute** la couleur de sommet dès que
 * `setColorAt` a servi une fois. Ici c'est faux : une vache brune n'a pas de
 * sabots bruns, ni un cerf des bois fauves. la robe (`aPivot.w`) rétablit la couleur brute
 * là où la robe ne porte pas — les sommets de robe, eux, sont des gris que la
 * teinte transforme en couleur (voir `robe`).
 *
 * Un maillage sans `setColorAt` retomberait sur ces gris et rendrait des
 * bêtes en plâtre : `faunaLayer` teinte donc **toutes** ses instances, sans
 * exception.
 */
export function createFaunaMaterial(THREE) {
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    // Les volumes sont fermés et orientés : pas besoin des deux faces, et une
    // seule évite qu'une patte s'éclaire à travers le flanc.
    side: THREE.FrontSide,
  });
  material.name = 'fauna';
  const time = { value: 0 };
  material.userData = { ...material.userData, faunaTime: time };

  material.onBeforeCompile = (shader) => {
    shader.uniforms ??= {};
    shader.uniforms.uFaunaTime = time;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         // WebGL n'offre que seize attributs par sommet, dont huit pris par three
         // (position, normale, couleur, matrice d'instance, teinte). Les huit
         // de la faune sont donc tassés : aJoint et aShape changent de
         // sens selon le membre — voir animalKit.js.
         attribute vec4 ${PIVOT_ATTRIBUTE};
         attribute vec4 ${JOINT_ATTRIBUTE};
         attribute vec4 ${SHAPE_ATTRIBUTE};
         attribute vec4 ${SEAT_ATTRIBUTE};
         attribute vec4 ${MOTION_ATTRIBUTE};
         attribute vec4 ${POSE_ATTRIBUTE};
         attribute vec4 ${IDLE_ATTRIBUTE};
         #define faunaLimb mod(${PIVOT_ATTRIBUTE}.w, ${COAT_STEP.toFixed(1)})
         #define faunaCoat step(${(COAT_STEP - 0.5).toFixed(1)}, ${PIVOT_ATTRIBUTE}.w)
         #define faunaIsLeg (faunaLimb > 0.5 && faunaLimb < 4.5)
         // Le genou d'une patte ; ailleurs, aucun (l'articulation reste droite).
         #define faunaKnee vec4(0.0, ${JOINT_ATTRIBUTE}.xyz * (faunaIsLeg ? 1.0 : 0.0))
         // Une oreille suit la tête, dont le pivot est sur l'axe du corps.
         #define faunaHeadParent vec4(0.0, ${JOINT_ATTRIBUTE}.xy, faunaLimb > 6.5 ? 1.0 : 0.0)
         uniform float uFaunaTime;

         mat3 faunaRotX(float a) {
           float c = cos(a), s = sin(a);
           return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
         }
         mat3 faunaRotY(float a) {
           float c = cos(a), s = sin(a);
           return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
         }
         mat3 faunaRotZ(float a) {
           float c = cos(a), s = sin(a);
           return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
         }
         // Rotation d'axe quelconque (unitaire) : le balayage latéral d'une
         // queue se fait autour d'un axe perpendiculaire à sa direction, qui
         // n'est vertical que pour une queue portée à l'horizontale.
         mat3 faunaRotAxis(vec3 a, float ang) {
           float c = cos(ang), s = sin(ang), k = 1.0 - c;
           return mat3(
             c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
             a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
             a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k);
         }

         // Bascule du tronc assis ou couché, autour de l'assise (l'épaule).
         // Négative : le nez monte, la croupe descend.
         float faunaSeatTilt() {
           return ${POSE_ATTRIBUTE}.x * ${SEAT_ATTRIBUTE}.z + ${POSE_ATTRIBUTE}.y * ${SEAT_ATTRIBUTE}.w;
         }

         // La tête : broutage, hochement du pas, regard latéral, et la
         // bascule du tronc rattrapée — une bête assise garde le regard
         // horizontal, elle ne fixe pas le ciel.
         // part : 0 à la base de l'encolure, soudée au poitrail, 1 à la nuque.
         mat3 faunaHeadRotation(float part) {
           float nod = mix(0.1 * sin(${MOTION_ATTRIBUTE}.x * 2.0 + 0.6), -0.22 * sin(${MOTION_ATTRIBUTE}.x), ${MOTION_ATTRIBUTE}.w);
           float pitch = ${MOTION_ATTRIBUTE}.z + ${MOTION_ATTRIBUTE}.y * nod + faunaSeatTilt();
           return faunaRotY(${POSE_ATTRIBUTE}.z * part) * faunaRotX(pitch * part);
         }
         mat3 faunaKneeRotation() {
           float trot = (faunaLimb < 1.5 || faunaLimb > 3.5) ? 0.0 : PI;
           float leap = (faunaLimb > 2.5 ? PI : 0.0) + ${JOINT_ATTRIBUTE}.w;
           float phase = ${MOTION_ATTRIBUTE}.x + mix(trot, leap, ${MOTION_ATTRIBUTE}.w);
           float lift = max(0.0, sin(phase));
           float signBend = faunaLimb > 2.5 ? 1.0 : -1.0;
           float fold = ${POSE_ATTRIBUTE}.x * ${SHAPE_ATTRIBUTE}.y + ${POSE_ATTRIBUTE}.y * ${SHAPE_ATTRIBUTE}.w;
           return faunaRotX((signBend * lift * min(1.15, ${MOTION_ATTRIBUTE}.y * 1.4) + fold) * faunaKnee.w);
         }

         mat3 faunaJointRotation() {
           float phase = ${MOTION_ATTRIBUTE}.x;
           float swing = ${MOTION_ATTRIBUTE}.y;
           float bound = ${MOTION_ATTRIBUTE}.w;

           // Le tronc ne tourne pas : c'est lui le repère de tous les autres.
           if (faunaLimb < 0.5) return mat3(1.0);

           float pitch = 0.0;
           float roll = 0.0;

           if (faunaLimb < 4.5) {
             // Les diagonales vont ensemble : antérieure gauche avec
             // postérieure droite. C'est l'allure de tout quadrupède au pas,
             // et la seule qui ne se lise pas comme un jouet mécanique.
             float trot = (faunaLimb < 1.5 || faunaLimb > 3.5) ? 0.0 : PI;
             // Le bond, lui, apparie les trains et non les diagonales : les
             // deux antérieures partent ensemble, les deux postérieures
             // ensemble et à contretemps. C'est ce qui donne au chevreuil sa
             // course par battues plutôt qu'un trot accéléré.
             float leap = ((faunaLimb > 2.5) ? PI : 0.0) + ${JOINT_ATTRIBUTE}.w;
             // Le fondu se fait sur le déphasage lui-même : une bête qui
             // accélère passe continûment du trot au bond, elle ne saute pas
             // d'une allure à l'autre au franchissement d'un seuil.
             float opposed = mix(trot, leap, bound);
             // L'arrière-main pousse, l'avant-main porte : elle ouvre plus. Au
             // bond, la poussée du train arrière est franchement plus ample.
             float gain = (faunaLimb > 2.5) ? mix(1.15, 1.4, bound) : 1.0;
             pitch = swing * gain * sin(phase + opposed)
               + ${POSE_ATTRIBUTE}.x * ${SHAPE_ATTRIBUTE}.x + ${POSE_ATTRIBUTE}.y * ${SHAPE_ATTRIBUTE}.z;
           } else if (faunaLimb < 5.5) {
             // L'encolure : le rabattement voulu, plus le hochement du pas. Au
             // bond, l'encolure se redresse à chaque battue au lieu de hocher
             // deux fois par foulée — un cervidé court la tête haute.
             return faunaHeadRotation(${JOINT_ATTRIBUTE}.w);
           } else if (faunaLimb < 6.5) {
             // La queue. Plusieurs tronçons se courbent : chaque sommet tourne
             // d'autant plus qu'il est loin de la naissance (t), ce qui
             // donne une courbe et une vague qui court jusqu'au bout. D'un
             // seul tronçon, elle balaie d'un bloc — c'est le cas des queues
             // pendantes, qui battent les flancs plutôt qu'elles n'ondulent.
             float t = ${JOINT_ATTRIBUTE}.x;
             float walk = clamp(swing * 2.5, 0.0, 1.0) * (1.0 - bound);
             float rest = max(${POSE_ATTRIBUTE}.x, ${POSE_ATTRIBUTE}.y);
             // La queue balaie même à l'arrêt — c'est ce qui distingue une
             // bête au pré d'une statue de bête au pré. Au bond elle se lève
             // et cesse de battre : un chevreuil qui détale montre son miroir.
             float sweep = mix(0.16 * sin(uFaunaTime * 1.6 + phase * 0.8 + 1.7) + swing * 0.45 * sin(phase), 0.0, bound);
             float wave = ${JOINT_ATTRIBUTE}.w * (0.25 + 0.75 * t)
               * sin(uFaunaTime * 1.25 + ${IDLE_ATTRIBUTE}.x * 6.283 - t * 2.4)
               * (1.0 - 0.6 * rest) * (1.0 - bound);
             float flexible = step(0.0001, ${JOINT_ATTRIBUTE}.w);
             float side = mix(sweep, wave, flexible);
             // Au repos, la queue tombée s'enroule à plat autour des pattes :
             // autour de la verticale, après la tombée, pour rester au sol.
             float wrap = ${IDLE_ATTRIBUTE}.y * ${SHAPE_ATTRIBUTE}.w * t * rest;
             // Un angle positif relève une queue portée vers l'arrière : au pas
             // elle se lève et son bout s'enroule, au repos elle tombe au sol.
             pitch = mix(-swing * 0.3, -swing * 0.9, bound) * (1.0 - flexible)
               + ${SHAPE_ATTRIBUTE}.x * walk
               + ${SHAPE_ATTRIBUTE}.y * walk * t
               - ${SHAPE_ATTRIBUTE}.z * rest;
             return faunaRotY(wrap) * faunaRotX(pitch) * faunaRotAxis(vec3(0.0, ${JOINT_ATTRIBUTE}.y, ${JOINT_ATTRIBUTE}.z), side);
           } else {
             // Les oreilles : le seul mouvement visible d'une bête qui broute.
             // Couchées quand elle bondit, elles ne battent plus. De temps à
             // autre l'une d'elles tressaille, vite et seule.
             float flick = pow(max(0.0, sin(uFaunaTime * 0.9 + ${IDLE_ATTRIBUTE}.x * 17.0 + ${PIVOT_ATTRIBUTE}.x * 40.0)), 24.0);
             roll = (0.26 * sin(uFaunaTime * 2.1 + phase * 2.7 + 0.4) * (0.35 + swing) + 0.35 * flick * sin(uFaunaTime * 30.0))
               * (1.0 - 0.8 * bound);
             pitch = swing * 0.5 * bound;
           }
           return faunaRotZ(roll) * faunaRotX(pitch);
         }

         // La bascule du tronc, appliquée à tout le corps après les membres.
         mat3 faunaSeatRotation() {
           return faunaRotX(-faunaSeatTilt());
         }`
      )
      // La teinte d'instance ne porte que sur la robe. `color` est l'attribut
      // brut, encore intact à ce point du chunk.
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
         #ifdef USE_INSTANCING_COLOR
           vColor.xyz = mix(color.xyz, vColor.xyz, faunaCoat);
         #endif`
      )
      // Les deux greffes sont **autonomes** : chacune recalcule la rotation
      // plutôt que de partager une variable. C'est délibéré et ça vaut ses
      // quelques sinus par sommet — dans le shader du `MeshBasicMaterial`,
      // `<beginnormal_vertex>` est déjà enfermé dans un `#if`, et une
      // variable déclarée là ne serait pas en portée à `<begin_vertex>`. On
      // ne peut pas garantir que celui du lambertien ne le sera jamais, et
      // l'échec serait une erreur de compilation, pas un rendu approximatif.
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
         objectNormal = faunaJointRotation() * faunaKneeRotation() * objectNormal;
         if (faunaHeadParent.w > 0.5) objectNormal = faunaHeadRotation(1.0) * objectNormal;
         objectNormal = faunaSeatRotation() * objectNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         transformed = faunaKnee.xyz + faunaKneeRotation() * (transformed - faunaKnee.xyz);
         transformed = ${PIVOT_ATTRIBUTE}.xyz + faunaJointRotation() * (transformed - ${PIVOT_ATTRIBUTE}.xyz);
         if (faunaHeadParent.w > 0.5) transformed = faunaHeadParent.xyz + faunaHeadRotation(1.0) * (transformed - faunaHeadParent.xyz);
         vec3 faunaSeat = vec3(0.0, ${SEAT_ATTRIBUTE}.x, ${SEAT_ATTRIBUTE}.y);
         transformed = faunaSeat + faunaSeatRotation() * (transformed - faunaSeat);
         // Une queue posée au repos s'étale sur le sol plutôt que de le
         // traverser : ${POSE_ATTRIBUTE}.w est le sol dans le repère du modèle.
         if (faunaLimb > 5.5 && faunaLimb < 6.5) transformed.y = max(transformed.y, ${POSE_ATTRIBUTE}.w + 0.008);`
      );
  };
  material.customProgramCacheKey = () => 'fauna-posture-v3';

  return material;
}
