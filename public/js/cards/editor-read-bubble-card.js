// Alpine.data('editorReadBubbleCard') — Aktionsleiste an der Textmarkierung in
// der Leseansicht des Notebook-Editors (docs/notebook-editor.md «Lese-Bubble»).
// Gegenstück zur Bubble des Bearbeiten-Modus (editorToolbarCard): dieselbe Optik
// und dieselbe Mechanik (editor/notebook/toolbar/bubble-*.js), aber nur Aktionen,
// die den Text nicht verändern.
//
// Eigener State: show, x, y, tipSide, semantic. Alle Aktionen gehen über
// bestehende Root-Wege; hier steht nur, wann die Leiste erscheint und was sie
// ihnen mitgibt.
// Root behält: editMode, focusActive, showEditorCard, currentPage.

import { readSelectionStash } from '../ablage/stash-hotkey.js';
import { selectionRangeIn } from '../ablage/ablage-html.js';
import { notebookReadView } from '../editor/notebook/read-view.js';
import { bubbleAnchor } from '../editor/notebook/toolbar/bubble-anchor.js';
import { watchSelectGesture } from '../editor/notebook/toolbar/bubble-gesture.js';
import { clipBand, watchBubbleLayout } from '../editor/notebook/toolbar/bubble-layout.js';
import { bubbleButtons, bubblePlace, roveBubble, sameRange, selForward, whenBubbleMeasured } from '../editor/notebook/toolbar/bubble-place.js';
import { clipText } from '../utils/text-clip.js';
import { visibleBand } from '../viewport-band.js';
import { featureByKey, featureCtx, unavailabilityReasonKey } from './feature-registry.js';

// Länger nimmt die Suche nicht an (routes/search.js).
const SEARCH_MAX = 200;
const FIELD_SEL = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

const inField = (el) => !!el?.closest?.(FIELD_SEL);
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Suchanfrage zur Markierung: ein Wort geht in die Wortsuche, eine Passage in die
 * sinngemässe Suche (die Wortsuche fände nur genau diese Stelle).
 * @returns {{ q: string, mode: 'fts'|'semantic' }}
 */
export function searchForSelection(text, semanticEnabled) {
  const q = oneLine(text);
  const mode = semanticEnabled && q.includes(' ') ? 'semantic' : 'fts';
  return { q: q.length > SEARCH_MAX ? clipText(q, SEARCH_MAX).slice(0, -1) : q, mode };
}

export function registerEditorReadBubbleCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorReadBubbleCard', () => ({
    show: false,
    x: 0,
    y: 0,
    tipSide: 'top',
    semantic: false,
    canBookChat: false,
    _raf: 0,
    _anchor: null,
    _dismissed: null,   // mit Esc ausgeblendete Markierung
    _gesture: null,
    _unwatch: null,
    _abort: null,

    init() {
      this._abort = new AbortController();
      const { signal } = this._abort;
      const later = () => this._schedule();
      const reading = () => window.__app?.showEditorCard && !window.__app.editMode;
      this._gesture = watchSelectGesture({
        // Eine Markierung darf neben dem Text beginnen. Knöpfe der Leiste nicht:
        // sie ginge unter dem Zeiger weg.
        pointerIn: (t) => reading() && !this.$refs.readBubble?.contains(t),
        keyIn: (t) => reading() && !inField(t),
        onBusy: () => { this.show = false; },
        onIdle: later,
        signal,
      });
      document.addEventListener('selectionchange', later, { signal });
      window.addEventListener('scroll', later, { capture: true, passive: true, signal });
      window.visualViewport?.addEventListener('resize', later, { signal });
      window.visualViewport?.addEventListener('scroll', later, { signal });
      // Capture: ein Esc gehört der Leiste, nicht noch einem Griff darunter.
      document.addEventListener('keydown', (e) => this._onDocKeydown(e), { capture: true, signal });
      this.$watch('show', (on) => {
        this._unwatch?.();
        this._unwatch = on ? watchBubbleLayout(notebookReadView(), later) : null;
      });
      this.$watch('$app.editMode', later);
      this.$watch('$app.renderedPageHtml', () => this.$nextTick(later));
    },

    destroy() {
      this._abort?.abort();
      this._unwatch?.();
      if (this._raf) cancelAnimationFrame(this._raf);
    },

    // Höchstens einmal je Frame.
    _schedule() {
      if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this._update(); });
    },

    /** Markierung mit Text in der Leseansicht, sonst null. */
    _range() {
      const app = window.__app;
      if (!app?.showEditorCard || app.editMode || app.focusActive || app.pageContentLoading) return null;
      const range = selectionRangeIn(notebookReadView());
      return range && range.toString().trim() ? range : null;
    },

    _hasFocus() { return !!this.$refs.readBubble?.contains(document.activeElement); },

    _update() {
      if (this._gesture.busy || inField(document.activeElement) || document.querySelector('dialog[open]')) { this.show = false; return; }
      const range = this._range();
      if (!range) { this._dismissed = null; this.show = false; return; }
      if (sameRange(this._dismissed, range)) { this.show = false; return; }
      this._dismissed = null;
      const view = notebookReadView();
      const band = clipBand(view, visibleBand());
      const sel = document.getSelection();
      this._anchor = band && bubbleAnchor(Array.from(range.getClientRects()), band, {
        forward: selForward(sel, range),
        touch: this._gesture.touch,
      });
      if (!this._anchor) { this.show = false; return; }
      this.semantic = searchForSelection(sel.toString(), this.$store.config?.semanticSearchEnabled).mode === 'semantic';
      this.canBookChat = !unavailabilityReasonKey(featureByKey('bookchat'), featureCtx());
      this._place();
      this.show = true;
      // Die Knöpfe (und damit die Breite) hängen an der Markierung.
      whenBubbleMeasured(() => this.$refs.readBubble, () => this.show, () => this._place());
    },

    _place() {
      if (!this._anchor) return;
      const { left, top, tipSide } = bubblePlace(this._anchor, this.$refs.readBubble);
      this.x = left;
      this.y = top;
      this.tipSide = tipSide;
    },

    // Alt+F10 springt in die Leiste, Esc blendet sie für diese Markierung aus —
    // dieselben Griffe wie im Bearbeiten-Modus.
    _onDocKeydown(e) {
      if (!this.show || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
      if (e.key === 'F10' && e.altKey) {
        e.preventDefault();
        bubbleButtons(this.$refs.readBubble)[0]?.focus();
        return;
      }
      if (e.key !== 'Escape' || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (this._hasFocus()) { document.activeElement.blur(); return; }
      this._dismissed = this._range()?.cloneRange() || null;
      this.show = false;
    },

    onKeydown(e) {
      if (roveBubble(e, bubbleButtons(this.$refs.readBubble))) e.stopPropagation();
      else if (e.key === 'Tab') { e.preventDefault(); document.activeElement.blur(); }
    },

    // ── Aktionen ──────────────────────────────────────────────────────────
    _text() { return oneLine(document.getSelection()?.toString()); },

    listen() { window.__app.ttsFromSelection(); },

    // Dieselben Wege wie ⌘/Strg+Shift+1 und +2: Zitat ins Eingabefeld, nichts gesendet.
    pageChat() { return window.__app.openPageAsideFromKeyboard('chat'); },
    idee() { return window.__app.openPageAsideFromKeyboard('ideen'); },

    // Eigene Karte, neues Gespräch: der Buch-Chat weiss nicht, welcher Abschnitt
    // offen war, darum steht er dabei.
    bookChat() {
      const app = window.__app;
      const text = this._text();
      if (!text) return;
      this.show = false;
      return app.openBookChatDraft(app.t('readBubble.bookChatDraft', { page: app.currentPage?.name || '', text }) + '\n');
    },

    stash() { return readSelectionStash(window.__app)?.(); },

    search() {
      const { q, mode } = searchForSelection(this._text(), this.$store.config?.semanticSearchEnabled);
      if (!q) return;
      this.show = false;
      return window.__app.openSearchWithQuery(q, null, mode);
    },

    // startEdit nimmt die Markierung mit (edit/carry-selection.js).
    edit() { return window.__app.startEdit(); },
  }));
}
