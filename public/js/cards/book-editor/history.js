// Teil von bookEditorCard (Facade cards/book-editor-card.js): Undo/Redo pro
// Seite über den geteilten Kern editor/shared/edit-history.js (derselbe wie
// Notebook- und Fokus-Editor, eigene Instanzen). Methoden in den Card-Scope
// gespreadet (gemeinsames `this`).
//
// WARUM NICHT DAS NATIVE UNDO DES BROWSERS:
//   1. Find/Replace mutiert per Range (deleteContents/insertNode) — das landet
//      nicht im Browser-Stack und entwertet ihn: danach nimmt Strg+Z weder den
//      Replace noch das Tippen davor zurück.
//   2. Chromium/WebKit führen ein überzähliges Strg+Z auf einer bereits
//      verlassenen (inaktiven) Seite aus. Deren DOM trägt Anzeige-Artefakte
//      (gerendertes Mermaid-SVG, Nummern-Badges) — über `input` wäre das SVG in
//      `block.html` und von dort ins Manuskript gelaufen.
//   3. WebKit fasst eine lange Tipp-Strecke zu EINEM Undo-Schritt zusammen
//      (siehe Kopf von edit-history.js).
// Der native Stack wird darum nie bedient: Strg+Z/Strg+Shift+Z/Strg+Y
// (keydown) und `beforeinput` mit historyUndo/historyRedo (Bearbeiten-Menü,
// Kontextmenü, iOS-Schütteln) werden abgefangen und hierher umgeleitet.
//
// Pro Seite, nicht streamweit: ein Undo über Seitengrenzen müsste Blöcke
// aktivieren und scrollen und bräche „genau ein aktiver Block".
//
// INVARIANTE Snapshots: nur vom AKTIVEN Block (der ist artefaktfrei, siehe
// _syncBlockDiagrams) oder von `block.html` (bereinigt). `getRoot` liefert für
// inaktive Seiten null, ausser während `_historyRecordInactive` einen
// losgelösten Container aus `block.html` vorlegt.

import { createEditHistory } from '../../editor/shared/edit-history.js';
import { matchHistoryCommand } from '../../editor/shared/shortcuts.js';
import { createSnapshotRebaser } from '../../editor/shared/history-rebase.js';

export const bookEditorHistoryMethods = {
  _historyFor(pageId, { create = false } = {}) {
    const all = (this._histories ||= new Map());
    let h = all.get(pageId);
    if (h || !create) return h || null;
    h = createEditHistory({
      getRoot: () => {
        if (this._histCaptureEl && this._histCapturePageId === pageId) return this._histCaptureEl;
        if (this.activePageId !== pageId) return null;
        return this._blockEl(pageId);
      },
      // Wie _mountBlockEl/_maybeRehydrate: der Bucheditor mountet roh, der
      // aktive Block trägt keine Artefakte, die neu zu stempeln wären.
      mountHtml: (el, html) => { el.innerHTML = html; },
      // Dirty/Autosave setzt das vom Kern dispatchte `input` über
      // _onBlockInput — hier nur, was davon nicht abgedeckt ist.
      onRestored: () => {
        if (this.commentRailVisible) this._scheduleCommentRecompute();
      },
      onChange: () => { this._histTick++; },
    });
    all.set(pageId, h);
    return h;
  },

  _blockEl(pageId) {
    return this.$root?.querySelector(`[data-book-editor-page="${pageId}"]`) || null;
  },

  // Beim Aktivieren (DOM bereits artefaktfrei): Baseline oder — bei schon
  // vorhandenem Verlauf — Anschluss-Snapshot (Dedupe gegen die Spitze).
  _historyOnActivate(pageId, el) {
    const h = this._historyFor(pageId);
    if (h) h.pushNow();
    else this._historyFor(pageId, { create: true }).reset(el.innerHTML);
  },

  // VOR dem Wechsel von activePageId: offenen Debounce der verlassenen Seite
  // einlösen, solange getRoot sie noch liefert — sonst verpufft die letzte
  // Tipp-Strecke als Undo-Schritt.
  _historyOnDeactivate(pageId) {
    this._historyFor(pageId)?.pushNow();
  },

  // Externe Mutation einer inaktiven Seite (Find/Replace): als Schritt in ihren
  // Verlauf, sonst springt das erste Undo nach der Reaktivierung zwei Stände
  // zurück und nimmt den Replace stillschweigend mit. Den Verlauf (samt Stand
  // davor) legt `_historyBeforeReplace` an, bevor der DOM geändert wird.
  _historyRecordInactive(block) {
    const h = this._historyFor(block.pageId);
    if (!h) return;
    const el = document.createElement('div');
    el.innerHTML = block.html;
    this._histCaptureEl = el;
    this._histCapturePageId = block.pageId;
    try { h.pushNow(); } finally {
      this._histCaptureEl = null;
      this._histCapturePageId = null;
    }
  },

  // Vor einem Ersetzen in Seite `pageId` den Stand davor sichern. Aktiv: der
  // Live-DOM als Schritt. Inaktiv mit Verlauf: dessen Spitze ist schon der
  // Stand davor (beim Verlassen eingelöst). Inaktiv OHNE Verlauf (in dieser
  // Sitzung nie aktiviert — bei «Alle ersetzen» fast jeder Abschnitt): ein
  // Verlauf mit `block.html` als Ausgangsstand. Ohne ihn hätte das Ersetzen
  // keinen Vorher-Stand, und das erste Aktivieren nähme den ersetzten Text
  // als Baseline — Strg+Z könnte es nie zurücknehmen.
  _historyBeforeReplace(pageId) {
    if (this.activePageId === pageId) { this._historyPushNow(pageId); return; }
    if (this._historyFor(pageId)) return;
    const block = this._blockById(pageId);
    if (!block) return;
    this._historyFor(pageId, { create: true }).reset(block.html);
  },

  // Kollisionsfreier Merge (book-editor/conflict.js#_applyBlockHtml): `write()`
  // schreibt den gemergten Stand, der Verlauf wird auf den Remote-Stand gehoben
  // statt verworfen (shared/history-rebase.js) — die eigenen Schritte bleiben
  // rückgängig machbar, die fremden Blöcke stehen in jedem Stand. Aktiver Block:
  // Vorher-/Nachher-Stand aus dem Live-DOM. Inaktiver: aus `block.html` über
  // einen losgelösten Container (wie _historyRecordInactive). Liefert false,
  // wenn die Seite keinen Verlauf hat — dann hat `write()` nicht stattgefunden.
  _historyRebaseAround(block, write, { base, remote }) {
    const h = this._historyFor(block.pageId);
    if (!h) return false;
    const el = this.activePageId === block.pageId ? null : document.createElement('div');
    if (el) {
      el.innerHTML = block.html;
      this._histCaptureEl = el;
      this._histCapturePageId = block.pageId;
    }
    try {
      h.pushNow();
      write();
      if (el) el.innerHTML = block.html;
      h.rebase(createSnapshotRebaser(base, remote));
    } finally {
      if (el) {
        this._histCaptureEl = null;
        this._histCapturePageId = null;
      }
    }
    return true;
  },

  _historyPushSoon(pageId) { this._historyFor(pageId)?.pushSoon(); },
  _historyPushNow(pageId) { this._historyFor(pageId)?.pushNow(); },

  // Verlauf einer Seite verwerfen — „Server-Fassung übernehmen" darf per Undo
  // nicht in die verworfene eigene Fassung zurückführen.
  _historyDrop(pageId) {
    this._histories?.get(pageId)?.clear();
    this._histories?.delete(pageId);
  },

  _historyDropAll() {
    if (this._histories) for (const h of this._histories.values()) h.clear();
    this._histories = new Map();
    this._histTick++;
  },

  // `_histTick` (hochgezählt über onChange des Kerns) macht die Abfrage
  // reaktiv: der Kern ist framework-frei und sein Stack für Alpine unsichtbar.
  bookEditorCanUndo() {
    void this._histTick;
    return this.activePageId != null && !!this._historyFor(this.activePageId)?.canUndo();
  },

  bookEditorCanRedo() {
    void this._histTick;
    return this.activePageId != null && !!this._historyFor(this.activePageId)?.canRedo();
  },

  bookEditorUndo() {
    if (this.activePageId == null) return;
    this._historyFor(this.activePageId)?.undo();
  },

  bookEditorRedo() {
    if (this.activePageId == null) return;
    this._historyFor(this.activePageId)?.redo();
  },

  // keydown am Block: true = konsumiert.
  _historyKeydown(event) {
    const cmd = matchHistoryCommand(event);
    if (!cmd) return false;
    event.preventDefault();
    if (cmd === 'undo') this.bookEditorUndo();
    else this.bookEditorRedo();
    return true;
  },

  // Natives Undo über andere Wege als die Tastatur.
  onBlockBeforeInput(event) {
    const t = event.inputType;
    if (t !== 'historyUndo' && t !== 'historyRedo') return;
    event.preventDefault();
    if (t === 'historyUndo') this.bookEditorUndo();
    else this.bookEditorRedo();
  },
};
