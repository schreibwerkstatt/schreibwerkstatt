// Zeitstrahl (public/js/book/ereignisse.js + figuren.js): der Ersatz aus den
// Figuren steht erst, wenn der Server geantwortet hat. Vorher gebaut, rendert die
// Ereignisse-Karte ihre Liste zweimal — erst den Ersatz, gleich danach die
// Server-Daten —, und ein «schon gefüllter» Katalog hielte Palette und
// Referenz-Slot davon ab, die echten Ereignisse zu laden.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const FIG = [{ id: 'f1', name: 'Anna', lebensereignisse: [{ ereignis: 'aus Figur', datum_year: 1990 }] }];
let catalog, server, root;
const nav = { selectedBookId: 1 };
globalThis.Alpine = { store: (n) => ({ nav, catalog, catalogUi: root.$store.catalogUi }[n] || {}), raw: (x) => x };
globalThis.fetch = async (url) => {
  const body = String(url).includes('/zeitstrahl/') ? server() : { figuren: FIG };
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body), clone() { return this; } };
};
const { ereignisseMethods } = await import('../../public/js/book/ereignisse.js');
const { figurenMethods } = await import('../../public/js/book/figuren.js');
const texts = () => catalog.globalZeitstrahl.map((e) => e.ereignis);

let writes;
beforeEach(() => {
  let list = [];
  writes = 0;
  catalog = {
    figuren: [], zeitstrahlServerLoaded: false, zeitstrahlAnswered: false,
    get globalZeitstrahl() { return list; },
    set globalZeitstrahl(v) { writes++; list = v; },
  };
  root = { t: (k) => k, ...ereignisseMethods, ...figurenMethods, $store: { nav, catalog, catalogUi: {} } };
  console.error = () => {};
});

test('Figuren zuerst, dann Server: die Liste wird genau einmal gesetzt', async () => {
  server = () => ({ ereignisse: [{ id: 7, ereignis: 'vom Server', datum_year: 1991 }] });
  await root.loadFiguren(1);
  assert.deepEqual(texts(), []);
  await root._reloadZeitstrahl();
  assert.deepEqual(texts(), ['vom Server']);
  assert.equal(writes, 1);
});

test('Server ohne Zeitstrahl: Ersatz aus den Figuren, egal was zuerst da ist', async () => {
  server = () => ({ ereignisse: null });
  await root.loadFiguren(1);
  await root._reloadZeitstrahl();
  assert.deepEqual(texts(), ['aus Figur']);

  catalog.figuren = []; catalog.globalZeitstrahl = []; catalog.zeitstrahlAnswered = false;
  await root._reloadZeitstrahl();
  assert.deepEqual(texts(), []);
  catalog.figuren = FIG;
  root._refreshZeitstrahlFallback();
  assert.deepEqual(texts(), ['aus Figur']);
});

test('Server nicht erreichbar: Ersatz aus den Figuren', async () => {
  server = () => { throw new TypeError('Failed to fetch'); };
  await root.loadFiguren(1);
  assert.equal(await root._reloadZeitstrahl(), false);
  assert.deepEqual(texts(), ['aus Figur']);
  assert.equal(catalog.zeitstrahlAnswered, true);
});
