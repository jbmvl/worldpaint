/*
 * demo/shell.js — la coque de l'interface : rail d'onglets, panneau (tiroir au
 * bas de l'écran sur téléphone debout), curseurs, manche tactile. Ne connaît
 * pas le moteur : `main.js` lit les réglages et le manche.
 */

const byId = (id) => document.getElementById(id);

/** Vrai si le clavier appartient à l'élément qui a le focus, pour cette touche. */
export function keyboardTaken(event) {
  if (event.ctrlKey || event.metaKey) return true;
  const el = document.activeElement;
  if (!el || el === document.body) return false;
  if (el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT' && !['checkbox', 'range', 'color'].includes(el.type)) return true;
  if (el.type === 'range') return event.code.startsWith('Arrow');
  return event.code === 'Space' && el.matches('button, input, summary, a, [role="button"]');
}

/** Remplit la jauge et la valeur écrite de tous les curseurs, bougés à la main ou par le code. */
export function refreshSliders() {
  for (const input of document.querySelectorAll('input[type="range"]')) writeSlider(input);
}

function writeSlider(input) {
  const share = (input.value - input.min) / (input.max - input.min);
  input.style.setProperty('--fill', `${share * 100}%`);
  const output = document.querySelector(`output[for="${input.id}"]`);
  if (output) output.textContent = Number(input.value).toLocaleString('fr-FR') + output.dataset.unit;
}

/** Manche tactile : `value` va de -1 à 1 sur chaque axe, y vers le bas. */
function createStick() {
  const root = byId('stick');
  const knob = byId('stickKnob');
  const value = { x: 0, y: 0 };
  let pointer = null;

  const release = () => {
    pointer = null;
    value.x = value.y = 0;
    knob.style.transform = '';
  };
  const follow = (e) => {
    const rect = root.getBoundingClientRect();
    const reach = rect.width / 2 - 14;
    let x = (e.clientX - rect.left - rect.width / 2) / reach;
    let y = (e.clientY - rect.top - rect.height / 2) / reach;
    const length = Math.hypot(x, y);
    if (length > 1) { x /= length; y /= length; }
    value.x = length < 0.12 ? 0 : x;
    value.y = length < 0.12 ? 0 : y;
    knob.style.transform = `translate(${x * reach}px, ${y * reach}px)`;
  };
  root.addEventListener('pointerdown', (e) => {
    if (pointer !== null) return;
    e.preventDefault();
    pointer = e.pointerId;
    root.setPointerCapture(pointer);
    follow(e);
  });
  root.addEventListener('pointermove', (e) => { if (e.pointerId === pointer) follow(e); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    root.addEventListener(type, (e) => { if (e.pointerId === pointer) release(); });
  }
  return { value, release };
}

/**
 * @param {{onOpen?: (id: string) => void}} [options] `onOpen` à chaque onglet ouvert.
 */
export function createShell({ onOpen } = {}) {
  const sheet = byId('sheet');
  const grip = byId('sheetGrip');
  const head = byId('sheetHead');
  const tabs = [...document.querySelectorAll('#dock button')];
  let current = null;

  function open(id) {
    current = id;
    sheet.hidden = id === null;
    document.body.classList.toggle('sheet-open', id !== null);
    for (const tab of tabs) {
      const on = tab.dataset.tab === id;
      tab.setAttribute('aria-selected', String(on));
      byId(`pane-${tab.dataset.tab}`).hidden = !on;
      if (on) byId('sheetTitle').textContent = tab.textContent.trim();
    }
    byId('sheetBody').scrollTop = 0;
    if (id !== null) onOpen?.(id);
  }
  const close = () => {
    const tab = tabs.find((t) => t.dataset.tab === current);
    const hadFocus = sheet.contains(document.activeElement);
    open(null);
    if (hadFocus) tab?.focus();
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => (tab.dataset.tab === current ? close() : open(tab.dataset.tab)));
  }
  byId('sheetClose').addEventListener('click', close);

  // La poignée ne sert que sur téléphone debout, où la hauteur du tiroir se règle.
  let drag = null;
  const setHeight = (px) => sheet.style.setProperty('--sheet-h', `${Math.round(px)}px`);
  head.addEventListener('pointerdown', (e) => {
    if (getComputedStyle(grip).display === 'none' || e.target.closest('#sheetClose')) return;
    drag = { id: e.pointerId, y: e.clientY, height: sheet.offsetHeight, moved: false };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    const up = drag.y - e.clientY;
    if (!drag.moved && Math.abs(up) < 5) return;
    drag.moved = true;
    sheet.classList.add('dragging');
    setHeight(Math.max(60, drag.height + up));
  });
  const settle = (e) => {
    if (e.pointerId !== drag?.id) return;
    const { moved } = drag;
    drag = null;
    sheet.classList.remove('dragging');
    if (moved && sheet.offsetHeight < 150) {
      sheet.style.removeProperty('--sheet-h');
      close();
    } else if (!moved && e.type === 'pointerup') toggleHeight();
  };
  const toggleHeight = () => {
    if (sheet.offsetHeight > innerHeight * 0.6) sheet.style.removeProperty('--sheet-h');
    else setHeight(innerHeight);
  };
  head.addEventListener('pointerup', settle);
  head.addEventListener('pointercancel', settle);
  grip.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleHeight(); }
  });

  document.addEventListener('input', (e) => { if (e.target.type === 'range') writeSlider(e.target); });
  refreshSliders();

  const showUi = byId('showUi');
  function toggleBare(bare = !document.body.classList.contains('bare')) {
    document.body.classList.toggle('bare', bare);
    showUi.hidden = !bare;
  }
  showUi.addEventListener('click', () => toggleBare(false));
  byId('hideUi').addEventListener('click', () => toggleBare(true));

  const touch = () => document.body.classList.add('touch');
  if (matchMedia('(pointer: coarse)').matches) touch();
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') touch(); }, { capture: true });

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.querySelector('#map.open')) return;
    if (document.body.classList.contains('bare')) toggleBare(false);
    else if (current !== null) close();
  });

  const stick = createStick();
  return {
    stick: stick.value,
    releaseStick: stick.release,
    isOpen: (id) => current === id,
    close,
    /** Sur téléphone debout, le tiroir couvre la scène : on le range pour laisser voir. */
    revealScene: () => { if (getComputedStyle(grip).display !== 'none') close(); },
    toggleBare,
  };
}
