/* Les étapes de génération rendent la main après le budget CPU. Le délai
 * après requestAnimationFrame laisse le navigateur peindre avant la suite.
 * Hors navigateur, les mêmes étapes restent exécutables sans boucle de rendu.
 * Un montage, que personne ne regarde encore, cède sans attendre d'image
 * (`pauseBetweenTasks`).
 */
function pauseGeneration() {
  if (typeof window === 'undefined') return Promise.resolve();
  return new Promise(resolve => {
    if (typeof requestAnimationFrame === 'function' && !document.hidden) {
      let frame;
      const finish = () => { clearTimeout(fallback); cancelAnimationFrame(frame); resolve(); };
      const fallback = setTimeout(finish, 50);
      frame = requestAnimationFrame(() => setTimeout(finish, 0));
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
  constructor({ milliseconds = 8, now = () => performance.now(), pause = pauseGeneration, onPause, gate = null } = {}) {
    this.gate = gate;
    this.milliseconds = milliseconds;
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
    if (this.gate) this.gate.lastWorkAt = this.now();
    if (!this.gate?.paused && this.now() - this.start < this.milliseconds) return undefined;
    return this._yield();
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
    this.start = this.now();
  }
}
