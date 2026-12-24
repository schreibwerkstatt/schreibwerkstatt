// Notebook-Editor (und Fokusmodus, gleiche Edit-Session), gleichzeitiges
// Schreiben im selben Abschnitt — edit/conflict.js, edit/lifecycle.js,
// edit/conflict-resolve.js, edit/autosave.js:
//   N  Ein Remote-Anstoss während eines Saves oder unter offenem
//      Auflösungs-Modal geht nicht verloren: er wird vorgemerkt und nach dem
//      Save bzw. dem Schliessen des Modals einmal nachgeholt (der Collab-Feed
//      hat ihn schon verbraucht — ohne Vormerkung käme er nie wieder).
//   M  Kollidiert ein Pull blockweise, öffnet er kein Modal mitten im Tippen:
//      stiller Banner wie beim Hintergrund-Save (Pflicht-Invariante #9).
//   K  Ein gemergter Stand wird blockweise eingehängt: unberührte Blöcke
//      bleiben dieselben Knoten (Markierungen bleiben dran); während einer
//      IME-Komposition wartet der Pull bis zu ihrem Ende.
//   C  Co-Edit-Takt: schreibt ein anderer User im Abschnitt mit, speichert der
//      Autosave nach 3 s Pause / spätestens 10 s, allein wieder 60 s / 120 s.
// Doku: docs/notebook-editor.md («Remote-Stand in den offenen Edit holen»,
// «Autosave + Draft»). Test-HTML sind statische Literale.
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
const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();

const { contentRepo } = await import('../../public/js/repo/content.js');
const { notebookEditMethods } = await import('../../public/js/editor/notebook/edit.js');
const { readDraft, clearDraft } = await import('../../public/js/editor/draft-storage.js');
const autosave = await import('../../public/js/editor/shared/autosave.js');

const T1 = '2026-01-01T00:00:00Z';
const T2 = '2026-02-02T00:00:00Z';
const T3 = '2026-03-03T00:00:00Z';
const BASE = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p>';

function setApp(id, extra = {}) {
  const app = {
    editMode: true, editSaving: false, editDirty: false, focusActive: false,
    originalHtml: BASE,
    currentPage: { id, name: 'A', updated_at: T1 },
    canEdit: () => true,
    t: (k) => k,
    statuses: [],
    setStatus(msg) { this.statuses.push(msg); },
    _syncPageStatsAfterSave() {}, refreshPageAges() {}, updatePageView() {},
    formatDate: (d) => String(d),
    $store: { shell: { uiLocale: 'de' }, collab: { livePresenceByPage: {} } },
    ...extra,
  };
  window.__app = app;
  clearDraft(id);
  return app;
}

function ctxFor(el, extra = {}) {
  return Object.assign(Object.create(notebookEditMethods), {
    _getEditEl: () => el,
    _clearAutosaveTimers() {}, _filterFindingsAfterSave() {}, _flushDraftSaveNow() {},
    _scheduleAutosave() {}, _scheduleSaveRetry() {}, _clearSaveRetry() {},
    _historyPushNow() {}, _historyRebase() {}, _historyReset() {}, _historyClear() {},
    ...extra,
  });
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// --- N: vorgemerkter Pull ------------------------------------------------------

test('N: Remote-Anstoss während quickSave → nach dem Save einmal nachgeholt', async () => {
  const app = setApp(301);
  app.editDirty = true;
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte lokal</p>';
  const ctx = ctxFor(el);
  let phase = 'save';
  let loads = 0;
  contentRepo.loadPage = async () => {
    loads++;
    if (phase === 'save') return { updated_at: T1, html: BASE };
    return { updated_at: T3, html: '<p data-bid="a">Anfang remote</p><p data-bid="b">Mitte lokal</p>' };
  };
  contentRepo.savePage = async (id, body) => {
    // Während des PUT: fremder Save meldet sich (Collab), Pull ist gesperrt.
    await ctx._pullRemoteIntoEditor({ is_self: false });
    phase = 'after';
    return { updated_at: T2, html: body.html };
  };
  await ctx.quickSave();
  await tick(); await tick();
  assert.equal(app.currentPage.updated_at, T3, 'Pull nach dem Save nachgeholt');
  assert.match(el.innerHTML, /Anfang remote/);
  assert.ok(loads >= 2);
});

test('N: Remote-Anstoss unter offenem Auflösungs-Modal → nach «Übernehmen» nachgeholt', async () => {
  const app = setApp(302);
  const el = document.createElement('div');
  el.innerHTML = BASE;
  const ctx = ctxFor(el);
  app.conflictResolution = {
    pageId: 302, session: 0, source: 'main', remoteUpdatedAt: T1, remoteHtml: BASE,
    merged: [{ bid: 'a', tag: 'p', html: '<p data-bid="a">Anfang</p>' }, { bid: 'b', tag: 'p', html: '<p data-bid="b">Mitte</p>' }],
    conflicts: [], decisions: {}, author: {},
  };
  let loads = 0;
  contentRepo.loadPage = async () => { loads++; return { updated_at: T3, html: '<p data-bid="a">Anfang remote</p><p data-bid="b">Mitte</p>' }; };
  await ctx._pullRemoteIntoEditor({ is_self: false });
  assert.equal(loads, 0, 'unter offenem Modal kein Pull');
  contentRepo.savePage = async (id, body) => ({ updated_at: T2, html: body.html });
  await ctx.submitConflictResolution();
  await tick(); await tick();
  assert.equal(loads, 1, 'nach dem Schliessen einmal nachgeholt');
  assert.equal(app.currentPage.updated_at, T3);
});

// --- M: Pull-Kollision ohne Modal ------------------------------------------------

test('M: Pull mit Block-Kollision → Banner + Entwurf, kein Modal, kein Save-Ausfall', async () => {
  const app = setApp(303);
  app.editDirty = true;
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang lokal</p><p data-bid="b">Mitte</p>';
  const ctx = ctxFor(el);
  sessionStorage.removeItem('notebook_save_outage:303');
  contentRepo.loadPage = async () => ({ updated_at: T2, html: '<p data-bid="a">Anfang remote</p><p data-bid="b">Mitte</p>' });
  await ctx._pullRemoteIntoEditor({ is_self: false, last_editor_name: 'Anna' });
  assert.ok(!app.conflictResolution, 'kein Modal mitten im Tippen');
  assert.ok(app.editConflict, 'Konflikt-Banner');
  assert.match(readDraft(303)?.html || '', /Anfang lokal/);
  assert.equal(sessionStorage.getItem('notebook_save_outage:303'), null);
});

// --- K: blockweises Einhängen + IME ---------------------------------------------

test('K: gemergter Stand → unberührte Blöcke bleiben dieselben Knoten', async () => {
  const app = setApp(304);
  app.editDirty = true;
  const el = document.createElement('div');
  el.innerHTML = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte lokal</p><p data-bid="c">Ende</p>';
  const ctx = ctxFor(el);
  delete ctx._applyMergedToEditor; // echter Pfad
  const keepB = el.children[1];
  const keepC = el.children[2];
  contentRepo.loadPage = async () => ({ updated_at: T2, html: '<p data-bid="a">Anfang remote</p><p data-bid="b">Mitte</p><p data-bid="c">Ende</p>' });
  app.originalHtml = '<p data-bid="a">Anfang</p><p data-bid="b">Mitte</p><p data-bid="c">Ende</p>';
  await ctx._pullRemoteIntoEditor({ is_self: false });
  assert.match(el.children[0].textContent, /Anfang remote/);
  assert.equal(el.children[1], keepB, 'lokal geänderter Block bleibt derselbe Knoten');
  assert.equal(el.children[2], keepC, 'unberührter Block bleibt derselbe Knoten');
});

test('K: Pull während IME-Komposition wartet bis compositionend', async () => {
  const app = setApp(305);
  const el = document.createElement('div');
  el.innerHTML = BASE;
  document.body.appendChild(el);
  const ctx = ctxFor(el);
  let loads = 0;
  contentRepo.loadPage = async () => { loads++; return { updated_at: T2, html: '<p data-bid="a">Anfang remote</p><p data-bid="b">Mitte</p>' }; };
  el.dispatchEvent(new window.Event('compositionstart', { bubbles: true }));
  await ctx._pullRemoteIntoEditor({ is_self: false });
  assert.equal(loads, 0, 'während der Komposition kein Pull');
  el.dispatchEvent(new window.Event('compositionend', { bubbles: true }));
  await tick(); await tick();
  assert.equal(loads, 1);
  assert.equal(app.currentPage.updated_at, T2);
  el.remove();
});

// --- C: Co-Edit-Takt ---------------------------------------------------------------

test('C: anderer User schreibt mit → kurzer Takt; allein → normaler Takt', () => {
  assert.equal(autosave.COEDIT_IDLE_MS, 3000);
  assert.equal(autosave.COEDIT_MAX_MS, 10000);
  const app = setApp(306);
  const ctx = ctxFor(document.createElement('div'));
  assert.deepEqual(ctx._autosaveCadence(), { idleMs: autosave.AUTOSAVE_IDLE_MS, maxMs: autosave.AUTOSAVE_MAX_MS });
  app.$store.collab.livePresenceByPage = { 306: [{ user_email: 'me@x', is_self: true }] };
  assert.equal(ctx._autosaveCadence().idleMs, autosave.AUTOSAVE_IDLE_MS, 'eigenes Zweitgerät zählt nicht');
  app.$store.collab.livePresenceByPage = { 306: [{ user_email: 'anna@x', is_self: false }] };
  assert.deepEqual(ctx._autosaveCadence(), { idleMs: 3000, maxMs: 10000 });
});

test('C: Takt wird kürzer, während ein langer Max-Timer schon läuft → Max rückt vor', async () => {
  const fired = [];
  const timers = autosave.createAutosaveTimers((k) => fired.push(k), { idleMs: 60, maxMs: 200 });
  timers.schedule('p');
  timers.schedule('p', undefined, { idleMs: 1000, maxMs: 20 });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(fired, ['p'], 'kürzerer Max greift');
  timers.clearAll();
});
