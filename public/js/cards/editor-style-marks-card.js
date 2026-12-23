// editorStyleMarksCard — Live-Stilmarkierungen im Notebook-Editor (Edit-Modus).
// Deterministisch, ohne KI: Füllwörter, Adverbien, Passiv, lange Sätze,
// Wortwiederholung (Erkennung: shared/style-analysis.js, eine Quelle mit der
// Stil-Heatmap; DOM: editor/notebook/style-marks.js).
//
// Lifecycle:
//   - Aktiv, wenn `$store.shell.styleMarks.enabled` (oder eine andockende
//     Absatz-Ebene über `readability`) und Edit-Modus ohne Focus-Editor.
//   - Neuberechnung: nach Eingabe entprellt (INPUT_DEBOUNCE_MS; sofort fällt nur
//     die Wort-Marke am Caret, der Rest rückt als lebende Range mit), nach Scroll/Resize kurz entprellt
//     (SCROLL_DEBOUNCE_MS), nach Einstellungs-, Seiten-, Modus- und
//     Katalogwechsel.
//   - Nach jeder Neuberechnung: Event `style-marks:updated` (EVT.STYLE_MARKS_UPDATED)
//     mit den Blöcken des Sichtbands; abgeschaltet mit leerer Liste.
//   - Tooltip: Maus ruht auf einer Marke (HOVER_DELAY_MS) oder Toolbar-Menü
//     «Markierung am Cursor» (Tastatur). Hover öffnet nichts, solange Synonyme,
//     LanguageTool- oder Figur-Popover offen sind. Zu geht er mit Schonfrist
//     (CLOSE_GRACE_MS), sobald die Maus weder auf seiner Marke noch auf ihm
//     selbst liegt: der Weg vom Wort in den Tooltip und zurück schliesst nicht.
//     Aktionen: «Entfernen» (Füllwort, Adverb), «Synonyme» (Adverb,
//     Wiederholung; Picker direkt) und Kategorie ausblenden.

import { EVT } from '../events.js';
import { catalogListToken } from './catalog-store.js';
import {
  renderStyleMarks, clearStyleMarks, pruneStyleMarksAtCaret,
  findStyleMarkAtPoint, findStyleMarkAtCaret,
} from '../editor/notebook/style-marks.js';
import { nameStopwords } from '../shared/style-analysis.js';
import { properNames } from '../shared/proper-names.js';
import { styleLanguage } from '../shared/style-lang.js';
import {
  loadedRepetitionKey, loadRepetitionKey, loadUserDict, userDictVersion, userDictNameStopwords,
} from '../editor/notebook/style-marks-sources.js';
import { saveStyleMarkPrefs } from '../editor/notebook/style-marks-prefs.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';
import { synonymContext } from '../editor/shared/synonym-text.js';
import { removeStyleMarkWord } from '../editor/notebook/style-mark-remove.js';
import { historyStep } from '../editor/notebook/toolbar/_shared.js';
import { computePopoverPos, refinePopoverPos, viewportBand } from '../popover-anchor.js';
import { tFetchError } from '../i18n.js';

const INPUT_DEBOUNCE_MS = 400;
const SCROLL_DEBOUNCE_MS = 120;
const HOVER_DELAY_MS = 350;
const CLOSE_GRACE_MS = 200;
const TIP_W_EST = 280;
const TIP_H_EST = 110;
// Wort-Aktionen des Tooltips je Kategorie bzw., in `weak`, je Regel. Ein
// Füllwort wird gestrichen, nicht ersetzt; eine Wiederholung ersetzt, nicht
// gestrichen; ein Adverb trägt beides; Passiv und langer Satz haben keine.
const SYNONYM_RULES = new Set(['adverb', 'repeat']);
const REMOVE_RULES = new Set(['filler', 'adverb']);

export function registerEditorStyleMarksCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorStyleMarksCard', () => ({
    // Offener Tooltip: null = zu; sonst { kind, token, words, distance, after, synonym, remove, top, left }.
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
    _closeTimer: null,
    _overTip: false,
    _tipByHover: false,
    _abort: null,
    // Namens-Stoppwörter (Katalog + Benutzer-Wörterbuch), gecacht je Stand.
    _namesSrc: null,
    _names: null,

    init() {
      this._abort = new AbortController();
      const signal = this._abort.signal;
      const editTarget = (e) => e.target?.closest?.(NORMAL_SELECTOR);

      // Vor der Eingabe räumen: dann steht der Caret noch am Rand des Worts,
      // das gleich wächst (nach dem Einfügen läge er hinter dem Range-Ende).
      document.addEventListener('beforeinput', (e) => {
        if (!this._wanted() || !editTarget(e)) return;
        this._marks = pruneStyleMarksAtCaret(this._marks);
      }, { signal });
      document.addEventListener('input', (e) => {
        if (!this._wanted() || !editTarget(e)) return;
        this.closeStyleTip();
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
      window.addEventListener(EVT.USER_DICTIONARY_CHANGED, () => {
        loadUserDict({ force: true }).then(() => { if (this._wanted()) this._schedule(0); });
      }, { signal });
      window.addEventListener(EVT.STYLE_MARKS_TOGGLE, (e) => this._toggle(e.detail?.kind || null), { signal });

      const app = () => window.__app;
      this.$watch(() => JSON.stringify(Alpine.store('shell').styleMarks), () => this._schedule(0));
      this.$watch(() => app()?.editMode, () => this._schedule(0));
      this.$watch(() => app()?.focusActive, () => this._schedule(0));
      this.$watch(() => app()?.currentPage?.id, () => this._schedule(0));
      this.$watch(() => app()?.citationLangForCurrentBook, () => this._schedule(0));
      // Identität statt Inhalt (catalogListToken): kein tiefes Lesen beider Kataloge je Lauf.
      this.$watch(() => `${catalogListToken('figuren')}:${catalogListToken('orte')}`, () => this._schedule(INPUT_DEBOUNCE_MS));
      this.$nextTick(() => this._schedule(0));
    },

    destroy() {
      if (this._timer) { clearTimeout(this._timer); this._timer = null; }
      if (this._hoverTimer) { clearTimeout(this._hoverTimer); this._hoverTimer = null; }
      this._cancelClose();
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

    _extraStopwords(language) {
      const cat = Alpine.store('catalog');
      const bookId = Alpine.store('nav').selectedBookId;
      const src = [cat.figuren, cat.orte, userDictVersion(), bookId, language];
      if (this._namesSrc && src.every((v, i) => v === this._namesSrc[i])) return this._names;
      this._namesSrc = src;
      // Dieselbe Namensregel wie Heatmap und Wortschatz: nur Eigennamen, keine
      // Beschreibungen («Stefanies Mutter») und keine Gebäude/Räume.
      const live = (list) => (list || []).filter(x => !x?.stale);
      const names = nameStopwords(properNames({ figures: live(cat.figuren), locations: live(cat.orte) }));
      for (const w of userDictNameStopwords(bookId, language)) names.add(w);
      this._names = names;
      return this._names;
    },

    /** Grundform-Schlüssel der Wiederholung (nur Deutsch). Lexikon und
     *  Wörterbuch laden beim ersten Bedarf nach; ist eins da, rechnet die
     *  Ebene neu — bis dahin gelten Wortformen. */
    _repetitionKey(prefs, language) {
      if (!prefs.enabled || prefs.cats?.repeat === false) return null;
      loadUserDict().then(() => { if (this._wanted() && this._namesSrc?.[2] !== userDictVersion()) this._schedule(0); });
      if (styleLanguage(language) !== 'de') return null;
      const key = loadedRepetitionKey();
      if (!key) loadRepetitionKey().then((k) => { if (k && this._wanted()) this._schedule(0); });
      return key;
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
      const language = window.__app?.citationLangForCurrentBook;
      const { marks, blocks } = renderStyleMarks(editEl, {
        prefs,
        language,
        extraStopwords: this._extraStopwords(language),
        repetitionKey: this._repetitionKey(prefs, language),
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

    /** Ein anderes Wort-Popover (Synonyme, LanguageTool, Figur-Lookup) ist
     *  offen: dann öffnet Hover keinen Stil-Tooltip darüber, sonst stehen zwei
     *  Popover zu verschiedenen Wörtern nebeneinander. */
    _otherPopoverOpen() {
      const app = window.__app;
      return !!(app?._synonymMenuOpen || app?._synonymPickerOpen || app?._figurLookupOpen
        || document.querySelector('.lt-popover'));
    },

    _onPointerMove(e) {
      if (!this._prefs()?.enabled || !this._marks.length || e.buttons) return;
      if (this._otherPopoverOpen()) {
        if (this._hoverTimer) { clearTimeout(this._hoverTimer); this._hoverTimer = null; }
        this._hoverMark = null;
        if (this._tipByHover) this.closeStyleTip();
        return;
      }
      this._overTip = !!e.target?.closest?.('.style-tip');
      if (this._overTip) { this._cancelClose(); return; }
      if (!e.target?.closest?.(NORMAL_SELECTOR)) {
        this._hoverMark = null;
        // Per Tastatur geöffnet: die Maus kommt aus Toolbar/Menü, nicht schliessen.
        if (this._tipByHover) this._scheduleClose();
        return;
      }
      const found = findStyleMarkAtPoint(this._marks, e.clientX, e.clientY);
      const mark = found?.mark || null;
      if (mark && mark === this._tipMark) this._cancelClose();
      if (mark === this._hoverMark) return;
      this._hoverMark = mark;
      if (this._hoverTimer) { clearTimeout(this._hoverTimer); this._hoverTimer = null; }
      if (!mark) { this._scheduleClose(); return; }
      this._hoverTimer = setTimeout(() => {
        this._hoverTimer = null;
        if (this._hoverMark === mark && !this._otherPopoverOpen()) this._openTip(mark, found.rect, { byHover: true });
      }, HOVER_DELAY_MS);
    },

    /** Schliessen mit Schonfrist; entfällt, wenn die Maus bis dahin auf dem
     *  Tooltip oder wieder auf seiner Marke liegt (Reihenfolge von mouseleave
     *  und pointermove ist nicht garantiert, darum Prüfung beim Ablauf). */
    _scheduleClose() {
      if (!this.styleTip || this._closeTimer) return;
      this._closeTimer = setTimeout(() => {
        this._closeTimer = null;
        if (this._overTip || (this._tipMark && this._hoverMark === this._tipMark)) return;
        this.closeStyleTip();
      }, CLOSE_GRACE_MS);
    },

    _cancelClose() {
      if (this._closeTimer) { clearTimeout(this._closeTimer); this._closeTimer = null; }
    },

    /** mouseleave am Tooltip. */
    styleTipLeave() {
      this._overTip = false;
      this._scheduleClose();
    },

    openStyleTipAtCaret() {
      const found = findStyleMarkAtCaret(this._marks);
      if (found) this._openTip(found.mark, found.rect);
    },

    _openTip(mark, rect, { byHover = false } = {}) {
      if (!mark?.range || !rect) return;
      this._cancelClose();
      this._tipByHover = byHover;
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
        after: !!h.after,
        synonym: SYNONYM_RULES.has(h.rule || mark.kind),
        remove: REMOVE_RULES.has(h.rule || mark.kind),
        top: pos.top,
        left: pos.left,
      };
      this.$nextTick(() => {
        const p = refinePopoverPos(this.$refs.styleTip, this._tipRect, { align: 'start', band: viewportBand() });
        if (p && this.styleTip) { this.styleTip.top = p.top; this.styleTip.left = p.left; }
      });
    },

    closeStyleTip() {
      this._cancelClose();
      if (!this.styleTip) return;
      this.styleTip = null;
      this._tipMark = null;
      this._tipRect = null;
      this._tipByHover = false;
      // Sonst öffnet dieselbe Marke unter der ruhenden Maus nicht wieder.
      this._hoverMark = null;
    },

    /** Text des Tooltips (Kategorie-Hinweis mit Wortzahl/Abstand). */
    styleTipText() {
      const t = this.styleTip;
      if (!t) return '';
      const app = window.__app;
      if (t.kind === 'long') return app.tn('styleMarks.tip.long', t.words);
      if (t.kind === 'repeat') return app.tn(t.after ? 'styleMarks.tip.repeatAfter' : 'styleMarks.tip.repeat', t.distance, { word: t.token });
      return app.t('styleMarks.tip.' + (t.rule || t.kind), { word: t.token });
    },

    /** «Synonyme»: Picker sofort mit Ergebnissen, ohne das Zwischenmenü
     *  «Synonyme für X suchen» (OPEN setzt Wort + Range synchron, REQUEST lädt). */
    styleTipAlternative() {
      const m = this._tipMark;
      if (!m?.range) return;
      const range = m.range.cloneRange();
      const word = range.toString();
      this.closeStyleTip();
      window.dispatchEvent(new CustomEvent(EVT.EDITOR_SYNONYM_OPEN, { detail: { range, word } }));
      window.dispatchEvent(new CustomEvent(EVT.EDITOR_SYNONYM_REQUEST));
    },

    /** «Entfernen»: Wort samt einem Leerzeichen löschen, eigener Undo-Schritt;
     *  am Satzanfang übernimmt das Folgewort die Grossschreibung. */
    styleTipRemove() {
      const m = this._tipMark;
      const app = window.__app;
      const editEl = document.querySelector(NORMAL_SELECTOR);
      if (!m?.range || !editEl || !editEl.contains(m.range.startContainer)) return;
      const range = m.range.cloneRange();
      const word = range.toString();
      const sentenceStart = /^\p{Lu}/u.test(word) && synonymContext(range, word, editEl).sentenceStart;
      this.closeStyleTip();
      editEl.focus({ preventScroll: true });
      historyStep(app);
      if (removeStyleMarkWord(range, { sentenceStart })) app?._markEditDirty?.();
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
