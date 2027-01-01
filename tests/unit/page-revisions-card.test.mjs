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

// Angeheftete Revision weit hinter dem geladenen Fenster: ‹/› im Viewer gehen
// von dort Save fuer Save weiter — die Karte laedt die Liste bis zu ihr nach,
// statt die Pfeile auszugrauen.
test('Viewer: ‹/› an einer angehefteten Revision ausserhalb des Fensters', async () => {
  const c = card();
  c._pageId = 7;
  const all = [rev(60, '2026-12-05T10:00:00.000Z'), rev(55, '2026-12-04T10:00:00.000Z'),
    rev(50, '2026-11-01T10:00:00.000Z'), rev(49, '2026-10-01T10:00:00.000Z')];
  all[2].pinned = 1;
  c.revisions = [all[0]];
  c.hasMore = true;
  c.older = all[1];
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    const json = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });
    const detail = /\/revisions\/(\d+)$/.exec(url);
    if (detail) {
      const id = Number(detail[1]);
      const i = all.findIndex((r) => r.id === id);
      return json({ revision: { ...all[i], body_html: `<p>${id}</p>` }, prev: all[i + 1] || null });
    }
    const before = /before_id=(\d+)/.exec(url);
    const from = before ? all.findIndex((r) => r.id === Number(before[1])) + 1 : 0;
    const page = all.slice(from, from + 1);
    return json({ revisions: page, has_more: from + 1 < all.length, older: all[from + 1] || null, total: all.length });
  };
  await c.openViewer(all[2]);
  assert.equal(c.hasPrevRev(), true, '‹ aus');
  assert.equal(c.hasNextRev(), true, '› aus');
  await c.gotoRev('next');
  assert.equal(c.viewerRev.id, 55);
  await c.gotoRev('prev');
  assert.equal(c.viewerRev.id, 50);
  await c.gotoRev('prev');
  assert.equal(c.viewerRev.id, 49);
});

// Restore schickt den Stempel der Seite, wie der User sie sah. Hat inzwischen
// jemand anders gespeichert (409 PAGE_CONFLICT), fragt die Karte nach; «ja»
// erzwingt den Restore ohne Stempel, «nein» schreibt nichts.
for (const force of [true, false]) {
  test(`Restore gegen neueren Stand: Rückfrage, ${force ? 'erzwungen ohne Stempel' : 'abgebrochen'}`, async () => {
    const c = card();
    c._pageId = 5;
    const bodies = [];
    const confirms = [];
    const status = [];
    window.__app = { ...window.__app, currentPage: { id: 5, updated_at: '2026-12-01T10:00:00.000Z' }, canEdit: () => true,
      editMode: false, focusActive: false, formatDate: (s) => s,
      t: (k, p) => (p ? `${k}:${JSON.stringify(p)}` : k),
      appConfirm: async ({ message }) => { confirms.push(message); return confirms.length === 1 ? true : force; },
      _refetchCurrentPage: async () => {}, setStatus: (msg) => status.push(msg) };
    globalThis.fetch = async (url, opts) => {
      if (!String(url).includes('/restore')) return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) };
      bodies.push(opts?.body ? JSON.parse(opts.body) : null);
      if (bodies.length === 1) {
        return { ok: false, status: 409, headers: { get: () => 'application/json' },
          json: async () => ({ error_code: 'PAGE_CONFLICT', server_editor_name: 'Bea', server_is_self: false }) };
      }
      return { ok: true, status: 200, headers: { get: () => 'application/json' },
        json: async () => ({ ok: true, restored_from: 3, page: { id: 5 } }) };
    };
    await c.restore(rev(3, '2026-11-01T10:00:00.000Z'));
    assert.deepEqual(bodies[0], { expected_updated_at: '2026-12-01T10:00:00.000Z' });
    assert.equal(confirms.length, 2);
    assert.equal(confirms[1], 'editor.revisions.restoreConflict:{"user":"Bea"}');
    if (force) {
      assert.equal(bodies.length, 2);
      assert.equal(bodies[1], null, 'erzwungener Restore trägt keinen Stempel');
      assert.deepEqual(status, ['editor.revisions.restored']);
    } else {
      assert.equal(bodies.length, 1);
      assert.deepEqual(status, []);
    }
  });
}

test('Personen-Filter: der autorlose Ausgangsstand ist keine zweite Person', () => {
  const c = card();
  const by = (id, user_email) => ({ ...rev(id, '2026-12-01T10:00:00.000Z'), user_email });
  window.__app.userDisplayName = (e) => e;
  c.revisions = [by(2, 'a@example.com'), by(1, null)];
  assert.equal(c.hasUserChoice(), false);
  c.revisions = [by(3, 'b@example.com'), by(2, 'a@example.com'), by(1, null)];
  assert.equal(c.hasUserChoice(), true);
});
