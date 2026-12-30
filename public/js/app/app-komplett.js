import { fetchJson, clearStatusAfter, formatLastRun, localeTag } from '../utils.js';
import { EVT } from '../events.js';
import { tFetchError } from '../i18n.js';
import { isCancelledJob } from '../cards/job-helpers.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { KOMPLETT_STEPS, KOMPLETT_CORE_STEPS, KOMPLETT_STEP_KEYS, KOMPLETT_PHASES,
         KOMPLETT_DELTA_PHASES, KATALOG_JOB_TYPES, DELTA_STEPS, DELTA_FULL_RUN_RATIO,
         normalizeKomplettScope, normalizeDeltaScope, isFullKomplettScope } from '../komplett-scope.js';

// Komplett-Analyse-Pipeline-UI: Start, Polling, Phasen-Indikator,
// Last-Run-Anzeige, Kapitel-Cache-Reset.
// Server-seitige Job-Typen: `komplett-analyse` (ganzes Buch) und `komplett-delta` (nur
// geänderte Abschnitte), beide in routes/jobs/komplett/.
export const appKomplettMethods = {
  async clearChapterCache() {
    if (!this.$store.nav.selectedBookId) return;
    if (!await this.appConfirm({
      message: this.t('app.cacheClearConfirm'),
      confirmLabel: this.t('common.delete'),
      danger: true,
    })) return;
    let deleted;
    try {
      ({ deleted } = await fetchJson(`/jobs/chapter-cache/${this.$store.nav.selectedBookId}`, { method: 'DELETE' }));
    } catch (e) {
      await this.appAlert({ message: this.t('common.errorColon') + tFetchError(e) });
      return;
    }
    await this.appAlert({ message: this.t('app.cacheCleared', { n: deleted }) });
  },

  // Einstiegspunkt aller Auslöser (Header-Knopf, Leer-Zustand der Katalog-Karten,
  // Command-Palette): das Modal fragt den Umfang und ersetzt damit die frühere
  // Ja/Nein-Bestätigung — es beantwortet dieselbe Frage genauer.
  async alleAktualisieren() {
    if (!this.$store.nav.selectedBookId || this.$store.jobs.alleAktualisierenLoading) return;
    // Leeres Buch: Hinweis statt Umfangs-Dialog mit «Lauf empfohlen».
    if (this.bookHasNoText?.()) {
      this.setStatus(this.t('header.updateAllEmptyBook'), false, 6000);
      return;
    }
    this.showKomplettStatus = false;
    this.komplettScopeForce = false;
    // Jeder Dialog beginnt beim ganzen Buch, die Prüfungen des Delta-Laufs beginnen aus.
    this.komplettRun = { mode: 'full', deltaScope: normalizeDeltaScope(null) };
    this.komplettScopeLoading = true;
    // Partial lazy nachladen, BEVOR das Flag gesetzt wird — der Dialog gehoert
    // nicht in den Cold-Boot-Satz (die meisten Sitzungen oeffnen ihn nie).
    // _ensurePartial wirft nicht, sondern liefert false (Fetch fehlgeschlagen):
    // dann kein Flag ohne Markup — der Knopf wirkte sonst tot.
    if (!await this._ensurePartial('komplett-scope')) {
      this.komplettScopeLoading = false;
      this.setStatus(this.t('app.komplettScopeLoadError'), false, 6000);
      return;
    }
    this.komplettScopeOpen = true;
    const bookId = this.$store.nav.selectedBookId;
    // Indikation parallel — sie liest das ganze Buch und darf die Schalter nicht aufhalten.
    this._loadKomplettDelta(bookId);
    try {
      // Vorbelegung ist der zuletzt GESTARTETE Umfang (serverseitig, pro Buch + User).
      const { scope } = await fetchJson(`/jobs/komplett-scope/${bookId}`);
      // Buchwechsel während des Fetches: die Antwort gehört dann zum alten Buch.
      if (this.$store.nav.selectedBookId !== bookId) return;
      this.komplettScope = normalizeKomplettScope(scope);
    } catch (e) {
      console.error('[komplettScope]', e);
      // Ohne Vorbelegung der vollständige Lauf — er lässt nichts aus.
      this.komplettScope = normalizeKomplettScope(null);
    } finally {
      this.komplettScopeLoading = false;
    }
  },

  async _loadKomplettDelta(bookId) {
    this.komplettDelta = null;
    this.komplettDeltaState = 'loading';
    try {
      const delta = await fetchJson(`/jobs/komplett-delta/${bookId}`);
      if (this.$store.nav.selectedBookId !== bookId) return;
      this.komplettDelta = delta;
      this.komplettDeltaState = 'ready';
    } catch (e) {
      console.error('[komplettDelta]', e);
      if (this.$store.nav.selectedBookId === bookId) this.komplettDeltaState = 'error';
    }
  },

  komplettDeltaLevel() { return this.komplettDelta?.verdict?.level || null; },

  komplettDeltaLastRunText() {
    const run = this.komplettDelta?.lastRun;
    if (!run) return '';
    const when = formatLastRun(run.endedAt, (k, p) => this.t(k, p), this.$store.shell.uiLocale);
    // Kosten nur für Admins; Autor:innen sehen keine Preise.
    if (this.$store.session.currentUser?.isAdmin && run.usd != null && run.usd > 0) {
      return this.t(run.delta ? 'komplett.delta.lastRunDeltaCost' : 'komplett.delta.lastRunCost', { when, usd: run.usd.toFixed(2) });
    }
    return this.t(run.delta ? 'komplett.delta.lastRunDelta' : 'komplett.delta.lastRun', { when });
  },

  // Prognose des Extraktions-Caches (routes/jobs/komplett/extract-plan.js): wie viel
  // Text der Lauf neu lesen müsste. Bewusst ohne Preis — die Zeit- und Umfangsangabe
  // reicht für die Entscheidung. «Neu erstellen» leert den Cache, dann zählt alles.
  komplettExtractText() {
    const x = this.komplettDelta?.extract;
    // Die Prognose gilt dem Lauf über das ganze Buch.
    if (!x || !x.total || this.komplettIsDeltaMode()) return '';
    if (x.mode === 'single') {
      if (this.komplettScopeForce || !x.cached) return this.t('komplett.delta.extractSingleFresh');
      return this.t('komplett.delta.extractSingleCached');
    }
    if (this.komplettScopeForce) return this.tn('komplett.delta.extractAll', x.total);
    const fresh = x.total - x.cached;
    if (fresh === 0) return this.t('komplett.delta.extractNone');
    if (fresh === x.total) return this.tn('komplett.delta.extractAll', x.total);
    return this.tn('komplett.delta.extractPartial', fresh);
  },

  komplettExtractVersionChanged() {
    const x = this.komplettDelta?.extract;
    return !!(x && x.versionChanged && !this.komplettScopeForce && !this.komplettIsDeltaMode());
  },

  komplettDeltaChangedText() {
    const d = this.komplettDelta;
    if (!d?.changedChars) return '';
    const ratio = d.totalChars > 0 ? (d.changedChars / d.totalChars) * 100 : 100;
    return this.t('komplett.delta.changed', { pct: this._komplettPct(ratio), pages: d.changedPages, chapters: d.chapterCount });
  },

  _komplettPct(ratio) {
    return new Intl.NumberFormat(localeTag(this.$store.shell.uiLocale), {
      maximumFractionDigits: ratio < 10 ? 1 : 0,
    }).format(Math.min(ratio, 100));
  },

  // ── Ganzes Buch oder nur Änderungen ────────────────────────────────────────
  // Der Delta-Lauf braucht die Cloud-Klasse, einen früheren Lauf und etwas zu tun:
  // geänderte Abschnitte oder einen Zeitstrahl, der nicht zu den Ereignissen passt.
  // Lokal fehlt die Auswahl ganz; sonst bleibt sie sichtbar und der Text nennt den Grund.
  komplettDeltaOffered() { return this.$store.config.effectiveProviderClass === 'cloud'; },

  komplettDeltaPossible() {
    const x = this.komplettDelta?.textstand;
    return this.komplettDeltaState === 'ready' && !!x && (x.changed + x.removed > 0 || !!x.zeitstrahlOffen);
  },

  komplettIsDeltaMode() {
    return this.komplettRun.mode === 'delta' && this.komplettDeltaOffered() && this.komplettDeltaPossible();
  },

  komplettModeOptions() {
    return [
      { value: 'full', label: this.t('komplett.mode.full') },
      { value: 'delta', label: this.t('komplett.mode.delta'), disabled: !this.komplettDeltaPossible() },
    ];
  },

  // Zeilen unter der Auswahl: Umfang, Unsicherheit, Empfehlung.
  komplettModeNotes() {
    if (this.komplettDeltaState !== 'ready') return [];
    const x = this.komplettDelta?.textstand;
    if (!x) return [this.t('komplett.mode.never')];
    // Mit einem gelöschten Abschnitt verliert ein Eintrag seinen Bezug: «Nur Änderungen»
    // liest ihn nicht mehr und kann ihn darum auch nicht entfernen.
    const geloescht = x.geloescht ? [this.t('komplett.mode.deleted', { n: x.geloescht })] : [];
    if (!this.komplettDeltaPossible()) return [this.t('komplett.mode.nothing'), ...geloescht];
    const notes = [this.t('komplett.mode.count', { n: x.changed, total: x.total, pct: this._komplettPct(x.ratio * 100) })];
    if (x.removed) notes.push(this.t('komplett.mode.removed', { n: x.removed }));
    notes.push(...geloescht);
    if (x.zeitstrahlOffen) notes.push(this.t('komplett.mode.timelineOpen'));
    if (!x.sicher) notes.push(this.t('komplett.mode.unsure'));
    if (x.driftRatio >= DELTA_FULL_RUN_RATIO) notes.push(this.t('komplett.mode.fullAdvised', { pct: this._komplettPct(x.driftRatio * 100) }));
    if (this.komplettIsDeltaMode()) notes.push(this.t('komplett.mode.deltaHint'));
    return notes;
  },

  komplettDeltaSteps() { return DELTA_STEPS; },

  komplettStartDisabled() {
    if (this.komplettScopeLoading) return true;
    return !this.komplettIsDeltaMode() && this.komplettScopeCount().on === 0;
  },

  komplettStartLabel() {
    if (this.komplettIsDeltaMode()) return this.t('komplett.mode.startDelta');
    if (this.komplettScopeIsFull()) return this.t('komplett.scope.startAll');
    const { on, total } = this.komplettScopeCount();
    return this.t('komplett.scope.startPartial', { on, total });
  },

  // Schritte, die dem User angeboten werden. Die Cloud-Klasse ist dieselbe Bedingung,
  // unter der `/config` die Karten ausblendet und der Job die Phase überspringt —
  // ein Schalter für etwas, das ohnehin nicht läuft, wäre eine Falschaussage.
  komplettScopeSteps(group) {
    const cloud = this.$store.config.effectiveProviderClass === 'cloud';
    return KOMPLETT_STEPS.filter(s => s.group === group && (cloud || !s.cloudOnly));
  },

  komplettCoreSteps() { return KOMPLETT_CORE_STEPS; },

  // Wie viele Schritte laufen — Beschriftung des Start-Knopfs. Zählt nur, was
  // überhaupt angeboten wird (ein lokaler Provider hat keine Urteils-Phasen).
  komplettScopeCount() {
    const offered = [...this.komplettScopeSteps('katalog'), ...this.komplettScopeSteps('pruefung')];
    return { on: offered.filter(s => this.komplettScope[s.key]).length, total: offered.length };
  },

  komplettScopeIsFull() { return isFullKomplettScope(this.komplettScope); },

  // Voreinstellungen. «Nur Katalog» ist der häufige Fall nach einer Kapitel-Änderung:
  // Entitäten auffrischen, die teuren Urteils-Phasen später oder gar nicht.
  setKomplettScopePreset(preset) {
    const next = {};
    for (const s of KOMPLETT_STEPS) next[s.key] = preset === 'all' ? true : s.group === 'katalog';
    this.komplettScope = next;
  },

  async startKomplettRun() {
    const isDelta = this.komplettIsDeltaMode();
    this.komplettScopeOpen = false;
    if (!this.$store.nav.selectedBookId || this.$store.jobs.alleAktualisierenLoading) return;
    this.$store.jobs.alleAktualisierenLoading = true;
    this.$store.jobs.alleAktualisierenProgress = 0;
    this.$store.jobs.alleAktualisierenTokIn = 0;
    this.$store.jobs.alleAktualisierenTokOut = 0;
    this.$store.jobs.alleAktualisierenTps = null;
    this.$store.jobs.alleAktualisierenPassMode = null;
    this.$store.jobs.alleAktualisierenWarnings = [];
    this.$store.jobs.alleAktualisierenCoverage = null;
    this.$store.jobs.alleAktualisierenCost = null;
    this.$store.jobs.alleAktualisierenIsDelta = isDelta;
    this.$store.jobs.alleAktualisierenDeltaResult = null;
    this.showKomplettStatus = true;
    const bookId = this.$store.nav.selectedBookId;
    const bookName = this.selectedBookName;
    const scope = Object.fromEntries(KOMPLETT_STEP_KEYS.map(k => [k, this.komplettScope[k] !== false]));
    this.$store.jobs.alleAktualisierenScope = isDelta ? null : scope;
    const type = isDelta ? 'komplett-delta' : 'komplett-analyse';
    try {
      this.$store.jobs.alleAktualisierenStatus = this.t(isDelta ? 'komplett.deltaStarted' : 'komplett.started');
      const { jobId } = await fetchJson(`/jobs/${type}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          book_id: parseInt(bookId), book_name: bookName,
          // Lauf-Umfang: der Server normalisiert nach, wir schicken nur die bekannten
          // Schlüssel. Er wird zugleich als Vorbelegung des nächsten Laufs gespeichert.
          ...(isDelta
            ? { scope: normalizeDeltaScope(this.komplettRun.deltaScope) }
            : { scope, force: !!this.komplettScopeForce }),
        }),
      });
      // Sofort-Refresh des Footer-Polls, sonst sieht die Job-Queue-Bar den Job
      // erst nach bis zu 5 s und driftet so lange gegen die 2-s-Karten-Bar.
      window.dispatchEvent(new CustomEvent(EVT.JOB_ENQUEUED, { detail: { type, jobId } }));
      // Inzwischen anderes Buch: dessen Panel ist leer, den Lauf nimmt checkPendingJobs beim Zurückwechseln auf.
      if (isSelectedBook(bookId)) this._startKomplettPoll(jobId, bookId);
    } catch (e) {
      console.error('[startKomplettRun]', e);
      if (!isSelectedBook(bookId)) return;
      // Server-Fehler (z. B. 409 KOMPLETT_STEP_JOB_RUNNING) über ihren error_code übersetzen.
      this.$store.jobs.alleAktualisierenStatus = `${this.t('common.errorColon')}${tFetchError(e)}`;
      this.$store.jobs.alleAktualisierenLoading = false;
    }
  },

  _startKomplettPoll(jobId, bookId) {
    this._startPoll({
      timerProp: '_komplettPollTimer',
      progressProp: 'alleAktualisierenProgress',
      progressTarget: this.$store.jobs,
      jobId,
      lsKey: null,
      onProgress: (job) => {
        if (job.statusText) this.$store.jobs.alleAktualisierenStatus = this.t(job.statusText, job.statusParams);
        if (job.tokensIn != null) this.$store.jobs.alleAktualisierenTokIn = job.tokensIn;
        if (job.tokensOut != null) this.$store.jobs.alleAktualisierenTokOut = job.tokensOut;
        if (job.tokensPerSec != null) this.$store.jobs.alleAktualisierenTps = job.tokensPerSec;
        if (job.passMode) this.$store.jobs.alleAktualisierenPassMode = job.passMode;
        if (job.komplettScope) this.$store.jobs.alleAktualisierenScope = job.komplettScope;
      },
      onNotFound: () => {
        this.$store.jobs.alleAktualisierenLoading = false;
        this._reloadAfterDelta(bookId);
        this.$store.jobs.alleAktualisierenStatus = this.t('komplett.interrupted');
      },
      onError: (job) => {
        this.$store.jobs.alleAktualisierenLoading = false;
        this._reloadAfterDelta(bookId);
        // Abbruch ist kein Fehlschlag: neutrale Statuszeile.
        if (isCancelledJob(job)) { this.$store.jobs.alleAktualisierenStatus = this.t('job.cancelled'); return; }
        this.$store.jobs.alleAktualisierenStatus = `${this.t('common.errorColon')}${job.error ? this.t(job.error, job.errorParams) : this.t('app.jobFailed')}`;
      },
      onDone: async (job) => {
        // Non-critical-Degradierungen (Soziogramm/P3b/Kontinuität) persistent im
        // Status-Panel zeigen – sonst ununterscheidbar von „alles ok".
        this.$store.jobs.alleAktualisierenWarnings = Array.isArray(job?.result?.warnings) ? job.result.warnings : [];
        // Coverage-Self-Audit (F2): Recall-Score der Stichprobe im Status-Panel zeigen.
        this.$store.jobs.alleAktualisierenCoverage = job?.result?.coverage || null;
        // Kosten pro Call-Klasse: neben dem Coverage-Score, damit „billiger geworden"
        // und „schlechterer Recall" im selben Blick vergleichbar sind.
        this.$store.jobs.alleAktualisierenCost = job?.result?.costByPhase || null;
        this.$store.jobs.alleAktualisierenDeltaResult = job?.result?.delta || null;
        // Die Prüfung (Kontinuität, Erzählprofil) hat die Analyse als eigene Jobs
        // eingereiht — die Footer-Queue sofort nachladen, damit sie sichtbar sind.
        const pruefJobs = job?.result?.pruefJobs || {};
        for (const [type, pJobId] of Object.entries(pruefJobs)) {
          window.dispatchEvent(new CustomEvent(EVT.JOB_ENQUEUED, { detail: { type, jobId: pJobId } }));
        }
        try {
          // _loadKontinuitaetHistory lebt auf kontinuitaetCard (nicht im Root) —
          // Card per card:refresh-Event reloaden lassen (Lifecycle hört darauf).
          window.dispatchEvent(new CustomEvent(EVT.CARD_REFRESH, { detail: { name: 'kontinuitaet' } }));
          await this._reloadKatalog(bookId);
        } finally {
          // Loading-Flag MUSS auch dann zurück, wenn ein Sibling-Reload wirft —
          // sonst bleibt Button-Ring + Status-Panel auf "running" hängen. Nach einem
          // Buchwechsel gehört beides schon dem Lauf des neuen Buchs.
          if (isSelectedBook(bookId)) {
            this.$store.jobs.alleAktualisierenLoading = false;
            const doneMsg = Object.keys(pruefJobs).length
              ? this.t('komplett.pruefungEingereiht')
              : this.t(job?.result?.empty && this.$store.jobs.alleAktualisierenIsDelta ? 'komplett.deltaNothing' : 'common.finished');
            this.$store.jobs.alleAktualisierenStatus = doneMsg;
            clearStatusAfter(this.$store.jobs, 'alleAktualisierenStatus', doneMsg, 4000);
          }
        }
      },
    });
  },

  _reloadKatalog(bookId) {
    return Promise.all([
      this.loadFiguren(bookId),
      this.loadOrte(bookId),
      this.loadSzenen(bookId),
      this.loadSongs(bookId),
      this.loadLastKomplettRun(bookId),
      this._reloadZeitstrahl(),
    ]);
  },

  // Der Delta-Lauf speichert Block für Block: auch nach Abbruch oder Fehler kann der
  // Katalog schon ein anderer sein als der angezeigte.
  async _reloadAfterDelta(bookId) {
    if (!this.$store.jobs.alleAktualisierenIsDelta) return;
    try { await this._reloadKatalog(bookId); }
    catch (e) { console.error('[_reloadAfterDelta]', e); }
  },

  async _loadAnalysisStand(bookId, signal) {
    try {
      const { stand } = await fetchJson(`/figures/analysis-stand/${bookId}`, { signal });
      if (isSelectedBook(bookId)) this.$store.jobs.analysisStand = stand || {};
    } catch (e) {
      // 403: Lektor und Leser haben die Katalog-Karten nicht.
      if (e?.name !== 'AbortError' && e?.status !== 403) console.error('[_loadAnalysisStand]', e);
    }
  },

  /** Letzter Lauf (Kopfzeile, Indikation) und Stand je Bereich (Karten). */
  async loadLastKomplettRun(bookId, { signal } = {}) {
    if (!bookId) return;
    await Promise.all([this._loadLastRun(bookId, signal), this._loadAnalysisStand(bookId, signal)]);
  },

  async _loadLastRun(bookId, signal) {
    try {
      const { lastRun } = await fetchJson(`/jobs/last-run?type=${KATALOG_JOB_TYPES.join(',')}&book_id=${bookId}`, { signal });
      if (!isSelectedBook(bookId)) return;
      this.$store.jobs.alleAktualisierenLastRun = lastRun ? formatLastRun(lastRun, (k, p) => this.t(k, p), this.$store.shell.uiLocale) : null;
      this.$store.jobs.alleAktualisierenLastRunAt = lastRun || null;
    } catch (e) {
      if (e?.name === 'AbortError') return;
      console.error('[_loadLastRun]', e);
      if (!isSelectedBook(bookId)) return;
      this.$store.jobs.alleAktualisierenLastRun = null;
      this.$store.jobs.alleAktualisierenLastRunAt = null;
    }
  },

  // Phasen und ihre Grenzen: KOMPLETT_PHASES (komplett-scope.js) — der Job meldet
  // dieselben Werte über PHASE_END, hier wird nur abgelesen.
  // Im Single-Pass faellt Phase 3b weg (Server setzt passMode='single'). Eine Phase,
  // deren Schritte alle abgewaehlt sind, faellt WEG statt als erledigt abgehakt zu
  // werden — die Bar rueckt ueber den Bereich hinweg vor, und ein Haken waere eine
  // Falschaussage ueber eine Phase, die gar nicht lief. Massgeblich ist der Umfang
  // des Laufs (Store), nicht der Dialog: der ist nach einem Neuladen zurueckgesetzt.
  // «Aktiv» nur, solange ein Lauf laeuft — sonst stuende nach einem Neuladen
  // (Fortschritt 0, nur der letzte Lauf bekannt) die erste Phase als laufend da.
  _komplettPhasen() {
    const jobs = this.$store.jobs;
    const p = jobs.alleAktualisierenProgress;
    const scope = jobs.alleAktualisierenScope || {};
    const inScope = (ph) => !ph.scope || ph.scope.some(k => scope[k] !== false);
    const phases = jobs.alleAktualisierenIsDelta ? KOMPLETT_DELTA_PHASES : KOMPLETT_PHASES;
    const visible = phases.filter(ph =>
      !(ph.onlyMulti && jobs.alleAktualisierenPassMode === 'single') && inScope(ph));
    return visible.map((ph, i) => {
      const done = p >= ph.end;
      const prevEnd = i === 0 ? 0 : visible[i - 1].end;
      const active = jobs.alleAktualisierenLoading && !done && p >= prevEnd;
      return { key: ph.key, label: this.t('phase.' + ph.key), done, active };
    });
  },
};
