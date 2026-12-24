/*
 * groundFinisher — confie la finition de la carte du sol à un worker, quand il
 * y en a un.
 *
 * Le worker n'est employé qu'une fois chargé (`ready`) : le premier montage ne
 * l'attend jamais, et là où il ne se charge pas (Node, bundler qui ne suit pas
 * `new URL(…, import.meta.url)`, CSP) la finition reste sur le fil principal,
 * au même résultat : c'est le même code.
 */
export class GroundFinisher {
  constructor() {
    this.ready = false;
    this._id = 0;
    /** Demande en cours, ou `null` : une seule à la fois, la relecture attend la sienne. */
    this._sent = null;
    this._worker = null;
    if (typeof Worker === 'undefined' || typeof document === 'undefined') return;
    try {
      this._worker = new Worker(new URL('./groundFinishWorker.js', import.meta.url), { type: 'module' });
    } catch {
      return;
    }
    this._worker.onmessage = ({ data }) => {
      if (data.ready) this.ready = true;
      // Une relecture abandonnée ne lit plus sa réponse.
      else if (data.id === this._sent?.id) this._settle(data);
    };
    this._worker.onerror = (e) => { e.preventDefault?.(); this.dispose(); };
    this._worker.onmessageerror = () => this.dispose();
  }

  /**
   * Envoie une fenêtre relue, dont le tableau est cédé.
   * @returns {{promise: Promise, done: ?Object}} `done` est rempli quand la
   *          promesse se résout, ou reste `null` si le worker a disparu.
   */
  finish(data, size, lines) {
    const sent = { id: ++this._id, done: null, promise: null, resolve: null };
    sent.promise = new Promise((resolve) => { sent.resolve = resolve; });
    this._settle(null);
    this._sent = sent;
    this._worker.postMessage({ id: sent.id, data, size, lines }, [data.buffer]);
    return sent;
  }

  _settle(done) {
    const sent = this._sent;
    this._sent = null;
    if (!sent) return;
    sent.done = done;
    sent.resolve();
  }

  dispose() {
    this.ready = false;
    this._worker?.terminate();
    this._worker = null;
    this._settle(null);
  }
}
