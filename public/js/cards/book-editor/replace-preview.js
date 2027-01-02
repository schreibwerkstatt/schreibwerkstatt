// Teil von bookEditorCard (Facade cards/book-editor-card.js): «Alle ersetzen»
// mit Vorschau. Statt sofort über den ganzen Stream zu ersetzen, listet die
// Find-Leiste jede Stelle — Abschnitt, Satzumfeld, alt → neu — mit Haken; erst
// «N ersetzen» schreibt, und nur die markierten. Haken, Zähler und «alle» über
// die Auswahl-Leiste (selection-bar.js), die Liste wächst über list-window.js.
//
// Einstieg von aussen: Event `book-editor:find-replace` (Figurenkarte nach dem
// Umbenennen, book/figuren-pflege.js) belegt Suchen/Ersetzen samt Optionen vor
// und öffnet die Vorschau, sobald der Stream steht (`startFindReplace`).
//
// Bewusst nur im Bucheditor: er hält den ganzen Stream im DOM und ersetzt über
// seine eigene Save-Queue, Konfliktbehandlung und Undo je Abschnitt. Der
// Notebook-Finder bleibt auf den offenen Abschnitt beschränkt.

import { selectionState, selectionMethods } from '../../selection-bar.js';
import { listWindowState, listWindowMethods } from '../../list-window.js';
import { nameFormReplacement } from '../../editor/shared/text-find.js';
import { trackUsageEvent } from '../../usage-event.js';

// In sessionState der Karte: Vorschau und Auswahl gehören zum geladenen Buch.
export function replacePreviewState() {
  return {
    replacePreview: null,          // null = zu; sonst [{ id, m, pageName, before, text, after, newText }]
    _pendingReplacePreview: false, // Vorschau öffnen, sobald der Stream geladen ist
    ...selectionState(),
    ...listWindowState(),
  };
}

export const bookEditorReplacePreviewMethods = {
  ...selectionMethods,
  ...listWindowMethods,

  // Pflicht der Auswahl-Leiste: alle Zeilen der Vorschau sind «sichtbar» —
  // die Liste filtert nicht, das Fenster begrenzt nur das Rendern.
  selectionVisibleIds() {
    return (this.replacePreview || []).map(it => it.id);
  },

  // Ersatztext eines Treffers: mit Namensformen passt sich die Endung dem
  // neuen Namen an («Annas» → «Lenas», «Hans’»).
  _replacementFor(m) {
    return m?.suffix != null ? nameFormReplacement(m.suffix, this.findReplace) : this.findReplace;
  },

  openReplacePreview() {
    if (!this._canEdit() || !this.findTerm) return;
    this.recomputeFindMatches({ withContext: true });
    if (!this.findMatches.length) { this.closeReplacePreview(); return; }
    const items = this.findMatches.map((m, id) => {
      return {
        id, m,
        pageName: this._blockById(m.pageId)?.name || '',
        before: m.before, text: m.text, after: m.after,
        newText: this._replacementFor(m),
      };
    });
    this.listWindowSizes = {};
    this.replacePreview = items;
    // «Strauß» → «Strauss»: die Namenssuche trifft beide Schreibungen, was schon stimmt,
    // ist nicht angehakt.
    this.selectedIds = items.filter(it => it.newText !== it.text).map(it => it.id);
  },

  // Ersetzen-Feld geändert, Vorschau offen: «neu» je Zeile nachziehen, die
  // Haken bleiben. Geschrieben wird, was die Zeile zeigt (applyReplacePreview).
  onReplaceInput() {
    if (!this.replacePreview) return;
    for (const it of this.replacePreview) it.newText = this._replacementFor(it.m);
  },

  closeReplacePreview() {
    if (this.replacePreview) this.replacePreview = null;
    this.clearSelection();
  },

  // Nur die markierten Stellen ersetzen. Veraltete Treffer (seit dem Öffnen der
  // Vorschau im Block getippt) fallen heraus und werden gemeldet.
  applyReplacePreview() {
    if (!this._canEdit() || !this.replacePreview) return;
    const chosen = new Set(this.selectedVisibleIds());
    const items = this.replacePreview.filter(it => chosen.has(it.id));
    this.closeReplacePreview();
    if (!items.length) return;
    const textOf = new Map(items.map(it => [it.m, it.newText]));
    const { count, skipped } = this._replaceMatches(items.map(it => it.m), (m) => textOf.get(m));
    if (count) trackUsageEvent('find.replace', { editor: 'book', mode: 'all', count });
    const app = window.__app;
    const msg = skipped
      ? app?.tn('bookEditor.find.replacedSkipped', count, { skipped })
      : app?.tn('bookEditor.find.replacedAll', count);
    app?.setStatus?.(msg, false, 4000);
    this.$nextTick(() => this.recomputeFindMatches());
  },

  // Sprung zur Stelle einer Vorschau-Zeile im Stream (ohne zu ersetzen).
  revealPreviewItem(it) {
    const i = this.findMatches.indexOf(it.m);
    if (i >= 0) this._selectMatch(i);
  },

  // Vorbelegtes Suchen/Ersetzen von aussen (Event `book-editor:find-replace`):
  // `{ term, replace, caseSensitive?, wholeWord?, nameForms?, preview? }`.
  startFindReplace({ term = '', replace = '', caseSensitive, wholeWord, nameForms, preview = false } = {}) {
    this.closeReplacePreview();
    this.findTerm = String(term);
    this.findReplace = String(replace);
    if (caseSensitive != null) this.findCaseSensitive = !!caseSensitive;
    if (wholeWord != null) this.findWholeWord = !!wholeWord;
    if (nameForms != null) this.findNameForms = !!nameForms;
    this.findOpen = true;
    this._pendingReplacePreview = !!preview;
    // Stream schon da: gleich suchen. Sonst übernimmt das der Lade-Pfad
    // (book-editor-card.js#_load → _consumePendingReplacePreview).
    if (this.blocks.length && !this.loading) this.$nextTick(() => this._consumePendingReplacePreview());
  },

  _consumePendingReplacePreview() {
    if (!this._pendingReplacePreview) return;
    this._pendingReplacePreview = false;
    this.openReplacePreview();
    if (!this.replacePreview) this.recomputeFindMatches();
  },
};
