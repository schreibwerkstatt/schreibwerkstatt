// Alpine.data('bookReviewCard') — Sub-Komponente der Buchbewertung.
//
// Eigener State: bookReviewLoading, bookReviewProgress, bookReviewStatus,
//   bookReviewOut, _reviewPollTimer. Geöffnete Bewertung: $store.nav.bookReviewOpen
//   (book/review-permalink.js).
// Root behält:
//   - `showBookReviewCard` (Hash-Router + Exklusivität)
//   - `bookReviewHistory` (tree.js/loadPages schreibt, user-settings liest)
//   - `loadBookReviewHistory` (history.js), `_closeOtherMainCards`, `t`

import { renderReviewHtml, bookReviewAxesFor } from '../book/review.js';
import { escHtml, noteTip } from '../utils.js';
import { createCardJobFeature } from './job-feature-card.js';
import { runRowAdapter } from '../run-history.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { isSelectedBook } from './book-guard.js';
import { makeReviewPermalink } from '../book/review-permalink.js';
import { EVT } from '../events.js';

export function registerBookReviewCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('bookReviewCard', () => ({
    bookReviewLoading: false,
    bookReviewProgress: 0,
    bookReviewStatus: '',
    bookReviewOut: '',
    _reviewPollTimer: null,
    _lifecycle: null,

    init() {
      const onJobReconnect = (e) => {
        const d = e.detail;
        if (d?.type !== 'review') return;
        const job = d.job;
        this.bookReviewLoading = true;
        this.bookReviewProgress = job.progress || 0;
        this.bookReviewOut = '';
        this._writeBookReviewStatus(
          job.statusText ? window.__app.t(job.statusText, job.statusParams) : window.__app.t('common.analysisRunning'),
          true,
        );
        this.startBookReviewPoll(d.jobId);
      };

      const onCardRefreshHistory = async (e) => {
        if (e.detail?.name !== 'bookReview') return;
        await this._loadBookReviews();
      };

      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showBookReviewCard',
        timerKeys: ['_reviewPollTimer'],
        onShow: () => this._onVisibleBookReview(),
        onHide: () => { Alpine.store('nav').bookReviewOpen = null; },
        // Default load skipped — refresh-Listener und Reset reichen aus,
        // showFlag-Watcher delegiert an _onVisibleBookReview.
        resetState: {
          bookReviewLoading: false,
          bookReviewProgress: 0,
          bookReviewStatus: '',
          bookReviewOut: '',
        },
        extraListeners: [
          { type: EVT.JOB_RECONNECT, handler: onJobReconnect },
          { type: EVT.CARD_REFRESH, handler: onCardRefreshHistory },
        ],
      });
      this.$watch(() => Alpine.store('nav').selectedBookId, () => this._closeForeignReview());
      this.$watch(() => Alpine.store('nav').bookReviewOpen, () => this._followReview());
    },

    destroy() { this._lifecycle?.destroy(); },

    ...makeReviewPermalink({
      field: 'bookReviewOpen',
      showFlag: 'showBookReviewCard',
      card: '.card--review',
      view: 'bewertung',
      path: (open) => open.id,
      scope: () => Alpine.store('nav').selectedBookId,
      rows: () => window.__app.bookReviewHistory,
      load: (ctx) => ctx._loadBookReviews(),
    }),

    // `false` = gescheitert: dann ist nicht belegt, dass die offene Bewertung fehlt.
    async _loadBookReviews() {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const loaded = await window.__app.loadBookReviewHistory(bookId);
      if (loaded !== false && isSelectedBook(bookId)) this._checkOpenReview();
      return loaded;
    },

    _writeBookReviewStatus(msg, spinner) {
      const safe = escHtml(msg);
      this.bookReviewStatus = spinner ? `<span class="spinner"></span>${safe}` : safe;
    },

    _renderReviewHtml(r) {
      return renderReviewHtml(r, bookReviewAxesFor(r), (k, p) => window.__app.t(k, p));
    },

    // Adapter für run-history-row.html (Buchbewertungs-Verlauf).
    bookReviewRunRow() {
      return runRowAdapter(this, {
        date: (e) => e.reviewed_at,
        isOpen(e) { return this.isReviewOpen(e.id); },
        toggle(e) { this.toggleReview(e.id); },
        async remove(e) {
          await window.__app.deleteBookReview(e.id);
          this._checkOpenReview({ notify: false });
        },
        badges: (e) => [{ stars: e.review_json?.gesamtnote, tip: noteTip(e.review_json?.gesamtnote) }],
      });
    },

    ...createCardJobFeature({
      name: 'review',
      endpoint: '/jobs/review',
      timerProp: '_reviewPollTimer',
      methodNames: {
        start:     'startBookReviewPoll',
        run:       'runBookReview',
        onVisible: '_onVisibleBookReview',
      },
      fields: {
        show:     'showBookReviewCard',
        loading:  'bookReviewLoading',
        progress: 'bookReviewProgress',
        status:   'bookReviewStatus',
        out:      'bookReviewOut',
      },
      i18n: {
        starting:       'review.starting',
        interrupted:    'job.interrupted',
        alreadyRunning: 'common.analysisAlreadyRunning',
        empty:          'review.noPages',
      },
      progressResetDelay: 400,
      buildPayload() {
        // Buchname liest der Server selbst aus dem Content-Store.
        return { book_id: parseInt(Alpine.store('nav').selectedBookId) };
      },
      render(job) {
        const r = job.result?.review;
        return r ? this._renderReviewHtml(r) : undefined;
      },
      async onDone(job) {
        if (!job.result?.review) return;
        // Cache-Treffer bei unverändertem Text: keine neue Bewertung, keine neue
        // Historien-Zeile — das soll der User sehen, statt einen Neulauf zu vermuten.
        this.bookReviewStatus = job.result.unchanged
          ? escHtml(window.__app.t('review.unchanged'))
          : window.__app.t('review.pagesAnalyzed', { n: job.result.pageCount || '?' });
        await this._loadBookReviews();
      },
      async onOpen() {
        const loaded = await this._loadBookReviews();
        this._revealReview();
        return loaded;
      },
    }),
  }));
}
