// Befundliste und Leiste neben dem Notebook-Editor (docs/lektorat.md,
// „Befundliste und Leiste"): stehen beide neben dem Text, bleibt ihm auf einem
// Laptop kaum ein Drittel der Karte. Reicht der Textkörper nicht für zwei lesbare
// Spalten, weicht zuerst der Seitenbaum (`findingsNeedTree` → `treeAway`,
// app/window-layout.js). Genügt auch das nicht, tritt die Liste hinter die Leiste
// zurück (`findingsTucked`, app/app-root-getters.js); ein Knopf über dem Text holt sie
// zurück. In der Leseansicht treten die Leser-Kommentare zurück (`commentsTucked`),
// für sie weicht der Baum nicht.

import { EVT } from '../events.js';
import { layoutFits } from '../app/layout-mq.js';
import { moveLayout } from '../app/layout-move.js';
import { moveAsides } from '../app/aside-change.js';
import { dialogOpen, focusMainContent } from '../app/pane-focus.js';

// Textkörper, ab dem Text und Befunde nebeneinander lesbar sind (je ~430 px).
// Ohne Seitenbaum erreicht ihn ein Fenster von 1440 px mit Leiste (887 px).
export const FINDINGS_MIN_BODY_PX = 880;
// Dasselbe für Text (~440 px) + Kommentar-Leiste (bis 340 px, notebook/comments-rail.css).
export const COMMENTS_MIN_BODY_PX = 800;

export function isFindingsNarrow(bodyWidth, asideBeside, min = FINDINGS_MIN_BODY_PX) {
  return !!asideBeside && bodyWidth > 0 && bodyWidth < min;
}

/** Fehlt den Befunden nur der Platz des Seitenbaums? `free` = Textkörper ohne ihn. */
export function needsTreeRoom(free, tree, min = FINDINGS_MIN_BODY_PX) {
  return free >= min && free - tree < min;
}

// Platz des Seitenbaums samt Spaltenabstand; zuletzt gemessen, als er Spalte war.
let treeRoom = 296;
function measureTreeRoom() {
  const tree = document.getElementById('layout-sidebar');
  const w = tree?.getBoundingClientRect().width || 0;
  if (w > 0) treeRoom = w + (parseFloat(getComputedStyle(tree.parentElement).columnGap) || 0);
  return treeRoom;
}

export const findingsTuckMethods = {
  // Breite von .editor-body-wrap (x-resize). Sie hängt nicht davon ab, ob die
  // Liste steht — sonst pendelte die Anzeige.
  measureFindingsRoom(width) {
    this._measureTreeNeed(width);
    // Weicht der Baum, wird der Körper erst im nächsten Bild breit.
    this.findingsNarrow = (this.asideZoom || !this.findingsNeedTree) && isFindingsNarrow(width, layoutFits('asideBeside'));
    this.commentsNarrow = isFindingsNarrow(width, layoutFits('asideBeside'), COMMENTS_MIN_BODY_PX);
  },

  // Gerechnet wird mit dem Platz ohne Baum, ob er gerade steht oder nicht: sonst käme er
  // zurück, sobald er gewichen ist.
  _measureTreeNeed(width) {
    // «Kurz gross» ist vorübergehend: der Baum soll dafür nicht kommen und gehen.
    if (!(width > 0) || this.asideZoom) return;
    // Am Griff des Baums gezogen: nicht unter der Maus wegnehmen.
    if (document.body.classList.contains('col-resizing')) {
      this._roomWidth = width;
      if (this._roomWaits) return;
      this._roomWaits = true;
      const done = () => {
        if (!this._roomWaits) return;
        this._roomWaits = false;
        this.measureFindingsRoom(this._roomWidth);
      };
      // `pointerup` des Griffs steht schon an, dieser kommt danach.
      for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, done, { once: true });
      return;
    }
    const tree = this.sidebarState() === 'column' ? measureTreeRoom() : 0;
    const need = needsTreeRoom(width + tree, treeRoom);
    if (need === this.findingsNeedTree) return;
    const set = () => { this.findingsNeedTree = need; };
    // Ohne Befunde bewegt sich nichts: eine laufende Bewegung der Leisten nicht neu starten.
    if (this.checkDone && this.editorColumnOpen) moveLayout(set); else set();
  },

  // Leiste und Ablage räumen die Spalte neben dem Text.
  closeEditorColumn() { moveAsides(this, { type: 'clearColumn' }); },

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

  // ⌘/Strg+Shift+L: Leser-Kommentare ein-/ausblenden, in der Leseansicht des
  // Notebook-Editors und im Bucheditor. Nur wo der Knopf dafür steht; sonst behält
  // der Browser die Taste (Edge: «Einfügen und suchen»).
  handleCommentsHotkey(event) {
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key?.toLowerCase() !== 'l') return;
    if (event.defaultPrevented || this.focusActive || dialogOpen()) return;
    const book = this.showBookEditorCard ? window.__bookEditorCard : null;
    const total = book ? book.commentTotalCount : this.showEditorCard && !this.editMode && this.pageCommentTotal;
    if (!total) return;
    event.preventDefault();
    if (event.repeat) return;
    const inRail = document.activeElement?.closest?.('.comment-rail');
    if (book) book.toggleCommentRail(); else this.togglePageComments();
    if (inRail) focusMainContent();
  },
};
