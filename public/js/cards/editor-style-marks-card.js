// editorStyleMarksCard — Live-Stilmarkierungen im Notebook-Editor (Edit-Modus).
// Deterministisch, ohne KI: Füllwörter, Adverbien, Passiv, lange Sätze,
// Wortwiederholung (Erkennung: shared/style-analysis.js, eine Quelle mit der
// Stil-Heatmap; DOM: editor/notebook/style-marks.js).
//
// Lifecycle:
//   - Aktiv, wenn `$store.shell.styleMarks.enabled` (oder eine andockende
//     Absatz-Ebene über `readability`) und Edit-Modus ohne Focus-Editor.
//   - Neuberechnung: nach Eingabe entprellt (INPUT_DEBOUNCE_MS; der Block mit der
//     Eingabe verliert seine Marken sofort), nach Scroll/Resize kurz entprellt
//     (SCROLL_DEBOUNCE_MS), nach Einstellungs-, Seiten-, Modus- und
//     Katalogwechsel.
//   - Nach jeder Neuberechnung: Event `style-marks:updated` (EVT.STYLE_MARKS_UPDATED)
//     mit den Blöcken des Sichtbands; abgeschaltet mit leerer Liste.
//   - Tooltip: Maus ruht auf einer Marke (HOVER_DELAY_MS) oder Toolbar-Menü
//     «Markierung am Cursor» (Tastatur). Aktionen: Synonym-Picker
//     («Alternative», Wort-Kategorien) und Kategorie ausblenden.

import { EVT } from '../events.js';
import {
  renderStyleMarks, clearStyleMarks, pruneStyleMarksInBlock, inputBlockOf,
  findStyleMarkAtPoint, findStyleMarkAtCaret,
} from '../editor/notebook/style-marks.js';
import { nameStopwords } from '../shared/style-analysis.js';
import { toEntitiesList } from '../editor/notebook/entities.js';
import { saveStyleMarkPrefs } from '../editor/notebook/style-marks-prefs.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';
import { computePopoverPos, refinePopoverPos, viewportBand } from '../popover-anchor.js';
import { tFetchError } from '../i18n.js';

const INPUT_DEBOUNCE_MS = 400;
const SCROLL_DEBOUNCE_MS = 120;
const HOVER_DELAY_MS = 350;
const TIP_W_EST = 280;
const TIP_H_EST = 110;
// Wort-Treffer, für die «Alternative» (Synonym-Picker) sinnvoll ist: Kategorie
// oder, in `weak`, die Regel (Adverb ja, Passiv-Konstruktion nein).
const SYNONYM_KINDS = new Set(['filler', 'adverb', 'repeat']);

export function registerEditorStyleMarksCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorStyleMarksCard', () => ({
    // Offener Tooltip: null = zu; sonst { kind, token, words, distance, synonym, top, left }.
    styleTip: null,
    styleTipError: '',
    // Marken des letzten Durchlaufs (kind, range, hit, block) — nicht reaktiv
    // halten (Range-Objekte mag Alpines Proxy nicht), darum `_`-Präfix + raw.
    _marks: [],
    _tipMark: null,
    _tipRect: null,
    _timer: null,
    _hoverTimer: null,
    _hoverMark: null,
    _abort: null,
    // Namens-Stoppwörter, gecacht je Katalog-Stand.
    _namesSrc: null,
    _names: null,

    init() {
      this._abort = new AbortController();
      const signal = this._abort.signal;
      const editTarget = (e) => e.target?.closest?.(NORMAL_SELECTOR);

      document.addEventListener('input', (e) => {
        if (!this._wanted() || !editTarget(e)) return;
        this.closeStyleTip();
        const el = document.querySelector(NORMAL_SELECTOR);
        this._marks = pruneStyleMarksInBlock(this._marks, inputBlockOf(el));
        this._schedule(INPUT_DEBOUNCE_MS);
      }, { signal });
      window.addEventListener(EVT.EDITOR_TEXT_INSERTED, () => {
        if (this._wanted()) this._schedule(INPUT_DEBOUNCE_MS);
      }, { signal });

      const onMove = () => { if (this._wanted()) { this.closeStyleTip(); this._schedule(SCROLL_DEBOUNCE_MS); } };
      window.addEventListener('scroll', onMove, { capture: true, passive: true, signal });
      window.addEventListener('resize', onMove, { passive: true, signal });
      window.visualViewport?.addEventListener('resize', onMove, { passive: true, signal });

      document.addEventListener('pointermove', (e) => this._onPointerMove(e), { passive: true, signal });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.styleTip) { this.closeStyleTip(); }
      }, { signal });
      window.addEventListener(EVT.STYLE_MARKS_TIP_AT_CARET, () => this.openStyleTipAtCaret(), { signal });
      window.addEventListener(EVT.STYLE_MARKS_TOGGLE, (e) => this._toggle(e.detail?.kind || null), { signal });

      const app = () => window.__app;
      this.$watch(() => JSON.stringify(Alpine.store('shell').styleMarks), () => this._schedule(0));
      this.$watch(() => app()?.editMode, () => this._schedule(0));
      this.$watch(() => app()?.focusActive, () => this._schedule(0));
      this.$watch(() => app()?.currentPage?.id, () => this._schedule(0));
      this.$watch(() => app()?.citationLangForCurrentBook, () => this._schedule(0));
      this.$watch(() => [Alpine.store('catalog').figuren, Alpine.store('catalog').orte], () => this._schedule(INPUT_DEBOUNCE_MS));
      this.$nextTick(() => this._schedule(0));
    },

    destroy() {
      if (this._timer) { clearTimeout(this._timer); this._timer = null; }
      if (this._hoverTimer) { clearTimeout(this._hoverTimer); this._hoverTimer = null; }
      this._abort?.abort();
      clearStyleMarks();
      this._marks = [];
    },

    _prefs() { return Alpine.store('shell').styleMarks; },

    /** Läuft die Ebene überhaupt (Markierung oder andockende Absatz-Ebene)? */
    _wanted() {
      const p = this._prefs();
      const app = window.__app;
      return !!((p?.enabled || p?.readability) && app?.editMode && !app?.focusActive);
    },

    _schedule(ms) {
      if (this._timer) clearTimeout(this._timer);
      this._timer = setTimeout(() => { this._timer = null; this._recompute(); }, ms);
    },

    _extraStopwords() {
      const cat = Alpine.store('catalog');
      const src = [cat.figuren, cat.orte];
      if (this._namesSrc && this._namesSrc[0] === src[0] && this._namesSrc[1] === src[1]) return this._names;
      this._namesSrc = src;
      this._names = nameStopwords(toEntitiesList(cat.figuren, cat.orte).map(e => e.name));
      return this._names;
    },

    _recompute() {
      const editEl = document.querySelector(NORMAL_SELECTOR);
      if (!this._wanted() || !editEl) {
        clearStyleMarks();
        this._marks = [];
        this.closeStyleTip();
        this._emit([]);
        return;
      }
      const prefs = this._prefs();
      const t0 = performance.now();
      const { marks, blocks } = renderStyleMarks(editEl, {
        prefs,
        language: window.__app?.citationLangForCurrentBook,
        extraStopwords: this._extraStopwords(),
        draw: !!prefs.enabled,
      });
      this._marks = marks;
      const ms = performance.now() - t0;
      if (ms > 16) console.debug('[style-marks] Durchlauf', Math.round(ms), 'ms,', marks.length, 'Marken,', blocks.length, 'Blöcke');
      this._emit(blocks);
    },

    _emit(blocks) {
      window.dispatchEvent(new CustomEvent(EVT.STYLE_MARKS_UPDATED, { detail: { blocks } }));
    },

    // ── Tooltip ───────────────────────────────────────────────────────────────

    _onPointerMove(e) {
      if (!this._prefs()?.enabled || !this._marks.length || e.buttons) return;
      if (e.target?.closest?.('.style-tip')) return;
      if (!e.target?.closest?.(NORMAL_SELECTOR)) { this._hoverMark = null; return; }
      const found = findStyleMarkAtPoint(this._marks, e.clientX, e.clientY);
      const mark = found?.mark || null;
      if (mark === this._hoverMark) return;
      this._hoverMark = mark;
      if (this._hoverTimer) { clearTimeout(this._hoverTimer); this._hoverTimer = null; }
      if (!mark) { this.closeStyleTip(); return; }
      this._hoverTimer = setTimeout(() => {
        this._hoverTimer = null;
        if (this._hoverMark === mark) this._openTip(mark, found.rect);
      }, HOVER_DELAY_MS);
    },

    openStyleTipAtCaret() {
      const found = findStyleMarkAtCaret(this._marks);
      if (found) this._openTip(found.mark, found.rect);
    },

    _openTip(mark, rect) {
      if (!mark?.range || !rect) return;
      const h = mark.hit || {};
      this._tipMark = mark;
      this._tipRect = rect;
      this.styleTipError = '';
      const band = viewportBand();
      const pos = computePopoverPos(rect, TIP_W_EST, TIP_H_EST, { align: 'start', band });
      this.styleTip = {
        kind: mark.kind,
        rule: h.rule || null,
        token: h.token || mark.range.toString(),
        words: h.words || 0,
        distance: h.distance || 0,
        synonym: SYNONYM_KINDS.has(h.rule || mark.kind),
        top: pos.top,
        left: pos.left,
      };
      this.$nextTick(() => {
        const p = refinePopoverPos(this.$refs.styleTip, this._tipRect, { align: 'start', band: viewportBand() });
        if (p && this.styleTip) { this.styleTip.top = p.top; this.styleTip.left = p.left; }
      });
    },

    closeStyleTip() {
      if (!this.styleTip) return;
      this.styleTip = null;
      this._tipMark = null;
      this._tipRect = null;
    },

    /** Text des Tooltips (Kategorie-Hinweis mit Wortzahl/Abstand). */
    styleTipText() {
      const t = this.styleTip;
      if (!t) return '';
      const app = window.__app;
      if (t.kind === 'long') return app.tn('styleMarks.tip.long', t.words);
      if (t.kind === 'repeat') return app.tn('styleMarks.tip.repeat', t.distance, { word: t.token });
      return app.t('styleMarks.tip.' + (t.rule || t.kind), { word: t.token });
    },

    styleTipAlternative() {
      const m = this._tipMark;
      if (!m?.range) return;
      const range = m.range.cloneRange();
      const word = range.toString();
      this.closeStyleTip();
      window.dispatchEvent(new CustomEvent(EVT.EDITOR_SYNONYM_OPEN, { detail: { range, word } }));
    },

    /** Ansicht-Menü: Ebene oder eine Kategorie umschalten, sofort gespeichert. */
    async _toggle(kind) {
      const p = this._prefs();
      const patch = kind ? { cats: { [kind]: p.cats?.[kind] === false } } : { enabled: !p.enabled };
      try {
        await saveStyleMarkPrefs(patch);
      } catch (e) {
        window.__app?.appAlert?.({ message: window.__app.t('styleMarks.saveFailed', { msg: tFetchError(e) }) });
      }
    },

    async styleTipHideKind() {
      const kind = this.styleTip?.kind;
      if (!kind) return;
      try {
        await saveStyleMarkPrefs({ cats: { [kind]: false } });
        this.closeStyleTip();
      } catch (e) {
        this.styleTipError = tFetchError(e);
      }
    },
  }));
}
