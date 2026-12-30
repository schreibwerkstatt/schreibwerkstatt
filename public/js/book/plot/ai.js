// Plot-Werkstatt: KI-Jobs (Brainstorm pro Akt/Zelle + Consistency gegen die
// Buchrealität), persistierte Lauf-Historie, Fullscreen-Toggle und das
// Aufräumen der Poll-Timer. Die KI plant/prüft nur Struktur — kein Fliesstext.

import { fetchJson, escHtml } from '../../utils.js';
import { startPoll, runningJobStatus, isCancelledJob } from '../../cards/job-helpers.js';
import { dragIdle } from '../../sortable-dnd.js';
import { toggleWrapFullscreen } from '../../fullscreen.js';
import { normTitle, promoteHiddenBeatOcc } from './constants.js';
import { EVT } from '../../events.js';
import { attachDismiss, detachDismiss } from '../../cards/dismiss.js';
import { computePopoverPos, refinePopoverPos } from '../../popover-anchor.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { makeRunHistoryMethods, formatRunDate } from '../../run-history.js';
import { markJumpFilter } from '../../filter-persist.js';
import { jobErrorText } from '../../i18n.js';

export const aiMethods = {
  // ── KI: Brainstorm ──────────────────────────────────────────────────────
  // Im flachen Board akt-weit (thread = null), im Grid zell-granular (Strang
  // mitgegeben → die KI grundiert den Vorschlag mit Strang + gebundener Figur).
  async runBrainstorm(act, thread = null) {
    const app = window.__app;
    const bookId = Alpine.store('nav').selectedBookId;
    this.brainstormActId = act.id;
    this.brainstormThreadId = thread ? thread.id : null;
    this.brainstormLoading = true;
    this.brainstormStatus = '';
    this.brainstormResult = null;
    try {
      const resp = await fetchJson('/jobs/plot-brainstorm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId, act_id: act.id, thread_id: thread ? thread.id : null }),
      });
      // Buch inzwischen gewechselt → resetPlot hat den Lauf-State schon geräumt;
      // kein Poll mehr ans neue Board hängen.
      if (!isSelectedBook(bookId)) return;
      this._brainstormJobId = resp.jobId;
      startPoll(this, {
        timerProp: '_brainstormPollTimer',
        jobId: resp.jobId,
        progressProp: 'brainstormProgress',
        onProgress: (job) => {
          this.brainstormStatus = runningJobStatus(app.t.bind(app),
            job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut,
            job.progress, job.tokensPerSec, job.statusParams);
        },
        onDone: (job) => {
          this.brainstormLoading = false;
          this.brainstormStatus = '';
          this._brainstormJobId = null;
          this.brainstormResult = { actId: job.result.actId, threadId: job.result.threadId ?? null, vorschlaege: job.result.vorschlaege || [] };
          // Frisch persistierten Lauf als ausgewählt markieren + Historie neu laden.
          this.selectedBrainstormRunId = job.result.runId || null;
          this.loadBrainstormRuns();
        },
        onError: (job) => {
          this.brainstormLoading = false;
          this.brainstormStatus = '';
          this._brainstormJobId = null;
          // Abgebrochen ist kein Fehler (Abbruch z. B. aus der Job-Leiste).
          if (isCancelledJob(job)) { this.brainstormProgress = 0; return; }
          this.errorMessage = jobErrorText(job, 'common.error');
        },
        onNotFound: () => {
          this.brainstormLoading = false;
          this.brainstormStatus = '';
          this._brainstormJobId = null;
        },
      });
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this.brainstormLoading = false;
      // Archivierter Akt: im Archiv wird nicht geplant (Route 409 ACT_ARCHIVED).
      this.errorMessage = app.t(e?.code === 'ACT_ARCHIVED' ? 'error.ACT_ARCHIVED' : 'plot.error.brainstorm');
    }
  },

  async applyBrainstorm(idx) {
    if (!this.brainstormResult) return;
    const v = this.brainstormResult.vorschlaege[idx];
    const actId = this.brainstormResult.actId;
    if (!v || v._state || !actId) return;
    // Mutations-Guard (mutation.js): gesperrt während Undo/Redo/anderer Mutation;
    // nach Buchwechsel landet der Beat nicht im neuen Board.
    const m = this._beginMutation();
    if (!m) return;
    try {
      const beat = await fetchJson('/plot/beats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: m.bookId, act_id: actId, thread_id: this.brainstormResult.threadId ?? null, titel: v.label, beschreibung: v.begruendung || '' }),
      });
      if (!m.ok()) return;
      this.beats = [...this.beats, beat];
      this._memos = {};
      // Übernommener Vorschlag ist ein normaler Beat-Create → per Undo entfernbar.
      // Die Karte bleibt im Panel stehen (Zustand «übernommen»).
      this._recordCreate('beat', beat?.id);
      v._state = 'applied';
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // Vorschlag verwerfen bzw. (discard=false) wieder anbieten. Rein lokal — der
  // Lauf in der Historie bleibt unverändert und bietet beim Wiederöffnen alles an.
  discardBrainstorm(idx, discard = true) {
    const v = this.brainstormResult?.vorschlaege?.[idx];
    if (!v || v._state === 'applied') return;
    v._state = discard ? 'discarded' : null;
  },

  // Noch offene Vorschläge des Panels (Hinweis «alle erledigt» bei 0).
  brainstormOpenCount() {
    return (this.brainstormResult?.vorschlaege || []).filter(v => !v._state).length;
  },

  async cancelBrainstorm() {
    const id = this._brainstormJobId;
    if (id) await window.__app.cancelJob(id);
    if (this._brainstormPollTimer) { clearInterval(this._brainstormPollTimer); this._brainstormPollTimer = null; }
    this.brainstormLoading = false;
    this.brainstormStatus = '';
    this.brainstormProgress = 0;
    this._brainstormJobId = null;
  },

  // Inline-Vorschlags-Panel + Lauf-Auswahl leeren (geteilt von dismiss/toggle-close/delete).
  _clearBrainstormPanel() {
    this.brainstormResult = null;
    this.brainstormActId = null;
    this.brainstormThreadId = null;
    this.selectedBrainstormRunId = null;
  },

  dismissBrainstorm() { this._clearBrainstormPanel(); },

  // ── KI: Brainstorm-Lauf-Historie ──────────────────────────────────────────
  // Persistierte Läufe pro Buch (zusätzlich pro Akt/Strang). Liste kommt ohne
  // result_json; Detail wird beim Öffnen lazy geholt und in das bestehende
  // Inline-Vorschlags-Panel des zugehörigen Akts/der Zelle gelegt (brainstormResult)
  // — genau wie ein frischer Lauf, sodass „Übernehmen" unverändert greift.
  ...makeRunHistoryMethods({
    names: { load: 'loadBrainstormRuns', open: 'openBrainstormRun', remove: 'deleteBrainstormRun', row: 'plotBrainstormRunRow' },
    list: 'brainstormRuns',
    selected: 'selectedBrainstormRunId',
    listUrl: (bookId) => `/plot/brainstorm-runs?book_id=${bookId}`,
    runUrl: (id) => `/plot/brainstorm-runs/${id}`,
    busy: (ctx) => ctx.brainstormLoading,
    // Ein Lauf mit gelöschtem Akt (act_id == null) hat keine Ziel-Spalte/-Zelle
    // mehr — das Inline-Panel kann nicht erscheinen.
    canOpen: (ctx, run) => (run.act_id == null ? 'plot.error.runLoad' : null),
    apply: (ctx, detail) => {
      ctx.brainstormActId = detail.act_id;
      ctx.brainstormThreadId = detail.thread_id ?? null;
      ctx.brainstormResult = { actId: detail.act_id, threadId: detail.thread_id ?? null, vorschlaege: detail.result.vorschlaege || [] };
    },
    clear: (ctx) => ctx._clearBrainstormPanel(),
    afterOpen: (ctx) => ctx._scrollToBrainstormPanel(),
    confirmKey: 'plot.brainstorm.confirmDeleteRun',
    errorKeys: { open: 'plot.error.runLoad', remove: 'plot.error.runDelete' },
    row: {
      expands: false, // lädt ins Panel der Karte, klappt nicht unter der Zeile auf
      // Lauf eines archivierten Akts: kein Panel im Archiv → Hinweis statt
      // stillem Nichts (openBrainstormRunChecked, board-ui.js).
      toggle(r) { return this.openBrainstormRunChecked(r); },
      disabled(r) { return r.act_id === null || this.brainstormRunActArchived(r); },
      tip(r) { return this.brainstormRunActArchived(r) ? window.__app.t('plot.brainstorm.actArchived') : null; },
      badges(r) {
        const app = window.__app;
        return [
          { text: r.act_name || app.t('plot.brainstorm.actDeleted') },
          r.thread_id && r.thread_name ? { ref: { type: 'strang', id: r.thread_id, label: r.thread_name, static: true } } : null,
          { text: app.tn('plot.brainstorm.vorschlagCount', r.vorschlag_count) },
        ];
      },
    },
  }),

  // Das eine sichtbare Vorschlags-Panel (flach ODER Grid-Zelle) ins Bild holen —
  // beim Reopen eines Laufs steht der Ziel-Akt evtl. ausserhalb des Sichtfelds.
  _scrollToBrainstormPanel() {
    this.$nextTick(() => {
      const panels = [...(this._plotRoot()?.querySelectorAll('.plot-brainstorm-panel') || [])];
      const vis = panels.find(p => p.offsetParent !== null);
      vis?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  },

  // ── KI: Consistency ─────────────────────────────────────────────────────
  // Der Knopf startet einen kostenpflichtigen KI-Lauf über das ganze Board —
  // erst nach Rückfrage mit dem Zeitpunkt der letzten Prüfung (ein versehentlicher
  // Klick hat sonst schon den vollen Prompt bezahlt, auch wenn sofort abgebrochen wird).
  async confirmRunConsistency() {
    const app = window.__app;
    if (this.consistencyLoading || !this.beats.length) return;
    const last = (this.consistencyRuns || [])[0];
    const message = last
      ? app.t('plot.consistency.confirm', { date: formatRunDate(last.created_at) })
      : app.t('plot.consistency.confirmFirst');
    if (!await app.appConfirm({ message, confirmLabel: app.t('plot.consistency.confirmStart') })) return;
    return this.runConsistency();
  },

  async runConsistency() {
    const app = window.__app;
    if (!this.beats.length) { this.errorMessage = app.t('plot.error.boardEmpty'); return; }
    const bookId = Alpine.store('nav').selectedBookId;
    this.setPlotView('checks'); // Fortschritt und Ergebnis stehen dort
    this.consistencyLoading = true;
    this.consistencyStatus = '';
    this.consistencyResult = null;
    this.selectedKonfliktIdx = null;
    try {
      const resp = await fetchJson('/jobs/plot-consistency', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId }),
      });
      if (!isSelectedBook(bookId)) return;
      this._consistencyJobId = resp.jobId;
      startPoll(this, {
        timerProp: '_consistencyPollTimer',
        jobId: resp.jobId,
        progressProp: 'consistencyProgress',
        onProgress: (job) => {
          this.consistencyStatus = runningJobStatus(app.t.bind(app),
            job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut,
            job.progress, job.tokensPerSec, job.statusParams);
        },
        onDone: (job) => {
          this.consistencyLoading = false;
          this.consistencyStatus = '';
          this._consistencyJobId = null;
          // createdAt = Stichtag des Laufs (Kontext-Laden) — Bezug für veraltete
          // Aktionen bei Befunden ohne beat_updated_at (konflikt-actions.js).
          this.consistencyResult = { konflikte: job.result.konflikte || [], fazit: job.result.fazit || '', erledigt: Array.isArray(job.result.erledigt) ? job.result.erledigt : [], createdAt: job.result.contextAt || null };
          this.selectedKonfliktIdx = null;
          this.checksOpen.konsistenz = true;
          // Frisch persistierten Lauf als ausgewählt markieren + Historie neu laden.
          this.selectedRunId = job.result.runId || null;
          this.loadConsistencyRuns();
        },
        onError: (job) => {
          this.consistencyLoading = false;
          this.consistencyStatus = '';
          this._consistencyJobId = null;
          // Abgebrochen ist kein Fehler: neutrale Statuszeile.
          if (isCancelledJob(job)) { this.consistencyProgress = 0; this.consistencyStatus = escHtml(app.t('job.cancelled')); return; }
          this.errorMessage = jobErrorText(job, 'common.error');
        },
        onNotFound: () => {
          this.consistencyLoading = false;
          this.consistencyStatus = '';
          this._consistencyJobId = null;
        },
      });
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this.consistencyLoading = false;
      this.errorMessage = app.t('plot.error.consistency');
    }
  },

  async cancelConsistency() {
    const id = this._consistencyJobId;
    if (id) await window.__app.cancelJob(id);
    if (this._consistencyPollTimer) { clearInterval(this._consistencyPollTimer); this._consistencyPollTimer = null; }
    this.consistencyLoading = false;
    this.consistencyStatus = '';
    this.consistencyProgress = 0;
    this._consistencyJobId = null;
  },

  // Consistency-Panel + Lauf-Auswahl leeren (geteilt von dismiss/toggle-close/delete).
  _clearConsistencyPanel() {
    this.consistencyResult = null;
    this.selectedKonfliktIdx = null;
    this.selectedRunId = null;
  },

  fmtRunDate: formatRunDate,

  dismissConsistency() { this._clearConsistencyPanel(); },

  // ── Konsistenz-Triage: Befund ↔ Beat ──────────────────────────────────────
  // Die sichtbare Karte eines Beats. Gerendert ist nur eines der beiden Boards
  // (flach bzw. Grid, x-if); der Sichtbarkeits-Filter fängt den Moment ab, in
  // dem die Karte selbst versteckt ist — dort tut scrollIntoView nichts. Nicht über
  // this.$root: aus einem verschachtelten x-data (Verschiebe-Block, Klapp-Panel)
  // zeigt $root auf diesen Block, nicht auf die Karte.
  _visibleBeatEl(beatId) {
    const cards = document.querySelectorAll(`.card--plot .plot-beat[data-beat-id="${beatId}"]`);
    return [...cards].find(c => c.offsetParent !== null) || null;
  },

  // Scrollt einen Beat ins Sichtfeld und hebt ihn kurz hervor (funktioniert
  // auch im Vollbild). Kein Auto-Edit — der User entscheidet.
  scrollToBeat(beatId) {
    const el = this._visibleBeatEl(beatId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    this.flashBeat(beatId);
  },

  // Nur hervorheben, ohne zu scrollen (Plot-Chat-Übernahme).
  flashBeat(beatId) {
    const el = this._visibleBeatEl(beatId);
    if (!el) return;
    el.classList.remove('plot-beat--flash');
    void el.offsetWidth; // Reflow erzwingen → Animation startet auch beim zweiten Klick neu
    el.classList.add('plot-beat--flash');
    setTimeout(() => el.classList.remove('plot-beat--flash'), 1600);
  },

  // Aus einem Konsistenz-Befund zum betroffenen Beat springen: stabile beat_id
  // bevorzugen (überlebt Umbenennungen), sonst Titel-Match (Alt-Läufe / kein
  // [#…]-Echo). Übergreifende Befunde ("—") haben kein Ziel.
  gotoKonfliktBeat(k) {
    if (!k) return;
    let beat = null;
    if (k.beat_id != null) beat = (this.beats || []).find(b => b.id === k.beat_id);
    if (!beat && k.beat && k.beat !== '—') {
      const key = normTitle(k.beat);
      beat = (this.beats || []).find(b => normTitle(b.titel) === key);
    }
    if (beat) this._revealBeat(beat);
  },

  // Ein Sprungziel, das Filter, ein eingeklappter Akt, das ausgeblendete Archiv
  // oder die Verworfen-Faltung verbirgt, hat keine Karte im DOM — der Klick
  // liefe still ins Leere. Darum erst sichtbar machen: Filter ab (auch «im Buch
  // ausblenden», der Befund gilt oft gerade einem eingearbeiteten Beat; «Verworfene
  // ausblenden» nur, wenn das Ziel selbst verworfen ist), Akt und Strang auf,
  // Archiv bzw. Verworfene des Akts einblenden, dann scrollen. Was verbirgt,
  // beschreibt _beatHiddenInView (board-ui.js) — beide zusammen ändern.
  _revealBeat(beat) {
    if (!beat) return;
    this.setPlotView('board');
    this._unhideBeat(beat);
    if (beat.act_id != null) {
      this._revealAct(beat.act_id);
      this._revealThread(beat.thread_id);
      if (beat.verworfen && !this.verworfenOpen[beat.act_id] && this.plotFilters.status !== 'verworfen') {
        this.toggleVerworfen(beat.act_id);
      }
    }
    this.$nextTick(() => this.scrollToBeat(beat.id));
  },

  // Was beide Reiter verbirgt: Filter und Archiv. Die Faltung (Akt, Strang, Verworfene)
  // kennt nur das Board und ist gespeichert — der Reiter «Verknüpfungen» lässt sie stehen.
  _unhideBeat(beat) {
    if (this.plotFilterActive() && !this._beatMatchesFilter(beat)) {
      this.plotFilters = { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: '' };
      this.plotHideImBuch = false;
      if (beat.verworfen) this.plotHideVerworfen = false;
      markJumpFilter('plotFilters', this);
    }
    if (this.acts.find(a => a.id === beat.act_id)?.archiviert) this.plotShowArchived = true;
  },

  // Vom Warn-Badge eines Beats zum Befund: ersten zugehörigen Konflikt aufklappen
  // und das Consistency-Panel ins Sichtfeld holen.
  focusKonfliktForBeat(beat) {
    const list = this.beatKonflikte(beat);
    if (!list.length) return;
    this.setPlotView('checks');
    this.checksOpen.konsistenz = true;
    this.konfliktTypFilter = ''; // sonst bliebe der Befund womöglich weggefiltert
    this.selectedKonfliktIdx = list[0].idx;
    this.$nextTick(() => {
      // Nicht über $root: aus einem collapsible heraus zeigt es auf dessen Kasten.
      document.querySelectorAll('.plot-consistency-panel .plot-konflikt')[list[0].idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  },

  // ── KI: Konsistenz-Prüfungs-Historie ─────────────────────────────────────
  // Persistierte Läufe pro Buch. Liste kommt ohne result_json (Spaltensparsam);
  // Detail wird beim Öffnen lazy geholt und ins bestehende Consistency-Panel
  // (consistencyResult) gelegt — genau wie ein frischer Lauf.
  ...makeRunHistoryMethods({
    names: { load: 'loadConsistencyRuns', open: 'openConsistencyRun', remove: 'deleteConsistencyRun', row: 'plotConsistencyRunRow' },
    list: 'consistencyRuns',
    selected: 'selectedRunId',
    listUrl: (bookId) => `/plot/consistency-runs?book_id=${bookId}`,
    runUrl: (id) => `/plot/consistency-runs/${id}`,
    busy: (ctx) => ctx.consistencyLoading,
    apply: (ctx, run) => {
      ctx.consistencyResult = { konflikte: run.result.konflikte || [], fazit: run.result.fazit || '', erledigt: Array.isArray(run.result.erledigt) ? run.result.erledigt : [], createdAt: run.result.context_at || run.created_at || null };
      ctx.selectedKonfliktIdx = null;
    },
    clear: (ctx) => ctx._clearConsistencyPanel(),
    confirmKey: 'plot.consistency.confirmDeleteRun',
    errorKeys: { open: 'plot.error.runLoad', remove: 'plot.error.runDelete' },
    row: {
      expands: false, // lädt ins Panel der Karte, klappt nicht unter der Zeile auf
      badges(r) { return [{ text: window.__app.tn('plot.consistency.konfliktCount', r.konflikt_count) }]; },
    },
  }),

  // ── Beat-Verankerung (Ist-Index gegen den Buchtext) ──────────────────────
  // Kein callAI — der Job (beat-anchor) nutzt nur den bestehenden Embedding-/
  // FTS-Index. Findet je Beat die Fundstellen im Text und treibt so das Drift-
  // Badge (Soll status vs. Ist). Rein rückwärtsgewandt.
  anchorSemanticActive() {
    return !!this.$store.config?.semanticSearchEnabled;
  },

  async runBeatAnchor() {
    const app = window.__app;
    if (!this.beats.length || this.anchorLoading) return;
    const bookId = Alpine.store('nav').selectedBookId;
    this.anchorLoading = true;
    this.anchorStatus = '';
    this.anchorProgress = 0;
    this.errorMessage = '';
    try {
      const resp = await fetchJson('/jobs/beat-anchor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId }),
      });
      if (!isSelectedBook(bookId)) return;
      this._anchorJobId = resp.jobId;
      startPoll(this, {
        timerProp: '_anchorPollTimer',
        jobId: resp.jobId,
        progressProp: 'anchorProgress',
        onProgress: (job) => {
          this.anchorStatus = runningJobStatus(app.t.bind(app),
            job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut,
            job.progress, job.tokensPerSec, job.statusParams);
        },
        onDone: async () => {
          this.anchorLoading = false;
          this.anchorStatus = '';
          this._anchorJobId = null;
          this.beatAnchorStale = false;
          await dragIdle(); // Lauf fertig, waehrend eine Karte gegriffen ist
          await this.loadBoard(); // occ_count/occ_top neu → Badges aktualisieren sich
        },
        onError: (job) => {
          this.anchorLoading = false;
          this.anchorStatus = '';
          this._anchorJobId = null;
          // Abgebrochen ist kein Fehler: neutrale Statuszeile.
          if (isCancelledJob(job)) { this.anchorProgress = 0; this.anchorStatus = escHtml(app.t('job.cancelled')); return; }
          this.errorMessage = jobErrorText(job, 'plot.error.anchor');
        },
        onNotFound: () => {
          this.anchorLoading = false;
          this.anchorStatus = '';
          this._anchorJobId = null;
        },
      });
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this.anchorLoading = false;
      this.errorMessage = app.t('plot.error.anchor');
    }
  },

  // ── Anchor-Fundstellen-Popover ────────────────────────────────────────────
  // Klick aufs Anchor-Badge listet die Top-Fundstellen (occ_top, nach Score
  // vorsortiert) in einem nach .card--plot teleportierten .context-menu; jede Zeile
  // springt an die belegende Textstelle. Die Beat-Karte lebt in einem
  // overflow/transform-Scrollcontainer, in dem ein verankertes Popover geclippt
  // würde → JS-positioniert aus dem Trigger-Rect (Pattern wie das Strang-Menü).
  openBeatOccPopover(ev, beat) {
    // Rotes Badge: es gibt keine Fundstelle, das Popover sucht die wahrscheinlichsten Stellen.
    const drift = this.beatAnchorState(beat) === 'drift';
    if (!beat || !(drift || (beat.occ_top || []).length || (beat.occ_hidden || []).length)) return;
    if (this.beatOccPopoverBeatId === beat.id) { this.closeBeatOccPopover(); return; }
    // Hover-Tooltip des Anker-Badges wegblenden — er hinge sonst über dem Popover.
    window.dispatchEvent(new CustomEvent(EVT.TOOLTIP_HIDE));
    this._occTriggerRect = ev.currentTarget.getBoundingClientRect();
    // Schätzung vor dem Render, danach mit der echten Popover-Grösse nachjustieren
    // (sonst schiebt sich das Menü beim Hochklappen mit fester Höhe über den Button).
    // Geometrie-SSoT popover-anchor.js (wie das Strang-Menü): Schätzung, dann messen.
    this.beatOccPopoverPos = computePopoverPos(this._occTriggerRect, 280, 220);
    this.beatOccPopoverBeatId = beat.id;
    this._attachOccPopoverListeners();
    if (drift) this.loadBeatCandidates(beat);
    else this.resetBeatCandidates();
    this.$nextTick(() => {
      const pos = refinePopoverPos(this.$refs.occPopover, this._occTriggerRect);
      if (pos) this.beatOccPopoverPos = pos;
    });
  },

  // Inhalt gewachsen (ausgeblendete Fundstellen aufgeklappt): neu messen, sonst
  // ragt das Popover aus dem Bild und das Hinscrollen schliesst es (attachDismiss).
  refineBeatOccPopover() {
    if (this.beatOccPopoverBeatId == null) return;
    const pos = refinePopoverPos(this.$refs.occPopover, this._occTriggerRect);
    if (pos) this.beatOccPopoverPos = pos;
  },

  closeBeatOccPopover() {
    this.beatOccPopoverBeatId = null;
    this.resetBeatCandidates();
    this._detachOccPopoverListeners();
  },

  // Der offene Beat (für das teleportierte Popover ausserhalb der Beat-Schleife).
  beatOccPopoverBeat() {
    if (this.beatOccPopoverBeatId == null) return null;
    return (this.beats || []).find(b => b.id === this.beatOccPopoverBeatId) || null;
  },

  // 👍 auf eine vom Lernmodell ausgeblendete Fundstelle im Popover: hat der
  // Server sie eingeblendet (`unhidden`), wird sie sofort Beleg — Zähler,
  // Drift-Badge und Rerank-Klassifikation folgen ohne Board-Reload.
  onHiddenBeatOccFeedback(detail) {
    if (!(detail?.unhidden > 0) || detail.label !== 1) return;
    const beat = this.beatOccPopoverBeat();
    const patch = beat && promoteHiddenBeatOcc(beat, detail.feedback);
    if (!patch) return;
    // Neues Array + Memos leeren: Statistik und Zellen sind über this.beats memoisiert.
    this.beats = this.beats.map(b => (b.id === beat.id ? { ...b, ...patch } : b));
    this._memos = {};
    this.resetBeatCandidates?.(); // jetzt gibt es einen Beleg
    this.$nextTick(() => this.refineBeatOccPopover());
  },

  _attachOccPopoverListeners() {
    this._occPopoverCloseHandler ??= attachDismiss(() => this.closeBeatOccPopover());
  },

  _detachOccPopoverListeners() {
    detachDismiss(this, '_occPopoverCloseHandler');
  },

  // Aus dem Popover an eine konkrete Fundstelle springen. Verlässt die Plot-Karte
  // → Seite (Szenen erben serverseitig ihre page_id fürs Anspringen).
  gotoOccurrence(occ) {
    this.closeBeatOccPopover();
    if (occ && occ.page_id) window.__app.gotoPageById(occ.page_id, { snippet: occ.snippet });
  },

  // Promotion aus dem Fundstellen-Popover: einen GEPLANTEN Beat, der offenbar
  // schon im Text steht (starker Textbeleg), auf „im Buch" setzen. Der Autor hat
  // die Fundstellen im Popover davor gesehen und bestätigt so bewusst.
  async promoteBeat(beat) {
    const app = window.__app;
    if (!beat || beat.status === 'im_buch') return;
    const m = this._beginMutation();
    if (!m) return;
    try {
      const updated = await fetchJson(`/plot/beats/${beat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'im_buch' }),
      });
      if (!m.ok()) return;
      // _replaceBeat merged über _mergeBeatRow: fehlen occ_count/occ_top in der
      // Antwort, bleiben die bisherigen stehen → Badge wechselt von 'promote' auf
      // 'confirmed' statt fälschlich auf 'drift'.
      this._replaceBeat(updated);
      this._recordBeatFields(beat.id, { status: beat.status }, { status: 'im_buch' });
      this.closeBeatOccPopover();
      app.refreshPlotBeatCounts?.();
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // Ganze Plot-Karte ins Native-Vollbild — mehr horizontaler Platz fürs Akt-Board.
  // Status-Sync via fullscreenchange-Listener in plot-card.js (plotFullscreen).
  async togglePlotFullscreen() {
    try {
      await toggleWrapFullscreen(this.$root);
    } catch {
      this.errorMessage = window.__app.t('plot.error.fullscreen');
    }
  },

  _clearJobs() {
    this._clearAbgleichJob();
    if (this._brainstormPollTimer) { clearInterval(this._brainstormPollTimer); this._brainstormPollTimer = null; }
    if (this._consistencyPollTimer) { clearInterval(this._consistencyPollTimer); this._consistencyPollTimer = null; }
    if (this._anchorPollTimer) { clearInterval(this._anchorPollTimer); this._anchorPollTimer = null; }
    this.brainstormLoading = false;
    this.consistencyLoading = false;
    this.anchorLoading = false;
    this.brainstormStatus = '';
    this.consistencyStatus = '';
    this.anchorStatus = '';
    this._brainstormJobId = null;
    this._consistencyJobId = null;
    this._anchorJobId = null;
  },
};
