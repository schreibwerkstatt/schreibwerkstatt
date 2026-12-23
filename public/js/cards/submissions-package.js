// Einreichungs-Paket (Aktionsmenü einer Einreichung → «Unterlagen als ZIP»):
// startet den Job POST /jobs/submission-package und bietet das ZIP zum
// Download an; nennt, welche angekreuzte Unterlage fehlt (kein Brief, kein
// Exposé, keine Vita). Slice von submissionsCard, Fragment
// partials/submissions-package.html. Doku: docs/einreichungen.md#unterlagen-paket.

import { sendJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { startPoll, isCancelledJob } from './job-helpers.js';
import { LESEPROBE_COUNT_KEY } from '../book/submissions.js';

function _bookId() { return window.Alpine.store('nav').selectedBookId; }

export function submissionPackageState() {
  return {
    pkgSubId: null,
    pkgRecipient: '',
    pkgRunning: false,
    pkgProgress: 0,
    pkgStatus: '',
    pkgError: '',
    // Ergebnis des letzten Laufs: { jobId, filename, included, missing, leseprobe }
    pkgResult: null,
    _pkgPollTimer: null,
  };
}

export const submissionPackageMethods = {
  async startSubmissionPackage(sub) {
    const bookId = _bookId();
    if (!bookId || !sub || this.pkgRunning) return;
    if (this._pkgPollTimer) { clearInterval(this._pkgPollTimer); this._pkgPollTimer = null; }
    Object.assign(this, submissionPackageState(), {
      pkgSubId: sub.id, pkgRecipient: sub.recipient, pkgRunning: true,
      pkgStatus: window.__app.t('submissions.package.starting'),
    });
    const subId = sub.id;
    try {
      const { jobId } = await sendJson('/jobs/submission-package', 'POST', { book_id: Number(bookId), submission_id: subId });
      if (this.pkgSubId !== subId) return;
      startPoll(this, {
        timerProp: '_pkgPollTimer',
        jobId,
        progressProp: 'pkgProgress',
        onProgress: (job) => {
          if (this.pkgSubId !== subId) return;
          this.pkgStatus = job.statusText ? window.__app.t(job.statusText, job.statusParams) : '';
        },
        onDone: (job) => {
          if (this.pkgSubId !== subId) return;
          this.pkgRunning = false;
          this.pkgStatus = '';
          this.pkgResult = { jobId, ...(job.result || {}) };
        },
        onNotFound: () => {
          if (this.pkgSubId !== subId) return;
          this.pkgRunning = false;
          this.pkgStatus = '';
          this.pkgError = window.__app.t('submissions.package.interrupted');
        },
        onError: (job) => {
          if (this.pkgSubId !== subId) return;
          this.pkgRunning = false;
          if (isCancelledJob(job)) { this.pkgStatus = window.__app.t('job.cancelled'); return; }
          this.pkgStatus = '';
          this.pkgError = window.__app.t(job.error || 'common.unknownError', job.errorParams || {});
        },
      });
    } catch (e) {
      this.pkgRunning = false;
      this.pkgStatus = '';
      this.pkgError = tFetchError(e);
    }
  },

  /** Panel sichtbar: Lauf, Ergebnis oder Fehler zu einer Einreichung. */
  pkgVisible() { return this.pkgSubId !== null && (this.pkgRunning || !!this.pkgResult || !!this.pkgError || !!this.pkgStatus); },

  pkgDownloadHref() {
    return this.pkgResult?.jobId ? `/jobs/submission-package/${encodeURIComponent(this.pkgResult.jobId)}/file` : '';
  },

  /** Zeile «enthalten: Anschreiben, Exposé, …». */
  pkgIncludedText() {
    const list = this.pkgResult?.included || [];
    return list.map(m => window.__app.t('submissions.material.' + m)).join(', ');
  },

  /** Je fehlender Unterlage ein Satz mit Grund. */
  pkgMissingLines() {
    return (this.pkgResult?.missing || []).map(m => window.__app.t('submissions.package.missing.' + m.reason, {
      item: window.__app.t('submissions.material.' + m.item),
    }));
  },

  /** Hinweis zum Umfang der Leseprobe (Vorgabe des Empfängers oder Default). */
  pkgLeseprobeText() {
    const lp = this.pkgResult?.leseprobe;
    if (!lp) return '';
    const unit = window.__app.tn(LESEPROBE_COUNT_KEY[lp.unit], lp.n);
    return window.__app.t(lp.default ? 'submissions.package.leseprobeDefault' : 'submissions.package.leseprobe', { unit });
  },

  closeSubmissionPackage() {
    if (this._pkgPollTimer) { clearInterval(this._pkgPollTimer); this._pkgPollTimer = null; }
    Object.assign(this, submissionPackageState());
  },
};
