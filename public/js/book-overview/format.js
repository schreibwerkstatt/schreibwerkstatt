// Tile-Click-Handler der Buch-Uebersicht (Cross-Card-Routings).
//
// Die Formatierer selbst (`_uiLocale`, `_numFmt`, `_dateFmt`, `_fmtNum`,
// `_fmtNormseiten`, `tileFehlerLabel`, `tileInitials`) teilt sich die
// Uebersicht mit dem Kapitel-Dashboard und liegt darum in
// [cards/tile-format.js](../cards/tile-format.js) — hier nur noch
// durchgereicht, damit die Tile-Partials ihren gewohnten Zugriff behalten.
import { CARD_REQUEST, openCardWith } from '../cards/card-request.js';
import { openBookSettingsTab } from '../book/book-settings/open-tab.js';
import { tileFormatMethods } from '../cards/tile-format.js';

export const formatMethods = {
  ...tileFormatMethods,

  // ── Tile-Click-Handler ───────────────────────────────────────────────────
  _openLengthStats(range = 30, metric = 'chars') {
    if (!this.overviewCanOpen('stats')) return;
    const app = window.__app;
    return openCardWith(CARD_REQUEST.BOOK_STATS_VIEW, { metric, range },
      () => (app?.showBookStatsCard ? null : app?.toggleBookStatsCard?.()));
  },

  overviewOpenGoalSettings() {
    if (this.overviewCanOpen('bookSettings')) return openBookSettingsTab('goals');
  },

  // Ohne Rechteprüfung: die Kapitelbewertung ist auch für Betrachter lesbar
  // (routes/history/reviews.js), der Seitenbaum öffnet sie ihnen ebenso.
  _openKapitelReview(chapterId) {
    const app = window.__app;
    if (!app) return;
    app.kapitelReviewChapterId = String(chapterId);
    if (!app.showKapitelReviewCard) app.toggleKapitelReviewCard();
  },
};
