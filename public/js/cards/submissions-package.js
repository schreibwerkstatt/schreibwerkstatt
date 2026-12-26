// Einreichungs-Paket (Aktionsmenü einer Einreichung → «Unterlagen als ZIP»):
// startet den Job POST /jobs/submission-package und bietet das ZIP zum
// Download an; nennt, welche angekreuzte Unterlage fehlt (kein Brief, kein
// Exposé, keine Vita). Slice von submissionsCard, Fragment
// partials/submissions-package.html. Hält die Einreichung eine Fassung fest und
// gehört Text ins Paket, wählt der User vorher: diese Fassung oder der aktuelle
// Stand. Doku: docs/einreichungen.md#unterlagen-paket.

import { sendJson } from '../utils.js';
import { tFetchError, jobErrorText } from '../i18n.js';
import { startPoll, isCancelledJob } from './job-helpers.js';
import { LESEPROBE_COUNT_KEY, packageNeedsTextChoice, packageDefaultText } from '../book/submissions.js';
import { selectedBookId } from './book-guard.js';

export function submissionPackageState() {
  return {
    pkgSubId: null,
    // Wartet auf die Wahl des Textstands ('snapshot' | 'live', pkgText).
    pkgAsk: false,
    pkgText: 'snapshot',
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
  // Aktionsmenü: direkt starten oder zuerst nach dem Textstand fragen.
  startSubmissionPackage(sub) {
    if (!sub || this.pkgRunning) return;
    if (!packageNeedsTextChoice(sub)) return this.runSubmissionPackage(sub, 'snapshot');
    this.closeSubmissionPackage();
    Object.assign(this, { pkgSubId: sub.id, pkgRecipient: sub.recipient, pkgAsk: true, pkgText: packageDefaultText(sub) });
  },

  pkgSubmission() { return (this.submissions || []).find(s => s.id === this.pkgSubId) || null; },

  pkgTextOptions() {
    const app = window.__app;
    return [
      { value: 'live', label: app.t('submissions.package.text.live') },
      { value: 'snapshot', label: app.t('submissions.package.text.snapshot', { n: this.pkgSubmission()?.snapshot_seq ?? '' }) },
    ];
  },

  async runSubmissionPackage(sub, text) {
    const bookId = selectedBookId();
    if (!bookId || !sub || this.pkgRunning) return;
    if (this._pkgPollTimer) { clearInterval(this._pkgPollTimer); this._pkgPollTimer = null; }
    Object.assign(this, submissionPackageState(), {
      pkgSubId: sub.id, pkgRecipient: sub.recipient, pkgRunning: true,
      pkgStatus: window.__app.t('submissions.package.starting'),
    });
    const subId = sub.id;
    try {
      const { jobId } = await sendJson('/jobs/submission-package', 'POST', { book_id: Number(bookId), submission_id: subId, text });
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
          this.pkgError = jobErrorText(job);
        },
      });
    } catch (e) {
      this.pkgRunning = false;
      this.pkgStatus = '';
      this.pkgError = tFetchError(e);
    }
  },

  /** Panel sichtbar: Lauf, Ergebnis oder Fehler zu einer Einreichung. */
  pkgVisible() { return this.pkgSubId !== null && (this.pkgAsk || this.pkgRunning || !!this.pkgResult || !!this.pkgError || !!this.pkgStatus); },

  pkgDownloadHref() {
    return this.pkgResult?.jobId ? `/jobs/submission-package/${encodeURIComponent(this.pkgResult.jobId)}/file` : '';
  },

  /** Welcher Textstand im Paket steckt. */
  pkgTextNote() {
    const r = this.pkgResult;
    if (!r) return '';
    const key = r.snapshotId ? 'fromSnapshot' : (r.hasSnapshot ? 'liveChosen' : 'live');
    return window.__app.t('submissions.package.' + key);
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
