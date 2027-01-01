import { claimNav, openOrClaim, watchNav } from './nav-intent.js';
import { fmtTok, fetchJson } from '../utils.js';
import { startPoll as _startPollFn, runningJobStatus as _runningJobStatusFn } from '../cards/job-helpers.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { EXCLUSIVE_CARDS } from '../cards/feature-registry.js';
import { EVT } from '../events.js';
import { noteServerOk, onReconnect } from './boot/reachability.js';
import { startEventStream, jobStreamOpen, onJobQueueStream } from '../event-stream.js';
import { lsGet, lsRemove } from '../safe-storage.js';
import { openCardWith, CARD_REQUEST } from '../cards/card-request.js';
import { jobErrorText } from '../i18n.js';
import { JOB_TYPE_LABELS } from '../job-type-labels.js';
import { KATALOG_JOB_TYPES } from '../komplett-scope.js';
import { KONTINUITAET_JOB_TYPES, TEXT_JOB_TYPES } from '../cards/job-refresh-types.js';

// Bei offenem Job-Stream kommt die Queue-Liste per Push; der 5-s-Poll läuft
// dann nur noch jeden n-ten Tick als Sicherheitsnetz (alle 30 s).
const QUEUE_STREAM_SAFETY_TICKS = 6;

// Job-Typ → EXCLUSIVE_CARDS-Key: Klick auf die Job-Pill im Footer springt zur
// Karte, die den Output des Jobs anzeigt. Nur Typen mit sinnvollem Karten-Ziel.
// Page-scopte (check, chat) und id-tragende Typen (chapter-review, werkstatt-*,
// batch-check) laufen über Sonderfälle in navigateToJob. Bewusst NICHT gelistet
// (kein UI-Ziel): book-import, synonym, blog-*/hubspot-* (Sync), chat-embed-index.
const JOB_NAV_CARD = {
  'review':            'bookReview',
  'komplett-analyse':  'figures',
  'komplett-delta':    'figures',
  'faktencheck':       'kontinuitaet',
  'erzaehlprofil':     'erzaehlprofil',
  'kontinuitaet':      'kontinuitaet',
  'redundancy':        'buchlandkarte',
  'embed-index':       'buchlandkarte',
  'stilprofil':        'stil',
  'autorenprofil':     'autorenprofil',
  'motif-brainstorm':  'motiv',
  'motif-scan':        'motiv',
  'geocode-resolve':   'orte',
  'plot-brainstorm':   'plot',
  'plot-consistency':  'plot',
  'plot-abgleich':     'plot',
  'plot-chat':         'plot',
  'ideen-chat':        'ideenBoard',
  'book-chat':         'bookChat',
  'research-chat':     'recherche',
  'research-link':     'recherche',
  'research-link-check': 'recherche',
  'research-crosscheck': 'recherche',
  'source-detect':     'sources',
  'rueckblick':        'tagebuchRueckblick',
  'finetune-export':   'finetuneExport',
  'pdf-export':        'pdfExport',
  'epub-export':       'epubExport',
  'docx-export':       'docxExport',
  'folder-import':     'folderImport',
  'manuscript-import': 'folderImport',
  'beat-anchor':       'plot',
  'book-map':          'buchlandkarte',
  'book-map-label':    'buchlandkarte',
  'figur-alter':       'figures',
  'schulweg-vorschlag': 'figures',
  'stationen-vorschlag': 'figures',
  'figur-anchor':      'figurWerkstatt',
  'headline-variants': 'titelwerkstatt',
  'interview-transcribe': 'recherche',
  'lexicon-scan':      'wortschatz',
  'motif-consistency': 'motiv',
  'source-pdf-draft':  'sources',
  'source-embed-index': 'sources',
  'struktur-check':    'struktur',
  'expose':            'bookSettings',
  'kontinuitaet-recheck': 'kontinuitaet',
  'figuren-naehe':     'figures',
  'submission-package': 'submissions',
  'cover-letter':      'submissions',
  'ideen-auto-check':  'ideenBoard',
};

// Job-Typen, deren Zielkarte Tabs hat: Root-Feld → Tab, vor dem Sprung gesetzt.
const JOB_NAV_TAB = {
  'redundancy':  ['buchlandkarteTab', 'redundanz'],
  'embed-index': ['buchlandkarteTab', 'redundanz'],
  'book-map':       ['buchlandkarteTab', 'map'],
  'book-map-label': ['buchlandkarteTab', 'map'],
};

// Job-Typen, deren Zielkarte den Reiter selbst hält (Karten-State statt Root-
// Feld): Wunsch über cards/card-request.js, die Karte holt ihn beim Öffnen ab.
const JOB_NAV_CARD_REQUEST = {
  'expose':      [CARD_REQUEST.BOOK_SETTINGS_TAB, 'expose'],
  'figur-alter': [CARD_REQUEST.FIGUREN_TAB, 'alter'],
};

// Auto-Open für Reconnect-Pfade: nur wenn keine Hauptkarte/Editor offen ist.
// Verhindert, dass ein spät resolvender Reconnect den vom User geöffneten
// Editor oder eine andere Karte zerstört. Loading-State + Polling laufen
// trotzdem (Footer-Indikator zeigt Progress); User öffnet die Karte manuell.
function canAutoOpenCard(ctx) {
  if (ctx.showEditorCard) return false;
  return !EXCLUSIVE_CARDS.some(c => ctx[c.flag]);
}

// Generische Job-Infrastruktur: Polling, Wiederaufnahme nach Tab-Wechsel,
// Job-Queue-Sichtbarkeit. Von jedem Feature-Modul via `this.` referenziert.
export const appJobsCoreMethods = {
  // Root-Wrapper: delegiert an die pure Helper (cards/job-helpers.js). Karten
  // können die Funktionen auch direkt nutzen.
  _startPoll(config) {
    return _startPollFn(this, config);
  },

  _fmtTok(n) { return fmtTok(n || 0); },

  _runningJobStatus(statusText, tokIn, tokOut, maxTokOut, progress, tokPerSec, statusParams) {
    return _runningJobStatusFn(
      (k, p) => this.t(k, p),
      statusText, tokIn, tokOut, maxTokOut, progress, tokPerSec, statusParams,
    );
  },

  // Diff zwischen letztem und neuem `/jobs/queue`-Snapshot: jeder Job, der
  // verschwindet, ist done/error/cancelled. Final-Status nachladen + globales
  // `job:finished`-Event dispatchen → Konsumenten räumen Sidebar/History auch
  // dann auf, wenn kein per-Job-Poller (mehr) läuft (Reload, anderer Tab,
  // anderes Buch). Idempotent gegenüber per-Card-Pollern, die ggf. parallel
  // dasselbe `onDone` ausführen.
  _detectFinishedJobs(items) {
    const newMap = new Map(items.map(j => [j.id, { type: j.type, dedupId: j.dedupId, bookId: j.bookId }]));
    for (const [prevId, meta] of this._jobQueueIdsLastSeen) {
      if (!newMap.has(prevId)) this._fireJobFinished(prevId, meta);
    }
    this._jobQueueIdsLastSeen = newMap;
  },

  async _fireJobFinished(jobId, meta) {
    try {
      const resp = await fetch('/jobs/' + jobId);
      if (!resp.ok) return;
      const job = await resp.json();
      if (job.status !== 'done' && job.status !== 'error' && job.status !== 'cancelled') return;
      window.dispatchEvent(new CustomEvent(EVT.JOB_FINISHED, {
        detail: { type: meta.type, jobId, job, dedupId: meta.dedupId, bookId: meta.bookId },
      }));
    } catch { /* ignore */ }
  },

  // Root-Handler für `job:finished` — fängt die Reload-Lücke: User startet
  // Lektorat-Check auf Seite A, wechselt zu B, reloadet → A's per-Page-Poller
  // läuft nicht mehr, aber Server-Job geht durch. Disappearance-Detection
  // triggert hier markPageChecked, damit Sidebar live wird, ohne dass der User
  // die Quellseite wieder öffnen muss.
  _onJobFinished(detail) {
    if (!detail) return;
    const isCurrentBook = detail.bookId != null
      && String(detail.bookId) === String(this.$store.nav.selectedBookId);
    if (detail.type === 'check' && detail.job?.status === 'done') {
      const pageId = detail.dedupId;
      const r = detail.job.result || {};
      if (pageId != null && !r.empty) {
        const fehler = r.fehler || [];
        this.markPageChecked(pageId, { pending: fehler.length > 0 });
        if (this.currentPage?.id === pageId) this.loadPageHistory?.(pageId);
      }
      if (isCurrentBook) this.refreshPageAges?.();
    }
    // batch-check schreibt page_checks pro Seite serverseitig; eigener Per-Card-
    // Poller fehlt nach Reload/Buchwechsel/anderem Tab. Server-Map als SSoT nachladen.
    if (detail.type === 'batch-check' && detail.job?.status === 'done' && isCurrentBook) {
      this.refreshPageAges?.();
    }
    // komplett-analyse: der per-Buch-Poller (_startKomplettPoll.onDone) wird bei
    // Buchwechsel/Home/Reload abgerissen — dann ist er beim Job-Ende tot und die
    // obere Status-Leiste (komplett-status.html) bleibt auf „läuft" hängen, obwohl
    // die untere Queue über diese Disappearance-Detection korrekt aufräumt. Nur
    // greifen, wenn der Poller wirklich weg ist (`!_komplettPollTimer`) — sonst
    // erledigt onDone das reichere Reload und wir würden doppelt arbeiten.
    if (KATALOG_JOB_TYPES.includes(detail.type) && isCurrentBook && !this._komplettPollTimer) {
      this.$store.jobs.alleAktualisierenLoading = false;
      if (detail.job?.status === 'done') {
        this.$store.jobs.alleAktualisierenWarnings = Array.isArray(detail.job?.result?.warnings) ? detail.job.result.warnings : [];
        this.$store.jobs.alleAktualisierenCoverage = detail.job?.result?.coverage || null;
        this.$store.jobs.alleAktualisierenCost = detail.job?.result?.costByPhase || null;
        this.$store.jobs.alleAktualisierenDeltaResult = detail.job?.result?.delta || null;
      }
      this.loadLastKomplettRun?.(this.$store.nav.selectedBookId);
    }
    // Prüf-Jobs nach der Komplettanalyse (Kontinuität, Erzählprofil) laufen als eigene
    // Jobs ohne Per-Card-Poller, wenn die Analyse sie eingereiht hat: die Karte beim Ende
    // nachladen lassen, sonst zeigt sie bis zum nächsten Öffnen den alten Stand.
    if ((detail.type === 'kontinuitaet' || detail.type === 'erzaehlprofil')
        && detail.job?.status === 'done' && isCurrentBook) {
      window.dispatchEvent(new CustomEvent(EVT.CARD_REFRESH, { detail: { name: detail.type } }));
    }
    if (isCurrentBook && KONTINUITAET_JOB_TYPES.has(detail.type)) this.$store.kontinuitaet?.load();
    // Import: Verlauf und Import-Zähler sind neu, der Heute-Ring rechnet damit.
    if (isCurrentBook && TEXT_JOB_TYPES.has(detail.type)) this.loadDailyProgress?.(detail.bookId);
    this._maybeShowJobToast(detail);
    // Reichweitenmessung: ein Ereignis pro beendetem Job. Dieser Handler ist die
    // einzige Stelle, an der JEDER Job-Typ genau einmal vorbeikommt — die
    // Disappearance-Detection in _detectFinishedJobs ist die alleinige Quelle des
    // Events. Export (pdf/epub/docx/finetune), Import und KI-Laeufe brauchen
    // darum keinen eigenen Haken; `typ` unterscheidet sie.
    this.trackAnalytics?.('job:done', {
      typ: String(detail.type || 'unbekannt'),
      status: String(detail.job?.status || 'unbekannt'),
    });
  },

  // Job-Done-Toast. Whitelist langlaufender Job-Typen. Toast feuert auch dann,
  // wenn der User während des Jobs das Buch gewechselt hat oder die Karte
  // geschlossen war — Reload-/Buchwechsel-Lücken-Fix für komplett-analyse & Co.
  _maybeShowJobToast(detail) {
    if (!detail?.job) return;
    const job = detail.job;
    if (job.status === 'cancelled') return;
    const labels = {
      'komplett-analyse':      'toast.job.komplettAnalyse',
      'komplett-delta':        'toast.job.komplettDelta',
      'kontinuitaet':          'toast.job.kontinuitaet',
      'faktencheck':           'toast.job.faktencheck',
      'erzaehlprofil':         'toast.job.erzaehlprofil',
      'review':                'toast.job.review',
      'chapter-review':        'toast.job.kapitelReview',
      'check':                 'toast.job.check',
      'book-chat':             'toast.job.bookChat',
      'finetune-export':       'toast.job.finetuneExport',
      'pdf-export':            'toast.job.pdfExport',
      'docx-export':           'toast.job.docxExport',
      'batch-check':           'toast.job.batchCheck',
      'werkstatt-brainstorm':  'toast.job.werkstattBrainstorm',
      'werkstatt-consistency': 'toast.job.werkstattConsistency',
      'plot-brainstorm':       'toast.job.plotBrainstorm',
      'plot-consistency':      'toast.job.plotConsistency',
      'plot-abgleich':         'toast.job.plotAbgleich',
      'blog-import':           'toast.job.blogImport',
      'blog-pull':             'toast.job.blogPull',
      'blog-push':             'toast.job.blogPush',
      'blog-reconcile':        'toast.job.blogReconcile',
      'blog-repull':           'toast.job.blogRepull',
      'hubspot-import':        'toast.job.hubspotImport',
      'hubspot-images':        'toast.job.hubspotImages',
      'hubspot-pull':          'toast.job.hubspotPull',
      'hubspot-stats':         'toast.job.hubspotStats',
      'hubspot-state':         'toast.job.hubspotState',
      'hubspot-push':          'toast.job.hubspotPush',
      'hubspot-reconcile':     'toast.job.hubspotReconcile',
      'book-import':           'toast.job.bookImport',
      'epub-export':           'toast.job.epubExport',
      'geocode-resolve':       'toast.job.geocodeResolve',
    };
    // Dedup: derselbe Job kann über den per-Card-Poller UND den Queue-Diff
    // terminal werden — Toast trotzdem genau einmal.
    if (!this.$store.jobs._toastedJobIds) this.$store.jobs._toastedJobIds = new Set();
    const jobId = job.id ?? detail.jobId;
    if (jobId != null) {
      if (this.$store.jobs._toastedJobIds.has(jobId)) return;
      this.$store.jobs._toastedJobIds.add(jobId);
    }
    const labelKey = labels[detail.type] || (job.status !== 'done' ? JOB_TYPE_LABELS[detail.type] : null);
    const isError = job.status !== 'done';
    // Errors immer toasten — auch für Job-Typen ohne explizites Label
    // (z.B. synonyme, lektorat-single). Sonst landet AI_UNREACHABLE nur im Log.
    if (!labelKey && !isError) return;
    // Gelungener Job mit Teilverlust (z.B. Blog-Push ohne nicht hochladbare
    // Bilder): `result.toastWarnings: [{ key, params, n? }]` macht den Toast gelb.
    const warnings = !isError && Array.isArray(job.result?.toastWarnings) ? job.result.toastWarnings : [];
    const severity = isError ? 'err' : (warnings.length ? 'warn' : 'ok');
    const suffixKey = isError ? 'toast.job.failed' : 'toast.job.done';
    const label = labelKey ? this.t(labelKey) : (detail.type || this.t('toast.job.fallback'));
    const suffix = this.t(suffixKey);
    let message = `${label} ${suffix}`;
    if (isError && job.error) {
      const detailText = jobErrorText(job);
      if (detailText && detailText !== job.error) message += `: ${detailText}`;
      else if (job.error) message += `: ${job.error}`;
    }
    // `n` gesetzt → Zähl-Text über tn() (`<key>` + `<key>One`, docs/i18n.md).
    if (warnings.length) message += `: ${warnings.map(w => (w.n != null ? this.tn(w.key, w.n, w.params || {}) : this.t(w.key, w.params || {}))).join(' ')}`;
    this._showJobToast({ message, severity, jobType: detail.type, bookId: detail.bookId ?? null });
  },

  _showJobToast({ message, severity, jobType, bookId }) {
    if (this.$store.jobs._jobToastTimer) { clearTimeout(this.$store.jobs._jobToastTimer); this.$store.jobs._jobToastTimer = null; }
    this.$store.jobs.jobToast = { message, severity, jobType, bookId };
    const ttl = severity === 'ok' ? 4500 : 9000;
    this.$store.jobs._jobToastTimer = setTimeout(() => {
      this.$store.jobs.jobToast = null;
      this.$store.jobs._jobToastTimer = null;
    }, ttl);
  },

  _dismissJobToast() {
    if (this.$store.jobs._jobToastTimer) { clearTimeout(this.$store.jobs._jobToastTimer); this.$store.jobs._jobToastTimer = null; }
    this.$store.jobs.jobToast = null;
  },

  _startJobQueuePoll() {
    // Beide Fenster-Listener hängen am Root-AbortController (app-init.js#init
    // legt ihn vor diesem Aufruf an): destroy() bzw. ein Re-Init räumt sie ab,
    // statt bei jedem Init ein weiteres Paar zu stapeln.
    const signal = this._abortCtrl.signal;
    if (this.$store.jobs._jobQueueTimer) clearInterval(this.$store.jobs._jobQueueTimer);
    if (!this._jobQueueIdsLastSeen) this._jobQueueIdsLastSeen = new Map();
    this._jobQueueFailures = 0;
    const poll = () => this._pollJobQueue();
    let skipped = 0;
    const tick = () => {
      if (jobStreamOpen() && ++skipped < QUEUE_STREAM_SAFETY_TICKS) return;
      skipped = 0;
      poll();
    };
    poll();
    this.$store.jobs._jobQueueTimer = setInterval(tick, 5000);
    onJobQueueStream((items) => this._applyJobQueue(items));
    startEventStream();
    // Wakeup: Tab kommt aus Background. Counter resetten, sofort frisch pollen
    // (löscht den Banner, falls er fälschlich angezeigt wurde) und Polling
    // wieder starten, falls es nach 5 Fehlern eingestellt war.
    const resume = () => {
      this._jobQueueFailures = 0;
      if (!this.$store.jobs._jobQueueTimer) this.$store.jobs._jobQueueTimer = setInterval(tick, 5000);
      poll();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      resume();
    }, { signal });
    onReconnect(resume, { signal });
    // Sofort-Refresh: Feature-Module dispatchen `job:enqueued` nach POST,
    // damit der Footer den frischen Job nicht erst nach bis zu 5s sieht.
    window.addEventListener(EVT.JOB_ENQUEUED, () => poll(), { signal });
  },

  // Gemeinsamer Abnehmer für Poll-Antwort und Stream-Event `queue`.
  // Jede Übernahme zählt `_jobQueueApplyGen` hoch: eine Poll-Antwort, während
  // deren Flug der Stream schon einen neueren Stand gebracht hat, ist veraltet
  // und würde einen eben beendeten Job zurückholen — der nächste Snapshot
  // meldete ihn dann ein zweites Mal als fertig (JOB_FINISHED, Tracking,
  // CARD_REFRESH doppelt).
  _applyJobQueue(items) {
    this._jobQueueApplyGen = (this._jobQueueApplyGen || 0) + 1;
    this._detectFinishedJobs(items);
    this.$store.jobs.jobQueueItems = items;
    // Der nächste Lauf beginnt auf dem Handy wieder als eine Zeile.
    if (!items.length) this.$store.jobs.jobQueueOpen = false;
    this._jobQueueFailures = 0;
    // Poll und Stream laufen am SW vorbei, ihre Antwort kam sicher vom Server.
    noteServerOk();
  },

  async _pollJobQueue() {
    try {
      const gen = this._jobQueueApplyGen || 0;
      const items = await fetchJson('/jobs/queue');
      if ((this._jobQueueApplyGen || 0) !== gen) return; // Stream war schneller
      this._applyJobQueue(items);
    } catch (e) {
      // Ein Setzer schlägt fehl, wenn der Server down ist oder die Session
      // abgelaufen ist – kein Grund für dauerndes Poll-Spam. Den Offline-
      // Zustand meldet der Netzfehler selbst (fetch-guard → reachability.js).
      // Nach 5 Fehlern Polling aussetzen; Sichtbarkeit oder Rückkehr der
      // Verbindung (onReconnect in _startJobQueuePoll) startet es neu.
      console.error('[jobQueuePoll]', e);
      // Hintergrund-Tab: Browser friert nach einigen Minuten Connections ein,
      // erste Fetches beim Wakeup schlagen fehl. Solche Fails dürfen weder
      // zählen noch das Polling stoppen – sonst false-positive Offline-Banner
      // sobald der User zum Tab zurückkehrt.
      if (document.hidden) return;
      this._jobQueueFailures = (this._jobQueueFailures || 0) + 1;
      if (this._jobQueueFailures >= 5 && this.$store.jobs._jobQueueTimer) {
        clearInterval(this.$store.jobs._jobQueueTimer);
        this.$store.jobs._jobQueueTimer = null;
      }
    }
  },

  // true = Abbruch beim Server angekommen (404: Job schon weg), false = gescheitert
  // — x-job-progress gibt «Abbrechen» dann wieder frei.
  async cancelJob(jobId) {
    try {
      const res = await fetch('/jobs/' + jobId, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
      // Ein laufender Job endet erst an seiner nächsten Prüfstelle — bis dahin bleibt er
      // stehen, wie ihn auch der Server meldet (serialize.js#_liveStatus).
      this.$store.jobs.jobQueueItems = this.$store.jobs.jobQueueItems.flatMap(j => {
        if (j.id !== jobId) return [j];
        if (j.status !== 'running' || res.status === 404) return [];
        return [{ ...j, statusText: 'job.cancelling', statusParams: null, canCancel: false }];
      });
      return true;
    } catch (e) {
      console.error('[cancelJob]', e);
      this.setStatus(this.t('app.jobCancelFailed'), false, 4000);
      return false;
    }
  },

  async navigateToJob(job) {
    // Cross-Book-Klick: erst Buch wechseln, dann Ziel öffnen (app-navigation.js).
    const left = this.$store.nav.selectedBookId;
    if (job.bookId && !(await this._switchToBook(job.bookId))) return;
    const untouched = watchNav(this);
    await this._openJobTarget(job);
    // Kein Ziel (Abschnitt gelöscht, Job ohne Karte): nach einem Buchwechsel stünde
    // sonst nichts offen.
    if (untouched()) await this._maybeOpenBookOverview({ restoreLastPage: false });
    // Stand die Zielkarte schon offen, hat nichts die Adresse auf das neue Buch gesetzt.
    if (left !== this.$store.nav.selectedBookId) this._updateHash();
    // Buch-Lektorat: Fortschritt und Abbrechen stehen in der Seitenleiste.
    if (job.type === 'batch-check' && this.sidebarIsDrawer?.()) this._setSidebarDrawer(true);
  },

  async _openJobTarget(job) {
    // Seiten-Lektorat: springt zur betroffenen Seite (dedupId = page_id).
    if (job.type === 'check') {
      const pageId = job.dedupId ?? job.bookId;
      const page = this.$store.nav.pages.find(p => String(p.id) === String(pageId));
      if (page) await this.selectPage(page);
      return;
    }
    // Kapitel-Bewertung: braucht die Kapitel-ID (dedupId) als Root-State,
    // Hash-Router + Sidebar lesen kapitelReviewChapterId als SSoT.
    if (job.type === 'chapter-review') {
      if (job.dedupId != null) this.kapitelReviewChapterId = String(job.dedupId);
      if (!this.showKapitelReviewCard) await this.toggleKapitelReviewCard();
      else { claimNav(this); this._scrollToCardByKey?.('kapitelReview'); }
      return;
    }
    if (job.type === 'batch-check') return; // Seitenleiste, siehe navigateToJob
    // Figuren-Werkstatt: Draft (+ optional Knoten) selektieren.
    if (job.type === 'werkstatt-brainstorm' || job.type === 'werkstatt-consistency') {
      const dedup = String(job.dedupId ?? '');
      const [draftPart, knotenPart] = dedup.split('|');
      const draftId = parseInt(draftPart, 10);
      if (!draftId) return;
      await openOrClaim(this, 'showFigurWerkstattCard', () => this.toggleFigurWerkstattCard());
      window.dispatchEvent(new CustomEvent(EVT.FIGUR_WERKSTATT_SELECT, {
        detail: { draftId, knotenId: knotenPart || null },
      }));
      return;
    }
    // Abschnitts-Chat: der Job trägt nur die Session (dedupId) — deren Abschnitt
    // öffnen, dann den Chat daneben mit genau dieser Session.
    if (job.type === 'chat') {
      if (job.dedupId == null) return;
      let session;
      try { session = await fetchJson('/chat/session/' + job.dedupId); }
      catch (e) { console.error('[navigateToJob] chat session', e); return; }
      if (!session?.page_id) return;
      if (String(this.currentPage?.id) !== String(session.page_id)) {
        await this.gotoPageById(session.page_id);
        if (String(this.currentPage?.id) !== String(session.page_id)) return; // Wechsel abgelehnt
      }
      await openCardWith(CARD_REQUEST.PAGE_CHAT_SESSION, session.id,
        () => (this.showChatCard ? null : this.toggleChatCard()));
      return;
    }
    // Generisch: zur Karte springen, die den Job-Output anzeigt. Nur öffnen
    // (bereits offen → nur hinscrollen), nicht toggeln — ein Sprung darf die
    // Zielkarte nie zuklappen. cardKey referenziert EXCLUSIVE_CARDS (SSoT für
    // flag + toggle). Typen ohne UI-Ziel (book-import, synonym, blog-*/
    // hubspot-*) fehlen bewusst — dort gibt es nichts anzuspringen.
    const cardKey = JOB_NAV_CARD[job.type];
    if (!cardKey) return;
    const entry = EXCLUSIVE_CARDS.find(c => c.key === cardKey);
    if (!entry) return;
    const tab = JOB_NAV_TAB[job.type];
    if (tab) this[tab[0]] = tab[1];
    const open = async () => {
      if (this[entry.flag]) { claimNav(this); this._scrollToCardByKey?.(cardKey); }
      else if (this[entry.toggle]) return this[entry.toggle]();
    };
    const req = JOB_NAV_CARD_REQUEST[job.type];
    if (req) await openCardWith(req[0], req[1], open);
    else await open();
  },

  // Gemerkter Job unter `lsKey`: der Job, solange er wartet oder läuft, sonst null.
  // Der Schlüssel fällt nur, wenn der Server den Job für beendet oder unerreichbar
  // erklärt — Netzfehler und 5xx sagen nichts über ihn aus.
  async _probeStoredJob(lsKey, jobId) {
    try {
      const resp = await fetch('/jobs/' + jobId);
      if (resp.ok) {
        const job = await resp.json();
        if (job.status === 'queued' || job.status === 'running') return job;
      } else if (resp.status !== 404 && resp.status !== 403) return null;
    } catch { return null; }
    lsRemove(lsKey);
    return null;
  },

  // Prüft ob ein gespeicherter Job noch aktiv ist und reconnected ggf.
  // onRunning(job, jobId) wird aufgerufen wenn der Job wartet oder läuft.
  async _reconnectJob(lsKey, onRunning) {
    const jobId = lsGet(lsKey);
    if (!jobId) return;
    const job = await this._probeStoredJob(lsKey, jobId);
    if (job) await onRunning(job, jobId);
  },

  // Karte eines wiedergefundenen Laufs öffnen, wenn sonst nichts offen ist. Ihr
  // Markup lädt erst jetzt; ohne es bliebe die Fläche leer. Das Laden dauert:
  // danach nochmals prüfen, ob der User nicht schon woanders ist. Liefert false,
  // wenn inzwischen ein anderes Buch gewählt ist (Lauf nicht wiederaufnehmen).
  async _autoOpenCard(flag, bookId) {
    if (canAutoOpenCard(this)) {
      const { partial } = EXCLUSIVE_CARDS.find(c => c.flag === flag);
      const ready = !partial || await this._ensurePartial(partial);
      if (ready && canAutoOpenCard(this) && isSelectedBook(bookId)) this[flag] = true;
    }
    return isSelectedBook(bookId);
  },

  // Prüft beim Laden eines Buchs ob noch ein Job aus einer früheren Session
  // läuft (z.B. Tab versehentlich geschlossen während Analyse lief). Karten
  // lauschen auf `job:reconnect { type, jobId, job, extra? }` und stellen
  // ihren Loading/Progress/Status-State selbst her.
  // Jede Probe ist ein await: wechselt der User dazwischen das Buch, gehört die
  // Antwort dem alten und darf im neuen weder Karte noch Fortschritt setzen.
  async checkPendingJobs(bookId) {
    const reconnect = (lsKey, onRunning) => this._reconnectJob(lsKey, (job, jobId) => {
      if (isSelectedBook(bookId)) return onRunning(job, jobId);
    });
    await reconnect('lektorat_review_job_' + bookId, async (job, jobId) => {
      if (!(await this._autoOpenCard('showBookReviewCard', bookId))) return;
      window.dispatchEvent(new CustomEvent(EVT.JOB_RECONNECT, {
        detail: { type: 'review', jobId, job },
      }));
    });

    // Kapitel-Review: alle laufenden Jobs des Buchs reconnecten — die Card
    // hat per-Kapitel-Slot-State und akzeptiert N Reconnects. Probes parallel,
    // damit Tab-Reopen bei vielen Kapiteln nicht N serielle Roundtrips kostet.
    const chapterCandidates = [];
    for (const [index, item] of (this.$store.nav.tree || []).entries()) {
      if (item.type !== 'chapter' || item.solo) continue;
      const lsKey = `lektorat_chapter_review_job_${bookId}_${item.id}`;
      const jobIdLs = lsGet(lsKey);
      if (!jobIdLs) continue;
      chapterCandidates.push({ index, chapterId: item.id, lsKey, jobId: jobIdLs });
    }
    const chapterProbes = await Promise.all(chapterCandidates.map(async (c) => {
      const job = await this._probeStoredJob(c.lsKey, c.jobId);
      return job ? { ...c, job } : null;
    }));
    const winners = chapterProbes
      .filter(Boolean)
      .sort((a, b) => a.index - b.index);
    if (winners.length > 0 && isSelectedBook(bookId)) {
      if (!(await this._autoOpenCard('showKapitelReviewCard', bookId))) return;
      for (const w of winners) {
        window.dispatchEvent(new CustomEvent(EVT.JOB_RECONNECT, {
          detail: { type: 'kapitel-review', jobId: w.jobId, job: w.job, extra: { chapterId: w.chapterId } },
        }));
      }
    }

    await reconnect('lektorat_batchcheck_job_' + bookId, (job, jobId) => {
      this.batchLoading = true;
      this.batchProgress = job.progress || 0;
      this.batchStatus = this._runningJobStatus(job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut, job.progress, job.tokensPerSec, job.statusParams);
      this.startBatchPoll(jobId);
    });

    // Quellen-Erkennung: ein Buch-Lauf dauert Minuten und kostet Token — ein
    // versehentliches F5 darf ihn nicht ins Leere laufen lassen. Die Karte
    // hängt sich wieder ans Polling und bekommt am Ende das Ergebnis.
    await reconnect('lektorat_source_detect_job_' + bookId, async (job, jobId) => {
      if (!(await this._autoOpenCard('showSourcesCard', bookId))) return;
      window.dispatchEvent(new CustomEvent(EVT.JOB_RECONNECT, {
        detail: { type: 'source-detect', jobId, job },
      }));
    });

    // Prüfen ob ein Voll- oder Delta-Lauf auf dem Server noch läuft (z.B. Tab geschlossen)
    for (const type of KATALOG_JOB_TYPES) {
      if (this.$store.jobs.alleAktualisierenLoading) break;
      try {
        const active = await fetchJson(`/jobs/active?type=${type}&book_id=${bookId}`);
        if (!isSelectedBook(bookId)) return;
        const { jobId, status, progress, statusText, statusParams } = active;
        if (jobId && (status === 'running' || status === 'queued')) {
          this.$store.jobs.alleAktualisierenLoading = true;
          this.$store.jobs.alleAktualisierenProgress = progress || 0;
          this.$store.jobs.alleAktualisierenTokIn = active.tokensIn || 0;
          this.$store.jobs.alleAktualisierenTokOut = active.tokensOut || 0;
          this.$store.jobs.alleAktualisierenTps = active.tokensPerSec ?? null;
          this.$store.jobs.alleAktualisierenPassMode = active.passMode ?? null;
          this.$store.jobs.alleAktualisierenScope = active.komplettScope ?? null;
          this.$store.jobs.alleAktualisierenIsDelta = type === 'komplett-delta';
          this.$store.jobs.alleAktualisierenStatus = statusText ? this.t(statusText, statusParams) : this.t('komplett.running');
          this.showKomplettStatus = true;
          this._startKomplettPoll(jobId, bookId);
        }
      } catch { /* ignore — kein aktiver Komplett-Job oder offline */ }
    }
  },
};
