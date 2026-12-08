// Offline-Zwischenstände des Notebook-Editors (public/js/repo/offline-revisions.js,
// docs/revisionen.md → «Offline-Zwischenstände»).
//
// DIE INVARIANTEN:
//   1. Der erste Offline-Draft eines Abschnitts setzt nur den Anker (der Stand
//      davor liegt auf dem Server); danach höchstens alle 15 min ein
//      Zwischenstand in IndexedDB, mit Entstehungszeit.
//   2. Ein gelungener Save beendet die Offline-Sitzung: die nächste beginnt
//      wieder mit einem Anker, nicht mit einem sofortigen Zwischenstand.
//   3. Je Abschnitt gedeckelt (ältester fällt); fremdes Konto sieht nichts.
//   4. Nachreichen je Abschnitt in Zeitreihenfolge; Server-Antwort (2xx/4xx
//      ausser 401) räumt, Netzfehler/5xx/401 lässt liegen.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const M = await import('../../public/js/repo/offline-revisions.js');

function fakeStore() {
  const db = new Map();
  return {
    db,
    usable: () => true,
    getAll: async () => [...db.values()].map((v) => structuredClone(v)),
    put: async (rec) => { db.set(rec.sid, structuredClone(rec)); },
    del: async (sid) => { db.delete(sid); },
  };
}

const MIN = 60_000;
const T0 = Date.parse('2026-11-27T11:41:00.000Z');

function setup(owner = 'a@x') {
  const store = fakeStore();
  M.initOfflineRevisions(store);
  M.setOfflineRevisionsOwner(owner);
  M._resetOfflineAnchors();
  return store;
}

test('Anker, dann höchstens alle 15 min ein Zwischenstand mit Entstehungszeit', async () => {
  const store = setup();
  assert.equal(await M.noteOfflineDraft(7, '<p>a</p>', T0), false, 'erster Offline-Draft: nur Anker');
  assert.equal(await M.noteOfflineDraft(7, '<p>ab</p>', T0 + 5 * MIN), false);
  assert.equal(await M.noteOfflineDraft(7, '<p>abc</p>', T0 + 15 * MIN), true);
  assert.equal(await M.noteOfflineDraft(7, '<p>abcd</p>', T0 + 20 * MIN), false);
  assert.equal(await M.noteOfflineDraft(7, '<p>abcde</p>', T0 + 31 * MIN), true);
  const recs = [...store.db.values()].sort((a, b) => a.at.localeCompare(b.at));
  assert.deepEqual(recs.map((r) => [r.pageId, r.html, r.at]), [
    [7, '<p>abc</p>', new Date(T0 + 15 * MIN).toISOString()],
    [7, '<p>abcde</p>', new Date(T0 + 31 * MIN).toISOString()],
  ]);
});

test('gelungener Save beendet die Sitzung: nächster Ausfall beginnt mit Anker', async () => {
  const store = setup();
  await M.noteOfflineDraft(7, '<p>a</p>', T0);
  M.endOfflineSession(7);
  assert.equal(await M.noteOfflineDraft(7, '<p>b</p>', T0 + 60 * MIN), false);
  assert.equal(store.db.size, 0);
});

test('Deckel je Abschnitt; fremdes Konto sieht nichts', async () => {
  const store = setup();
  await M.noteOfflineDraft(7, '<p>0</p>', T0);
  for (let i = 1; i <= M.OFFLINE_SNAPSHOTS_PER_PAGE + 3; i++) {
    await M.noteOfflineDraft(7, `<p>${i}</p>`, T0 + i * 15 * MIN);
  }
  const recs = [...store.db.values()].sort((a, b) => a.at.localeCompare(b.at));
  assert.equal(recs.length, M.OFFLINE_SNAPSHOTS_PER_PAGE);
  assert.equal(recs[0].html, '<p>4</p>');
  M.setOfflineRevisionsOwner('b@x');
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(url); return { ok: true, status: 200, json: async () => ({}) }; };
  await M.flushOfflineRevisions();
  assert.equal(sent.length, 0);
});

test('Nachreichen: je Abschnitt in Zeitreihenfolge, Antwort räumt, Netzfehler/5xx lässt liegen', async () => {
  const store = setup();
  await M.noteOfflineDraft(7, '<p>a</p>', T0);
  await M.noteOfflineDraft(7, '<p>b</p>', T0 + 30 * MIN);
  // Ablage-Reihenfolge ≠ Zeitreihenfolge (anderer Tab): gesendet wird nach Zeit.
  await store.put({ sid: 'a@x|7|früh', owner: 'a@x', pageId: 7, html: '<p>früh</p>', at: new Date(T0 + 10 * MIN).toISOString() });
  await M.noteOfflineDraft(8, '<p>x</p>', T0);
  await M.noteOfflineDraft(8, '<p>y</p>', T0 + 16 * MIN);
  await M.noteOfflineDraft(9, '<p>z0</p>', T0);
  await M.noteOfflineDraft(9, '<p>z</p>', T0 + 16 * MIN);
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    if (url.includes('/8/')) return { ok: false, status: 503, json: async () => ({}) };
    if (url.includes('/9/')) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ inserted: 1, skipped: 0 }) };
  };
  await M.flushOfflineRevisions();
  const p7 = sent.find((s) => s.url === '/content/pages/7/offline-revisions');
  assert.ok(p7);
  assert.deepEqual(p7.body.revisions.map((r) => r.html), ['<p>früh</p>', '<p>b</p>']);
  const left = [...store.db.values()].map((r) => r.pageId).sort();
  assert.deepEqual(left, [8], '7 gesendet, 9 vom Server abgewiesen (weg), 8 bleibt bei 503');

  store.db.clear();
  M._resetOfflineAnchors();
  await M.noteOfflineDraft(5, '<p>a</p>', T0);
  await M.noteOfflineDraft(5, '<p>b</p>', T0 + 15 * MIN);
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await M.flushOfflineRevisions();
  assert.equal(store.db.size, 1, 'Netzfehler: bleibt liegen');
});

// Ein Durchgang je Abschnitt darf das Body-Limit des Servers (10 MB) nicht
// sprengen: grosse Zwischenstände gehen in mehreren Anfragen. Eine 413 räumt
// nur einen einzelnen Eintrag (der passt nie), nie einen ganzen Stapel.
test('Nachreichen: nach Grösse aufgeteilt; 413 räumt nur einen Einzel-Eintrag', async () => {
  const store = setup();
  const big = (c) => `<p>${c.repeat(1_500_000)}</p>`;
  for (let i = 0; i < 4; i++) {
    await store.put({ sid: `a@x|7|${i}`, owner: 'a@x', pageId: 7, html: big(String(i)), at: new Date(T0 + i * 15 * MIN).toISOString() });
  }
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    bodies.push(init.body.length);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await M.flushOfflineRevisions();
  assert.ok(bodies.length >= 2, `in mehreren Anfragen: ${bodies.length}`);
  assert.ok(bodies.every((n) => n <= M.OFFLINE_FLUSH_MAX_BYTES + 1024), `jede Anfrage unter dem Deckel: ${bodies}`);
  assert.equal(store.db.size, 0);

  // Einzelner Eintrag über dem Server-Limit: 413 räumt ihn.
  await store.put({ sid: 'a@x|8|0', owner: 'a@x', pageId: 8, html: '<p>riesig</p>', at: new Date(T0).toISOString() });
  globalThis.fetch = async () => ({ ok: false, status: 413, json: async () => ({}) });
  await M.flushOfflineRevisions();
  assert.equal(store.db.size, 0, 'Einzel-Eintrag mit 413 geräumt');
});

test('Nachreichen: 413 auf einen Stapel räumt nichts', async () => {
  const store = setup();
  await M.noteOfflineDraft(7, '<p>a</p>', T0);
  await M.noteOfflineDraft(7, '<p>b</p>', T0 + 15 * MIN);
  await M.noteOfflineDraft(7, '<p>c</p>', T0 + 30 * MIN);
  globalThis.fetch = async () => ({ ok: false, status: 413, json: async () => ({}) });
  await M.flushOfflineRevisions();
  assert.equal(store.db.size, 2, 'Stapel bleibt liegen');
});

// Der aktuelle Stand des Abschnitts muss vor seinen Zwischenständen auf dem
// Server sein — sonst wäre ein Zwischenstand kurz die jüngste Revision.
test('Nachreichen wartet auf einen offenen Save des Abschnitts', async () => {
  const store = setup();
  await M.noteOfflineDraft(7, '<p>a</p>', T0);
  await M.noteOfflineDraft(7, '<p>b</p>', T0 + 15 * MIN);
  await M.noteOfflineDraft(8, '<p>x</p>', T0);
  await M.noteOfflineDraft(8, '<p>y</p>', T0 + 15 * MIN);
  const pending = new Set([7]);
  M.setOfflineRevisionsPendingCheck(async (pageId) => pending.has(Number(pageId)));
  const sent = [];
  globalThis.fetch = async (url) => { sent.push(url); return { ok: true, status: 200, json: async () => ({}) }; };
  try {
    await M.flushOfflineRevisions();
    assert.deepEqual(sent, ['/content/pages/8/offline-revisions']);
    assert.deepEqual([...store.db.values()].map((r) => r.pageId), [7]);
    pending.clear();
    await M.flushOfflineRevisions();
    assert.deepEqual(sent.at(-1), '/content/pages/7/offline-revisions');
    assert.equal(store.db.size, 0);
  } finally {
    M.setOfflineRevisionsPendingCheck(null);
  }
});
