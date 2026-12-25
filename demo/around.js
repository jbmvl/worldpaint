/*
 * demo/around.js — ce que le moteur sait dire des environs : la chaussée sous
 * les pieds, monuments, volcans, terrasses, vitrines, fontaines. Chaque ligne
 * y mène, tournée vers l'objet.
 */

import { LABEL_BUILDING_PERSONALITY } from '../src/inspect/objectLabels.js';

const LANDMARK_NAMES = {
  castle: 'Château',
  church: 'Église',
  civic: 'Édifice public',
  culture: 'Lieu de culture',
  monument: 'Monument',
  mosque: 'Mosquée',
  rampart: 'Remparts',
  ruin: 'Ruine',
  station: 'Gare',
};
const FOUNTAIN_NAMES = {
  fountain: 'Fontaine',
  fountainWallace: 'Fontaine Wallace',
  cemeteryTap: 'Robinet de cimetière',
};
const PER_GROUP = 8;

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const metres = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`);
const decimals = (m) => m.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

function describeRoad(world, { x, y, z }, { lng, lat }, there) {
  const rows = [];
  const vault = world.tunnelAt(x, z, y);
  if (vault && y > vault.floor && y < vault.roof) rows.push(`Sous une voûte, ${decimals(vault.roof - vault.floor)} m de haut`);
  const lane = world.roadLaneAt(lng, lat, { aheadLng: there.lng, aheadLat: there.lat, radius: 60 });
  if (!lane) return [...rows, 'Aucune chaussée à moins de 60 m.'];
  const traits = [
    `chaussée de ${decimals(lane.carriagewayWidth)} m`,
    lane.paved ? 'revêtue' : 'en terre',
    lane.oneway ? 'à sens unique' : 'à double sens',
    ...(lane.divided ? ['marquée à l’axe'] : []),
  ];
  return [...rows, `${lane.distance < lane.halfWidth ? 'Sur la route' : `Route à ${metres(lane.distance)}`} : ${traits.join(', ')}.`];
}

/**
 * @param {Object} context
 * @param {() => Object|null} context.getWorld
 * @param {{x: number, y: number, z: number}} context.eye Position de l'œil, en scène.
 * @param {(distanceM: number) => {lng: number, lat: number}} context.ahead
 * @param {(item: Object) => void} context.visit Va voir un objet rendu par le moteur.
 * @returns {() => void} Relit les environs ; ne touche la page que s'ils ont changé.
 */
export function createAround({ getWorld, eye, ahead, visit }) {
  const root = document.getElementById('around');
  const radiusInput = document.getElementById('aroundRadius');
  let drawn = '';

  return function refresh() {
    const world = getWorld();
    // Remplacer un bouton pendant qu'on l'enfonce avalerait le clic.
    if (!world?.frame || root.matches(':active')) return;
    const here = world.frame.toLngLat(eye.x, eye.z);
    const { lng, lat } = here;
    const radius = Number(radiusInput.value);
    const front = world.shopfrontNear(lng, lat, Math.min(radius, 200));
    const groups = [
      ['Monuments', world.landmarksNear(lng, lat, radius).map((item) => [item.name || LANDMARK_NAMES[item.kind] || 'Bâtiment haut', item.name ? LANDMARK_NAMES[item.kind] : '', item])],
      ['Volcans', world.volcanoesNear(lng, lat).map((item) => [item.name, 'Volcan', item])],
      ['Terrasses', world.terracesNear(lng, lat, radius).map((item) => ['Table en terrasse', `${item.chairs.length} chaises`, item])],
      ['Vitrine la plus proche', front ? [[capital(LABEL_BUILDING_PERSONALITY[front.kind] ?? 'commerce'), `${decimals(front.length)} m de façade`, front]] : []],
      ['Fontaines', world.fountainsNear(lng, lat, radius).map((item) => [FOUNTAIN_NAMES[item.kind] ?? 'Fontaine', '', item])],
    ].filter(([, items]) => items.length);
    const road = describeRoad(world, eye, here, ahead(10));

    const signature = JSON.stringify([road, groups.map(([title, items]) => [title, items.length, items.slice(0, PER_GROUP).map(([name, detail, item]) => [name, detail, metres(item.distanceM)])])]);
    if (signature === drawn) return;
    drawn = signature;

    const nodes = [heading('Sous vos pieds'), ...road.map(paragraph)];
    for (const [title, items] of groups) {
      nodes.push(heading(items.length > PER_GROUP ? `${title} (les ${PER_GROUP} plus proches sur ${items.length})` : title));
      for (const [name, detail, item] of items.slice(0, PER_GROUP)) nodes.push(row(name, detail, item));
    }
    if (!groups.length) nodes.push(paragraph('Rien de remarquable dans ce rayon. Élargissez-le, ou allez en ville.'));
    const focused = [...root.children].indexOf(document.activeElement);
    root.replaceChildren(...nodes);
    if (focused >= 0) root.children[focused]?.focus();
  };

  function row(name, detail, item) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'found';
    const label = document.createElement('span');
    label.textContent = name;
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail;
      label.append(small);
    }
    const far = document.createElement('span');
    far.className = 'far';
    far.textContent = metres(item.distanceM);
    button.append(label, far);
    button.addEventListener('click', () => visit(item));
    return button;
  }
}

function heading(text) {
  const node = document.createElement('h2');
  node.textContent = text;
  return node;
}

function paragraph(text) {
  const node = document.createElement('p');
  node.className = 'help';
  node.textContent = text;
  return node;
}
