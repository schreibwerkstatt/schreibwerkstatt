// Aufräum-Filter der Schauplatz-Karte: Umschalter in der Filterleiste, die zeigen, wo
// im Katalog noch etwas zu tun ist. In Alpine.data('orteCard') gespreadet.

export const ORTE_AUFRAEUM_KEYS = ['ohneSzene', 'ohneEltern', 'vonMir'];

/** Pure: je Filter die Kennungen der Treffer. Ohne Szenen im Buch bleibt «ohne Szene»
 *  leer — sonst träfe er alle Orte und sagte nichts. */
export function orteAufraeumTreffer(orte, szenen) {
  const belegt = new Set();
  for (const s of szenen || []) if (!s.stale) for (const id of s.ort_ids || []) belegt.add(id);
  const ids = (fn) => new Set((orte || []).filter(fn).map(o => o.id));
  return {
    ohneSzene: (szenen || []).length ? ids(o => !belegt.has(o.id)) : new Set(),
    ohneEltern: ids(o => !o.parent),
    vonMir: ids(o => !!(o.manually_edited || o.manually_created)),
  };
}

/** Pure: Einrücktiefe je Ort in der nach Kapitel gruppierten Liste (chapter-groups.js) —
 *  gezählt nur über Elternorte derselben Gruppe, höchstens 3. */
export function ortTiefenInGruppen(groups) {
  const out = new Map();
  for (const g of groups) {
    const byId = new Map(g.items.map(o => [o.id, o]));
    for (const o of g.items) {
      const seen = new Set([o.id]);
      for (let p = byId.get(o.parent); p && !seen.has(p.id) && seen.size < 4; p = byId.get(p.parent)) seen.add(p.id);
      out.set(o.id, seen.size - 1);
    }
  }
  return out;
}

export const orteFilterMethods = {
  _orteAufraeum() {
    const { orte, szenen } = Alpine.store('catalog');
    return this._memo('orteAufraeum', [orte, szenen], () => orteAufraeumTreffer(orte, szenen));
  },

  orteAufraeumAktiv(key) {
    return !!Alpine.store('catalogUi').orteFilters[key];
  },

  toggleOrteAufraeum(key) {
    const f = Alpine.store('catalogUi').orteFilters;
    f[key] = f[key] ? '' : '1';
  },

  // Angebotene Umschalter: nur, wer etwas ausblendet (weder null noch alle Orte),
  // ein gesetzter bleibt zum Ausschalten stehen.
  orteAufraeumChips() {
    const total = Alpine.store('catalog').orte.length;
    const t = this._orteAufraeum();
    return ORTE_AUFRAEUM_KEYS.map(key => ({ key, n: t[key].size }))
      .filter(c => this.orteAufraeumAktiv(c.key) || (c.n > 0 && c.n < total));
  },
};
