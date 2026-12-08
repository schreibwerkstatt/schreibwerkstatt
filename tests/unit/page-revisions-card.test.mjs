// Revisionsliste (pageRevisionsCard) ohne Browser: beim Wechsel auf einen
// anderen Abschnitt verschwindet die Liste des alten sofort — nicht erst, wenn
// die Antwort des neuen da ist. Sonst zeigt die Leiste waehrend des Ladens
// Revisionen eines fremden Abschnitts (Klick → REVISION_NOT_FOUND), und
// «Weitere laden» schickt den Cursor des alten Abschnitts an den neuen.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
globalThis.window = globalThis.window || {};
window.Alpine = { data: (name, f) => { if (name === 'pageRevisionsCard') factory = f; }, store: () => ({ uiLocale: 'de' }) };
globalThis.Alpine = window.Alpine;
window.__app = { t: (k) => k, currentPage: null, setStatus() {} };
window.addEventListener = window.addEventListener || (() => {});
window.dispatchEvent = window.dispatchEvent || (() => true);
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { registerPageRevisionsCard } = await import('../../public/js/cards/page-revisions-card.js');
registerPageRevisionsCard();

function card() {
  const c = factory();
  c.$refs = {};
  c.$nextTick = (fn) => fn();
  return c;
}

const rev = (id, at) => ({ id, page_id: 0, created_at: at, chars: 10, source: 'main' });

function deferredFetch() {
  const pending = [];
  globalThis.fetch = (url) => new Promise((resolve) => {
    pending.push({ url, answer: (body) => resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body }) });
  });
  return pending;
}

test('Seitenwechsel leert die Liste des alten Abschnitts sofort', async () => {
  const c = card();
  const pending = deferredFetch();
  const first = c.loadRevisions(1);
  pending.shift().answer({ revisions: [rev(11, '2026-12-01T10:00:00.000Z')], has_more: true, older: rev(10, '2026-12-01T09:00:00.000Z'), total: 101 });
  await first;
  assert.equal(c.revisions.length, 1);

  const second = c.loadRevisions(2);
  assert.deepEqual(c.revisions, [], 'alte Revisionen stehen noch in der Liste');
  assert.equal(c.hasMore, false);
  assert.equal(c.older, null);
  assert.equal(c.total, 0);
  pending.shift().answer({ revisions: [rev(21, '2026-12-02T10:00:00.000Z')], has_more: false, total: 1 });
  await second;
  assert.deepEqual(c.revisions.map((r) => r.id), [21]);
});

test('«Weitere laden» wartet, solange der Abschnitt noch laedt', async () => {
  const c = card();
  const pending = deferredFetch();
  const first = c.loadRevisions(1);
  pending.shift().answer({ revisions: [rev(11, '2026-12-01T10:00:00.000Z')], has_more: true, older: rev(10, '2026-12-01T09:00:00.000Z'), total: 101 });
  await first;
  const second = c.loadRevisions(2);
  const more = c.loadMore();
  const urls = pending.map((p) => p.url);
  for (const p of pending.splice(0)) p.answer({ revisions: [], has_more: false, total: 0 });
  await Promise.all([second, more]);
  assert.equal(urls.length, 1, 'loadMore hat waehrend des Ladens angefragt: ' + urls.join(', '));
  assert.ok(!urls[0].includes('before='));
});

test('Restore auf den aktuellen Stand meldet «bereits aktuell» und laedt nichts nach', async () => {
  const c = card();
  c._pageId = 5;
  let refetched = false;
  const status = [];
  window.__app = { ...window.__app, currentPage: { id: 5 }, canEdit: () => true, editMode: false, focusActive: false,
    formatDate: (s) => s, appConfirm: async () => true,
    _refetchCurrentPage: async () => { refetched = true; },
    setStatus: (msg) => status.push(msg) };
  globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' },
    json: async () => ({ ok: true, unchanged: true, restored_from: 3, page: { id: 5 } }) });
  await c.restore(rev(3, '2026-12-01T10:00:00.000Z'));
  assert.deepEqual(status, ['editor.revisions.restoreUnchanged']);
  assert.equal(refetched, false);
});
