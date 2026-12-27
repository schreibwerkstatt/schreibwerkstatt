// Word-Rücklauf in der Word-Export-Karte (docs/word-review.md): ein vom Verlag
// oder Lektorat mit Änderungsverfolgung überarbeitetes DOCX einlesen (Vorschau →
// Job /jobs/word-review), die Importe des Buchs auflisten, je Import alle
// offenen Vorschläge übernehmen oder den Import entfernen. Dazu der Schalter,
// der offene Vorschläge und Kommentare in den Export mitgibt (include_review).
//
// Einzeln entschieden wird in den Owner-Leisten (Notebook-Leseansicht,
// Bucheditor) — die Importzeilen sind dort gewöhnliche Vorschläge.

import { EVT } from '../events.js';
import { sendJson } from '../utils.js';
import { startPoll } from './job-helpers.js';
import { formatRunDate } from '../run-history.js';
import { acceptSuggestionsOnPage } from '../editor/comment-suggestion-bulk.js';
import { jobErrorText, tErrorRaw, tLive } from '../i18n.js';

const REVIEW_ERROR_KEYS = {
  WORD_REVIEW_RUNNING: 'docxReview.error.running',
  PREVIEW_PENDING: 'docxReview.error.previewPending',
  IMPORT_PENDING: 'docxReview.error.running',
  IMPORT_CAPACITY: 'docxReview.error.capacity',
};

export function docxReviewSlice() {
  return {
    includeReview: false,
    // Zahl der Fäden, die der letzte Export mit Änderungen nicht markieren
    // konnte (Job-Ergebnis `review.skipped`, lib/export-builders/docx-review.js#finish).
    exportReviewSkipped: 0,
    reviewOpen: false,
    reviewFile: null,
    reviewPreview: null,
    reviewBusy: false,
    reviewError: '',
    reviewProgress: 0,
    reviewStatus: '',
    reviewImports: [],
    reviewAcceptingId: null,
    _reviewPoll: null,

    _t(key, params) { return tLive(key, params); },
    _bookId() { return Alpine.store('nav').selectedBookId; },

    _resetReview() {
      if (this._reviewPoll) { clearInterval(this._reviewPoll); this._reviewPoll = null; }
      this.exportReviewSkipped = 0;
      this.reviewFile = null;
      this.reviewPreview = null;
      this.reviewBusy = false;
      this.reviewError = '';
      this.reviewProgress = 0;
      this.reviewStatus = '';
      this.reviewImports = [];
      this.reviewAcceptingId = null;
    },

    async loadReviewImports() {
      const bookId = this._bookId();
      if (!bookId) { this.reviewImports = []; return; }
      try {
        const r = await fetch(`/share/api/review-imports?book_id=${bookId}`);
        if (!r.ok) { this.reviewImports = []; return; }
        const rows = await r.json();
        if (this._bookId() === bookId) this.reviewImports = rows;
      } catch { /* offline: Liste bleibt */ }
    },

    _reviewQuery() {
      return new URLSearchParams({ book_id: String(this._bookId()), filename: this.reviewFile?.name || '' }).toString();
    },
    // Server-Codes mit eigener Meldung der Karte; sonst die allgemeine mit dem
    // übersetzten Grund (`error.CODE`), ohne Code mit Status bzw. Meldung.
    _reviewErr(key, body, detail) {
      const own = REVIEW_ERROR_KEYS[body?.error_code];
      this.reviewError = own ? this._t(own) : this._t(key, { code: body?.error_code ? tErrorRaw(body) : detail });
    },

    // Datei gewählt → gleich die Vorschau (schreibt nichts).
    async pickReviewFile(file) {
      this.reviewPreview = null;
      this.reviewError = '';
      this.reviewFile = file || null;
      if (!file) return;
      this.reviewBusy = true;
      try {
        const r = await fetch('/jobs/word-review/preview?' + this._reviewQuery(), {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await file.arrayBuffer(),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this._reviewErr('docxReview.error.preview', d, r.status);
          return;
        }
        this.reviewPreview = await r.json();
      } catch (e) {
        this._reviewErr('docxReview.error.preview', null, e.message);
      } finally {
        this.reviewBusy = false;
      }
    },

    cancelReviewFile() { this.reviewFile = null; this.reviewPreview = null; this.reviewError = ''; },

    async importReview() {
      if (!this.reviewFile || !this.reviewPreview || this.reviewBusy) return;
      this.reviewBusy = true;
      this.reviewError = '';
      this.reviewProgress = 0;
      try {
        const r = await fetch('/jobs/word-review?' + this._reviewQuery(), {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await this.reviewFile.arrayBuffer(),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this._reviewErr('docxReview.error.upload', d, r.status);
          this.reviewBusy = false;
          return;
        }
        const { jobId } = await r.json();
        startPoll(this, {
          timerProp: '_reviewPoll', jobId, progressProp: 'reviewProgress', intervalMs: 1000,
          onProgress: (job) => { this.reviewStatus = job.statusText ? this._t(job.statusText, job.statusParams || {}) : ''; },
          onNotFound: () => { this.reviewBusy = false; this.reviewError = this._t('docxReview.error.jobLost'); },
          onError: (job) => {
            this.reviewBusy = false;
            this.reviewError = jobErrorText(job, 'docxReview.error.jobLost');
          },
          onDone: async (job) => {
            this.reviewBusy = false;
            this.reviewStatus = '';
            this.reviewFile = null;
            this.reviewPreview = null;
            const r = job.result || {};
            const items = [['suggestions', r.suggestions], ['comments', r.comments], ['replies', r.replies]]
              .filter(([, n]) => n > 0)
              .map(([k, n]) => window.__app.tn(`docxReview.count.${k}`, n));
            window.__app.setStatus?.(window.__app.t('docxReview.importedSummary', { items: items.join(', ') }), false, 5000);
            window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED, { detail: { from: 'docx' } }));
            window.__app.refreshShareCommentCounts?.();
            await this.loadReviewImports();
          },
        });
      } catch (e) {
        this._reviewErr('docxReview.error.upload', null, e.message);
        this.reviewBusy = false;
      }
    },

    // Alle offenen Vorschläge eines Imports übernehmen: vorher eine Fassung als
    // Rückweg, dann je Abschnitt einmal speichern (comment-suggestion-bulk.js).
    async acceptAllOfImport(imp) {
      const app = window.__app;
      if (!imp?.open_suggestions || this.reviewAcceptingId) return;
      const ok = await app.appConfirm({ message: app.tn('docxReview.acceptAllConfirm', imp.open_suggestions, { name: imp.filename }) });
      if (!ok) return;
      this.reviewAcceptingId = imp.id;
      const bookId = this._bookId();
      let accepted = 0;
      let failed = 0;
      try {
        await sendJson(`/snapshots/${bookId}`, 'POST', { label: this._t('docxReview.snapshotLabel', { name: imp.filename }) });
        const rows = await (await fetch(`/share/api/review-imports/${imp.id}/open`)).json();
        const byPage = new Map();
        for (const r of rows) {
          if (!r.page_id) { failed++; continue; }
          if (!byPage.has(r.page_id)) byPage.set(r.page_id, []);
          byPage.get(r.page_id).push(r);
        }
        for (const [pageId, suggestions] of byPage) {
          const res = await acceptSuggestionsOnPage({ pageId, suggestions });
          if (res.conflict) { failed += suggestions.length; continue; }
          accepted += res.accepted.length;
          failed += res.skipped.length + (res.statusFailed?.length || 0);
          if (res.saved && app.currentPage?.id === pageId) await app._refetchCurrentPage?.();
        }
        app.setStatus?.(failed
          ? this._t('share.comments.suggestion.acceptAllPartial', { n: accepted, m: failed })
          : app.tn('share.comments.suggestion.acceptAllDone', accepted), false, 6000);
      } catch (e) {
        console.warn('[docx-review] acceptAll', e);
        app.setStatus?.(this._t('share.comments.suggestion.failed'), false, 6000);
      } finally {
        this.reviewAcceptingId = null;
        window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED, { detail: { from: 'docx' } }));
        app.refreshShareCommentCounts?.();
        await this.loadReviewImports();
      }
    },

    async deleteReviewImport(imp) {
      const app = window.__app;
      if (!(await app.appConfirm({ message: this._t('docxReview.deleteConfirm', { name: imp.filename }), danger: true }))) return;
      try {
        await sendJson(`/share/api/review-imports/${imp.id}`, 'DELETE');
      } catch (e) {
        app.setStatus?.(this._t('docxReview.error.delete'), false, 6000);
        return;
      }
      window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED, { detail: { from: 'docx' } }));
      app.refreshShareCommentCounts?.();
      await this.loadReviewImports();
    },

    reviewDate(ts) { return formatRunDate(ts); },

    reviewReportText(p) {
      const t = (k, params) => this._t(k, params);
      const lines = [];
      if (p.foreignBook) lines.push(t('docxReview.report.foreignBook'));
      for (const r of p.report || []) {
        if (r.kind === 'format' || r.kind === 'duplicate') lines.push(window.__app.tn(`docxReview.report.${r.kind}`, r.count || 0));
        else lines.push(t(`docxReview.report.${r.kind}`, { text: r.text || r.quote || '' }));
      }
      return lines;
    },
  };
}
