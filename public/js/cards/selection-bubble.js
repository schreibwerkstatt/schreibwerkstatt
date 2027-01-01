// Aktionsleiste an einer Textmarkierung ausserhalb des Bearbeitens — gemeinsamer
// Kern der Lese-Bubble (cards/editor-read-bubble-card.js) und der Leiste an
// KI-Texten (cards/ai-text-bubble-card.js): wann sie erscheint, wo sie steht,
// Tastatur (Alt+F10 hinein, ←/→, Esc/Tab hinaus) und die Aktionen, die beide haben.
// Geometrie und Geste kommen aus editor/notebook/toolbar/bubble-*.js.
//
// Die Karte liefert:
//   _bubbleHost()    Container der aktuellen Markierung oder null (dann bleibt sie aus)
//   _watchesPointer() Beginnt hier überhaupt eine Markierung? (optional)
//   _beforePlace(host) Kopf-Zustand je Markierung (optional)
// Markup: `x-ref="bubble"`, `@keydown="onKeydown($event)"`, `@mousedown.prevent`.

import { selectionRangeIn } from '../ablage/ablage-html.js';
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

export const selectionBubbleState = () => ({
  show: false,
  x: 0,
  y: 0,
  tipSide: 'top',
  semantic: false,
  canBookChat: false,
  _raf: 0,
  _anchor: null,
  _host: null,
  _dismissed: null,   // mit Esc ausgeblendete Markierung
  _gesture: null,
  _unwatch: null,
  _abort: null,
});

export const selectionBubbleMethods = {
  _initBubble() {
    this._abort = new AbortController();
    const { signal } = this._abort;
    const later = () => this._schedule();
    const watches = () => this._watchesPointer?.() ?? true;
    this._gesture = watchSelectGesture({
      // Eine Markierung darf neben dem Text beginnen. Knöpfe der Leiste nicht:
      // sie ginge unter dem Zeiger weg.
      pointerIn: (t) => watches() && !this.$refs.bubble?.contains(t),
      keyIn: (t) => watches() && !inField(t),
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
      this._unwatch = on ? watchBubbleLayout(this._host, later) : null;
    });
  },

  _destroyBubble() {
    this._abort?.abort();
    this._unwatch?.();
    if (this._raf) cancelAnimationFrame(this._raf);
  },

  // Höchstens einmal je Frame.
  _schedule() {
    if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this._update(); });
  },

  /** Markierung mit Text im Container, sonst null. */
  _range(host = this._bubbleHost()) {
    const range = host && selectionRangeIn(host);
    return range && range.toString().trim() ? range : null;
  },

  _hasFocus() { return !!this.$refs.bubble?.contains(document.activeElement); },

  _update() {
    if (this._gesture.busy || inField(document.activeElement)) { this.show = false; return; }
    const host = this._bubbleHost();
    const range = this._range(host);
    if (!range) { this._dismissed = null; this.show = false; return; }
    if (sameRange(this._dismissed, range) || document.querySelector('dialog[open]')) { this.show = false; return; }
    this._dismissed = null;
    const band = clipBand(host, visibleBand());
    const sel = document.getSelection();
    this._anchor = band && bubbleAnchor(Array.from(range.getClientRects()), band, {
      forward: selForward(sel, range),
      touch: this._gesture.touch,
    });
    if (!this._anchor) { this.show = false; return; }
    // Anderer Container bei stehender Leiste: dessen Layout beobachten.
    if (this._host !== host && this.show) {
      this._unwatch?.();
      this._unwatch = watchBubbleLayout(host, () => this._schedule());
    }
    this._host = host;
    this.semantic = searchForSelection(sel.toString(), this.$store.config?.semanticSearchEnabled).mode === 'semantic';
    this.canBookChat = !unavailabilityReasonKey(featureByKey('bookchat'), featureCtx());
    this._beforePlace?.(host);
    this._place();
    this.show = true;
    // Die Knöpfe (und damit die Breite) hängen an der Markierung.
    whenBubbleMeasured(() => this.$refs.bubble, () => this.show, () => this._place());
  },

  _place() {
    if (!this._anchor) return;
    const { left, top, tipSide } = bubblePlace(this._anchor, this.$refs.bubble);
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
      bubbleButtons(this.$refs.bubble)[0]?.focus();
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
    if (roveBubble(e, bubbleButtons(this.$refs.bubble))) e.stopPropagation();
    else if (e.key === 'Tab') { e.preventDefault(); document.activeElement.blur(); }
  },

  // ── Gemeinsame Aktionen ─────────────────────────────────────────────────
  _text() { return oneLine(document.getSelection()?.toString()); },

  // Eigene Karte, neues Gespräch, nichts gesendet. `key`: Entwurf mit {text}.
  _draftBookChat(key, params) {
    const app = window.__app;
    const text = this._text();
    if (!text) return;
    this.show = false;
    return app.openBookChatDraft(app.t(key, { ...params, text }) + '\n');
  },

  search() {
    const { q, mode } = searchForSelection(this._text(), this.$store.config?.semanticSearchEnabled);
    if (!q) return;
    this.show = false;
    return window.__app.openSearchWithQuery(q, null, mode);
  },
};
