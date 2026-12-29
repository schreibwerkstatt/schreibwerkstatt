// Offene KI-Vorschläge der Figuren-Karte sichtbar machen: Schulweg
// (figuren-schulweg.js) und Berufsweg/Hobbys (figuren-stationen.js) werden im
// Steckbrief je Figur übernommen oder verworfen. Die Liste zeigt je Zeile eine
// Plakette und filtert auf Figuren mit Vorschlägen; der Lebenslauf springt dorthin.
// Gespreadet in cards/figuren-card.js.

const KINDS = ['berufe', 'hobbys'];

/** Pure: Map fig_id → Zahl offener Vorschläge. `wege` = null ohne Schulsystem:
 *  der Steckbrief zeigt dann keinen Schulweg, dessen Vorschlag zählt nicht. */
export function countVorschlaege(figuren, wege, stationen) {
  const out = new Map();
  for (const f of figuren || []) {
    let n = wege?.[f.id]?.vorschlag ? 1 : 0;
    for (const kind of KINDS) for (const s of stationen?.[kind]?.[f.id] || []) if (s.status === 'vorschlag') n++;
    if (n) out.set(f.id, n);
  }
  return out;
}

export const figurenVorschlaegeMethods = {
  _figurenVorschlaege() {
    const figuren = Alpine.store('catalog').figuren;
    const wege = this.figurSchulSystem() ? this.figurSchulData?.wege : null;
    const stationen = this.figurStationenData;
    return this._memo('vorschlaege', [figuren, wege, stationen], () => countVorschlaege(figuren, wege, stationen));
  },

  figurVorschlagAnzahl(f) { return this._figurenVorschlaege().get(f?.id) || 0; },

  /** Zahl der Figuren mit mindestens einem offenen Vorschlag. */
  figurenMitVorschlag() { return this._figurenVorschlaege().size; },

  /** Wirksam nur, solange es Vorschläge gibt — sonst stünde eine leere Liste
   *  unter einem Filter, dessen Knopf nicht mehr da ist. */
  figurenVorschlagFilterAktiv() {
    return !!Alpine.store('catalogUi').figurenFilters.vorschlaege && this.figurenMitVorschlag() > 0;
  },

  toggleFigurenVorschlagFilter() {
    Alpine.store('catalogUi').figurenFilters.vorschlaege = this.figurenVorschlagFilterAktiv() ? '' : '1';
  },

  /** Aus dem Lebenslauf: Liste mit genau den Figuren, die etwas zu prüfen haben. */
  zeigeFigurenVorschlaege() {
    Object.assign(Alpine.store('catalogUi').figurenFilters,
      { suche: '', typ: '', kapitelId: '', seiteId: '', vorschlaege: '1', ohneRand: '' });
    this.setFigurenGraphModus('liste');
  },
};
