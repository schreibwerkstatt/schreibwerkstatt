// Bucheditor-Save-Pfad (cards/book-editor/save.js): Leer-Schutz, Rückkehr auf
// den Server-Stand und die Bilanz nach «Alle speichern».

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { document, window } = parseHTML('<body></body>');
globalThis.document = document;
globalThis.window = globalThis.window || window;
// linkedoms DOMParser scheitert an Fragmenten — wie der Browser ein ganzes
// Dokument um das Fragment bauen.
globalThis.DOMParser = class {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
};
globalThis.window.matchMedia ||= () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });

const { isEmptyManuscript, bookEditorSaveMethods } = await import('../../public/js/cards/book-editor/save.js');
const { contentRepo } = await import('../../public/js/repo/content.js');

const statuses = [];
globalThis.window.__app = {
  t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
  setStatus: (msg, isError) => statuses.push({ msg, isError }),
};

test('isEmptyManuscript: ohne Text und ohne Bild/Tabelle/Trenner → leer', () => {
  assert.equal(isEmptyManuscript(''), true);
  assert.equal(isEmptyManuscript('<p></p>'), true);
  assert.equal(isEmptyManuscript('<p> </p><p><br></p>'), true);
});

test('isEmptyManuscript: Abschnitt nur mit Bild, Tabelle oder Trennlinie ist nicht leer', () => {
  // Sonst liess sich ein Bild-Abschnitt nach jeder Änderung nicht mehr speichern.
  assert.equal(isEmptyManuscript('<figure><img src="/x.png" alt=""></figure>'), false);
  assert.equal(isEmptyManuscript('<table><tr><td></td></tr></table>'), false);
  assert.equal(isEmptyManuscript('<hr class="pagebreak">'), false);
  assert.equal(isEmptyManuscript('<p>Text</p>'), false);
});

// Minimaler Card-Scope für _saveBlock bis zum No-Change-Ausgang.
function saveCtx() {
  const drafts = [];
  const ctx = {
    ...bookEditorSaveMethods,
    _autosave: { clear: () => {}, schedule: () => {} },
    _syncBlockIds: () => {},
    _writeBlockDraft: (b) => drafts.push(b.pageId),
  };
  return { ctx, drafts };
}

test('_saveBlock: zurück auf dem Server-Stand räumt Leer-Hinweis, offline und Entwurf', async () => {
  // Ablauf: Block geleert → Leer-Schutz; per Undo zurück → Wechsel speichert
  // nicht (No-Change). Der Hinweis darf dann nicht stehen bleiben.
  const { ctx, drafts } = saveCtx();
  const block = {
    kind: 'page', pageId: 3, html: '<p>gleich</p>', originalHtml: '<p>gleich</p>',
    dirty: true, saving: false, conflict: null, offline: true, saveError: 'bookEditor.emptyAbort',
  };
  await ctx._saveBlock(block);
  assert.equal(block.dirty, false);
  assert.equal(block.saveError, '');
  assert.equal(block.offline, false);
  assert.equal(ctx.blockStatus(block), '');
  assert.deepEqual(drafts, [3], 'Entwurf wird geräumt');
});

test('_saveBlock: geleerter Block bleibt dirty und zeigt den Leer-Hinweis', async () => {
  const { ctx } = saveCtx();
  const block = {
    kind: 'page', pageId: 4, html: '<p></p>', originalHtml: '<p>alt</p>',
    dirty: true, saving: false, conflict: null, offline: false, saveError: '',
  };
  await ctx._saveBlock(block);
  assert.equal(block.dirty, true);
  assert.equal(block.saveError, 'bookEditor.emptyAbort');
});

// «Alle speichern» mit gestubbter Queue: der Stub setzt die Endzustände.
function saveAllCtx(blocks, outcome) {
  const byId = new Map(blocks.map((b) => [b.pageId, b]));
  return {
    ...bookEditorSaveMethods,
    blocks,
    saveQueue: [],
    saveAllRunning: false,
    saveAllIds: [],
    _blockById: (id) => byId.get(id) || null,
    _processQueue: async () => { for (const b of blocks) outcome(b); },
  };
}

const page = (pageId) => ({ kind: 'page', pageId, dirty: true, saving: false, conflict: null, saveError: '', offline: false });

test('saveAllDirty: hängende Abschnitte (Konflikt, Fehler, offline) → eine Fehlermeldung mit Anzahl', async () => {
  statuses.length = 0;
  const blocks = [page(1), page(2), page(3), page(4)];
  const ctx = saveAllCtx(blocks, (b) => {
    if (b.pageId === 1) b.dirty = false;
    if (b.pageId === 2) b.conflict = { remoteUserName: 'x' };
    if (b.pageId === 3) b.offline = true;
    if (b.pageId === 4) b.dirty = true;   // während des Laufs weitergetippt → kein Problem
  });
  await ctx.saveAllDirty();
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].isError, true);
  assert.equal(statuses[0].msg, 'bookEditor.saveAllIncomplete:{"n":2,"total":4}');
  assert.equal(ctx.saveAllRunning, false);
  assert.deepEqual(ctx.saveAllIds, []);
});

test('saveAllDirty: alles gespeichert → keine Meldung', async () => {
  statuses.length = 0;
  const ctx = saveAllCtx([page(1), page(2)], (b) => { b.dirty = false; });
  await ctx.saveAllDirty();
  assert.equal(statuses.length, 0);
});

test('Verlassen während laufendem Save: der Rest wird direkt danach gespeichert, nicht erst nach dem Autosave-Fenster', async () => {
  const puts = [];
  let releasePut;
  const origLoad = contentRepo.loadPage;
  const origSave = contentRepo.savePage;
  let server = { id: 7, html: '<p>a</p>', updated_at: 'T0' };
  contentRepo.loadPage = async () => ({ ...server });
  contentRepo.savePage = (id, body) => {
    puts.push(body.html);
    const done = (at) => { server = { id: 7, html: body.html, updated_at: at }; return { html: body.html, updated_at: at }; };
    if (puts.length === 1) return new Promise((res) => { releasePut = () => res(done('T1')); });
    return Promise.resolve(done('T2'));
  };
  try {
    const block = {
      kind: 'page', pageId: 7, name: 'P', html: '<p>ab</p>', originalHtml: '<p>a</p>', originalUpdatedAt: 'T0',
      dirty: true, saving: false, conflict: null, offline: false, saveError: '', _rev: 0,
    };
    const scheduled = [];
    const ctx = {
      ...bookEditorSaveMethods,
      blocks: [block], saveQueue: [], _queueRun: null,
      _blockById: (id) => (id === 7 ? block : null),
      _autosave: { clear: () => {}, schedule: (id) => scheduled.push(id) },
      _savedFlash: { set: () => {} },
      _syncBlockIds: () => {},
      _writeBlockDraft: () => {},
      _scheduleBlockDraft: () => {},
    };
    ctx._enqueueSave(7);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(block.saving, true, 'erster PUT läuft');
    // Weitergetippt und Abschnitt verlassen, während der PUT läuft.
    block.html = '<p>abc</p>';
    ctx._enqueueSave(7);
    releasePut();
    await ctx._queueRun;
    await ctx._queueRun;
    assert.deepEqual(puts, ['<p>ab</p>', '<p>abc</p>'], 'zweiter PUT folgt sofort');
    assert.equal(block.dirty, false);
  } finally {
    contentRepo.loadPage = origLoad;
    contentRepo.savePage = origSave;
  }
});

test('save.failed-Event nur beim ersten Fehler des Blocks, nicht je neuem Versuch', async () => {
  const events = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { if (url === '/usage/event') events.push(JSON.parse(opts.body).event); return { ok: true }; };
  const origLoad = contentRepo.loadPage;
  const origSave = contentRepo.savePage;
  contentRepo.loadPage = async () => ({ id: 8, html: '<p>a</p>', updated_at: 'T0' });
  contentRepo.savePage = async () => { const e = new Error('HTTP 403'); e.status = 403; e.body = { error_code: 'FORBIDDEN' }; throw e; };
  try {
    const block = {
      kind: 'page', pageId: 8, name: 'P', html: '<p>ab</p>', originalHtml: '<p>a</p>', originalUpdatedAt: 'T0',
      dirty: true, saving: false, conflict: null, offline: false, saveError: '', _rev: 0,
    };
    const { ctx } = saveCtx();
    await ctx._saveBlock(block);
    assert.ok(block.saveError, 'Fehler steht am Block');
    await ctx._saveBlock(block);
    assert.deepEqual(events.filter((e) => e === 'save.failed').length, 1);
  } finally {
    globalThis.fetch = origFetch;
    contentRepo.loadPage = origLoad;
    contentRepo.savePage = origSave;
  }
});

test('Leer speichern: nach Bestätigung geht der geleerte Abschnitt raus, ohne Bestätigung nie', async () => {
  const puts = [];
  const origLoad = contentRepo.loadPage;
  const origSave = contentRepo.savePage;
  contentRepo.loadPage = async () => ({ id: 9, html: '<p>alt</p>', updated_at: 'T0' });
  contentRepo.savePage = async (id, body) => { puts.push(body.html); return { html: body.html, updated_at: 'T1' }; };
  let answer = false;
  window.__app.appConfirm = async () => answer;
  try {
    const block = {
      kind: 'page', pageId: 9, name: 'P', html: '<p></p>', originalHtml: '<p>alt</p>', originalUpdatedAt: 'T0',
      dirty: true, saving: false, conflict: null, offline: false, saveError: '', _rev: 0,
    };
    const { ctx } = saveCtx();
    ctx._savedFlash = { set: () => {} };
    ctx._enqueueSave = () => ctx._saveBlock(block);
    ctx._canEdit = () => true;
    await ctx._saveBlock(block);
    assert.equal(block.emptyBlocked, true, 'Leer-Schutz greift und bietet den Knopf an');
    await ctx.saveBlockEmpty(block);
    assert.deepEqual(puts, [], 'abgelehnt → nichts gespeichert');
    answer = true;
    await ctx.saveBlockEmpty(block);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(puts.length, 1, 'bestätigt → gespeichert');
    assert.equal(block.dirty, false);
    assert.equal(block.emptyBlocked, false);
    assert.equal(block.saveError, '');
  } finally {
    contentRepo.loadPage = origLoad;
    contentRepo.savePage = origSave;
    delete window.__app.appConfirm;
  }
});
