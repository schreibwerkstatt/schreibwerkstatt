// Neuladen des offenen Abschnitts (Aufwachen, Baum-Reload, SW-Meldung): bringt es
// einen neueren Stand, muss die Revisionsliste mitziehen. Der Stempel steht
// danach auf dem Remote-Stand — Collab-Feed und Drift-Probe melden diesen Save
// also nie mehr nach.
import test from 'node:test';
import assert from 'node:assert/strict';

const events = [];
globalThis.window = globalThis.window || globalThis;
globalThis.window.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { pageMethods } = await import('../../public/js/app/app-view/page.js');
const { contentRepo } = await import('../../public/js/repo/content.js');
const { appCollabMethods } = await import('../../public/js/app/app-collab.js');

const T1 = '2026-12-29T20:06:56.563Z';
const T2 = '2026-12-29T20:22:30.753Z';

function mkCtx(serverStamp, { fail = false } = {}) {
  events.length = 0;
  globalThis.fetch = async () => {
    if (fail) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ id: 7, html: '<p>Neu</p>', updated_at: serverStamp }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  };
  return {
    ...appCollabMethods,
    _refetchCurrentPage: pageMethods._refetchCurrentPage,
    _applyPageData(p, pd) { p.updated_at = pd.updated_at; return pd.html; },
    _showCollabToast() {},
    setStatus() {},
    t: (k) => k,
    currentPage: { id: 7, updated_at: T1 },
    editMode: false,
  };
}
const revisionEvents = () => events.filter(e => e.type === 'page-revisions:changed').map(e => e.detail.pageId);

test('Refetch mit neuerem Serverstand meldet die Revisionsliste', async () => {
  const ctx = mkCtx(T2);
  await ctx._refetchCurrentPage();
  assert.equal(ctx.currentPage.updated_at, T2);
  assert.deepEqual(revisionEvents(), [7]);
});

// Eigener Stempel nur für diesen Fall: das Repo merkt sich ihn über den Test hinaus.
const EIGEN = '2026-12-29T20:25:00.000Z';
test('Refetch nach eigenem Save meldet nicht ein zweites Mal, ein späterer fremder Stand schon', async () => {
  const ctx = mkCtx(EIGEN);
  await contentRepo.restoreRevision(7, 3);
  assert.deepEqual(revisionEvents(), [7], 'das Repo meldet den eigenen Write');
  await ctx._refetchCurrentPage();
  assert.equal(ctx.currentPage.updated_at, EIGEN);
  assert.deepEqual(revisionEvents(), [7]);
  const spaeter = mkCtx('2026-12-29T20:30:00.000Z');
  await spaeter._refetchCurrentPage();
  assert.deepEqual(revisionEvents(), [7]);
});

test('Refetch ohne Änderung lädt die Revisionsliste nicht neu', async () => {
  const ctx = mkCtx(T1);
  await ctx._refetchCurrentPage();
  assert.deepEqual(revisionEvents(), []);
});

test('Gescheiterter Refetch meldet nichts', async () => {
  const ctx = mkCtx(T2, { fail: true });
  const err = console.error;
  console.error = () => {};
  try { await ctx._refetchCurrentPage(); } finally { console.error = err; }
  assert.deepEqual(revisionEvents(), []);
});

// Beginnt das Schreiben, während das Nachladen läuft, darf die Antwort die Basis
// des Editors nicht vorrücken: der nächste Save überschriebe den fremden Stand.
test('Refetch: Edit-Modus begann während des Ladens → Basis bleibt, Stand geht über den Editor-Pull', async () => {
  const ctx = mkCtx(T2);
  let pulls = 0;
  ctx._pullRemoteIntoEditor = async () => { pulls++; };
  const p = ctx._refetchCurrentPage();
  ctx.editMode = true;
  await p;
  assert.equal(ctx.currentPage.updated_at, T1);
  assert.equal(pulls, 1);
});

test('Collab-Treffer in der Leseansicht meldet die Revisionsliste genau einmal', async () => {
  const ctx = mkCtx(T2);
  ctx._onCurrentPageRemoteEdit({ page_id: 7, kind: 'update', is_self: true });
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(revisionEvents(), [7]);
});

test('Collab-Treffer im Edit-Modus meldet die Revisionsliste', async () => {
  const ctx = mkCtx(T2);
  ctx.editMode = true;
  ctx._pullRemoteIntoEditor = () => {};
  ctx._onCurrentPageRemoteEdit({ page_id: 7, kind: 'update', is_self: true });
  assert.deepEqual(revisionEvents(), [7]);
});
