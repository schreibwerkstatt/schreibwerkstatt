// Filter «Randfiguren ausblenden» der Figurenliste, gespreadet in
// cards/figuren-card.js. Massgebend ist die Präsenz «randfigur», nicht der Typ:
// eine Randfigur mit mehreren Auftritten bleibt sichtbar. Suche und Typ-Filter
// «Randfigur» heben ihn auf — wer gezielt sucht, muss die Figur finden.

const istRand = (f) => f?.praesenz === 'randfigur';

export const figurenRandMethods = {
  figurenRandAnzahl() {
    const figuren = Alpine.store('catalog').figuren;
    return this._memo('randAnzahl', [figuren], () => (figuren || []).filter(istRand).length);
  },

  /** Wirksam nur, solange es Randfiguren gibt — sonst fehlte der Knopf zum Lösen. */
  figurenRandFilterAktiv() {
    return !!Alpine.store('catalogUi').figurenFilters.ohneRand && this.figurenRandAnzahl() > 0;
  },

  toggleFigurenRandFilter() {
    Alpine.store('catalogUi').figurenFilters.ohneRand = this.figurenRandFilterAktiv() ? '' : '1';
  },

  /** Blendet der Filter gerade Zeilen aus? */
  _figurenOhneRand() {
    const f = Alpine.store('catalogUi').figurenFilters;
    return this.figurenRandFilterAktiv() && !f.suche?.trim() && f.typ !== 'randfigur';
  },
};

/** Pure: Liste ohne Randfiguren; die aufgeklappte Figur (`offenId`) bleibt. */
export const ohneRandfiguren = (figuren, offenId) => figuren.filter(f => !istRand(f) || f.id === offenId);
