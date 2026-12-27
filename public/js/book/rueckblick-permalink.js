// Tagebuch-Rückblick: Adresse ↔ angezeigter Rückblick (#…/rueckblick/<id>).
// `selectedRueckblickId` der Karte ist die Quelle, `nav.rueckblickEntryId` der
// Spiegel, den der Hash-Router liest und schreibt. Jeder Rückblick ist ein
// eigener Schritt im Browser-Verlauf; die Adresse ohne ID heisst «Zeitraum ohne
// offenen Rückblick» und wird vom nächsten Eintrag ersetzt (`_writeHash`).
// Gespreadet in tagebuchRueckblickCard neben tagebuch-rueckblick.js.

export const rueckblickPermalinkMethods = {
  // Auswahl → Spiegel. Während eines Laufs ist nichts gewählt: die Adresse
  // bleibt beim bisherigen Rückblick, sonst wäre der Lauf ein Zwischenschritt.
  _mirrorRueckblickId() {
    if (this._rbSettling) return;
    if (this.selectedRueckblickId == null && this.rueckblickLoading) return;
    window.Alpine.store('nav').rueckblickEntryId = this.selectedRueckblickId ?? null;
  },

  // Lauf zu Ende: neuen Rückblick spiegeln, oder die Adresse des geräumten
  // zurücknehmen (Lauf gescheitert, abgebrochen oder leer).
  _settleRueckblickId() {
    const shown = window.Alpine.store('nav').rueckblickEntryId;
    if (this.selectedRueckblickId == null && shown != null) this._dropRueckblickId(shown);
    else this._mirrorRueckblickId();
  },

  // Rückblick `id` ist nicht mehr zu zeigen: Adresse ersetzen statt einen Schritt
  // anhängen, sonst führte Zurück wieder auf ihn.
  _dropRueckblickId(id, { notify = false } = {}) {
    const nav = window.Alpine.store('nav');
    if (nav.rueckblickEntryId == null || String(nav.rueckblickEntryId) === String(id)) {
      nav.rueckblickEntryId = this.selectedRueckblickId ?? null;
    }
    window.__app._hashEntryGone?.('rueckblick', id, { notify });
  },

  // Rückblick aus der Adresse öffnen. Fehlt er in der Liste, erst frisch laden:
  // er kann anderswo entstanden sein. Lädt die Liste nicht, ist das kein Beleg.
  async _followRueckblickId(id) {
    if (this._openRueckblickEntryById(id)) return;
    const loaded = await this.loadRueckblickHistory({ silent: true });
    if (String(window.Alpine.store('nav').rueckblickEntryId) !== String(id)) return;
    if (this._openRueckblickEntryById(id) || loaded === false) return;
    this._dropRueckblickId(id, { notify: true });
  },
};
