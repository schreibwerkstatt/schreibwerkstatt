// Merk-Slice der Referenz-Karte (Alpine.data('referenceCard'), cards/reference-card.js):
// Reiter, Umfang, Listenfenster und Scrollposition je Abschnitt, damit Zurück aus
// einem Sprung (Figur, Ort …) die Leiste so zeigt, wie sie stand
// (app/page-view-memory.js).

import { registerAsideMemory, settleScroll, takeAsideRestore } from '../app/page-view-memory.js';

export const referenceMemoryMethods = {
  /** In init() aufrufen (Lifecycle-Signal). */
  _installReferenceMemory(signal) {
    const off = registerAsideMemory('reference', {
      read: () => ({
        tab: this.referenceTab,
        scope: this.referenceScope,
        windows: { ...this.listWindowSizes },
        scroll: Math.round(this._referenceScroller()?.scrollTop || 0),
      }),
      restore: (view) => this._restoreReferenceView(view),
    });
    signal.addEventListener('abort', off);
  },

  _referenceScroller() { return this.$root.querySelector('.reference-body'); },

  /** Beim Einblenden, nach dem Anstossen der Lader: solange sie laufen, schiebt
   *  `_ensureVisibleTab` einen Plan-/Quellen-Reiter nicht weg. */
  _takeReferenceView() {
    const view = takeAsideRestore('reference');
    if (view) this._restoreReferenceView(view);
  },

  _restoreReferenceView(view) {
    this.setReferenceTab(view.tab);
    if (view.scope === 'page' || view.scope === 'book') this.referenceScope = view.scope;
    if (view.windows && typeof view.windows === 'object') this.listWindowSizes = { ...view.windows };
    if (!(view.scroll > 0)) return;
    const pageId = window.__app?.currentPage?.id;
    const el = this._referenceScroller();
    settleScroll({
      el: () => el,
      top: () => view.scroll,
      valid: () => !!window.__app?.showReferenceCard && window.__app.currentPage?.id === pageId
        && this.referenceTab === view.tab,
    });
  },
};
