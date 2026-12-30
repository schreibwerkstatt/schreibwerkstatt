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
