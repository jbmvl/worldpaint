/**
 * Les dalles finies, gardées sur le disque du navigateur d'une visite à l'autre.
 *
 * Tout échec (navigation privée, quota, base d'une autre version) se lit comme
 * « rien de gardé » : le monde se bâtit alors comme sans disque.
 */

const DATABASE = 'worldpaint';
const SCHEMA = 1;
/** Au-delà, les dalles relues il y a le plus longtemps partent. */
const DALLES_KEPT = 240;

const settled = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Empreinte courte et stable d'un texte (cyrb53). */
export function fingerprint(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export class DalleStore {
  /** @param {IDBFactory} [factory] */
  constructor(factory = globalThis.indexedDB) {
    this._db = null;
    this._opening = factory ? this._open(factory) : Promise.resolve(null);
  }

  async _open(factory) {
    try {
      const request = factory.open(DATABASE, SCHEMA);
      request.onupgradeneeded = () => {
        const { result: db } = request;
        for (const name of db.objectStoreNames) db.deleteObjectStore(name);
        db.createObjectStore('dalles');
        // À part : le tri des plus anciennes ne doit pas relire les dalles.
        db.createObjectStore('dates');
      };
      this._db = await settled(request);
      this._db.onversionchange = () => this.close();
      this._trim();
    } catch { this._db = null; }
  }

  async get(key) {
    await this._opening;
    if (!this._db) return null;
    try {
      const tx = this._db.transaction(['dalles', 'dates'], 'readwrite');
      const found = await settled(tx.objectStore('dalles').get(key));
      if (found) tx.objectStore('dates').put(Date.now(), key);
      return found ?? null;
    } catch { return null; }
  }

  /** Garde une dalle. Sa copie est prise pendant l'appel : l'appelant peut ensuite changer ses tampons. */
  put(key, flat) {
    if (!this._db) return;
    try {
      const tx = this._db.transaction(['dalles', 'dates'], 'readwrite');
      tx.onabort = () => {};
      tx.objectStore('dalles').put(flat, key);
      tx.objectStore('dates').put(Date.now(), key);
    } catch { /* disque plein ou base fermée : la dalle se rebâtira. */ }
  }

  delete(key) {
    if (!this._db) return;
    try {
      const tx = this._db.transaction(['dalles', 'dates'], 'readwrite');
      tx.objectStore('dalles').delete(key);
      tx.objectStore('dates').delete(key);
    } catch { /* base fermée */ }
  }

  async _trim() {
    try {
      const dates = this._db.transaction('dates').objectStore('dates');
      const [keys, times] = await Promise.all([settled(dates.getAllKeys()), settled(dates.getAll())]);
      if (keys.length <= DALLES_KEPT) return;
      keys.map((key, i) => ({ key, time: times[i] })).sort((a, b) => b.time - a.time)
        .slice(DALLES_KEPT).forEach(({ key }) => this.delete(key));
    } catch { /* base fermée */ }
  }

  close() {
    this._db?.close();
    this._db = null;
  }
}
