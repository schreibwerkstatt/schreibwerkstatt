// Karte «Geteilte Links»: das Ablaufdatum bleibt beim Speichern stehen, «Kopiert»
// erscheint nur bei Erfolg, und die Zahlen eines Links landen nicht beim nächsten.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
const sent = [];
globalThis.window = globalThis;
window.addEventListener = () => {};
window.removeEventListener = () => {};
window.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {} }), execCommand: () => false };
globalThis.Alpine = { data: (name, f) => { if (name === 'shareLinksCard') factory = f; }, store: () => ({ selectedBookId: '7' }) };
window.__app = { t: (k) => k, refreshShareLinkCounts() {} };
let clipboardOk = true;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  clipboard: { writeText: async () => { if (!clipboardOk) throw new Error('verweigert'); } },
} });
let respond = async () => ({});
globalThis.fetch = async (url, init) => {
  if (init?.body) sent.push(JSON.parse(init.body));
  return new Response(JSON.stringify(await respond(String(url))), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
globalThis.location = { origin: 'https://x.test' };

const { configureAppTimezone } = await import('../../public/js/utils/date.js');
configureAppTimezone('Europe/Zurich');
const { registerShareLinksCard } = await import('../../public/js/cards/share-links-card.js');
registerShareLinksCard();
const make = () => Object.assign(factory(), { loadLinks: async () => {} });

test('Ablaufdatum: öffnen und speichern verschiebt es nicht', async () => {
  const c = make();
  await c.startEdit({ token: 'a', expires_at: '2026-07-01T16:00:00.000Z', review: null });
  assert.equal(c.editExpiresAt, '2026-07-01T18:00');
  await c.saveEdit('a');
  assert.equal(sent.at(-1).expires_at, '2026-07-01T16:00:00.000Z');
});

test('«Kopiert» nur, wenn der Link in der Zwischenablage liegt', async () => {
  const c = make();
  clipboardOk = false;
  await c.copyLink('a');
  assert.equal(c.copiedToken, null);
  assert.equal(c.loadError, 'common.copyFailed');
  clipboardOk = true;
  await c.copyLink('a');
  assert.equal(c.copiedToken, 'a');
  clearTimeout(c._copiedTimer);
});

test('Statistik: späte Antwort des zuerst aufgeklappten Links fällt weg', async () => {
  const c = make();
  let release;
  const gate = new Promise((r) => { release = r; });
  respond = async (url) => {
    if (url.includes('/a/')) await gate;
    return url.includes('read-depth') ? { chapters: [{ chapter_id: url.includes('/a/') ? 1 : 2 }] } : { feedback: [] };
  };
  const first = c.toggleStats({ token: 'a' });
  await c.toggleStats({ token: 'b' });
  release();
  await first;
  assert.deepEqual(c.statsReadDepth, [{ chapter_id: 2 }]);
});

test('Bearbeiten schickt mit, welche Reviewer das Formular kannte', async () => {
  const c = make();
  await c.startEdit({ token: 'a', mode: 'review', review: { reviewers: [{ id: 3, name: 'Anna' }] } });
  await c.saveEdit('a');
  assert.deepEqual(sent.at(-1).known_reviewer_ids, [3]);
});

test('stiller Abgleich zieht auch Einleitung, Ablauf und Zielnamen nach', async () => {
  const c = make();
  c.links = [{ token: 'a', intro: 'alt', expires_at: null, page_name: 'Alt' }];
  respond = async () => [{ token: 'a', intro: 'neu', expires_at: '2027-01-01T00:00:00.000Z', page_name: 'Neu' }];
  await c._quietRefresh();
  assert.deepEqual([c.links[0].intro, c.links[0].page_name, c.links[0].expires_at], ['neu', 'Neu', '2027-01-01T00:00:00.000Z']);
});

test('stiller Abgleich, der von einem juengeren Laden ueberholt wird, faellt weg', async () => {
  const c = factory();
  let release;
  const gate = new Promise((r) => { release = r; });
  let n = 0;
  respond = async () => { if (n++ === 0) { await gate; return [{ token: 'alt' }]; } return [{ token: 'neu' }]; };
  const slow = c._quietRefresh();
  await c.loadLinks();
  release();
  await slow;
  assert.deepEqual(c.links.map(l => l.token), ['neu']);
});

test('Anlegen: Buch waehrend des Requests gewechselt, der Link landet nicht im neuen Buch', async () => {
  const c = make();
  let book = '7';
  const store = Alpine.store;
  Alpine.store = () => ({ selectedBookId: book });
  respond = async () => { book = '8'; return { token: 'x' }; };
  c.createKind = 'book';
  await c.createLink();
  Alpine.store = store;
  assert.deepEqual(c.links, []);
});

test('Anlegen: ein vorher gestarteter Abgleich lässt den neuen Link nicht verschwinden', async () => {
  const c = make();
  let release;
  const gate = new Promise((r) => { release = r; });
  respond = async (url) => {
    if (url.includes('book_id=')) { await gate; return []; }
    return { token: 'neu', kind: 'book' };
  };
  c.createKind = 'book';
  const refresh = c._quietRefresh();
  await c.createLink();
  release();
  await refresh;
  assert.deepEqual(c.links.map(l => l.token), ['neu']);
});

test('Anlegen: ein entwerteter Gesamt-Load bleibt nicht im Ladezustand hängen', async () => {
  const c = factory();
  let release;
  const gate = new Promise((r) => { release = r; });
  let reads = 0;
  respond = async (url) => {
    if (!url.includes('book_id=')) return { token: 'neu', kind: 'book' };
    reads += 1;
    if (reads === 1) { await gate; return [{ token: 'alt' }]; }
    return [{ token: 'neu' }, { token: 'alt' }];
  };
  c.createKind = 'book';
  const loading = c.loadLinks();
  await c.createLink();
  release();
  await loading;
  assert.equal(c.loadingLinks, false);
  assert.deepEqual(c.links.map(l => l.token), ['neu', 'alt']);
});

test('Anlegen: Fehler und Busy-Ende des alten Buchs bleiben nicht im neuen hängen', async () => {
  const c = make();
  let book = '7';
  let rejectOld;
  let resolveNew;
  let writes = 0;
  const store = Alpine.store;
  Alpine.store = () => ({ selectedBookId: book });
  respond = async () => {
    writes += 1;
    if (writes === 1) {
      book = '8';
      return new Promise((_, reject) => { rejectOld = reject; });
    }
    return new Promise((resolve) => { resolveNew = resolve; });
  };
  c.createKind = 'book';
  const oldCreate = c.createLink();
  // Der Lifecycle-Reset des neuen Buchs hat den alten Busy-/Fehlerstand gelöscht.
  c.creating = false;
  c.createError = '';
  const newCreate = c.createLink();
  rejectOld(Object.assign(new Error('alt fehlgeschlagen'), { code: 'DB_ERROR' }));
  await oldCreate;
  assert.equal(c.createError, '');
  assert.equal(c.creating, true, 'der neue Vorgang läuft noch');
  resolveNew({ token: 'neu', kind: 'book' });
  await newCreate;
  Alpine.store = store;
  assert.equal(c.creating, false);
});

test('Statistik: scheitert das Laden, steht ein Fehler statt leerer Zahlen', async () => {
  const c = make();
  const f = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"error_code":"DB_ERROR"}', { status: 500, headers: { 'Content-Type': 'application/json' } });
  await c.toggleStats({ token: 'a' });
  globalThis.fetch = f;
  assert.ok(c.loadError);
  assert.equal(c.expandedStatsToken, null);
});

test('Statistik: A → B → A lässt nur die zweite A-Antwort gelten und räumt alten Fehler', async () => {
  const c = make();
  let releaseOld;
  const oldGate = new Promise(r => { releaseOld = r; });
  let aCalls = 0;
  respond = async (url) => {
    if (url.includes('/a/')) {
      aCalls++;
      if (aCalls <= 2) {
        await oldGate;
        return url.includes('read-depth') ? { chapters: [{ chapter_id: 1 }] } : { feedback: [{ body: 'alt' }] };
      }
      return url.includes('read-depth') ? { chapters: [{ chapter_id: 99 }] } : { feedback: [{ body: 'neu' }] };
    }
    return url.includes('read-depth') ? { chapters: [{ chapter_id: 2 }] } : { feedback: [] };
  };
  const first = c.toggleStats({ token: 'a' });
  await c.toggleStats({ token: 'b' });
  c.loadError = 'alter Fehler';
  await c.toggleStats({ token: 'a' });
  assert.equal(c.loadError, '');
  releaseOld();
  await first;
  assert.deepEqual(c.statsReadDepth, [{ chapter_id: 99 }]);
  assert.deepEqual(c.statsFeedback, [{ body: 'neu' }]);
});

test('Kommentare: abgebrochener Wechsel markiert nichts als gelesen, erfolgreicher schon', async () => {
  const c = make();
  const link = { token: 't', kind: 'page', page_id: 7, unread_count: 3, mine: true };
  const marked = [];
  const f = globalThis.fetch;
  globalThis.fetch = async (url) => { marked.push(String(url)); return new Response('{}', { headers: { 'Content-Type': 'application/json' } }); };
  const oldApp = window.__app;
  try {
    const app = { currentPage: { id: 99 }, editMode: false, t: k => k, refreshShareCommentCounts() {}, gotoPageById: async () => {} };
    window.__app = app;
    await c.showCommentsForLink(link);
    assert.equal(link.unread_count, 3);
    assert.deepEqual(marked, []);

    app.gotoPageById = async (id) => { app.currentPage = { id }; };
    await c.showCommentsForLink(link);
    assert.equal(link.unread_count, 0);
    assert.equal(marked.length, 1);
    assert.match(marked[0], /mark_seen=1/);
  } finally {
    window.__app = oldApp;
    globalThis.fetch = f;
  }
});

test('Vorauswahl gilt einmal, auch wenn die Karte schon offen war', () => {
  const c = make();
  window.__app._shareLinksPrefill = { kind: 'chapter', id: 4 };
  c._applyPrefill({ kind: 'chapter', id: 4 });
  assert.equal(c.createChapterId, '4');
  assert.equal(window.__app._shareLinksPrefill, null);
});
