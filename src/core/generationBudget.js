/* Les étapes de génération rendent la main après le budget CPU. Le délai
 * après requestAnimationFrame laisse le navigateur peindre avant la suite.
 * Hors navigateur, les mêmes étapes restent exécutables sans boucle de rendu.
 * Un montage, que personne ne regarde encore, cède sans attendre d'image
 * (`pauseBetweenTasks`).
 * Avec `followImage`, le budget suit le temps que l'image laisse libre
 * (`ImageRoom`), jamais moins de `BUDGET_MS` : pour bâtir une vue entière,
 * pas pour un recentrage, où une image manquée se voit plus que l'attente.
 */
const BUDGET_MS = 8;
const BUDGET_MAX_MS = 12;
/** Part de l'image gardée pour une étape qui dépasse et pour la présentation. */
const IMAGE_MARGIN_MS = 2;
const IMAGE_INTERVAL_MS = 1000 / 60;

/** Temps CPU qu'une image laisse à la génération, d'après les images passées. */
export class ImageRoom {
  constructor() {
    this.interval = IMAGE_INTERVAL_MS;
    this.cost = Infinity;
    this.last = NaN;
  }
  /** `stamp` : début de l'image (horodatage de `requestAnimationFrame`) ; `resumed` : fin de son travail. */
  observe(stamp, resumed) {
    const delta = stamp - this.last;
    this.last = stamp;
    // Le plus court intervalle vu est celui de l'écran ; il remonte lentement,
    // jamais au-delà de 60 Hz : une image manquée ne donne pas droit à plus.
    if (delta > 0) this.interval = Math.min(IMAGE_INTERVAL_MS, delta, this.interval * 1.01);
    const cost = Math.max(0, resumed - stamp);
    // Une image chère compte tout de suite, une image légère peu à peu.
    this.cost = cost >= this.cost || this.cost === Infinity ? cost : this.cost + (cost - this.cost) * 0.2;
  }
  get milliseconds() {
    if (this.cost === Infinity) return BUDGET_MS;
    let free = this.interval - this.cost;
    // Le plancher fait déjà manquer l'image suivante (écran à 120 Hz, image chère) :
    // la tranche s'étend jusqu'à celle d'après, à cadence égale.
    while (free < BUDGET_MS) free += this.interval;
    return Math.min(BUDGET_MAX_MS, Math.max(BUDGET_MS, free - IMAGE_MARGIN_MS));
  }
}

const room = new ImageRoom();

function pauseGeneration() {
  if (typeof window === 'undefined') return Promise.resolve();
  return new Promise(resolve => {
    if (typeof requestAnimationFrame === 'function' && !document.hidden) {
      let frame;
      const finish = (stamp) => { if (stamp !== undefined) room.observe(stamp, performance.now()); clearTimeout(fallback); cancelAnimationFrame(frame); resolve(); };
      const fallback = setTimeout(finish, 50);
      frame = requestAnimationFrame((stamp) => setTimeout(finish, 0, stamp));
    } else setTimeout(resolve, 0);
  });
}

/**
 * Cède la main à la boucle d'événements (réseau, minuteries, peinture en
 * attente) sans attendre l'image suivante. Un message, pas `setTimeout(0)` :
 * les minuteries imbriquées sont bridées à 4 ms, et à une seconde onglet caché.
 */
export function pauseBetweenTasks() {
  if (typeof window === 'undefined' || typeof MessageChannel === 'undefined') return pauseGeneration();
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(null);
  });
}

export class GenerationBudget {
  constructor({ milliseconds = BUDGET_MS, followImage = false, now = () => performance.now(), pause = pauseGeneration, onPause, gate = null } = {}) {
    this.gate = gate;
    this.followImage = followImage;
    this.milliseconds = followImage ? room.milliseconds : milliseconds;
    this.now = now;
    this.pause = pause;
    this.onPause = onPause;
    this.start = now();
  }
  /**
   * Rend `undefined` tant que le budget tient, sans rien attendre : une étape
   * de génération dure quelques microsecondes, et une attente de promesse par
   * étape en coûtait autant. Rend la promesse de la pause sinon.
   */
  checkpoint() {
    // Une étape vient de tourner : l'application écarte les images qu'elle a retardées de ses mesures.
    const now = this.now();
    if (this.gate) this.gate.lastWorkAt = now;
    if (!this.gate?.paused && now - this.start < this.milliseconds) return undefined;
    return this._yield();
  }
  /** Après une attente hors du fil principal : le budget repart, le navigateur a eu la main. */
  resume() {
    this.start = this.now();
  }
  async _yield() {
    if (this.gate?.paused) {
      await this.gate.wait();
      this.start = this.now();
      if (this.now() - this.start < this.milliseconds) return;
    }
    const start = this.onPause ? this.now() : 0;
    await this.pause();
    if (this.gate?.paused) await this.gate.wait();
    this.onPause?.(this.now() - start);
    if (this.followImage) this.milliseconds = room.milliseconds;
    this.start = this.now();
  }
}
