// Fehlschlag beim Laden einer Katalog-Liste: die Loader melden `false`. Daran
// unterscheidet der Hash-Router «Liste nicht ladbar» von «Eintrag gibt es nicht
// mehr» (app-hash-router/apply.js#_applyEntryHash) — sonst erklärte er einen
// gültigen Link für tot und ersetzte die Adresse.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stores = { nav: { selectedBookId: 1 }, catalog: {}, catalogUi: {} };
globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k, setStatus() {} };
window.Alpine = globalThis.Alpine = { store: (n) => stores[n] };
globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };

const LOADERS = {
  loadFiguren: (await import('../../public/js/book/figuren.js')).figurenMethods,
  loadOrte: (await import('../../public/js/book/orte.js')).orteMethods,
  loadSzenen: (await import('../../public/js/book/szenen.js')).szenenMethods,
  loadSongs: (await import('../../public/js/book/songs.js')).songsMethods,
};

for (const [name, methods] of Object.entries(LOADERS)) {
  test(`${name}: nicht ladbar → false`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const ctx = { ...methods, $store: stores, t: (k) => k, setStatus() {} };
    assert.equal(await ctx[name](1), false);
  });
}
