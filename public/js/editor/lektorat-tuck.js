// Befundliste und Leiste neben dem Notebook-Editor (docs/lektorat.md,
// „Befundliste und Leiste"): stehen beide neben dem Text, bleibt ihm auf einem
// Laptop kaum ein Drittel der Karte. Reicht der Textkörper nicht für zwei lesbare
// Spalten, tritt die Liste hinter die Leiste zurück (`findingsTucked`,
// app/app-root-getters.js); ein Knopf über dem Text holt sie zurück.

// Textkörper, ab dem Text und Befunde nebeneinander lesbar sind (je ~440 px).
export const FINDINGS_MIN_BODY_PX = 900;

// Erst ab hier steht die Leiste neben dem Editor (layout/aside-split.css);
// darunter liegt sie unter ihm und nimmt keine Breite weg.
const asideMQ = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(min-width: 1280px)') : null;

export function isFindingsNarrow(bodyWidth, asideBeside) {
  return !!asideBeside && bodyWidth > 0 && bodyWidth < FINDINGS_MIN_BODY_PX;
}

export const findingsTuckMethods = {
  // Breite von .editor-body-wrap (x-resize). Sie hängt nicht davon ab, ob die
  // Liste steht — sonst pendelte die Anzeige.
  measureFindingsRoom(width) {
    this.findingsNarrow = isFindingsNarrow(width, asideMQ?.matches);
  },

  // Zurückgetretene Liste holen: die Leiste macht Platz.
  showTuckedFindings() {
    if (this.findingsTucked) this._setAside(null);
  },
};
