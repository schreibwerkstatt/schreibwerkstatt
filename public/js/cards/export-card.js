// Alpine.data('exportCard') — Sub-Komponente der Buch-Export-Karte.
// Fachlicher State lebt hier, `showExportCard` + `toggleExportCard` im Root.
// Scope-Auswahl (Buch/Kapitel/Abschnitt) teilt sie mit den Datei-Export-Karten:
// export-card-base.js#exportScopeSlice.

import { exportMethods } from '../book/export.js';
import { exportScopeSlice } from './export-card-base.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { EVT } from '../events.js';

export function registerExportCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('exportCard', () => ({
    ...exportScopeSlice(),
    bookExportLoading: null,
    bookExportError: '',
    // Migrations-Export: optionale Extra-Bloecke ins .swbook-Bundle aufnehmen.
    // Standard ist «alles»: ein Umzug soll nichts verlieren; abwählen ist die Ausnahme.
    migrateAnalysis: true,
    migrateLektorat: true,
    migrateChats: true,
    migrateResearch: true,
    migrateWerk: true,
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        resetState: {
          bookExportLoading: null,
          bookExportError: '',
          exportScope: 'book',
          exportChapterId: null,
          exportPageId: null,
          migrateAnalysis: true,
          migrateLektorat: true,
          migrateChats: true,
          migrateResearch: true,
          migrateWerk: true,
        },
      });
      this._initScopeWatches();
      this._bindPreset(EVT.EXPORT_PRESET, '__exportPreset');
    },

    destroy() {
      this._unbindPreset();
      this._lifecycle?.destroy();
    },

    ...exportMethods,
  }));
}
