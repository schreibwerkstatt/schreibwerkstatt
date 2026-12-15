// Bucheditor: Block-Level-Merge bei Stale-Write (cards/book-editor/conflict.js).
// Merge-Plan (pure) und die Zustandsübergänge am Block: still gemergt →
// Basis = Server-Stand, Block dirty; Kollision → Modal-State; Auflösung →
// aufgelöster Stand + Save. DOM-Pfade (aktiver Block, Caret) deckt
// tests/e2e-app/book-editor-merge.spec.js gegen die echte App ab; der Undo-
// Verlauf über einen still gemergten Save läuft hier gegen ein linkedom-DOM.
// Fixtures sind statische HTML-Literale aus dem Test-Source.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.DOMParser = window.DOMParser;
globalThis.NodeFilter = window.NodeFilter || { SHOW_TEXT: 4 };

const { planBlockMerge, bookEditorConflictMethods, CONFLICT_TYPING_GRACE_MS } = await import('../../public/js/cards/book-editor/conflict.js');
const { bookEditorHistoryMethods } = await import('../../public/js/cards/book-editor/history.js');

const P = (bid, text) => `<p data-bid="${bid}">${text}</p>`;
const BASE = P('a1', 'Eins.') + P('a2', 'Zwei.') + P('a3', 'Drei.');

test('planBlockMerge: verschiedene Absätze → clean, beide Änderungen drin', () => {
  const local = P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.');
  const remote = P('a1', 'Eins.') + P('a2', 'Zwei.') + P('a3', 'Drei remote.');
  const plan = planBlockMerge(BASE, local, remote, { enabled: true });
  assert.equal(plan.kind, 'clean');
  assert.equal(plan.html, P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei remote.'));
});

test('planBlockMerge: derselbe Absatz → collision mit genau dieser Stelle', () => {
  const local = P('a1', 'Eins.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.');
  const remote = P('a1', 'Eins remote.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.');
  const plan = planBlockMerge(BASE, local, remote, { enabled: true });
  assert.equal(plan.kind, 'collision');
  assert.deepEqual(plan.conflicts.map((c) => c.bid), ['a2']);
});

test('planBlockMerge: Basis ohne Block-IDs oder Flag aus → fallback', () => {
  assert.equal(planBlockMerge('<p>x</p>', '<p>y</p>', '<p>z</p>', { enabled: true }).kind, 'fallback');
  assert.equal(planBlockMerge(BASE, BASE, BASE, { enabled: false }).kind, 'fallback');
});

// Minimaler Card-Scope, inaktiver Block (kein DOM).
function ctxFor(block) {
  const enqueued = [];
  const drafts = [];
  const ctx = {
    ...bookEditorConflictMethods,
    activePageId: null,
    conflictResolution: null,
    _autosave: { clear: () => {} },
    _syncBlockIds: () => {},
    _historyDrop: () => {},
    _blockById: (id) => (id === block.pageId ? block : null),
    _blockEl: () => null,
    _conflictText: () => 'Konflikt',
    _enqueueSave: (id) => enqueued.push(id),
    // Invariante 18: jeder Weg, der die Basis verschiebt, schreibt den Entwurf nach.
    _writeBlockDraft: (b) => drafts.push({ pageId: b.pageId, base: b.originalUpdatedAt }),
  };
  return { ctx, enqueued, drafts };
}

const blockWith = (html) => ({
  kind: 'page', pageId: 7, html, originalHtml: BASE, originalUpdatedAt: 'T0',
  dirty: true, saving: false, saveError: '', conflict: null, _rev: 0,
});

test('_mergeStaleBlock: kollisionsfrei → Basis = Server-Stand, Block dirty, Re-Hydrate', () => {
  const block = blockWith(P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  const { ctx, drafts } = ctxFor(block);
  const remoteHtml = P('a1', 'Eins.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.');
  const r = ctx._mergeStaleBlock(block, { remoteHtml, remoteUpdatedAt: 'T5', remoteIsSelf: true, remoteDevice: 'Mac' });
  assert.equal(r, 'merged');
  assert.deepEqual(drafts, [{ pageId: 7, base: 'T5' }], 'Entwurf trägt die neue Basis');
  assert.equal(block.html, P('a1', 'Eins lokal.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.'));
  assert.equal(block.originalHtml, remoteHtml, 'nächster Merge rechnet gegen den Server-Stand');
  assert.equal(block.originalUpdatedAt, 'T5', 'der Save läuft gegen den neuen Stempel');
  assert.equal(block.dirty, true);
  assert.equal(block.conflict, null);
  assert.equal(block._rev, 1);
  assert.equal(ctx.conflictResolution, null);
});

test('_mergeStaleBlock: Kollision → Banner + Modal, Basis bleibt bis zur Auflösung', () => {
  const block = blockWith(P('a1', 'Eins.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.') + '<p>Neu lokal.</p>');
  const { ctx, enqueued, drafts } = ctxFor(block);
  const remoteHtml = P('a1', 'Eins remote.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.');
  const r = ctx._mergeStaleBlock(block, { remoteHtml, remoteUpdatedAt: 'T6', remoteIsSelf: false, remoteUserName: 'Bea' });
  assert.equal(r, 'conflict');
  assert.equal(drafts.length, 0, 'Basis bleibt bis zur Auflösung — kein Entwurf auf neuer Basis');
  assert.equal(block.conflict.mergeable, true);
  assert.equal(block.originalUpdatedAt, 'T0');
  assert.equal(ctx.conflictResolution.pageId, 7);
  assert.deepEqual(ctx.conflictResolution.conflicts.map((c) => c.bid), ['a2']);
  assert.ok(ctx.conflictResolution.conflicts[0].view, 'Diff-Ansicht fürs Modal');

  ctx.conflictUiPick('a2', 'both');
  ctx.conflictUiSubmit();
  assert.equal(ctx.conflictResolution, null);
  assert.equal(block.html,
    P('a1', 'Eins remote.') + P('a2', 'Zwei lokal.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.') + '<p>Neu lokal.</p>');
  assert.equal(block.originalHtml, remoteHtml);
  assert.equal(block.originalUpdatedAt, 'T6');
  assert.equal(block.conflict, null);
  assert.equal(block.dirty, true);
  assert.deepEqual(enqueued, [7]);
  assert.deepEqual(drafts, [{ pageId: 7, base: 'T6' }], 'Auflösung schreibt den Entwurf auf der neuen Basis');
});

test('_mergeStaleBlock: ein offenes Modal einer anderen Seite wird nicht ersetzt', () => {
  const block = blockWith(P('a1', 'Eins.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.'));
  const { ctx } = ctxFor(block);
  ctx.conflictResolution = { pageId: 99, decisions: {}, conflicts: [] };
  const r = ctx._mergeStaleBlock(block, { remoteHtml: P('a1', 'Eins.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.'), remoteUpdatedAt: 'T7' });
  assert.equal(r, 'conflict');
  assert.equal(ctx.conflictResolution.pageId, 99);
  assert.ok(block.conflict, 'Banner mit «Konflikt lösen …»');
});

test('_mergeStaleBlock: Basis ohne IDs → fallback, Banner bietet Überschreiben', () => {
  const block = { ...blockWith('<p>lokal</p>'), originalHtml: '<p>alt</p>' };
  const { ctx } = ctxFor(block);
  const r = ctx._mergeStaleBlock(block, { remoteHtml: '<p>remote</p>', remoteUpdatedAt: 'T8' });
  assert.equal(r, 'fallback');
  assert.equal(block.conflict.mergeable, false);
  assert.equal(ctx.conflictResolution, null);
});

test('_mergeStaleBlock: Kollision mitten im Tippen → erst Banner, Modal nach der Tipp-Pause', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const block = blockWith(P('a1', 'Eins.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.'));
  const { ctx } = ctxFor(block);
  ctx.activePageId = 7;
  ctx._lastInputAt = Date.now();
  const reopened = [];
  ctx.reopenBookConflict = (b) => { reopened.push(b.pageId); };
  const r = ctx._mergeStaleBlock(block, { remoteHtml: P('a1', 'Eins.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.'), remoteUpdatedAt: 'T9' });
  assert.equal(r, 'conflict');
  assert.equal(ctx.conflictResolution, null, 'kein Modal mitten im Satz');
  assert.ok(block.conflict, 'Banner steht sofort');
  t.mock.timers.tick(1000);
  ctx._lastInputAt = Date.now();   // weitergetippt
  t.mock.timers.tick(CONFLICT_TYPING_GRACE_MS - 500);
  assert.deepEqual(reopened, [], 'Pause seit der letzten Eingabe noch zu kurz');
  t.mock.timers.tick(CONFLICT_TYPING_GRACE_MS);
  assert.deepEqual(reopened, [7], 'nach der Pause frisch mergen und Modal zeigen');
});

test('_mergeStaleBlock: Kollision in einem nicht getippten Block → Modal sofort', () => {
  const block = blockWith(P('a1', 'Eins.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.'));
  const { ctx } = ctxFor(block);
  ctx.activePageId = 7;
  ctx._lastInputAt = 0;
  ctx._mergeStaleBlock(block, { remoteHtml: P('a1', 'Eins.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.'), remoteUpdatedAt: 'T9' });
  assert.equal(ctx.conflictResolution?.pageId, 7);
});

// ── Undo-Verlauf über einen still gemergten Save ─────────────────────────────
// history.js#_historyRebaseAround + conflict.js#_applyBlockHtml: ein
// kollisionsfreier Merge hebt den Verlauf auf den Remote-Stand — die eigenen
// Schritte bleiben rückgängig machbar, die fremden Blöcke fallen nie heraus.

function setup({ active }) {
  const root = window.document.getElementById('root');
  root.innerHTML = '<div data-book-editor-page="7" contenteditable="true"></div>';
  const el = root.firstElementChild;
  el.innerHTML = BASE;
  const block = {
    kind: 'page', pageId: 7, html: BASE, originalHtml: BASE, originalUpdatedAt: 'T0',
    dirty: false, saving: false, saveError: '', conflict: null, _rev: 0,
  };
  const ctx = {
    ...bookEditorConflictMethods,
    ...bookEditorHistoryMethods,
    $root: root,
    activePageId: 7,
    conflictResolution: null,
    commentRailVisible: false,
    _histTick: 0,
    _autosave: { clear: () => {} },
    _syncBlockIds: () => {},
    _writeBlockDraft: () => {},
    _blockById: (id) => (id === 7 ? block : null),
    _conflictText: () => 'Konflikt',
  };
  // Input-Glue wie _onBlockInput: block.html folgt dem aktiven DOM.
  el.addEventListener('input', () => { if (ctx.activePageId === 7) block.html = el.innerHTML; });
  ctx._historyOnActivate(7, el);
  // Eigener Schritt: «Eins» geändert.
  el.innerHTML = P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.');
  block.html = el.innerHTML;
  block.dirty = true;
  ctx._historyPushNow(7);
  if (!active) {
    ctx._historyOnDeactivate(7);
    ctx.activePageId = null;
  }
  return { ctx, el, block };
}

const REMOTE = P('a1', 'Eins.') + P('a2', 'Zwei.') + P('a3', 'Drei remote.');

test('aktiver Block: Undo nach stillem Merge nimmt nur den eigenen Schritt zurück', () => {
  const { ctx, el, block } = setup({ active: true });
  assert.equal(ctx._mergeStaleBlock(block, { remoteHtml: REMOTE, remoteUpdatedAt: 'T5' }), 'merged');
  assert.match(el.innerHTML, /Eins lokal\..*Drei remote\./);
  assert.equal(ctx.bookEditorCanUndo(), true, 'Verlauf überlebt den Merge');
  ctx.bookEditorUndo();
  assert.match(el.innerHTML, /Eins\.</, 'eigene Änderung zurückgenommen');
  assert.match(el.innerHTML, /Drei remote\./, 'Remote-Änderung bleibt stehen');
  assert.equal(ctx.bookEditorCanUndo(), false, 'kein Stand hinter dem gehobenen Baseline');
  ctx.bookEditorRedo();
  assert.match(el.innerHTML, /Eins lokal\..*Drei remote\./);
});

test('inaktiver Block: Verlauf wird gehoben, Undo nach Reaktivierung behält Remote', () => {
  const { ctx, el, block } = setup({ active: false });
  assert.equal(ctx._mergeStaleBlock(block, { remoteHtml: REMOTE, remoteUpdatedAt: 'T5' }), 'merged');
  assert.equal(block._rev, 1, 'Re-Hydrate angestossen');
  // Reaktivieren: _maybeRehydrate hätte block.html ins DOM geschrieben.
  el.innerHTML = block.html;
  ctx.activePageId = 7;
  ctx._historyOnActivate(7, el);
  ctx.bookEditorUndo();
  assert.match(el.innerHTML, /Eins\.</);
  assert.match(el.innerHTML, /Drei remote\./);
});

test('älterer Stand kollidiert mit Remote: er fällt samt allem Älteren weg', () => {
  const { ctx, el, block } = setup({ active: true });
  // Zwischenstand mit «Drei» anders, danach wieder zurück — der Live-Stand
  // lässt «Drei» unberührt, der Merge ist also clean.
  el.innerHTML = P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei alt.');
  ctx._historyPushNow(7);
  el.innerHTML = P('a1', 'Eins lokal!') + P('a2', 'Zwei.') + P('a3', 'Drei.');
  block.html = el.innerHTML;
  ctx._historyPushNow(7);
  assert.equal(ctx._mergeStaleBlock(block, { remoteHtml: REMOTE, remoteUpdatedAt: 'T5' }), 'merged');
  assert.equal(ctx.bookEditorCanUndo(), false, 'der kollidierende Zwischenstand ist nicht übertragbar');
  ctx.bookEditorUndo();
  assert.match(el.innerHTML, /Eins lokal!.*Drei remote\./, 'kein Undo hinter den Merge');
});
