// Alpine.store('catalogUi') — UI-Begleitstate der Katalog-Daten (figuren/orte/
// szenen/songs/ereignisse/kontinuitaet, die selbst in Alpine.store('catalog')
// liegen): Filter, Selektion, Lade-/Stempel-Flags. Vorher flach in der
// Root-God-State; jetzt eine schmale, benannte Store-Oberflaeche. Kein
// Root-Proxy: alle Konsumenten greifen direkt zu — in den Root gespreadete
// Module (app-navigation/app-hash-router/app-jobs-core/app-view + book/*) via
// `this.$store.catalogUi.*`, Karten/Helper via `Alpine.store('catalogUi').*` bzw.
// `window.__app.$store.catalogUi.*`, Templates via `$store.catalogUi.*`.
//
// selectedXxxId sind Hash-Router-SSoT (analog selectedBookId im nav-Store).
// Die Filter-Objekte werden via FILTER_SCOPES (app-view/_shared.js) pro Buch im
// localStorage persistiert. `_figuresPollTimer` (reconnect-relevant) bleibt
// bewusst am Root (app-state.js).

import { KONTINUITAET_FILTER_DEFAULTS, KONTINUITAET_VIEW_DEFAULTS } from '../book/kontinuitaet-view.js';
import { SZENEN_VIEW_DEFAULTS } from '../book/szenen-stats.js';
import { CHAPTER_VIEW_DEFAULTS } from './chapter-group-view.js';

export function registerCatalogUiStore() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.store('catalogUi', {
    // Figuren: Lade-State wird vom Komplett-Job + Reconnect geschrieben.
    figurenLoading: false,
    figurenProgress: 0,
    figurenStatus: '',
    selectedFigurId: null,
    // Spiegel des aktiven Reiters (figuren-card.js#figurenGraphModus) für den
    // Permalink #…/figuren/<reiter>. Geschrieben nur von der Karte.
    figurenTab: 'liste',
    figurenFilters: { kapitelId: '', seiteId: '', suche: '', typ: '', sort: '', vorschlaege: '', ohneRand: '' },
    figurenView: { ...CHAPTER_VIEW_DEFAULTS },

    // Ereignisse: Filter + Selektion (app-navigation schreibt beides).
    selectedEreignisId: null,
    ereignisseFilters: { figurId: '', kapitelId: '', seiteId: '', typ: '', subtyp: '', suche: '', jahrVon: '', jahrBis: '' },

    selectedSzeneId: null,
    szenenFilters: { wertung: '', figurId: '', kapitelId: '', seiteId: '', ortId: '', suche: '', sort: '' },
    szenenView: { ...SZENEN_VIEW_DEFAULTS },

    selectedOrtId: null,
    orteFilters: { figurId: '', kapitelId: '', szeneId: '', suche: '', ohneSzene: '', ohneEltern: '', vonMir: '' },
    orteView: { ...CHAPTER_VIEW_DEFAULTS },

    selectedSongId: null,
    songsFilters: { figurId: '', kapitelId: '', genre: '', kontextTyp: '', art: '', suche: '' },
    songsView: { ...CHAPTER_VIEW_DEFAULTS },

    kontinuitaetFilters: { ...KONTINUITAET_FILTER_DEFAULTS },
    kontinuitaetView: { ...KONTINUITAET_VIEW_DEFAULTS },
  });
}
