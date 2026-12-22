/*
 * demo/events.js — les événements que l'application déclenche et que le moteur
 * joue : feu d'artifice, spectateurs, fontaines ajoutées.
 */

import { FIREWORK_KINDS } from '../src/index.js';

const byId = (id) => document.getElementById(id);
const number = (id) => Number(byId(id).value);

const FIREWORK_NAMES = {
  peony: 'Pivoine',
  chrysanthemum: 'Chrysanthème',
  willow: 'Saule',
  palm: 'Palmier',
  ring: 'Anneau',
  strobe: 'Scintillant',
};

/**
 * @param {Object} context
 * @param {() => Object|null} context.getWorld Le monde monté, ou `null`.
 * @param {(distanceM: number) => {lng: number, lat: number}} context.ahead Point au sol devant le regard.
 * @param {(text: string, isError?: boolean) => void} context.setStatus
 * @param {() => void} context.reveal Range le tiroir qui cacherait la scène.
 */
export function bindEvents({ getWorld, ahead, setStatus, reveal }) {
  const shows = new Set();
  const groups = new Set();
  const fountains = [];

  for (const kind of Object.keys(FIREWORK_KINDS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kind = kind;
    button.textContent = FIREWORK_NAMES[kind] ?? kind;
    button.setAttribute('aria-pressed', 'true');
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    });
    byId('fwKinds').append(button);
  }

  function launch() {
    const world = getWorld();
    if (!world?.frame) return;
    const kinds = [...byId('fwKinds').querySelectorAll('[aria-pressed="true"]')].map((b) => b.dataset.kind);
    if (!kinds.length) {
      setStatus('Choisissez au moins une sorte de bombe', true);
      return;
    }
    const heights = [number('fwHeightMin'), number('fwHeightMax')].sort((a, b) => a - b);
    const seed = byId('fwSeed').value;
    const { lng, lat } = ahead(number('fwDistance'));
    const show = world.launchFireworks(lng, lat, {
      shells: number('fwShells'),
      durationS: number('fwDuration'),
      spreadM: number('fwSpread'),
      heightM: heights,
      altitudeM: number('fwAltitude'),
      size: number('fwSize'),
      kinds,
      finale: byId('fwFinale').checked,
      ...(byId('fwOwnColors').checked ? { colors: ['fwColor1', 'fwColor2', 'fwColor3'].map((id) => byId(id).value) } : {}),
      seed: seed === '' ? Math.floor(Math.random() * 1e6) : Number(seed),
    });
    if (!show) {
      setStatus('Tir impossible ici : le sol n’est pas chargé à cette distance', true);
      return;
    }
    for (const old of shows) if (old.done) shows.delete(old);
    shows.add(show);
    setStatus(`Feu d’artifice à ${number('fwDistance')} m : ${show.bursts.length} bombes`);
    reveal();
  }

  function stopFireworks() {
    for (const show of shows) show.stop();
    shows.clear();
  }

  function cheer() {
    const world = getWorld();
    if (!world?.frame) return;
    const distance = number('cheerDistance');
    const { lng, lat } = ahead(distance);
    const there = ahead(distance + 10);
    const group = world.cheer(lng, lat, {
      count: number('cheerCount'),
      side: number('cheerSide'),
      spreadM: number('cheerSpread'),
      aheadLng: there.lng,
      aheadLat: there.lat,
    });
    if (group) groups.add(group);
    setStatus(group ? 'Des spectateurs attendent au bord de la route' : 'Aucune route assez proche pour y poster des spectateurs', !group);
    if (group) reveal();
  }

  byId('fwLaunch').addEventListener('click', launch);
  byId('fwStop').addEventListener('click', stopFireworks);
  byId('cheerAdd').addEventListener('click', cheer);
  byId('cheerStop').addEventListener('click', () => {
    for (const group of groups) getWorld()?.composer.spectators.cancel(group);
    groups.clear();
    setStatus('');
  });
  byId('fountainAdd').addEventListener('click', () => {
    const world = getWorld();
    if (!world?.frame) return;
    fountains.push(ahead(12));
    world.setExtraFountains([...fountains]);
    setStatus('Fontaine posée au bord de la chaussée, devant vous');
    reveal();
  });
  byId('fountainClear').addEventListener('click', () => {
    fountains.length = 0;
    getWorld()?.setExtraFountains([]);
    setStatus('');
  });

  return {
    launch,
    cheer,
    /** Le monde vient d'être refait : ses événements sont partis avec l'ancien, les fontaines se reposent. */
    worldRebuilt(world) {
      shows.clear();
      groups.clear();
      if (fountains.length) world.setExtraFountains([...fountains]);
    },
  };
}
