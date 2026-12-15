// Geteilter Test-Kontext für die Methoden der Buch-Übersicht
// (public/js/book-overview.js): Nav-Shim + Kontext-Objekt, wie es die Karte
// beim Spreaden aufbaut.
//
// Nav-State (tree/pages/tokEsts) lebt in Alpine.store('nav'). Die Tests setzen
// globalThis.window.__app; der Shim aliassiert store('nav') darauf, sodass die
// Methoden ihre Nav-Daten finden. Weitere Stores (z.B. 'catalog') reicht der
// Aufrufer durch.
//
// Die Methoden kommen als Parameter herein statt per Import: book-overview-
// load-errors importiert das Modul erst, nachdem es fetch/window gestubbt hat.

/** Alpine-Shim installieren: store('nav') → window.__app, sonst `stores[name]`. */
export function installOverviewAlpine(stores = {}) {
  globalThis.Alpine = {
    store: (n) => (n === 'nav' ? (globalThis.window?.__app || {}) : (stores[n] || {})),
  };
}

/** Nav-State setzen (ersetzt window komplett, wie ein frischer Karten-Mount). */
export function setOverviewNav(app) {
  globalThis.window = { __app: app };
  return app;
}

/** Kontext mit leerem Memo-Speicher; `state` vor den Methoden, wie in der Karte. */
export function makeOverviewCtx(methods, state = {}) {
  return { _memos: {}, ...state, ...methods };
}
