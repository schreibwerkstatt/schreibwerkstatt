// Fassungen-Karte: eine ueberholte Antwort darf den Zustand nicht ueberschreiben.
//   - Reader: Fassung A oeffnen, dann B (oder schliessen) — A's spaete Antwort
//     darf weder B's Abschnitte ersetzen noch einen geschlossenen Reader fuellen.
//   - Vergleich: schneller Auswahlwechsel — der Diff der vorigen Auswahl darf
//     den der aktuellen nicht ersetzen.
//   - Veroeffentlicht-Markierung entfernen ohne Owner-Rolle → eigener Hinweis.

import test from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
const statusCalls = [];
globalThis.window = globalThis.window || {};
Object.assign(globalThis.window, {
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {},
  localStorage: { getItem: () => null, setItem: () => {} },
  Alpine: { data: (_name, f) => { factory = f; }, store: () => ({ selectedBookId: 7, uiLocale: 'de' }) },
  __app: {
    showSnapshotsCard: false,
    t: (k, p) => (p ? `${k}:${JSON.stringify(p)}` : k),
    setStatus: (...a) => statusCalls.push(a),
  },
});
globalThis.Alpine = window.Alpine;
globalThis.document = globalThis.document || {
  body: { classList: { add: () => {}, remove: () => {} } },
  createElement: () => ({ innerHTML: '', querySelectorAll: () => [], querySelector: () => null }),
};

// Netz: aktueller Buchstand leer, PDF-Profile leer; publish-Route steuerbar.
let publishResponse = { status: 200, body: { ok: true } };
globalThis.fetch = async (url) => {
  const u = String(url);
  let status = 200;
  let body = {};
  if (u.includes('/book-editor/')) body = { pages: [] };
  else if (u.includes('/pdf-export/profiles')) body = { profiles: [] };
  else if (u.endsWith('/publish')) ({ status, body } = publishResponse);
  else if (/\/snapshots\/7(\?|$)/.test(u)) body = { snapshots: [] };
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: () => 'application/json' },
    json: async () => body, text: async () => JSON.stringify(body),
  };
};

const { registerSnapshotsCard } = await import('../../public/js/cards/snapshots-card.js');
registerSnapshotsCard();

const content = (name) => ({ book: { name: 'B' }, tree: [{ type: 'page', name, html: `<p>${name}</p>`, srcId: name.length }] });

// _fetchSnapshot je id steuerbar: `hold(id)` liefert erst nach release().
function makeCard() {
  const card = factory();
  const held = new Map();
  card._fetchSnapshot = (_bookId, id) => {
    const h = held.get(String(id));
    const snap = { id: Number(id), seq: Number(id), content: content('Seite' + id) };
    return h ? h.promise.then(() => snap) : Promise.resolve(snap);
  };
  card.hold = (id) => {
    let release;
    const promise = new Promise((r) => { release = r; });
    held.set(String(id), { promise });
    return () => { held.delete(String(id)); release(); };
  };
  return card;
}

const sectionNames = (card) => card.readerSections.filter((s) => s.kind === 'page').map((s) => s.name);

test('Reader: spaete Antwort von Fassung A ersetzt die geoeffnete Fassung B nicht', async () => {
  const card = makeCard();
  const releaseA = card.hold(1);
  const openA = card.openSnapshot({ id: 1, seq: 1 });
  await card.openSnapshot({ id: 2, seq: 2 });
  assert.deepEqual(sectionNames(card), ['Seite2']);
  releaseA();
  await openA;
  assert.equal(card.readerSnap.id, 2);
  assert.deepEqual(sectionNames(card), ['Seite2']);
  assert.equal(card.readerLoading, false);
});

test('Reader: Antwort nach dem Schliessen fuellt den Reader nicht wieder', async () => {
  const card = makeCard();
  const releaseA = card.hold(1);
  const openA = card.openSnapshot({ id: 1, seq: 1 });
  card.closeReader();
  releaseA();
  await openA;
  assert.equal(card.readerOpen, false);
  assert.deepEqual(card.readerSections, []);
  assert.equal(card.readerLoading, false);
});

test('Vergleich: Diff der vorigen Auswahl ueberschreibt den aktuellen nicht', async () => {
  const card = makeCard();
  card.compareFrom = '1';
  card.compareTo = '2';
  const release2 = card.hold(2);
  const first = card.runCompare();
  card.onCompareChange('to', '3');
  await new Promise((r) => setTimeout(r, 0));
  const expected = JSON.stringify(card.diff);
  assert.ok(card.diff, 'Diff fuer 1 vs 3 steht');
  release2();
  await first;
  assert.equal(JSON.stringify(card.diff), expected);
  assert.equal(card.diffLoading, false);
});

test('Veroeffentlicht-Markierung entfernen ohne Owner-Rolle → eigener Hinweis', async () => {
  const card = makeCard();
  publishResponse = { status: 403, body: { error_code: 'INSUFFICIENT_ROLE' } };
  statusCalls.length = 0;
  await card.togglePublish({ id: 5, seq: 5, published_at: '2026-01-01T00:00:00.000Z' });
  publishResponse = { status: 200, body: { ok: true } };
  assert.equal(statusCalls.at(-1)[0], 'snapshots.unpublishOwnerOnly');
  assert.equal(statusCalls.at(-1)[1], true);
  assert.equal(card.publishingId, null);
});
