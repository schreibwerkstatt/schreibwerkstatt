// editorStyleMarksCard — Live-Stilmarkierungen im Notebook-Editor (Edit-Modus).
// Deterministisch, ohne KI: Füllwörter, Adverbien, Passiv, lange Sätze,
// Wortwiederholung (Erkennung: shared/style-analysis.js, eine Quelle mit der
// Stil-Heatmap; DOM: editor/notebook/style-marks.js).
//
// Lifecycle:
//   - Aktiv, wenn `$store.shell.styleMarks.enabled` (oder eine andockende
//     Absatz-Ebene über `readability`) und Edit-Modus ohne Focus-Editor.
//   - Neuberechnung: nach Eingabe entprellt (INPUT_DEBOUNCE_MS; sofort fällt nur
//     die Wort-Marke am Caret, der Rest rückt als lebende Range mit), beim
//     Scrollen im selben Frame, sobald das Band zur Hälfte verbraucht ist
//     (_followScroll), nach Resize kurz entprellt (SETTLE_DEBOUNCE_MS), nach Einstellungs-, Seiten-, Modus- und
//     Katalogwechsel.
//   - Nach jeder Neuberechnung: Event `style-marks:updated` (EVT.STYLE_MARKS_UPDATED)
//     mit den Blöcken des Sichtbands; abgeschaltet mit leerer Liste.
//   - Popover (Wort-Popover-Kern word-popover/, dieselbe Mechanik und Optik
//     wie der LanguageTool-Befund): Klick auf eine Wort-Marke (langer Satz: nur
//     Tastatur/Menü, ein Klick setzt dort den Caret) oder Alt+Enter mit dem
//     Caret darin (Kette in editor/notebook/toolbar/keydown.js), dazu das
//     Toolbar-Menü «Markierung am Cursor». LanguageTool hat Vorrang: trifft der
//     Klick auch einen LanguageTool-Befund, öffnet dessen Popover und stoppt das
//     Event; Alt+Enter hat LanguageTool dann schon verbraucht. Ein zweiter
//     Klick ins selbe Wort setzt nur den Caret. Der Popover hängt als Insel im
//     contenteditable und scrollt mit; Tippen schliesst ihn.
//     Aktionen: «Entfernen» (Füllwort, Adverb), «Synonyme» (Adverb,
//     Wiederholung; Picker direkt), «In diesem Buch ignorieren» (Wiederholung:
//     die Grundform kommt auf die Ignorier-Liste des Buchs, shared/writing-
//     aids.js#repeatIgnore) und Kategorie ausblenden, nur in diesem Abschnitt
//     oder überall.

import { EVT } from '../events.js';
import { catalogListToken } from './catalog-store.js';
import {
  renderStyleMarks, clearStyleMarks, pruneStyleMarksAtCaret,
  findStyleMarkAtPoint, findStyleMarkAtCaret, sameStyleMark, showStyleMarkOther,
  styleBandLeft, styleContentTop,
} from '../editor/notebook/style-marks.js';
import { nameStopwords } from '../shared/style-analysis.js';
import { properNames } from '../shared/proper-names.js';
import { styleLanguage } from '../shared/style-lang.js';
import {
  loadedRepetitionKey, loadRepetitionKey, loadUserDict, userDictVersion, userDictNameStopwords,
} from '../editor/notebook/style-marks-sources.js';
import { styleWalkMethods } from '../editor/notebook/style-walk.js';
import { saveStyleMarkPrefs } from '../editor/notebook/style-marks-prefs.js';
import { setRepeatIgnored, setHiddenInSection, sectionStyleMarks } from '../writing-aids.js';
import { repeatIgnoreKeys } from '../shared/writing-aids.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';
import { synonymContext } from '../editor/shared/synonym-text.js';
import { removeStyleMarkWord, canRemoveStyleMarkWord } from '../editor/notebook/style-mark-remove.js';
import { historyStep } from '../editor/notebook/toolbar/_shared.js';
import { createWordPopover, caretInRange } from '../word-popover/word-popover.js';
import { button } from '../word-popover/parts.js';
import { tFetchError } from '../i18n.js';
import { trackUsageEvent } from '../usage-event.js';

const INPUT_DEBOUNCE_MS = 400;
const SETTLE_DEBOUNCE_MS = 120;
// Wort-Aktionen des Popovers je Kategorie bzw., in `weak`, je Regel. Ein
// Füllwort wird gestrichen, nicht ersetzt; eine Wiederholung ersetzt, nicht
// gestrichen; ein Adverb trägt beides; Passiv und langer Satz haben keine.
const SYNONYM_RULES = new Set(['adverb', 'repeat']);
const REMOVE_RULES = new Set(['filler', 'adverb']);

export function registerEditorStyleMarksCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorStyleMarksCard', () => {
  // Der Popover lebt ausserhalb des reaktiven Zustands: er hält DOM-Knoten und
  // eine Range, beides gehört nicht hinter Alpines Proxy.
  const pop = createWordPopover({
    editorKind: 'notebook',
    i18n: (key) => window.__app?.t(key) ?? key,
    getScrollEl: () => document.querySelector(NORMAL_SELECTOR),
    className: 'style-popover',
  });
  return {
    ...styleWalkMethods,

    // Marken des letzten Durchlaufs (kind, range, hit, block) — nicht reaktiv
    // halten (Range-Objekte mag Alpines Proxy nicht), darum `_`-Präfix + raw.
    _marks: [],
    // Marke des offenen Popovers; Marke, deren Popover beim letzten mousedown
    // offen war (Folgeklick ins selbe Wort setzt nur den Caret). Gemerkt vor dem
    // Schliessen: der Klick daneben schliesst den Popover in der Capture-Phase,
    // bevor _onMousedown läuft. Nach × oder Esc ist nichts offen — der nächste
    // Klick öffnet wieder.
    _tipMark: null,
    // Durchgang, zu dem der offene Popover gehört (style-walk.js), sonst null.
    _tipWalk: null,
    _tipAtDown: null,
    _timer: null,
    // Scroll-Nachführung: laufender Frame und Lage des Inhalts beim letzten Durchlauf.
    _scrollRaf: 0,
    _bandTop: 0,
    _abort: null,
    // Namens-Stoppwörter (Katalog + Benutzer-Wörterbuch), gecacht je Stand.
    _namesSrc: null,
    _names: null,
    // Ignorier-Liste des Buchs als Set, gecacht je Array-Identität im Store.
    _ignoreSrc: null,
    _ignoreRepKey: null,
    _ignore: null,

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

      // Der Popover scrollt im Editor mit (Wort-Popover-Kern); Resize zieht
      // ihn nur nach.
      const onScroll = () => this._followScroll();
      const onResize = () => { if (this._wanted()) { pop.remount(); this._schedule(SETTLE_DEBOUNCE_MS); } };
      window.addEventListener('scroll', onScroll, { capture: true, passive: true, signal });
      window.addEventListener('resize', onResize, { passive: true, signal });
      window.visualViewport?.addEventListener('resize', onResize, { passive: true, signal });

      // Bubble-Phase: ein Klick auf einen LanguageTool-Befund kommt hier nicht
      // an (dessen Controller stoppt das Event am Editor-Root).
      document.addEventListener('mousedown', (e) => this._onMousedown(e), { signal });
      // Capture, registriert vor jedem Popover: läuft vor dessen Klick-daneben-Schliessen.
      document.addEventListener('mousedown', () => { this._tipAtDown = this._tipMark; }, { capture: true, signal });
      // Toolbar-Menü (detail leer) und Alt+Enter (detail.keyboard, meldet
      // detail.handled zurück an die Tastenkette).
      window.addEventListener(EVT.STYLE_MARKS_TIP_AT_CARET, (e) => {
        const opened = this.openStyleTipAtCaret({ keyboard: !!e.detail?.keyboard });
        if (e.detail) e.detail.handled = opened;
      }, { signal });
      window.addEventListener(EVT.USER_DICTIONARY_CHANGED, () => {
        loadUserDict({ force: true }).then(() => { if (this._wanted()) this._schedule(0); });
      }, { signal });
      // Ein Befund kommt nach der Stilmarke (LanguageTool rechnet länger): neu
      // rechnen, ausser ein Durchlauf steht ohnehin an.
      window.addEventListener(EVT.SPELLCHECK_MARKS_CHANGED, () => {
        if (this._wanted() && !this._timer) this._schedule(SETTLE_DEBOUNCE_MS);
      }, { signal });
      window.addEventListener(EVT.STYLE_MARKS_COUNT, (e) => { e.detail.counts = this.styleWalkCounts(); }, { signal });
      window.addEventListener(EVT.STYLE_MARKS_WALK, (e) => this.styleWalkStart(e.detail?.kind), { signal });
      window.addEventListener(EVT.STYLE_MARKS_TOGGLE, (e) => this._toggle(e.detail?.kind || null), { signal });

      const app = () => window.__app;
      this.$watch(() => JSON.stringify(this._prefs()), () => this._schedule(0));
      this.$watch(() => (Alpine.store('shell').styleRepeatIgnore || []).join('\n'), () => this._schedule(0));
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
      if (this._scrollRaf) { cancelAnimationFrame(this._scrollRaf); this._scrollRaf = 0; }
      pop.close();
      this._abort?.abort();
      clearStyleMarks();
      this._marks = [];
    },

    /** Was im offenen Abschnitt gilt (Buch ohne das hier Ausgeblendete). */
    _prefs() { return sectionStyleMarks(); },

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

    /** Beim Scrollen nachmarkieren, bevor unmarkierter Text ins Bild kommt.
     *  Nicht entprellt: solange gescrollt wird, liefe die Frist nie ab, und die
     *  Marken erschienen erst nach dem Anhalten. Der Nachlauf danach fängt
     *  Befunde des Lektorats, die ihr eigenes Band später nachführen. */
    _followScroll() {
      if (this._scrollRaf || !this._wanted()) return;
      const editEl = document.querySelector(NORMAL_SELECTOR);
      if (!editEl || !styleBandLeft(editEl, this._bandTop)) return;
      this._scrollRaf = requestAnimationFrame(() => {
        this._scrollRaf = 0;
        this._recompute();
        if (!this._timer) this._schedule(SETTLE_DEBOUNCE_MS);
      });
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

    /** Im offenen Buch ignorierte Grundformen (Store, gesetzt von applyWritingAids). */
    _ignoreKeys(repKey) {
      const list = Alpine.store('shell').styleRepeatIgnore || [];
      if (this._ignoreSrc !== list || this._ignoreRepKey !== repKey) {
        this._ignoreSrc = list;
        this._ignoreRepKey = repKey;
        this._ignore = list.length ? repeatIgnoreKeys(list, repKey) : null;
      }
      return this._ignore;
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

    /** Eingaben der Analyse (Sichtband und ganzer Abschnitt rechnen gleich). */
    _analysisOpts() {
      const prefs = this._prefs();
      const language = window.__app?.citationLangForCurrentBook;
      const repetitionKey = this._repetitionKey(prefs, language);
      return {
        prefs,
        language,
        extraStopwords: this._extraStopwords(language),
        ignoreKeys: this._ignoreKeys(repetitionKey),
        repetitionKey,
      };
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
      this._bandTop = styleContentTop(editEl);
      const { marks, blocks } = renderStyleMarks(editEl, { ...this._analysisOpts(), draw: !!prefs.enabled });
      this._marks = marks;
      const ms = performance.now() - t0;
      if (ms > 16) console.debug('[style-marks] Durchlauf', Math.round(ms), 'ms,', marks.length, 'Marken,', blocks.length, 'Blöcke');
      this._emit(blocks);
    },

    _emit(blocks) {
      window.dispatchEvent(new CustomEvent(EVT.STYLE_MARKS_UPDATED, { detail: { blocks } }));
    },

    // ── Popover ───────────────────────────────────────────────────────────────

    /** Klick auf eine Marke öffnet ihren Popover. Kein preventDefault: die
     *  native Caret-Platzierung an die Klickstelle soll laufen. Doppelklick
     *  bleibt Wortauswahl. */
    _onMousedown(e) {
      if (e.button !== 0 || e.detail >= 2) return;
      if (!this._prefs()?.enabled || !this._marks.length) return;
      if (pop.contains(e.target)) return;
      const editEl = e.target?.closest?.(NORMAL_SELECTOR);
      if (!editEl) return;
      const found = findStyleMarkAtPoint(this._marks, e.clientX, e.clientY);
      if (!found) return;
      // Zweiter Klick ins selbe Wort, solange dessen Popover offen war: nur
      // Caret setzen. Gelesen vor der nativen Caret-Platzierung.
      if (sameStyleMark(found.mark, this._tipAtDown) && caretInRange(found.mark.range, editEl)) {
        this.closeStyleTip();
        return;
      }
      this._openTip(found.mark);
    },

    /** Menü «Markierung am Cursor» bzw. Alt+Enter; true, wenn eine Marke am
     *  Caret lag. */
    openStyleTipAtCaret({ keyboard = false } = {}) {
      const found = findStyleMarkAtCaret(this._marks);
      if (!found) return false;
      this._openTip(found.mark, { keyboard });
      return true;
    },

    /** `walk` ({ kind, index, total }): Schritt eines Durchgangs (style-walk.js) —
     *  «Weiter» ist dann die erste Wahl, also mit Enter erreichbar. */
    _openTip(mark, { keyboard = false, walk = null } = {}) {
      if (!mark?.range) return;
      const app = window.__app;
      const h = mark.hit || {};
      const tip = {
        kind: mark.kind,
        rule: h.rule || null,
        word: this._tipWord(mark),
        words: h.words || 0,
        distance: h.distance || 0,
        after: !!h.after,
      };
      const key = tip.rule || tip.kind;
      const choices = [];
      if (walk) {
        const b = button('word-popover__choice', app.t('styleMarks.walk.next'));
        b.dataset.action = 'walk-next';
        b.addEventListener('click', () => this.styleWalkNext(mark, walk.kind, 1));
        choices.push(b);
      }
      if (REMOVE_RULES.has(key) && canRemoveStyleMarkWord(mark.range, this._removeOpts(mark.range))) {
        const b = button('word-popover__choice', app.t('styleMarks.remove'));
        b.dataset.action = 'remove';
        b.addEventListener('click', () => this.styleTipRemove());
        choices.push(b);
      }
      if (SYNONYM_RULES.has(key)) {
        const b = button('word-popover__choice', app.t('styleMarks.synonyms'));
        b.dataset.action = 'synonyms';
        b.addEventListener('click', () => this.styleTipAlternative());
        choices.push(b);
      }
      let choicesEl = null;
      if (choices.length) {
        choicesEl = document.createElement('div');
        choicesEl.className = 'word-popover__choices';
        choices.forEach((b) => choicesEl.appendChild(b));
      }
      const actions = [];
      if (walk) {
        const prev = button('word-popover__action', app.t('styleMarks.walk.prev'));
        prev.dataset.action = 'walk-prev';
        prev.addEventListener('click', () => this.styleWalkNext(mark, walk.kind, -1));
        actions.push(prev);
      }
      // Themenwort: nur diese Grundform, nur in diesem Buch, nur für mich.
      if (tip.kind === 'repeat' && h.token && Alpine.store('nav').selectedBookId) {
        const ignore = button('word-popover__action', app.t('styleMarks.ignoreInBook'));
        ignore.dataset.action = 'ignore-word';
        ignore.addEventListener('click', () => this.styleTipIgnoreWord());
        actions.push(ignore);
      }
      const hideHere = button('word-popover__action', app.t('styleMarks.hideKindHere'));
      hideHere.dataset.action = 'hide-kind-here';
      hideHere.addEventListener('click', () => this.styleTipHideKindHere());
      actions.push(hideHere);
      const hide = button('word-popover__action', app.t('styleMarks.hideKind'));
      hide.dataset.action = 'hide-kind';
      hide.addEventListener('click', () => this.styleTipHideKind());
      actions.push(hide);

      // Erst schliessen: pop.open schlösse einen offenen Popover selbst, und
      // dessen onClose nullte dann _tipMark der neuen Marke.
      this.closeStyleTip();
      this._tipMark = mark;
      this._tipWalk = walk;
      this._trackTip('open', mark, { via: walk ? 'walk' : keyboard ? 'keyboard' : 'click' });
      pop.open(mark.range, {
        badge: app.t('styleMarks.kind.' + tip.kind),
        title: walk ? app.t('styleMarks.walk.position', { pos: walk.index + 1, total: walk.total }) : undefined,
        label: app.t('styleMarks.tipLabel'),
        message: this._tipText(tip),
        variant: 'style-popover--' + tip.kind,
        choices: choicesEl,
        actions,
      }, {
        keyboard,
        onClose: () => { this._tipMark = null; this._tipWalk = null; showStyleMarkOther(null); },
      });
      showStyleMarkOther(mark);
    },

    closeStyleTip() {
      pop.close();
    },

    /** Nutzungs-Event `stylemark.action` (docs/usage-events.md): Kategorie und
     *  Regel der Marke, nie das Wort. */
    _trackTip(action, mark, extra = {}) {
      if (!mark?.kind) return;
      trackUsageEvent('stylemark.action', { action, kind: mark.kind, rule: mark.hit?.rule || undefined, ...extra });
    },

    /** Wort der Meldung in der Schreibweise des Textes: bei der Wiederholung das
     *  Gegenstück, von dem der Satz spricht; beim Passiv das Token der Regel (die
     *  englische Marke umfasst auch ein Adverb dazwischen). */
    _tipWord(mark) {
      const h = mark.hit || {};
      if (mark.kind === 'repeat' && h.other) return h.other;
      if (h.rule === 'passive' && h.token) return h.token;
      return mark.range.toString();
    },

    /** Meldung des Popovers (Kategorie-Hinweis mit Wortzahl/Abstand). */
    _tipText(t) {
      const app = window.__app;
      if (t.kind === 'long') return app.tn('styleMarks.tip.long', t.words);
      if (t.kind === 'repeat') return app.tn(t.after ? 'styleMarks.tip.repeatAfter' : 'styleMarks.tip.repeat', t.distance, { word: t.word });
      return app.t('styleMarks.tip.' + (t.rule || t.kind), { word: t.word });
    },

    /** «Synonyme»: öffnet den Synonym-Picker für das markierte Wort. */
    styleTipAlternative() {
      const m = this._tipMark;
      if (!m?.range) return;
      const range = m.range.cloneRange();
      const word = range.toString();
      this._trackTip('synonyms', m);
      this.closeStyleTip();
      window.dispatchEvent(new CustomEvent(EVT.EDITOR_SYNONYM_OPEN, { detail: { range, word } }));
    },

    /** Eingaben von «Entfernen» — für den Knopf und die Ausführung dieselben, sonst
     *  stünde ein Knopf da, der nichts tut. */
    _removeOpts(range) {
      const word = range.toString();
      const editEl = document.querySelector(NORMAL_SELECTOR);
      return {
        sentenceStart: /^\p{Lu}/u.test(word) && !!editEl && synonymContext(range, word, editEl).sentenceStart,
        language: styleLanguage(window.__app?.citationLangForCurrentBook),
      };
    },

    /** «Entfernen»: Wort samt einem Leerzeichen löschen, eigener Undo-Schritt;
     *  am Satzanfang übernimmt das Folgewort die Grossschreibung. */
    styleTipRemove() {
      const m = this._tipMark;
      const walk = this._tipWalk;
      const app = window.__app;
      const editEl = document.querySelector(NORMAL_SELECTOR);
      if (!m?.range || !editEl || !editEl.contains(m.range.startContainer)) return;
      const range = m.range.cloneRange();
      const opts = this._removeOpts(range);
      this.closeStyleTip();
      editEl.focus({ preventScroll: true });
      historyStep(app);
      if (removeStyleMarkWord(range, opts)) {
        app?._markEditDirty?.();
        this._trackTip('remove', m);
        if (walk) this.styleWalkStart(walk.kind);
      }
    },

    /** «Stil»-Menü: Ebene oder eine Kategorie umschalten, sofort gespeichert. */
    async _toggle(kind) {
      // Der Schalter gilt für alle Abschnitte, also nicht der Stand dieses einen.
      const p = Alpine.store('shell').styleMarks;
      const patch = kind ? { cats: { [kind]: p.cats?.[kind] === false } } : { enabled: !p.enabled };
      try {
        await saveStyleMarkPrefs(patch);
      } catch (e) {
        window.__app?.appAlert?.({ message: window.__app.t('styleMarks.saveFailed', { msg: tFetchError(e) }) });
      }
    },

    /** «Kategorie im Abschnitt ausblenden»; das Event schreibt der Server. */
    async styleTipHideKindHere() {
      const kind = this._tipMark?.kind;
      if (!kind) return;
      try {
        await setHiddenInSection(kind, true);
        this.closeStyleTip();
      } catch (e) {
        this._showTipError(e);
      }
    },

    async styleTipHideKind() {
      const kind = this._tipMark?.kind;
      if (!kind) return;
      try {
        await saveStyleMarkPrefs({ cats: { [kind]: false } });
        this._trackTip('hide-kind', this._tipMark);
        this.closeStyleTip();
      } catch (e) {
        this._showTipError(e);
      }
    },

    /** «In diesem Buch ignorieren»: Grundform der Wiederholung auf die
     *  Ignorier-Liste des offenen Buchs; der Store-Watch rechnet neu. */
    async styleTipIgnoreWord() {
      const m = this._tipMark;
      const bookId = Alpine.store('nav').selectedBookId;
      if (m?.kind !== 'repeat' || !m.hit?.token || !bookId) return;
      try {
        await setRepeatIgnored(bookId, m.hit.label || m.hit.token, true);
        this._trackTip('ignore-word', m);
        const walk = this._tipMark === m ? this._tipWalk : null;
        if (walk) this.styleWalkNext(m, walk.kind, 1);
        else this.closeStyleTip();
      } catch (e) {
        this._showTipError(e);
      }
    },

    /** Fehler im offenen Popover zeigen (Formular-Rückmeldung), er bleibt offen. */
    _showTipError(e) {
      const el = pop.el;
      if (!el) return;
      let err = el.querySelector('.card-form-error');
      if (!err) {
        err = document.createElement('p');
        err.className = 'card-form-error';
        el.appendChild(err);
      }
      err.textContent = tFetchError(e);
      pop.remount();
    },
  };
  });
}
