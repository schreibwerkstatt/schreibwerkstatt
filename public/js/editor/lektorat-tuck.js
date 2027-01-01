// Befundliste und Leiste neben dem Notebook-Editor (docs/lektorat.md,
// „Befundliste und Leiste"): stehen beide neben dem Text, bleibt ihm auf einem
// Laptop kaum ein Drittel der Karte. Reicht der Textkörper nicht für zwei lesbare
// Spalten, tritt die Liste hinter die Leiste zurück (`findingsTucked`,
// app/app-root-getters.js); ein Knopf über dem Text holt sie zurück. Dasselbe gilt
// in der Leseansicht für die Leser-Kommentare (`commentsTucked`).

import { EVT } from '../events.js';

// Textkörper, ab dem Text und Befunde nebeneinander lesbar sind (je ~440 px).
export const FINDINGS_MIN_BODY_PX = 900;
// Dasselbe für Text (~440 px) + Kommentar-Leiste (bis 340 px, notebook/comments-rail.css).
export const COMMENTS_MIN_BODY_PX = 800;

// Erst ab hier steht die Leiste neben dem Editor (layout/aside-split.css);
// darunter liegt sie unter ihm und nimmt keine Breite weg.
const asideMQ = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(min-width: 1280px)') : null;

export function isFindingsNarrow(bodyWidth, asideBeside, min = FINDINGS_MIN_BODY_PX) {
  return !!asideBeside && bodyWidth > 0 && bodyWidth < min;
}

export const findingsTuckMethods = {
  // Breite von .editor-body-wrap (x-resize). Sie hängt nicht davon ab, ob die
  // Liste steht — sonst pendelte die Anzeige.
  measureFindingsRoom(width) {
    this.findingsNarrow = isFindingsNarrow(width, asideMQ?.matches);
    this.commentsNarrow = isFindingsNarrow(width, asideMQ?.matches, COMMENTS_MIN_BODY_PX);
  },

  // Leiste und Ablage räumen die Spalte neben dem Text.
  closeEditorColumn() {
    this._setAside(null);
    if (this.editorColumnOpen) this.ablagePanelOpen = false;
  },

  // Zurückgetretene Liste holen: die Leiste macht Platz.
  showTuckedFindings() {
    if (this.findingsTucked) this.closeEditorColumn();
  },

  // Dasselbe für die Kommentare; auch der Sprung zu einem Kommentar geht hierüber.
  showTuckedComments() {
    if (this.commentsTucked) this.closeEditorColumn();
  },

  // Knopf in den Abschnitts-Aktionen: zurückgetretene zuerst holen, sonst umschalten.
  togglePageComments() {
    if (this.commentsTucked) this.showTuckedComments();
    else window.dispatchEvent(new CustomEvent(EVT.COMMENTS_RAIL_TOGGLE));
  },
};
