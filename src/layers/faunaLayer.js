/*
 * faunaLayer — les bêtes, et le peu de travail qu'elles coûtent par image.
 * ------------------------------------------------------------------------
 * Les animaux étaient du mobilier : posés une fois, immobiles jusqu'à la
 * reconstruction suivante, à deux cent cinquante mètres de là. Un pré en
 * était crédible sur une photo et faux dès qu'on s'arrêtait de pédaler.
 *
 * Cette couche les en sort. Elle est la sœur au sol de `lifeLayer` : même
 * principe — le peu qui doit vivre par image vit à part —, mais deux
 * différences qui décident de tout le reste.
 *
 * ## Elles sont ancrées au monde, les oiseaux non
 *
 * Un vol d'oiseaux suit l'observateur, et c'est assumé (voir `lifeLayer`) :
 * personne ne peut vérifier la position d'un oiseau. Une vache, si. Elle est
 * dans **ce** pré, elle y était au passage précédent, et elle y sera au
 * suivant. Son circuit est donc une fonction pure de sa position au sol
 * (`faunaMotion`), et le déterminisme spatial du projet tient.
 *
 * ## Elles sont articulées, les oiseaux non
 *
 * Un oiseau est deux triangles dont l'écartement suffit à faire un
 * battement. Une bête a quatre pattes, une encolure, une queue et des
 * oreilles, qui ne bougent ni ensemble ni dans le même sens.
 *
 * L'articulation ne peut pas être faite ici : un `InstancedMesh` partage une
 * géométrie, et un maillage par membre coûterait plus d'appels de dessin que
 * tout le mobilier réuni. Elle est donc **dans le shader** (voir `animalKit`
 * et `models/fauna`), et cette couche n'écrit par bête et par image que :
 *
 * - une matrice — position au sol, cap, taille ;
 * - quatre flottants — où en est la foulée, de combien elle ouvre, de combien
 *   l'encolure est rabattue, et si la bête trotte ou bondit.
 *
 * Ce qui coûte, dans une bête, ce n'est
 * pas de l'animer : c'est de la placer — et ça, `furnitureLayer` le fait une
 * fois tous les 250 mètres, avec le reste du décor.
 *
 * ## Le temps ne se replie pas
 *
 * `lifeLayer` ramène le sien dans une plage courte, parce que ses oiseaux
 * dérivent en fonction du temps absolu. Ici c'est interdit : la foulée se
 * déduit du **chemin parcouru**, qui croît avec le temps ; le replier ferait
 * sauter les pattes de toutes les bêtes en même temps. La précision d'un
 * flottant double reste très largement suffisante — à onze jours de marche
 * continue, l'erreur sur la phase est de l'ordre du milliardième de radian.
 *
 * ## Deux populations, et une seule mécanique de rendu
 *
 * Le décor pose des bêtes ; l'application, elle, peut en **déclencher** une
 * (voir `WorldComposer.crossFauna`) : une traversée devant l'observateur, au
 * moment où elle le décide. Cette bête-là n'est pas déterministe — c'est un
 * événement, pas un lieu —, et c'est la seule chose qui la distingue :
 *
 * - elle porte son propre instant d'origine (`t0`), parce qu'elle commence
 *   quand on la demande et non à l'origine des temps ;
 * - son circuit ne se referme pas, donc elle se fige à l'arrivée (`finish`) au
 *   lieu de revenir d'un bond à son point de départ ;
 * - elle survit aux reconstructions du décor, et n'est oubliée qu'une fois sa
 *   traversée jouée **et** l'observateur passé au large.
 *
 * Tout le reste — matrice, foulée, encolure — est écrit par le même code.
 *
 * Une bête du décor peut aussi réagir sans intervention de l'application :
 * une bête marquée `flee` (voir `furniture/domesticFauna.js`) s'échappe
 * quand l'observateur passe à portée (`_checkFlee`), sur le même mécanisme
 * de circuit ouvert qu'une traversée déclenchée.
 */

import { defaultTheme } from '../themes/default.js';
import { createFaunaSpecies, createFaunaMaterial, FAUNA_SPECIES, FAUNA_KINDS } from '../models/fauna/index.js';
import { IDLE_ATTRIBUTE, MOTION_ATTRIBUTE, MOTION_SIZE, POSE_ATTRIBUTE } from '../models/animalKit.js';
import { floorAt } from '../models/fauna/pose.js';
import { faunaStateAt, buildFleeCircuit, hashUnit } from './faunaMotion.js';

/**
 * Bêtes animées au plus, les plus proches d'abord.
 *
 * Ce n'est pas le nombre de bêtes du décor — `furnitureLayer` en pose
 * davantage sur les 700 mètres de sa bulle —, c'est le nombre de celles qui
 * bougent. Une bête écartée par ce plafond n'est pas invisible : elle est
 * hors de sa portée, donc à plus de trois cents mètres, où le mouvement ne se
 * lit plus de toute façon.
 */
export const FAUNA_ANIMATED_MAX = 240;

/** Enfoncement dans le sol, en mètres — même raison que pour le mobilier : un pied qui affleure flotte. */
export const FAUNA_SINK_M = 0.05;

/**
 * Plafond du rapport allure/pas, qui règle l'ouverture du balancier.
 *
 * Une bête au galop n'ouvre pas quatre fois plus qu'au pas : elle change
 * d'allure, ce qu'un seul balancier ne sait pas rendre. Le plafond garde le
 * mouvement lisible au lieu de faire des moulins.
 */
export const GAIT_MAX = 1.9;

/** Amplitude du balancement du corps au pas, en part de la foulée. */
export const BODY_BOB = 0.012;

/**
 * Part de l'allure vive à laquelle le bond est entier.
 *
 * Le bond n'est pas une autre façon de marcher : c'est ce que fait une bête
 * qui détale. En deçà, un cervidé va en diagonale comme tout le monde — et le
 * fondu entre les deux évite qu'une bête change d'allure d'une image à
 * l'autre en franchissant un seuil.
 */
export const BOUND_FULL = 0.6;

/**
 * Traversées déclenchées vivantes au plus.
 *
 * Une application qui en demande à chaque événement de jeu ne doit pas pouvoir
 * remplir le pré : au-delà, la plus ancienne cède la place.
 */
export const FAUNA_CROSSING_MAX = 8;

/**
 * Distance à laquelle une traversée déjà jouée est oubliée, en mètres.
 *
 * Une bête ne s'évapore pas sous les yeux de l'observateur : elle finit sa
 * course, s'arrête, et n'est retirée que lorsqu'il est passé assez loin. C'est
 * plus large que la portée d'animation, exprès — mieux vaut garder une bête
 * immobile de trop que la faire disparaître dans le champ de vision.
 */
export const CROSSING_FORGET_M = 300;

/**
 * Distance en deçà de laquelle une bête marquée `flee` (voir
 * `furniture/domesticFauna.js`) s'échappe à l'approche de l'observateur, en
 * mètres. Toutes les bêtes du décor n'y sont pas sujettes — seul un chat sur
 * trois l'est, tiré une fois pour toutes à la pose ; ici on ne fait
 * qu'appliquer la réaction à celles qui la portent.
 */
export const PET_FLEE_REACH_M = 13;

/** Une bête qui fuit se relève en ce temps, plutôt que d'un coup. */
export const POSE_FADE_S = 0.3;
/** Le regard au repos change de cible à ce rythme, en moyenne. */
export const LOOK_SPELL_S = 3.5;
/** Lacet maximal de la tête, de part et d'autre de l'axe du corps. */
export const LOOK_MAX_RAD = 1.1;
/** L'observateur attire le regard en deçà de cette distance… */
export const LOOK_REACH_M = 22;
/** …et le capte tout à fait en deçà de celle-ci. */
export const LOOK_FULL_M = 8;

export class FaunaLayer {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} [options.theme]
   */
  constructor({ THREE, scene, theme = defaultTheme }) {
    this.THREE = THREE;
    this.scene = scene;
    this.theme = theme;
    this.disposed = false;
    this.time = 0;

    this.group = new THREE.Group();
    this.group.name = 'fauna';
    scene.add(this.group);

    /** @type {Map<string, Object>} espèces déjà fabriquées (`createFaunaSpecies`). */
    this._species = new Map();
    this.material = createFaunaMaterial(THREE);
    this.depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.depthMaterial.onBeforeCompile = this.material.onBeforeCompile;
    this.depthMaterial.customProgramCacheKey = () => "fauna-posture-depth-v2";

    /** @type {Map<string, Object>} un `InstancedMesh` par espèce. */
    this.meshes = new Map();
    /** @type {Map<string, Object[]>} les bêtes retenues, par espèce. */
    this.animals = new Map();
    /** @type {Map<string, Float32Array>} le tampon d'animation, par espèce. */
    this.motions = new Map();
    /** @type {Map<string, Float32Array>} posture et regard (`aPose`), par espèce. */
    this.poses = new Map();
    /** @type {Map<string, Float32Array>} graine du repos (`aIdle`), par espèce. */
    this.idles = new Map();
    /** Dernière position connue de l'observateur, que les bêtes au repos regardent. */
    this.observer = null;
    /** @type {Object[]} les bêtes du décor retenues, avant regroupement. */
    this.decor = [];
    /** @type {Object[]} les traversées déclenchées par l'application. */
    this.crossings = [];

    /** Robes tirées une fois pour toutes, converties en linéaire. */
    this.coats = theme.fauna.coats;

    this.counts = { placed: 0, dropped: 0 };

    this._matrix = new THREE.Matrix4();
    this._position = new THREE.Vector3();
    this._quaternion = new THREE.Quaternion();
    this._scale = new THREE.Vector3();
    this._euler = new THREE.Euler();
    this._color = new THREE.Color();
  }

  /**
   * Retient les bêtes à animer : les plus proches de l'observateur, et pas
   * plus que le budget n'en porte.
   *
   * Le tri se fait sur l'**ancre** du circuit et non sur la position courante
   * de la bête : celle-ci change à chaque image, et un tri qui en dépend
   * réordonnerait les instances en permanence — c'est-à-dire ferait clignoter
   * les robes, qui sont écrites par index.
   *
   * @param {Array<Object>} list Bêtes publiées par `furnitureLayer`, chacune
   *        portant son espèce, son circuit et sa robe.
   * @param {{x:number,z:number}} here Position locale de l'observateur.
   */
  setAnimals(list, here) {
    if (this.disposed) return;
    const all = Array.isArray(list) ? list.slice() : [];
    all.sort(
      (a, b) =>
        Math.hypot(a.x - here.x, a.z - here.z) - Math.hypot(b.x - here.x, b.z - here.z)
    );

    const kept = all.slice(0, FAUNA_ANIMATED_MAX);
    this.counts.placed = kept.length;
    this.counts.dropped = all.length - kept.length;

    this.decor = kept;
    // Première pose immédiate : sans elle, les bêtes restent une image
    // empilées à l'origine de la scène, comme le faisaient les oiseaux.
    this._regroup();
  }

  /**
   * Déclenche la traversée d'une bête devant l'observateur.
   *
   * L'appelant fournit une bête déjà tracée — espèce, circuit, robe, taille —
   * exactement comme le mobilier en publie : cette couche ne connaît ni le
   * terrain ni les routes, et ce n'est pas ici qu'on décide où passe la
   * traversée (voir `WorldComposer.crossFauna`, qui a la bulle sous la main).
   *
   * La bête est jouée **depuis maintenant** : c'est la seule du décor dont
   * l'origine des temps ne soit pas celle du monde.
   *
   * @param {Object} animal `{ kind, x, z, circuit, tint, scale }`.
   * @returns {Object|null} La bête posée, ou `null` si l'espèce est inconnue.
   */
  addCrossing(animal) {
    if (this.disposed || !animal || !FAUNA_SPECIES[animal.kind] || !animal.circuit) return null;

    const crossing = { ...animal, t0: this.time };
    this.crossings.push(crossing);
    // La plus ancienne cède la place : une application qui en demande à chaque
    // événement ne doit pas pouvoir remplir le pré.
    while (this.crossings.length > FAUNA_CROSSING_MAX) this.crossings.shift();
    this._regroup();
    return crossing;
  }

  /** Retire une traversée avant son terme. @returns {boolean} vrai si retirée. */
  cancelCrossing(crossing) {
    const at = this.crossings.indexOf(crossing);
    if (at < 0) return false;
    this.crossings.splice(at, 1);
    this._regroup();
    return true;
  }

  /**
   * Range décor et traversées par espèce, et remet les maillages d'accord.
   *
   * Les traversées passent **après** le décor : leur rang décide de l'index
   * d'instance auquel `_sync` écrit la robe, et une bête déclenchée ne doit
   * pas décaler les autres à chaque fois qu'on en ajoute une.
   */
  _regroup() {
    const byKind = new Map();
    for (const kind of FAUNA_KINDS) byKind.set(kind, []);
    for (const animal of this.decor) {
      const bucket = byKind.get(animal.kind);
      // Une espèce inconnue est ignorée en silence plutôt que de faire
      // tomber la reconstruction du décor pour une bête.
      if (bucket) bucket.push(animal);
    }
    for (const crossing of this.crossings) byKind.get(crossing.kind)?.push(crossing);

    this.animals = byKind;
    for (const [kind, animals] of byKind) this._sync(kind, animals);
    this._writeFrame();
  }

  /**
   * Oublie les traversées jouées, une fois l'observateur passé au large.
   *
   * Les deux conditions comptent : une bête qui disparaît pendant sa course
   * est un raté visible, et une bête qui disparaît devant l'observateur l'est
   * tout autant. Sans position connue, on garde — mieux vaut une bête de trop
   * qu'une bête qui s'évapore.
   *
   * @returns {boolean} vrai si la population a changé.
   */
  _forgetCrossings(at) {
    if (this.crossings.length === 0) return false;
    const before = this.crossings.length;
    this.crossings = this.crossings.filter((crossing) => {
      const finish = crossing.circuit.finish;
      if (finish == null || this.time - crossing.t0 <= finish) return true;
      if (!at) return true;
      return Math.hypot(crossing.x - at.x, crossing.z - at.z) < CROSSING_FORGET_M;
    });
    return this.crossings.length !== before;
  }

  /** Une espèce, fabriquée à sa première bête : un lieu n'en montre que quelques-unes. */
  species(kind) {
    let species = this._species.get(kind);
    if (!species) this._species.set(kind, (species = createFaunaSpecies(this.THREE, kind, this.theme.fauna.colors)));
    return species;
  }

  /**
   * Ajuste le maillage d'une espèce à son effectif, et y écrit les robes.
   *
   * Les robes sont écrites ici et pas dans `advance` : elles ne changent pas
   * d'une image à l'autre, et `instanceColor` est un tampon qu'il faut
   * renvoyer au GPU à chaque écriture.
   */
  _sync(kind, animals) {
    const { THREE } = this;
    let mesh = this.meshes.get(kind);

    if (animals.length === 0) {
      if (mesh) mesh.count = 0;
      return;
    }

    if (!mesh || mesh.instanceMatrix.count < animals.length) {
      if (mesh) {
        this.group.remove(mesh);
        mesh.dispose?.();
      }
      const capacity = Math.ceil(animals.length * 1.3) + 4;
      const { geometry } = this.species(kind);
      mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
      mesh.name = `fauna-${kind}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = this.depthMaterial;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Les bêtes se déplacent entre deux reconstructions : une sphère
      // englobante calculée à la pose serait fausse dès la seconde suivante,
      // et une bête disparaîtrait au bord du champ de vision.
      mesh.frustumCulled = false;

      // Le tampon d'animation appartient à la géométrie, qui n'est portée que
      // par ce maillage-ci : le remplacer avec lui les garde d'accord.
      const motion = new Float32Array(capacity * MOTION_SIZE);
      geometry.setAttribute(MOTION_ATTRIBUTE, new THREE.InstancedBufferAttribute(motion, MOTION_SIZE));
      this.motions.set(kind, motion);
      const pose = new Float32Array(capacity * 4);
      geometry.setAttribute(POSE_ATTRIBUTE, new THREE.InstancedBufferAttribute(pose, 4));
      this.poses.set(kind, pose);
      const idle = new Float32Array(capacity * 4);
      geometry.setAttribute(IDLE_ATTRIBUTE, new THREE.InstancedBufferAttribute(idle, 4));
      this.idles.set(kind, idle);

      this.group.add(mesh);
      this.meshes.set(kind, mesh);
    }

    const idle = this.idles.get(kind);
    animals.forEach((animal, index) => {
      this._color.setRGB(animal.tint[0], animal.tint[1], animal.tint[2]);
      mesh.setColorAt(index, this._color);
      // Le tempérament du repos : la phase de la queue, le côté où elle se
      // range. Tiré du lieu, il ne change pas d'une reconstruction à l'autre.
      const seed = animal.circuit.seed;
      idle[index * 4] = seed;
      idle[index * 4 + 1] = hashUnit(seed, 7.1) < 0.5 ? -1 : 1;
    });
    mesh.geometry.getAttribute(IDLE_ATTRIBUTE).needsUpdate = true;
    mesh.count = animals.length;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /**
   * Avance l'animation d'une image.
   *
   * @param {number} delta Secondes écoulées.
   * @param {{x:number,z:number}} [at] Position de l'observateur. Sert à
   *        décider quand oublier une traversée déjà jouée, et quand une bête
   *        marquée `flee` s'échappe. Omise, ni l'un ni l'autre ne se produit :
   *        c'est le repli sûr.
   * @param {Function} [sampleY] `(x, z) => altitude`, nécessaire pour tracer
   *        la fuite d'une bête surprise (voir `_checkFlee`). Omis, aucune
   *        fuite ne se déclenche — le terrain n'est lisible que là où
   *        `worldComposer` a la bulle sous la main.
   * @param {Object} [frame] Repère local de la bulle, qui ancre les tirages de la fuite.
   */
  advance(delta, at = null, sampleY = null, frame = null) {
    if (this.disposed || !Number.isFinite(delta)) return;
    this.time += delta;
    if (at) this.observer = at;
    this._checkFlee(at, sampleY, frame);
    // Une population qui change remet aussi les maillages d'accord, et
    // `_regroup` écrit l'image : inutile de l'écrire deux fois.
    if (this._forgetCrossings(at)) this._regroup();
    else this._writeFrame();
  }

  /**
   * Fait fuir les bêtes marquées `flee` qui se trouvent à portée de
   * l'observateur.
   *
   * Chaque bête n'est jugée qu'une fois : `_fled` empêche de retracer une
   * fuite déjà en cours ou déjà jouée. La fuite remplace le circuit en place
   * par un aller simple à l'opposé de l'observateur (`buildFleeCircuit`), sur
   * le même mécanisme que la traversée déclenchée (`addCrossing`) — un
   * circuit ouvert qui se fige à l'arrivée plutôt que de reprendre le
   * pâturage en boucle.
   */
  _checkFlee(at, sampleY, frame) {
    if (!at || typeof sampleY !== 'function' || !frame) return;
    for (const animal of this.decor) {
      if (!animal.flee || animal._fled) continue;
      const dx = animal.x - at.x;
      const dz = animal.z - at.z;
      const dist = Math.hypot(dx, dz);
      if (dist > PET_FLEE_REACH_M) continue;

      const spec = FAUNA_SPECIES[animal.kind];
      if (!spec) continue;
      const away = dist > 1e-3 ? { x: dx / dist, z: dz / dist } : { x: 0, z: 1 };
      const circuit = buildFleeCircuit({
        frame,
        x: animal.x,
        z: animal.z,
        away,
        walkMS: spec.walkMS,
        runMS: spec.runMS,
        sampleY,
      });
      if (!circuit) continue;

      // Une bête assise se relève en partant, elle ne se redresse pas d'un coup.
      if (animal._pose && animal._pose.sit + animal._pose.lie > 0) {
        animal._fadeFrom = { ...animal._pose };
        animal._fadeAt = this.time;
      }
      animal.circuit = circuit;
      // La fuite a sa propre origine des temps, comme une traversée
      // déclenchée : elle commence maintenant, pas à l'origine du monde.
      animal.t0 = this.time;
      animal._fled = true;
    }
  }

  /** Écrit une image : une matrice et quatre flottants par bête. */
  _writeFrame() {
    const time = this.time;
    this.material.userData.faunaTime.value = time;

    for (const [kind, animals] of this.animals) {
      if (animals.length === 0) continue;
      const mesh = this.meshes.get(kind);
      const motion = this.motions.get(kind);
      if (!mesh || !motion) continue;

      const spec = FAUNA_SPECIES[kind];
      const { grazeRad: graze, floors } = this.species(kind);
      const poses = this.poses.get(kind);
      const standing = floors.sit[0];

      for (let i = 0; i < animals.length; i++) {
        const animal = animals[i];
        // Une traversée déclenchée commence quand on l'a demandée, et se fige
        // à l'arrivée : son circuit ne se referme pas, et le laisser courir
        // au-delà la ramènerait d'un bond à son point de départ.
        const elapsed = time - (animal.t0 || 0);
        const finish = animal.circuit.finish;
        const state = faunaStateAt(animal.circuit, finish == null ? elapsed : Math.min(elapsed, finish));

        // Ouverture du balancier : nulle à l'arrêt, pleine au pas, un peu
        // plus au galop. C'est le même nombre qui dit « elle est immobile ».
        const gait = Math.min(GAIT_MAX, state.speed / Math.max(0.05, spec.walkMS));
        const swing = spec.swingRad * gait;
        const bound = boundMix(state.speed, spec);
        // La foulée suit le chemin réellement parcouru, jamais le temps : une
        // bête qui ralentit ralentit ses pattes, et rien ne patine.
        const phase = (state.distance / faunaStride(spec, animal.circuit.speed)) * Math.PI * 2;
        const pose = faunaBodyPose(phase, gait, bound, spec.strideM * (spec.gallop ? 0.6 : 1));

        let { sit, lie } = state.posture;
        if (animal._fadeFrom) {
          const left = 1 - (time - animal._fadeAt) / POSE_FADE_S;
          if (left <= 0) animal._fadeFrom = null;
          else {
            sit = Math.max(sit, animal._fadeFrom.sit * left);
            lie = Math.max(lie, animal._fadeFrom.lie * left);
          }
        }
        animal._pose = { sit, lie };
        // Le corps plié descend jusqu'à ce que son point le plus bas touche
        // le sol, comme debout : la table vient du même pliage que le shader.
        const floor = lie > sit ? floorAt(floors.lie, lie) : floorAt(floors.sit, sit);
        const drop = floor - standing;
        const lift = pose.lift - drop;
        this._position.set(state.x, state.y + lift * animal.scale - FAUNA_SINK_M, state.z);
        this._euler.set(pose.pitch, state.heading, 0, 'YXZ');
        this._quaternion.setFromEuler(this._euler);
        this._scale.setScalar(animal.scale);
        this._matrix.compose(this._position, this._quaternion, this._scale);
        mesh.setMatrixAt(i, this._matrix);

        const slot = i * MOTION_SIZE;
        motion[slot] = phase;
        motion[slot + 1] = swing;
        motion[slot + 2] = state.head * graze;
        motion[slot + 3] = bound;

        const look = this._lookAt(animal, state, time) * state.look * (1 - state.head);
        poses[i * 4] = sit;
        poses[i * 4 + 1] = lie;
        poses[i * 4 + 2] = look;
        // Le sol en repère du modèle : la queue posée s'y arrête.
        poses[i * 4 + 3] = FAUNA_SINK_M / animal.scale - lift;
      }
      mesh.geometry.getAttribute(POSE_ATTRIBUTE).needsUpdate = true;

      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.getAttribute(MOTION_ATTRIBUTE).needsUpdate = true;
    }
  }

  /**
   * Où regarde une bête au repos, en lacet de la tête par rapport au corps.
   *
   * L'observateur proche attire le regard ; sinon la bête jette un coup d'œil
   * de temps en temps, d'un côté ou de l'autre, tiré au fil du temps et du lieu.
   */
  _lookAt(animal, state, time) {
    const seed = hashUnit(animal.circuit.seed, 1.7);
    const u = time / LOOK_SPELL_S + seed * 5;
    const index = Math.floor(u);
    const into = u - index;
    const target = (i) => {
      const h = hashUnit(seed + i * 0.618, i);
      return h < 0.35 ? 0 : (h * 2 - 1.35) * LOOK_MAX_RAD;
    };
    const from = target(index - 1);
    const to = target(index);
    const k = Math.min(1, into / 0.2);
    let yaw = from + (to - from) * k * k * (3 - 2 * k);

    const at = this.observer;
    if (at) {
      const dx = at.x - state.x;
      const dz = at.z - state.z;
      const dist = Math.hypot(dx, dz);
      if (dist < LOOK_REACH_M) {
        let rel = Math.atan2(dx, dz) - state.heading;
        rel = Math.atan2(Math.sin(rel), Math.cos(rel));
        const toward = Math.max(-LOOK_MAX_RAD, Math.min(LOOK_MAX_RAD, rel));
        const near = Math.min(1, (LOOK_REACH_M - dist) / (LOOK_REACH_M - LOOK_FULL_M));
        const w = near * near * (3 - 2 * near);
        yaw += (toward - yaw) * w;
      }
    }
    return yaw;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const mesh of this.meshes.values()) {
      this.group.remove(mesh);
      mesh.dispose?.();
    }
    this.meshes.clear();
    this.animals.clear();
    this.motions.clear();
    this.poses.clear();
    this.idles.clear();
    this.decor = [];
    this.crossings = [];
    for (const { geometry } of this._species.values()) geometry.dispose();
    this.material.dispose();
    this.depthMaterial.dispose();
    this.scene.remove(this.group);
  }
}

/** Fondu du trot vers l'allure de course (bond ou galop), selon la vitesse. */
export function boundMix(speed, spec) {
  if (!spec?.bound && !spec?.gallop) return 0;
  const from = spec.walkMS;
  const to = Math.max(from + 0.1, spec.runMS * BOUND_FULL);
  return Math.max(0, Math.min(1, (speed - from) / (to - from)));
}

/** Battue au sol puis trajectoire parabolique ; aucune plongée sous le sol. */
export function faunaBodyPose(phase, gait, bound, strideM) {
  const cycle = ((phase / (2 * Math.PI)) % 1 + 1) % 1;
  const flight = Math.max(0, Math.min(1, (cycle - 0.1) / 0.8));
  const arc = 4 * flight * (1 - flight);
  const walk = BODY_BOB * strideM * gait * (1 - Math.cos(phase * 2));
  const leap = strideM * 0.19 * Math.min(gait, 1.5) * arc;
  return {
    lift: walk * (1 - bound) + leap * bound,
    pitch: -0.08 * Math.sin(phase) * bound,
  };
}

/** Une longueur fixe pour le circuit évite un saut de phase aux haltes. */
export function faunaStride(spec, speed = spec.walkMS) {
  const running = boundMix(speed, spec);
  return spec.strideM + ((spec.runStrideM ?? spec.strideM) - spec.strideM) * running;
}
