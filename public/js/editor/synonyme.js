import { fetchJson } from '../utils.js';
import { tFetchError, jobErrorText } from '../i18n.js';
import { attachReflow, positionPopupNearRect } from './utils.js';
import { startPoll } from '../cards/job-helpers.js';
import { EVT } from '../events.js';
import { applySpellcheckReplacement } from './shared/apply-replacement.js';
import {
  synonymContext, matchSynonymCase,
  isSynonymHotkey, synonymTargetFromSelection, restoreSynonymCaret, isSynonymModifierKey,
  withoutDuplicates, groupSynonyms, visibleSynonymGroups, rememberSynonymEntry, synonymPickerEntries, isSynonymMore,
  synonymRangeHolds, synonymPickerKey, claimSynonymJob, orderSynonymSections,
} from './shared/synonym-text.js';
import { trackUsageEvent } from '../features-usage.js';

// Synonym-Ermittler für den contenteditable-Editor (Notebook- und Focus-Editor
// der Web-App). Cmd/Ctrl+Shift+S auf markiertem Wort (oder Cursor in Wort),
// «Syn»-Knopf der Bubble-Toolbar oder «Synonyme» einer Stilmarkierung →
// Picker, Thesaurus und KI laden parallel → Klick bzw. ↑/↓ + Enter ersetzt das
// Wort im DOM. Der Fokus bleibt im Editor; ↑/↓/Enter/Escape gehören dem Picker,
// solange er offen ist (synonym-text.js#synonymPickerKey). Trigger bewusst per
// Hotkey statt Rechtsklick — Rechtsklick gehört dem nativen Browser-Menü inkl.
// Spellcheck.
//
// Zweigeteilt:
//   - `synonymMethods`: Root-Trigger (Hotkey, Toolbar-Knopf, contextmenu für
//     macOS-Figuren-Lookup-Fallback). Dispatcht `editor:synonym:open {range, word}`.
//     Trampoline `closeSynonymPicker`.
//   - `synonymCardMethods`: Picker-Display + Thesaurus/KI-Fetch in
//     Alpine.data('editorSynonymeCard').

export const synonymMethods = {
  // contextmenu-Handler: fängt NUR macOS-Ctrl+Leftclick ab (feuert kein `click`,
  // sondern `contextmenu`) — wenn das Wort eine Figur trifft, öffnet das
  // Lookup-Popover. Plain Rechtsklick fällt durch zum nativen Browser-Menü
  // (inkl. Spellcheck/Diktionär). Mobile bleibt komplett unangetastet.
  _onEditContextMenu(e) {
    if (!this.editMode) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    this._tryOpenFigurLookupAt?.(e);
  },

  // Cmd/Ctrl+Shift+S → Synonyme für markiertes Wort oder Wort unter Cursor.
  // Nur im Edit-Mode aktiv (Fokus-Mode hat editMode=true → läuft mit).
  handleSynonymHotkey(e) {
    if (!this.editMode) return;
    if (!isSynonymHotkey(e)) return;
    const editEl = this._getEditEl?.();
    if (!editEl) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    if (!editEl.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    // Griff gehört ab hier dem Editor — auch wenn kein Wort passt, sonst
    // öffnet Firefox auf Cmd/Ctrl+Shift+S seinen Bildschirmfoto-Dialog.
    e.preventDefault();
    if (e.repeat) return;
    const target = synonymTargetFromSelection(sel);
    if (!target) {
      this._showJobToast?.({ message: this.t('synonym.noWord'), severity: 'warn', jobType: 'synonym', bookId: null });
      return;
    }
    window.dispatchEvent(new CustomEvent(EVT.EDITOR_SYNONYM_OPEN, {
      detail: { range: target.range, word: target.word, caret: target.caret },
    }));
  },

  // Toolbar-Button („Syn"): liest aktuelle Selection (muss Einzelwort sein) und
  // öffnet das Synonym-Menü. Bubble-Toolbar zeigt den Button nur, wenn die
  // Selection als Einzelwort matcht — der Handler doppelt-prüft.
  openSynonymForCurrentSelection() {
    if (!this.editMode) return;
    const editEl = this._getEditEl?.();
    if (!editEl) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    if (!editEl.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    const target = synonymTargetFromSelection(sel);
    if (!target) return;
    window.dispatchEvent(new CustomEvent(EVT.EDITOR_SYNONYM_OPEN, {
      detail: { range: target.range, word: target.word },
    }));
  },

  // Trampoline für Root-Aufrufer (Seitenwechsel, Edit-Ende).
  closeSynonymPicker() {
    window.dispatchEvent(new CustomEvent(EVT.EDITOR_SYNONYM_CLOSE_PICKER));
  },
};

// ── Sub-Komponenten-Methoden ──────────────────────────────────────────────
// `this` zeigt auf die Alpine.data('editorSynonymeCard')-Instanz.
export const synonymCardMethods = {
  _openSynonymPicker({ range, word, caret }) {
    if (!range || !word) return;
    this._synonymRange = range;
    this._synonymWord  = word;
    this._synonymCaret = caret || null;
    this.requestSynonyms();
  },

  // Spiegelt den Sichtbarkeits-Zustand an den Root, damit focus-onKey
  // (Escape) und die Stilmarkierungen wissen, ob der Picker offen ist, ohne in
  // die Sub zu greifen. `_synonymMenuOpen` gibt es nicht mehr als eigenen
  // Zustand; der stabilisierte Focus-Editor liest das Feld noch, es bleibt false.
  _syncOpenFlag() {
    const app = window.__app;
    if (app) {
      app._synonymMenuOpen   = false;
      app._synonymPickerOpen = this.showSynonymPicker;
    }
  },

  // Neupositionierung anhand der aktuellen Range, am sichtbaren Band
  // (Mobile-Tastatur). Wird initial und bei jedem Scroll/Resize aufgerufen.
  _positionSynonymUI() {
    const range = this._synonymRange;
    if (!range || !this.showSynonymPicker) return;
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      // Range ungültig geworden (z.B. DOM-Änderung)
      this.closeSynonymPicker();
      return;
    }
    const picker = this._synonymPickerEl();
    const { x, y, maxHeight } = positionPopupNearRect(rect, picker, {
      gap: 4, fallbackWidth: 360, fallbackHeight: 360, heightCap: 480,
      scrollEl: picker?.querySelector('.synonym-picker-body'),
    });
    this.synonymMenuX = x;
    this.synonymMenuY = y;
    this.synonymMaxH = maxHeight;
  },

  _attachSynonymScroll() {
    if (this._synonymReflowDetach) return;
    const detachReflow = attachReflow(() => this._positionSynonymUI());
    // Listen, Fehler und «Weitere anzeigen» ändern die Höhe erst, wenn Alpine
    // gezeichnet hat: neu positionieren, sobald eine Sektion ihre Grösse ändert.
    const sizeObserver = new ResizeObserver(() => this._positionSynonymUI());
    this._synonymPickerEl()?.querySelectorAll('.synonym-picker-section').forEach((el) => sizeObserver.observe(el));
    // Capture auf window: läuft vor dem Editor, dem Focus-Exit und den
    // globalen Kürzeln. Was dem Picker gehört, endet hier.
    const onKey = (e) => this._onSynonymKey(e);
    window.addEventListener('keydown', onKey, true);
    this._synonymReflowDetach = () => {
      detachReflow();
      sizeObserver.disconnect();
      window.removeEventListener('keydown', onKey, true);
    };
  },

  _detachSynonymScroll() {
    if (!this._synonymReflowDetach) return;
    this._synonymReflowDetach();
    this._synonymReflowDetach = null;
  },

  // Die Picker-Wurzel liegt per x-teleport unter <body>.
  _synonymPickerEl() {
    return document.querySelector('.synonym-picker');
  },

  _synonymEntries() {
    return synonymPickerEntries(this._synonymPickerEl());
  },

  // Gewählter Eintrag als DOM-Knoten: die Listen rendern per x-for neu, wenn
  // eine Quelle nachkommt; ein entfernter Knoten zählt dann als keine Wahl.
  // `scroll` nur bei Tastendruck: nach dem Neuzeichnen bliebe sonst nicht
  // stehen, was der User gerade liest.
  _setSynonymActive(el, { scroll = false } = {}) {
    this._synonymActiveEl?.classList.remove('synonym-entry--active');
    this._synonymActiveEl = el || null;
    if (el) {
      el.classList.add('synonym-entry--active');
      if (scroll) el.scrollIntoView({ block: 'nearest' });
    }
  },

  _onSynonymKey(e) {
    if (!this.showSynonymPicker) return;
    const list = this._synonymEntries();
    const act = synonymPickerKey(e, { count: list.length, active: list.indexOf(this._synonymActiveEl) });
    if (!act) {
      // Tippen schliesst den Picker. War es nur ein Caret, kommt er zurück und der
      // Anschlag wirkt dort, statt das markierte Wort zu überschreiben.
      if (!isSynonymModifierKey(e)) this.closeSynonymPicker({ restoreCaret: true });
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (act.action === 'close') this.closeSynonymPicker({ restoreCaret: true });
    else if (act.action === 'move') this._setSynonymActive(list[act.index], { scroll: true });
    else if (act.action === 'apply') this._activateSynonymEntry(list, act.index);
  },

  _activateSynonymEntry(list, index) {
    list[index]?.click();
    if (!isSynonymMore(list[index])) return;
    this.$nextTick(() => {
      if (this.showSynonymPicker) this._setSynonymActive(this._synonymEntries()[index], { scroll: true });
    });
  },

  // `restoreCaret`: Schliessen ohne Übernahme durch Escape, × oder Tippen.
  // Seitenwechsel, Klick daneben und Übernehmen lassen die Auswahl, wie sie ist.
  closeSynonymPicker({ restoreCaret = false } = {}) {
    if (restoreCaret && this.showSynonymPicker) restoreSynonymCaret(this._synonymRange, this._synonymCaret);
    this._synonymCaret = null;
    this.showSynonymPicker = false;
    this._syncOpenFlag();
    this._cancelSynonymRequest();
    this._resetSynonymLists();
    this.synonymKiLoading = false;
    this.synonymThesLoading = false;
    this._detachSynonymScroll();
  },

  _resetSynonymLists() {
    this._setSynonymActive(null);
    this.synonymThesList = [];
    this.synonymThesGroups = [];
    this.synonymThesView = { groups: [], hasMore: false };
    this.synonymThesExpanded = false;
    this.synonymThesError = '';
    this.synonymThesDisabled = false;
    this.synonymThesLemma = false;
    this._synonymKiRaw = [];
    this.synonymKiList = [];
    this.synonymKiError = '';
  },

  // Sichtbare Bedeutungsgruppen des Thesaurus: gekürzt auf wenige Wörter
  // (synonym-text.js#visibleSynonymGroups), damit die KI-Sektion ohne Scrollen
  // im Bild bleibt; aufgeklappt alle. Treffer über die Grundform sind ungebeugt
  // und stehen ganz hinter dem Knopf.
  synonymThesVisibleGroups() {
    return this.synonymThesExpanded ? this.synonymThesGroups : this.synonymThesView.groups;
  },

  synonymThesHasMore() {
    return !this.synonymThesExpanded && this.synonymThesView.hasMore;
  },

  showMoreSynonymGroups() {
    this.synonymThesExpanded = true;
    this._refilterSynonymKi();
  },

  // KI-Liste ohne die Wörter, die der Thesaurus gerade zeigt — gekürzt nur die
  // sichtbaren, sonst fehlte ein KI-Vorschlag, der oben verborgen ist. Läuft
  // bei jeder Quelle und beim Aufklappen, egal wer zuerst antwortet.
  // Gegen Grundform-Treffer wird nicht gefiltert: die KI-Liste steht dort oben.
  _refilterSynonymKi() {
    const shown = this.synonymThesExpanded ? this.synonymThesList : this.synonymThesView.groups.flat();
    this._keepSynonymActive(() => {
      this.synonymKiList = this.synonymThesLemma ? this._synonymKiRaw : withoutDuplicates(this._synonymKiRaw, shown);
    });
  },

  // Die per ↑/↓ gewählte Zeile überlebt das Neuzeichnen einer Liste
  // (synonym-text.js#rememberSynonymEntry); Alpine zeichnet erst im nächsten Tick.
  _keepSynonymActive(fn) {
    if (!this._synonymActiveEl) { fn(); return; }
    const find = rememberSynonymEntry(this._synonymActiveEl);
    fn();
    this.$nextTick(() => this._setSynonymActive(find(this._synonymEntries())));
  },

  // Bricht die laufende Anfrage ab: Thesaurus-Fetch, Job-POST, Polling und den
  // KI-Job selbst. Jede Antwort, die danach noch eintrifft, trägt eine veraltete
  // Anfrage-Nummer und wird verworfen (`_isCurrentSynonymReq`).
  _cancelSynonymRequest() {
    this._synonymReqSeq = (this._synonymReqSeq || 0) + 1;
    this._synonymFetchAbort?.abort();
    this._synonymFetchAbort = null;
    if (this._synonymPollTimer) { clearInterval(this._synonymPollTimer); this._synonymPollTimer = null; }
    const jobId = this._synonymJobId;
    this._synonymJobId = null;
    if (!jobId) return;
    // Ohne jobId ist das POST noch unterwegs: requestSynonyms räumt dann selbst ab.
    if (this._synonymJobRelease?.()) fetch('/jobs/' + jobId, { method: 'DELETE' }).catch(() => {});
  },

  _isCurrentSynonymReq(seq) {
    return seq === this._synonymReqSeq && this.showSynonymPicker;
  },

  async requestSynonyms() {
    if (!this._synonymRange || !this._synonymWord) return;
    const app = window.__app;
    const wort = this._synonymWord;
    const { satz, wortOffset, sentenceStart } = synonymContext(this._synonymRange, wort, app?._getEditEl?.());
    this._synonymSentenceStart = sentenceStart;
    const bookId = app?.currentPage?.book_id || null;
    const pageId = app?.currentPage?.id || null;
    this._cancelSynonymRequest();
    const seq = this._synonymReqSeq;
    const abort = new AbortController();
    this._synonymFetchAbort = abort;
    const { signal } = abort;
    this._resetSynonymLists();
    orderSynonymSections(this._synonymPickerEl(), false);
    this.synonymThesLoading = true;
    this.synonymKiLoading = true;
    this._synonymKiModel = null;
    this.showSynonymPicker = true;
    this._syncOpenFlag();
    this._attachSynonymScroll();
    this.$nextTick(() => this._positionSynonymUI());

    // OpenThesaurus: paralleler Sync-Call, keine Job-Queue
    const thesUrl = `/openthesaurus/synonyms?word=${encodeURIComponent(wort)}` + (bookId ? `&book_id=${bookId}` : '');
    fetchJson(thesUrl, { signal })
      .then(d => {
        if (!this._isCurrentSynonymReq(seq)) return;
        this.synonymThesDisabled = !!d.disabled;
        const list = Array.isArray(d.synonyme) ? d.synonyme : [];
        this.synonymThesList = list;
        this.synonymThesLemma = !!d.lemma;
        orderSynonymSections(this._synonymPickerEl(), this.synonymThesLemma);
        this.synonymThesGroups = groupSynonyms(list);
        this.synonymThesView = visibleSynonymGroups(this.synonymThesGroups, this.synonymThesLemma ? 0 : undefined);
        // KI war schneller (selten): ihre Liste gegen den Thesaurus filtern.
        if (!this.synonymKiLoading) this._refilterSynonymKi();
      })
      .catch(e => {
        if (e?.name === 'AbortError' || !this._isCurrentSynonymReq(seq)) return;
        this.synonymThesError = tFetchError(e);
      })
      .finally(() => {
        if (!this._isCurrentSynonymReq(seq)) return;
        this.synonymThesLoading = false;
      });

    // KI via Job-Queue. Das POST läuft ohne `signal` zu Ende: abgebrochen legte
    // der Server den Job trotzdem an, und ohne jobId könnte ihn niemand löschen.
    const body = JSON.stringify({ wort, satz, wort_offset: wortOffset, book_id: bookId, page_id: pageId });
    const release = claimSynonymJob(body);
    try {
      const { jobId } = await fetchJson('/jobs/synonym', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (!jobId) throw new Error('no_job');
      // Picker inzwischen zu oder neue Anfrage: Job gleich wieder einsammeln,
      // ausser die neue Anfrage wartet auf denselben (claimSynonymJob).
      if (!this._isCurrentSynonymReq(seq)) {
        if (release()) fetch('/jobs/' + jobId, { method: 'DELETE' }).catch(() => {});
        return;
      }
      this._synonymJobId = jobId;
      this._synonymJobRelease = release;
      this._startSynonymPoll(jobId, seq);
    } catch (e) {
      release();
      if (e?.name === 'AbortError' || !this._isCurrentSynonymReq(seq)) return;
      this.synonymKiLoading = false;
      this.synonymKiError = e?.body ? tFetchError(e) : (app?.t('synonym.jobFailed') || '');
    }
  },

  // Job zu Ende: nichts mehr zu löschen, Anmeldung freigeben.
  _settleSynonymJob() {
    this.synonymKiLoading = false;
    this._synonymJobId = null;
    this._synonymJobRelease?.();
  },

  _startSynonymPoll(jobId, seq) {
    const app = window.__app;
    startPoll(this, {
      timerProp: '_synonymPollTimer',
      jobId,
      lsKey: null,
      onProgress: () => { /* keine Progress-Anzeige, kurzer Call */ },
      onNotFound: () => {
        if (!this._isCurrentSynonymReq(seq)) return;
        this._settleSynonymJob();
        this.synonymKiError = app?.t('synonym.jobUnavailable') || '';
      },
      onError: (job) => {
        if (!this._isCurrentSynonymReq(seq)) return;
        this._settleSynonymJob();
        this.synonymKiError = jobErrorText(job, 'synonym.kiFailed');
      },
      onDone: (job) => {
        if (!this._isCurrentSynonymReq(seq)) return;
        this._settleSynonymJob();
        // Was der Thesaurus schon zeigt, nicht ein zweites Mal.
        this._synonymKiRaw = Array.isArray(job.result?.synonyme) ? job.result.synonyme : [];
        this._refilterSynonymKi();
        this._synonymKiModel = typeof job.result?.model === 'string' ? job.result.model : null;
      },
    });
  },

  applySynonym(entry) {
    const range = this._synonymRange;
    const app = window.__app;
    if (!range || !entry?.wort) { this.closeSynonymPicker(); return; }
    const editEl = app?._getEditEl?.();
    if (!editEl || !editEl.contains(range.startContainer)) { this.closeSynonymPicker(); return; }
    // Wort inzwischen verändert oder gelöscht (Picker blieb offen, während die
    // KI lud): nichts ersetzen.
    if (!synonymRangeHolds(range, this._synonymWord)) { this.closeSynonymPicker(); return; }
    const text = matchSynonymCase(this._synonymWord, entry.wort, this._synonymSentenceStart);
    try {
      // Range-Mutation + Caret-Restore + bubbelndes `input` über die geteilte
      // SSoT — derselbe Weg, den Spellcheck-Apply und der Mac-Synonym-Controller
      // nehmen. Caret landet am Ende des eingefügten Wortes (nicht hinter dem
      // Block; Begründung im Header von shared/apply-replacement.js).
      if (!applySpellcheckReplacement(range, text)) { this.closeSynonymPicker(); return; }
      app?._markEditDirty?.();
      const kiIdx = this.synonymKiList?.indexOf(entry) ?? -1;
      const fromKi = kiIdx >= 0;
      const idx = fromKi ? kiIdx : (this.synonymThesList?.indexOf(entry) ?? -1);
      trackUsageEvent('synonym.applied', {
        source: fromKi ? 'ai' : 'thesaurus',
        ...(idx >= 0 ? { rank: idx + 1 } : {}),
        ...(fromKi && this._synonymKiModel ? { model: this._synonymKiModel } : {}),
      });
    } catch (e) {
      console.error('[applySynonym]', e);
    }
    this.closeSynonymPicker();
  },
};
