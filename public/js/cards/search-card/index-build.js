// Suchkarte: Embedding-Index aufbauen und Inhaltsangaben erstellen (Jobs embed-index,
// page-summaries) samt Fortschritts-Poll. Wird in `searchCard` gespreadet; State und
// loadIndexStatus() liegen in ../search-card.js.
import { startPoll } from '../job-helpers.js';
import { tRaw } from '../../i18n.js';

export const indexBuildMethods = {
  // Embedding-Index für das aktuelle Buch (neu) aufbauen. Delta-Cache im Job
  // embeddet nur geänderte Chunks neu; Erstlauf kann dauern.
  async buildIndex() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.indexing) return;
    this.indexing = true;
    this.indexStatus = tRaw('search.semantic.indexStarting');
    try {
      const r = await fetch('/jobs/embed-index', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId }),
      });
      const j = await r.json().catch(() => ({}));
      // Buch während des POST gewechselt: onBookChanged hat die Build-Anzeige
      // schon zurückgesetzt; der Job läuft serverseitig für das alte Buch
      // weiter, sein Fortschritt gehört aber nicht in die Anzeige des neuen.
      if (Alpine.store('nav').selectedBookId !== bookId) return;
      if (!r.ok || !j.jobId) {
        this.indexing = false;
        this.indexStatus = tRaw('search.semantic.indexError');
        return;
      }
      this._pollIndex(j.jobId);
    } catch {
      if (Alpine.store('nav').selectedBookId !== bookId) return;
      this.indexing = false;
      this.indexStatus = tRaw('search.semantic.indexError');
    }
  },

  _pollIndex(jobId) {
    startPoll(this, {
      timerProp: '_indexPollTimer',
      jobId,
      intervalMs: 1200,
      onProgress: (j) => { this.indexStatus = `${j.progress || 0}%`; },
      onDone: () => {
        this.indexing = false;
        this.indexStatus = tRaw('search.semantic.indexDone');
        this.loadIndexStatus();
      },
      onError: () => this._indexFailed(),
      onNotFound: () => this._indexFailed(),
    });
  },

  // Inhaltsangaben je Abschnitt erstellen (nur fehlende/geänderte, gedeckelt je
  // Lauf). Der Job reiht danach selbst einen Index-Lauf ein.
  async buildSummaries() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.summarizing) return;
    this.summarizing = true;
    this.summaryStatus = tRaw('search.summaries.starting');
    const failed = () => { this.summarizing = false; this.summaryStatus = tRaw('search.summaries.error'); };
    try {
      const r = await fetch('/jobs/page-summaries', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId }),
      });
      const j = await r.json().catch(() => ({}));
      if (Alpine.store('nav').selectedBookId !== bookId) return;
      // Ein Lauf je Buch: den eines anderen (Nachtlauf, Mitautor) kann diese Karte
      // nicht verfolgen — Hinweis statt Fehler.
      if (r.status === 409 && j.error_code === 'SUMMARIES_RUNNING') {
        this.summarizing = false;
        this.summaryStatus = tRaw('error.SUMMARIES_RUNNING');
        return;
      }
      if (!r.ok || !j.jobId) return failed();
      startPoll(this, {
        timerProp: '_summaryPollTimer',
        jobId: j.jobId,
        intervalMs: 1500,
        onProgress: (p) => { this.summaryStatus = `${p.progress || 0}%`; },
        onDone: (job) => {
          this.summarizing = false;
          this.summaryStatus = tRaw('search.summaries.done');
          // Der Job hat einen Index-Lauf für die neuen Angaben eingereiht:
          // ihm folgen, der Stand wird erst nach dessen Ende geladen.
          const indexJobId = job?.result?.indexJobId;
          if (indexJobId && !this.indexing) {
            this.indexing = true;
            this.indexStatus = tRaw('search.semantic.indexStarting');
            this._pollIndex(indexJobId);
          } else {
            this.loadIndexStatus();
          }
        },
        onError: failed,
        onNotFound: failed,
      });
    } catch {
      if (Alpine.store('nav').selectedBookId === bookId) failed();
    }
  },

  _indexFailed() {
    this.indexing = false;
    this.indexStatus = tRaw('search.semantic.indexError');
  },
};
