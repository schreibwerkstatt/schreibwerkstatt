// Find & Replace im Notebook: Suchen & Ersetzen im Edit-Modus, nur Suchen in
// der Leseansicht. Öffnet per Cmd/Ctrl+F eine kleine Leiste über dem Text. Wird in Alpine.data('editorFindCard') gespread; `this` zeigt
// auf die Sub-Komponente, Root-Zugriffe via window.__app.

import { getEditEl, attachReflow } from './utils.js';
import { notebookReadView } from './notebook/read-view.js';
import { filterArtefactMatch } from './shared/find-artefacts.js';
import { trackUsageEvent } from '../usage-event.js';
import { focusPanelInput } from '../utils/focus-when-visible.js';
import { layoutWidth } from '../viewport-band.js';
import { collectMatches, createHighlightPair, rangeOf, matchStillValid, firstMatchFrom, revealRange, handleFindBarKeydown, handleReplaceKeydown } from './shared/text-find.js';

// Match-Suche + Offset-Rückmapping + Highlight-Registrierung liegen in
// shared/text-find.js — geteilt mit dem Bucheditor (cards/book-editor/find.js).
const findMatches = (root, term, caseSensitive, wholeWord) =>
  collectMatches(root, term, { caseSensitive, wholeWord });

// CSS Custom Highlight API – Paar aus „alle Treffer" und „aktueller Treffer".
// Die Highlights gehören zum Dokument, nicht zum DOM-Baum, landen also nicht
// im gespeicherten Seiten-HTML.
const highlights = createHighlightPair('edit-find-match', 'edit-find-current');
const clearHighlights = highlights.clear;

export const editorFindCardMethods = {
  // Leseansicht mit durchsuchbarem Text. Ein offener Dialog (Fassungsansicht)
  // liegt darüber und behält die Browser-Suche.
  _findReading() {
    const app = window.__app;
    return !!(app?.showEditorCard && !app.editMode && app.renderedPageHtml && !app.currentPageEmpty);
  },

  _findAvailable() {
    const app = window.__app;
    if (app?.editMode) return !app.focusActive;
    return this._findReading() && !document.querySelector('dialog[open]');
  },

  // Sichtbarkeit der Leiste (Template + Nutzungs-Event).
  findVisible() {
    return !!(this.findOpen && (window.__app?.editMode || this._findReading()));
  },

  _findRoot() {
    return window.__app?.editMode ? getEditEl() : notebookReadView();
  },

  openFind() {
    if (!window.__app?.editMode && !this._findReading()) return;
    const sel = window.getSelection();
    if (sel && sel.toString() && sel.rangeCount > 0) {
      if (this._findRoot()?.contains(sel.anchorNode)) {
        const picked = sel.toString();
        if (picked.length > 0 && picked.length <= 200 && !/\n/.test(picked)) {
          this.findTerm = picked;
        }
      }
    }
    this.findOpen = true;
    this._positionFindWidget();
    this._installFindReflow();
    this.$nextTick(() => {
      focusPanelInput(() => this.findOpen && document.querySelector('.edit-find-input'), { select: true });
      this.recomputeFindMatches();
    });
  },

  closeFind() {
    this.findOpen = false;
    this.findMatches = [];
    this.findIndex = -1;
    clearHighlights();
    if (this._findRecomputeTimer) { clearTimeout(this._findRecomputeTimer); this._findRecomputeTimer = null; }
    this._uninstallFindReflow();
    if (window.__app?.editMode) getEditEl()?.focus();
  },

  // Position an die rechte obere Ecke der Editor-Karte koppeln.
  // Bewusst position:fixed (teleportiert, scrollt nicht mit), damit die
  // Leiste beim Scrollen sichtbar bleibt – Position relativ zur aktuellen
  // Karten-Box des Editors, nicht zum Viewport.
  _positionFindWidget() {
    const card = document.getElementById('editor-card');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const width = 420;
    const right = rect.right - 12;
    const x = Math.max(12, Math.min(layoutWidth() - width - 12, right - width));
    const y = Math.max(12, rect.top + 12);
    // Nur schreiben, wenn sich etwas geaendert hat — der ResizeObserver der
    // Karte feuert auch beim Tippen (Hoehe) und wuerde sonst bei jedem
    // Tastendruck den Alpine-State anstossen.
    if (x === this.findX && y === this.findY) return;
    this.findX = x;
    this.findY = y;
  },

  _installFindReflow() {
    if (this._findReflowDetach) return;
    this._findReflowDetach = attachReflow(() => this._positionFindWidget());
    // Die Karte waechst und schrumpft, wenn eine Leiste daneben aufgeht
    // (Abschnitts-Chat, Ideen, Referenz) oder geschlossen wird. Scroll- und
    // Resize-Listener decken das nicht ab – ohne Beobachter bliebe die Leiste
    // an der alten Position kleben: ueber der geoeffneten Leiste und nach dem
    // Schliessen zu weit links.
    const card = document.getElementById('editor-card');
    if (card && typeof ResizeObserver !== 'undefined') {
      this._findCardRO = new ResizeObserver(() => this._positionFindWidget());
      this._findCardRO.observe(card);
    }
  },

  _uninstallFindReflow() {
    if (this._findReflowDetach) {
      this._findReflowDetach();
      this._findReflowDetach = null;
    }
    if (this._findCardRO) {
      this._findCardRO.disconnect();
      this._findCardRO = null;
    }
  },

  onFindInput() {
    if (this._findRecomputeTimer) clearTimeout(this._findRecomputeTimer);
    this._findRecomputeTimer = setTimeout(() => {
      this._findRecomputeTimer = null;
      this.recomputeFindMatches();
      if (this.findMatches.length > 0) this._selectFindMatch(0);
    }, 120);
  },

  recomputeFindMatches() {
    const root = this._findRoot();
    if (!root || !this.findTerm) {
      this.findMatches = [];
      this.findIndex = -1;
      this._refreshFindHighlights();
      return;
    }
    const found = findMatches(root, this.findTerm, this.findCaseSensitive, this.findWholeWord);
    this.findMatches = window.__app?.editMode ? found : found.map(m => filterArtefactMatch(m, root)).filter(Boolean);
    this.findIndex = this.findMatches.length > 0 ? 0 : -1;
    this._refreshFindHighlights();
  },

  // Neu suchen und beim aktuellen Treffer bleiben (Text unverändert, nur ein
  // Diagramm kam dazu).
  _refindKeepingCurrent() {
    const cur = this.findMatches[this.findIndex];
    this.recomputeFindMatches();
    const i = cur ? this.findMatches.findIndex(m => m.startNode === cur.startNode && m.startOffset === cur.startOffset) : -1;
    if (i > 0) { this.findIndex = i; this._refreshFindHighlights(); }
  },

  // Alle Treffer hervorheben (reine Render-Ebene, kein DOM-Eingriff). Läuft
  // ohne Effekt, falls der Browser die API nicht kennt – native Selektion des
  // aktuellen Treffers bleibt immer bestehen.
  _refreshFindHighlights() {
    highlights.paint(this.findMatches, this.findIndex);
  },

  findNext() {
    if (this.findMatches.length === 0) { this.recomputeFindMatches(); }
    if (this.findMatches.length === 0) return;
    const next = (this.findIndex + 1) % this.findMatches.length;
    this._selectFindMatch(next);
  },

  findPrev() {
    if (this.findMatches.length === 0) { this.recomputeFindMatches(); }
    if (this.findMatches.length === 0) return;
    const prev = (this.findIndex - 1 + this.findMatches.length) % this.findMatches.length;
    this._selectFindMatch(prev);
  },

  _selectFindMatch(i) {
    this.findIndex = i;
    this._refreshFindHighlights();
    const m = this.findMatches[i];
    if (!m || !m.startNode || !m.endNode) return;
    // Leseansicht: nur einfärben und hinscrollen. Eine Markierung gälte dort als
    // Auswahl des Users (Kopieren, Vorlesen ab Markierung).
    if (!window.__app?.editMode) {
      try { revealRange(rangeOf(m)); } catch { /* neu gerendert – nächste Suche fängt's */ }
      return;
    }
    // selection.addRange() im contenteditable entreisst ihm den Fokus –
    // aktiven Fokus merken und nach der Selektion zurückgeben, damit der
    // User im Finder weitertippen kann.
    const prevActive = document.activeElement;
    const fromFind = prevActive && prevActive.closest && prevActive.closest('.edit-find');
    try {
      const range = rangeOf(m);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      // Treffer selbst zentrieren, nicht seinen Absatz — sonst rutscht ein
      // Treffer in der ersten Zeile eines langen Absatzes über die Oberkante.
      // Im Edit-Modus scrollt das contenteditable selbst, nicht das Fenster.
      revealRange(range);
    } catch (e) { /* DOM hat sich geändert – nächster Tick fängt's */ }
    if (fromFind && prevActive.focus) prevActive.focus();
  },

  replaceCurrent() {
    if (!window.__app?.editMode) return;
    if (this.findMatches.length === 0) return;
    const m = this.findMatches[this.findIndex];
    if (!m || !m.startNode || !m.endNode) return;
    const editEl = getEditEl();
    if (!editEl) return;
    // Treffer veraltet (seit der Suche getippt): neu suchen und den Klick nicht
    // ausführen — der User sieht den aktualisierten Treffer und bestätigt erneut.
    // Gleiche Prüfung wie im Bucheditor (shared/text-find.js).
    if (!matchStillValid(m, this.findTerm, this.findCaseSensitive)) {
      const at = this.findIndex;
      this.recomputeFindMatches();
      if (this.findMatches.length > 0) this._selectFindMatch(Math.min(at, this.findMatches.length - 1));
      return;
    }
    try {
      const range = rangeOf(m);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      editEl.focus();
      const at = this.findIndex;
      document.execCommand('insertText', false, this.findReplace);
      trackUsageEvent('find.replace', { editor: 'notebook', mode: 'one', count: 1 });
      // insertText setzt den Caret hinter den eingefügten Text: dort geht es
      // weiter — nicht am Seitenanfang (recomputeFindMatches setzt den Index
      // auf 0) und nicht im eingefügten Text, falls er den Suchbegriff enthält.
      const after = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      after?.collapse(false);
      window.__app?._markEditDirty?.();
      this.$nextTick(() => {
        this.recomputeFindMatches();
        if (this.findMatches.length === 0) return;
        let i = after?.startContainer?.isConnected ? firstMatchFrom(this.findMatches, after) : -1;
        if (i < 0) i = after ? 0 : Math.min(at, this.findMatches.length - 1);
        this._selectFindMatch(i);
      });
    } catch (e) { /* ignorieren */ }
  },

  replaceAll() {
    if (!window.__app?.editMode) return;
    const editEl = getEditEl();
    if (!editEl) return;
    const matches = findMatches(editEl, this.findTerm, this.findCaseSensitive, this.findWholeWord);
    if (matches.length === 0) return;
    editEl.focus();
    // Von hinten nach vorne: Ersetzungen weiter hinten im Dokument
    // lassen die Ranges der früheren Treffer intakt – keine erneuten
    // Match-Scans, damit "Ersatz enthält Suchbegriff" nicht endlos loopt.
    let count = 0;
    for (let i = matches.length - 1; i >= 0; i--) {
      try {
        const range = rangeOf(matches[i]);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('insertText', false, this.findReplace);
        count++;
      } catch (e) { /* Match ungültig – überspringen */ }
    }
    const app = window.__app;
    app?._markEditDirty?.();
    if (count) trackUsageEvent('find.replace', { editor: 'notebook', mode: 'all', count });
    app?.setStatus?.(app.t('find.replacedAll', { n: count }), false, 3000);
    this.$nextTick(() => this.recomputeFindMatches());
  },

  // Tastatur innerhalb der Find-Leiste.
  onFindKeydown(event) {
    handleFindBarKeydown(event, { next: () => this.findNext(), prev: () => this.findPrev(), close: () => this.closeFind() });
  },

  // Ersetzen-Feld: Enter ersetzt, Cmd/Ctrl+Enter ersetzt alle (Regel im geteilten Kern).
  onReplaceKeydown(event) {
    handleReplaceKeydown(event, { replace: () => this.replaceCurrent(), replaceAll: () => this.replaceAll() });
  },
};
