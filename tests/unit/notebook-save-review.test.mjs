// Notebook-Editor, Save-/Konflikt-Pfade (edit/lifecycle.js, edit/save-pin.js,
// edit/conflict.js, edit/conflict-resolve.js): Fehlerpfade über einen
// Seitenwechsel, Basis-Vorrücken beim stillen Merge, Statuszeile nach dem
// Auflösungs-Modal, Abbrechen während «Übernehmen», gescheitertes Nachspeichern
// nach dem Merge, ✓ nach stillem 409-Re-Merge, Autosave nach «Nein», Session-
// Token gegen A→B→A. Doku: docs/notebook-editor.md («saveEdit», «Konflikt-
// Pipeline»). Test-HTML sind statische Literale — kein XSS-Risiko.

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
globalThis.localStorage = globalThis.localStorage || {
  getItem: (k) => (lsMem.has(k) ? lsMem.get(k) : null),
  setItem: (k, v) => { lsMem.set(k, String(v)); },
  removeItem: (k) => { lsMem.delete(k); },
  key: (i) => [...lsMem.keys()][i] ?? null,
  get length() { return lsMem.size; },
};
const ssMem = new Map();
globalThis.sessionStorage = globalThis.sessionStorage || {
  getItem: (k) => (ssMem.has(k) ? ssMem.get(k) : null),
  setItem: (k, v) => { ssMem.set(k, String(v)); },
  removeItem: (k) => { ssMem.delete(k); },
};

const { contentRepo } = await import('../../public/js/repo/content.js');
const { notebookEditMethods } = await import('../../public/js/editor/notebook/edit.js');
const { readDraft, writeDraft, clearDraft } = await import('../../public/js/editor/draft-storage.js');

const conflict409 = () => Object.assign(new Error('conflict'), {
  status: 409, code: 'PAGE_CONFLICT', body: { server_editor_name: 'Carol', server_updated_at: '2026-04-04T00:00:00Z' },
});
const netError = () => new TypeError('Failed to fetch');

function setApp(id) {
  const statuses = [];
  const app = {
    editMode: true,
    editSaving: false,
    focusActive: false,
    originalHtml: '<p data-bid="a">Anfang mit etwas Text</p><p data-bid="b">Mitte</p>',
    currentPage: { id, name: 'A', updated_at: '2026-01-01T00:00:00Z' },
    canEdit: () => true,
    t: (k) => k,
    setStatus(msg) { statuses.push(msg); },
    _syncPageStatsAfterSave() {},
    refreshPageAges() {},
    updatePageView() {},
    formatDate: (d) => String(d),
    $store: { shell: { uiLocale: 'de' } },
    statuses,
  };
  window.__app = app;
  clearDraft(id);
  return app;
}

function ctxFor(el, extra = {}) {
  const calls = { teardown: 0, schedule: 0, noteFailure: 0 };
  const ctx = Object.assign(Object.create(notebookEditMethods), {
    _getEditEl: () => el,
    _applyMergedToEditor(html) { el.innerHTML = html; },
    _clearAutosaveTimers() {},
    _filterFindingsAfterSave() {},
    _flushDraftSaveNow() {},
    _scheduleAutosave() { calls.schedule++; },
    _scheduleSaveRetry() {},
    _clearSaveRetry() {},
    _teardownEditSession() { calls.teardown++; window.__app.editMode = false; },
    ...extra,
  });
  return { ctx, calls };
}

function switchAway(app) {
  app.currentPage = { id: 999, name: 'B', updated_at: '2026-03-03T00:00:00Z' };
  app.originalHtml = '<p>B</p>';
}

// --- Befund 1: Fehlerpfad nach Seitenwechsel überschreibt neueren Draft nicht --

test('saveEdit: PUT scheitert nach Seitenwechsel → neuerer Draft (Teardown-Flush) bleibt', async () => {
  const app = setApp(101);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  contentRepo.savePage = async () => {
    // Weitergetippt, dann Abschnitt gewechselt: resetPage → Teardown → Flush.
    writeDraft(101, '<p data-bid="a">Anfang mit etwas Text eins zwei drei</p><p data-bid="b">Mitte</p>', app.originalHtml, app.currentPage.updated_at);
    switchAway(app);
    throw netError();
  };
  await ctx.saveEdit();
  assert.equal(readDraft(101)?.html, '<p data-bid="a">Anfang mit etwas Text eins zwei drei</p><p data-bid="b">Mitte</p>');
});

test('saveEdit: Seitenwechsel während Pre-Check → neuerer Draft bleibt', async () => {
  const app = setApp(102);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => {
    writeDraft(102, '<p data-bid="a">neuer</p>', app.originalHtml, app.currentPage.updated_at);
    switchAway(app);
    return { updated_at: '2026-01-01T00:00:00Z' };
  };
  let puts = 0;
  contentRepo.savePage = async () => { puts++; return {}; };
  await ctx.saveEdit();
  assert.equal(puts, 0);
  assert.equal(readDraft(102)?.html, '<p data-bid="a">neuer</p>');
});

test('saveEdit: Seitenwechsel ohne neueren Draft → Save-Start-Stand wird gesichert', async () => {
  const app = setApp(103);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  contentRepo.savePage = async () => { switchAway(app); throw netError(); };
  await ctx.saveEdit();
  const d = readDraft(103);
  assert.equal(d?.html, '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>');
  assert.equal(d?.originalUpdatedAt, '2026-01-01T00:00:00Z');
});

// --- Befund 2: stiller Merge rückt DOM, originalHtml und updated_at gemeinsam vor

test('quickSave: stiller Pre-Check-Merge, PUT scheitert → Basis + Stempel auf Remote, Draft auf neuer Basis', async () => {
  const app = setApp(104);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx } = ctxFor(el, { _noteSaveFailure: () => 'x' });
  const remoteHtml = '<p data-bid="a">Anfang mit etwas Text</p><p data-bid="b">Mitte remote</p>';
  contentRepo.loadPage = async () => ({ updated_at: '2026-02-02T00:00:00Z', html: remoteHtml });
  contentRepo.savePage = async () => { throw netError(); };
  assert.notEqual(await ctx.quickSave(), true, 'nicht gespeichert (Ablage löscht sonst)');
  assert.equal(el.innerHTML, '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte remote</p>');
  assert.equal(app.originalHtml, remoteHtml, 'Basis rückt mit dem DOM vor');
  assert.equal(app.currentPage.updated_at, '2026-02-02T00:00:00Z', 'Stempel rückt mit dem DOM vor');
  const d = readDraft(104);
  assert.equal(d?.html, el.innerHTML);
  assert.equal(d?.originalHtml, remoteHtml);
  assert.equal(d?.originalUpdatedAt, '2026-02-02T00:00:00Z');
});

test('quickSave: meldet true nach dem PUT und wenn nichts zu speichern war', async () => {
  const app = setApp(106);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  contentRepo.savePage = async (_id, b) => ({ html: b.html, updated_at: '2026-03-03T00:00:00Z' });
  assert.equal(await ctx.quickSave(), true);
  assert.equal(await ctx.quickSave(), true);
});

// --- Befund 3: Statuszeile nach 409 → Modal --------------------------------------

test('saveEdit: 409 öffnet das Auflösungs-Modal → «Speichere…» bleibt nicht stehen', async () => {
  const app = setApp(105);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx } = ctxFor(el, { _retryAfterConflict: async () => ({ conflict: true }) });
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  contentRepo.savePage = async () => { throw conflict409(); };
  await ctx.saveEdit();
  assert.ok(app.statuses.includes('edit.saving'));
  assert.equal(app.statuses.at(-1), '');
});

test('cancelConflictResolution: Abbrechen leert die Statuszeile', async () => {
  const app = setApp(106);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">x</p>';
  app.conflictResolution = { pageId: 106, conflicts: [], decisions: {}, remoteUpdatedAt: '2026-02-02T00:00:00Z' };
  app.appConfirm = async () => true;
  const { ctx } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: '2026-02-02T00:00:00Z', html: '<p data-bid="a">r</p>' });
  app.setStatus('edit.saving');
  await ctx.cancelConflictResolution();
  assert.equal(app.statuses.at(-1), '');
});

// --- Befund 4: Abbrechen während «Übernehmen» ----------------------------------

test('cancelConflictResolution: während laufendem Übernehmen gesperrt', async () => {
  const app = setApp(107);
  const cr = { pageId: 107, conflicts: [], decisions: {}, remoteUpdatedAt: '2026-02-02T00:00:00Z' };
  app.conflictResolution = cr;
  app.editSaving = true;
  let asked = 0;
  app.appConfirm = async () => { asked++; return true; };
  const { ctx } = ctxFor(document.createElement('div'));
  await ctx.cancelConflictResolution();
  assert.equal(asked, 0);
  assert.equal(app.conflictResolution, cr);
});

// --- Befund 5: gescheitertes Nachspeichern nach Merge ist kein Konflikt ----------

test('saveEdit: 409 → Merge ok → Re-Save scheitert am Netz → Fehlerklasse, kein Konflikt-Banner', async () => {
  const app = setApp(108);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx, calls } = ctxFor(el, {
    _attemptBlockMerge: async () => ({ merged: true, saveHtml: el.innerHTML, expectedAt: '2026-04-04T00:00:00Z' }),
    _noteSaveFailure() { calls.noteFailure++; return 'netz'; },
  });
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  let puts = 0;
  contentRepo.savePage = async () => { puts++; if (puts === 1) throw conflict409(); throw netError(); };
  await ctx.saveEdit();
  assert.equal(puts, 2);
  assert.equal(calls.noteFailure, 1, 'Netzfehler über _noteSaveFailure (Retry)');
  assert.equal(app.editConflict ?? null, null, 'kein Konflikt-Banner');
  assert.notEqual(app.saveFailKind, 'conflict');
});

// --- Befund 6: ✓ schliesst auch nach stillem 409-Re-Merge ------------------------

test('saveEdit: 409 → stiller Re-Merge gespeichert → Editor schliesst', async () => {
  const app = setApp(109);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const merged = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte remote</p>';
  const { ctx, calls } = ctxFor(el, {
    _attemptBlockMerge: async () => { el.innerHTML = merged; return { merged: true, saveHtml: merged, expectedAt: '2026-04-04T00:00:00Z' }; },
  });
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  let puts = 0;
  contentRepo.savePage = async (id, p) => { puts++; if (puts === 1) throw conflict409(); return { updated_at: '2026-05-05T00:00:00Z', html: p.html }; };
  await ctx.saveEdit();
  assert.equal(puts, 2);
  assert.equal(calls.teardown, 1);
});

test('saveEdit: 409 → Re-Merge gespeichert, während des Re-Save getippt → nachspeichern, dann schliessen', async () => {
  const app = setApp(110);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const merged = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte remote</p>';
  const { ctx, calls } = ctxFor(el, {
    _attemptBlockMerge: async () => { el.innerHTML = merged; return { merged: true, saveHtml: merged, expectedAt: '2026-04-04T00:00:00Z' }; },
  });
  let reads = 0;
  contentRepo.loadPage = async () => { reads++; return { updated_at: app.currentPage.updated_at }; };
  const puts = [];
  contentRepo.savePage = async (id, p) => {
    puts.push(p.html);
    if (puts.length === 1) throw conflict409();
    if (puts.length === 2) el.innerHTML = merged.replace('remote', 'remote zwei');
    return { updated_at: `2026-0${puts.length + 4}-05T00:00:00Z`, html: p.html };
  };
  await ctx.saveEdit();
  assert.equal(puts.length, 3);
  assert.equal(puts[2], merged.replace('remote', 'remote zwei'));
  assert.equal(calls.teardown, 1);
});

// --- Befund 7: Autosave nach «Nein» neu planen ----------------------------------

test('saveEdit: Kürzungs-Rückfrage «Nein» → Autosave neu geplant', async () => {
  const app = setApp(111);
  app.originalHtml = `<p data-bid="a">${'lang '.repeat(40)}</p>`;
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">kurz</p>';
  app.editDirty = true;
  app.appConfirm = async () => false;
  const { ctx, calls } = ctxFor(el);
  let puts = 0;
  contentRepo.savePage = async () => { puts++; return {}; };
  await ctx.saveEdit();
  assert.equal(puts, 0);
  assert.equal(calls.schedule, 1);
});

test('saveEdit: Überschreib-Rückfrage «Nein» → Live-Stand als Draft + Autosave neu geplant', async () => {
  const app = setApp(112);
  // Leere Basis → kein Block-Merge → klassische Überschreib-Rückfrage.
  app.originalHtml = '';
  const el = document.createElement('div');
  el.innerHTML = '<p>erster Stand</p>';
  app.editDirty = true;
  app.appConfirm = async () => { el.innerHTML = '<p>erster Stand und mehr</p>'; return false; };
  const { ctx, calls } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: '2026-02-02T00:00:00Z', html: '<p>remote</p>' });
  let puts = 0;
  contentRepo.savePage = async () => { puts++; return {}; };
  await ctx.saveEdit();
  assert.equal(puts, 0);
  assert.equal(readDraft(112)?.html, '<p>erster Stand und mehr</p>');
  assert.equal(calls.schedule, 1);
});

// --- Befund 8: Pull-Konflikt ist kein Save-Ausfall -------------------------------

// Pull-Kollision ist still (Banner statt Modal, Auftrag «Co-Edit» #2).
test('_pullRemoteIntoEditor: Block-Kollision → Banner, kein Modal, kein Save-Ausfall-Datensatz', async () => {
  const app = setApp(113);
  app.originalHtml = '<p data-bid="a">Anfang</p>';
  app.editDirty = true;
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang lokal</p>';
  const { ctx } = ctxFor(el);
  sessionStorage.removeItem('notebook_save_outage:113');
  contentRepo.loadPage = async () => ({ updated_at: '2026-02-02T00:00:00Z', html: '<p data-bid="a">Anfang remote</p>' });
  await ctx._pullRemoteIntoEditor();
  assert.ok(!app.conflictResolution, 'kein Modal aus dem Hintergrund-Pull');
  assert.ok(app.editConflict, 'stiller Konflikt-Banner');
  assert.equal(sessionStorage.getItem('notebook_save_outage:113'), null);
});

// --- Befund 9: Session-Token (A→B→A) und Vergleich gegen die Save-Form ----------

test('saveEdit: Save über A→B→A → neue Session auf A wird nicht abgebaut', async () => {
  const app = setApp(114);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang mit etwas Text eins</p><p data-bid="b">Mitte</p>';
  const { ctx, calls } = ctxFor(el);
  contentRepo.loadPage = async () => ({ updated_at: app.currentPage.updated_at });
  contentRepo.savePage = async (id, p) => {
    // Weg und zurück: neue Edit-Session auf derselben Seite (startEdit).
    app._editSession = (app._editSession || 0) + 1;
    return { updated_at: '2026-05-05T00:00:00Z', html: p.html };
  };
  const baseBefore = app.originalHtml;
  await ctx.saveEdit();
  assert.equal(calls.teardown, 0, 'neue Session bleibt offen');
  assert.equal(app.originalHtml, baseBefore, 'Basis der neuen Session unberührt');
});

test('_applyMergedToEditor: Live-DOM mit Quellen-Chip gleich der Save-Form → kein Remount', () => {
  setApp(115);
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Text <span class="cite" data-src="1" contenteditable="false">(A)</span></p>';
  const p = el.firstChild;
  const ctx = Object.assign(Object.create(notebookEditMethods), { _getEditEl: () => el, _historyReset() {}, _historyPushNow() {}, _historyRebase() {} });
  ctx._applyMergedToEditor('<p data-bid="a">Text <span class="cite" data-src="1">(A)</span></p>', { base: '', remote: '' });
  assert.equal(el.firstChild, p, 'Block-Knoten bleibt derselbe');
});
