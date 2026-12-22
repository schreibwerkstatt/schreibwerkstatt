// Notebook-Editor, Rennen zwischen Save-Pfaden, Remote-Pull und Drafts anderer
// Tabs (edit/conflict.js, edit/save-guard.js, edit/lifecycle.js,
// edit/conflict-resolve.js, edit/save-pin.js):
//   P  `_pullRemoteIntoEditor` übernimmt nur einen echt neueren Server-Stand —
//      kein Rückfall auf einen älteren Stand, wenn während des GET ein Save
//      durchlief; parallele Auslöser holen nicht doppelt.
//   T  Drafts eines anderen Tabs überleben ✓, Verwerfen und den Save über einen
//      Seitenwechsel.
//   R  «Übernehmen» scheitert am Netz → Auflösung bleibt (Editor + Draft),
//      Fehlerklasse mit Retry.
//   B  Fallback-Draft trägt keine doppelten Block-IDs.
//   S  ✓ nach drei Nachspeicher-Runden sagt, warum der Editor offen bleibt.
// Doku: docs/notebook-editor.md («saveEdit», «Konflikt-Pipeline», «Remote-Stand
// in den offenen Edit holen»). Test-HTML sind statische Literale.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.DOMParser = class {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
};
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = window.matchMedia;

const lsMem = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsMem.has(k) ? lsMem.get(k) : null),
  setItem: (k, v) => { lsMem.set(k, String(v)); },
  removeItem: (k) => { lsMem.delete(k); },
  key: (i) => [...lsMem.keys()][i] ?? null,
  get length() { return lsMem.size; },
};
const ssMem = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (ssMem.has(k) ? ssMem.get(k) : null),
  setItem: (k, v) => { ssMem.set(k, String(v)); },
  removeItem: (k) => { ssMem.delete(k); },
};

const { contentRepo } = await import('../../public/js/repo/content.js');
const { notebookEditMethods } = await import('../../public/js/editor/notebook/edit.js');
const { readDraft, writeDraft, clearDraft } = await import('../../public/js/editor/draft-storage.js');
const { isNewerStamp } = await import('../../public/js/editor/notebook/edit/_shared.js');

const T1 = '2026-01-01T00:00:00Z';
const T2 = '2026-02-02T00:00:00Z';
const T3 = '2026-03-03T00:00:00Z';
const H1 = '<p data-bid="a">Eins</p>';
const H2 = '<p data-bid="a">Zwei</p>';
const H3 = '<p data-bid="a">Drei</p>';
const netError = () => new TypeError('Failed to fetch');

function setApp(id, extra = {}) {
  const statuses = [];
  const app = {
    editMode: true,
    editSaving: false,
    editDirty: false,
    focusActive: false,
    originalHtml: H1,
    currentPage: { id, name: 'A', updated_at: T1 },
    canEdit: () => true,
    t: (k) => k,
    setStatus(msg) { statuses.push(msg); },
    _syncPageStatsAfterSave() {},
    refreshPageAges() {},
    updatePageView() {},
    formatDate: (d) => String(d),
    $store: { shell: { uiLocale: 'de' } },
    statuses,
    ...extra,
  };
  window.__app = app;
  clearDraft(id);
  return app;
}

function ctxFor(el, extra = {}) {
  const calls = { teardown: 0, noteFailure: 0 };
  const ctx = Object.assign(Object.create(notebookEditMethods), {
    _getEditEl: () => el,
    _applyMergedToEditor(html) { el.innerHTML = html; },
    _clearAutosaveTimers() {},
    _filterFindingsAfterSave() {},
    _flushDraftSaveNow() {},
    _scheduleAutosave() {},
    _scheduleSaveRetry() {},
    _clearSaveRetry() {},
    _stopAutosave() {},
    _uninstallOnlineRetry() {},
    _uninstallFormatMarks() {},
    _historyClear() {},
    _historyReset() {},
    ...extra,
  });
  return { ctx, calls };
}

// Draft als Schreibstand eines anderen Tabs markieren (localStorage-Ablage).
function markForeign(pageId) {
  const key = [...lsMem.keys()].find((k) => {
    try { return JSON.parse(lsMem.get(k))?.html === readDraft(pageId)?.html; } catch { return false; }
  });
  lsMem.set(key, JSON.stringify({ ...JSON.parse(lsMem.get(key)), tab: 'fremder-tab' }));
}

function deferred() {
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  return { p, resolve };
}

// --- isNewerStamp -----------------------------------------------------------------

test('isNewerStamp: nur echt jüngere, lesbare Stempel', () => {
  assert.equal(isNewerStamp(T2, T1), true);
  assert.equal(isNewerStamp(T1, T2), false);
  assert.equal(isNewerStamp(T1, T1), false);
  assert.equal(isNewerStamp('kaputt', T1), false);
  assert.equal(isNewerStamp(T1, null), false);
});

// --- P: Pull ------------------------------------------------------------------------

test('P: Save läuft während des Pull-GET durch → älterer Remote-Stand setzt den Editor nicht zurück', async () => {
  const app = setApp(201);
  const el = document.createElement('div');
  el.innerHTML = H1;
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => {
    // Während des GET: eigener Save gelungen (Basis + DOM auf T2).
    el.innerHTML = H2;
    app.originalHtml = H2;
    app.currentPage.updated_at = T2;
    return { updated_at: T1, html: H1 };
  };
  await ctx._pullRemoteIntoEditor();
  assert.equal(el.innerHTML, H2);
  assert.equal(app.originalHtml, H2);
  assert.equal(app.currentPage.updated_at, T2);
});

test('P: Remote-Stempel älter als die Basis → nichts übernehmen', async () => {
  const app = setApp(202);
  app.originalHtml = H2;
  app.currentPage.updated_at = T2;
  const el = document.createElement('div');
  el.innerHTML = H2;
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: T1, html: H1 });
  await ctx._pullRemoteIntoEditor();
  assert.equal(el.innerHTML, H2);
  assert.equal(app.currentPage.updated_at, T2);
});

test('P: zwei Auslöser, Antworten in umgekehrter Reihenfolge → jüngster Stand gewinnt, kein Parallel-GET', async () => {
  const app = setApp(203);
  const el = document.createElement('div');
  el.innerHTML = H1;
  const { ctx } = ctxFor(el);
  const first = deferred();
  let loads = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  contentRepo.loadPage = async () => {
    loads++;
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (loads === 1) { await first.p; return { updated_at: T2, html: H2 }; }
      return { updated_at: T3, html: H3 };
    } finally { inFlight--; }
  };
  const p1 = ctx._pullRemoteIntoEditor();
  const p2 = ctx._pullRemoteIntoEditor();
  await new Promise((r) => setTimeout(r, 0));
  first.resolve();
  await Promise.all([p1, p2]);
  assert.equal(maxInFlight, 1, 'kein paralleler GET');
  assert.equal(app.currentPage.updated_at, T3);
  assert.equal(el.innerHTML, H3);
  assert.equal(app.originalHtml, H3);
});

// --- T: Drafts anderer Tabs ---------------------------------------------------------

test('T: _releaseDraftAfterSave lässt einen abweichenden Draft eines anderen Tabs unberührt', () => {
  setApp(204);
  writeDraft(204, '<p>fremd</p>', '<p>alt</p>', 't0');
  markForeign(204);
  notebookEditMethods._releaseDraftAfterSave(204, '<p>gespeichert</p>', { html: '<p data-bid="s">gespeichert</p>', updated_at: 't1' });
  const d = readDraft(204);
  assert.equal(d?.html, '<p>fremd</p>');
  assert.equal(d?.originalHtml, '<p>alt</p>', 'Basis des fremden Drafts bleibt');
  assert.equal(d?.originalUpdatedAt, 't0');
});

test('T: ✓ (saveEdit) behält den abweichenden Draft eines anderen Tabs', async () => {
  const app = setApp(205);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Eins und mehr</p>';
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: T1 });
  contentRepo.savePage = async (id, p) => {
    writeDraft(205, '<p>fremder Tab</p>', H1, T1);
    markForeign(205);
    return { updated_at: T2, html: p.html };
  };
  await ctx.saveEdit();
  assert.equal(app.editMode, false, 'Session abgebaut');
  assert.equal(readDraft(205)?.html, '<p>fremder Tab</p>');
});

test('T: Verwerfen behält den abweichenden Draft eines anderen Tabs, räumt den eigenen', async () => {
  const app = setApp(206);
  const el = document.createElement('div');
  el.innerHTML = H1;
  const { ctx } = ctxFor(el);
  writeDraft(206, '<p>fremder Tab, verworfen</p>', H1, T1);
  markForeign(206);
  await ctx.cancelEdit();
  assert.equal(app.editMode, false);
  assert.equal(readDraft(206)?.html, '<p>fremder Tab, verworfen</p>');

  setApp(206);
  writeDraft(206, '<p>eigener</p>', H1, T1);
  await ctx.cancelEdit();
  assert.equal(readDraft(206), null);
});

// --- R: Auflösung übernehmen scheitert am Netz ----------------------------------------

test('R: submitConflictResolution, Netzfehler → Auflösung im Editor + Draft, Fehlerklasse über _noteSaveFailure', async () => {
  const app = setApp(207);
  app.originalHtml = '<p data-bid="a">Basis</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">lokal</p>';
  const { ctx, calls } = ctxFor(el, {
    _noteSaveFailure() { calls.noteFailure++; app.saveFailKind = 'network'; return 'netz'; },
    _rescheduleAutosave() {},
  });
  app.conflictResolution = {
    pageId: 207, session: 0, source: 'main',
    merged: [{ bid: 'a', conflict: { local_html: '<p data-bid="a">lokal</p>', remote_html: '<p data-bid="a">remote</p>' } }],
    conflicts: [{ bid: 'a' }],
    decisions: { a: 'local' },
    remoteUpdatedAt: T2,
    remoteHtml: '<p data-bid="a">remote</p>',
  };
  contentRepo.savePage = async () => { throw netError(); };
  await ctx.submitConflictResolution();
  assert.equal(calls.noteFailure, 1);
  assert.equal(app.statuses.at(-1), 'netz');
  const d = readDraft(207);
  assert.equal(d?.html, '<p data-bid="a">lokal</p>');
  assert.equal(d?.originalHtml, '<p data-bid="a">remote</p>', 'Draft baut auf dem Remote-Stand auf');
  assert.equal(d?.originalUpdatedAt, T2);
  assert.equal(app.originalHtml, '<p data-bid="a">remote</p>');
  assert.equal(app.currentPage.updated_at, T2);
  assert.equal(app.editDirty, true);
  assert.equal(app.conflictResolution, null, 'Modal zu, die Auflösung steht im Editor');
});

// --- B: Block-IDs im Fallback-Draft ---------------------------------------------------

test('B: _keepPinnedDraft schreibt keine doppelten Block-IDs in den Draft', () => {
  const app = setApp(208);
  app.originalHtml = '<p data-bid="aaaaaaaaaaaaaaaa">Eins</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="aaaaaaaaaaaaaaaa">Eins</p><p data-bid="aaaaaaaaaaaaaaaa">Neu</p>';
  const { ctx } = ctxFor(el);
  ctx._keepPinnedDraft({ pageId: 208, session: 0, html: el.innerHTML, baseHtml: app.originalHtml, baseUpdatedAt: T1, startedAt: Date.now() });
  const html = readDraft(208)?.html || '';
  const ids = [...html.matchAll(/data-bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, 2, 'IDs eindeutig');
});

// --- S: ✓ nach den Nachspeicher-Runden ------------------------------------------------

test('S: ✓, während jedes PUT weitergetippt → nach drei Runden Hinweis statt leerer Statuszeile', async () => {
  const app = setApp(209);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Eins x</p>';
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  let puts = 0;
  contentRepo.savePage = async (id, p) => {
    puts++;
    el.innerHTML = el.innerHTML.replace('</p>', ' x</p>');
    return { updated_at: `2026-0${puts + 1}-01T00:00:00Z`, html: p.html };
  };
  await ctx.saveEdit();
  assert.equal(puts, 4);
  assert.equal(app.editMode, true, 'Editor bleibt offen');
  assert.equal(app.statuses.at(-1), 'edit.typedDuringSave');
});
