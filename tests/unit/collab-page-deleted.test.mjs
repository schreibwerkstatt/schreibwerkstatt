// Abschnitt in einem anderen Tab desselben Browsers gelöscht (repo/content.js
// #deletePage → tab-bus.js `page-deleted` → app-collab-stream.js#_onTabEvent):
//   - der Tab-Kanal meldet die Löschung (Server-Anstoss und /changes filtern das
//     eigene Gerät heraus, ein Nachbartab erführe es sonst erst beim Neuladen),
//   - der empfangende Tab behandelt sie wie eine fremde Löschung: Bucheditor
//     über EVT.PAGE_REMOTE_CHANGED (kind 'delete'), offener Abschnitt wird
//     geschlossen,
//   - ungespeicherte Arbeit im offenen Editor geht nicht verloren: der Entwurf
//     wandert in die Sicherungen (wie der 404-Pfad der Outbox), statt gelöscht
//     zu werden.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

mock.timers.enable({ apis: ['setTimeout'] });

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)); },
  removeItem: (k) => { ls.delete(k); },
  key: (i) => [...ls.keys()][i] ?? null,
  get length() { return ls.size; },
};
const events = [];
globalThis.window = globalThis.window || {
  addEventListener() {}, removeEventListener() {},
  dispatchEvent(e) { events.push(e); return true; },
};
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { contentRepo } = await import('../../public/js/repo/content.js');
const { appCollabMethods } = await import('../../public/js/app/app-collab.js');
const { appCollabStreamMethods } = await import('../../public/js/app/app-collab-stream.js');
const { writeDraft, readDraft, listDraftBackups } = await import('../../public/js/editor/draft-storage.js');

test('deletePage meldet die Löschung an die anderen Tabs', async () => {
  const got = [];
  const peer = new BroadcastChannel('sw-tab-events');
  peer.onmessage = (e) => got.push(e.data);
  globalThis.fetch = async () => ({ ok: true, status: 204, json: async () => null, headers: { get: () => null } });
  await contentRepo.deletePage(41, { bookId: 3 });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  peer.close();
  assert.ok(got.some((m) => m.type === 'page-deleted' && m.pageId === 41 && Number(m.bookId) === 3), JSON.stringify(got));
});

function makeCtx({ currentPage = null, editMode = false } = {}) {
  const ctx = {
    currentPage, editMode, statusCalls: [], resets: 0, removed: [],
    $store: { nav: { selectedBookId: 3 }, collab: { recentRemoteEdits: new Map(), collabToast: null, _collabToastTimer: null } },
    t: (k) => k,
    setStatus(msg) { this.statusCalls.push(msg); },
    resetPage() { this.resets++; this.currentPage = null; this.editMode = false; },
    _removePageFromTree(id) { this.removed.push(id); },
    _refreshTokEstsFor() {},
    _scheduleTreeCatchUp() {},
    _refreshRescueCount() {},
    ...appCollabMethods,
    ...appCollabStreamMethods,
  };
  return ctx;
}

test('Tab-Kanal page-deleted: Bucheditor-Ereignis + offener Abschnitt schliesst', () => {
  events.length = 0;
  const ctx = makeCtx({ currentPage: { id: 42 } });
  ctx._onTabEvent({ type: 'page-deleted', bookId: 3, pageId: 42 });
  assert.equal(ctx.resets, 1);
  assert.ok(events.some((e) => e.detail?.pageId === 42 && e.detail?.kind === 'delete'));
});

test('Löschung des offenen Abschnitts mit ungespeicherter Arbeit → Entwurf landet in den Sicherungen', () => {
  const ctx = makeCtx({ currentPage: { id: 43 }, editMode: true });
  writeDraft(43, '<p>ungespeichert</p>', '<p>basis</p>', '2026-01-01T00:00:00Z');
  ctx._onTabEvent({ type: 'page-deleted', bookId: 3, pageId: 43 });
  assert.equal(readDraft(43), null, 'kein wartender Entwurf mehr');
  assert.ok(listDraftBackups().some((b) => b.pageId === 43 && b.kind === 'orphan' && b.html.includes('ungespeichert')));
});
