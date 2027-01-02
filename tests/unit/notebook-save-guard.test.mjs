// Unit-Tests für den Save-Querschnitt des Notebook-Editors:
//
//   B  Block-IDs im Live-Editor (editor/shared/block-ids.js): doppelte nach
//      Enter, fehlende bei neuen Blöcken, Übernahme aus der Server-Fassung.
//   A  `_canBackgroundSave`: kein Autosave/Retry unter offenem Konflikt-Modal,
//      auf fremder Seite oder nach einem nicht wiederholbaren Fehler.
//   C  `_releaseDraftAfterSave`: ein Save über einen Seitenwechsel löscht nur
//      den Draft, der dem Gespeicherten entspricht.
//   D  Draft-Flush beim Seitenwechsel (`keepDraft`) und beim Verstecken des Tabs.
//   G  Fehlerklassen (editor/notebook/save-errors.js).
//   I  Outbox pusht keinen Draft ohne Basis-Stempel.
//   E  Editor = Server-Stand räumt einen früher gescheiterten Save; Save-Pfade
//      räumen nur den gesendeten Draft; Verwerfen-Rückfrage sperrt den Autosave;
//      ein Netzfehler zählt nicht als Konflikt.
//
// Setup wie notebook-autosave.test.mjs: linkedom als DOM, window.__app als Host.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML, DOMParser } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.DOMParser = DOMParser;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = window.matchMedia;

const store = new Map();
globalThis.localStorage = {
  get length() { return store.size; },
  key: (i) => [...store.keys()][i] ?? null,
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { syncLiveBlockIds, newBid } = await import('../../public/js/editor/shared/block-ids.js');
const { classifySaveError, isRetryableSaveError } = await import('../../public/js/editor/notebook/save-errors.js');
const { notebookEditMethods } = await import('../../public/js/editor/notebook/edit.js');
const { writeDraft, readDraft } = await import('../../public/js/editor/draft-storage.js');
const { appOutboxMethods } = await import('../../public/js/app/app-outbox.js');
const { setDiscardAsking } = await import('../../public/js/editor/notebook/edit/save-guard.js');

function editor(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}
const bids = (el) => [...el.children].map((c) => c.getAttribute('data-bid'));

function setApp(extra = {}) {
  const app = {
    editMode: true,
    editDirty: true,
    editSaving: false,
    saveOffline: false,
    saveFailKind: null,
    conflictResolution: null,
    currentPage: { id: 5, name: 'S', updated_at: '2026-01-01T00:00:00Z' },
    originalHtml: '<p data-bid="aaaaaaaaaaaaaaaa">a</p>',
    lastDraftSavedAt: null,
    t: (k) => k,
    ...extra,
  };
  window.__app = app;
  return app;
}

function mountEditor(html) {
  const host = document.createElement('div');
  host.id = 'editor-card';
  const el = document.createElement('div');
  el.className = 'page-content-view page-content-view--editing';
  el.innerHTML = html;
  host.appendChild(el);
  document.body.appendChild(host);
  return { el, remove: () => document.body.removeChild(host) };
}

// ── B: Block-IDs ─────────────────────────────────────────────────────────────

test('newBid: 16 Hex-Zeichen wie lib/html-clean.js#_newBid', () => {
  assert.match(newBid(), /^[0-9a-f]{16}$/);
  assert.notEqual(newBid(), newBid());
});

test('syncLiveBlockIds: Enter mitten im Absatz → zweite Hälfte bekommt neue ID', () => {
  const ref = '<p data-bid="x1">Beta ganz</p>';
  const el = editor('<p data-bid="x1">Beta</p><p data-bid="x1"> ganz</p>');
  syncLiveBlockIds(el, ref);
  const [a, b] = bids(el);
  assert.equal(a, 'x1', 'erstes Vorkommen behält die ID');
  assert.match(b, /^[0-9a-f]{16}$/);
});

test('syncLiveBlockIds: Enter am Absatzanfang → der Block mit dem Referenztext behält die ID', () => {
  const ref = '<p data-bid="x1">Gamma</p>';
  const el = editor('<p data-bid="x1"><br></p><p data-bid="x1">Gamma</p>');
  syncLiveBlockIds(el, ref);
  const [a, b] = bids(el);
  assert.equal(b, 'x1');
  assert.notEqual(a, 'x1');
});

test('syncLiveBlockIds: fehlende ID → freie Referenz-ID mit gleichem Text, sonst neu', () => {
  const ref = '<p data-bid="r1">eins</p><p data-bid="r2">zwei</p>';
  const el = editor('<p data-bid="r1">eins</p><p>zwei</p><p>drei</p>');
  syncLiveBlockIds(el, ref);
  const [a, b, c] = bids(el);
  assert.equal(a, 'r1');
  assert.equal(b, 'r2', 'aus der Referenz übernommen');
  assert.match(c, /^[0-9a-f]{16}$/);
});

test('syncLiveBlockIds: verschachtelte IDs aus strukturgleichem Referenzblock', () => {
  const ref = '<blockquote data-bid="q1"><p data-bid="q2">Zitat</p></blockquote>';
  const el = editor('<blockquote data-bid="q1"><p>Zitat</p></blockquote>');
  syncLiveBlockIds(el, ref);
  assert.equal(el.querySelector('blockquote p').getAttribute('data-bid'), 'q2');
});

test('syncLiveBlockIds: Referenz ohne IDs (Altseite, leere Seite) → nichts anfassen', () => {
  const el = editor('<p>a</p><p>b</p>');
  assert.equal(syncLiveBlockIds(el, '<p>a</p><p>b</p>'), 0);
  assert.deepEqual(bids(el), [null, null]);
});

test('syncLiveBlockIds: eindeutige IDs → keine Änderung', () => {
  const ref = '<p data-bid="r1">eins</p><p data-bid="r2">zwei</p>';
  const el = editor(ref);
  assert.equal(syncLiveBlockIds(el, ref), 0);
});

// ── G: Fehlerklassen ─────────────────────────────────────────────────────────

test('classifySaveError + isRetryableSaveError', () => {
  assert.equal(classifySaveError(new TypeError('Failed to fetch')), 'network');
  assert.equal(classifySaveError({ status: 423 }), 'locked');
  assert.equal(classifySaveError({ status: 403 }), 'forbidden');
  assert.equal(classifySaveError({ status: 404 }), 'notFound');
  assert.equal(classifySaveError({ status: 401 }), 'auth');
  assert.equal(classifySaveError({ status: 503 }), 'server');
  assert.equal(classifySaveError({ status: 429 }), 'server');
  assert.equal(classifySaveError({ status: 400 }), 'rejected');
  for (const k of [null, 'network', 'server', 'auth', 'conflict']) assert.equal(isRetryableSaveError(k), true, k);
  for (const k of ['locked', 'forbidden', 'notFound', 'rejected']) assert.equal(isRetryableSaveError(k), false, k);
});

test('_noteSaveFailure: 423 nennt den Sperrenden, setzt Klasse + Offline-Flag', () => {
  const app = setApp({ t: (k, p) => `${k}|${p?.user || ''}`, userDisplayName: (e) => (e === 'ann@x' ? 'Ann' : null) });
  const ctx = { ...notebookEditMethods };
  const msg = ctx._noteSaveFailure({ status: 423, body: { locked_by_email: 'ann@x' } });
  assert.equal(msg, 'edit.saveError.lockedBy|Ann');
  assert.equal(app.saveFailKind, 'locked');
  assert.equal(app.saveOffline, true);
});

// ── A: Hintergrund-Saves ─────────────────────────────────────────────────────

test('_fireAutosave/_canBackgroundSave: Modal offen, fremde Seite, Sperrfehler → kein Save', () => {
  const app = setApp();
  let qs = 0;
  const ctx = { ...notebookEditMethods, quickSave() { qs++; } };
  ctx._fireAutosave(5);
  assert.equal(qs, 1, 'Normalfall speichert');

  app.conflictResolution = { pageId: 5 };
  ctx._fireAutosave(5);
  assert.equal(qs, 1, 'offenes Konflikt-Modal → kein Hintergrund-Save');
  app.conflictResolution = null;

  ctx._fireAutosave(6);
  assert.equal(qs, 1, 'für eine andere Seite geplant → kein Save');

  app.saveFailKind = 'locked';
  ctx._fireAutosave(5);
  assert.equal(qs, 1, 'gesperrt → kein automatischer Versuch');
  app.saveFailKind = 'server';
  ctx._fireAutosave(5);
  assert.equal(qs, 2, '5xx → Versuch erlaubt');
});

test('Online-Retry: kein Retry unter offenem Modal und nach 403', () => {
  const app = setApp({ saveOffline: true });
  let qs = 0;
  const ctx = { ...notebookEditMethods, quickSave() { qs++; } };
  ctx._installOnlineRetry();
  try {
    app.conflictResolution = { pageId: 5 };
    app._onlineHandler();
    assert.equal(qs, 0);
    app.conflictResolution = null;
    app.saveFailKind = 'forbidden';
    app._onlineHandler();
    assert.equal(qs, 0);
    app.saveFailKind = 'network';
    app._onlineHandler();
    assert.equal(qs, 1);
  } finally {
    ctx._uninstallOnlineRetry();
  }
});

test('quickSave: offenes Konflikt-Modal → kein Draft-Write, kein PUT', async () => {
  store.clear();
  setApp({ conflictResolution: { pageId: 5 }, canEdit: () => true });
  const ed = mountEditor('<p data-bid="aaaaaaaaaaaaaaaa">a neu</p>');
  try {
    await notebookEditMethods.quickSave.call({ ...notebookEditMethods });
    assert.equal(readDraft(5), null);
  } finally {
    ed.remove();
  }
});

// ── C: Save über einen Seitenwechsel ─────────────────────────────────────────

test('_releaseDraftAfterSave: Draft = Gespeichertes → gelöscht', () => {
  store.clear();
  setApp();
  writeDraft(7, '<p>gespeichert</p>', '<p>alt</p>', 't0');
  notebookEditMethods._releaseDraftAfterSave(7, '<p>gespeichert</p>', { html: '<p>gespeichert</p>', updated_at: 't1' });
  assert.equal(readDraft(7), null);
});

test('_releaseDraftAfterSave: neuerer Draft bleibt, Basis rückt auf den Save vor', () => {
  store.clear();
  setApp();
  writeDraft(7, '<p>gespeichert und weiter</p>', '<p>alt</p>', 't0');
  notebookEditMethods._releaseDraftAfterSave(7, '<p>gespeichert</p>', { html: '<p data-bid="s1">gespeichert</p>', updated_at: 't1' });
  const d = readDraft(7);
  assert.equal(d.html, '<p>gespeichert und weiter</p>');
  assert.equal(d.originalHtml, '<p data-bid="s1">gespeichert</p>');
  assert.equal(d.originalUpdatedAt, 't1');
});

// ── D: Draft-Flush ───────────────────────────────────────────────────────────

test('_teardownEditSession({ keepDraft }): offener Draft-Debounce wird vor dem Abbau eingelöst', () => {
  store.clear();
  setApp({ originalHtml: '<p data-bid="aaaaaaaaaaaaaaaa">a</p>' });
  const ed = mountEditor('<p data-bid="aaaaaaaaaaaaaaaa">a frisch getippt</p>');
  try {
    const ctx = { ...notebookEditMethods, _uninstallFormatMarks() {} };
    ctx._scheduleDraftSave();
    assert.equal(readDraft(5), null, 'Debounce noch offen');
    ctx._teardownEditSession({ keepDraft: true });
    assert.equal(readDraft(5)?.html, '<p data-bid="aaaaaaaaaaaaaaaa">a frisch getippt</p>');
  } finally {
    ed.remove();
  }
});

test('Tab versteckt / pagehide → Draft sofort geschrieben, Listener mit der Session abgebaut', () => {
  store.clear();
  const app = setApp();
  const ed = mountEditor('<p data-bid="aaaaaaaaaaaaaaaa">a versteckt</p>');
  const ctx = { ...notebookEditMethods };
  try {
    ctx._installOnlineRetry();
    window.dispatchEvent(new window.Event('pagehide'));
    assert.equal(readDraft(5)?.html, '<p data-bid="aaaaaaaaaaaaaaaa">a versteckt</p>');
    ctx._uninstallOnlineRetry();
    assert.equal(app._hideFlushHandler, null);
    assert.equal(app._hideFlushVisHandler, null);
  } finally {
    ed.remove();
  }
});

// ── I: Outbox ────────────────────────────────────────────────────────────────

test('Outbox: Draft ohne Basis-Stempel wird nicht gepusht', async () => {
  store.clear();
  writeDraft(9, '<p>alt</p>', '', null);
  let puts = 0;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => { puts++; return { ok: true, status: 200, json: async () => ({}) }; };
  try {
    const root = { ...appOutboxMethods, editMode: false, currentPage: null, conflictResolution: null, $store: { nav: { pages: [{ id: 9, name: 'S' }] } } };
    assert.equal(await root._flushOneDraft(9), 'skip');
    assert.equal(puts, 0, 'kein PUT ohne OCC-Stempel');
    assert.ok(readDraft(9), 'Draft bleibt für den pendingDraft-Banner liegen');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// ── E: Fehlerzustand, Draft-Räumen, Verwerfen-Rückfrage ──────────────────────

// linkedoms DOMParser legt Fragmente nicht in <body> (siehe
// editor-shared-save.test.mjs) — der Dirty-Vergleich braucht hier den Stub.
class FragmentDOMParser {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
}

test('quickSave ohne Änderung räumt Offline-/Konflikt-Zustand und Retry', async () => {
  store.clear();
  const prevParser = globalThis.DOMParser;
  globalThis.DOMParser = FragmentDOMParser;
  const app = setApp({
    canEdit: () => true, saveOffline: true, saveFailKind: 'conflict',
    editConflict: { remoteUpdatedAt: 't9' }, originalHtml: '<p data-bid="aaaaaaaaaaaaaaaa">a</p>',
  });
  const ed = mountEditor('<p data-bid="aaaaaaaaaaaaaaaa">a&nbsp;</p>');
  try {
    await notebookEditMethods.quickSave.call({ ...notebookEditMethods });
    assert.equal(app.editDirty, false);
    assert.equal(app.saveOffline, false);
    assert.equal(app.saveFailKind, null);
    assert.equal(app.editConflict, null);
  } finally {
    ed.remove();
    globalThis.DOMParser = prevParser;
  }
});

test('_flushDraftSaveNow ohne Änderung räumt den Fehlerzustand, nicht unter offenem Modal', () => {
  store.clear();
  const app = setApp({ saveOffline: true, saveFailKind: 'network' });
  const ed = mountEditor('<p data-bid="aaaaaaaaaaaaaaaa">a</p>');
  try {
    app.conflictResolution = { pageId: 5 };
    notebookEditMethods._flushDraftSaveNow.call({ ...notebookEditMethods });
    assert.equal(app.saveFailKind, 'network', 'Modal offen → bleibt');
    app.conflictResolution = null;
    notebookEditMethods._flushDraftSaveNow.call({ ...notebookEditMethods });
    assert.equal(app.saveOffline, false);
    assert.equal(app.saveFailKind, null);
  } finally {
    ed.remove();
  }
});

test('_clearDraftIfSent: eigener Draft fällt, fremder abweichender bleibt', () => {
  store.clear();
  setApp();
  writeDraft(11, '<p>gesendet plus mehr</p>', '<p>alt</p>', 't0');
  assert.equal(notebookEditMethods._clearDraftIfSent(11, '<p>gesendet</p>'), true, 'eigener Tab → überholt');
  assert.equal(readDraft(11), null);

  writeDraft(11, '<p>anderer Tab</p>', '<p>alt</p>', 't0');
  // Als Draft eines anderen Tabs markieren (localStorage-Ablage ohne IndexedDB).
  const key = [...store.keys()].find((k) => JSON.parse(store.get(k) || 'null')?.html === '<p>anderer Tab</p>');
  store.set(key, JSON.stringify({ ...JSON.parse(store.get(key)), tab: 'fremder-tab' }));
  assert.equal(notebookEditMethods._clearDraftIfSent(11, '<p>gesendet</p>'), false);
  assert.equal(readDraft(11)?.html, '<p>anderer Tab</p>');
  assert.equal(notebookEditMethods._clearDraftIfSent(11, '<p>anderer Tab</p>'), true, 'gleicher Stand → geräumt');
});

test('_canBackgroundSave: Verwerfen-Rückfrage offen → kein Autosave', () => {
  setApp();
  let qs = 0;
  const ctx = { ...notebookEditMethods, quickSave() { qs++; } };
  setDiscardAsking(true);
  try {
    ctx._fireAutosave(5);
    assert.equal(qs, 0);
  } finally {
    setDiscardAsking(false);
  }
  ctx._fireAutosave(5);
  assert.equal(qs, 1);
});

test('_keepAsDraft({ conflict: false }) setzt keine Konflikt-Klasse', () => {
  store.clear();
  const app = setApp({ setStatus() {} });
  notebookEditMethods._keepAsDraft({ pageId: 5, html: '<p>x</p>', statusKey: null, conflict: false });
  assert.equal(app.saveOffline, true);
  assert.equal(app.saveFailKind, null);
  notebookEditMethods._keepAsDraft({ pageId: 5, html: '<p>x</p>', statusKey: null });
  assert.equal(app.saveFailKind, 'conflict');
});

// ── S: Einstieg in den Edit-Modus ────────────────────────────────────────────

const { draftBannerMethods } = await import('../../public/js/app/app-view/draft-banner.js');
document.getSelection ??= () => null;
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
const { probeLiveEdit } = await import('../../public/js/editor/live-edit.js');
const { notebookTrampoline } = await import('../../public/js/editor/notebook/trampoline.js');

function readApp(extra = {}) {
  return setApp({
    editMode: false, editDirty: false, checkLoading: false, saveApplying: null, focusActive: false,
    pendingDraft: null, canEdit: () => true, $store: { stt: {}, shell: { uiLocale: 'de' } },
    statuses: [], setStatus(m) { this.statuses.push(m); },
    ...extra,
  });
}
function startCtx(el) {
  return {
    ...notebookEditMethods, _getEditEl: () => el, _startAutosave() {}, _installOnlineRetry() {},
    _historyReset() {}, _installFormatMarks() {}, _uninstallFormatMarks() {}, _stopAutosave() {}, _uninstallOnlineRetry() {},
  };
}
function foreignDraft(pageId, html) {
  writeDraft(pageId, html, '<p data-bid="aaaaaaaaaaaaaaaa">a</p>', '2026-01-01T00:00:00Z');
  const key = [...store.keys()].find((k) => k.startsWith('editor_draft_') && k.endsWith(String(pageId)));
  store.set(key, JSON.stringify({ ...JSON.parse(store.get(key)), tab: 'anderer-tab' }));
}

test('startEdit: laufender Entwurf eines anderen Tabs wird nicht übernommen, ein liegengebliebener schon', () => {
  const html = '<p data-bid="aaaaaaaaaaaaaaaa">a aus dem anderen Tab</p>';
  store.clear();
  let app = readApp();
  let el = editor('');
  foreignDraft(5, html);
  probeLiveEdit(5);
  store.set('notebook_live_edit:5', JSON.stringify({ tab: 'anderer-tab', at: Date.now() + 5 }));
  let ctx = startCtx(el);
  ctx.startEdit();
  assert.equal(app.editMode, true);
  assert.equal(el.textContent.trim(), 'a');
  assert.equal(app.editDirty, false, 'nichts zu speichern');
  assert.ok(app.statuses.includes('edit.openElsewhere'));
  assert.ok(readDraft(5), 'der fremde Entwurf bleibt liegen');
  ctx._teardownEditSession();

  store.delete('notebook_live_edit:5');
  app = readApp();
  el = editor('');
  ctx = startCtx(el);
  ctx.startEdit();
  assert.match(el.textContent, /anderen Tab/);
  assert.equal(app.editDirty, true);
  ctx._teardownEditSession();
});

test('resumeDraft: Banner bleibt, solange das Bearbeiten nicht möglich ist', () => {
  const root = (extra) => Object.assign(readApp({ pendingDraft: { savedAt: 1 }, ...extra }), {
    canStartEdit: notebookTrampoline.canStartEdit, started: 0, startEdit() { this.started++; },
  });
  for (const extra of [{ checkLoading: true }, { saveApplying: 1 }, { canEdit: () => false }, { originalHtml: null }]) {
    const app = root(extra);
    draftBannerMethods.resumeDraft.call(app);
    assert.ok(app.pendingDraft, JSON.stringify(extra));
    assert.equal(app.started, 0);
  }
  const app = root();
  draftBannerMethods.resumeDraft.call(app);
  assert.equal(app.started, 1);
});

test('_refreshPendingDraft: Entwurf ohne echte Änderung zeigt kein Banner', (t) => {
  store.clear();
  // linkedom parst keine Fragmente: dem Vergleich ein ganzes Dokument geben.
  const Raw = globalThis.DOMParser;
  globalThis.DOMParser = class { parseFromString(h) { return parseHTML(`<!doctype html><html><body>${h}</body></html>`).document; } };
  t.after(() => { globalThis.DOMParser = Raw; });
  const app = readApp();
  const server = '<p>Ein Satz.</p>';
  writeDraft(5, '<p>Ein Satz.&nbsp;</p>', server, null);
  draftBannerMethods._refreshPendingDraft.call(app, 5, server);
  assert.equal(app.pendingDraft, null);
  writeDraft(5, '<p>Ein anderer Satz.</p>', server, null);
  draftBannerMethods._refreshPendingDraft.call(app, 5, server);
  assert.ok(app.pendingDraft);
});

test('_refreshPendingDraft: Entwurf eines gerade schreibenden Tabs zeigt kein Banner, der eines abgestürzten schon', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const show = (answers) => {
    store.clear();
    const app = readApp();
    foreignDraft(5, '<p data-bid="aaaaaaaaaaaaaaaa">a aus dem anderen Tab</p>');
    store.set('notebook_live_edit:5', JSON.stringify({ tab: 'anderer-tab', at: Date.now() - 5000 }));
    draftBannerMethods._refreshPendingDraft.call(app, 5, app.originalHtml);
    assert.equal(app.pendingDraft, null, 'wartet auf die Antwort');
    if (answers) store.set('notebook_live_edit:5', JSON.stringify({ tab: 'anderer-tab', at: Date.now() + 5 }));
    return app;
  };
  let app = show(true);
  t.mock.timers.tick(1000);
  assert.equal(app.pendingDraft, null);
  app = show(false);
  t.mock.timers.tick(1000);
  assert.ok(app.pendingDraft, 'abgestürzter Tab: Entwurf wird angeboten');
  app = show(false);
  app.currentPage = { id: 6 };
  t.mock.timers.tick(1000);
  assert.equal(app.pendingDraft, null, 'inzwischen ein anderer Abschnitt');
});

test('normalizeQuotes: gescheitertes Laden wird gemeldet', async () => {
  const app = readApp({ editMode: true });
  globalThis.Alpine = { store: () => ({ selectedBookId: 1 }) };
  const prev = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  try { await startCtx(editor('<p>"a"</p>')).normalizeQuotes(); } finally { globalThis.fetch = prev; }
  assert.deepEqual(app.statuses, ['editor.toolbar.quotesFailed']);
});

test('Schreibrecht entzogen: ein ausdrücklicher Save sagt es', async () => {
  const app = readApp({ editMode: true, canEdit: () => false });
  const ctx = startCtx(editor('<p>neu</p>'));
  await ctx.quickSave();
  await ctx.saveEdit();
  await ctx.quickSave('autosave');
  assert.deepEqual(app.statuses, ['edit.saveError.forbidden', 'edit.saveError.forbidden']);
});
