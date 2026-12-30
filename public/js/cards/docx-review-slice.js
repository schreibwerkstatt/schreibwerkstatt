// Word-Rücklauf in der Word-Export-Karte (docs/word-review.md): ein vom Verlag
// oder Lektorat mit Änderungsverfolgung überarbeitetes DOCX einlesen (Vorschau →
// Job /jobs/word-review), die Importe des Buchs auflisten, je Import alle
// offenen Vorschläge übernehmen oder den Import entfernen. Dazu der Schalter,
// der offene Vorschläge und Kommentare in den Export mitgibt (include_review).
//
// Einzeln entschieden wird in den Owner-Leisten (Notebook-Leseansicht,
// Bucheditor) — die Importzeilen sind dort gewöhnliche Vorschläge.

import { EVT } from '../events.js';
import { fetchJson, sendJson } from '../utils.js';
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

const DOCX_POST = { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' } };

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
    // Was «Alle übernehmen» offen liess, je Grund eine Zeile (bis zum nächsten Lauf).
    reviewAcceptNotes: [],
    _reviewPoll: null,
    // Laufnummer der gewählten Datei: eine Antwort zu einer früheren Datei oder
    // einem anderen Buch gehört nicht mehr in die Karte.
    _reviewSeq: 0,

    _t(key, params) { return tLive(key, params); },
    _bookId() { return Alpine.store('nav').selectedBookId; },

    _resetReview() {
      if (this._reviewPoll) { clearInterval(this._reviewPoll); this._reviewPoll = null; }
      this._reviewSeq++;
      this.exportReviewSkipped = 0;
      this.reviewFile = null;
      this.reviewPreview = null;
      this.reviewBusy = false;
      this.reviewError = '';
      this.reviewProgress = 0;
      this.reviewStatus = '';
      this.reviewImports = [];
      this.reviewAcceptingId = null;
      this.reviewAcceptNotes = [];
    },

    async loadReviewImports() {
      const bookId = this._bookId();
      if (!bookId) { this.reviewImports = []; return; }
      try {
        const rows = await fetchJson(`/share/api/review-imports?book_id=${bookId}`);
        if (this._bookId() === bookId) this.reviewImports = rows;
      } catch (e) {
        // Offline bleibt die Liste stehen; lehnt der Server ab, gibt es keine.
        if (e.status > 0 && this._bookId() === bookId) this.reviewImports = [];
      }
    },

    async _postReviewFile(path) {
      const query = new URLSearchParams({ book_id: String(this._bookId()), filename: this.reviewFile?.name || '' });
      return fetchJson(`${path}?${query}`, { ...DOCX_POST, body: await this.reviewFile.arrayBuffer() });
    },
    // Server-Codes mit eigener Meldung der Karte; sonst die allgemeine mit dem
    // übersetzten Grund (`error.CODE`), ohne Code mit Status bzw. Meldung.
    _reviewErr(key, e) {
      const body = e.body;
      const own = REVIEW_ERROR_KEYS[body?.error_code];
      this.reviewError = own ? this._t(own) : this._t(key, { code: body?.error_code ? tErrorRaw(body) : (e.status || e.message) });
    },

    // Datei gewählt → gleich die Vorschau (schreibt nichts).
    async pickReviewFile(file) {
      const seq = ++this._reviewSeq;
      this.reviewPreview = null;
      this.reviewError = '';
      this.reviewFile = file || null;
      if (!file) return;
      this.reviewBusy = true;
      try {
        const preview = await this._postReviewFile('/jobs/word-review/preview');
        if (seq === this._reviewSeq) this.reviewPreview = preview;
      } catch (e) {
        if (seq === this._reviewSeq) this._reviewErr('docxReview.error.preview', e);
      } finally {
        if (seq === this._reviewSeq) this.reviewBusy = false;
      }
    },

    cancelReviewFile() { this._reviewSeq++; this.reviewFile = null; this.reviewPreview = null; this.reviewError = ''; },

    async importReview() {
      if (!this.reviewFile || !this.reviewPreview || this.reviewBusy) return;
      const seq = this._reviewSeq;
      this.reviewBusy = true;
      this.reviewError = '';
      this.reviewProgress = 0;
      try {
        const { jobId } = await this._postReviewFile('/jobs/word-review');
        // Buch gewechselt: der Import läuft auf dem Server weiter, die Karte
        // zeigt ihn, sobald sie sein Buch wieder lädt.
        if (seq !== this._reviewSeq) return;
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
        if (seq !== this._reviewSeq) return;
        this._reviewErr('docxReview.error.upload', e);
        this.reviewBusy = false;
      }
    },

    // Alle offenen Vorschläge eines Imports übernehmen: vorher eine Fassung als
    // Rückweg, dann je Abschnitt einmal speichern (comment-suggestion-bulk.js,
    // dort auch die Sperre des offenen Abschnitts). Ein Abschnitt, der scheitert
    // oder gerade bearbeitet wird, bleibt offen; die übrigen laufen weiter.
    async acceptAllOfImport(imp) {
      const app = window.__app;
      if (!imp?.open_suggestions || this.reviewAcceptingId) return;
      const bookId = this._bookId();
      const ok = await app.appConfirm({
        message: app.tn('docxReview.acceptAllConfirm', imp.open_suggestions, { name: imp.filename }),
        confirmLabel: app.t('share.comments.suggestion.accept'),
      });
      if (!ok || this._bookId() !== bookId || this.reviewAcceptingId) return;
      this.reviewAcceptingId = imp.id;
      this.reviewAcceptNotes = [];
      let accepted = 0;
      const left = { skipped: 0, failed: 0, busy: 0, gone: 0, stands: 0 };
      try {
        await sendJson(`/snapshots/${bookId}`, 'POST', { label: this._t('docxReview.snapshotLabel', { name: imp.filename }) });
        const byPage = new Map();
        for (const r of await fetchJson(`/share/api/review-imports/${imp.id}/open`)) {
          if (!r.page_id) {
            // Der Absatz steht nicht mehr im Buch: eine Löschung ist damit erledigt, ausser
            // sein Text steht noch in einem anderen Absatz. Alles andere hat keine Stelle
            // mehr und erscheint in keiner Leiste.
            if (r.suggestion_kind !== 'delete_block') left.gone++;
            else if (r.text_page_id != null) left.stands++;
            else if (await this._markAccepted(r)) accepted++;
            else left.failed++;
            continue;
          }
          if (!byPage.has(r.page_id)) byPage.set(r.page_id, []);
          byPage.get(r.page_id).push(r);
        }
        for (const [pageId, suggestions] of byPage) {
          try {
            const res = await acceptSuggestionsOnPage({
              pageId, suggestions,
              afterSave: () => (app.currentPage?.id === pageId ? app._refetchCurrentPage?.() : null),
            });
            if (res.busy) { left.busy += suggestions.length; continue; }
            if (res.conflict) { left.failed += suggestions.length; continue; }
            accepted += res.accepted.length;
            left.skipped += res.skipped.length;
            left.failed += res.statusFailed?.length || 0;
          } catch (e) {
            console.warn(`[docx-review] acceptAll, Abschnitt ${pageId}`, e);
            left.failed += suggestions.length;
          }
        }
        const open = left.skipped + left.failed + left.busy + left.gone + left.stands;
        if (this._bookId() === bookId) {
          this.reviewAcceptNotes = Object.entries(left).filter(([, n]) => n).map(([k, n]) => app.tn(`docxReview.accept.${k}`, n));
        }
        app.setStatus?.(open
          ? app.t('docxReview.accept.partial', { n: accepted, m: open })
          : app.tn('share.comments.suggestion.acceptAllDone', accepted), false, 6000);
      } catch (e) {
        console.warn('[docx-review] acceptAll', e);
        app.setStatus?.(this._t('share.comments.suggestion.failed'), false, 6000);
      } finally {
        if (this.reviewAcceptingId === imp.id) this.reviewAcceptingId = null;
        window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED, { detail: { from: 'docx' } }));
        app.refreshShareCommentCounts?.();
        await this.loadReviewImports();
      }
    },

    async _markAccepted(row) {
      try {
        await sendJson(`/share/api/comments/${row.id}/suggestion`, 'PATCH', { state: 'accepted', expected_text: row.suggestion_text });
        return true;
      } catch (e) {
        console.warn('[docx-review] Entscheid nicht gespeichert', e);
        return false;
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
        if (r.count != null && r.text == null) lines.push(window.__app.tn(`docxReview.report.${r.kind}`, r.count || 0));
        else lines.push(t(`docxReview.report.${r.kind}`, { text: r.text || r.quote || '' }));
      }
      return lines;
    },
  };
}
