/*
 * keptRead — une lecture des tuiles gardée d'une relève à la suivante.
 *
 * Le décor se refait tous les cent mètres, les tuiles décodées, le repère et
 * le MNT changent bien plus rarement : ce qui ne dépend que d'eux (nappes,
 * toits du relevé, tissu bâti) se relit à l'identique. Les entrées se
 * comparent par identité ; `null` quand on ne sait pas les reconnaître, et
 * rien n'est alors gardé.
 */
export class KeptRead {
  constructor() {
    this._inputs = null;
    this._value = null;
  }

  /** Entrées comparables, ou `null` si la source ne publie pas ses tuiles décodées (`entriesOf`). */
  static inputs(source, tiles, ...others) {
    const entries = source?.entriesOf?.(tiles);
    if (!entries || others.includes(undefined)) return null;
    return [...others, ...entries];
  }

  /** Valeur gardée pour ces entrées, ou `null`. */
  recall(inputs) {
    const kept = this._inputs;
    if (!inputs || !kept || kept.length !== inputs.length) return null;
    for (let i = 0; i < kept.length; i++) if (kept[i] !== inputs[i]) return null;
    return this._value;
  }

  /** Garde `value` et la rend. */
  keep(inputs, value) {
    this._inputs = inputs;
    this._value = inputs ? value : null;
    return value;
  }

  clear() {
    this._inputs = null;
    this._value = null;
  }
}
