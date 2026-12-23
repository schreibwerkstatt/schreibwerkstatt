// Anschreiben einer Einreichung — Slice der Karte «Einreichungen»
// (submissions-card.js), Dialog im Fragment submissions-cover-letter.html.
// Doku: docs/einreichungen.md#anschreiben.
//
// Der Brief liegt an der Einreichung (PUT /submissions/:book/:id/cover-letter).
// «Entwurf schreiben» startet den Job /jobs/cover-letter; sein Ergebnis landet
// nur im Textfeld — gespeichert wird es erst über «Speichern» (ein KI-Lauf
// überschreibt nie selbst ein Feld). Steht schon Text im Feld, fragt die Karte
// vorher nach.
//
// Dialog im Karten-Scope (DESIGN.md «Modal-Shell»): x-ref + showModal(),
// `@close` ist der einzige Aufräum-Punkt; `clSubId` ist die eine SSoT, welche
// Einreichung offen ist.

import { fetchJson, sendJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { startPoll, isCancelledJob } from './job-helpers.js';

export function coverLetterState() {
  return {
    clSubId: null,
    clText: '',
    // Kontaktzeilen des Kontos (GET …/cover-letter → signature), für «Kopieren»
    clSignature: '',
    clDirty: false,
    clLoading: false,
    clSaving: false,
    clSavedAt: null,
    clError: '',
    clCopied: false,
    clRunning: false,
    clProgress: 0,
    clStatus: '',
    _clPollTimer: null,
  };
}

const _bookId = () => window.Alpine.store('nav').selectedBookId;

export const coverLetterMethods = {
  clSubmission() {
    return (this.submissions || []).find(s => s.id === this.clSubId) || null;
  },

  async openCoverLetter(sub) {
    const bookId = _bookId();
    if (!bookId || !sub) return;
    Object.assign(this, coverLetterState(), { clSubId: sub.id, clLoading: true });
    const dlg = this.$refs.coverLetterDialog;
    if (dlg && !dlg.open) dlg.showModal();
    try {
      const d = await fetchJson(`/submissions/${bookId}/${sub.id}/cover-letter`);
      if (this.clSubId !== sub.id) return;
      this.clText = d.cover_letter || '';
      this.clSignature = d.signature || '';
    } catch (e) {
      if (this.clSubId === sub.id) this.clError = tFetchError(e);
    } finally {
      if (this.clSubId === sub.id) this.clLoading = false;
    }
  },

  // ESC, Backdrop und ×: ungespeicherte Änderungen erst nach Rückfrage verwerfen.
  async requestCloseCoverLetter() {
    if (this.clDirty && !await window.__app.appConfirm({
      message: window.__app.t('submissions.coverLetter.discard'), danger: true,
    })) return;
    this.$refs.coverLetterDialog?.close();
  },

  // @close des Dialogs — einziger Aufräum-Punkt. Ein laufender Entwurf darf
  // weiterlaufen (er kostet schon), sein Ergebnis landet aber nirgends mehr.
  onCoverLetterClosed() {
    if (this._clPollTimer) { clearInterval(this._clPollTimer); this._clPollTimer = null; }
    Object.assign(this, coverLetterState());
  },

  markCoverLetterDirty() {
    this.clDirty = true;
    this.clSavedAt = null;
  },

  async draftCoverLetter() {
    const bookId = _bookId();
    const subId = this.clSubId;
    if (!bookId || !subId || this.clRunning) return;
    if (this.clText.trim() && !await window.__app.appConfirm({
      message: window.__app.t('submissions.coverLetter.replaceConfirm'),
      confirmLabel: window.__app.t('submissions.coverLetter.draft'),
    })) return;
    this.clError = '';
    this.clRunning = true;
    this.clProgress = 0;
    this.clStatus = window.__app.t('submissions.coverLetter.starting');
    try {
      const { jobId } = await sendJson('/jobs/cover-letter', 'POST', { book_id: Number(bookId), submission_id: subId });
      if (this.clSubId !== subId) return;
      startPoll(this, {
        timerProp: '_clPollTimer',
        jobId,
        progressProp: 'clProgress',
        onProgress: (job) => {
          if (this.clSubId !== subId) return;
          this.clStatus = job.statusText ? window.__app.t(job.statusText, job.statusParams) : '';
        },
        onDone: (job) => {
          if (this.clSubId !== subId) return;
          this.clRunning = false;
          this.clStatus = '';
          this.clText = job.result?.brief || '';
          this.markCoverLetterDirty();
        },
        onNotFound: () => {
          if (this.clSubId !== subId) return;
          this.clRunning = false;
          this.clStatus = '';
          this.clError = window.__app.t('submissions.coverLetter.interrupted');
        },
        onError: (job) => {
          if (this.clSubId !== subId) return;
          this.clRunning = false;
          if (isCancelledJob(job)) { this.clStatus = window.__app.t('job.cancelled'); return; }
          this.clStatus = '';
          this.clError = window.__app.t(job.error || 'common.unknownError', job.errorParams || {});
        },
      });
    } catch (e) {
      this.clRunning = false;
      this.clStatus = '';
      this.clError = tFetchError(e);
    }
  },

  async saveCoverLetter() {
    const bookId = _bookId();
    const subId = this.clSubId;
    if (!bookId || !subId || this.clSaving || this.clRunning) return;
    this.clSaving = true;
    this.clError = '';
    try {
      const d = await sendJson(`/submissions/${bookId}/${subId}/cover-letter`, 'PUT', { cover_letter: this.clText });
      if (this.clSubId !== subId) return;
      this.clText = d.cover_letter || '';
      this.clDirty = false;
      this.clSavedAt = Date.now();
    } catch (e) {
      if (this.clSubId === subId) this.clError = tFetchError(e);
    } finally {
      if (this.clSubId === subId) this.clSaving = false;
    }
  },

  async copyCoverLetter() {
    try {
      // Für den E-Mail-Text die Kontaktzeilen als Unterschrift anhängen
      // (docs/einreichungen.md#kontaktdaten) — nicht doppelt, wenn sie schon dastehen.
      const sig = (this.clSignature || '').trim();
      const text = sig && !this.clText.includes(sig) ? `${this.clText.trimEnd()}\n\n${sig}` : this.clText;
      await navigator.clipboard.writeText(text);
      this.clCopied = true;
      setTimeout(() => { this.clCopied = false; }, 2000);
    } catch {
      this.clError = window.__app.t('submissions.coverLetter.copyFailed');
    }
  },

  // Word nur vom gespeicherten Stand — ungespeicherte Änderungen wären nicht drin.
  coverLetterDocxHref() {
    const bookId = _bookId();
    if (!bookId || !this.clSubId || this.clDirty || !this.clText.trim()) return null;
    return `/submissions/${bookId}/${this.clSubId}/cover-letter/docx`;
  },
};
