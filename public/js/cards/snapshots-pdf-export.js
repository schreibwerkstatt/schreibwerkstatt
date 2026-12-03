// Fassungs-PDF-Export (aus dem Snapshot-Reader) — ausgelagert aus snapshots-card.js
// (LOC-Split). Wird via `...snapshotsPdfMethods` in snapshotsCard gespreadet und
// laeuft im Karten-Scope (`this` = die Karte). Reine Methoden (keine Getter) —
// siehe Spread-Getter-Falle in der State-Doku.
//
// PDF laeuft ueber die Job-Queue (Render-Dauer + Profil-Auswahl): POST
// /jobs/pdf-export mit `snapshot_id` → Polling via startPoll → Download-Stream.
// Der Job baut das Bundle aus dem selbsttragenden Fassungs-Stand (snapshotToBundle)
// und nutzt die eingefrorene publication_json der Fassung.

import { fetchJson, sendJson, downloadHref } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { startPoll } from './job-helpers.js';
import { pdfErrorText, downloadErrorCode } from './pdf-export-card/errors.js';

export const snapshotsPdfMethods = {
  async loadPdfProfiles() {
    try {
      const d = await fetchJson('/pdf-export/profiles');
      this.pdfProfiles = Array.isArray(d?.profiles) ? d.profiles : [];
      const def = this.pdfProfiles.find(p => p.is_default) || this.pdfProfiles[0] || null;
      if (def && (!this.pdfProfileId || !this.pdfProfiles.some(p => String(p.id) === String(this.pdfProfileId)))) {
        this.pdfProfileId = String(def.id);
      }
    } catch (e) {
      console.error('[snapshots:pdfProfiles]', e);
      this.pdfProfiles = [];
    }
  },

  pdfProfileOptions() {
    return this.pdfProfiles.map(p => ({ value: String(p.id), label: p.name }));
  },

  async exportPdf() {
    const app = window.__app;
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !this.readerSnap?.id || !this.pdfProfileId || this.pdfExporting) return;
    this.pdfExporting = true;
    this.pdfError = '';
    this.pdfStatus = app.t('snapshots.export.creating');
    try {
      const { jobId } = await sendJson('/jobs/pdf-export', 'POST', {
        scope: 'book',
        entityId: parseInt(bookId, 10),
        profile_id: parseInt(this.pdfProfileId, 10),
        snapshot_id: this.readerSnap.id,
      });
      this.pdfJobId = jobId;
      this._startPdfPoll(jobId);
    } catch (e) {
      console.error('[snapshots:exportPdf]', e);
      this.pdfExporting = false;
      this.pdfError = app.t('snapshots.export.pdfFailed') + ' ' + tFetchError(e);
      this.pdfStatus = '';
    }
  },

  _startPdfPoll(jobId) {
    this._stopPdfPoll();
    startPoll(this, {
      timerProp: '_pdfPollTimer',
      jobId,
      intervalMs: 1000,
      onProgress: (job) => {
        const app = window.__app;
        this.pdfStatus = job.statusText ? app.t(job.statusText, job.statusParams) : app.t('snapshots.export.creating');
      },
      onError: (job) => {
        const app = window.__app;
        this.pdfExporting = false;
        this.pdfStatus = '';
        this.pdfError = app.t('snapshots.export.pdfFailed') + ' ' + (job.error ? app.t(job.error, job.errorParams) : '');
      },
      onDone: (job) => {
        const app = window.__app;
        this.pdfExporting = false;
        this.pdfStatus = app.t('snapshots.export.pdfDone');
        this._triggerPdfDownload(jobId, job.result?.filename);
        setTimeout(() => { this.pdfStatus = ''; }, 3500);
      },
    });
  },

  _stopPdfPoll() {
    if (this._pdfPollTimer) { clearInterval(this._pdfPollTimer); this._pdfPollTimer = null; }
  },

  // Erst per HEAD prüfen: ein abgelaufenes Ergebnis (410 RESULT_EXPIRED) käme
  // über <a download> nur als stiller Fehldownload an (gleich wie die PDF-Karte).
  async _triggerPdfDownload(jobId, filename) {
    const href = `/jobs/pdf-export/${jobId}/file`;
    try {
      const r = await fetch(href, { method: 'HEAD' });
      if (!r.ok) {
        this.pdfStatus = '';
        this.pdfError = pdfErrorText(window.__app.t, { error_code: downloadErrorCode(r.status) }, 'snapshots.export.pdfFailed');
        return;
      }
    } catch { /* Netzfehler bei der Prüfung: den Download trotzdem versuchen */ }
    downloadHref(href, filename || 'fassung.pdf');
  },

  _resetPdfExport() {
    this.pdfExporting = false;
    this.pdfStatus = '';
    this.pdfError = '';
    this.pdfJobId = null;
  },
};
