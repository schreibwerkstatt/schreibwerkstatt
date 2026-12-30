// Recent-Pages-Tile: zuletzt geöffnete Abschnitte + Zeichen-Badge, dazu der
// Einstieg ins Schreiben («Weiterschreiben», im Tagebuch «Heutigen Eintrag»).
import { RECENT_SHOW_LIMIT } from './load.js';
import { localIsoDate } from '../utils.js';

export const recentMethods = {
  // Der Server liefert mehr Einträge als angezeigt (routes/overview.js#RECENT_LIMIT);
  // Abschnitte, die nicht mehr im Buch stehen, fallen hier heraus, erst danach
  // wird auf RECENT_SHOW_LIMIT gekürzt.
  overviewRecentPages() {
    const recent = this.overviewRecent || [];
    const pages = Alpine.store('nav').pages || [];
    return this._memo('recentPages', [recent, pages], () => {
      const byId = new Map(pages.map(p => [p.id, p]));
      return recent.map(r => byId.get(r.page_id)).filter(Boolean).slice(0, RECENT_SHOW_LIMIT);
    });
  },

  // Zeichen-Badge pro Recent-Page (aus tokEsts).
  overviewPageChars(pageId) {
    const est = window.__app?.tokEsts?.[pageId];
    return est?.chars ?? null;
  },

  // Abschnitt öffnen und gleich bearbeiten. Hält eine Rückfrage den Wechsel auf
  // (ungespeicherter Text), steht ein anderer Abschnitt da: dann nichts anfassen.
  async overviewContinueWriting(page) {
    const app = window.__app;
    if (!page || !app) return;
    await app.selectPage(page);
    if (String(app.currentPage?.id) === String(page.id)) app.startEdit?.();
  },

  // Eintrag von heute, falls schon angelegt (Tagebuch); sonst null.
  overviewTodayEntry() {
    return window.__app?.diaryCalendarPagesMap?.().get(this.overviewToday || localIsoDate()) || null;
  },

  overviewWriteToday() {
    const entry = this.overviewTodayEntry();
    if (entry) return this.overviewContinueWriting(entry);
    return window.__app?._createDiaryEntry?.(localIsoDate());
  },
};
