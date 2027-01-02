// Quellen-Erkennung im Quellenverzeichnis: startet den Job `source-detect`,
// zeigt die Funde als Vorschlagsliste und uebernimmt sie einzeln in die
// Bibliothek. Wird in Alpine.data('sourcesCard') gespreadet
// (public/js/cards/sources-card.js).
//
// VORSCHLAGEND, NICHT SCHREIBEND — in zwei Richtungen: der Job fasst den
// Buchtext nicht an (er setzt insbesondere keine Quellen-Marker, das bleibt die
// Sache des Autors im Editor), und ein Fund wird erst zur Quelle, wenn der
// Autor ihn uebernimmt. Bis dahin lebt er nur im Job-Ergebnis.
//
// Der Job liefert zu jedem Fund `verified` (im Register bestaetigt) und
// `existing_source_id` (steht schon in der Bibliothek). Beides ist Anzeige, kein
// Filter: auch ein unbestaetigter Fund ist uebernehmbar, er ist nur mit Vorsicht
// zu geniessen.
//
// Ein Lauf ueberlebt den Reload: der Job historisiert ihn (source_detect_runs),
// die Liste unter dem Panel oeffnet ihn wieder. Der Bibliotheks-Status kommt
// dabei frisch vom Server — seit dem Lauf kann uebernommen, geloescht oder
// zugeordnet worden sein.

import { fetchJson, sendJson, fmtDateTime } from '../utils.js';
import { tFetchError, jobErrorText } from '../i18n.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { startPoll, isCancelledJob } from '../cards/job-helpers.js';
import { draftToPayload, draftFromSource } from './fields.js';
import { lsSet } from '../safe-storage.js';
import { afterUnsaved } from '../unsaved.js';
import { dedupeByWork, workIdentityKey } from './work-identity.js';
import { isChapterItem } from '../book/tree/chapter-items.js';

// Reconnect-Anker: ueberlebt den Reload, damit ein laufender Buch-Lauf nach
// F5 weiterverfolgt wird (app-jobs-core.js#checkPendingJobs liest denselben Key).
const DETECT_LS_KEY = bookId => `lektorat_source_detect_job_${bookId}`;

/** Job-Ergebnis von source-detect → Kopfzeile der Funde. */
export function detectMetaFromResult(r = {}) {
  return {
    verified: r?.verified || 0,
    lookupSkipped: r?.lookupSkipped || 0,
    scopeName: r?.scopeName || null,
    registerFailed: Number(r?.register_failed) || 0,
    registerUnavailable: !!r?.register_unavailable,
  };
}

export const sourcesDetectMethods = {
  // ── Panel ──────────────────────────────────────────────────────────────────
  toggleSourceDetect() {
    if (this.srcDetectOpen) { this.closeSourceDetect(); return; }
    // Nur der Import-Text geht beim Öffnen verloren; ein offenes Formular bleibt.
    if (this.srcImportText?.trim()) return afterUnsaved(() => this._openSourceDetect());
    this._openSourceDetect();
  },

  _openSourceDetect() {
    this.srcDetectOpen = true;
    this.closeSourcePicker();
    this.closeSourceExport();
    this.closeSourceImport();
    // Historie erst beim Aufklappen holen — die Karte oeffnet oft, ohne dass
    // die Erkennung ueberhaupt gebraucht wird.
    this.loadDetectRuns();
  },

  closeSourceDetect() {
    this.srcDetectOpen = false;
  },

  /** Kapitel-Auswahl fuer den Scope. Leerer Wert = ganzes Buch. Unterkapitel
   *  sind eingerueckt, aber einzeln waehlbar — der Job nimmt zu einem Kapitel
   *  ohnehin seine Unterkapitel mit. */
  srcDetectChapterOptions() {
    const tree = window.Alpine?.store('nav')?.tree || [];
    const out = [];
    const walk = (items, depth) => {
      for (const it of items) {
        if (!isChapterItem(it)) continue;
        out.push({ value: String(it.id), label: '— '.repeat(depth) + it.name });
        if (it.subchapters?.length) walk(it.subchapters, depth + 1);
      }
    };
    walk(tree, 0);
    return out;
  },

  // ── Lauf ───────────────────────────────────────────────────────────────────
  async runSourceDetect() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId || this.srcDetectRunning) return;
    this.srcDetectRunning = true;
    this.srcDetectError = '';
    this.srcDetectProgress = 0;
    this.srcDetectStatus = window.__app.t('sources.detect.starting');
    this.srcDetected = [];
    this.srcDetectMeta = null;
    try {
      const body = { book_id: bookId };
      if (this.srcDetectChapterId) body.chapter_id = Number(this.srcDetectChapterId);
      const { jobId } = await sendJson('/jobs/source-detect', 'POST', body);
      lsSet(DETECT_LS_KEY(bookId), jobId);
      if (!isSelectedBook(bookId)) return;
      this._pollSourceDetect(jobId);
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this._srcDetectIdle();
      this.srcDetectError = window.__app.t('sources.detect.error');
    }
  },

  /** Polling eines laufenden Laufs. Geteilt zwischen frischem Start und dem
   *  Reconnect nach einem Reload (app-jobs-core.js#checkPendingJobs). */
  _pollSourceDetect(jobId) {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    // Zweiter Riegel neben timerKeys (sources-card.js): ein Ergebnis gehoert
    // zum Buch, fuer das der Lauf gestartet wurde — nach einem Buchwechsel
    // landet es nicht in der Karte des neuen Buchs.
    const stale = () => !isSelectedBook(bookId);
    startPoll(this, {
      timerProp: '_srcDetectPollTimer',
      jobId,
      lsKey: DETECT_LS_KEY(bookId),
      progressProp: 'srcDetectProgress',
      onProgress: (job) => {
        if (stale()) return;
        this.srcDetectStatus = window.__app.t(job.statusText, job.statusParams);
      },
      onDone: (job) => {
        if (stale()) return;
        this._srcDetectIdle();
        this.srcDetected = Array.isArray(job.result?.vorschlaege) ? job.result.vorschlaege : [];
        this.srcDetectRan = true;
        this.srcDetectMeta = detectMetaFromResult(job.result);
        // Frischen Lauf sofort als ausgewaehlt markieren + Historie nachziehen.
        this.srcDetectRunId = job.result?.runId || null;
        this.loadDetectRuns();
      },
      onNotFound: () => {
        if (stale()) return;
        this._srcDetectIdle();
        this.srcDetectError = window.__app.t('sources.detect.interrupted');
      },
      onError: (job) => {
        if (stale()) return;
        this._srcDetectIdle();
        // Abgebrochen ist kein Fehler: neutrale Statuszeile.
        if (isCancelledJob(job)) { this.srcDetectStatus = window.__app.t('job.cancelled'); return; }
        this.srcDetectError = jobErrorText(job);
      },
    });
  },

  /** Reconnect nach Reload: Loading-State wiederherstellen und weiterpollen. */
  reconnectSourceDetect(job, jobId) {
    this.srcDetectOpen = true;
    this.srcDetectRunning = true;
    this.srcDetectProgress = job?.progress || 0;
    this.srcDetectError = '';
    this.srcDetectStatus = window.__app.t(job?.statusText || 'common.analysisRunning', job?.statusParams);
    this._pollSourceDetect(jobId);
  },

  _srcDetectIdle() {
    this.srcDetectRunning = false;
    this.srcDetectProgress = 0;
    this.srcDetectStatus = '';
  },

  // ── Funde ──────────────────────────────────────────────────────────────────
  /** Autoren-/Jahr-Zeile eines Fundes fuer die Kopfzeile der Karte. */
  detectedByline(v) {
    const persons = (v?.authors || [])
      .map(p => p.family || p.literal || '')
      .filter(Boolean);
    const names = persons.length > 3
      ? window.__app.t('sources.detect.bylineEtAl', { names: persons.slice(0, 3).join(', ') })
      : persons.join(', ');
    return [names, v?.year].filter(Boolean).join(', ');
  },

  /** Uebernehmbar ist alles, was noch nicht in der Bibliothek steht. Memoized
   *  ueber den `_memo`-Helper der Karte (sources/manage.js) — die Methode steht
   *  zweimal im Template derselben Zeile (Button-Label + `:disabled`). */
  detectedAdoptable() {
    return this._memo('detectAdoptable', [this.srcDetected],
      () => (this.srcDetected || []).filter(v => !v.existing_source_id));
  },

  /** Zahl der Werke, die «Alle übernehmen» anlegt — nach Werk-Identität
   *  zusammengefasst wie in adoptAllDetected, damit Knopf und Rückfrage
   *  dieselbe Zahl nennen. */
  detectedAdoptableWorks() {
    return this._memo('detectAdoptableWorks', [this.srcDetected],
      () => dedupeByWork(this.detectedAdoptable()).unique.length);
  },

  dismissDetected(v) {
    this.srcDetected = this.srcDetected.filter(x => x !== v);
  },

  gotoDetected(v) {
    if (v?.page_id == null) return;
    window.__app.gotoPageById(v.page_id, { snippet: v.erwaehnung || '' });
  },

  /** Das Werk liegt schon im Pool, aber in einer anderen Arbeit: nur die
   *  Bruecke fehlt. Zuordnen statt neu anlegen — ein zweiter Pool-Eintrag
   *  waere eine Dublette, die der Autor spaeter doppelt pflegen muesste. */
  async linkDetected(v) {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId || !v?.existing_source_id || v.existing_linked) return;
    this.sourcesBusy = true;
    this.srcDetectError = '';
    try {
      await sendJson(`/sources/${v.existing_source_id}/link`, 'POST', { book_id: bookId });
      this.dismissDetected(v);
      await this.loadSources();
      this._sourcesChanged();
      this._flashSourcesSaved();
    } catch (e) {
      this.srcDetectError = tFetchError(e);
    } finally {
      this.sourcesBusy = false;
    }
  },

  /** Fund → Quelle. Der Entwurf laeuft durch dieselbe Feld-Normalisierung wie
   *  das Formular (fields.js), damit hier kein zweiter Payload-Bauer entsteht. */
  async adoptDetected(v) {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId || !v || v.existing_source_id) return;
    this.sourcesBusy = true;
    this.srcDetectError = '';
    try {
      const created = await this._postDetected(v, bookId);
      this.dismissDetected(v);
      this._markSameWorkAdopted(v, created);
      await this.loadSources();
      this._sourcesChanged();
      this._flashSourcesSaved();
    } catch (e) {
      this.srcDetectError = tFetchError(e);
    } finally {
      this.sourcesBusy = false;
    }
  },

  /** Weitere Funde desselben Werks (work-identity.js) gelten nach der
   *  Uebernahme als erfasst — sonst legte ein zweiter Klick eine Dublette an. */
  _markSameWorkAdopted(v, created) {
    const key = workIdentityKey(v);
    if (!key || !created?.id) return;
    this.srcDetected = this.srcDetected.map(x => (workIdentityKey(x) === key
      ? { ...x, existing_source_id: created.id, existing_linked: true } : x));
  },

  /** Alle offenen Funde uebernehmen. Ein Fehler stoppt den Lauf NICHT — sonst
   *  bliebe bei einem kollidierenden Zitierschluessel der halbe Stapel liegen,
   *  ohne dass erkennbar waere, was durchging. Was scheitert, bleibt in der
   *  Liste stehen und wird am Ende gezaehlt. Dasselbe Werk zweimal gemeldet
   *  (mit und ohne Jahr) wird einmal angelegt: der Rest faellt als Dublette weg,
   *  nachdem sein erstes Exemplar durchging. */
  async adoptAllDetected() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    const offen = this.detectedAdoptable();
    if (!bookId || !offen.length || this.sourcesBusy) return;
    const { unique, duplicates } = dedupeByWork(offen);
    if (!await window.__app.appConfirm({
      message: window.__app.tn('sources.detect.confirmAdoptAll', unique.length),
    })) return;

    this.sourcesBusy = true;
    this.srcDetectError = '';
    let ok = 0;
    const failed = [];
    for (const v of unique) {
      try {
        await this._postDetected(v, bookId);
        ok++;
      } catch (e) {
        failed.push(v);
      }
    }
    // Eine Dublette bleibt nur stehen, wenn ihr Werk nicht angelegt wurde.
    const failedKeys = new Set(failed.map(workIdentityKey));
    for (const d of duplicates) if (failedKeys.has(workIdentityKey(d))) failed.push(d);
    this.srcDetected = this.srcDetected.filter(v => v.existing_source_id || failed.includes(v));
    this.sourcesBusy = false;
    if (failed.length) this.srcDetectError = window.__app.t('sources.detect.adoptPartial', { ok, failed: failed.length });
    await this.loadSources();
    this._sourcesChanged();
    if (ok) this._flashSourcesSaved();
  },

  async _postDetected(v, bookId) {
    const draft = draftFromSource({
      csl_type: v.csl_type,
      authors: v.authors || [],
      editors: [],
      title: v.title,
      container_title: v.container_title,
      publisher: v.publisher,
      place: v.place,
      year: v.year,
      issued_date: v.issued_date,
      edition: v.edition,
      volume: v.volume,
      issue: v.issue,
      pages: v.pages,
      doi: v.doi,
      isbn: v.isbn,
      issn: v.issn,
      url: v.url,
    });
    const payload = { ...draftToPayload(draft), book_id: bookId };
    return sendJson('/sources', 'POST', payload);
  },

  // ── Lauf-Historie ──────────────────────────────────────────────────────────
  // Ein Lauf kostet Minuten und Token; die Historie macht ihn wieder auffindbar,
  // nachdem der Tab zu war. Die Liste kommt ohne Fundliste (Kopfzeilen), das
  // Ergebnis erst beim Oeffnen.
  async loadDetectRuns() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId) { this.srcDetectRuns = []; return; }
    try {
      const rows = await fetchJson(`/jobs/source-detect/runs?book_id=${encodeURIComponent(bookId)}`);
      if (!isSelectedBook(bookId)) return;
      this.srcDetectRuns = Array.isArray(rows) ? rows : [];
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this.srcDetectRuns = [];
      console.error('[sources] Lauf-Historie fehlgeschlagen:', e);
    }
  },

  /** Toggle: Klick auf den offenen Lauf schliesst ihn, sonst laden. Waehrend
   *  eines laufenden Jobs gesperrt — sonst ueberschreibt der Lauf beim
   *  Fertigwerden die gerade geoeffnete Historie. */
  async openDetectRun(run) {
    if (!run || this.srcDetectRunning) return;
    if (this.srcDetectRunId === run.id) {
      this.srcDetected = [];
      this.srcDetectRunId = null;
      this.srcDetectMeta = null;
      return;
    }
    this.srcDetectError = '';
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    try {
      const detail = await fetchJson(`/jobs/source-detect/runs/${run.id}`);
      if (!isSelectedBook(bookId)) return;
      // Der Server hat den Bibliotheks-Status beim Lesen frisch gerechnet —
      // „schon erfasst" stimmt damit fuer JETZT, nicht fuer den Lauf-Zeitpunkt.
      this.srcDetected = detail?.result?.vorschlaege || [];
      this.srcDetectRunId = detail?.id || null;
      this.srcDetectRan = true;
      this.srcDetectMeta = {
        verified: detail?.verified_count || 0,
        lookupSkipped: 0,   // nur eine Eigenschaft des Laufs selbst, nicht des Wiederlesens
        registerFailed: 0,  // dito: Register-Ausfall gehoert zum Lauf
        registerUnavailable: false,
        scopeName: detail?.scope === 'chapter'
          ? (detail.scope_chapter_name || window.__app.t('sources.detect.chapterGone'))
          : null,
      };
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this.srcDetectError = window.__app.t('sources.detect.runLoadError');
    }
  },

  async deleteDetectRun(run) {
    if (!run?.id) return;
    if (!await window.__app.appConfirm({
      message: window.__app.t('sources.detect.confirmDeleteRun'), danger: true,
    })) return;
    try {
      await fetchJson(`/jobs/source-detect/runs/${run.id}`, { method: 'DELETE' });
      this.srcDetectRuns = this.srcDetectRuns.filter(r => r.id !== run.id);
      if (this.srcDetectRunId === run.id) {
        this.srcDetected = [];
        this.srcDetectRunId = null;
        this.srcDetectMeta = null;
      }
    } catch (e) {
      this.srcDetectError = window.__app.t('sources.detect.runDeleteError');
    }
  },

  /** Kopfzeile eines Laufs: Zeitpunkt + Umfang. */
  detectRunLabel(run) {
    const scope = run?.scope === 'chapter'
      ? (run.scope_chapter_name || window.__app.t('sources.detect.chapterGone'))
      : window.__app.t('sources.detect.scopeBook');
    return `${this.formatDetectRunDate(run?.created_at)}, ${scope}`;
  },

  formatDetectRunDate(iso) {
    return fmtDateTime(iso, window.Alpine?.store('shell')?.uiLocale);
  },
};
