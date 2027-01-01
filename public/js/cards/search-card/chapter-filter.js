// Suchkarte: Kapitel-Filter für Volltext, sinngemässe und Offline-Suche. Leer = ganzes
// Buch; ein gewähltes Kapitel meint seinen ganzen Teilbaum (Server:
// db/search-chapter-scope.js). Gemerkt pro Buch und User auf diesem Gerät
// (filter-persist.js); «Startseite» räumt ihn nicht ab. Wird in `searchCard` gespreadet.
import { hasId } from '../../chapter-filter.js';
import { markJumpFilter } from '../../filter-persist.js';
import { tRaw } from '../../i18n.js';

export const SEARCH_FILTER_SCOPES = [
  { scope: 'searchKapitel', defaults: { searchKapitelIds: [] }, keepOnViewReset: true },
];

// Die wirksamen IDs: nur angebotene Kapitel (ein gelöschtes filtert nicht still alles
// weg). Solange der Baum noch nicht geladen ist, gilt der gespeicherte Stand.
export function effectiveChapterIds(ids, options, treeLoaded) {
  const stored = Array.isArray(ids) ? ids : [];
  return treeLoaded ? stored.filter(id => hasId(options.map(o => o.value), id)) : stored;
}

export const chapterFilterMethods = {
  kapitelFilterOptionen() {
    const root = window.__app;
    return this._memo('kapOpt', [root._chapterLabelMap, root._chapterIdOrderMap],
      () => root._kapitelOptionen([...(root._chapterIdOrderMap?.keys() || [])]));
  },

  // Nur innerhalb eines Buchs: über alle Bücher gibt es keine gemeinsamen Kapitel.
  kapitelFilterAvailable() {
    return !!Alpine.store('nav').selectedBookId && (this.mode === 'semantic' || this.scopeMode === 'book');
  },

  activeKapitelIds() {
    if (!this.kapitelFilterAvailable()) return [];
    return effectiveChapterIds(this.searchKapitelIds, this.kapitelFilterOptionen(), !!Alpine.store('nav').tree?.length);
  },

  // Beschriftung des Felds: ein Kapitel mit Namen, mehrere als Zahl, leer = Platzhalter.
  kapitelFilterLabel() {
    const ids = this.activeKapitelIds();
    if (!ids.length) return '';
    return ids.length === 1
      ? window.__app._kapitelLabel(ids[0])
      : tRaw('common.multiSelected', { n: ids.length });
  },

  setKapitelFilter(ids) {
    this.searchKapitelIds = Array.isArray(ids) ? [...ids] : [];
    this.runSearch();
  },

  // Sprung in die Suche (Palette, «Ähnliche Stellen»): gilt fürs ganze Buch, ohne den
  // gemerkten Filter zu überschreiben.
  _kapitelFilterForJump() {
    this.searchKapitelIds = [];
    markJumpFilter('searchKapitel', this);
  },

  _setChapterParam(params) {
    const ids = this.activeKapitelIds();
    this._searchedKapitel = ids.join(',');
    if (ids.length) params.set('chapters', this._searchedKapitel);
  },
};
