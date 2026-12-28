// Plot-Werkstatt, Reiter «Verknüpfungen»: «Nur diese Kette zeigen» — ein Beat mit
// allem, was zu ihm hinführt, und allem, was aus ihm folgt. Reiner Anzeige-Zustand
// (nichts gespeichert); den Zeilen-Plan schneidet links.js#_computeLinkRows zu.

import { causeEffect } from './links-steps.js';

/**
 * Beat-IDs der Kette durch `id`: Ursachen rückwärts, Folgen vorwärts, jede Richtung
 * für sich (die übrigen Folgen einer Ursache gehören nicht dazu). Leserichtung je
 * Typ: causeEffect.
 * @returns {Set<number>} enthält `id` immer selbst
 */
export function linkChainIds(id, relations) {
  const next = new Map(), prev = new Map();
  const add = (map, key, val) => { if (!map.has(key)) map.set(key, []); map.get(key).push(val); };
  for (const r of relations || []) {
    const ce = causeEffect(r);
    if (!ce) continue;
    const [cause, effect] = ce;
    add(next, cause, effect);
    add(prev, effect, cause);
  }
  const walk = (map) => {
    const seen = new Set([id]);
    const todo = [id];
    while (todo.length) {
      for (const n of map.get(todo.pop()) || []) {
        if (!seen.has(n)) { seen.add(n); todo.push(n); }
      }
    }
    return seen;
  };
  return new Set([...walk(prev), ...walk(next)]);
}

export function linkChainState() {
  return { linkChainId: null }; // Beat, dessen Kette gezeigt wird; null = keine
}

export const linkChainMethods = {
  linkChainBeat() {
    return this.linkChainId == null ? null : this._linkMaps().beats.get(this.linkChainId) || null;
  },
  // Set der Kette oder null (keine gewählt, Beat inzwischen gelöscht).
  linkChain() {
    const id = this.linkChainBeat()?.id ?? null;
    return this._memo('linkChain', [id, this.relations], () => (id == null ? null : linkChainIds(id, this.relations)));
  },
  hasLinkChain(beat) {
    return !!beat && linkChainIds(beat.id, this.relations).size > 1;
  },
  showLinkChain(beat) {
    if (!beat) return;
    this.linkPinnedRelId = null;
    this.linkChainId = beat.id;
    this.$nextTick(() => this._linkNodeEl(beat.id)?.scrollIntoView({ block: 'nearest', inline: 'center' }));
  },
  // Umfang der Ansicht wählen («Nur verknüpfte» / «Alle Beats») beendet die Kette.
  setLinkScope(all) {
    this.linkChainId = null;
    this.plotLinksAll = all;
  },
};
