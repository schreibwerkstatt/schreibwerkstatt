// Bucheditor: gleichzeitiges Bearbeiten desselben Abschnitts (anderer User,
// anderes Gerät, anderer Tab). Läuft gegen einen Karten-Scope aus den echten
// Methoden-Modulen (save, conflict, remote, drafts, structure, history) mit
// linkedom-DOM; nur Netz (contentRepo) und Timer sind gestubbt.
//   1  Umbenennen anderswo wird nicht zurückgeschrieben (Text-Save ohne Namen,
//      Name zieht nach)
//   2  Nachladen räumt keinen fremden Entwurf
//   3  Meldungen während Laden/Read/Save gehen nicht verloren
//   4  Fremder Save mergt sofort in einen ungespeicherten Block
//   5  Nachladen in den aktiven Block hält den Undo-Verlauf
//   6  Server-Bereinigung erzeugt keine Schein-Kollision
//   7  Kollision mitten im Tippen: kollisionsfreie Absätze werden trotzdem
//      gespeichert, das Banner fällt, sobald die Kollision weg ist
//   8  «Konflikt lösen …» stuft kein Modal eines anderen Abschnitts herab
//   9  Struktur: zusammengeführt (Text in den Ziel-Abschnitt oder die Ablage),
//      geteilt (geänderter Absatz landet im neuen Abschnitt, nie doppelt)
// Fixtures sind statische HTML-Literale aus dem Test-Source.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const store = new Map();
globalThis.localStorage = {
  get length() { return store.size; },
  key(i) { return [...store.keys()][i] ?? null; },
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { store.set(k, String(v)); },
  removeItem(k) { store.delete(k); },
  clear() { store.clear(); },
};
globalThis.sessionStorage = globalThis.sessionStorage || {
  _m: new Map(),
  getItem(k) { return this._m.get(k) ?? null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
};
const { window: dom } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
globalThis.window = dom;
globalThis.document = dom.document;
globalThis.NodeFilter = dom.NodeFilter || { SHOW_TEXT: 4 };
// linkedoms DOMParser scheitert an Fragmenten — ganzes Dokument wie im Browser.
globalThis.DOMParser = class {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
};
const statuses = [];
Object.assign(globalThis.window, {
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  __app: {
    t: (k, p) => (p ? `${k}:${JSON.stringify(p)}` : k),
    setStatus: (...a) => statuses.push(a),
    appConfirm: async () => true,
  },
});

const { buildSavePayload } = await import('../../public/js/editor/shared/save-pipeline.js');
const { readDraft, writeDraft, clearDraftIfWriter } = await import('../../public/js/editor/draft-storage.js');
const { contentRepo } = await import('../../public/js/repo/content.js');
const { createTimerBag } = await import('../../public/js/editor/shared/timers.js');
const { bookEditorSaveMethods } = await import('../../public/js/cards/book-editor/save.js');
const { bookEditorConflictMethods, planBlockMerge } = await import('../../public/js/cards/book-editor/conflict.js');
const { bookEditorRemoteMethods } = await import('../../public/js/cards/book-editor/remote.js');
const { bookEditorDraftMethods } = await import('../../public/js/cards/book-editor/drafts.js');
const { bookEditorStructureMethods } = await import('../../public/js/cards/book-editor/structure.js');
const { bookEditorHistoryMethods } = await import('../../public/js/cards/book-editor/history.js');
const { bookEditorRelocateMethods } = await import('../../public/js/cards/book-editor/relocate.js');
const { buildBlocksFromPages } = await import('../../public/js/cards/book-editor/blocks.js');
const { mergeBlocks } = await import('../../public/js/editor/shared/block-merge.js');

const P = (bid, text) => `<p data-bid="${bid}">${text}</p>`;
const BASE = P('a1', 'Eins.') + P('a2', 'Zwei.') + P('a3', 'Drei.');

// ── Netz-Stub: ein Server mit Seiten { id → { html, updated_at, name } } ──
let server = new Map();
let stamp = 0;
const puts = [];
const nextStamp = () => `2026-12-24T10:00:${String(++stamp).padStart(2, '0')}.000Z`;
function serve(pages) {
  server = new Map(pages.map((p) => [p.id, { ...p }]));
  puts.length = 0;
}
contentRepo.loadPage = async (id) => {
  const p = server.get(Number(id));
  if (!p) throw Object.assign(new Error('404'), { status: 404 });
  return { id: Number(id), ...p };
};
contentRepo.savePage = async (id, body) => {
  const p = server.get(Number(id));
  puts.push({ id: Number(id), body });
  if (body.expected_updated_at && body.expected_updated_at !== p.updated_at) {
    throw Object.assign(new Error('409'), { status: 409, code: 'PAGE_CONFLICT', body: { server_updated_at: p.updated_at } });
  }
  p.html = body.html;
  if (typeof body.name === 'string') p.name = body.name;
  p.updated_at = nextStamp();
  return { id: Number(id), ...p };
};
const remoteSave = (id, html, extra = {}) => {
  const p = server.get(id);
  Object.assign(p, { html, updated_at: nextStamp(), ...extra });
};

// Karten-Scope wie in book-editor-card.js (Methoden gespreadet, gemeinsames this).
function makeCard(pages, { active = null } = {}) {
  const root = document.getElementById('root');
  root.innerHTML = '';
  const blocks = buildBlocksFromPages(pages.map((p) => ({ pageId: p.id, pageName: p.name, chapterId: 1, chapterName: 'K', html: p.html, updated_at: p.updated_at })), null);
  for (const b of blocks) {
    if (b.kind !== 'page') continue;
    const el = document.createElement('div');
    el.setAttribute('data-book-editor-page', String(b.pageId));
    el.innerHTML = b.html;
    root.appendChild(el);
  }
  const card = {
    ...bookEditorSaveMethods,
    ...bookEditorConflictMethods,
    ...bookEditorRemoteMethods,
    ...bookEditorDraftMethods,
    ...bookEditorStructureMethods,
    ...bookEditorHistoryMethods,
    ...bookEditorRelocateMethods,
    $root: root,
    blocks,
    loading: false,
    activePageId: null,
    conflictResolution: null,
    saveQueue: [],
    commentRailVisible: false,
    structureStale: false,
    _namesRev: 0,
    _histTick: 0,
    _lastInputAt: 0,
    _structureComparable: false,
    _autosave: { clear: () => {}, schedule: () => {}, clearAll: () => {} },
    _savedFlash: { set: () => {}, clearAll: () => {} },
    _draftTimers: createTimerBag(),
    _blockById(id) { return this.blocks.find((b) => b.kind === 'page' && b.pageId === Number(id)) || null; },
    _scheduleCommentRecompute: () => {},
    _scheduleFindRefresh: () => {},
    _checkStructure: () => {},
    _deactivateBlock() { this.activePageId = null; },
    _dropFindMatchesOf: () => {},
    $nextTick: (fn) => fn?.(),
  };
  if (active != null) {
    card.activePageId = active;
    const el = card._blockEl(active);
    el.addEventListener('input', () => { if (card.activePageId === active) card._blockById(active).html = el.innerHTML; });
    card._historyOnActivate(active, el);
  }
  return card;
}

// Im aktiven Block «tippen» (wie _onBlockInput).
function type(card, pageId, html) {
  const block = card._blockById(pageId);
  const el = card._blockEl(pageId);
  if (el && card.activePageId === pageId) el.innerHTML = html;
  block.html = html;
  card._lastInputAt = Date.now();
  card._markBlockDirty(block);
  if (card.activePageId === pageId) card._historyPushNow(pageId);
}

// ── 1 Umbenennen ────────────────────────────────────────────────────────────

test('1: buildSavePayload schickt kein Namensfeld', () => {
  const p = buildSavePayload({ html: '<p>x</p>', source: 'book' });
  assert.equal('name' in p, false);
});

test('1: Text-Save nach Umbenennen anderswo schreibt den alten Namen nicht zurück', async () => {
  store.clear();
  serve([{ id: 5, html: BASE, updated_at: 'T0', name: 'Alt' }]);
  const card = makeCard([{ id: 5, html: BASE, updated_at: 'T0', name: 'Alt' }]);
  // B benennt um (Stempel bewegt sich, Text gleich) — die Meldung kommt noch nicht an.
  remoteSave(5, BASE, { name: 'Neu von B' });
  type(card, 5, P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  await card._saveBlock(card._blockById(5));
  assert.equal(puts.length, 1);
  assert.equal('name' in puts[0].body, false, 'Text-Save ohne Namensfeld');
  assert.equal(server.get(5).name, 'Neu von B', 'Umbenennung bleibt');
  assert.equal(card._blockById(5).name, 'Neu von B', 'Block übernimmt den Namen aus der Save-Antwort');
});

test('1: Nachladen zieht den Namen nach; Umbenennen in diesem Tab (TREE_RENAMED) ebenso', async () => {
  serve([{ id: 6, html: BASE, updated_at: 'T0', name: 'Alt' }]);
  const card = makeCard([{ id: 6, html: BASE, updated_at: 'T0', name: 'Alt' }]);
  remoteSave(6, BASE, { name: 'Remote-Name' });
  await card._pullRemoteBlock(6);
  assert.equal(card._blockById(6).name, 'Remote-Name');
  assert.ok(card._namesRev > 0, 'Inhaltsverzeichnis rechnet neu');
  window.Alpine = { store: () => ({ pages: [{ id: 6, name: 'Hier umbenannt' }] }) };
  try { card._onTreeRenamed({ kind: 'page', id: 6 }); } finally { delete window.Alpine; }
  assert.equal(card._blockById(6).name, 'Hier umbenannt');
});

// ── 2 Fremde Entwürfe ───────────────────────────────────────────────────────

test('2: Nachladen in einen unveränderten Block räumt den Entwurf des Notebook-Editors nicht', async () => {
  store.clear();
  serve([{ id: 8, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 8, html: BASE, updated_at: 'T0', name: 'S' }]);
  writeDraft(8, P('a1', 'Notebook ungesendet.') + P('a2', 'Zwei.') + P('a3', 'Drei.'), BASE, 'T0', { writer: 'notebook' });
  remoteSave(8, P('a1', 'Eins.') + P('a2', 'Zwei.') + P('a3', 'Drei remote.'));
  await card._pullRemoteBlock(8);
  assert.match(card._blockById(8).html, /Drei remote/);
  assert.equal(readDraft(8)?.writer, 'notebook', 'fremder Entwurf bleibt');
  card._writeBlockDraft(card._blockById(8));
  assert.equal(readDraft(8)?.writer, 'notebook', 'auch das Räumen eines sauberen Blocks lässt ihn stehen');
});

test('2: clearDraftIfWriter räumt nur den eigenen (oder den übernommenen) Entwurf', () => {
  store.clear();
  writeDraft(9, '<p>nb</p>', '<p>b</p>', 'T0', { writer: 'notebook' });
  assert.equal(clearDraftIfWriter(9, 'book'), false);
  assert.ok(readDraft(9));
  const { savedAt } = readDraft(9);
  assert.equal(clearDraftIfWriter(9, 'book', { savedAt }), true, 'übernommener Entwurf (gleicher Stand) darf weg');
  assert.equal(readDraft(9), null);
  writeDraft(9, '<p>bk</p>', '<p>b</p>', 'T0', { writer: 'book' });
  assert.equal(clearDraftIfWriter(9, 'book'), true);
  assert.equal(readDraft(9), null);
  assert.equal(clearDraftIfWriter(9, 'book'), true, 'kein Entwurf = nichts zu tun');
});

test('2: gespeicherter Block räumt den Entwurf, den er aus dem Notebook übernommen hat', async () => {
  store.clear();
  serve([{ id: 10, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 10, html: BASE, updated_at: 'T0', name: 'S' }]);
  writeDraft(10, P('a1', 'Nach Absturz.') + P('a2', 'Zwei.') + P('a3', 'Drei.'), BASE, 'T0', { writer: 'notebook' });
  card._restoreBlockDrafts();
  await card._processQueue();
  assert.match(server.get(10).html, /Nach Absturz/);
  assert.equal(readDraft(10), null);
});

// ── 3 Meldungen während Laden/Read/Save ────────────────────────────────────

test('3: Meldung während eines laufenden Reads wird danach nachgeholt', async () => {
  serve([{ id: 11, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 11, html: BASE, updated_at: 'T0', name: 'S' }]);
  const orig = contentRepo.loadPage;
  let release;
  let calls = 0;
  contentRepo.loadPage = async (id) => {
    calls++;
    if (calls === 1) { const r = await orig(id); await new Promise((res) => { release = res; }); return r; }
    return orig(id);
  };
  try {
    remoteSave(11, P('a1', 'Eins v1.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
    const first = card._pullRemoteBlock(11);
    await new Promise((r) => setTimeout(r, 0));
    remoteSave(11, P('a1', 'Eins v2.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
    await card._pullRemoteBlock(11);   // läuft auf den Read oben auf
    release();
    await first;
    await new Promise((r) => setTimeout(r, 0));
  } finally { contentRepo.loadPage = orig; }
  assert.match(card._blockById(11).html, /Eins v2/, 'die zweite Meldung ist nicht verloren');
});

test('3: Meldung während Laden und während eines Saves wird danach nachgeholt', async () => {
  serve([{ id: 12, html: BASE, updated_at: 'T0', name: 'S' }, { id: 13, html: BASE, updated_at: 'T0', name: 'T' }]);
  const card = makeCard([{ id: 12, html: BASE, updated_at: 'T0', name: 'S' }, { id: 13, html: BASE, updated_at: 'T0', name: 'T' }]);
  card.loading = true;
  remoteSave(12, P('a1', 'Eins remote.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  await card._pullRemoteBlock(12);
  assert.doesNotMatch(card._blockById(12).html, /remote/);
  card.loading = false;
  await card._flushRemotePending();
  assert.match(card._blockById(12).html, /Eins remote/, 'nach dem Laden nachgeholt');

  const b13 = card._blockById(13);
  b13.saving = true;
  remoteSave(13, P('a1', 'Eins.') + P('a2', 'Zwei remote.') + P('a3', 'Drei.'));
  await card._pullRemoteBlock(13);
  assert.doesNotMatch(b13.html, /remote/);
  b13.saving = false;
  await card._flushRemotePending(13);
  assert.match(b13.html, /Zwei remote/, 'nach dem Save nachgeholt');
});

// ── 4 Sofort-Merge in einen ungespeicherten Block ──────────────────────────

test('4: fremder Save in einem anderen Absatz mergt sofort, Block bleibt ungespeichert', async () => {
  store.clear();
  serve([{ id: 14, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 14, html: BASE, updated_at: 'T0', name: 'S' }], { active: 14 });
  type(card, 14, P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  const remote = P('a1', 'Eins.') + P('a2', 'Zwei.') + P('a3', 'Drei remote.');
  remoteSave(14, remote);
  await card._pullRemoteBlock(14);
  const b = card._blockById(14);
  assert.match(card._blockEl(14).innerHTML, /Eins lokal\..*Drei remote\./, 'aktiver Block zeigt den Remote-Absatz');
  assert.equal(b.originalHtml, remote, 'Basis = Server-Stand');
  assert.equal(b.originalUpdatedAt, server.get(14).updated_at);
  assert.equal(b.dirty, true);
  assert.equal(b.conflict, null);
  assert.equal(readDraft(14)?.originalUpdatedAt, server.get(14).updated_at, 'Entwurf auf der neuen Basis');
  assert.equal(card.bookEditorCanUndo(), true, 'Verlauf gehoben, nicht verworfen');
  card.bookEditorUndo();
  assert.match(card._blockEl(14).innerHTML, /Eins\.<.*Drei remote\./, 'Undo nimmt nur den eigenen Schritt');
});

test('4: Kollision beim Sofort-Merge → nur Banner, kein Modal, Basis bleibt', async () => {
  serve([{ id: 15, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 15, html: BASE, updated_at: 'T0', name: 'S' }], { active: 15 });
  type(card, 15, P('a1', 'Eins.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.'));
  remoteSave(15, P('a1', 'Eins.') + P('a2', 'Ganz anders remote.') + P('a3', 'Drei.'));
  await card._pullRemoteBlock(15);
  const b = card._blockById(15);
  assert.ok(b.conflict?.mergeable, 'Banner');
  assert.equal(card.conflictResolution, null, 'kein Modal');
  assert.equal(b.originalHtml, BASE);
  assert.match(card._blockEl(15).innerHTML, /Zwei lokal/);
});

// ── 5 Undo-Verlauf beim Nachladen in den aktiven Block ─────────────────────

test('5: Stempel-Sprung ohne Textänderung (Umbenennen/Verschieben) lässt DOM und Verlauf stehen', async () => {
  serve([{ id: 16, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 16, html: BASE, updated_at: 'T0', name: 'S' }], { active: 16 });
  type(card, 16, P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  await card._saveBlock(card._blockById(16));
  assert.equal(card._blockById(16).dirty, false);
  const el = card._blockEl(16);
  const firstChild = el.firstElementChild;
  remoteSave(16, server.get(16).html, { name: 'Verschoben' });
  await card._pullRemoteBlock(16);
  assert.equal(el.firstElementChild, firstChild, 'kein DOM-Austausch');
  assert.equal(card._blockById(16).originalUpdatedAt, server.get(16).updated_at, 'Stempel nachgezogen');
  assert.equal(card.bookEditorCanUndo(), true, 'Verlauf bleibt');
});

test('5: echte fremde Änderung im aktiven, sauberen Block hebt den Verlauf statt ihn zu verwerfen', async () => {
  serve([{ id: 17, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 17, html: BASE, updated_at: 'T0', name: 'S' }], { active: 17 });
  type(card, 17, P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  await card._saveBlock(card._blockById(17));
  const saved = server.get(17).html;
  remoteSave(17, saved.replace('Drei.', 'Drei remote.'));
  await card._pullRemoteBlock(17);
  assert.match(card._blockEl(17).innerHTML, /Drei remote/);
  assert.equal(card.bookEditorCanUndo(), true, 'eigener Schritt bleibt rückgängig machbar');
  card.bookEditorUndo();
  assert.match(card._blockEl(17).innerHTML, /Eins\.<.*Drei remote\./);
});

// ── 6 Schein-Kollision durch Server-Bereinigung ────────────────────────────

test('6: lokal nur bereinigungs-gleich zur Basis (Rand-NBSP, nackte URL) → keine Kollision', () => {
  const base = P('a1', 'Eins https://x.example') + P('a2', 'Zwei.');
  // Client-Form desselben Absatzes: so lag er nach dem Save im Block, der Server
  // hat verlinkt und den Rand-Leerraum entfernt.
  const local = P('a1', 'Eins https://x.example&nbsp;') + P('a2', 'Zwei lokal.');
  const serverBase = P('a1', 'Eins <a href="https://x.example">https://x.example</a>') + P('a2', 'Zwei.');
  const remote = P('a1', 'Eins <a href="https://x.example">https://x.example</a> remote') + P('a2', 'Zwei.');
  assert.equal(mergeBlocks(serverBase, local, remote).conflicts.length, 1, 'Vorbedingung: der rohe Block-Merge kollidiert');
  assert.equal(planBlockMerge(base, local, remote, { enabled: true }).kind, 'clean', 'ebenso gegen die unbereinigte Basis');
  const plan = planBlockMerge(serverBase, local, remote, { enabled: true });
  assert.equal(plan.kind, 'clean');
  assert.match(plan.html, /remote/);
  assert.match(plan.html, /Zwei lokal/);
});

// ── 7 Kollision mitten im Tippen ───────────────────────────────────────────

test('7: Kollision beim Tippen speichert die kollisionsfreien Absätze, der kollidierende bleibt lokal', async () => {
  store.clear();
  serve([{ id: 18, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 18, html: BASE, updated_at: 'T0', name: 'S' }], { active: 18 });
  type(card, 18, P('a1', 'Eins lokal.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.'));
  remoteSave(18, P('a1', 'Eins.') + P('a2', 'Zwei ganz anders.') + P('a3', 'Drei.'));
  await card._saveBlock(card._blockById(18));
  const b = card._blockById(18);
  assert.match(server.get(18).html, /Eins lokal/, 'kollisionsfreier Absatz gespeichert');
  assert.match(server.get(18).html, /Zwei ganz anders/, 'kollidierender Absatz bleibt auf dem Server wie von B');
  assert.doesNotMatch(server.get(18).html, /Zwei lokal/);
  assert.match(b.html, /Zwei lokal/, 'eigene Fassung bleibt im Block');
  assert.ok(b.conflict, 'Banner steht');
  assert.equal(b.dirty, true);
  assert.equal(card.conflictResolution, null, 'kein Modal beim Tippen');

  // Weiter getippt (anderer Absatz): der nächste Autosave speichert wieder, ohne
  // den kollidierenden Absatz des anderen zu überschreiben.
  type(card, 18, b.html.replace('Drei.', 'Drei lokal.'));
  await card._saveBlock(b);
  assert.match(server.get(18).html, /Drei lokal/);
  assert.match(server.get(18).html, /Zwei ganz anders/);
  assert.ok(b.conflict, 'Kollision weiter offen');

  // Kollision löst sich auf (eigene Fassung = fremde): Banner fällt von selbst.
  type(card, 18, b.html.replace('Zwei lokal.', 'Zwei ganz anders.'));
  await card._saveBlock(b);
  assert.equal(b.conflict, null, 'Banner geräumt');
  assert.equal(b.dirty, false);
});

test('7: der Entwurf einer offenen Kollision trägt den alten Stempel — ein Neustart mergt erneut', async () => {
  store.clear();
  serve([{ id: 19, html: BASE, updated_at: 'T0', name: 'S' }]);
  const card = makeCard([{ id: 19, html: BASE, updated_at: 'T0', name: 'S' }], { active: 19 });
  type(card, 19, P('a1', 'Eins lokal.') + P('a2', 'Zwei lokal.') + P('a3', 'Drei.'));
  remoteSave(19, P('a1', 'Eins.') + P('a2', 'Zwei anders.') + P('a3', 'Drei.'));
  await card._saveBlock(card._blockById(19));
  card._writeBlockDraft(card._blockById(19));
  const d = readDraft(19);
  assert.notEqual(d.originalUpdatedAt, server.get(19).updated_at, 'Stempel ist veraltet → Pre-Check mergt');
  assert.match(d.originalHtml, /Zwei\./, 'Basis trägt für den kollidierenden Absatz die alte Fassung');
});

// ── 8 «Konflikt lösen …» ───────────────────────────────────────────────────

test('8: ein während des Reads geöffnetes Modal eines anderen Abschnitts bleibt', async () => {
  serve([{ id: 20, html: P('a1', 'Eins remote.') + P('a2', 'Zwei.') + P('a3', 'Drei.'), updated_at: 'T9', name: 'S' }]);
  const card = makeCard([{ id: 20, html: BASE, updated_at: 'T0', name: 'S' }]);
  const b = card._blockById(20);
  b.html = P('a1', 'Eins lokal.') + P('a2', 'Zwei.') + P('a3', 'Drei.');
  b.dirty = true;
  b.conflict = { mergeable: true };
  const orig = contentRepo.loadPage;
  contentRepo.loadPage = async (id) => {
    card.conflictResolution = { pageId: 99, decisions: {}, conflicts: [] };
    return orig(id);
  };
  try { await card.reopenBookConflict(b); } finally { contentRepo.loadPage = orig; }
  assert.equal(card.conflictResolution?.pageId, 99);
});

// ── 9 Struktur ─────────────────────────────────────────────────────────────

test('9a: Abschnitt anderswo in den Vorgänger zusammengeführt → eigene Änderung landet dort', async () => {
  store.clear();
  const X = P('x1', 'Ix.');
  const Y = P('y1', 'Ypsilon eins.') + P('y2', 'Ypsilon zwei.');
  serve([{ id: 30, html: X, updated_at: 'T0', name: 'X' }, { id: 31, html: Y, updated_at: 'T0', name: 'Y' }]);
  const card = makeCard([{ id: 30, html: X, updated_at: 'T0', name: 'X' }, { id: 31, html: Y, updated_at: 'T0', name: 'Y' }]);
  const y = card._blockById(31);
  y.html = P('y1', 'Ypsilon eins lokal.') + P('y2', 'Ypsilon zwei.');
  y.dirty = true;
  card._writeBlockDraft(y);
  // B führt zusammen: X trägt jetzt beide, Y ist weg.
  remoteSave(30, X + Y);
  server.delete(31);
  await card._pullRemoteBlock(30);
  card._onPageGone(31);
  assert.equal(y.deleted, true);
  window.Alpine = { store: () => ({ pages: [{ id: 30, name: 'X' }], selectedBookId: 1 }) };
  try { await card.carryDeletedBlock(y); } finally { delete window.Alpine; }
  const x = card._blockById(30);
  assert.equal(card._blockById(31), null, 'gelöschter Block ist weg');
  assert.match(x.html, /Ix\..*Ypsilon eins lokal\..*Ypsilon zwei\./, 'Änderung im Ziel-Abschnitt');
  assert.equal(readDraft(31), null, 'eigener Entwurf geräumt');
  await card._processQueue();
  assert.match(server.get(30).html, /Ix\..*Ypsilon eins lokal\..*Ypsilon zwei\./, 'gespeichert');
  assert.equal(server.get(30).html.match(/Ypsilon eins/g).length, 1, 'nicht doppelt');
});

test('9a: Ziel nicht auffindbar → Text geht in die Ablage statt verloren', async () => {
  store.clear();
  serve([{ id: 32, html: P('q1', 'Fremd.'), updated_at: 'T0', name: 'Q' }]);
  const card = makeCard([{ id: 33, html: P('z1', 'Zett.'), updated_at: 'T0', name: 'Z' }]);
  const z = card._blockById(33);
  z.html = P('z1', 'Zett lokal.');
  z.dirty = true;
  card._onPageGone(33);
  const stashed = [];
  card._postStash = async (bookId, body) => { stashed.push(body); return { id: 1 }; };
  window.Alpine = { store: () => ({ pages: [{ id: 32, name: 'Q' }], selectedBookId: 1 }) };
  try { await card.carryDeletedBlock(z); } finally { delete window.Alpine; }
  assert.equal(stashed.length, 1);
  assert.match(stashed[0].html, /Zett lokal/);
  assert.equal(card._blockById(33), null);
});

test('9b: Abschnitt anderswo geteilt, Absatz im abgetrennten Teil geändert → dort übernommen, nie doppelt', async () => {
  store.clear();
  const head = P('h1', 'Kopf.');
  const tail = P('t1', 'Schwanz eins.') + P('t2', 'Schwanz zwei.');
  serve([{ id: 40, html: head + tail, updated_at: 'T0', name: 'X' }]);
  const card = makeCard([{ id: 40, html: head + tail, updated_at: 'T0', name: 'X' }], { active: 40 });
  type(card, 40, head + P('t1', 'Schwanz eins lokal.') + P('t2', 'Schwanz zwei.'));
  // B teilt: X behält den Kopf, der neue Abschnitt 41 trägt den Schwanz.
  remoteSave(40, head);
  server.set(41, { html: tail, updated_at: nextStamp(), name: 'X (2)' });
  window.Alpine = { store: () => ({ pages: [{ id: 40, name: 'X' }, { id: 41, name: 'X (2)' }], selectedBookId: 1 }) };
  try { await card._saveBlock(card._blockById(40)); } finally { delete window.Alpine; }
  const b = card._blockById(40);
  assert.equal(card.conflictResolution, null, 'kein Modal «remote gelöscht / lokal geändert»');
  assert.equal(b.conflict, null);
  assert.match(server.get(41).html, /Schwanz eins lokal/, 'Änderung im neuen Abschnitt');
  assert.doesNotMatch(server.get(40).html, /Schwanz/, 'nicht doppelt in X');
  assert.doesNotMatch(b.html, /Schwanz/);
});

test('9c: im gewanderten Absatz weitergetippt, während die Nachbarn geladen werden → nichts geht verloren', async () => {
  store.clear();
  const head = P('h1', 'Kopf.');
  const tail = P('t1', 'Schwanz eins.');
  serve([{ id: 42, html: head + tail, updated_at: 'T0', name: 'X' }]);
  const card = makeCard([{ id: 42, html: head + tail, updated_at: 'T0', name: 'X' }], { active: 42 });
  type(card, 42, head + P('t1', 'Schwanz lokal.'));
  remoteSave(42, head);
  server.set(43, { html: tail, updated_at: nextStamp(), name: 'X (2)' });
  window.Alpine = { store: () => ({ pages: [{ id: 42, name: 'X' }, { id: 43, name: 'X (2)' }], selectedBookId: 1 }) };
  const find = card._findBidOwners;
  card._findBidOwners = async function (...a) {
    const r = await find.apply(this, a);
    type(card, 42, head + P('t1', 'Schwanz lokal, spaeter.'));
    return r;
  };
  try { await card._saveBlock(card._blockById(42)); } finally { delete window.Alpine; }
  const all = server.get(43).html + card._blockById(42).html;
  assert.match(all, /spaeter/);
});

test('9d: während des Schreibens in den neuen Abschnitt weitergetippt → die neuere Fassung bleibt im Block', async () => {
  store.clear();
  const head = P('h1', 'Kopf.');
  const tail = P('t1', 'Schwanz eins.');
  serve([{ id: 44, html: head + tail, updated_at: 'T0', name: 'X' }]);
  const card = makeCard([{ id: 44, html: head + tail, updated_at: 'T0', name: 'X' }], { active: 44 });
  type(card, 44, head + P('t1', 'Schwanz lokal.'));
  remoteSave(44, head);
  server.set(45, { html: tail, updated_at: nextStamp(), name: 'X (2)' });
  window.Alpine = { store: () => ({ pages: [{ id: 44, name: 'X' }, { id: 45, name: 'X (2)' }], selectedBookId: 1 }) };
  const write = card._writeIntoPage;
  card._writeIntoPage = async function (...a) {
    const r = await write.apply(this, a);
    type(card, 44, head + P('t1', 'Schwanz lokal, spaeter.'));
    return r;
  };
  try { await card._saveBlock(card._blockById(44)); } finally { delete window.Alpine; }
  assert.match(card._blockById(44).html, /spaeter/);
});

test('Ablage aus einem gewanderten Absatz geht ins geladene Buch, nicht ins inzwischen gewählte', async () => {
  const card = makeCard([{ id: 46, html: BASE, updated_at: 'T0', name: 'X' }]);
  card._loadedBookId = 1;
  const books = [];
  card._postStash = async (bookId) => { books.push(bookId); };
  window.Alpine = { store: () => ({ pages: [], selectedBookId: 2 }) };
  try { await card._stashHtml('<p>x</p>'); } finally { delete window.Alpine; }
  assert.deepEqual(books, [1]);
});

test('Konflikt, eigene Änderung zurückgenommen → Banner fällt, fremder Stand zieht nach', async () => {
  store.clear();
  serve([{ id: 47, html: BASE, updated_at: 'T0', name: 'X' }]);
  const card = makeCard([{ id: 47, html: BASE, updated_at: 'T0', name: 'X' }], { active: 47 });
  type(card, 47, P('a1', 'Meins.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  remoteSave(47, P('a1', 'Fremd.') + P('a2', 'Zwei.') + P('a3', 'Drei.'));
  await card._pullRemoteBlock(47);
  const b = card._blockById(47);
  assert.ok(b.conflict);
  type(card, 47, BASE);
  await card._saveBlock(b);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.conflict, null);
  assert.match(b.html, /Fremd/);
});

test('Umbenennen rechnet die doppelte Überschrift neu (dupTitle)', () => {
  const card = makeCard([{ id: 48, html: BASE, updated_at: 'T0', name: 'K' }, { id: 49, html: BASE, updated_at: 'T0', name: 'Z' }]);
  const b = card._blockById(48);
  assert.equal(b.dupTitle, true);
  card._syncBlockName(b, 'Anders');
  assert.equal(b.dupTitle, false);
  card._syncBlockName(b, 'K');
  assert.equal(b.dupTitle, true);
});

test('Zurück aus dem Notebook: dessen Entwurf kommt in den zuvor aktiven Block und wird gespeichert', async () => {
  store.clear();
  serve([{ id: 70, html: BASE, updated_at: 'T0', name: 'X' }]);
  const card = makeCard([{ id: 70, html: BASE, updated_at: 'T0', name: 'X' }], { active: 70 });
  card._loadedBookId = 1;
  card._pullStaleBlocks = async () => {};
  const queued = [];
  card._enqueueSave = (id) => queued.push(id);
  writeDraft(70, BASE.replace('Zwei.', 'Zwei aus dem Notebook.'), BASE, 'T0', { writer: 'notebook' });
  await card._open(1);
  const b = card._blockById(70);
  assert.match(b.html, /aus dem Notebook/);
  assert.equal(b.dirty, true);
  assert.deepEqual(queued, [70]);
});

test('Übernommener Entwurf: Rückgängig führt nicht hinter ihn zurück', async () => {
  store.clear();
  const card = makeCard([{ id: 71, html: BASE, updated_at: 'T0', name: 'X' }], { active: 71 });
  type(card, 71, BASE.replace('Eins.', 'Eins lokal.'));
  Object.assign(card._blockById(71), { dirty: false, originalHtml: card._blockById(71).html });
  card._historyOnDeactivate(71);
  card.activePageId = null;
  const remote = BASE.replace('Drei.', 'Drei fremd.');
  writeDraft(71, remote.replace('Zwei.', 'Zwei neu.'), remote, 'T1', { writer: 'notebook' });
  card._enqueueSave = () => {};
  card._restoreBlockDrafts({ late: true });
  assert.match(card._blockById(71).html, /Zwei neu/);
  assert.equal(!!card._historyFor(71)?.canUndo(), false);
});

test('9e: Enter im gewanderten Absatz, während die Nachbarn geladen werden → beide Hälften bleiben', async () => {
  store.clear();
  const head = P('h1', 'Kopf.');
  const tail = P('t1', 'Schwanz eins.');
  serve([{ id: 46, html: head + tail, updated_at: 'T0', name: 'X' }]);
  const card = makeCard([{ id: 46, html: head + tail, updated_at: 'T0', name: 'X' }], { active: 46 });
  type(card, 46, head + P('t1', 'Haelfte eins. Haelfte zwei.'));
  remoteSave(46, head);
  server.set(47, { html: tail, updated_at: nextStamp(), name: 'X (2)' });
  window.Alpine = { store: () => ({ pages: [{ id: 46, name: 'X' }, { id: 47, name: 'X (2)' }], selectedBookId: 1 }) };
  const find = card._findBidOwners;
  card._findBidOwners = async function (...a) {
    const r = await find.apply(this, a);
    type(card, 46, head + P('t1', 'Haelfte eins.') + P('t1', 'Haelfte zwei.'));
    return r;
  };
  try { await card._saveBlock(card._blockById(46)); } finally { delete window.Alpine; }
  const all = server.get(47).html + card._blockById(46).html;
  assert.match(all, /Haelfte eins/);
  assert.match(all, /Haelfte zwei/);
});
