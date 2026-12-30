// Plot-Werkstatt: Lifecycle (Board laden, Reset) + Memo-Helper.
// _memo lebt hier und wird in die Facade gespreadet — alle Sub-Module nutzen
// `this._memo` über den gemeinsamen `this._memos`-Speicher pro Card-Instanz.

import { fetchJson } from '../../utils.js';
import { sameData } from '../../utils/same-data.js';
import { memoMethods } from '../../cards/card-memo.js';
import { loadToken, clearLoadFailed } from '../../cards/book-guard.js';
import { dragIdle } from '../../sortable-dnd.js';
import { checksState } from './checks.js';

export const lifecycleMethods = {
  // ── Memo-Helper (cards/card-memo.js) ───────────────────────────────────────
  ...memoMethods,

  // ── Lifecycle ──────────────────────────────────────────────────────────────
  // Buchwechsel-/Doppel-Load-Race: nach JEDEM await prüfen, ob diese Antwort
  // noch gilt (gleiches Buch, kein jüngerer loadBoard) — sonst schriebe ein
  // langsamer Load des alten Buchs dessen Board über das neue.
  //
  // `silent`: Tab-Rueckkehr — erst holen, dann vergleichen. Ist das Board
  // unveraendert, bleibt alles stehen, auch der Undo-Verlauf; nur echte
  // Aenderungen laufen durch den normalen Pfad. Laeuft gerade eine Mutation,
  // ein Undo/Redo oder ein Drag, wartet er (`_pendingWake`, mutation.js) — sonst
  // ueberschriebe er das optimistische Modell und leerte die Historie mitten im
  // Schreiben.
  //
  // `keepError`: eine schon gesetzte Fehlermeldung ueberlebt den Reload (Rollback
  // nach gescheitertem Speichern: der User soll sehen, warum das Board zuruecksprang).
  async loadBoard({ silent = false, keepError = false } = {}) {
    const app = window.__app;
    if (silent && this._boardWriteActive()) { this._pendingWake = true; return; }
    const bookId = Alpine.store('nav').selectedBookId;
    const isCurrent = loadToken(this, '_boardLoadSeq', bookId);
    const stale = () => !isCurrent();
    let failed = false;
    if (!bookId) { this.acts = []; this.threads = []; this.beats = []; this.draftFiguren = []; this.motifsCatalog = []; this.themesCatalog = []; return; }
    if (!silent) {
      this.loading = true;
      this._memos = {};
      // Jeder Reload kann fremde/serverseitige Änderungen mitbringen (Fork/Unfork,
      // Fehler-Rollback, zweites Gerät) — Undo-Records darauf wären inkonsistent.
      this._clearHistory();
    }
    try {
      // Hat unterwegs ein Schreiben begonnen oder geendet, kennt die Antwort es
      // evtl. nicht: verwerfen und frisch holen, sonst spränge das Board zurück.
      let data, writes;
      do {
        writes = this._boardWrites;
        data = await fetchJson(`/plot?book_id=${bookId}`);
        if (stale()) return;
      } while (this._boardWrites !== writes);
      clearLoadFailed(this);
      const idle = silent && dragIdle();
      if (idle) { await idle; return stale() ? undefined : this.loadBoard({ silent: true, keepError }); }
      if (silent && this._boardWriteActive()) { this._pendingWake = true; return; }
      if (silent) {
        const same = sameData(data.acts || [], this.acts) && sameData(data.threads || [], this.threads)
          && sameData(data.beats || [], this.beats) && sameData(data.relations || [], this.relations)
          && sameData(data.geburtsjahre || {}, this.geburtsjahre)
          && sameData(data.geburtsjahrAusText || [], this.geburtsjahrAusText)
          && sameData(data.beatAnchor || null, this.beatAnchorInfo);
        if (same) return;
        this._memos = {};
        this._clearHistory();
      }
      this.acts = Array.isArray(data.acts) ? data.acts : [];
      this.threads = Array.isArray(data.threads) ? data.threads : [];
      this.beats = Array.isArray(data.beats) ? data.beats : [];
      this._rebaseBeatDraft();
      this.relations = Array.isArray(data.relations) ? data.relations : [];
      this.geburtsjahre = data.geburtsjahre && typeof data.geburtsjahre === 'object' ? data.geburtsjahre : {};
      this.geburtsjahrAusText = Array.isArray(data.geburtsjahrAusText) ? data.geburtsjahrAusText : [];
      // Ist-Index-Staleness (Beats seit letztem Anchor-Lauf geändert) → Header
      // bietet „Verankerung aktualisieren" an. Der ganze Block speist ausserdem
      // beatAnchorKnown (ohne je gelaufenen Anchor kein rotes 'drift').
      this.beatAnchorInfo = data.beatAnchor || null;
      this.beatAnchorStale = !!(data.beatAnchor && data.beatAnchor.stale);
      if (!keepError) this.errorMessage = '';
      // Ideen-Plaketten (eigene Pendenzen an einem Beat) — non-fatal und ohne
      // await: eine fehlende Nebenlesung darf das Board nicht aufhalten.
      this.loadIdeaBacklinks('beat');
      this.loadIdeaBacklinks('thread', { into: 'threadIdeaBacklinks' });
    } catch (e) {
      // `loading` bei stillem Laden: es hat ein lautes überholt und muss für es melden.
      if (stale()) return;
      if (silent && !this.loading) return false;
      failed = true;
      this.errorMessage = app.t('plot.error.load');
      this.acts = []; this.threads = []; this.beats = []; this.relations = []; this.geburtsjahre = {}; this.geburtsjahrAusText = [];
      this.beatAnchorInfo = null;
    } finally {
      if (isCurrent.latest()) this.loading = false;
    }
    // Werkstatt-Figuren separat laden — ein Fehler hier darf das Board nicht
    // leeren (Board ist die Primärdaten, Drafts nur Beilage fürs Picker/Badge).
    // draftFigurenById (Getter in plot-card.js) baut sich aus der neuen Referenz neu.
    // Gescheitert: der bisherige Stand des Buchs bleibt (den Buchwechsel leert resetPlot).
    try {
      const drafts = await fetchJson(`/draft-figures/${bookId}`);
      if (stale()) return;
      this.draftFiguren = Array.isArray(drafts) ? drafts : [];
    } catch (e) {
      if (stale()) return;
    }
    // Motiv-Katalog + Themen fürs Beat-Motiv-Picker (best-effort, eigenständig vom
    // Board). `theme_id` bleibt am Motiv, damit das Picker nach Thema gruppieren
    // kann; `themesCatalog` (id + name, bereits in Position-Reihenfolge) liefert
    // Gruppen-Label + -Ordnung. Die Badge-Farbe liefert der Server pro Beat.
    try {
      const data = await fetchJson(`/motifs?book_id=${bookId}`);
      if (stale()) return;
      this.motifsCatalog = Array.isArray(data?.motifs)
        ? data.motifs.map(m => ({ id: m.id, name: m.name, theme_id: m.theme_id ?? null }))
        : [];
      this.themesCatalog = Array.isArray(data?.themes)
        ? data.themes.map(t => ({ id: t.id, name: t.name }))
        : [];
    } catch (e) {
      if (stale()) return;
    }
    // Zeit-Messung + Konsistenz-/Brainstorm-Historie (best-effort, eigenständig vom Board).
    this.loadTimeChecks();
    this.loadConsistencyRuns();
    this.loadBrainstormRuns();
    // Deep-Link-Ziel (#book/X/plot/<beatId>) nach Board-Load anwenden — fehlt der
    // Beat auch jetzt, verwirft _focusBeatById die ID (fromLoad). Ein gescheiterter
    // Load belegt das nicht: die ID bleibt für den nächsten geparkt.
    const pendingBeat = failed ? null : this._pendingFocusBeatId;
    if (!failed) this._pendingFocusBeatId = null;
    if (pendingBeat != null) this._focusBeatById(pendingBeat, { fromLoad: true });
    // Beat-Zellen für SortableJS (neu) binden, sobald das Board gerendert ist.
    this._scheduleReattach?.();
    if (failed) return false;
  },

  resetPlot() {
    // Laufende loadBoard-Antworten entwerten (sie gehören zum alten Stand).
    this._boardLoadSeq = (this._boardLoadSeq || 0) + 1;
    this.loading = false;
    this._clearJobs();
    this._clearHistory();
    this.acts = [];
    this.threads = [];
    this.beats = [];
    this.relations = [];
    this.geburtsjahre = {};
    this.geburtsjahrAusText = [];
    this.relDraftTyp = '';
    this.relDraftTarget = '';
    this.draftFiguren = [];
    this.motifsCatalog = [];
    this.themesCatalog = [];
    this._memos = {};
    this.editingBeatId = null;
    this.addingActId = null;
    this.addingCell = null;
    this.newBeatTitel = '';
    this.editingActId = null;
    this.actDraft = '';
    this.addingAct = false;
    this.addingActScope = false;
    this.newActName = '';
    this.editingThreadId = null;
    this.addingThread = false;
    this.newThreadName = '';
    this.closeActionMenu();
    this.resetPlotLinks();
    this.beatOccPopoverBeatId = null;
    this.resetBeatCandidates?.();
    this._detachOccPopoverListeners?.();
    this._dragBeatId = null;
    this.brainstormResult = null;
    this.brainstormActId = null;
    this.brainstormThreadId = null;
    this.consistencyResult = null;
    this.selectedKonfliktIdx = null;
    this.timeChecks = [];
    this.zeitVorschlaege = [];
    this.zeitVorschlagSel = {};
    this.consistencyRuns = [];
    this.selectedRunId = null;
    this.brainstormRuns = [];
    this.selectedBrainstormRunId = null;
    Object.assign(this, checksState());
    this.abgleichShowGewollt = false;
    this.beatAnchorStale = false;
    this.beatAnchorInfo = null;
    this.anchorProgress = 0;
    this._beatSavePromise = null;
    this._pendingFocusBeatId = null;
    // Laufende Mutationen des alten Buchs geben `busy` nicht mehr frei (mutation.js).
    this._activeMutation = null;
    this._pendingWake = false;
    if (window.Alpine) window.Alpine.store('nav').plotBeatId = null;
    // `plotFilters` bewusst NICHT hier: die Filterleiste gehört dem
    // Persistenz-Layer (PLOT_FILTER_SCOPES in plot-card.js), der sie beim
    // Buchwechsel aus dem localStorage restauriert und bei `view:reset` auf
    // Defaults setzt. Ein Reset hier gewänne gegen den restaurierten Stand.
    this.verworfenOpen = {};
    this.errorMessage = '';
    this.busy = false;
  },
};
