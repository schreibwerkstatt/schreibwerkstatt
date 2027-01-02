// Motiv-Werkstatt — ein Ablauf für die drei Jobs der Karte (Scan, Brainstorm,
// KI-Urteil): Busy-Flag setzen, Job starten, pollen, Fortschritt/Status/Abbruch/
// Fehler gleich behandeln. Die Jobs unterscheiden sich nur in Endpunkt, Feldnamen
// und dem, was sie nach dem Lauf mit dem Ergebnis tun (`onDone`).
import { fetchJson } from '../../utils.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { startPoll, isCancelledJob } from '../../cards/job-helpers.js';

export const motivJobMethods = {
  // spec: { path, body, busyProp, progressProp, statusProp, jobIdProp, timerProp,
  //         errorKey, onDone(job, bookId) }
  async _runMotivJob(spec) {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId || this[spec.busyProp]) return;
    this[spec.busyProp] = true;
    this[spec.progressProp] = 0;
    this[spec.statusProp] = '';
    this.errorMessage = '';
    try {
      const { jobId } = await fetchJson(spec.path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId, ...(spec.body || {}) }),
      });
      // Buch während des POST gewechselt: der Reset lief schon, ein jetzt
      // gestarteter Poller schriebe das Ergebnis ins neue Buch.
      if (!isSelectedBook(bookId)) return;
      this._pollMotivJob(spec, jobId, bookId);
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this[spec.busyProp] = false;
      this.errorMessage = window.__app.t(spec.errorKey);
    }
  },

  /** Laufenden Job übernehmen (cards/card-job-runs.js): Neuladen, zurück zum Buch, anderer Tab. */
  _attachMotivJob(spec, job) {
    this[spec.busyProp] = true;
    this[spec.progressProp] = job.progress || 0;
    this[spec.statusProp] = job.statusText ? window.__app.t(job.statusText, job.statusParams) : '';
    this._pollMotivJob(spec, job.id, this.$store.nav.selectedBookId);
  },

  _pollMotivJob(spec, jobId, bookId) {
    const t = (k, p) => window.__app.t(k, p);
    const finish = () => { this[spec.busyProp] = false; this[spec.jobIdProp] = null; };
    this[spec.jobIdProp] = jobId;
    startPoll(this, {
      timerProp: spec.timerProp,
      jobId,
      progressProp: spec.progressProp,
      onProgress: (job) => { this[spec.statusProp] = job.statusText ? t(job.statusText, job.statusParams) : ''; },
      onDone: async (job) => {
        finish();
        this[spec.statusProp] = '';
        await spec.onDone?.(job, bookId);
      },
      onNotFound: () => { finish(); this[spec.statusProp] = ''; },
      onError: (job) => {
        finish();
        // Abgebrochen ist kein Fehler: neutrale Statuszeile.
        if (isCancelledJob(job)) { this[spec.progressProp] = 0; this[spec.statusProp] = t('job.cancelled'); return; }
        this[spec.statusProp] = '';
        this.errorMessage = t(spec.errorKey);
      },
    });
  },
};
