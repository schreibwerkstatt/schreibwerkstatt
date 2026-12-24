// Soft-Edit-Lock (public/js/app/app-collab-lock.js):
//   - Der Hinweis «X bearbeitet diesen Abschnitt» gehört zu Abschnitt + Edit-
//     Session: er trägt die pageId und fällt mit dem Lock-Abbau der Session
//     (`_releaseEditLock` aus `_teardownEditSession`), statt auf dem nächsten
//     Abschnitt oder in der Leseansicht stehen zu bleiben.
//   - Der Lock gilt je Konto, nicht je Tab: schliesst ein zweiter eigener Tab
//     seinen Edit, löscht sein DELETE auch den Lock dieses Tabs. Der Heartbeat
//     bekommt dann 404 und holt den Lock neu, statt ohne Lock weiterzulaufen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appCollabLockMethods } from '../../public/js/app/app-collab-lock.js';

function makeCtx(responses) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    const r = responses.shift() || { status: 200, body: { lock: { page_id: 9 } } };
    return { ok: r.status < 300, status: r.status, json: async () => r.body || {} };
  };
  const ctx = {
    editMode: true,
    currentPage: { id: 9 },
    userDisplayName: (e) => e,
    $store: { collab: { foreignEditLock: null, _currentEditLock: null, _lockHeartbeatTimer: null } },
    ...appCollabLockMethods,
  };
  return { ctx, calls };
}

test('fremder Lock: Hinweis trägt den Abschnitt und fällt mit dem Lock-Abbau der Session', async () => {
  const { ctx } = makeCtx([{ status: 423, body: { locked_by_email: 'anna@x', reason: 'edit', expires_at: '2026-01-01T00:30:00Z' } }]);
  await ctx._acquireEditLock(9);
  assert.equal(ctx.$store.collab.foreignEditLock?.pageId, 9);
  ctx._releaseEditLock(9);
  assert.equal(ctx.$store.collab.foreignEditLock, null);
});

test('Heartbeat 404 (eigener Lock von einem anderen eigenen Tab gelöscht) → Lock wird neu geholt', async () => {
  const { ctx, calls } = makeCtx([{ status: 404, body: { error_code: 'LOCK_NOT_FOUND' } }, { status: 200, body: { lock: { page_id: 9 } } }]);
  ctx.$store.collab._currentEditLock = { page_id: 9 };
  await ctx._sendLockHeartbeat(9);
  await new Promise((r) => setImmediate(r));
  assert.ok(calls.some((c) => c.url === '/books/pages/9/lock' && c.method === 'POST'), JSON.stringify(calls));
  assert.deepEqual(ctx.$store.collab._currentEditLock, { page_id: 9 });
  ctx._releaseEditLock(9);
});

test('Heartbeat 404 nach dem Verlassen des Abschnitts holt keinen Lock', async () => {
  const { ctx, calls } = makeCtx([{ status: 404 }]);
  ctx.$store.collab._currentEditLock = { page_id: 9 };
  ctx.currentPage = { id: 10 };
  await ctx._sendLockHeartbeat(9);
  assert.equal(calls.filter((c) => c.method === 'POST' && c.url === '/books/pages/9/lock').length, 0);
});
