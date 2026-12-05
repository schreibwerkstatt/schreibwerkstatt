// Unit-Tests für Notebook-Editor Pre-Save-Pfade aus
// public/js/editor/notebook/edit.js:
//   - `_checkPageConflict` — Read-Modify-Write-Konflikterkennung. Kritisch ist
//     der `fresh: true`-Read (SW-SWR-Cache würde sonst Cross-User-Edits
//     verschlucken) und dass kein Modal bei fehlendem/gleichem Stand auslöst.
//   - `_filterFindingsAfterSave` — nach jedem Save tragen Findings, deren
//     `original`-Text nicht mehr im HTML steht, `umgeschrieben` (bleiben in der
//     Liste, abgewählt); Übernommenes bleibt übernommen, Prüfmodus bleibt offen.
//
// Setup: linkedom liefert window/document; `contentRepo.loadPage` wird am
// Singleton gemockt (gleiche Modulinstanz wie edit.js). Test-HTML sind statische
// Literale im Source — kein XSS-Risiko.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createRequire } from 'node:module';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
// linkedom-DOMParser wickelt text/html-Fragmente nicht in <body> — Stub wie in
// editor-shared-save.test.mjs (die Save-Pfade lesen htmlToText/stripLektoratMarks).
globalThis.DOMParser = class {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
};
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = window.matchMedia;

const { contentRepo } = await import('../../public/js/repo/content.js');
const { notebookEditMethods } = await import('../../public/js/editor/notebook/edit.js');
const { lektoratMethods } = await import('../../public/js/editor/lektorat.js');
// Die submitConflictResolution-Tests stubben `_attemptBlockMerge` am geteilten
// Objekt; die Live-Stand-Tests unten brauchen den echten.
const realAttemptBlockMerge = notebookEditMethods._attemptBlockMerge;

function mockLoadPage(impl) { contentRepo.loadPage = impl; }

// --- _checkPageConflict -----------------------------------------------------

test('_checkPageConflict: kein expectedUpdatedAt → null (kein Read)', async () => {
  let called = false;
  mockLoadPage(async () => { called = true; return {}; });
  const r = await notebookEditMethods._checkPageConflict(1, null);
  assert.equal(r, null);
  assert.equal(called, false);
});

test('_checkPageConflict: liest IMMER fresh (SW-Cache-Bypass-Invariante)', async () => {
  let opts;
  mockLoadPage(async (id, o) => { opts = o; return { updated_at: '2026-01-01T00:00:00Z' }; });
  await notebookEditMethods._checkPageConflict(1, '2026-01-01T00:00:00Z');
  assert.equal(opts?.fresh, true);
});

test('_checkPageConflict: gleicher Stand → null (kein Konflikt)', async () => {
  mockLoadPage(async () => ({ updated_at: '2026-01-01T00:00:00Z' }));
  const r = await notebookEditMethods._checkPageConflict(1, '2026-01-01T00:00:00Z');
  assert.equal(r, null);
});

test('_checkPageConflict: abweichender Stand → Konfliktobjekt', async () => {
  mockLoadPage(async () => ({ updated_at: '2026-02-02T10:00:00Z', updated_by_name: 'Bob', html: '<p>remote</p>' }));
  const r = await notebookEditMethods._checkPageConflict(1, '2026-01-01T00:00:00Z');
  assert.deepEqual(r, {
    remoteUpdatedAt: '2026-02-02T10:00:00Z',
    remoteUserName: 'Bob',
    // Ohne Session-Email im Test-Host kein Self-Match → Fremd-Formulierung.
    remoteIsSelf: false,
    remoteDevice: null,
    remoteDeviceId: null,
    remoteSaveId: null,
    remoteHtml: '<p>remote</p>',
  });
});

test('_checkPageConflict: eigenes Zweit-Geraet → remoteIsSelf + Geraetename', async () => {
  window.__app = { $store: { session: { currentUser: { email: 'me@example.com' } } } };
  mockLoadPage(async () => ({
    updated_at: '2026-02-02T10:00:00Z',
    updated_by_name: 'Ich',
    last_editor_email: 'me@example.com',
    last_editor: { device_name: 'MacBook' },
    html: '<p>remote</p>',
  }));
  const r = await notebookEditMethods._checkPageConflict(1, '2026-01-01T00:00:00Z');
  assert.equal(r.remoteIsSelf, true);
  assert.equal(r.remoteDevice, 'MacBook');
  delete window.__app;
});

test('_checkPageConflict: fehlender updated_by_name/html → null/leer normalisiert', async () => {
  mockLoadPage(async () => ({ updated_at: '2026-02-02T10:00:00Z' }));
  const r = await notebookEditMethods._checkPageConflict(1, '2026-01-01T00:00:00Z');
  assert.equal(r.remoteUserName, null);
  assert.equal(r.remoteHtml, '');
});

test('_checkPageConflict: Read wirft → null (kein irreführendes Modal)', async () => {
  mockLoadPage(async () => { throw Object.assign(new Error('boom'), { status: 500 }); });
  const r = await notebookEditMethods._checkPageConflict(1, '2026-01-01T00:00:00Z');
  assert.equal(r, null);
});

test('_checkPageConflict: Remote ohne updated_at → null', async () => {
  mockLoadPage(async () => ({ html: '<p>x</p>' }));
  const r = await notebookEditMethods._checkPageConflict(1, '2026-01-01T00:00:00Z');
  assert.equal(r, null);
});

// --- _filterFindingsAfterSave -----------------------------------------------

function setApp(extra) {
  const app = {
    lektoratFindings: [],
    selectedFindings: [],
    appliedOriginals: [],
    checkDone: true,
    correctedHtml: '<x>',
    hasErrors: true,
    _recomputeCorrectedHtml() { this._rcCalled = true; },
    _setFindingPresence: lektoratMethods._setFindingPresence,
    ...extra,
  };
  window.__app = app;
  return app;
}

test('_filterFindingsAfterSave: ohne Findings → no-op', () => {
  const app = setApp({ lektoratFindings: [], selectedFindings: [] });
  notebookEditMethods._filterFindingsAfterSave('<p>egal</p>');
  assert.equal(app.lektoratFindings.length, 0);
  assert.notEqual(app._rcCalled, true);
});

test('_filterFindingsAfterSave: fehlendes original → umgeschrieben + abgewählt, Übernommenes bleibt', () => {
  const f1 = { original: 'bleibt' };
  const f2 = { original: 'verschwunden' };
  const f3 = { original: 'übernommen' };
  const app = setApp({
    lektoratFindings: [f1, f2, f3],
    selectedFindings: [true, true, false],
    appliedOriginals: ['übernommen'],
  });
  notebookEditMethods._filterFindingsAfterSave('<p>bleibt drin</p>');
  assert.equal(app.lektoratFindings.length, 3);
  assert.ok(!f1.umgeschrieben);
  assert.equal(f2.umgeschrieben, true);
  assert.ok(!f3.umgeschrieben, 'übernommen ist nicht umgeschrieben, auch wenn das Original fehlt');
  assert.deepEqual(app.selectedFindings, [true, false, false]);
  assert.deepEqual(app.appliedOriginals, ['übernommen']);
  assert.equal(app._rcCalled, true);
});

test('_filterFindingsAfterSave: alle umgeschrieben → Prüfmodus bleibt offen', () => {
  const app = setApp({
    lektoratFindings: [{ original: 'weg' }],
    selectedFindings: [true],
  });
  notebookEditMethods._filterFindingsAfterSave('<p>nichts</p>');
  assert.equal(app.lektoratFindings.length, 1);
  assert.equal(app.lektoratFindings[0].umgeschrieben, true);
  assert.deepEqual(app.selectedFindings, [false]);
  assert.equal(app.checkDone, true);
});

// --- submitConflictResolution: erneuter 409 → Re-Merge statt Sackgasse -------
// Deckt den Pfad ab, in dem ein DRITTER Schreibvorgang zwischen Konflikt-Anzeige
// und „Auflösung übernehmen" passiert: der finale PUT (expected =
// cr.remoteUpdatedAt) trifft erneut 409. Statt nur saveFailed anzuzeigen, muss
// die aufgelöste Fassung gegen den neuen Remote-Stand neu block-gemergt werden
// (Verhalten analog saveEdit). Der Merge-Motor selbst ist in block-merge.test.mjs
// getestet — hier wird _attemptBlockMerge gestubbt, um die Orchestrierung zu prüfen.

const conflict409 = (extra = {}) => Object.assign(new Error('conflict'), {
  status: 409, code: 'PAGE_CONFLICT', body: { server_editor_name: 'Carol', server_updated_at: '2026-04-04T00:00:00Z', ...extra },
});

function setConflictApp(extra = {}) {
  const app = {
    editMode: true,
    editSaving: false,
    focusActive: false,
    originalHtml: '<p data-bid="aa">base</p>',
    currentPage: { id: 7, name: 'S', updated_at: '2026-01-01T00:00:00Z' },
    conflictResolution: {
      pageId: 7,
      source: 'main',
      merged: [{ bid: 'aa', html: '<p data-bid="aa">x</p>' }],
      conflicts: [{ bid: 'aa' }],
      decisions: { aa: 'local' },
      remoteUpdatedAt: '2026-02-02T00:00:00Z',
    },
    t: (k) => k,
    setStatus() {},
    _syncPageStatsAfterSave() {},
    refreshPageAges() {},
    updatePageView() {},
    ...extra,
  };
  window.__app = app;
  return app;
}

test('submitConflictResolution: 2. 409 + kollisionsfreier Re-Merge → stille Re-Save', async () => {
  const app = setConflictApp();
  let calls = 0;
  const saved = [];
  contentRepo.savePage = async (id, payload) => {
    calls++;
    saved.push(payload);
    if (calls === 1) throw conflict409();
    return { updated_at: '2026-05-05T00:00:00Z' };
  };
  notebookEditMethods._attemptBlockMerge = async () => ({ merged: true, saveHtml: '<p data-bid="aa">merged</p>', expectedAt: '2026-04-04T00:00:00Z' });

  await notebookEditMethods.submitConflictResolution();

  assert.equal(calls, 2, 'zweiter Save nach Re-Merge');
  assert.equal(saved[1].expected_updated_at, '2026-04-04T00:00:00Z', 'Re-Save nutzt frischen Remote-Stand');
  assert.equal(app.originalHtml, '<p data-bid="aa">merged</p>');
  assert.equal(app.currentPage.updated_at, '2026-05-05T00:00:00Z');
  assert.equal(app.conflictResolution, null, 'Banner geschlossen');
  assert.equal(app.editSaving, false);
});

test('submitConflictResolution: 2. 409 + echte Block-Kollision → neuer Banner, keine Re-Save', async () => {
  const app = setConflictApp();
  let calls = 0;
  contentRepo.savePage = async () => { calls++; throw conflict409(); };
  // _attemptBlockMerge öffnet bei Kollision einen neuen conflictResolution-State.
  const reopened = { pageId: 7, conflicts: [{ bid: 'aa' }], decisions: { aa: 'local' }, remoteUpdatedAt: '2026-04-04T00:00:00Z' };
  notebookEditMethods._attemptBlockMerge = async () => { window.__app.conflictResolution = reopened; return { conflict: true }; };

  await notebookEditMethods.submitConflictResolution();

  assert.equal(calls, 1, 'nur der erste (fehlgeschlagene) Save');
  assert.equal(app.conflictResolution, reopened, 'neuer Konflikt-State offen, keine Sackgasse');
  assert.equal(app.editSaving, false);
});

test('submitConflictResolution: 2. 409 + Merge null → Draft behalten + editConflict-Banner', async () => {
  const app = setConflictApp();
  contentRepo.savePage = async () => { throw conflict409(); };
  notebookEditMethods._attemptBlockMerge = async () => null;

  await notebookEditMethods.submitConflictResolution();

  assert.equal(app.saveOffline, true);
  assert.deepEqual(app.editConflict, {
    remoteUserName: 'Carol', remoteUpdatedAt: '2026-04-04T00:00:00Z',
    // Fremder User (kein server_is_self im 409-Body) → Geraete-Variante aus.
    remoteIsSelf: false, remoteDevice: null,
  });
  assert.ok(app.conflictResolution, 'Auflösungs-State bleibt für erneuten Versuch erhalten');
  assert.equal(app.editSaving, false);
});

// --- Seitenwechsel mitten im Save --------------------------------------------
// saveEdit/quickSave pinnen die Seite beim Start. Wechselt die Seite während
// eines `await`, darf weder das HTML von Seite A auf Seite B gespeichert noch
// der View-State von B (originalHtml, updated_at) mit dem Ergebnis von A
// überschrieben werden.

const lsMem = new Map();
globalThis.localStorage = globalThis.localStorage || {
  getItem: (k) => (lsMem.has(k) ? lsMem.get(k) : null),
  setItem: (k, v) => { lsMem.set(k, String(v)); },
  removeItem: (k) => { lsMem.delete(k); },
  key: (i) => [...lsMem.keys()][i] ?? null,
  get length() { return lsMem.size; },
};
// Jeder Test startet ohne Drafts: `_keepPinnedDraft` überspringt den Draft, wenn
// einer für dieselbe Seite seit dem Save-Start geschrieben wurde — ein Rest-Draft
// des Vortests in derselben Millisekunde liess den Test sonst zufällig scheitern.
test.beforeEach(() => lsMem.clear());

function setSwitchApp() {
  const app = {
    editMode: true,
    editSaving: false,
    focusActive: false,
    originalHtml: '<p>A-base</p>',
    currentPage: { id: 1, name: 'A', updated_at: '2026-01-01T00:00:00Z' },
    canEdit: () => true,
    t: (k) => k,
    setStatus() {},
    _syncPageStatsAfterSave() {},
    refreshPageAges() {},
    updatePageView() {},
    $store: { shell: { uiLocale: 'de' } },
  };
  window.__app = app;
  return app;
}

function switchToB(app) {
  app.currentPage = { id: 2, name: 'B', updated_at: '2026-03-03T00:00:00Z' };
  app.originalHtml = '<p>B-base</p>';
}

function editCtx() {
  const el = document.createElement('div');
  el.innerHTML = '<p>A-neu mit genug Text</p>';
  return Object.assign(Object.create(notebookEditMethods), {
    _getEditEl: () => el,
    _clearAutosaveTimers() {},
    _filterFindingsAfterSave() {},
    _teardownEditSession() {},
  });
}

test('quickSave: Seitenwechsel während Conflict-Check → kein PUT, B unberührt', async () => {
  const app = setSwitchApp();
  const ctx = editCtx();
  mockLoadPage(async () => { switchToB(app); return { updated_at: '2026-01-01T00:00:00Z' }; });
  let puts = 0;
  contentRepo.savePage = async () => { puts++; return { updated_at: 'x' }; };
  await ctx.quickSave();
  assert.equal(puts, 0);
  assert.equal(app.originalHtml, '<p>B-base</p>');
  assert.equal(app.currentPage.updated_at, '2026-03-03T00:00:00Z');
  assert.equal(app.editSaving, false);
});

test('quickSave: Seitenwechsel während PUT → PUT auf A, View-State von B bleibt', async () => {
  const app = setSwitchApp();
  const ctx = editCtx();
  mockLoadPage(async () => ({ updated_at: '2026-01-01T00:00:00Z' }));
  const ids = [];
  contentRepo.savePage = async (id) => { ids.push(id); switchToB(app); return { updated_at: '2026-09-09T00:00:00Z' }; };
  await ctx.quickSave();
  assert.deepEqual(ids, [1]);
  assert.equal(app.originalHtml, '<p>B-base</p>');
  assert.equal(app.currentPage.updated_at, '2026-03-03T00:00:00Z');
});

test('saveEdit: Seitenwechsel während Conflict-Check → Draft für A, kein PUT', async () => {
  const app = setSwitchApp();
  const ctx = editCtx();
  mockLoadPage(async () => { switchToB(app); return { updated_at: '2026-01-01T00:00:00Z' }; });
  let puts = 0;
  contentRepo.savePage = async () => { puts++; return {}; };
  const drafts = [];
  ctx._keepAsDraft = (o) => drafts.push(o);
  await ctx.saveEdit();
  assert.equal(puts, 0);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].pageId, 1);
  assert.equal(drafts[0].base, '<p>A-base</p>');
  assert.equal(app.originalHtml, '<p>B-base</p>');
});

// --- Merge nimmt den Live-Stand, nicht den Save-Start-Schnappschuss -----------
// Der Editor bleibt während Conflict-Check, PUT und Remote-Read beschreibbar;
// der Merge spiegelt sein Ergebnis danach ins DOM. Rechnet er mit dem HTML vom
// Save-Start, ist alles weg, was in dieser Zeit getippt wurde.

function mergeCtx(el) {
  return Object.assign(Object.create(notebookEditMethods), {
    _getEditEl: () => el,
    _attemptBlockMerge: realAttemptBlockMerge,
    _applyMergedToEditor(html) { el.innerHTML = html; },
    _clearAutosaveTimers() {},
    _filterFindingsAfterSave() {},
    _flushDraftSaveNow() {},
    _scheduleAutosave() {},
    // ✓ schliesst auch nach stillem 409-Re-Merge (Teardown hier ohne DOM-Glue).
    _teardownEditSession() { window.__app.editMode = false; },
  });
}

test('quickSave: während des Conflict-Checks Getipptes überlebt den Auto-Merge', async () => {
  const app = setSwitchApp();
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang eins</p><p data-bid="b">Mitte</p>';
  const ctx = mergeCtx(el);
  mockLoadPage(async () => {
    el.innerHTML = '<p data-bid="a">Anfang eins zwei</p><p data-bid="b">Mitte</p>';
    return { updated_at: '2026-02-02T00:00:00Z', html: '<p data-bid="a">Anfang</p><p data-bid="b">Mitte remote</p>' };
  });
  const puts = [];
  contentRepo.savePage = async (id, payload) => { puts.push(payload); return { updated_at: '2026-03-03T00:00:00Z' }; };
  await ctx.quickSave();
  assert.equal(puts.length, 1);
  assert.equal(puts[0].html, '<p data-bid="a">Anfang eins zwei</p><p data-bid="b">Mitte remote</p>');
  assert.equal(puts[0].expected_updated_at, '2026-02-02T00:00:00Z');
  assert.equal(el.innerHTML, puts[0].html);
});

test('saveEdit: 409-Race — während PUT + Remote-Read Getipptes überlebt den Re-Merge', async () => {
  const app = setSwitchApp();
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang eins</p><p data-bid="b">Mitte</p>';
  const ctx = mergeCtx(el);
  let reads = 0;
  mockLoadPage(async () => {
    reads++;
    // 1. Read = Pre-Check (noch kein fremder Save), 2. Read = nach dem 409.
    if (reads === 1) return { updated_at: '2026-01-01T00:00:00Z' };
    return { updated_at: '2026-02-02T00:00:00Z', html: '<p data-bid="a">Anfang</p><p data-bid="b">Mitte remote</p>' };
  });
  const puts = [];
  contentRepo.savePage = async (id, payload) => {
    puts.push(payload);
    if (puts.length === 1) {
      el.innerHTML = '<p data-bid="a">Anfang eins zwei</p><p data-bid="b">Mitte</p>';
      throw conflict409();
    }
    return { updated_at: '2026-03-03T00:00:00Z' };
  };
  await ctx.saveEdit();
  assert.equal(puts.length, 2);
  assert.equal(puts[1].html, '<p data-bid="a">Anfang eins zwei</p><p data-bid="b">Mitte remote</p>');
  assert.equal(puts[1].expected_updated_at, '2026-02-02T00:00:00Z');
});

// --- Draft-Wiederaufnahme gegen weitergeschriebenen Server-Stand ---------------
// startEdit setzt den Draft unter den Server-Stempel von heute. Ohne Merge
// nähme der nächste Save die Remote-Änderung still zurück.

function setDraftApp() {
  const app = {
    originalHtml: '<p data-bid="a">Anfang</p><p data-bid="b">Mitte remote</p>',
    currentPage: { id: 3, name: 'D', updated_at: '2026-02-02T00:00:00Z' },
  };
  window.__app = app;
  return app;
}
const draftBase = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>';

test('_reconcileDraftWithServer: Draft-Basis = Server-Stand → Draft unverändert', () => {
  setDraftApp();
  const draft = { html: '<p data-bid="a">lokal</p>', originalHtml: draftBase, originalUpdatedAt: '2026-02-02T00:00:00Z' };
  assert.deepEqual(notebookEditMethods._reconcileDraftWithServer(draft), { html: draft.html });
});

test('_reconcileDraftWithServer: Alt-Draft ohne Basis → Draft unverändert', () => {
  setDraftApp();
  const draft = { html: '<p data-bid="a">lokal</p>' };
  assert.deepEqual(notebookEditMethods._reconcileDraftWithServer(draft), { html: draft.html });
});

test('_reconcileDraftWithServer: Server weitergeschrieben, andere Blöcke → kollisionsfrei gemergt', () => {
  setDraftApp();
  const draft = {
    html: '<p data-bid="a">Anfang lokal</p><p data-bid="b">Mitte</p>',
    originalHtml: draftBase, originalUpdatedAt: '2026-01-01T00:00:00Z',
  };
  const r = notebookEditMethods._reconcileDraftWithServer(draft);
  assert.equal(r.html, '<p data-bid="a">Anfang lokal</p><p data-bid="b">Mitte remote</p>');
  assert.equal(r.conflict, undefined);
});

test('_reconcileDraftWithServer: derselbe Block beidseitig geändert → Konflikt mit Server-Stempel', () => {
  setDraftApp();
  const draft = {
    html: '<p data-bid="a">Anfang</p><p data-bid="b">Mitte lokal</p>',
    originalHtml: draftBase, originalUpdatedAt: '2026-01-01T00:00:00Z',
  };
  const r = notebookEditMethods._reconcileDraftWithServer(draft);
  assert.equal(r.html, draft.html, 'Editor startet mit dem Draft, die Auflösung entscheidet');
  assert.equal(r.conflict.conflicts.length, 1);
  assert.equal(r.conflict.conflicts[0].bid, 'b');
  assert.equal(r.conflict.remoteUpdatedAt, '2026-02-02T00:00:00Z');
});

// --- Fallback-Draft nach gescheitertem Save sichert den Live-Stand ------------
// Der Draft-Debounce hat während des PUT Getipptes schon gesichert; der
// Fallback darf ihn nicht mit dem älteren Save-Start-HTML überschreiben.

for (const [label, run] of [['saveEdit', (c) => c.saveEdit()], ['quickSave', (c) => c.quickSave()]]) {
  test(`${label}: 409 ohne möglichen Merge → Draft trägt das während des PUT Getippte`, async () => {
    const app = setSwitchApp();
    // Leere Base → kein 3-Way möglich → Fallback-Pfad.
    app.originalHtml = '';
    const el = document.createElement('div');
    el.innerHTML = '<p>erster Stand mit Text</p>';
    const ctx = mergeCtx(el);
    const drafts = [];
    ctx._keepAsDraft = (o) => drafts.push(o);
    mockLoadPage(async () => ({ updated_at: '2026-01-01T00:00:00Z', html: '<p>remote</p>' }));
    contentRepo.savePage = async () => {
      el.innerHTML = '<p>erster Stand mit Text und mehr</p>';
      throw conflict409();
    };
    await run(ctx);
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].html, '<p>erster Stand mit Text und mehr</p>');
    assert.equal(drafts[0].base, '', 'Basis bleibt die des Save-Starts');
  });
}

test('saveEdit: Seitenwechsel während PUT + Netzfehler → Draft für A mit Save-Start-HTML', async () => {
  const app = setSwitchApp();
  const el = document.createElement('div');
  el.innerHTML = '<p>A-neu mit genug Text</p>';
  const ctx = mergeCtx(el);
  const drafts = [];
  ctx._keepAsDraft = (o) => drafts.push(o);
  mockLoadPage(async () => ({ updated_at: '2026-01-01T00:00:00Z' }));
  contentRepo.savePage = async () => {
    switchToB(app);
    el.innerHTML = '<p>B-Inhalt</p>';
    throw new TypeError('Failed to fetch');
  };
  await ctx.saveEdit();
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].pageId, 1);
  assert.equal(drafts[0].html, '<p>A-neu mit genug Text</p>', 'kein HTML von Seite B im Draft von A');
});

// --- Eigener verspäteter Save (sent-saves.js) ---------------------------------
// Hängende Verbindung: die PUTs mehrerer Autosave-Runden kommen gesammelt an,
// der älteste geht durch. Der Server-Stand ist dann ein eigener Zwischenstand —
// kein Konflikt, der lokale Stand wird auf den Server-Stempel gespeichert.

const ssMem = new Map();
globalThis.sessionStorage = globalThis.sessionStorage || {
  getItem: (k) => (ssMem.has(k) ? ssMem.get(k) : null),
  setItem: (k, v) => { ssMem.set(k, String(v)); },
  removeItem: (k) => { ssMem.delete(k); },
};
const { recordSentSave, isOwnSentSave } = await import('../../public/js/editor/notebook/sent-saves.js');
const SS_BASE = '2026-01-01T00:00:00Z';

test('sent-saves: Server-Normalform (&#160;) trifft den gesendeten Editor-Stand', () => {
  recordSentSave(77, '<p data-bid="a">Hallo&nbsp;Welt</p>', SS_BASE);
  assert.equal(isOwnSentSave(77, '<p data-bid="a">Hallo&#160;Welt</p>', [SS_BASE]), true);
  assert.equal(isOwnSentSave(77, '<p data-bid="a">Hallo Welt!</p>', [SS_BASE]), false);
  assert.equal(isOwnSentSave(78, '<p data-bid="a">Hallo&#160;Welt</p>', [SS_BASE]), false, 'pro Seite');
});

// Der Abdruck muss die echte Server-Bereinigung überstehen (cleanPageHtml +
// ensureBlockIds am Write-Chokepoint): sonst erkennt der Merge einen eigenen
// Save mit verlorener Antwort nicht und zeigt ein Konflikt-Modal gegen den
// eigenen Stand. Die Block-ID gehört nicht zum Abdruck: der Server vergibt
// fehlende und doppelte IDs neu, und genau diese Antwort ist verloren — darum
// stehen hier auch Blöcke ohne ID und mit doppelter ID.
const { cleanPageHtml, ensureBlockIds } = createRequire(import.meta.url)('../../lib/html-clean.js');
const SERVER_CLEAN_CASES = {
  bareUrl: '<p data-bid="a">siehe https://example.com/x, dort</p>',
  edgeNbsp: '<p data-bid="a">Text&nbsp;</p>',
  nbspBr: '<p data-bid="a">«Was?»&nbsp;<br>Ivan</p>',
  divBlock: '<p data-bid="a">A</p><div data-bid="d">Zeile im div</div>',
  msgThread: '<div class="msg-thread" data-bid="t"><p class="msg-in" data-bid="m1">Hi</p><p class="msg-out" data-bid="m2">Ho</p></div><p data-bid="a">x</p>',
  nestedNoBid: '<div class="msg-thread" data-bid="t"><p class="msg-in">Hi</p><p class="msg-out">Ho</p></div>',
  emptyBlocks: '<p data-bid="a">A</p><p data-bid="e"><br></p><p data-bid="e2"><br></p><p data-bid="b">B</p><p><br></p>',
  // Rand-Leerraum je innerer Zeile: der Server kürzt jede Verlaufszeile,
  // jedes Listenelement, jeden Zitat-Absatz einzeln — beim Tippen endet die
  // Caret-Zeile oft auf einem Leerzeichen.
  msgLineTrailingSpace: '<div class="msg-thread" data-bid="t"><p class="msg-name" data-bid="m0">Marie&nbsp;</p><p class="msg-in" data-bid="m1">Hallo</p></div>',
  msgLineLeadingNbsp: '<div class="msg-thread" data-bid="t"><p class="msg-in" data-bid="m1">Hallo</p><p class="msg-in" data-bid="m2">&nbsp;du</p></div>',
  msgLineItalicTrailing: '<div class="msg-thread" data-bid="t"><p class="msg-in" data-bid="m1"><i>Wirklich?&nbsp;</i></p><p class="msg-out" data-bid="m2">Ja</p></div>',
  listItemTrailing: '<ul data-bid="l"><li>eins&nbsp;</li><li>zwei</li></ul>',
  quoteParaTrailing: '<blockquote data-bid="q"><p>eins&nbsp;</p><p>zwei</p></blockquote>',
  newBlockNoBid: '<p data-bid="a">A</p><p>Neu getippt</p>',
  threadNoBid: '<div class="msg-thread"><p class="msg-in">Hi</p><p class="msg-out">Ho</p></div>',
  dupBid: '<p data-bid="a">Eins</p><p data-bid="a">Zwei</p>',
  // Leere Formatierungs-Hülle: der Server entfernt sie, der Abdruck darf sie
  // darum auch nicht zählen (Absenderzeile nach Enter am Kursiv-Rand).
  msgNameEmptyItalic: '<div class="msg-thread" data-bid="t"><p class="msg-name" data-bid="m0">Marie<i></i></p><p class="msg-in" data-bid="m1"><i>Hi</i></p></div>',
  emptyBoldChain: '<p data-bid="a">ab<b><em></em></b>c</p>',
};
test('sent-saves: anderer Text unter denselben Block-IDs ist kein eigener Stand', () => {
  recordSentSave(79, '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>', SS_BASE);
  assert.equal(isOwnSentSave(79, '<p data-bid="x">Anfang</p><p data-bid="y">Mitte</p>', [SS_BASE]), true, 'nur IDs anders');
  assert.equal(isOwnSentSave(79, '<p data-bid="a">Anfang</p><p data-bid="b">Mitte, von woanders</p>', [SS_BASE]), false);
});

for (const [name, sent] of Object.entries(SERVER_CLEAN_CASES)) {
  test(`sent-saves: übersteht die Server-Bereinigung (${name})`, () => {
    const pageId = `clean-${name}`;
    recordSentSave(pageId, sent, SS_BASE);
    assert.equal(isOwnSentSave(pageId, ensureBlockIds(cleanPageHtml(sent)), [SS_BASE]), true, ensureBlockIds(cleanPageHtml(sent)));
  });
}

test('quickSave: 409 gegen eigenen verspäteten Save → lokaler Stand auf Server-Stempel, kein Modal', async () => {
  const app = setSwitchApp();
  app.currentPage.id = 81;
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>';
  const older = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte eins</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte eins zwei drei</p>';
  const ctx = mergeCtx(el);
  let opened = 0;
  ctx._openConflictResolution = () => { opened++; };
  let reads = 0;
  mockLoadPage(async () => {
    reads++;
    if (reads === 1) return { updated_at: '2026-01-01T00:00:00Z' };
    return { updated_at: '2026-02-02T00:00:00Z', html: older };
  });
  const puts = [];
  contentRepo.savePage = async (id, payload) => {
    puts.push(payload);
    // Der ältere Zwischenstand war schon abgeschickt, seine Antwort ging verloren.
    if (puts.length === 1) { recordSentSave(81, older, '2026-01-01T00:00:00Z'); throw conflict409(); }
    return { updated_at: '2026-03-03T00:00:00Z' };
  };
  await ctx.quickSave();
  assert.equal(opened, 0);
  assert.equal(puts.length, 2);
  assert.equal(puts[1].html, '<p data-bid="a">Anfang</p><p data-bid="b">Mitte eins zwei drei</p>');
  assert.equal(puts[1].expected_updated_at, '2026-02-02T00:00:00Z');
});

// Hintergrund-Save (Pflicht-Invariante #9): eine echte Block-Kollision setzt nur
// Banner + Draft, das Auflösungs-Modal öffnet erst ✓ bzw. der Banner-Knopf.
test('quickSave: 409 gegen fremden Stand im selben Block → Banner + Draft, kein Modal', async () => {
  const app = setSwitchApp();
  app.currentPage.id = 82;
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte lokal</p>';
  const ctx = mergeCtx(el);
  let opened = 0;
  ctx._openConflictResolution = () => { opened++; };
  const kept = [];
  ctx._keepAsDraft = (args) => { kept.push(args); };
  let reads = 0;
  mockLoadPage(async () => (++reads === 1
    ? { updated_at: '2026-01-01T00:00:00Z' }
    : { updated_at: '2026-02-02T00:00:00Z', html: '<p data-bid="a">Anfang</p><p data-bid="b">Mitte fremd</p>' }));
  let puts = 0;
  contentRepo.savePage = async () => { puts++; throw conflict409(); };
  await ctx.quickSave();
  assert.equal(opened, 0, 'kein Modal aus dem Hintergrund-Save');
  assert.equal(puts, 1);
  assert.equal(kept.length, 1, 'lokale Fassung als Draft gesichert');
  assert.equal(kept[0].banner?.remoteUpdatedAt, '2026-02-02T00:00:00Z', 'Konflikt-Banner gesetzt');
});

test('Pre-Check mit Block-Kollision: quickSave nur Banner, saveEdit öffnet das Modal', async () => {
  const app = setSwitchApp();
  app.currentPage.id = 84;
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte lokal</p>';
  const ctx = mergeCtx(el);
  let opened = 0;
  ctx._openConflictResolution = () => { opened++; };
  const kept = [];
  ctx._keepAsDraft = (args) => { kept.push(args); };
  mockLoadPage(async () => ({
    updated_at: '2026-02-02T00:00:00Z',
    html: '<p data-bid="a">Anfang</p><p data-bid="b">Mitte fremd</p>',
  }));
  let puts = 0;
  contentRepo.savePage = async () => { puts++; return { updated_at: '2026-03-03T00:00:00Z' }; };
  await ctx.quickSave();
  assert.equal(opened, 0, 'quickSave öffnet kein Modal');
  assert.equal(puts, 0);
  assert.equal(kept.at(-1)?.banner?.remoteUpdatedAt, '2026-02-02T00:00:00Z');
  await ctx.saveEdit();
  assert.equal(opened, 1, 'saveEdit (✓ / Banner-Knopf) öffnet das Modal');
  assert.equal(puts, 0);
});

// ✓ = speichern und schliessen: was während des PUT getippt wurde, speichert
// saveEdit gleich nach und schliesst erst dann.
test('saveEdit: während des PUT getippt → nachspeichern, dann schliessen', async () => {
  const app = setSwitchApp();
  app.currentPage.id = 85;
  app.originalHtml = '<p data-bid="a">Anfang</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang eins</p>';
  const ctx = mergeCtx(el);
  let teardowns = 0;
  ctx._teardownEditSession = () => { teardowns++; app.editMode = false; };
  mockLoadPage(async () => ({ updated_at: app.currentPage.updated_at }));
  const puts = [];
  contentRepo.savePage = async (id, payload) => {
    puts.push(payload.html);
    if (puts.length === 1) el.innerHTML = '<p data-bid="a">Anfang eins zwei</p>';
    return { updated_at: `2026-0${puts.length + 1}-01T00:00:00Z`, html: payload.html };
  };
  await ctx.saveEdit();
  assert.deepEqual(puts, ['<p data-bid="a">Anfang eins</p>', '<p data-bid="a">Anfang eins zwei</p>']);
  assert.equal(teardowns, 1, 'nach dem Nachspeichern geschlossen');
  assert.equal(app.editSaving, false);
});

test('saveEdit: Nachspeichern scheitert → Editor bleibt offen', async () => {
  const app = setSwitchApp();
  app.currentPage.id = 86;
  app.originalHtml = '<p data-bid="a">Anfang</p>';
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang eins</p>';
  const ctx = mergeCtx(el);
  let teardowns = 0;
  ctx._teardownEditSession = () => { teardowns++; app.editMode = false; };
  ctx._noteSaveFailure = () => 'fehler';
  ctx._keepAsDraft = () => {};
  mockLoadPage(async () => ({ updated_at: app.currentPage.updated_at }));
  let puts = 0;
  contentRepo.savePage = async (id, payload) => {
    puts++;
    if (puts === 1) { el.innerHTML = '<p data-bid="a">Anfang eins zwei</p>'; return { updated_at: '2026-02-01T00:00:00Z', html: payload.html }; }
    const e = new Error('offline'); e.status = 0; throw e;
  };
  await ctx.saveEdit();
  assert.equal(puts, 2);
  assert.equal(teardowns, 0);
  assert.equal(app.editMode, true);
  assert.equal(app.editDirty, true);
});

test('_reconcileDraftWithServer: Server-Stand = eigener Zwischenstand → Draft ohne Konflikt', () => {
  const app = setDraftApp();
  app.currentPage.id = 83;
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte eins</p>';
  recordSentSave(83, app.originalHtml, '2026-01-01T00:00:00Z');
  const draft = {
    html: '<p data-bid="a">Anfang</p><p data-bid="b">Mitte eins zwei</p>',
    originalHtml: draftBase, originalUpdatedAt: '2026-01-01T00:00:00Z',
  };
  assert.deepEqual(notebookEditMethods._reconcileDraftWithServer(draft), { html: draft.html });
});

// --- Eigener Save nur als Vorfahre, wenn die Basis passt -----------------------
// Die Fingerabdrücke leben 24 h im sessionStorage und überstehen ein Neuladen.
// Ein Stand, den dieser Tab am Morgen gegen eine andere Basis geschickt hat,
// ist kein Vorfahre einer Fassung, die auf einem älteren Stand aufbaut — die
// Abkürzung darf ihn nicht ungemergt überschreiben.

test('sent-saves: gleicher Abdruck, andere Basis → kein eigener Stand', () => {
  recordSentSave(90, '<p data-bid="a">Morgen</p>', '2026-10-18T09:27:00Z');
  assert.equal(isOwnSentSave(90, '<p data-bid="a">Morgen</p>', ['2026-10-18T09:27:00Z']), true);
  assert.equal(isOwnSentSave(90, '<p data-bid="a">Morgen</p>', ['2026-10-16T14:25:00Z']), false);
  assert.equal(isOwnSentSave(90, '<p data-bid="a">Morgen</p>', []), false, 'ohne lokale Basis nie eigen');
});

test('sent-saves: Save ohne Basis wird nicht vermerkt', () => {
  recordSentSave(91, '<p data-bid="a">ohne Stempel</p>', null);
  assert.equal(isOwnSentSave(91, '<p data-bid="a">ohne Stempel</p>', [null, undefined]), false);
});

test('submitConflictResolution: 409 gegen eigenen Save auf anderer Basis → gemergt, nicht überschrieben', async () => {
  const T16 = '2026-10-16T14:25:00Z';
  const T18a = '2026-10-18T09:27:00Z';
  const T18b = '2026-10-18T09:29:00Z';
  const stale = '<p data-bid="a">Anfang</p><p data-bid="n">Notiz</p>';
  const morning = '<p data-bid="a">Anfang</p><p data-bid="m1">Morgen eins</p><p data-bid="m2">Morgen zwei</p>';
  const app = setConflictApp({
    originalHtml: stale,
    currentPage: { id: 92, name: 'S', updated_at: T16 },
    conflictResolution: {
      pageId: 92, source: 'main',
      merged: [
        { bid: 'a', html: '<p data-bid="a">Anfang</p>' },
        { bid: 'n', html: '<p data-bid="n">Notiz</p>' },
        { bid: 'x', html: '<p data-bid="x">Neu am Abend</p>' },
      ],
      conflicts: [], decisions: {}, remoteUpdatedAt: T16,
    },
  });
  // Dieser Tab hat den Morgenstand selbst geschickt — gegen eine andere Basis.
  recordSentSave(92, morning, T18a);
  const el = document.createElement('div');
  el.innerHTML = stale;
  const ctx = mergeCtx(el);
  mockLoadPage(async () => ({ updated_at: T18b, html: morning }));
  const puts = [];
  contentRepo.savePage = async (id, payload) => {
    puts.push(payload);
    if (puts.length === 1) throw conflict409();
    return { updated_at: '2026-10-18T16:42:52Z', html: payload.html };
  };
  await ctx.submitConflictResolution();
  assert.equal(puts.length, 2);
  assert.equal(puts[1].save_reason, 'remerge', 'kein own-echo');
  assert.match(puts[1].html, /Morgen eins/);
  assert.match(puts[1].html, /Morgen zwei/);
  assert.match(puts[1].html, /Neu am Abend/);
  assert.equal(puts[1].expected_updated_at, T18b);
  assert.equal(app.conflictResolution, null);
});

test('submitConflictResolution: 409 gegen eigene Save-Kennung auf anderer Basis → gemergt, nicht überschrieben', async () => {
  const { beginSave } = await import('../../public/js/repo/save-ids.js');
  const T16 = '2026-10-16T14:25:00Z';
  const T18a = '2026-10-18T09:27:00Z';
  const T18b = '2026-10-18T09:29:00Z';
  const stale = '<p data-bid="a">Anfang</p><p data-bid="n">Notiz</p>';
  const morning = '<p data-bid="a">Anfang</p><p data-bid="m1">Morgen eins</p>';
  const app = setConflictApp({
    originalHtml: stale,
    currentPage: { id: 94, name: 'S', updated_at: T16 },
    conflictResolution: {
      pageId: 94, source: 'main',
      merged: [
        { bid: 'a', html: '<p data-bid="a">Anfang</p>' },
        { bid: 'n', html: '<p data-bid="n">Notiz</p>' },
        { bid: 'x', html: '<p data-bid="x">Neu am Abend</p>' },
      ],
      conflicts: [], decisions: {}, remoteUpdatedAt: T16,
    },
  });
  // Morgen-Save dieses Tabs mit verlorener Antwort — gegen eine andere Basis.
  const { save_id: morningId } = beginSave('notebook', 94, [], T18a);
  const el = document.createElement('div');
  el.innerHTML = stale;
  const ctx = mergeCtx(el);
  mockLoadPage(async () => ({ updated_at: T18b, html: morning, last_save_id: morningId }));
  const puts = [];
  contentRepo.savePage = async (id, payload) => {
    puts.push(payload);
    if (puts.length === 1) throw conflict409();
    return { updated_at: '2026-10-18T16:42:52Z', html: payload.html };
  };
  await ctx.submitConflictResolution();
  assert.equal(puts.length, 2);
  assert.equal(puts[1].save_reason, 'remerge', 'kein own-echo');
  assert.match(puts[1].html, /Morgen eins/);
  assert.match(puts[1].html, /Neu am Abend/);
  assert.equal(app.conflictResolution, null);
});

test('_reconcileDraftWithServer: Ansicht älter als Draft-Basis → kein Merge, Draft-Basis wird Basis', () => {
  const app = setDraftApp();
  app.currentPage.id = 93;
  // Leseansicht aus dem SW-Cache: Stand vom 16.10., der Draft baut auf 18.10. auf.
  app.currentPage.updated_at = '2026-10-16T14:25:00Z';
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="n">Notiz</p>';
  const draftBaseHtml = '<p data-bid="a">Anfang</p><p data-bid="m1">Morgen eins</p>';
  const draft = {
    html: '<p data-bid="a">Anfang</p><p data-bid="m1">Morgen eins</p><p data-bid="x">ungespeichert</p>',
    originalHtml: draftBaseHtml, originalUpdatedAt: '2026-10-18T09:29:00Z',
  };
  const r = notebookEditMethods._reconcileDraftWithServer(draft);
  assert.equal(r.html, draft.html, 'Draft unverändert, nichts vom Morgen fällt heraus');
  assert.equal(r.conflict, undefined);
  assert.deepEqual(r.rebase, { html: draftBaseHtml, updatedAt: '2026-10-18T09:29:00Z' });
});
