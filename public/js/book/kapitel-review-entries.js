// Kapitelbewertung: gespeicherte Bewertungen laden, löschen und mit eigener
// Adresse öffnen (review-permalink.js). Gespreadet in kapitelReviewCard.
import { fetchJson } from '../utils.js';
import { loadToken } from '../cards/book-guard.js';
import { makeReviewPermalink } from './review-permalink.js';

const nav = () => window.Alpine.store('nav');

export const kapitelReviewEntryMethods = {
  ...makeReviewPermalink({
    field: 'kapitelReviewOpen',
    showFlag: 'showKapitelReviewCard',
    card: '.card--kapitel',
    view: 'kapitel',
    path: (open) => `${open.scope}/${open.id}`,
    scope: () => window.__app.kapitelReviewChapterId,
    rows: (ctx, chapterId) => ctx.kapitelReviewHistory?.[chapterId],
    load: (ctx) => ctx.loadKapitelReviewHistory(nav().selectedBookId),
  }),

  // true = frisch geladen, null = von einem jüngeren Load (oder Buchwechsel)
  // überholt, false = fehlgeschlagen. Ein Fehlschlag lässt den bisherigen Verlauf stehen
  // (der Buchwechsel leert ihn im Reset).
  async loadKapitelReviewHistory(bookId) {
    const isCurrent = loadToken(this, '_kapitelHistoryLoadSeq', bookId);
    try {
      const history = await fetchJson('/history/chapter-reviews/' + bookId) || {};
      if (!isCurrent()) return null;
      this.kapitelReviewHistory = history;
      this._checkOpenReview();
      return true;
    } catch (e) {
      console.error('[loadKapitelReviewHistory]', e);
    }
    return isCurrent() ? false : null;
  },

  async deleteKapitelReview(id) {
    const root = window.__app;
    if (!await root.appConfirm({
      message: root.t('kapitelReview.deleteConfirm'),
      confirmLabel: root.t('common.delete'),
      danger: true,
    })) return;
    try {
      await fetchJson('/history/chapter-review/' + id, { method: 'DELETE' });
      for (const [chapterId, rows] of Object.entries(this.kapitelReviewHistory)) {
        this.kapitelReviewHistory[chapterId] = rows.filter(e => e.id !== id);
      }
      this._checkOpenReview({ notify: false });
      if (nav().selectedBookId) await this.loadKapitelReviewHistory(nav().selectedBookId);
    } catch (e) {
      console.error('[deleteKapitelReview]', e);
    }
  },
};
