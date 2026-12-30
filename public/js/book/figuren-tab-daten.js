// Daten der Reiter «Alter» und «Lebenslauf» der Figuren-Karte: was beim Öffnen
// nachgeladen wird und ab wann der Reiter seinen Inhalt zeigt.
//
// Beide lesen vier Antworten (Katalog, Alters-Index, Schulwege, Stationen), die in
// beliebiger Reihenfolge eintreffen. Gezeigt wird erst, wenn alle da sind.
//
// Gespreadet in cards/figuren-card.js.

export const figurenTabDatenMethods = {
  // Daten des aktiven Reiters nachladen (Öffnen, Buchwechsel, Reiterwechsel).
  // «Alter» und «Lebenslauf» brauchen den Alters-Index — er gehoert nicht in den
  // heissen Katalog-Fetch. Der Lebenslauf liest denselben Index aus demselben
  // einen GET: er kennt auch ein NUR im Text gefundenes Geburtsjahr und macht
  // damit Figuren einsortierbar, die der Katalog allein nicht platzieren kann.
  // Non-fatal — ohne Lauf traegt der Katalog die Matrix allein. Danach die
  // Vorauswahl der Spalten.
  async _ensureFigurenTabDaten(alter = null) {
    const mode = this.figurenGraphModus;
    // Präsenz (Reiter und Streifen im Figur-Detail der Liste) zählt Szenen.
    if (mode === 'praesenz' || mode === 'liste') {
      if (!Alpine.store('catalog').szenen?.length) await window.__app.loadSzenen(Alpine.store('nav').selectedBookId);
      return;
    }
    if (mode === 'alter') return alter || this.ensureFigurenAlter();
    if (mode === 'lebenslauf') {
      await (alter || this.ensureFigurenAlter());
      // Fehlt noch eine Antwort, wählt der Bereit-Watcher (init).
      if (this.figurenLebenslaufBereit()) this.figurenLebenslaufEnsureAuswahl();
    }
  },

  // Alters-Index neben dem Katalog laden statt danach: beide Reiter zeigen ihren
  // Inhalt erst, wenn beides da ist. null, wenn der offene Reiter ihn nicht braucht.
  _figurenAlterVorab() {
    return ['alter', 'lebenslauf'].includes(this.figurenGraphModus) ? this.ensureFigurenAlter() : null;
  },

  // Alles da, was Spalten, Zeilenhöhen und Hinweise bestimmt? Vorher steht das
  // Skelett: eine Tabelle, die nach dem ersten Bild noch Spalten und Werte
  // dazubekommt, verteilt sich sichtbar neu. Ein gescheiterter Request zählt als
  // beantwortet — dann zeigt die Tabelle, was der Katalog weiss.
  figurenAlterBereit() {
    return (!!this.figurenAlterData || this._figurenAlterRetry)
      && this.figurSchulBereit && this._figurenKatalogDa();
  },

  // Beim ersten Laden ist die Liste leer, weil die Antwort fehlt, nicht das Buch.
  _figurenKatalogDa() {
    return !this.cardLoading || !!Alpine.store('catalog').figuren?.length;
  },

  // Wie figurenAlterBereit; Stationen bestimmen hier mit, wer zur Wahl steht.
  figurenLebenslaufBereit() {
    return this.figurenAlterBereit() && this.figurStationenBereit;
  },
};
