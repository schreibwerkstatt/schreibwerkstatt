// Ansichts-Menü des Buchorganizers (view-menu.html, Vertrag in
// public/js/view-menu.js): Inhaltsangaben unter den Abschnitten ausblenden.
// Die Wahl gilt für alle Bücher und liegt im localStorage — getrennt vom Schalter
// der Seitenleiste (book/tree/summaries.js): dort ist die Unterzeile von Haus aus
// aus, hier an.

const STORAGE_KEY = 'organizer.hideSummaries';

export function organizerViewState() {
  let hide = false;
  try { hide = localStorage.getItem(STORAGE_KEY) === '1'; } catch { /* privater Modus */ }
  return { hideSummaries: hide };
}

export const viewMenuMethods = {
  viewMenuSpec() {
    const app = window.__app;
    const items = [];
    if (this.hideSummaries || app.hasPageSummaries()) {
      items.push({ kind: 'toggle', key: 'hideSummaries', on: this.hideSummaries,
        label: app.t('bookOrganizer.view.hideSummaries'), toggle: () => this.toggleSummaries() });
    }
    return { tip: app.t('bookOrganizer.view.tip'), items };
  },

  toggleSummaries() {
    this.hideSummaries = !this.hideSummaries;
    try { localStorage.setItem(STORAGE_KEY, this.hideSummaries ? '1' : '0'); } catch { /* privater Modus */ }
  },
};
