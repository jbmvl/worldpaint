/*
 * demo/renderOptions.js — les options de `createWorld`, réglées dans l'onglet
 * Rendu et gardées dans l'adresse : la page rechargée remonte le même monde.
 * Elles se donnent à la création, donc chaque changement refait le monde.
 */

import { TERRARIUM_URL, TONE_MAPPING } from '../src/index.js';

const byId = (id) => document.getElementById(id);

/** Paramètre d'adresse → contrôle. Un contrôle à sa valeur de départ n'écrit rien. */
const CONTROLS = {
  detail: byId('optDetail'),
  budget: byId('optBudget'),
  objets: byId('optRadius'),
  ombres: byId('optShadow'),
  lointain: byId('optFar'),
  osm: byId('optVector'),
  relief: byId('optRelief'),
  zoom: byId('optZoom'),
  exposition: byId('optExposure'),
  saturation: byId('optSaturation'),
};
const isSwitch = (control) => control.type === 'checkbox';
const read = (control) => (isSwitch(control) ? String(Number(control.checked)) : control.value);
const write = (control, value) => {
  if (isSwitch(control)) control.checked = value === '1';
  else control.value = value;
};

const defaults = Object.fromEntries(Object.entries(CONTROLS).map(([key, control]) => [key, read(control)]));
{
  const params = new URLSearchParams(location.search);
  for (const [key, control] of Object.entries(CONTROLS)) {
    if (!params.has(key)) continue;
    write(control, params.get(key));
    // Une valeur hors liste vide le `select` : on revient au réglage de départ.
    if (control.selectedIndex === -1) write(control, defaults[key]);
  }
}

function urlWithOptions() {
  const url = new URL(location.href);
  for (const [key, control] of Object.entries(CONTROLS)) {
    if (read(control) === defaults[key]) url.searchParams.delete(key);
    else url.searchParams.set(key, read(control));
  }
  return url.href;
}

export const toneMapping = () => ({
  exposure: Number(CONTROLS.exposition.value) || TONE_MAPPING.exposure,
  saturation: Number(CONTROLS.saturation.value),
});

/** Les options de `createWorld` qui s'écartent du défaut. */
export function worldOptions({ Sky, vector }) {
  const { detail, budget, objets, ombres, lointain, osm, relief, zoom } = CONTROLS;
  const { exposure, saturation } = toneMapping();
  const elevation = {
    ...(zoom.value ? { zoom: Number(zoom.value) } : {}),
    ...(relief.value === 'terrarium' ? { url: TERRARIUM_URL, encoding: 'terrarium', fallback: null } : {}),
  };
  return {
    vector: osm.checked ? vector : null,
    sky: {
      Sky,
      toneMappingExposure: exposure,
      toneMappingSaturation: saturation,
      ...(ombres.value ? { shadowMapSize: Number(ombres.value) } : {}),
    },
    detail: {
      level: detail.value,
      ...(budget.value ? { budget: budget.value === 'inf' ? Infinity : Number(budget.value) } : {}),
      ...(objets.value ? { radius: Number(objets.value) } : {}),
    },
    ...(lointain.value ? { view: { farBlockSize: Number(lointain.value) } } : {}),
    ...(Object.keys(elevation).length ? { elevation } : {}),
  };
}

/**
 * @param {Object} hooks
 * @param {(message: string) => void} hooks.rebuild Refait le monde sur place.
 * @param {(exposure: number) => void} hooks.expose Aperçu immédiat de l'exposition.
 */
export function bindRenderOptions({ rebuild, expose }) {
  const { exposition, saturation } = CONTROLS;
  for (const control of Object.values(CONTROLS)) {
    control.addEventListener('change', () => {
      history.replaceState(null, '', urlWithOptions());
      // La saturation est gravée dans les shaders de three : seule la page rechargée la change.
      if (control === saturation) location.reload();
      else rebuild('Le monde est refait avec ce réglage…');
    });
  }
  exposition.addEventListener('input', () => expose(Number(exposition.value)));
  byId('optReset').addEventListener('click', () => {
    for (const [key, control] of Object.entries(CONTROLS)) write(control, defaults[key]);
    const url = new URL(urlWithOptions());
    url.searchParams.delete('reach');
    location.href = url.href;
  });
}
