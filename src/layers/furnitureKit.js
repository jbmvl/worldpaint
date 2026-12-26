/*
 * furnitureKit — le mobilier, modelé en code. Un catalogue de petits
 * volumes : lampadaire, poteau, pylône, antenne relais, éolienne, phare,
 * panneau, borne, abribus, botte de foin, fontaine, lavoir, grange, silo,
 * hangar, serre, moulin, château d'eau, bosquet, feu tricolore, les édifices
 * urbains (église, commerce, monument, château, stade…), et le fil à linge
 * qui dit qu'une ferme est habitée.
 *
 * **Les animaux n'y sont plus** : ils vivent dans `src/models/fauna/`, parce
 * qu'ils ne sont plus du mobilier. Une botte de foin est posée une fois et ne
 * bouge plus ; une vache broute, marche et traverse. Le catalogue qu'on
 * instancie sans y penser et celui qu'on anime par image n'ont plus la même
 * géométrie ni le même matériau — voir `faunaLayer`.
 *
 * Pas de modèles importés : l'instanciation demande une géométrie unique
 * partagée, et un lot de glTF doublerait le coût d'entrée d'un décor qui se
 * construit en entier à la volée. Ce qui doit être détaillé l'est en code,
 * dans son propre fichier (`models/radioMast.js` pour le relais).
 *
 * Les primitives d'assemblage sont dans `src/models/kit.js` ; ce module les
 * réexporte pour ne pas casser ce qui les importait d'ici.
 *
 * Repère de chaque objet : origine au pied, +Y vers le haut, +Z vers
 * l'avant, mètres réels.
 */

import { srgb } from '../core/color.js';
import { MARKET_CHALET_ITEMS } from './furniture/catalog.js';
import { defaultTheme } from '../themes/default.js';
import { Kit, polygonPoints, ROTOR_SPIN_ATTRIBUTE } from '../models/kit.js';
import { radioMast } from '../models/radioMast.js';
import { snowman, christmasTree, christmasTreeLights, lampOrnament, lampOrnamentLights } from '../models/winterProps.js';
import { treePrototype } from '../models/treeKit.js';
import { createFarSink, installFarSink, FAR_SINK_ATTRIBUTE } from '../materials/farSink.js';
import { installGroundGrain, GROUND_GRAIN_ATTRIBUTE, createWindUniforms, installFoliageWind, installFoliageLighting } from '../materials/foliageMaterial.js';

export { Kit, polygonPoints, ROTOR_SPIN_ATTRIBUTE };

/** Nuancier de repli : appeler une pièce du catalogue sans thème reste légal. */
const DEFAULT_COLORS = defaultTheme.furniture.colors;

/**
 * Hauteur du moyeu de l'éolienne, en mètres — aussi le pivot de rotation des
 * pales (voir `createFurnitureRotorMaterial`). Exportée pour que les deux
 * restent d'accord sans qu'on recopie la valeur.
 */
export const WIND_TURBINE_HUB_M = 78;

/** Pied de la balise, sur le toit de la nacelle : elle ne suit pas le rotor. */
export const WIND_TURBINE_BEACON = { x: 0, y: WIND_TURBINE_HUB_M + 1.5, z: 3 };

/** Hauteur de la tour du phare, et du cœur de sa lanterne — où `lighthouseLight` accroche le feu. */
const LIGHTHOUSE_TOWER_M = 20;
export const LIGHTHOUSE_LANTERN_M = LIGHTHOUSE_TOWER_M + 1.55;

/**
 * Gabarit authentique de la serre — la longueur que porte la géométrie avant
 * mise à l'échelle. `furniture/parcels.js` étire l'instance jusqu'à
 * la longueur réelle de la parcelle (`scaleZ = longueur voulue / cette cote`)
 * : les deux doivent rester d'accord sur ce que vaut « 1 » sans qu'on
 * recopie la valeur.
 */
export const GREENHOUSE_BASE_LENGTH_M = 14;

/**
 * Largeur libre du portail de cimetière, entre piliers, en mètres. Exportée
 * pour que `cemeteryGate` (la forme) et `furnitureLayer` (la brèche qu'il
 * perce dans le mur d'enceinte) s'accordent sans recopier la cote.
 */
export const CEMETERY_GATE_SPAN_M = 3;


/**
 * Géométrie de la crosse d'un lampadaire : fût droit, puis quart de cercle.
 * `sweep` est la part du quart de tour réellement parcourue — à 1, la crosse
 * finirait rigoureusement horizontale, ce qu'aucun mât ne fait.
 */
export const LAMP_ARC = { shaft: 7.2, radius: 1.35, sweep: 0.92, lantern: 0.3 };

/** Verre de la lanterne du lampadaire de style : pied, hauteur, rayons bas et haut. */
const LAMP_CLASSIC_LANTERN = { glassY: 3.72, glassH: 0.5, glassBottom: 0.14, glassTop: 0.23 };

/**
 * Le verre de chaque lampadaire, seul : posé par la forme du catalogue, et
 * repris tel quel par la surcouche qui l'allume la nuit
 * (`createLampGlassGeometries`) — mêmes sommets, donc même profondeur.
 */
const LAMP_GLASS = {
  streetLamp(k, color) {
    const head = lampArcAt(1);
    k.box({ width: 0.31, height: 0.05, depth: 0.7, y: head.y - 0.16, z: head.z + LAMP_ARC.lantern, tilt: 0.14, color });
  },
  streetLampClassic(k, color) {
    const { glassY, glassH, glassBottom, glassTop } = LAMP_CLASSIC_LANTERN;
    k.cylinder({ radiusBottom: glassBottom, radiusTop: glassTop, height: glassH, y: glassY, radial: 6, color });
  },
  streetLampLed(k, color) {
    const head = lampArcAt(1);
    k.box({ width: 0.26, height: 0.025, depth: 0.5, y: head.y - 0.11, z: head.z + LAMP_ARC.lantern, color });
  },
  christmasTree: christmasTreeLights,
  lampOrnament: lampOrnamentLights,
  ...Object.fromEntries(MARKET_CHALET_ITEMS.map((name) => [name, (k, color) => marketGarland(k, color)])),
};

/** Gabarit du chalet de marché (m) : emprise, hauteur sous égout, et pas des ampoules de la guirlande. */
export const MARKET_CHALET = { widthM: 3, depthM: 2, eaveM: 2.25, overhangM: 0.35, bulbEveryM: 0.42 };

/** Guirlande : des ampoules qui pendent en festons le long de l'égout avant et des deux égouts latéraux. */
function marketGarland(k, color) {
  const { widthM, depthM, eaveM, overhangM, bulbEveryM } = MARKET_CHALET;
  const hw = widthM / 2 + overhangM - 0.05;
  const hd = depthM / 2 + overhangM - 0.05;
  const bulb = (x, z, i, n) => {
    const sag = Math.sin((i / n) * Math.PI) * 0.1;
    k.box({ width: 0.1, height: 0.1, depth: 0.1, x, z, y: eaveM - 0.14 - sag, color });
  };
  const nFront = Math.round((2 * hw) / bulbEveryM);
  for (let i = 0; i <= nFront; i++) bulb(-hw + (i / nFront) * 2 * hw, hd, i, nFront);
  const nSide = Math.round(hd / bulbEveryM) + 1;
  for (const x of [-hw, hw]) for (let i = 1; i <= nSide; i++) bulb(x, hd - (i / nSide) * hd, i - 1, nSide * 2);
}

/** Hauteur du cœur de cette lanterne, au-dessus du pied du mât. */
export const LAMP_CLASSIC_HEAD_M = LAMP_CLASSIC_LANTERN.glassY + LAMP_CLASSIC_LANTERN.glassH / 2;

/**
 * Point de la crosse au paramètre `t` ∈ [0, 1], dans le plan (y, z).
 * Fonction pure : c'est elle qui garantit que les tronçons se touchent et que
 * la tête est là où la couche de mobilier croit qu'elle est.
 */
export function lampArcAt(t) {
  const angle = t * (Math.PI / 2) * LAMP_ARC.sweep;
  return {
    y: LAMP_ARC.shaft + Math.sin(angle) * LAMP_ARC.radius,
    z: (1 - Math.cos(angle)) * LAMP_ARC.radius,
  };
}

/**
 * Chalet de marché de Noël, 3 × 2 m, façade ouverte vers +z : comptoir, volet
 * relevé en auvent de toile, toit à deux pans débordant, étal et guirlande.
 * `tone` choisit la paire bois / toit (`chaletWood*`, `chaletRoof*`).
 */
function marketChaletKit(C, tone) {
  const { widthM: w, depthM: d, eaveM, overhangM } = MARKET_CHALET;
  const wood = C[`chaletWood${tone}`];
  const roof = C[`chaletRoof${tone}`];
  const k = new Kit(C);
  k.box({ width: w, height: 0.12, depth: d, color: C.woodPale });
  k.box({ width: w, height: eaveM - 0.12, depth: 0.1, y: 0.12, z: -d / 2 + 0.05, color: wood });
  for (const x of [-1, 1]) {
    k.box({ width: 0.1, height: eaveM - 0.12, depth: d - 0.1, y: 0.12, x: x * (w / 2 - 0.05), z: -0.05, color: wood });
    k.box({ width: 0.12, height: eaveM - 0.12, depth: 0.12, y: 0.12, x: x * (w / 2 - 0.06), z: d / 2 - 0.06, color: C.chaletWoodC });
  }
  k.box({ width: w, height: 0.9, depth: 0.4, y: 0.12, z: d / 2 - 0.2, color: wood });
  k.box({ width: w + 0.1, height: 0.06, depth: 0.62, y: 1.02, z: d / 2 - 0.1, color: C.woodPale });
  k.box({ width: w - 0.4, height: 0.05, depth: 0.35, y: 1.15, z: -0.7, color: C.woodPale });
  k.gableRoof({ width: w, depth: d, height: 0.75, overhang: overhangM, y: eaveM, color: roof, gableColor: wood });
  k.box({ width: w + overhangM * 2, height: 0.1, depth: 0.05, y: eaveM - 0.1, z: d / 2 + overhangM, color: C.chaletWoodC });
  k.box({ width: w - 0.2, height: 0.05, depth: 0.9, y: 1.95, z: d / 2 + 0.45, tilt: 0.35, color: C.chaletCloth });
  for (const x of [-1.25, 1.25]) k.box({ width: 0.05, height: 0.8, depth: 0.05, y: 1.05, x, z: d / 2 + 0.8, color: C.woodPale });
  const goods = [C.bloomRed, C.hay, C.white, C.pumpkin, C.bloomYellow, C.brick];
  goods.forEach((color, i) => {
    k.box({ width: 0.3, height: 0.14 + (i % 3) * 0.05, depth: 0.22, y: 1.08, x: -1.2 + i * 0.48, z: d / 2 - 0.1, yaw: (i % 2) * 0.3, color });
  });
  k.box({ width: 1.1, height: 0.32, depth: 0.04, y: 1.62, z: d / 2 - 0.05, color: C.chaletCloth });
  marketGarland(k, C.garland);
  return k;
}

/**
 * Le catalogue. Chaque entrée bâtit un `Kit` ; l'appelant le convertit une
 * seule fois en géométrie partagée par toutes les instances.
 *
 * L'ordre suit celui de la scène : ce qui borde la route, puis ce qui occupe
 * les champs, puis ce qui tient l'horizon.
 */
/**
 * Rosette d'agave : trois couronnes de feuilles épaisses creusées en
 * gouttière, dressées au cœur, étalées et retombantes au bord, deux feuilles
 * mortes couchées dessous.
 */
function agaveRosette(k, C) {
  const leaf = (azimuth, elevation, droop, length, width, color) => {
    const stations = [0, 0.5, 1];
    const pts = [];
    let p = [Math.cos(azimuth) * 0.08, 0.05, Math.sin(azimuth) * 0.08];
    for (let s = 0; s < stations.length; s++) {
      const e = elevation - droop * stations[s];
      const d = [Math.cos(e) * Math.cos(azimuth), Math.sin(e), Math.cos(e) * Math.sin(azimuth)];
      const side = [-Math.sin(azimuth), 0, Math.cos(azimuth)];
      const up = [-Math.sin(e) * Math.cos(azimuth), Math.cos(e), -Math.sin(e) * Math.sin(azimuth)];
      if (s > 0) p = [p[0] + d[0] * length / 2, p[1] + d[1] * length / 2, p[2] + d[2] * length / 2];
      const w = width * (s === 0 ? 1 : s === 1 ? 0.85 : 0.04) / 2;
      const at = (a, b) => [p[0] + side[0] * a + up[0] * b, p[1] + side[1] * a + up[1] * b, p[2] + side[2] * a + up[2] * b];
      pts.push({ l: at(-w, 0), r: at(w, 0), rib: at(0, -w * 0.35), keel: at(0, -w * 0.7) });
    }
    // Normales penchées vers le dehors et le haut, comme un feuillage : la
    // rosette s'éclaire en masse au lieu de virer au noir à contre-jour.
    const soften = () => {
      const n = k.normals;
      for (let i = n.length - 18; i < n.length; i += 3) {
        const x = n[i] * 0.35 + Math.cos(azimuth) * 0.46, y = n[i + 1] * 0.35 + 0.46, z = n[i + 2] * 0.35 + Math.sin(azimuth) * 0.46;
        const l = Math.hypot(x, y, z) || 1;
        n[i] = x / l; n[i + 1] = y / l; n[i + 2] = z / l;
      }
    };
    for (let s = 0; s < 2; s++) {
      const a = pts[s], b = pts[s + 1];
      k.quad(a.rib, b.rib, b.l, a.l, color); soften();
      k.quad(a.r, b.r, b.rib, a.rib, color); soften();
      k.quad(a.keel, b.keel, b.r, a.r, C.agaveLeafUnder); soften();
      k.quad(a.l, b.l, b.keel, a.keel, C.agaveLeafUnder); soften();
    }
  };
  const rings = [
    { count: 5, elevation: 1.25, droop: 0.1, length: 0.8, width: 0.24, turn: 0.3 },
    { count: 7, elevation: 0.8, droop: 0.35, length: 1.1, width: 0.3, turn: 0 },
    { count: 8, elevation: 0.35, droop: 0.55, length: 1.15, width: 0.32, turn: 0.35 },
  ];
  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const azimuth = ring.turn + (i / ring.count) * Math.PI * 2 + ((i * 7) % 3) * 0.08;
      leaf(azimuth, ring.elevation, ring.droop, ring.length * (0.92 + ((i * 5) % 4) * 0.04), ring.width, C.agaveLeaf);
    }
  }
  leaf(0.9, -0.05, 0.1, 1.0, 0.28, C.agaveDry);
  leaf(3.6, -0.08, 0.05, 0.9, 0.28, C.agaveDry);
}

/** Cylindre tendu d'un point vers un angle (écart à la verticale, azimut), de cette longueur. */
function stemTo(k, from, lean, azimuth, length, radius, color) {
  k.cylinder({ radiusBottom: radius, radiusTop: radius * 0.75, height: length, radial: 5, cap: false, color, x: from[0], y: from[1], z: from[2], tilt: lean, yaw: Math.PI / 2 - azimuth });
  const h = Math.sin(lean) * length;
  return [from[0] + Math.cos(azimuth) * h, from[1] + Math.cos(lean) * length, from[2] + Math.sin(azimuth) * h];
}

export const FURNITURE_BUILDERS = {
  /**
   * Lampadaire routier : mât droit, crosse cintrée, lanterne inclinée.
   *
   * ## La crosse
   *
   * Elle était faite de trois tronçons posés à des cotes choisies à la main, et
   * ils ne se touchaient pas : le deuxième repartait quarante centimètres sous
   * le bout du premier, et la lanterne flottait à côté du troisième. Vue d'en
   * dessous — c'est-à-dire depuis la selle, le seul point de vue qui existe —
   * la crosse ressemblait à trois bâtons jetés en l'air.
   *
   * Elle est donc maintenant **échantillonnée sur un quart de cercle** : chaque
   * tronçon part exactement du bout du précédent (`strutYZ`), et la lanterne se
   * pose au dernier point calculé. `LAMP_ARC` fixe la géométrie, et
   * `LAMP_HEAD_HEIGHT_M` / `LAMP_HEAD_REACH_M` en découlent — la couche de
   * mobilier y accroche le halo et la nappe de lumière au sol.
   */
  streetLamp(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.26, radiusTop: 0.2, height: 0.4, radial: 8, color: C.steelDark });
    k.cylinder({ radiusBottom: 0.15, radiusTop: 0.085, height: LAMP_ARC.shaft, radial: 8, color: C.steel });

    const steps = 5;
    for (let i = 0; i < steps; i++) {
      k.strutYZ({
        from: lampArcAt(i / steps),
        to: lampArcAt((i + 1) / steps),
        width: 0.095,
        color: C.steel,
      });
    }

    // Lanterne : un capot sombre et une vasque claire dessous, penchés vers la
    // chaussée. C'est la vasque qu'on voit d'en bas, et elle doit être claire.
    const head = lampArcAt(1);
    const z = head.z + LAMP_ARC.lantern;
    k.box({ width: 0.36, height: 0.14, depth: 0.82, y: head.y - 0.07, z, tilt: 0.14, color: C.steelDark });
    LAMP_GLASS.streetLamp(k, C.lamp);
    return k;
  },

  /**
   * Lampadaire de style : lanterne à pans sur une colonne en fonte, sans
   * crosse — la tête est au-dessus du pied (`LAMP_CLASSIC_HEAD_M`). Socle
   * évasé, fût fin, verre qui s'ouvre vers le haut, chapeau en pagode.
   */
  streetLampClassic(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const iron = C.black;
    k.cylinder({ radiusBottom: 0.27, radiusTop: 0.24, height: 0.1, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.22, radiusTop: 0.1, height: 0.55, y: 0.1, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.12, radiusTop: 0.12, height: 0.05, y: 0.65, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.08, radiusTop: 0.06, height: 2.8, y: 0.7, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.1, radiusTop: 0.1, height: 0.06, y: 3.5, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.13, height: 0.12, y: 3.56, radial: 6, color: iron });

    const { glassY, glassH, glassBottom, glassTop } = LAMP_CLASSIC_LANTERN;
    k.cylinder({ radiusBottom: glassBottom + 0.015, radiusTop: glassBottom + 0.015, height: 0.04, y: glassY - 0.04, radial: 6, color: iron });
    LAMP_GLASS.streetLampClassic(k, C.lampWarm);
    // Montants aux arêtes du verre : sans eux, la lanterne se lit comme un
    // cône lumineux et non comme une cage vitrée.
    const lean = Math.atan2(glassTop - glassBottom, glassH);
    for (let i = 0; i < 6; i++) {
      const yaw = Math.PI / 2 - (i / 6) * Math.PI * 2;
      const r = glassBottom + 0.008;
      k.box({ width: 0.025, height: glassH / Math.cos(lean), depth: 0.025,
        x: Math.sin(yaw) * r, y: glassY, z: Math.cos(yaw) * r, tilt: lean, yaw, color: iron });
    }
    const roofY = glassY + glassH;
    k.cylinder({ radiusBottom: glassTop + 0.03, radiusTop: glassTop + 0.03, height: 0.04, y: roofY, radial: 6, color: iron });
    k.cylinder({ radiusBottom: glassTop + 0.05, radiusTop: 0.05, height: 0.22, y: roofY + 0.04, radial: 6, color: iron });
    k.cylinder({ radiusBottom: 0.025, radiusTop: 0.02, height: 0.12, y: roofY + 0.26, radial: 6, color: iron });
    k.cylinder({ radiusBottom: 0.045, radiusTop: 0, height: 0.08, y: roofY + 0.38, radial: 6, color: iron });
    return k;
  },

  /**
   * Lampadaire LED de zone d'activité : fût plus fin, tête plate et nue —
   * ni vasque ni collerette. Même crosse que `streetLamp`.
   */
  streetLampLed(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.19, radiusTop: 0.14, height: 0.3, radial: 6, color: C.galvanised });
    k.cylinder({ radiusBottom: 0.1, radiusTop: 0.055, height: LAMP_ARC.shaft - 0.3, y: 0.3, radial: 6, color: C.galvanised });

    const steps = 4;
    for (let i = 0; i < steps; i++) {
      k.strutYZ({ from: lampArcAt(i / steps), to: lampArcAt((i + 1) / steps), width: 0.055, color: C.galvanised });
    }

    // Tête géométrique : un bandeau sombre au-dessus d'une réglette froide, à
    // plat — la LED n'a pas besoin de vasque pour diffuser.
    const head = lampArcAt(1);
    const z = head.z + LAMP_ARC.lantern;
    k.box({ width: 0.34, height: 0.1, depth: 0.62, y: head.y - 0.03, z, color: C.steelDark });
    LAMP_GLASS.streetLampLed(k, C.lampLed);
    return k;
  },

  /** Poteau électrique en bois, une traverse et ses isolateurs. */
  utilityPole(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.17, radiusTop: 0.12, height: 9, radial: 6, color: C.wood });
    k.box({ width: 2.2, height: 0.12, depth: 0.14, y: 8.35, color: C.wood });
    for (const side of [-1, 1]) {
      k.box({ width: 0.045, height: Math.hypot(0.7, 0.7), depth: 0.045,
        y: 7.7, z: 0.11, roll: -side * Math.PI / 4, color: C.steelDark });
    }
    k.cylinder({ radiusBottom: 0.174, radiusTop: 0.164, height: 0.4, radial: 6, y: 0.25, color: C.bark });
    for (const x of [-0.95, 0, 0.95]) {
      k.cylinder({ radiusBottom: 0.04, radiusTop: 0.04, height: 0.3, radial: 5, x, y: 8.45, color: C.steelDark });
      for (const y of [8.51, 8.62]) {
        k.cylinder({ radiusBottom: 0.085, radiusTop: 0.06, height: 0.07, radial: 6, x, y, color: C.white });
      }
    }
    return k;
  },

  /**
   * Pylône de ligne haute tension : quatre montants qui se resserrent, une
   * taille, deux consoles. Le treillis n'est pas modelé maille par maille —
   * à huit cents mètres il ne resterait qu'un gris moyen ; les diagonales, si.
   */
  pylon(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const height = 42;
    const spread = (t) => 3.6 - t * 2.4; // demi-emprise au fil de la montée

    const legs = 5;
    for (let s = 0; s < legs; s++) {
      const t0 = s / legs;
      const t1 = (s + 1) / legs;
      const y0 = t0 * height * 0.78;
      const y1 = t1 * height * 0.78;
      const r0 = spread(t0);
      const r1 = spread(t1);

      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const dx = (r1 - r0) * sx;
        const dz = (r1 - r0) * sz;
        const run = Math.hypot(dx, y1 - y0, dz);
        k.box({
          width: 0.22,
          height: run,
          depth: 0.22,
          x: r0 * sx + dx / 2,
          y: y0,
          z: r0 * sz + dz / 2,
          tilt: Math.atan2(dz, y1 - y0),
          roll: -Math.atan2(dx, y1 - y0),
          color: C.steelDark,
        });
      }
      // Une diagonale par étage : c'est elle qui fait lire « treillis ».
      k.box({
        width: r0 * 2.2,
        height: 0.14,
        depth: 0.14,
        y: y0 + (y1 - y0) / 2,
        z: -r0,
        roll: Math.atan2(y1 - y0, r0 * 2.2),
        color: C.steelDark,
      });
    }

    // Fût supérieur et consoles porteuses.
    k.box({ width: 1.6, height: height * 0.24, depth: 1.6, y: height * 0.78, color: C.steelDark });
    for (const [y, span] of [[height * 0.8, 9], [height * 0.93, 7]]) {
      k.box({ width: span, height: 0.2, depth: 0.2, y, color: C.steelDark });
      for (const x of [-span / 2, 0, span / 2]) {
        k.cylinder({ radiusBottom: 0.1, radiusTop: 0.1, height: 0.9, radial: 4, x, y: y - 0.9, color: C.slate });
      }
    }
    return k;
  },

  radioMast,

  /**
   * Éolienne : tour effilée, nacelle, trois pales.
   *
   * Les pales portent `spin: 1` : c'est le flag que `createFurnitureRotorMaterial`
   * lit pour les faire tourner autour du moyeu, en `(0, WIND_TURBINE_HUB_M)`
   * dans le repère local — voir l'en-tête de ce module pour le pourquoi du
   * pivot. Rien d'autre dans la pièce ne porte ce flag : le mât et la nacelle
   * restent immobiles.
   */
  windTurbine(C = DEFAULT_COLORS, look = defaultTheme.furniture) {
    const k = new Kit(C);
    const hub = WIND_TURBINE_HUB_M;
    const feu = look.obstacleLight ?? defaultTheme.furniture.obstacleLight;
    k.cylinder({ radiusBottom: 2.2, radiusTop: 1.1, height: hub, radial: 12, color: C.white });
    k.box({ width: 3, height: 3, depth: 9, y: hub - 1.5, color: C.white });
    k.cylinder({ radiusBottom: 1.1, radiusTop: 0.6, height: 1.4, radial: 8, y: hub, z: -5.4, tilt: -Math.PI / 2, color: C.white });

    k.box({ width: feu.lensM, height: feu.lensM, depth: feu.lensM,
      y: WIND_TURBINE_BEACON.y, z: WIND_TURBINE_BEACON.z, color: C.signRed });

    // Trois pales de 38 m, vrillées d'un tiers de tour l'une de l'autre autour
    // de l'axe du rotor — lequel est horizontal, d'où le roulis puis le tangage.
    for (let i = 0; i < 3; i++) {
      const roll = (i / 3) * Math.PI * 2;
      k.box({
        width: 1.9,
        height: 38,
        depth: 0.5,
        y: hub,
        z: -6,
        roll,
        color: C.white,
        spin: 1,
      });
    }
    return k;
  },

  /**
   * Phare : tour tronconique, bande rouge de repère diurne, galerie,
   * chambre de la lanterne vitrée sous son dôme.
   *
   * La bande rouge n'est pas décorative — c'est elle qui distingue un phare
   * d'un silo depuis le large, où la silhouette seule (un cylindre effilé)
   * ne suffirait pas à trancher.
   */
  lighthouse(C = DEFAULT_COLORS) {
    return lighthouseKit(C, C.white, C.signRed);
  },

  /** Phare rouge à bande blanche (col de l'Oberalp) : même tour, couleurs inversées. */
  lighthouseRed(C = DEFAULT_COLORS) {
    return lighthouseKit(C, C.signRed, C.white);
  },

  /** Glissière de sécurité : le poteau seul, la lisse est un profil balayé. */
  guardrailPost(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 0.12, height: 0.78, depth: 0.14, color: C.galvanised });
    return k;
  },

  /**
   * Bâton de repère de neige : une tige souple plantée en bord de route de
   * montagne, qui dépasse le manteau neigeux là où la glissière disparaît
   * sous elle. La pointe rouge est ce qui reste visible du sommet du tas.
   */
  snowPole(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.03, radiusTop: 0.025, height: 1.6, radial: 5, color: C.signRed });
    k.cylinder({ radiusBottom: 0.032, radiusTop: 0.032, height: 0.22, radial: 5, y: 1.05, color: C.signWhite });
    return k;
  },

  /**
   * ## La signalisation
   *
   * Dix panneaux, et la raison d'en avoir dix plutôt qu'un : un bord de route
   * qui ne porte qu'un seul type de panneau se lit comme un motif répété au bout
   * de trois occurrences. La diversité y coûte moins cher que partout ailleurs —
   * un panneau est une **face** (`Kit.panel`), pas un volume, donc une dizaine de
   * triangles pièce.
   *
   * Aucun texte : à la distance où la caméra les prend, un chiffre est illisible
   * et un texte plaqué ferait plus faux que son absence. Ce qui identifie un
   * panneau est sa **silhouette** et sa **couleur** — le triangle du danger,
   * l'octogone rouge du stop, le losange jaune de la priorité —, et ces deux-là
   * suffisent à les distinguer.
   */

  /** Danger : triangle pointe en haut, bordure rouge. */
  signWarning(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    const outer = [[0, 0.86], [-0.5, 0], [0.5, 0]];
    const inner = [[0, 0.62], [-0.36, 0.08], [0.36, 0.08]];
    k.panel({ points: outer, color: C.signRed, y: 2.15 });
    k.face(inner, C.signWhite, { y: 2.15, plane: 0.035 });
    return k;
  },

  /** Stop : octogone rouge, barre blanche. Aucun autre panneau n'a cette forme. */
  signStop(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    k.panel({ points: polygonPoints(0.42, 8, Math.PI / 8), color: C.signRed, y: 2.55 });
    k.box({ width: 0.5, height: 0.11, depth: 0.02, y: 2.5, z: 0.035, color: C.signWhite });
    return k;
  },

  /** Cédez-le-passage : triangle pointe en bas, l'inverse du danger. */
  signYield(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    const outer = [[-0.52, 0.86], [0.52, 0.86], [0, 0]];
    const inner = [[-0.36, 0.76], [0.36, 0.76], [0, 0.2]];
    k.panel({ points: outer, color: C.signRed, y: 2.15 });
    k.face(inner, C.signWhite, { y: 2.15, plane: 0.035 });
    return k;
  },

  /** Route prioritaire : losange jaune bordé de blanc. */
  signPriority(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    k.panel({ points: polygonPoints(0.44, 4, Math.PI / 4), color: C.signWhite, y: 2.55 });
    k.face(polygonPoints(0.3, 4, Math.PI / 4), C.signYellow, { y: 2.55, plane: 0.035 });
    return k;
  },

  /** Limitation de vitesse : disque blanc cerclé de rouge. */
  signSpeedLimit(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    k.panel({ points: polygonPoints(0.4, 12), color: C.signRed, y: 2.55 });
    k.face(polygonPoints(0.3, 12), C.signWhite, { y: 2.55, plane: 0.035 });
    return k;
  },

  /** Interdiction de dépasser : le même disque, deux véhicules dedans. */
  signNoOvertaking(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    k.panel({ points: polygonPoints(0.4, 12), color: C.signRed, y: 2.55 });
    k.face(polygonPoints(0.3, 12), C.signWhite, { y: 2.55, plane: 0.035 });
    k.box({ width: 0.13, height: 0.2, depth: 0.02, x: -0.11, y: 2.45, z: 0.05, color: C.black });
    k.box({ width: 0.13, height: 0.2, depth: 0.02, x: 0.11, y: 2.45, z: 0.05, color: C.signRed });
    return k;
  },

  /** Giratoire : disque bleu, trois flèches blanches en triangle. */
  signRoundabout(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    k.panel({ points: polygonPoints(0.4, 12), color: C.signBlue, y: 2.55 });
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2;
      k.box({
        width: 0.07,
        height: 0.2,
        depth: 0.02,
        x: Math.cos(angle) * 0.17,
        y: 2.55 + Math.sin(angle) * 0.17 - 0.1,
        z: 0.05,
        roll: angle,
        color: C.signWhite,
      });
    }
    return k;
  },

  /** Passage piétons : carré bleu, triangle blanc. */
  signCrossing(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.05, height: 2.2, radial: 6, color: C.galvanised });
    const square = [[-0.36, -0.36], [0.36, -0.36], [0.36, 0.36], [-0.36, 0.36]];
    k.panel({ points: square, color: C.signBlue, y: 2.52 });
    k.face([[0, 0.26], [-0.26, -0.2], [0.26, -0.2]], C.signWhite, { y: 2.52, plane: 0.035 });
    return k;
  },

  /** Entrée d'agglomération : lame blanche bordée de rouge, posée bas. */
  signPlaceName(C = DEFAULT_COLORS, style = defaultTheme.furniture.placeNameSign) {
    const k = new Kit(C);
    for (const x of [-0.62, 0.62]) {
      k.cylinder({ radiusBottom: 0.045, radiusTop: 0.045, height: 1.75, radial: 5, x, color: C.galvanised });
    }
    const w = style.widthM / 2, h = style.heightM / 2;
    const wi = w - style.borderM, hi = h - style.borderM;
    k.panel({ points: [[-w, -h], [w, -h], [w, h], [-w, h]], color: C.signRed, y: style.centerYM, thickness: 0.06 });
    k.face([[-wi, -hi], [wi, -hi], [wi, hi], [-wi, hi]], C.signWhite, { y: style.centerYM, plane: 0.04 });
    return k;
  },

  /**
   * Balise de virage : panneau bas à chevrons. C'est le seul objet du catalogue
   * qui dise « la route tourne ici », et il se pose donc en série dans les
   * courbes, jamais isolément.
   */
  signChevron(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.045, radiusTop: 0.045, height: 1.05, radial: 5, color: C.galvanised });
    k.panel({ points: [[-0.34, -0.22], [0.34, -0.22], [0.34, 0.22], [-0.34, 0.22]], color: C.signWhite, y: 1.15 });
    for (const x of [-0.16, 0.12]) {
      k.box({ width: 0.1, height: 0.3, depth: 0.02, x, y: 1, z: 0.04, roll: 0.7, color: C.black });
    }
    return k;
  },

  /**
   * Borne kilométrique à la française : socle blanc, chapeau coloré. Le rouge
   * est celui des routes nationales ; les départementales le portent jaune,
   * mais la nuance ne se lit pas à trente mètres.
   */
  milestone(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 0.3, height: 0.5, depth: 0.22, color: C.white });
    k.cylinder({ radiusBottom: 0.15, radiusTop: 0.15, height: 0.14, radial: 8, y: 0.5, color: C.red });
    return k;
  },

  /** Abribus de ville de plaine : quatre montants, un fond, une couverture, un banc. */
  busShelter(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    for (const [x, z] of [[-1.5, -0.65], [1.5, -0.65], [-1.5, 0.65], [1.5, 0.65]]) {
      k.box({ width: 0.1, height: 2.4, depth: 0.1, x, z, color: C.steelDark });
    }
    k.box({ width: 3.2, height: 2.3, depth: 0.06, z: -0.68, color: C.plaster });
    k.box({ width: 0.06, height: 2.3, depth: 1.4, x: -1.55, color: C.plaster });
    k.box({ width: 3.5, height: 0.12, depth: 1.7, y: 2.4, color: C.slate });
    k.box({ width: 2.6, height: 0.08, depth: 0.4, y: 0.45, z: -0.42, color: C.wood });
    for (const x of [-0.95, 0.95]) {
      k.box({ width: 0.07, height: 0.45, depth: 0.32, x, y: 0, z: -0.42, color: C.steelDark });
    }
    k.box({ width: 2.6, height: 0.25, depth: 0.055, y: 0.77, z: -0.6, color: C.wood });
    return k;
  },

  /**
   * Abribus de montagne : mini chalet, soubassement de pierre, bardage bois,
   * toit à forte pente et large avant-toit — même gabarit que `busShelter`,
   * silhouette de chalet plutôt que d'abri de plaine.
   */
  busShelterMountain(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 3.2, height: 0.4, depth: 1.7, color: C.stone });
    for (const [x, z] of [[-1.5, -0.6], [1.5, -0.6], [-1.5, 0.6], [1.5, 0.6]]) {
      k.box({ width: 0.12, height: 2, depth: 0.12, x, y: 0.4, z, color: C.wood });
    }
    k.box({ width: 3.2, height: 2, depth: 0.08, y: 0.4, z: -0.62, color: C.wood });
    k.box({ width: 0.08, height: 2, depth: 1.3, x: -1.56, y: 0.4, color: C.wood });
    k.gableRoof({ width: 3.6, depth: 1.9, height: 1.4, y: 2.4, overhang: 0.55, color: C.slate, gableColor: C.wood });
    k.box({ width: 2.6, height: 0.08, depth: 0.4, y: 0.85, z: -0.42, color: C.woodPale });
    for (const x of [-0.95, 0.95]) {
      k.box({ width: 0.07, height: 0.45, depth: 0.32, x, y: 0.4, z: -0.42, color: C.steelDark });
    }
    k.box({ width: 2.6, height: 0.25, depth: 0.055, y: 1.17, z: -0.6, color: C.wood });
    return k;
  },

  /**
   * Abribus rural de plaine : tôle ondulée sur poteaux d'acier, sans banc —
   * l'abri sommaire d'un arrêt de campagne, plus petit que `busShelter`.
   */
  busShelterRural(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    for (const [x, z] of [[-1.05, -0.5], [1.05, -0.5], [-1.05, 0.5], [1.05, 0.5]]) {
      k.box({ width: 0.06, height: 2.1, depth: 0.06, x, z, color: C.steelDark });
    }
    k.box({ width: 2.3, height: 1.7, depth: 0.04, z: -0.52, color: C.corrugated });
    k.box({ width: 0.04, height: 1.7, depth: 1, x: -1.08, color: C.corrugated });
    k.box({ width: 2.5, height: 0.08, depth: 1.2, y: 2.1, color: C.corrugated });
    for (const x of [-1.08, 1.08]) {
      k.box({ width: 0.04, height: 0.18, depth: 1.3, x, y: 2.0, color: C.steelDark });
    }
    k.box({ width: 0.34, height: 0.45, depth: 0.025, x: 0.6, y: 1.2, z: -0.49, color: C.white });
    return k;
  },

  /** Fontaine de village : vasque octogonale et colonne. */
  /** Banc public : assise et dossier de lattes sur deux pieds de fonte, 1,8 m. Le dossier est du côté −z. */
  bench(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 1.8, height: 0.05, depth: 0.42, y: 0.42, color: C.wood });
    k.box({ width: 1.8, height: 0.3, depth: 0.05, y: 0.55, z: -0.21, color: C.wood });
    for (const x of [-0.75, 0.75]) {
      k.box({ width: 0.06, height: 0.42, depth: 0.4, x, color: C.steelDark });
      k.box({ width: 0.06, height: 0.88, depth: 0.06, x, z: -0.21, color: C.steelDark });
    }
    return k;
  },

  /** Gros bac à fleurs de place : caisson de pierre de 1,6 m, massif vert piqué de fleurs. */
  flowerPlanter(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 1.6, height: 0.55, depth: 1.6, color: C.stone });
    k.box({ width: 1.72, height: 0.06, depth: 1.72, y: 0.55, color: C.stoneDark });
    k.rock({ radius: 0.68, height: 0.42, sides: 7, rings: 2, seed: 2141, y: 0.5, flat: 0.3, color: C.leafDeep, colorTop: C.leafOlive });
    const blooms = [C.bloomRed, C.bloomPink, C.bloomYellow, C.white, C.bloomRed, C.bloomPink, C.bloomYellow];
    blooms.forEach((color, i) => {
      const a = (i / blooms.length) * Math.PI * 2;
      const r = i % 2 ? 0.45 : 0.25;
      k.rock({ radius: 0.14, height: 0.14, sides: 5, rings: 1, seed: 2150 + i, x: Math.sin(a) * r, z: Math.cos(a) * r, y: 0.82 - r * 0.25, color, colorTop: color });
    });
    return k;
  },

  /** Chalet de marché de Noël : bois brun, toit rouge. */
  marketChalet: (C = DEFAULT_COLORS) => marketChaletKit(C, 'A'),
  /** Chalet de marché de Noël : bois clair, toit vert. */
  marketChaletGreen: (C = DEFAULT_COLORS) => marketChaletKit(C, 'B'),
  /** Chalet de marché de Noël : bois sombre, toit d'ardoise. */
  marketChaletSlate: (C = DEFAULT_COLORS) => marketChaletKit(C, 'C'),

  fountain(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 1.25, radiusTop: 1.25, height: 0.62, radial: 8, color: C.stone });
    k.cylinder({ radiusBottom: 1.05, radiusTop: 1.05, height: 0.06, radial: 8, y: 0.58, color: C.water });
    k.cylinder({ radiusBottom: 0.24, radiusTop: 0.17, height: 1.5, radial: 6, y: 0.62, color: C.stoneDark });
    k.box({ width: 0.5, height: 0.16, depth: 0.5, y: 2.05, color: C.stoneDark });
    return k;
  },

  /**
   * Fontaine Wallace : socle octogonal à corniche, quatre cariatides dos à
   * dos qui portent un dôme à pointe, le tout en fonte verte — 2,70 m, la
   * cote de l'original.
   */
  fountainWallace(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const iron = C.wallaceGreen;
    // Socle : plinthe, pied mouluré, fût légèrement cintré, corniche.
    k.cylinder({ radiusBottom: 0.42, radiusTop: 0.4, height: 0.1, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.36, radiusTop: 0.3, height: 0.12, y: 0.1, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.29, radiusTop: 0.26, height: 0.48, y: 0.22, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.26, radiusTop: 0.29, height: 0.42, y: 0.7, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.3, radiusTop: 0.37, height: 0.09, y: 1.12, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.37, radiusTop: 0.37, height: 0.05, y: 1.21, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.33, radiusTop: 0.31, height: 0.08, y: 1.26, radial: 8, color: iron });

    // Cariatides : chacune regarde vers l'extérieur (`yaw`), bras levés
    // jusqu'à l'entablement. Une robe qui s'évase, un buste, une tête.
    const footY = 1.34;
    const ring = 0.22;
    const at = (yaw, lx, lz) => ({
      x: Math.sin(yaw) * (ring + lz) + Math.cos(yaw) * lx,
      z: Math.cos(yaw) * (ring + lz) - Math.sin(yaw) * lx,
    });
    for (let i = 0; i < 4; i++) {
      const yaw = Math.PI / 4 + (i / 4) * Math.PI * 2;
      k.taper({ width: 0.14, depth: 0.1, widthTop: 0.085, depthTop: 0.07, height: 0.52,
        ...at(yaw, 0, 0), y: footY, yaw, color: iron });
      k.taper({ width: 0.085, depth: 0.07, widthTop: 0.12, depthTop: 0.08, height: 0.24,
        ...at(yaw, 0, 0), y: footY + 0.52, yaw, color: iron });
      k.cylinder({ radiusBottom: 0.045, radiusTop: 0.04, height: 0.11,
        ...at(yaw, 0, 0.01), y: footY + 0.78, radial: 6, color: iron });
      for (const side of [-1, 1]) {
        k.box({ width: 0.03, height: 0.2, depth: 0.035,
          ...at(yaw, side * 0.07, -0.005), y: footY + 0.72, yaw, color: iron });
      }
    }

    // Entablement et dôme à écailles, rendu en trois gradins, puis la pointe.
    const topY = footY + 0.92;
    k.cylinder({ radiusBottom: 0.36, radiusTop: 0.39, height: 0.1, y: topY, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.35, radiusTop: 0.33, height: 0.06, y: topY + 0.1, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.33, radiusTop: 0.27, height: 0.1, y: topY + 0.16, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.27, radiusTop: 0.15, height: 0.08, y: topY + 0.26, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.15, radiusTop: 0.05, height: 0.05, y: topY + 0.34, radial: 8, color: iron });
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.015, height: 0.1, y: topY + 0.39, radial: 6, color: iron });
    return k;
  },

  /** Lavoir : bassin ouvert sous une couverture sur poteaux. */
  lavoir(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 5, height: 0.55, depth: 3, color: C.stone });
    k.box({ width: 4.2, height: 0.08, depth: 2.2, y: 0.5, color: C.water });
    for (const [x, z] of [[-2.2, -1.3], [2.2, -1.3], [-2.2, 1.3], [2.2, 1.3]]) {
      k.box({ width: 0.16, height: 2.5, depth: 0.16, x, y: 0.55, z, color: C.wood });
    }
    k.gableRoof({ width: 5, depth: 3, height: 1.1, y: 3.05, color: C.tile, gableColor: C.tile });
    return k;
  },

  /** Citrouille posée au sol : côtes en alternance de rayon, pédoncule court. */
  pumpkin(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const sides = 12;
    const rings = [[0, 0.16], [0.08, 0.27], [0.2, 0.3], [0.32, 0.24], [0.38, 0.1]];
    const grid = rings.map(([y, r]) =>
      Array.from({ length: sides }, (_, i) => {
        const angle = (i / sides) * Math.PI * 2;
        const rib = i % 2 ? 0.86 : 1;
        return [Math.cos(angle) * r * rib, y, Math.sin(angle) * r * rib];
      })
    );
    for (let r = 0; r < rings.length - 1; r++) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        k.quad(grid[r][i], grid[r][j], grid[r + 1][j], grid[r + 1][i], i % 2 ? C.pumpkinDark : C.pumpkin);
      }
    }
    const top = [0, 0.36, 0];
    const last = grid[rings.length - 1];
    for (let i = 0; i < sides; i++) k.tri(last[i], last[(i + 1) % sides], top, C.pumpkinDark);
    k.cylinder({ radiusBottom: 0.035, radiusTop: 0.025, height: 0.1, radial: 5, y: 0.34, color: C.pumpkinStem });
    return k;
  },

  /** Bonhomme de neige (~1,6 m) : placé par `furniture/winterFurniture.js`, seulement sur la neige. */
  snowman,

  /** Sapin de Noël décoré (~5,5 m), guirlande allumée la nuit par la surcouche de verre. */
  christmasTree,

  /** Étoile de Noël fixée au mât d'un lampadaire, allumée la nuit par la surcouche de verre. */
  lampOrnament,

  /** Botte ronde, couchée sur le flanc — l'orientation usuelle au champ. */
  hayBaleRound(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({
      radiusBottom: 0.75,
      radiusTop: 0.75,
      height: 1.2,
      radial: 10,
      y: 0.75,
      z: -0.6,
      tilt: Math.PI / 2,
      color: C.hay,
      colorTop: C.hayDark,
    });
    // Anneaux de paille sur les deux faces, sans texture ni nouveau matériau.
    for (const side of [-1, 1]) for (const radius of [0.28, 0.52]) {
      for (let i = 0; i < 10; i++) {
        const a = i * Math.PI / 5, b = (i + 1) * Math.PI / 5;
        const p = (r, t) => [r * Math.cos(t), 0.75 + r * Math.sin(t), side * 0.603];
        const ring = [p(radius, a), p(radius + 0.025, a), p(radius + 0.025, b), p(radius, b)];
        if (side < 0) ring.reverse();
        k.quad(...ring, C.hayDark);
      }
    }
    return k;
  },

  /** Botte parallélépipédique, posée à plat. */
  hayBaleSquare(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.taper({ width: 2.2, height: 1.1, depth: 1.2, widthTop: 2.08, depthTop: 1.08, color: C.hay });
    for (const x of [-0.65, 0.65]) {
      k.box({ width: 0.025, height: 0.012, depth: 1.085, x, y: 1.1, color: C.hayDark });
      for (const side of [-1, 1]) {
        k.box({ width: 0.025, height: 1.1, depth: 0.012, x, z: side * 0.603, tilt: -side * 0.055, color: C.hayDark });
      }
    }
    return k;
  },

  /**
   * Tas de bois : trois rangs de rondins empilés, refendus au bout.
   *
   * Les rondins sont couchés selon Z — c'est le tangage qui les y met — et
   * s'échelonnent donc en X. Les décaler selon Z les alignerait bout à bout au
   * lieu de les ranger côte à côte, ce qui donnerait une poutre de sept mètres.
   */
  woodPile(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const logs = 6;
    for (let row = 0; row < 3; row++) {
      // Un rang sur deux décalé d'un demi-rondin : un empilement parfaitement
      // aligné ne tiendrait pas debout, et ne trompe personne.
      const stagger = row % 2 === 0 ? 0 : 0.16;
      for (let i = 0; i < logs - (row % 2); i++) {
        k.cylinder({
          radiusBottom: 0.16,
          radiusTop: 0.16,
          height: 2.4,
          radial: 6,
          x: -0.8 + stagger + (i / (logs - 1)) * 1.6,
          y: 0.17 + row * 0.3,
          z: -1.2,
          tilt: Math.PI / 2,
          color: row === 2 ? C.woodPale : C.wood,
          colorTop: C.woodPale,
        });
      }
    }
    return k;
  },

  /** Grange : long volume maçonné, toit à deux pentes, grande porte. */
  barn(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 16, height: 5.5, depth: 9, color: C.plaster });
    k.gableRoof({ width: 16, depth: 9, height: 3.2, y: 5.5, color: C.tile, gableColor: C.brick });
    k.box({ width: 4, height: 4.2, depth: 0.12, z: 4.55, color: C.wood });
    for (const x of [-2.12, 2.12]) {
      k.box({ width: 0.22, height: 4.5, depth: 0.24, x, z: 4.57, color: C.stone });
    }
    k.box({ width: 4.45, height: 0.24, depth: 0.25, y: 4.3, z: 4.57, color: C.stone });
    k.box({ width: 0.06, height: 4.2, depth: 0.02, z: 4.62, color: C.bark });
    for (const side of [-1, 1]) {
      k.box({ width: 0.1, height: Math.hypot(1.8, 3.7), depth: 0.05,
        x: side * 1.9, y: 0.2, z: 4.63, roll: side * Math.atan2(1.8, 3.7), color: C.woodPale });
    }
    for (const x of [-8.04, 8.04]) {
      k.box({ width: 0.16, height: 0.18, depth: 9.5, x, y: 5.4, color: C.wood });
    }
    return k;
  },

  /**
   * Moulin à vent : tour effilée en pierre, calotte, quatre ailes. Les ailes
   * ne tournent pas — contrairement au rotor de l'éolienne moderne, dont le
   * pivot est câblé une fois pour toutes dans le shader commun à la hauteur
   * du moyeu de l'éolienne (`WIND_TURBINE_HUB_M`) ; un second pivot, à une
   * autre hauteur, demanderait d'y toucher pour un seul objet. Un moulin à
   * l'arrêt reste un moulin.
   */
  windmill(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const height = 8.5;
    k.cylinder({ radiusBottom: 2.4, radiusTop: 1.7, height, radial: 8, color: C.stone });
    k.cylinder({ radiusBottom: 1.9, radiusTop: 0.15, height: 2.3, radial: 8, y: height, color: C.slate });
    const hubY = height + 0.5;
    const hubZ = 1.75;
    for (let i = 0; i < 4; i++) {
      const roll = (i / 4) * Math.PI * 2 + Math.PI / 4;
      k.box({ width: 0.18, height: 4.4, depth: 0.06, y: hubY, z: hubZ, roll, color: C.wood });
    }
    k.box({ width: 0.4, height: 0.4, depth: 0.3, y: hubY, z: hubZ - 0.1, color: C.woodPale });
    return k;
  },

  /**
   * Moulin à eau : bâtisse à toit à deux pentes, roue à aubes plaquée sur le
   * pignon. La roue n'est pas non plus animée, pour la même raison que les
   * ailes du moulin à vent.
   */
  watermill(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 6, height: 5.5, depth: 7, color: C.plaster });
    k.gableRoof({ width: 6, depth: 7, height: 2.6, y: 5.5, color: C.tile, gableColor: C.brick });
    const wheelY = 2.2;
    const wheelZ = 4.3;
    k.cylinder({
      radiusBottom: 2.1,
      radiusTop: 2.1,
      height: 0.4,
      radial: 12,
      y: wheelY,
      z: wheelZ,
      tilt: Math.PI / 2,
      color: C.woodPale,
    });
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      k.box({
        width: 0.5,
        height: 0.08,
        depth: 0.5,
        x: Math.cos(angle) * 2.1,
        y: wheelY + Math.sin(angle) * 2.1,
        z: wheelZ,
        roll: angle,
        color: C.wood,
      });
    }
    return k;
  },

  /**
   * Château d'eau, silhouette moderne « à la française » : un long fût
   * cylindrique large, surmonté d'une cuve en pyramide ronde inversée qui
   * s'évase vers le haut (le fût est son sommet, pas sa base), fermée par un
   * toit plat. Teinte claire (plâtre) plutôt que béton brut ou ardoise — la
   * lecture recherchée est celle des tours-réservoirs récentes, pas celle du
   * modèle rural à chapeau conique qu'elle remplace.
   */
  waterTower(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const shaftRadius = 1.3;
    const shaftHeight = 16;
    const tankHeight = 6.5;
    const tankRadius = 4.6;
    k.cylinder({ radiusBottom: shaftRadius, radiusTop: shaftRadius, height: shaftHeight, radial: 16, color: C.plaster });
    k.cylinder({
      radiusBottom: shaftRadius,
      radiusTop: tankRadius,
      height: tankHeight,
      radial: 16,
      y: shaftHeight,
      color: C.plaster,
    });
    k.cylinder({
      radiusBottom: tankRadius,
      radiusTop: tankRadius,
      height: 0.3,
      radial: 16,
      y: shaftHeight + tankHeight,
      color: C.plaster,
    });
    return k;
  },

  /** Silo : cylindre cannelé et chapeau conique. */
  silo(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 2.4, radiusTop: 2.4, height: 13, radial: 12, color: C.corrugated, cap: false });
    k.cylinder({ radiusBottom: 2.6, radiusTop: 0.3, height: 2.2, radial: 12, y: 13, color: C.galvanised });
    // Échelle : deux montants, assez pour donner l'échelle du volume.
    for (const x of [-0.3, 0.3]) {
      k.box({ width: 0.06, height: 13, depth: 0.06, x, z: 2.45, color: C.steelDark });
    }
    return k;
  },

  /** Hangar agricole : bardage bas, toit en berceau, un long côté ouvert. */
  hangar(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 18, height: 3.6, depth: 0.15, z: -5, color: C.corrugated });
    k.box({ width: 0.15, height: 3.6, depth: 10, x: -9, color: C.corrugated });
    k.box({ width: 0.15, height: 3.6, depth: 10, x: 9, color: C.corrugated });
    for (const x of [-9, -3, 3, 9]) {
      k.box({ width: 0.2, height: 4.4, depth: 0.2, x, z: 5, color: C.steelDark });
    }
    k.barrelRoof({ width: 18.4, depth: 10.4, rise: 2.6, y: 4.2, color: C.corrugated });
    return k;
  },

  /**
   * Serre tunnel de maraîchage : une voûte pleine, deux longrines au sol.
   *
   * Posée avec `createFurnitureGreenhouseMaterial`, seul matériau du
   * catalogue à porter `transparent: true` — voir son en-tête sur pourquoi ce
   * n'est pas une option du matériau commun. La couleur reste néanmoins
   * claire et un peu bleutée : la transparence donne l'épaisseur de la bâche,
   * la couleur pâle en donne la matière, aucune des deux ne suffit seule à
   * lire « plastique » plutôt que « tôle » ou « vitre ».
   *
   * `depth: length` porte toute la longueur du tunnel : c'est l'axe que
   * `furniture/parcels.js` étire (`scaleZ`) jusqu'à la longueur
   * réelle de la parcelle — voir `GREENHOUSE_BASE_LENGTH_M`.
   */
  greenhouse(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const width = 4.2;
    const length = GREENHOUSE_BASE_LENGTH_M;
    k.barrelRoof({ width, depth: length, rise: 2, color: C.water });
    for (const x of [-width / 2, width / 2]) {
      k.box({ width: 0.06, height: 0.06, depth: length, x, color: C.galvanised });
    }
    return k;
  },

  /**
   * ## Édifices urbains
   *
   * Église, mosquée, hôpital, boulangerie, commerce et centre commercial ne
   * sont **plus** ici : voir `buildingLayer.buildingPersonalityFor`, qui
   * donne leur silhouette aux vrais bâtiments désignés par le point d'intérêt
   * plutôt que de poser un modèle séparé à côté — un modèle que l'empreinte
   * réelle finissait presque toujours par recouvrir.
   *
   * Ce qui reste ici sont de grandes structures **autonomes**, visibles de
   * loin, qui ne sont pas elles-mêmes un bâtiment ordinaire qu'une empreinte
   * recouvrirait.
   */

  /** Monument : plinthe et obélisque — un cône à quatre pans, effilé. */
  monument(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 3, height: 0.6, depth: 3, color: C.stoneDark });
    k.box({ width: 1.6, height: 0.5, depth: 1.6, y: 0.6, color: C.stone });
    k.cylinder({ radiusBottom: 0.9, radiusTop: 0.08, height: 6, radial: 4, y: 1.1, color: C.stone });
    return k;
  },

  /** Château : donjon crénelé, tourelle, courtine. */
  castle(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const keepH = 15;
    k.cylinder({ radiusBottom: 4.2, radiusTop: 3.9, height: keepH, radial: 10, color: C.stone });
    for (let i = 0; i < 10; i += 2) {
      const angle = (i / 10) * Math.PI * 2;
      k.box({
        width: 0.9,
        height: 1,
        depth: 0.9,
        x: Math.cos(angle) * 3.9,
        y: keepH,
        z: Math.sin(angle) * 3.9,
        color: C.stone,
      });
    }
    k.box({ width: 6, height: 6, depth: 4, x: 8, y: 0, z: 0, color: C.stone });
    k.cylinder({ radiusBottom: 2.4, radiusTop: 2.2, height: 9, radial: 8, x: 12, color: C.stone });
    return k;
  },

  /** Tour générique : beffroi ou tour de guet, toit en pavillon. */
  tower(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 4.4, height: 16, depth: 4.4, color: C.stone });
    k.cylinder({ radiusBottom: 3.4, radiusTop: 0, height: 3.5, radial: 4, y: 16, roll: Math.PI / 4, color: C.slate });
    return k;
  },

  /** Croix de cimetière : plinthe et croix, seul repère posé sur le site. */
  cemeteryCross(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 0.7, height: 0.5, depth: 0.7, color: C.stoneDark });
    k.box({ width: 0.14, height: 1.6, depth: 0.14, y: 0.5, color: C.stone });
    k.box({ width: 0.7, height: 0.14, depth: 0.14, y: 1.5, color: C.stone });
    return k;
  },

  /**
   * Portail de cimetière : deux piliers de pierre chapeautés, la grille de
   * fer forgé tendue entre eux. C'est la brèche que `furnitureLayer` perce
   * dans le mur d'enceinte (`CEMETERY_GATE_SPAN_M`) qui appelle cette forme —
   * un mur qui referme un site sans jamais l'ouvrir ne se lirait pas comme un
   * cimetière, juste comme un enclos.
   */
  cemeteryGate(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const half = CEMETERY_GATE_SPAN_M / 2;
    const pillarH = 1.9;
    for (const side of [-1, 1]) {
      const x = side * (half + 0.24);
      k.box({ width: 0.46, height: pillarH, depth: 0.46, x, color: C.stone });
      k.box({ width: 0.58, height: 0.12, depth: 0.58, x, y: pillarH, color: C.stoneDark });
      k.cylinder({ radiusBottom: 0.18, radiusTop: 0.03, height: 0.4, radial: 4, x, y: pillarH + 0.12, color: C.stoneDark });
    }
    // Grille : barreaux verticaux et deux traverses, en fer noirci — un
    // vantail à claire-voie, pas un mur plein, pour qu'on voie au travers
    // comme au travers d'une vraie grille.
    const bars = 9;
    for (let i = 0; i < bars; i++) {
      const x = -half + 0.2 + (i / (bars - 1)) * (half * 2 - 0.4);
      k.box({ width: 0.035, height: 1.55, depth: 0.035, x, y: 0.05, color: C.black });
    }
    k.box({ width: half * 2, height: 0.05, depth: 0.05, y: 0.15, color: C.black });
    k.box({ width: half * 2, height: 0.05, depth: 0.05, y: 1.5, color: C.black });
    return k;
  },

  /**
   * Tombe à stèle : dalle en gradin et croix dressée, en tête. Une des deux
   * pierres du carré de tombes que `furniture/cemetery.js` aligne en
   * grille — voir `cemeteryTombFlat` pour l'autre, sans le bloc dressé.
   */
  cemeteryTomb(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 0.95, height: 0.12, depth: 2.05, color: C.stoneDark });
    k.box({ width: 0.78, height: 0.22, depth: 1.8, y: 0.12, color: C.stone });
    k.box({ width: 0.55, height: 0.85, depth: 0.09, y: 0.34, z: -0.82, color: C.stone });
    k.box({ width: 0.09, height: 0.34, depth: 0.09, x: 0, y: 1.19, z: -0.82, color: C.stoneDark });
    k.box({ width: 0.32, height: 0.09, depth: 0.09, y: 1.36, z: -0.82, color: C.stoneDark });
    return k;
  },

  /**
   * Tombe plate : la même dalle en gradin que `cemeteryTomb`, mais sans stèle
   * dressée — une simple plaque couchée en tête. Un carré de tombes identiques
   * se répète et se voit comme un motif ; en alternant les deux, deux
   * reconstructions du même rang restent identiques (le tirage est ancré au
   * lieu) mais le rang lui-même ne se lit plus comme un copier-coller.
   */
  cemeteryTombFlat(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 0.95, height: 0.12, depth: 2.05, color: C.stoneDark });
    k.box({ width: 0.78, height: 0.22, depth: 1.8, y: 0.12, color: C.stone });
    k.box({ width: 0.5, height: 0.06, depth: 0.42, y: 0.34, z: -0.68, color: C.stoneDark });
    return k;
  },

  /**
   * Robinet de cimetière : colonne, vasque, et deux ou trois arrosoirs posés
   * au pied — le point d'eau qu'un carré de tombes appelle toujours, pour
   * l'entretien.
   */
  cemeteryTap(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.3, radiusTop: 0.26, height: 0.1, radial: 8, color: C.stone });
    k.cylinder({ radiusBottom: 0.05, radiusTop: 0.045, height: 0.85, radial: 6, y: 0.1, color: C.galvanised });
    k.box({ width: 0.22, height: 0.05, depth: 0.05, x: 0.12, y: 0.88, color: C.steelDark });
    for (const [x, z] of [
      [0.32, 0.24],
      [-0.28, 0.32],
      [0.06, -0.34],
    ]) {
      k.cylinder({ radiusBottom: 0.11, radiusTop: 0.085, height: 0.22, radial: 7, x, z, color: C.galvanised });
      k.cylinder({
        radiusBottom: 0.02,
        radiusTop: 0.005,
        height: 0.16,
        radial: 5,
        x: x + 0.12,
        y: 0.16,
        z,
        tilt: -0.9,
        color: C.galvanised,
      });
    }
    return k;
  },

  /**
   * Cheminée d'usine : fût effilé, bande de balisage.
   */
  factoryChimney(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const height = 28;
    k.cylinder({ radiusBottom: 1.3, radiusTop: 0.75, height, radial: 10, color: C.brick });
    k.cylinder({ radiusBottom: 1.12, radiusTop: 0.95, height: 1.6, radial: 10, y: height * 0.8, color: C.signWhite });
    return k;
  },

  /**
   * Grande roue : portique, jante, rayons, nacelles. Un repère de foire ou de
   * parc d'attractions — rien qui tourne, comme le moulin à vent, pour ne pas
   * toucher au pivot du rotor commun (voir `windmill`).
   */
  ferrisWheel(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const radius = 9;
    const hubY = radius + 2;
    for (const x of [-4, 4]) {
      k.box({ width: 0.35, height: hubY, depth: 0.35, x, color: C.steelDark });
    }
    k.box({ width: 8.3, height: 0.3, depth: 0.3, y: hubY, color: C.steelDark });
    k.cylinder({
      radiusBottom: radius,
      radiusTop: radius,
      height: 0.4,
      radial: 16,
      y: hubY,
      tilt: Math.PI / 2,
      cap: false,
      color: C.white,
    });
    for (let i = 0; i < 8; i++) {
      const roll = (i / 8) * Math.PI * 2;
      k.box({ width: 0.12, height: radius, depth: 0.12, y: hubY, roll, color: C.galvanised });
    }
    for (let i = 0; i < 8; i++) {
      const roll = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const nx = -radius * Math.sin(roll);
      const ny = hubY + radius * Math.cos(roll);
      k.box({ width: 0.9, height: 0.9, depth: 0.7, x: nx, y: ny - 0.45, color: i % 2 === 0 ? C.red : C.blue });
    }
    return k;
  },

  /**
   * Stade de football à l'européenne : un terrain rectangulaire (axe long
   * selon Z) bordé de quatre tribunes droites séparées aux angles, gradins en
   * marches, toit plat en porte-à-faux, et un pylône d'éclairage dans chaque
   * angle ouvert. La pelouse est celle du sol (`stadium` peint de l'herbe).
   */
  stadium(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const halfW = STADIUM_PITCH_M.width / 2;
    const halfL = STADIUM_PITCH_M.length / 2;
    const gap = 4;

    // Tribune vue comme si elle longeait le terrain du côté −X ; `yaw` la
    // tourne vers son côté. `u` est la distance au terrain, vers l'extérieur.
    const stand = (yaw, edge, length, steps, roofed) => {
      const depth = steps * 4.5;
      for (let i = 0; i < steps; i++) {
        const d = depth - i * 4.5;
        const u = edge + gap + i * 4.5 + d / 2;
        const p = Kit.transform([-u, 0, 0], { yaw });
        k.box({ width: d, height: 2.6 * (i + 1), depth: length, x: p[0], z: p[2], yaw, color: i === steps - 1 ? C.concrete : C.slate });
      }
      if (!roofed) return;
      const top = 2.6 * steps + 4;
      const roof = Kit.transform([-(edge + gap + depth / 2 - 1), 0, 0], { yaw });
      k.box({ width: depth + 3, height: 0.5, depth: length + 2, x: roof[0], y: top, z: roof[2], yaw, color: C.steelDark });
      for (const s of [-0.45, 0, 0.45]) {
        const c = Kit.transform([-(edge + gap + depth - 0.4), 0, s * length], { yaw });
        k.box({ width: 0.5, height: top, depth: 0.5, x: c[0], z: c[2], yaw, color: C.galvanised });
      }
    };
    stand(0, halfW, halfL * 2 - 10, 3, true);
    stand(Math.PI, halfW, halfL * 2 - 10, 2, true);
    stand(-Math.PI / 2, halfL, halfW * 2 - 8, 2, false);
    stand(Math.PI / 2, halfL, halfW * 2 - 8, 2, false);

    const reach = gap + 10;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const x = sx * (halfW + reach * 0.75);
      const z = sz * (halfL + reach * 0.75);
      k.cylinder({ radiusBottom: 0.6, radiusTop: 0.35, height: 30, radial: 6, x, z, color: C.galvanised });
      const yaw = Math.atan2(-sx, -sz);
      k.box({ width: 5, height: 2.4, depth: 0.4, x, y: 30, z, yaw, tilt: 0.35, color: C.steelDark });
    }

    for (const sz of [1, -1]) {
      const z = sz * halfL;
      for (const x of [-3.66, 3.66]) k.box({ width: 0.12, height: 2.44, depth: 0.12, x, z, color: C.white });
      k.box({ width: 7.44, height: 0.12, depth: 0.12, y: 2.44, z, color: C.white });
    }
    return k;
  },

  /** Piquet de clôture en bois, tête taillée. */
  fencePostWood(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.08, radiusTop: 0.07, height: 1.15, radial: 5, color: C.wood });
    k.cylinder({ radiusBottom: 0.07, radiusTop: 0, height: 0.12, radial: 5, y: 1.15, color: C.woodPale });
    return k;
  },

  /** Piquet de clôture en béton, section carrée — celui des pâtures barbelées. */
  fencePostConcrete(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.box({ width: 0.1, height: 1.3, depth: 0.1, color: C.concrete });
    return k;
  },

  /**
   * Buisson isolé : trois masses irrégulières, sans tronc visible.
   *
   * ## Pourquoi ce n'est plus un empilement de cylindres
   *
   * La version précédente empilait trois troncs de cône coaxiaux. Vue de la
   * selle, elle donnait exactement ce qu'elle était : un plot. Le défaut n'est
   * pas le nombre de faces — c'est la **régularité**. Un feuillage n'a ni axe de
   * révolution, ni silhouette convexe, ni couleur unique.
   *
   * Les masses sont donc bruitées (`Kit.rock`, qui n'a rien de minéral : c'est
   * un volume facetté irrégulier), **décentrées** les unes par rapport aux
   * autres, et de trois verts différents. Le coût est le même ; ce qui change
   * est qu'aucune arête ne se répète.
   */
  bush(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.rock({ radius: 1.05, height: 1.35, sides: 7, rings: 3, seed: 2101, color: C.leafDeep, colorTop: C.leafOlive });
    k.rock({ radius: 0.8, height: 1.05, sides: 6, rings: 2, seed: 2113, x: 0.8, z: 0.45, y: 0.1, color: C.leafOlive, colorTop: C.leafSpring });
    k.rock({ radius: 0.62, height: 0.85, sides: 6, rings: 2, seed: 2129, x: -0.62, z: -0.5, color: C.leafBlue, colorTop: C.leafOlive });
    return k;
  },

  /**
   * Fil à linge : deux piquets, une corde, et quatre pièces qui pendent.
   *
   * Les draps sont des quadrilatères simples plutôt que des surfaces pliées :
   * ce qui les rend lisibles, c'est leur couleur claire sur le vert du pré et
   * leur alignement régulier, pas le drapé.
   */
  laundryLine(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const span = 4.6;
    for (const x of [-span / 2, span / 2]) {
      k.box({ width: 0.09, height: 1.85, depth: 0.09, x, color: C.wood });
      k.box({ width: 0.5, height: 0.07, depth: 0.07, x, y: 1.7, color: C.wood });
    }
    k.box({ width: span, height: 0.025, depth: 0.025, y: 1.72, color: C.galvanised });

    const pieces = [
      { w: 0.9, h: 0.95, x: -1.5, color: C.linen },
      { w: 0.62, h: 0.7, x: -0.45, color: C.cloth },
      { w: 0.8, h: 0.85, x: 0.55, color: C.linen },
      { w: 0.55, h: 0.6, x: 1.55, color: C.clothWarm },
    ];
    for (const p of pieces) {
      k.box({ width: p.w, height: p.h, depth: 0.02, x: p.x, y: 1.7 - p.h, color: p.color });
    }
    return k;
  },

  /**
   * Feu tricolore : mât, boîtier, trois lentilles **éteintes**.
   *
   * ## Le scintillement
   *
   * Les lentilles étaient des cylindres tournés de `-π/2`, ce qui envoie leur
   * axe vers `-Z` : elles rentraient donc *dans* le boîtier au lieu d'en
   * sortir, et leur disque arrière tombait exactement sur la face avant du
   * boîtier. Deux surfaces coplanaires, c'est un combat pour le même pixel — le
   * scintillement qu'on voyait, et il changeait avec la distance parce que la
   * précision du tampon de profondeur en dépend.
   *
   * Les lentilles sortent maintenant franchement du boîtier (`tilt: +π/2`,
   * base à `z = 0.135` contre `0.13` pour la face), et elles sont **sombres** :
   * c'est `furnitureLayer` qui allume la bonne au bon moment, avec une pastille
   * lumineuse posée par-dessus (`TRAFFIC_LENSES`). Un feu dont les trois
   * couleurs brillent en permanence n'est pas un feu, c'est une guirlande.
   */
  trafficLight(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.11, radiusTop: 0.09, height: 3, radial: 6, color: C.steelDark });
    k.box({ width: 0.34, height: 0.92, depth: 0.26, y: 2.35, color: C.black });
    for (const lens of trafficLensesFor(C)) {
      k.cylinder({
        radiusBottom: 0.1,
        radiusTop: 0.1,
        height: 0.06,
        radial: 8,
        y: lens.y,
        z: 0.135,
        tilt: Math.PI / 2,
        // Verre éteint : sombre et légèrement teinté, comme une lentille au
        // repos. La couleur vive vient de la pastille allumée.
        color: C.black,
        colorTop: lens.dark,
      });
      // Casquette : l'auvent noir qui coiffe chaque feu, et qui est ce qui fait
      // lire « feu tricolore » de loin plus sûrement que la couleur.
      k.box({ width: 0.24, height: 0.03, depth: 0.14, y: lens.y + 0.11, z: 0.22, color: C.black });
    }
    // Petit répétiteur bas, comme sur les carrefours français.
    k.box({ width: 0.2, height: 0.5, depth: 0.18, y: 1.05, z: 0.06, color: C.black });
    return k;
  },

  /**
   * Pierre isolée, taille d'un pavé. Ce qui manquait aux pentes minérales : un
   * versant de roche parfaitement lisse ne se lit pas comme de la roche.
   */
  rockSmall(C = DEFAULT_COLORS) {
    return new Kit(C).rock({ radius: 0.42, height: 0.3, sides: 7, rings: 2, seed: 1201, flat: 0.4, sink: 0.15, color: C.rock, colorTop: C.rockPale });
  },

  /**
   * Bloc erratique : le rocher qu'on contourne, pas celui qu'on enjambe.
   *
   * Tous les blocs sortent du sol plutôt que d'y être posés (`sink`) : c'est
   * le pied enterré, et les éclats qui l'entourent, qui l'ancrent. La roche
   * est claire, dessus le plus clair — un bloc au soleil, pas un trou noir
   * dans la pelouse.
   */
  rockBoulder(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.rock({ radius: 1.5, height: 1.15, sides: 8, rings: 3, seed: 1303, flat: 0.45, sink: 0.5, color: C.rock, colorTop: C.rockPale });
    k.rock({ radius: 0.5, height: 0.35, sides: 6, rings: 2, seed: 1307, flat: 0.5, sink: 0.2, x: 1.55, z: 0.7, color: C.rock, colorTop: C.rockPale });
    k.rock({ radius: 0.32, height: 0.18, sides: 6, rings: 2, seed: 1311, flat: 0.6, sink: 0.12, x: -1.2, z: -1.05, color: C.rock, colorTop: C.rockPale });
    return k;
  },

  /**
   * Affleurement calcaire : des dalles basses au plateau facetté qui percent
   * la pelouse en groupe, et leurs éclats — jamais un bloc unique posé là.
   */
  rockOutcrop(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.rock({ radius: 3.2, height: 1.25, sides: 9, rings: 3, seed: 1409, flat: 0.8, sink: 0.8, color: C.rock, colorTop: C.rockPale });
    k.rock({ radius: 1.6, height: 1.8, sides: 7, rings: 3, seed: 1423, flat: 0.6, sink: 0.7, x: -1.9, z: -1.0, color: C.rock, colorTop: C.rockPale });
    k.rock({ radius: 1.1, height: 0.7, sides: 7, rings: 2, seed: 1427, flat: 0.7, sink: 0.4, x: 2.5, z: 1.5, color: C.rock, colorTop: C.rockPale });
    k.rock({ radius: 0.45, height: 0.28, sides: 6, rings: 2, seed: 1429, flat: 0.5, sink: 0.15, x: 3.6, z: -1.3, color: C.rock, colorTop: C.rockPale });
    k.rock({ radius: 0.35, height: 0.22, sides: 6, rings: 2, seed: 1433, flat: 0.5, sink: 0.12, x: -3.3, z: 1.7, color: C.rock, colorTop: C.rockPale });
    return k;
  },

  /**
   * Souche : ce qu'un bois laisse au sol après une coupe. Un cylindre bas et
   * large — le fût scié, pas planté — avec une racine cassée qui affleure,
   * seul détail qui l'empêche de se lire comme un rondin debout.
   */
  stump(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.32, radiusTop: 0.27, height: 0.45, radial: 7, color: C.wood, colorTop: C.woodPale });
    for (let i = 0; i < 5; i++) {
      const angle = i * Math.PI * 2 / 5;
      k.taper({ width: 0.18, depth: 0.6, height: 0.18, widthTop: 0.09, depthTop: 0.3,
        x: Math.sin(angle) * 0.3, z: Math.cos(angle) * 0.3, yaw: angle, color: C.bark });
    }
    k.cylinder({ radiusBottom: 0.18, radiusTop: 0.18, height: 0.005, radial: 7, y: 0.45, color: C.wood });
    k.cylinder({ radiusBottom: 0.14, radiusTop: 0.14, height: 0.006, radial: 7, y: 0.45, color: C.woodPale });
    return k;
  },

  /**
   * Touffe de joncs : plusieurs tiges fines et hautes, sans feuillage large —
   * ce qui la distingue d'un buisson. Fauchée en pointe (`radiusTop` quasi
   * nul), la base plus verte que la pointe séchée.
   */
  reedClump(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const stalks = [
      { x: 0, z: 0, h: 1.6, tilt: 0.04, yaw: 0.2 },
      { x: 0.12, z: 0.08, h: 1.4, tilt: -0.08, yaw: 1.1 },
      { x: -0.1, z: 0.05, h: 1.5, tilt: 0.1, yaw: 2.4 },
      { x: 0.05, z: -0.12, h: 1.3, tilt: -0.05, yaw: 3.6 },
      { x: -0.08, z: -0.1, h: 1.7, tilt: 0.07, yaw: 4.8 },
    ];
    for (const s of stalks) {
      k.cylinder({
        radiusBottom: 0.03,
        radiusTop: 0.004,
        height: s.h,
        radial: 5,
        x: s.x,
        z: s.z,
        tilt: s.tilt,
        yaw: s.yaw,
        color: C.leafOlive,
        colorTop: C.hay,
      });
    }
    return k;
  },

  /**
   * Touffe de canne de Provence (Arundo donax) : une dizaine de tiges de
   * 3 à 4 m, raides, à peine écartées, chacune garnie de longues feuilles
   * alternes qui partent à l'horizontale et retombent — c'est ce port, et le
   * jour entre les tiges, qui la distinguent d'une haie. Feuilles vert-gris,
   * pointes hautes et panicules séchées en fin d'été. Posée en massifs de
   * plusieurs touffes (`furniture/caneBrakes.js`).
   */
  caneClump(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    // Tirage figé : la forme du modèle, pas une graine de lieu.
    let state = 7;
    const draw = () => ((state = (state * 16807) % 2147483647) / 2147483647);
    const stems = 12;
    for (let i = 0; i < stems; i++) {
      const angle = i * 2.4 + draw() * 0.6;
      const radius = 0.06 + 0.7 * Math.sqrt((i + 0.5) / stems);
      const height = 2.8 + draw() * 1.1;
      const t = { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, tilt: 0.05 + draw() * 0.1, yaw: angle + Math.PI / 2 };
      k.cylinder({ radiusBottom: 0.022, radiusTop: 0.01, height, radial: 4, cap: false, color: C.caneStem, colorTop: C.caneLeaf, ...t });
      // Plumet sur trois tiges : deux lames larges croisées qui retombent,
      // pas une pique.
      if (i % 3 === 1) {
        const top = Kit.transform([0, height, 0], t);
        const lean = draw() * Math.PI * 2;
        for (const turn of [0, Math.PI / 2]) {
          const dx = Math.cos(lean), dz = Math.sin(lean);
          const wx = -Math.sin(lean + turn) * 0.1, wz = Math.cos(lean + turn) * 0.1;
          const mid = [top[0] + dx * 0.15, top[1] + 0.25, top[2] + dz * 0.15];
          const tip = [top[0] + dx * 0.4, top[1] + 0.2, top[2] + dz * 0.4];
          k.tri(top, [mid[0] + wx, mid[1], mid[2] + wz], [mid[0] - wx, mid[1], mid[2] - wz], C.caneTop);
          k.tri([mid[0] - wx, mid[1], mid[2] - wz], [mid[0] + wx, mid[1], mid[2] + wz], tip, C.caneTop);
        }
      }
      // Feuilles alternes sur toute la tige, plus longues à mi-hauteur.
      const side = draw() * Math.PI * 2;
      const leaves = 6;
      for (let j = 0; j < leaves; j++) {
        const f = 0.22 + (j / (leaves - 1)) * 0.74;
        const a = Kit.transform([0, height * f, 0], t);
        const dir = side + (j % 2) * Math.PI + (draw() - 0.5) * 0.9;
        const dx = Math.cos(dir), dz = Math.sin(dir);
        const length = (0.55 + draw() * 0.3) * (1.15 - Math.abs(f - 0.55) * 0.8);
        const w = 0.06;
        const wx = -dz * w, wz = dx * w;
        const mid = [a[0] + dx * length * 0.45, a[1] + 0.08 + (1 - f) * 0.1, a[2] + dz * length * 0.45];
        const tip = [a[0] + dx * length, a[1] - 0.15 - draw() * 0.2, a[2] + dz * length];
        const leaf = C.caneLeaf;
        k.tri([a[0] - wx, a[1], a[2] - wz], [a[0] + wx, a[1], a[2] + wz], [mid[0] + wx, mid[1], mid[2] + wz], leaf);
        k.tri([a[0] - wx, a[1], a[2] - wz], [mid[0] + wx, mid[1], mid[2] + wz], [mid[0] - wx, mid[1], mid[2] - wz], leaf);
        k.tri([mid[0] - wx, mid[1], mid[2] - wz], [mid[0] + wx, mid[1], mid[2] + wz], tip, j >= leaves - 2 && j % 2 ? C.caneTop : leaf);
      }
    }
    return k;
  },

  /**
   * Figuier de Barbarie (Opuntia) : des raquettes ovales plates, chacune
   * née sur le bord haut d'une autre, qui s'ouvrent en éventail et font face
   * de tous côtés — c'est l'empilement de disques, pas un volume, qui le fait
   * reconnaître. Raquettes vert-de-gris, les basses plus jaunes, quelques
   * figues rouge sombre sur le bord des plus hautes. Environ 1,3 m sur 2 m à
   * l'échelle 1, posé plus grand (`NATURALIZED_SOWING`).
   */
  pricklyPear(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    // Tirage figé : la forme du modèle, pas une graine de lieu.
    let state = 11;
    const draw = () => ((state = (state * 16807) % 2147483647) / 2147483647);
    const RIM = 8;
    const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const at = (o, u, du, v, dv) => [o[0] + u[0] * du + v[0] * dv, o[1] + u[1] * du + v[1] * dv, o[2] + u[2] * du + v[2] * dv];

    const pad = (base, up, facing, length, depth) => {
      const v = unit(up);
      const f = [Math.cos(facing), 0, Math.sin(facing)];
      const dot = f[0] * v[0] + f[2] * v[2];
      const u = unit([f[0] - dot * v[0], -dot * v[1], f[2] - dot * v[2]]);
      const n = cross(u, v);
      const width = length * 0.72;
      const center = at(base, v, length / 2, u, 0);
      const rim = [];
      for (let i = 0; i < RIM; i++) {
        const a = -Math.PI / 2 + (i / RIM) * Math.PI * 2;
        rim.push(at(center, u, Math.cos(a) * width / 2, v, Math.sin(a) * length / 2));
      }
      // La raquette est bombée : deux éventails autour d'un centre décollé.
      const bulge = length * 0.06;
      const front = at(center, n, bulge, v, 0);
      const back = at(center, n, -bulge, v, 0);
      const color = depth === 0 ? C.pricklyPearPadOld : (depth + rim.length + Math.round(facing * 3)) % 3 ? C.pricklyPearPad : C.pricklyPearPadDeep;
      // Normales penchées vers le dehors et le haut du dôme, comme un
      // feuillage : une raquette dos au soleil ne doit pas virer au noir.
      const out = unit([center[0], center[1] + 0.6, center[2]]);
      const soft = (sign) => unit([n[0] * sign * 0.35 + out[0] * 0.65, n[1] * sign * 0.35 + out[1] * 0.65, n[2] * sign * 0.35 + out[2] * 0.65]);
      const front3 = soft(1), back3 = soft(-1);
      const setLast = (normal) => k.normals.splice(k.normals.length - 9, 9, ...normal, ...normal, ...normal);
      for (let i = 0; i < RIM; i++) {
        const a = rim[i], b = rim[(i + 1) % RIM];
        k.tri(front, a, b, color);
        setLast(front3);
        k.tri(back, b, a, color);
        setLast(back3);
      }
      return { center, u, v, n, width, length, facing };
    };

    const grow = (parent, depth) => {
      if (depth > 2) return;
      const children = depth === 0 ? 3 : draw() < 0.3 * depth ? 1 : 2;
      for (let c = 0; c < children; c++) {
        // Point d'attache sur le bord haut, un peu rentré dans la raquette.
        const side = children === 1 ? (draw() - 0.5) * 0.8 : (c === 0 ? -1 : 1) * (0.35 + draw() * 0.4);
        const a = Math.PI / 2 - side * 1.1;
        const base = at(parent.center, parent.u, Math.cos(a) * parent.width * 0.42, parent.v, Math.sin(a) * parent.length * 0.42);
        // Éventail dans le plan de la raquette mère, plus ouvert vers le haut.
        const spread = side * (0.75 + depth * 0.15);
        const up = unit([
          parent.v[0] * Math.cos(spread) + parent.u[0] * Math.sin(spread),
          parent.v[1] * Math.cos(spread) + parent.u[1] * Math.sin(spread) + 0.05,
          parent.v[2] * Math.cos(spread) + parent.u[2] * Math.sin(spread),
        ]);
        const facing = parent.facing + (draw() - 0.5) * 2.2;
        const length = parent.length * (0.82 + draw() * 0.18);
        const child = pad(base, up, facing, length, depth + 1);
        if (depth === 2 && draw() < 0.3) fruits(child);
        grow(child, depth + 1);
      }
    };

    const fruits = (p) => {
      const count = 1 + Math.floor(draw() * 3);
      for (let i = 0; i < count; i++) {
        const a = Math.PI / 2 + (i - (count - 1) / 2) * 0.45;
        const o = at(p.center, p.u, Math.cos(a) * p.width * 0.5, p.v, Math.sin(a) * p.length * 0.5);
        const tip = at(o, p.v, 0.07, p.u, 0);
        const r = 0.025;
        const w0 = at(o, p.u, r, p.n, 0), w1 = at(o, p.n, r, p.u, 0), w2 = at(o, p.u, -r, p.n, 0), w3 = at(o, p.n, -r, p.u, 0);
        k.tri(tip, w0, w1, C.pricklyPearFruit);
        k.tri(tip, w1, w2, C.pricklyPearFruit);
        k.tri(tip, w2, w3, C.pricklyPearFruit);
        k.tri(tip, w3, w0, C.pricklyPearFruit);
      }
    };

    // Quatre troncs de raquettes qui partent du sol en s'écartant.
    const roots = 4;
    for (let i = 0; i < roots; i++) {
      const dir = i * 1.6 + draw() * 0.5;
      const lean = 0.35 + draw() * 0.4;
      const base = [Math.cos(dir) * 0.12, -0.04, Math.sin(dir) * 0.12];
      const up = [Math.cos(dir) * Math.sin(lean), Math.cos(lean), Math.sin(dir) * Math.sin(lean)];
      const root = pad(base, up, dir + Math.PI / 2 + (draw() - 0.5) * 0.6, 0.38 + draw() * 0.06, 0);
      grow(root, 0);
    }
    return k;
  },

  /**
   * Euphorbe arborescente (Euphorbia dendroides) : un buisson de 1,4 m sur 2,
   * plus large que haut, bâti des mêmes lobes que les buissons de la lande
   * (`treePrototype`, comme l'ajonc) — un amas vert-jaune posé au sol, taché
   * du jaune des cyathes.
   *
   * Ses normales sont dressées, comme celles du feuillage
   * (`uprightNormals`) : c'est l'ombrage par facette du mobilier qui faisait
   * prendre l'ancien dôme pour un rocher. Le volume se lit alors par ses
   * couleurs, sombres en bas et claires en haut, comme une lande.
   */
  treeSpurge(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    const HEIGHT = 1.4, WIDTH = 2.1;
    const crown = treePrototype(
      {
        kind: 'treeSpurge', hue: { r: 1, g: 1, b: 1 }, trunk: 0, heightM: [HEIGHT, HEIGHT],
        volume: { lobes: 6, spread: 1.4, crownY: 0.3, rise: 0.9, colorVariation: 0.1, tipColor: C.spurgeFlower },
      },
      1601,
      { leaf: C.spurgeLeaf, bark: C.spurgeLeaf },
    );
    // Le prototype tient dans une boîte unité (largeur 0,94) : on le pose à la
    // taille du buisson, à même le sol comme une lande.
    const up = [0, 1, 0];
    for (let i = 0; i < crown.positions.length; i += 9) {
      const tri = [0, 3, 6].map((o) => [
        (crown.positions[i + o] * WIDTH) / 0.94,
        crown.positions[i + o + 1] * HEIGHT,
        (crown.positions[i + o + 2] * WIDTH) / 0.94,
      ]);
      k.tri(tri[0], tri[1], tri[2], crown.colors.slice(i, i + 3));
      k.normals.splice(k.normals.length - 9, 9, ...up, ...up, ...up);
    }
    return k;
  },

  /** Agave (Agave americana) : une rosette bleu-grise d'environ 1 m sur 2,4. */
  agave(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    agaveRosette(k, C);
    return k;
  },

  /**
   * Agave en fleur : la même rosette et sa hampe de 6,5 m en candélabre,
   * rameaux relevés qui portent des grappes jaunes — la silhouette qu'on voit
   * de loin sur un coteau.
   */
  agaveFlowering(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    agaveRosette(k, C);
    const height = 6.5;
    k.cylinder({ radiusBottom: 0.09, radiusTop: 0.03, height, radial: 6, color: C.agaveStalk });
    const branches = 9;
    for (let i = 0; i < branches; i++) {
      const f = i / (branches - 1);
      const y = 3.2 + f * 3.0;
      const azimuth = i * 2.4;
      const length = 0.85 - f * 0.55;
      const tip = stemTo(k, [0, y, 0], 1.15, azimuth, length, 0.025, C.agaveStalk);
      k.rock({ radius: 0.24 - f * 0.08, height: 0.2, sides: 5, rings: 2, seed: 1701 + i, color: C.agaveFlower, x: tip[0], y: tip[1] - 0.05, z: tip[2] });
    }
    return k;
  },

  /**
   * Bois flotté : un rondin échoué, jamais entier — un fragment cassé posé à
   * côté, décentré, pour que la paire ne se lise pas comme une seule pièce
   * tombée droite.
   */
  driftwood(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({
      radiusBottom: 0.14,
      radiusTop: 0.09,
      height: 1.8,
      radial: 6,
      y: 0.12,
      tilt: Math.PI / 2,
      color: C.woodPale,
      colorTop: C.woodPale,
    });
    k.cylinder({
      radiusBottom: 0.07,
      radiusTop: 0.05,
      height: 0.7,
      radial: 5,
      x: 0.5,
      z: 0.6,
      y: 0.06,
      tilt: Math.PI / 2,
      yaw: 0.6,
      color: C.woodPale,
      colorTop: C.wood,
    });
    return k;
  },

  /** Pied de vigne : le bâton qui relie le feuillage d'un rang (`vineRow`) au sol. */
  vineStock(C = DEFAULT_COLORS) {
    const k = new Kit(C);
    k.cylinder({ radiusBottom: 0.06, radiusTop: 0.05, height: 0.65, radial: 5, color: C.vineWood });
    return k;
  },
};

/**
 * Les trois feux d'un boîtier : hauteur, couleur allumée, couleur au repos.
 *
 * Partagé entre la pièce (qui pose les verres éteints) et `furnitureLayer` (qui
 * en allume un à la fois) : les deux ne peuvent donc pas diverger d'un
 * centimètre.
 */
const trafficLensesFor = (C) => [
  { y: 3.07, color: C.red, dark: C.redDark },
  { y: 2.79, color: C.signalAmber, dark: C.amberDark },
  { y: 2.51, color: C.signalGreen, dark: C.greenDark },
];

/** Avancée de la lentille allumée devant le boîtier, en mètres. */
export const TRAFFIC_LENS_REACH_M = 0.2;

/**
 * Sections balayées le long des polylignes (`appendProfile`). Décrites en
 * mètres, `across` compté à gauche de la marche, `up` depuis le sol.
 *
 * Les couleurs descendent du pied vers la crête : un pied plus sombre suffit à
 * ancrer l'objet au sol, là où une couleur unique le fait flotter.
 */
const profilesFor = (C) => ({
  /**
   * Haie de bocage : 1,8 m. La section n'est que le gabarit (largeur, hauteur,
   * couleurs) des lobes de feuillage de `appendFoliageRow`.
   */
  hedge: [
    { across: -0.5, up: 0, color: C.leafDeep },
    { across: -0.74, up: 0.7, color: C.leafDeep },
    { across: -0.5, up: 1.5, color: C.leafOlive },
    { across: -0.12, up: 1.85, color: C.leafSpring },
    { across: 0.38, up: 1.66, color: C.leafOlive },
    { across: 0.68, up: 0.82, color: C.leafBlue },
    { across: 0.52, up: 0, color: C.leafDeep },
  ],

  /** Rang de vigne : un feuillage continu, décollé du sol. */
  vineRow: [
    { across: -0.28, up: 0.35, color: C.vineLeafDeep },
    { across: -0.34, up: 0.9, color: C.vineLeaf },
    { across: 0, up: 1.25, color: C.vineLeafLight },
    { across: 0.34, up: 0.9, color: C.vineLeaf },
    { across: 0.28, up: 0.35, color: C.vineLeafDeep },
  ],

  /**
   * Rang de lavande : une petite haie basse et étroite, l'épi violet en
   * crête. C'est le rang, pas le buisson isolé, qui fait reconnaître un
   * champ de lavande.
   */
  lavenderRow: [
    { across: -0.22, up: 0, color: C.leafDeep },
    { across: -0.24, up: 0.32, color: C.lavenderLeaf },
    { across: 0, up: 0.52, color: C.lavenderBloom },
    { across: 0.24, up: 0.32, color: C.lavenderLeaf },
    { across: 0.22, up: 0, color: C.leafDeep },
  ],

  /**
   * Garde-corps en bois : deux lisses rondes sur poteaux, le parapet des routes
   * forestières et des ouvrages de montagne. Il remplace la glissière métallique
   * là où celle-ci ferait autoroute.
   */
  woodRail: [
    { across: -0.06, up: 0.42, color: C.wood },
    { across: -0.08, up: 0.56, color: C.woodPale },
    { across: 0.08, up: 0.56, color: C.wood },
    { across: 0.06, up: 0.42, color: C.wood },
  ],
  woodRailTop: [
    { across: -0.07, up: 0.82, color: C.woodPale },
    { across: -0.09, up: 0.96, color: C.woodPale },
    { across: 0.09, up: 0.96, color: C.wood },
    { across: 0.07, up: 0.82, color: C.wood },
  ],

  /** Muret de pierre sèche : 0,9 m, fruit léger, couronnement débordant. */
  dryStoneWall: [
    { across: -0.32, up: 0, color: C.stoneDark },
    { across: -0.26, up: 0.78, color: C.stone },
    { across: -0.3, up: 0.92, color: C.stone },
    { across: 0.3, up: 0.92, color: C.stone },
    { across: 0.26, up: 0.78, color: C.stone },
    { across: 0.32, up: 0, color: C.stoneDark },
  ],

  /**
   * Lisse de glissière, profil en W simplifié. Deux bosses seraient plus
   * fidèles ; à cette taille elles se referment en un trait, alors qu'une
   * arête franche à mi-hauteur accroche encore la lumière.
   */
  guardrailBeam: [
    { across: -0.04, up: 0.5, color: C.steelDark },
    { across: -0.09, up: 0.63, color: C.galvanised },
    { across: -0.04, up: 0.75, color: C.galvanised },
    { across: 0.04, up: 0.75, color: C.steel },
    { across: 0.09, up: 0.63, color: C.steel },
    { across: 0.04, up: 0.5, color: C.steelDark },
  ],

  /** Fil de fer barbelé : trois brins, section en losange minuscule. */
  wire: [
    { across: -0.02, up: 0, color: C.steelDark },
    { across: 0, up: 0.02, color: C.galvanised },
    { across: 0.02, up: 0, color: C.steelDark },
    { across: 0, up: -0.02, color: C.steelDark },
  ],
});

/** Terrain du `stadium`, en mètres, tribunes non comprises. */
export const STADIUM_PITCH_M = { width: 68, length: 105 };

/** Hauteurs des trois brins d'une clôture barbelée, en mètres. */
export const BARBED_WIRE_HEIGHTS = [0.55, 0.85, 1.15];

/**
 * L'ouvrage qui porte une chaussée sur un versant : le mur de soutènement du
 * remblai, en aval. Pas décrit par une section fixe — sa hauteur change le
 * long du tracé (voir `appendVariableWall`, `levelRow`) : il descend de la
 * rive aval jusqu'au sol et porte la glissière.
 *
 * Il n'a pas d'équivalent en amont, et c'est délibéré : une chaussée taillée
 * dans un versant n'est pas bordée d'un mur du côté haut, elle est bordée de
 * la roche qu'on a entaillée (`rockCutFor`).
 */
const wallSpecsFor = (C) => ({
  fill: {
    thickness: 0.6,
    coping: 0.08,
    colorFoot: C.stoneDark,
    colorTop: C.stone,
    crown: 0,
    maxHeight: 12,
    /**
     * Grain low poly du parement (`facetJitter`), plus discret que celui de la
     * roche : un facteur d'épaisseur et un fruit, en mètres par mètre de
     * hauteur. Tous deux ne jouent que côté vide.
     */
    grain: { thickness: [0.8, 1.3], batter: [0, 0.1] },
  },
});

/**
 * La falaise du déblai : ce que la chaussée longe du côté amont, une fois le
 * versant entaillé. Pas un ouvrage maçonné — de la roche, donc ni épaisseur ni
 * couronnement, et un fruit léger au lieu d'un parement vertical.
 *
 * `batter` est ce fruit : le recul de l'arase par mètre de hauteur. À 0,22, une
 * paroi de quatre mètres recule de quatre-vingt-dix centimètres — un rocher
 * taillé se tient presque droit.
 */
const rockCutFor = (C) => ({
  batter: 0.22,
  /** Recul minimal : sous cette valeur, la paroi se lirait comme une plaque. */
  minReach: 0.5,
  /** Débord du raccord au-dessus du versant qu'il rejoint, en mètres. */
  crown: 0.3,
  /** Plafond : au-delà, ce n'est plus la route qui a taillé le versant. */
  maxHeight: 14,
  /** Cassure de la face : hauteur en part de la paroi, saillie en part du fruit. */
  breakUp: 0.58,
  breakOut: 0.45,
  /**
   * Le dos de la falaise, qui couvre le talus du raccord : où il se lit (en
   * part de sa largeur) et où il se tient entre ce talus et la ligne du
   * terrain naturel (0 : posé sur le talus, 1 : tendu jusqu'au naturel).
   * Tendu, il prolonge le versant au-dessus du talus ; posé, il creuse
   * derrière l'arase une marche qui se lit comme une table de roche. Il est
   * donc presque tendu, et peint de la couleur du sol (`colorCap`) : seule la
   * face reste de la roche, comme au bord d'une vraie tranchée.
   */
  shelfAt: 0.45,
  bank: 0.95,
  /**
   * Le grain low poly de la paroi : l'intervalle de chaque tirage fait ligne
   * par ligne (`facetJitter`). Des valeurs de forme, pas des tolérances :
   * élargies, la roche est plus déchiquetée ; resserrées, la paroi est sciée.
   *
   * `reach`, `breakUp`, `breakOut` et `bank` sont des facteurs de la cote
   * qu'ils bruitent, `crest` une part de la hauteur de la paroi, `foot` et
   * `capOut` des mètres. L'ordre des canaux fixe leurs tirages.
   */
  grain: {
    crest: [0, 0.28],
    reach: [0.3, 1.7],
    breakUp: [0.75, 1.25],
    breakOut: [0.55, 1.45],
    foot: [0, 0.45],
    capOut: [0, 1],
    bank: [0.85, 1.05],
  },
  colorFoot: C.rockDark,
  colorBreak: C.rock,
  colorTop: C.rockPale,
});

/**
 * Grain low poly du muret de pierre sèche (`facetJitter`) : hauteur et
 * épaisseur relatives, débattement de l'axe en mètres. Discret : c'est un
 * ouvrage appareillé.
 */
const DRY_STONE_WALL_GRAIN = { up: [0.94, 1.06], across: [0.92, 1.08], lateral: [-0.04, 0.04] };

/** Tout ce que le mobilier tire de son nuancier (sections balayées, ouvrages de soutènement, feux), mémorisé sur le nuancier lui-même. */
const SPECS_CACHE = new WeakMap();

/**
 * Nuanciers dérivés d'une pierre de pays, mémorisés par nuancier puis par
 * teinte. Une teinte est un tableau, donc jamais comparable par référence : la
 * clé est sa forme écrite.
 */
const STONED_CACHE = new WeakMap();

/** Tons du nuancier qui sont la pierre ou la roche du pays, donc teintés par sa géologie. */
const STONE_TONES = ['stone', 'stoneDark', 'rock', 'rockPale', 'rockDark'];

/**
 * Les formes du catalogue qui emploient un ton de pierre ou de roche : celles
 * que `furnitureColorsForStone` change. Relevées en construisant chaque forme
 * sur un nuancier espion plutôt que listées à la main — une forme nouvelle en
 * pierre suit la géologie sans qu'on y pense.
 *
 * @param {Object} [colors] Nuancier du thème.
 * @param {string[]} [names] Formes à examiner ; toutes par défaut.
 * @returns {string[]}
 */
export function stoneFurnitureItems(colors = defaultTheme.furniture.colors, names = Object.keys(FURNITURE_BUILDERS)) {
  const tones = new Set(STONE_TONES);
  return names.filter((name) => {
    let used = false;
    const spy = new Proxy(colors, {
      get(target, key) {
        if (tones.has(key)) used = true;
        return target[key];
      },
    });
    FURNITURE_BUILDERS[name](spy);
    return used;
  });
}

/**
 * Le nuancier dans la pierre du pays.
 *
 * Seuls les tons de pierre et de roche bougent (`STONE_TONES`), la mousse non :
 * les sections balayées qui en sont faites (muret de pierre sèche, mur de
 * soutènement, paroi de déblai) et les formes du catalogue en pierre
 * (`stoneFurnitureItems` : calvaire, lavoir, moulin, rochers…) changent. Du
 * bâti, seuls l'église et le château lisent la géologie (`regionalLookFor`).
 *
 * La teinte vient de `stoneTintFor`, la même que le shader de terrain applique
 * à la roche : un causse blanc porte des murets, des calvaires et des rochers
 * blancs.
 *
 * @param {Object} colors Nuancier du thème (`theme.furniture.colors`).
 * @param {number[]} tint Facteur par canal, en espace linéaire.
 * @returns {Object} le même nuancier quand la teinte est neutre.
 */
export function furnitureColorsForStone(colors, tint) {
  if (!Array.isArray(tint) || tint.every((factor) => factor === 1)) return colors;
  let byTint = STONED_CACHE.get(colors);
  if (!byTint) {
    byTint = new Map();
    STONED_CACHE.set(colors, byTint);
  }
  const key = tint.join(',');
  let stoned = byTint.get(key);
  if (!stoned) {
    stoned = { ...colors };
    for (const tone of STONE_TONES) {
      if (colors[tone]) stoned[tone] = colors[tone].map((channel, i) => channel * tint[i]);
    }
    byTint.set(key, stoned);
  }
  return stoned;
}

/** Les sections balayées, dans la pierre du pays (`furnitureColorsForStone`). */
export function furnitureSpecsForStone(colors, tint) {
  return furnitureSpecsFor(furnitureColorsForStone(colors, tint));
}

export function furnitureSpecsFor(colors = defaultTheme.furniture.colors) {
  let specs = SPECS_CACHE.get(colors);
  if (!specs) {
    specs = Object.freeze({
      profiles: profilesFor(colors),
      wallSpecs: wallSpecsFor(colors),
      rockCut: rockCutFor(colors),
      trafficLenses: trafficLensesFor(colors),
      dryStoneWallGrain: DRY_STONE_WALL_GRAIN,
    });
    SPECS_CACHE.set(colors, specs);
  }
  return specs;
}

/**
 * Construit le catalogue, ou les seules formes nommées.
 * @param {Object} THREE
 * @param {Object} [colors] Nuancier du thème.
 * @param {string[]} [names] Formes à construire ; toutes par défaut.
 * @param {Object} [placeNameSign] Gabarit du panneau d’entrée, partagé avec son texte.
 * @param {Object} [furniture] Gabarits et balises de la tranche mobilier du thème.
 * @returns {Record<string, Object>} géométrie par nom.
 */
export function createFurnitureGeometries(
  THREE,
  colors = defaultTheme.furniture.colors,
  names = Object.keys(FURNITURE_BUILDERS),
  placeNameSign = defaultTheme.furniture.placeNameSign,
  furniture = defaultTheme.furniture
) {
  const out = {};
  for (const name of names) {
    out[name] = FURNITURE_BUILDERS[name](colors, name === 'signPlaceName' ? placeNameSign : furniture).toGeometry(THREE, `furniture-${name}`);
  }
  return out;
}

/**
 * Verre allumé de chaque lampadaire, par forme : la surcouche de nuit, dessinée
 * aux matrices des lampadaires. `colors` : la teinte allumée, par forme.
 */
export function createLampGlassGeometries(THREE, colors) {
  const out = {};
  for (const [name, build] of Object.entries(LAMP_GLASS)) {
    const k = new Kit();
    build(k, colors[name]);
    out[name] = k.toGeometry(THREE, `furniture-${name}-glass`);
  }
  return out;
}

/**
 * Matériau du verre allumé, comme les fenêtres du bâti : non éclairé, additif,
 * opacité réglée par la nuit. Décalé vers la caméra pour passer devant le verre
 * opaque qu'il recouvre exactement.
 */
export function createLampGlassMaterial(THREE) {
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
  material.name = 'furniture-lamp-glass';
  return material;
}

/**
 * Matériau unique du mobilier : couleurs de sommet, éclairage lambertien, un
 * seul programme GPU pour tout le catalogue. `DoubleSide` : les sections
 * balayées ouvertes (talus, câbles) n'ont pas d'intérieur, et le sens de
 * leur normale dépend d'un contour qu'on ne contrôle pas. Les pièces posées
 * à même un champ y suivent le grain low poly du sol par leur géométrie
 * (`setGroundGrain`), ancré par `groundOrigin` (`TerrainMaterials.groundOrigin`) :
 * un programme à part coûtait une compilation de plus. `farSink` : la descente
 * au loin (`createFarSink`), pour une couche dont toutes les pièces s'effacent.
 */
export function createFurnitureMaterial(THREE, { foliage = false, groundOrigin = null, farSink = createFarSink('smallItems') } = {}) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.name = 'furniture';
  // Vent du feuillage, pesé par sommet (`setWindSway`) : seules les plantes
  // du catalogue ondulent, dans le même programme que le reste.
  const wind = createWindUniforms(1);
  // `??=` : les faux matériaux des tests n'ont pas de `userData`.
  (material.userData ??= {}).wind = wind;
  material.onBeforeCompile = (shader) => {
    installGroundGrain(shader, THREE, { perInstance: true, origin: groundOrigin });
    installFoliageWind(shader, wind, { weightAttribute: WIND_SWAY_ATTRIBUTE });
    installFarSink(shader, farSink, { perVertex: true });
    if (foliage) installFoliageLighting(shader, THREE);
  };
  // Les rangs de feuillage (haies, vignes) s'éclairent comme les buissons.
  if (foliage) {
    material.name = 'furniture-foliage';
    material.customProgramCacheKey = () => 'furniture-foliage';
  }
  // Sans l'attribut, une géométrie ne prend ni grain ni vent, quelle que soit la valeur générique laissée par un autre programme.
  material.defaultAttributeValues = { [GROUND_GRAIN_ATTRIBUTE]: [0, 0], [WIND_SWAY_ATTRIBUTE]: [0], [FAR_SINK_ATTRIBUTE]: [0] };
  return material;
}

/** Attribut de sommet portant la flexion au vent d'une forme du mobilier. */
export const WIND_SWAY_ATTRIBUTE = 'aWindSway';

/**
 * Fait onduler au vent une forme du mobilier (`WIND_SWAY_ITEMS`), comme le
 * feuillage : déplacement en carré de la hauteur, pied planté.
 * @param {Object} THREE
 * @param {Object} geometry Géométrie de la forme, partagée par ses instances.
 * @param {number} sway Déplacement de la pointe par mètre² de hauteur, au vent ordinaire.
 */
export function setWindSway(THREE, geometry, sway) {
  if (geometry.attributes[WIND_SWAY_ATTRIBUTE]) return;
  const values = new Float32Array(geometry.attributes.position.count).fill(sway);
  geometry.setAttribute(WIND_SWAY_ATTRIBUTE, new THREE.BufferAttribute(values, 1));
}

/**
 * Fait suivre à une forme posée à même un champ (`GROUND_GRAIN_ITEMS`) le
 * grain low poly de la matière sous elle, sans quoi la bosse du terrain
 * l'enterre à moitié.
 * @param {Object} THREE
 * @param {Object} geometry Géométrie de la forme, partagée par ses instances.
 * @param {{grainCellM:number, grainAmplitudeM:number}} surface Entrée de `SURFACE_LOOK`.
 */
export function setGroundGrain(THREE, geometry, surface) {
  if (geometry.attributes[GROUND_GRAIN_ATTRIBUTE]) return;
  const count = geometry.attributes.position.count;
  const values = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    values[i * 2] = surface.grainCellM;
    values[i * 2 + 1] = surface.grainAmplitudeM;
  }
  geometry.setAttribute(GROUND_GRAIN_ATTRIBUTE, new THREE.BufferAttribute(values, 2));
}

/** Part d'opacité de la bâche de serre : assez pour lire « plastique tendu », pas assez pour perdre la silhouette à distance. */
export const GREENHOUSE_OPACITY = 0.82;

/**
 * Matériau à part pour la serre, seule pièce du catalogue qui doit se voir
 * au travers : le matériau commun est opaque et partagé, y ajouter
 * `transparent: true` rendrait translucide jusqu'au dernier lampadaire.
 */
export function createFurnitureGreenhouseMaterial(THREE) {
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: GREENHOUSE_OPACITY,
  });
  material.name = 'furniture-greenhouse';
  return material;
}

/** Vitesse angulaire du rotor à son régime nominal, en radians/seconde (~14 tr/min, haut de la fourchette réelle). */
const ROTOR_MAX_ANGULAR_SPEED = (14 / 60) * Math.PI * 2;

/** Vitesse du vent que représente `weather.wind = 1`, en km/h (~la vitesse de mise en drapeau d'une vraie éolienne). */
const WIND_SPEED_MAX_KMH = 90;

/** Sous ce seuil, le rotor ne tourne pas (valeur demandée, plus basse que le démarrage réel d'une éolienne). */
const ROTOR_CUT_IN_KMH = 5;

/**
 * Au-delà de ce vent, le rotor tourne à `ROTOR_MAX_ANGULAR_SPEED` et n'accélère
 * plus : une éolienne régule son régime au-delà de sa vitesse de vent nominale
 * en orientant ses pales, elle ne s'emballe pas avec la tempête.
 *
 * Une éolienne réelle atteint plutôt son régime vers 45 km/h ; ici, la brise
 * ordinaire du thème (22,5 km/h — `DEFAULT_WEATHER.wind`) doit déjà se voir
 * tourner sans qu'on force le vent au maximum dans la démo, donc 25 km/h :
 * la forme de la courbe (démarrage lent, montée en cube) reste celle d'une
 * vraie éolienne, seule l'échelle est resserrée pour rester lisible depuis
 * une caméra qui roule.
 */
const ROTOR_RATED_KMH = 25;

/**
 * Vitesse angulaire du rotor pour une force de vent donnée (`weather.wind`,
 * 0-1). Nul sous le seuil de démarrage, puis une montée **cubique** — lente
 * au débrayage, de plus en plus rapide ensuite — jusqu'au régime nominal :
 * c'est la forme de la courbe de puissance d'une éolienne réelle entre son
 * démarrage et son vent nominal, pas une rampe linéaire.
 *
 * @param {number} force `weather.wind`, de 0 à 1.
 * @returns {number} radians/seconde.
 */
function rotorAngularSpeed(force) {
  const f = Number.isFinite(force) ? Math.min(1, Math.max(0, force)) : 0;
  const kmh = f * WIND_SPEED_MAX_KMH;
  if (kmh <= ROTOR_CUT_IN_KMH) return 0;
  const t = Math.min(1, (kmh - ROTOR_CUT_IN_KMH) / (ROTOR_RATED_KMH - ROTOR_CUT_IN_KMH));
  return ROTOR_MAX_ANGULAR_SPEED * t * t * t;
}

/**
 * Matériau du mobilier, avec un rotor qui tourne. Séparé de
 * `createFurnitureMaterial` : l'attribut `aSpin` n'existe que sur la
 * géométrie de l'éolienne, le brancher sur le matériau commun ferait
 * chercher un attribut absent sur chaque poteau. Rotation au sommet, comme
 * le vent du feuillage (`foliageMaterial`).
 */
export function createFurnitureRotorMaterial(THREE) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.name = 'furniture-rotor';

  const uniforms = { uRotorAngle: { value: 0 } };
  material.userData.rotor = { uRotorAngle: uniforms.uRotorAngle, angle: 0 };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRotorAngle = uniforms.uRotorAngle;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n attribute float ${ROTOR_SPIN_ATTRIBUTE};\n uniform float uRotorAngle;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         if (${ROTOR_SPIN_ATTRIBUTE} > 0.5) {
           // Rotation dans le plan (x, y), pivot au moyeu — voir
           // WIND_TURBINE_HUB_M et la pose des pales dans windTurbine.
           float c = cos(uRotorAngle);
           float s = sin(uRotorAngle);
           float rx = transformed.x;
           float ry = transformed.y - ${WIND_TURBINE_HUB_M.toFixed(1)};
           transformed.x = rx * c - ry * s;
           transformed.y = rx * s + ry * c + ${WIND_TURBINE_HUB_M.toFixed(1)};
         }`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
         if (${ROTOR_SPIN_ATTRIBUTE} > 0.5) {
           float c = cos(uRotorAngle);
           float s = sin(uRotorAngle);
           float nx = objectNormal.x;
           float ny = objectNormal.y;
           objectNormal.x = nx * c - ny * s;
           objectNormal.y = nx * s + ny * c;
         }`
      );
  };
  material.customProgramCacheKey = () => 'furniture-rotor';

  return material;
}

/**
 * Fait avancer le rotor d'un matériau créé par `createFurnitureRotorMaterial`.
 *
 * @param {Object} material
 * @param {number} delta Secondes écoulées.
 * @param {number} force Force du vent, de 0 à 1 (`weather.wind`) — c'est elle
 *        qui pilote la vitesse, pas une constante : un rotor tourne à la
 *        vitesse que lui donne le vent, immobile en dessous du seuil de
 *        démarrage, plafonné à son régime nominal au-delà (voir
 *        `rotorAngularSpeed`).
 */
export function advanceFurnitureRotor(material, delta, force) {
  const rotor = material?.userData?.rotor;
  if (!rotor || !Number.isFinite(delta)) return;
  const speed = rotorAngularSpeed(force);
  rotor.angle = (rotor.angle + delta * speed) % (Math.PI * 2);
  rotor.uRotorAngle.value = rotor.angle;
}

/** Hauteur et avancée de la lanterne, déduites de la crosse (changer `LAMP_ARC` déplace du même coup le halo et la nappe). */
export const LAMP_HEAD_HEIGHT_M = lampArcAt(1).y - 0.16;
export const LAMP_HEAD_REACH_M = lampArcAt(1).z + LAMP_ARC.lantern;

/** Où accrocher halo et nappe selon le modèle : hauteur, et avancée vers la chaussée. */
export function lampHeadFor(kind) {
  if (kind === 'streetLampClassic') return { height: LAMP_CLASSIC_HEAD_M, reach: 0 };
  return { height: LAMP_HEAD_HEIGHT_M, reach: LAMP_HEAD_REACH_M };
}

/** Quadrilatère du halo d'un point lumineux (un panneau, pas une sphère : un halo est atmosphérique, sans volume, toujours face caméra). */
export function createGlowGeometry(THREE) {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.name = 'furniture-glow';
  return geometry;
}

/**
 * Matériau des halos nocturnes : additif (un halo ajoute de la lumière),
 * sans écriture de profondeur (deux halos qui se recouvrent ne s'excluent
 * pas). Dégradé radial calculé dans le shader, pas porté par une texture.
 * Panneau orienté face caméra dans le vertex shader, pour garder
 * l'instanciation (des `Sprite` imposeraient un objet par lampadaire).
 *
 * La teinte par instance ne se demande pas, elle se constate : dès qu'un
 * `InstancedMesh` reçoit un `instanceColor`, three définit
 * `USE_INSTANCING_COLOR` et déclare lui-même l'attribut — le redéclarer ici
 * fait échouer la compilation. Un maillage sans `instanceColor` retombe sur
 * `uColor` (le cas du lampadaire), qui est la bonne valeur, pas un repli.
 */
export function createGlowMaterial(THREE, { color = [1, 0.86, 0.6] } = {}) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide, // deux faces coûtent zéro ici, évite qu'un halo disparaisse sous un angle
    blending: THREE.AdditiveBlending,
    fog: false, // un halo se voit justement mieux dans la brume
    uniforms: {
      uColor: { value: new THREE.Vector3(...color) },
      uOpacity: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vTint;
      // Pas de déclaration manuelle : three définit USE_INSTANCING_COLOR et
      // injecte cet attribut lui-même dès que setColorAt a été appelé une fois.
      uniform vec3 uColor;
      void main() {
        vUv = uv;
        vTint = uColor;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #endif
        // Position de l'instance en espace vue, panneau dressé dans le plan de l'écran.
        #ifdef USE_INSTANCING
          vec4 centre = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float scale = length(instanceMatrix[0].xyz);
        #else
          vec4 centre = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float scale = 1.0;
        #endif
        centre.xy += position.xy * scale;
        gl_Position = projectionMatrix * centre;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vTint;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        // Décroissance en puissance : cœur dense, frange longue.
        float falloff = pow(max(0.0, 1.0 - r), 2.6);
        if (falloff <= 0.001 || uOpacity <= 0.001) discard;
        gl_FragColor = vec4(vTint * falloff, falloff * uOpacity);
      }
    `,
  });
  material.name = 'furniture-glow';
  return material;
}

/**
 * Nappe de lumière au sol, sous un lampadaire : un disque horizontal. Aucune
 * vraie lumière ne l'accompagne : la nappe additive est tout l'éclairage d'un
 * lampadaire. N'écrit pas la profondeur : deux flaques qui se recouvrent s'additionnent.
 */
export function createLightPoolGeometry(THREE) {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.name = 'furniture-light-pool';
  return geometry;
}

/** Avancée de la nappe vers la caméra, en mètres : l'écart toléré entre le disque plan et le sol réel. */
const LAMP_POOL_PULL_M = 0.8;

/** Matière de la nappe : additive, radiale, sans écriture de profondeur. */
export function createLightPoolMaterial(THREE, { color = [1, 0.84, 0.56] } = {}) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false, // comme le halo : la flaque se voit mieux dans la brume

    uniforms: {
      uColor: { value: new THREE.Vector3(...color) },
      uOpacity: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 local = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          local = instanceMatrix * local;
        #endif
        // Avancée le long du rayon de vue : même place à l'écran, mais la
        // nappe plane passe devant la chaussée et le sol qui la dépassent.
        vec4 view = modelViewMatrix * local;
        view.xyz *= max(0.0, 1.0 - ${LAMP_POOL_PULL_M.toFixed(2)} / length(view.xyz));
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        // Décroissance plus douce que celle du halo : une flaque au sol s'étale,
        // là qu'un halo dans l'air a un cœur dense.
        float falloff = pow(max(0.0, 1.0 - r), 1.9);
        if (falloff <= 0.002 || uOpacity <= 0.002) discard;
        gl_FragColor = vec4(uColor * falloff, falloff * uOpacity);
      }
    `,
  });
  material.name = 'furniture-light-pool';
  return material;
}

/** Tour du phare, aux couleurs données (fût, bande de repère diurne). */
function lighthouseKit(C, tower, band) {
  const k = new Kit(C);
  const height = LIGHTHOUSE_TOWER_M;
  k.cylinder({ radiusBottom: 2.3, radiusTop: 1.7, height, radial: 10, color: tower });
  k.cylinder({
    radiusBottom: 2.06,
    radiusTop: 1.86,
    height: height * 0.16,
    radial: 10,
    y: height * 0.42,
    color: band,
  });
  // Galerie : le rebord qui porte la chambre de la lanterne.
  k.cylinder({ radiusBottom: 2, radiusTop: 2, height: 0.35, radial: 10, y: height, color: C.steelDark });
  // Chambre de la lanterne : verrière sombre, dôme, épi de faîtage.
  k.cylinder({
    radiusBottom: 1.3,
    radiusTop: 1.3,
    height: 2.4,
    radial: 8,
    y: height + 0.35,
    color: C.black,
    colorTop: C.slate,
    cap: false,
  });
  k.cylinder({ radiusBottom: 1.3, radiusTop: 0.05, height: 1.1, radial: 8, y: height + 2.75, color: C.steelDark });
  return k;
}
