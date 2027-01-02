// Plot-Werkstatt: Mutations-Invarianten der Board-Methoden ohne Alpine/DOM.
//   - mergeBeatRow: PATCH-Antwort ohne occ_count/occ_top kippt das Anker-Badge nicht
//   - saveEditBeat-Dirty-Check: unveränderter Draft → kein PATCH, kein Record
//   - startEditBeat committet einen offenen ANDEREN Beat, bevor der Draft wechselt
//   - _pruneBeatsLocal: Beats + Kanten + Edit/Permalink raus
//   - Undo/Redo setzt busy; Mutationen kehren währenddessen früh zurück
//   - Applier leert die Historie → Record wird nicht zurückgelegt
//   - moveAct / _hApplyActOrder rollen bei PUT-Fehler den Snapshot zurück
//   - relTargetTitle: Ziel-Titel live aus dem Board
//   - Beat-Löschen ist rückgängig machbar: Neuanlage aus dem Snapshot, ID-Remap, Redo löscht wieder
//   - Mutations-Guard: Buchwechsel während POST/PATCH → nichts landet im neuen Board
//   - stiller Reload (Tab-Rückkehr) wartet auf laufende Mutation, läuft danach einmal
//   - Drop/↑↓ platzieren relativ zum sichtbaren Nachbarn (Filter, eingeklappte Verworfene)
//   - Fehlertext aus error_code (plot.error.<CODE> → error.<CODE> → Fallback)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeBeatRow } from '../../public/js/book/plot/constants.js';
import { changedFields } from '../../public/js/utils/draft-base.js';
import { historyMethods } from '../../public/js/book/plot/history.js';
import { lifecycleMethods } from '../../public/js/book/plot/lifecycle.js';
import { boardMethods } from '../../public/js/book/plot/derived/board.js';
import { beatsMethods } from '../../public/js/book/plot/beats.js';
import { actsMethods } from '../../public/js/book/plot/acts.js';
import { linksMethods } from '../../public/js/book/plot/links.js';
import { beatRestoreMethods } from '../../public/js/book/plot/beat-restore.js';
import { mutationMethods } from '../../public/js/book/plot/mutation.js';
import { coverageMethods } from '../../public/js/book/plot/derived/coverage.js';
import { boardUiMethods } from '../../public/js/book/plot/board-ui.js';
import { linkPickMethods } from '../../public/js/book/plot/links-pick.js';
import { beatMoveMethods } from '../../public/js/book/plot/beat-move.js';

// Browser-Globals, die die Methoden direkt ansprechen.
const nav = { selectedBookId: 1, plotBeatId: null };
const Alpine = { store: (n) => (n === 'nav' ? nav : {}) };
globalThis.Alpine = Alpine;
globalThis.window = { Alpine, __app: { t: (k, p) => (p?.titel ? `${p.titel}!` : k), refreshPlotBeatCounts() {} } };

// fetch-Mock: Antworten pro Aufruf aus einer Queue, Aufrufe werden protokolliert.
let fetchLog = [];
let fetchQueue = [];
globalThis.fetch = async (url, opts = {}) => {
  fetchLog.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
  const next = fetchQueue.shift() || { ok: true, body: {} };
  return {
    ok: next.ok,
    status: next.ok ? 200 : (next.status || 500),
    json: async () => next.body,
    clone() { return this; },
  };
};

function makeCtx(extra = {}) {
  fetchLog = []; fetchQueue = [];
  nav.plotBeatId = null;
  return {
    ...lifecycleMethods, ...boardMethods, ...historyMethods, ...beatsMethods, ...actsMethods,
    ...beatRestoreMethods, ...mutationMethods, ...coverageMethods, ...beatMoveMethods,
    acts: [], threads: [], beats: [], relations: [],
    plotFilters: { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: '' },
    plotHideImBuch: false, verworfenOpen: {}, _dragBeatId: null, _activeMutation: null, _pendingWake: false,
    busy: false, errorMessage: '', _memos: {},
    _undoStack: [], _redoStack: [], _inHistoryFlight: false, _historyEpoch: 0,
    editingBeatId: null, beatDraft: {}, relDraftTyp: 'x', relDraftTarget: '9',
    beatOccPopoverBeatId: null, _pendingFocusBeatId: null, plotShowArchived: false,
    loadTimeChecks() {}, loadBoard: async () => {}, $nextTick: (fn) => fn?.(),
    ...extra,
  };
}

test('mergeBeatRow erbt nur fehlende GET-only-Felder', () => {
  const cur = { id: 1, titel: 'alt', occ_count: 3, occ_top: [{ page_id: 4 }] };
  assert.deepEqual(mergeBeatRow(cur, { id: 1, titel: 'neu' }),
    { id: 1, titel: 'neu', occ_count: 3, occ_top: [{ page_id: 4 }] });
  // Liefert der Server die Felder künftig mit, gewinnt die Antwort.
  assert.equal(mergeBeatRow(cur, { id: 1, occ_count: 0, occ_top: [] }).occ_count, 0);
  assert.deepEqual(mergeBeatRow(null, { id: 2 }), { id: 2 });
});

test('_replaceBeat (alle PATCH-Pfade) behält occ_count/occ_top', () => {
  const ctx = makeCtx({ beats: [{ id: 1, status: 'geplant', occ_count: 2, occ_top: [{ page_id: 9 }] }] });
  ctx._replaceBeat({ id: 1, status: 'im_buch' });
  assert.equal(ctx.beats[0].status, 'im_buch');
  assert.equal(ctx.beats[0].occ_count, 2);
  assert.equal(ctx.beatAnchorState(ctx.beats[0]), 'confirmed');
});

test('changedFields: Arrays als Mengen, leere Werte und ID-Typen tolerant', () => {
  const a = { titel: 'T', beschreibung: '', chapter_id: 4, zeit: null, figure_ids: ['a', 'b'], motif_ids: [1] };
  assert.deepEqual(changedFields({ ...a, figure_ids: ['b', 'a'], chapter_id: '4', zeit: undefined }, a), {});
  assert.deepEqual(changedFields({ ...a, titel: 'U' }, a), { titel: 'U' });
  assert.deepEqual(changedFields({ ...a, motif_ids: [1, 2] }, a), { motif_ids: [1, 2] });
});

const fullBeat = (id, titel) => ({
  id, titel, beschreibung: 'D', status: 'geplant', chapter_id: null, intensitaet: null, zeit: null,
  fig_ids: [], draft_fig_ids: [], motifs: [], locations: [], act_id: 1, thread_id: null, sort_order: 0,
});

test('saveEditBeat: unveränderter Draft → kein PATCH, kein Undo-Record, Panel zu', async () => {
  const b = fullBeat(1, 'Titel');
  const ctx = makeCtx({ beats: [b] });
  await ctx.startEditBeat(b);
  const ok = await ctx.saveEditBeat(b);
  assert.equal(ok, true);
  assert.equal(fetchLog.length, 0);
  assert.equal(ctx._undoStack.length, 0);
  assert.equal(ctx.editingBeatId, null);
});

test('saveEditBeat: echte Änderung → genau ein PATCH + Record, auch bei Doppel-Commit', async () => {
  const b = fullBeat(1, 'Titel');
  const ctx = makeCtx({ beats: [b] });
  await ctx.startEditBeat(b);
  ctx.beatDraft.titel = 'Neu';
  fetchQueue.push({ ok: true, body: { ...b, titel: 'Neu' } });
  const [r1, r2] = await Promise.all([ctx.saveEditBeat(b), ctx.commitEditBeat(b)]);
  assert.equal(r1, true); assert.equal(r2, true);
  assert.equal(fetchLog.filter(f => f.method === 'PATCH').length, 1);
  assert.equal(ctx._undoStack.length, 1);
  assert.equal(ctx.beats[0].titel, 'Neu');
});

test('startEditBeat committet den offenen anderen Beat zuerst und setzt den Beziehungs-Draft zurück', async () => {
  const b1 = fullBeat(1, 'Eins');
  const b2 = fullBeat(2, 'Zwei');
  const ctx = makeCtx({ beats: [b1, b2] });
  await ctx.startEditBeat(b1);
  ctx.beatDraft.titel = 'Eins geändert';
  ctx.relDraftTyp = 'fuehrt-zu'; ctx.relDraftTarget = '2';
  fetchQueue.push({ ok: true, body: { ...b1, titel: 'Eins geändert' } });
  await ctx.startEditBeat(b2);
  assert.equal(fetchLog[0].url, '/plot/beats/1');
  assert.equal(fetchLog[0].body.titel, 'Eins geändert');
  assert.equal(ctx.editingBeatId, 2);
  assert.equal(ctx.beatDraft.titel, 'Zwei');
  assert.equal(ctx.relDraftTyp, '');
  assert.equal(ctx.relDraftTarget, '');
});

test('startEditBeat: scheitert das Speichern des alten Beats, bleibt er offen', async () => {
  const b1 = fullBeat(1, 'Eins');
  const b2 = fullBeat(2, 'Zwei');
  const ctx = makeCtx({ beats: [b1, b2] });
  await ctx.startEditBeat(b1);
  ctx.beatDraft.titel = 'Eins geändert';
  fetchQueue.push({ ok: false, body: {} });
  const ok = await ctx.startEditBeat(b2);
  assert.equal(ok, false);
  assert.equal(ctx.editingBeatId, 1);
  assert.equal(ctx.beatDraft.titel, 'Eins geändert');
});

test('startEditBeat auf denselben Beat lässt den Draft stehen', async () => {
  const b1 = fullBeat(1, 'Eins');
  const ctx = makeCtx({ beats: [b1] });
  await ctx.startEditBeat(b1);
  ctx.beatDraft.titel = 'in Arbeit';
  await ctx.startEditBeat(b1);
  assert.equal(ctx.beatDraft.titel, 'in Arbeit');
  assert.equal(fetchLog.length, 0);
});

test('_pruneBeatsLocal entfernt Beats, ein-/ausgehende Kanten und den offenen Edit', () => {
  const ctx = makeCtx({
    beats: [fullBeat(1, 'A'), fullBeat(2, 'B'), fullBeat(3, 'C')],
    relations: [
      { id: 1, from_beat_id: 1, to_beat_id: 2 },
      { id: 2, from_beat_id: 3, to_beat_id: 1 },
      { id: 3, from_beat_id: 2, to_beat_id: 3 },
    ],
    editingBeatId: 1,
  });
  nav.plotBeatId = 1;
  ctx._pruneBeatsLocal([1]);
  assert.deepEqual(ctx.beats.map(b => b.id), [2, 3]);
  assert.deepEqual(ctx.relations.map(r => r.id), [3]);
  assert.equal(ctx.editingBeatId, null);
  assert.equal(nav.plotBeatId, null);
});

test('Undo setzt busy während des Flights; Mutationen kehren dann früh zurück', async () => {
  const ctx = makeCtx({ beats: [fullBeat(1, 'A')] });
  let busyDuring = null;
  let release;
  ctx._applyInverse = async () => {
    busyDuring = ctx.busy;
    await new Promise(r => { release = r; });
    return true;
  };
  ctx._pushUndo({ kind: 'beat-fields', id: 1, before: { v: 0 }, after: { v: 1 } });
  const p = ctx.historyUndo();
  assert.equal(busyDuring, true);
  await ctx.toggleBeatVerworfen(ctx.beats[0]);   // während des Flights
  assert.equal(fetchLog.length, 0, 'kein PATCH während Undo');
  await ctx.historyUndo();                   // Doppelklick
  release();
  await p;
  assert.equal(ctx.busy, false);
  assert.equal(ctx._redoStack.length, 1);
  assert.equal(ctx._undoStack.length, 0);
});

test('leert ein Applier die Historie (loadBoard-Rollback), wird der Record nicht zurückgelegt', async () => {
  const ctx = makeCtx();
  ctx._applyInverse = async () => { ctx._clearHistory(); return false; };
  ctx._pushUndo({ kind: 'beat-place', before: [], after: [] });
  await ctx.historyUndo();
  assert.equal(ctx._undoStack.length, 0);
  assert.equal(ctx._redoStack.length, 0);
});

test('moveAct: unveränderlich umgebaut, bei PUT-Fehler Snapshot zurück und kein Record', async () => {
  const a1 = { id: 1, position: 0, thread_id: null };
  const a2 = { id: 2, position: 1, thread_id: null };
  const ctx = makeCtx({ acts: [a1, a2] });
  fetchQueue.push({ ok: false, body: {} });
  await ctx.moveAct(a1, 1);
  assert.equal(ctx.acts[0], a1, 'Original-Objekte zurück');
  assert.equal(a1.position, 0, 'kein In-place-Mutieren');
  assert.equal(ctx._undoStack.length, 0);

  fetchQueue.push({ ok: true, body: {} });
  await ctx.moveAct(a1, 1);
  assert.deepEqual(ctx.acts.map(a => [a.id, a.position]), [[1, 1], [2, 0]]);
  assert.equal(a1.position, 0);
  assert.deepEqual(ctx._undoStack.at(-1), { kind: 'act-order', before: [1, 2], after: [2, 1] });
});

test('_hApplyActOrder rollt bei Fehler den lokalen Stand zurück', async () => {
  const acts = [{ id: 1, position: 0 }, { id: 2, position: 1 }];
  const ctx = makeCtx({ acts });
  fetchQueue.push({ ok: false, body: {} });
  const ok = await ctx._hApplyActOrder([2, 1]);
  assert.equal(ok, false);
  assert.equal(ctx.acts, acts);
});

test('relTargetTitle liest den Ziel-Titel live aus dem Board, Snapshot nur als Fallback', () => {
  const ctx = makeCtx({ beats: [fullBeat(2, 'Umbenannt')] });
  assert.equal(ctx.relTargetTitle({ to_beat_id: 2, to_titel: 'Alt' }), 'Umbenannt');
  assert.equal(ctx.relTargetTitle({ to_beat_id: 99, to_titel: 'Snapshot' }), 'Snapshot');
  assert.equal(ctx.relTargetTitle(null), '');
});

test('Beat löschen → Undo legt aus dem Snapshot neu an und schreibt die neue ID um; Redo löscht wieder', async () => {
  const b1 = { ...fullBeat(1, 'A'), verworfen: 0, fig_ids: ['f1'], sort_order: 0 };
  const b2 = { ...fullBeat(2, 'B'), sort_order: 1 };
  const ctx = makeCtx({
    beats: [b1, b2],
    relations: [{ id: 5, from_beat_id: 2, to_beat_id: 1, typ: 'setup' }],
    ideasFor: (id) => (id === 1 ? [{ idea_id: 77 }] : []),
    _persistCells: async () => true,
  });
  window.__app.appConfirm = async () => true;
  ctx._pushUndo({ kind: 'beat-fields', id: 1, before: { titel: 'X' }, after: { titel: 'A' } });

  await ctx.deleteBeat(b1);
  assert.equal(ctx.beats.length, 1);
  assert.equal(ctx._undoStack.at(-1).kind, 'delete-beat');
  assert.equal(ctx._undoStack.length, 2, 'Löschen leert die Historie nicht');

  fetchLog = [];
  fetchQueue = [
    { ok: true, body: { ...fullBeat(99, 'A'), fig_ids: ['f1'], sort_order: 2 } },     // POST /plot/beats
    { ok: true, body: { id: 50, from_beat_id: 2, to_beat_id: 99, typ: 'setup' } },  // POST relation
    { ok: true, body: {} },                                                         // POST idea link
  ];
  await ctx.historyUndo();
  const post = fetchLog.find(f => f.url === '/plot/beats');
  assert.equal(post.method, 'POST');
  assert.equal(post.body.titel, 'A');
  assert.deepEqual(post.body.figure_ids, ['f1']);
  assert.equal(post.body.act_id, 1);
  assert.ok(fetchLog.some(f => f.url === '/plot/beat-relations' && f.body.to_beat_id === 99));
  assert.ok(fetchLog.some(f => f.url === '/ideen/77/links' && f.body.target_id === 99));
  assert.deepEqual(ctx.beats.map(b => b.id).sort(), [2, 99]);
  assert.equal(ctx.beats.find(b => b.id === 99).sort_order, 0, 'alte Position wiederhergestellt');
  assert.equal(ctx._undoStack[0].id, 99, 'älterer Record zeigt auf die neue ID');
  assert.equal(ctx._redoStack.at(-1).id, 99);

  fetchLog = [];
  await ctx.historyRedo();
  assert.equal(fetchLog[0].method, 'DELETE');
  assert.equal(fetchLog[0].url, '/plot/beats/99');
  assert.deepEqual(ctx.beats.map(b => b.id), [2]);
  assert.equal(ctx._undoStack.at(-1).kind, 'delete-beat');
  delete window.__app.appConfirm;
});

// Antwort, die erst nach `release()` zurückkommt (Request „in der Luft").
function deferred() { let release; const gate = new Promise(r => { release = r; }); return { gate, release }; }
const flush = () => new Promise(r => setTimeout(r, 0));

test('Mutations-Guard: Buchwechsel während POST → kein Beat, kein Record im neuen Buch', async () => {
  const ctx = makeCtx({ beats: [], newBeatTitel: 'Neu' });
  nav.selectedBookId = 1;
  const d = deferred();
  fetchQueue.push({ ok: true, body: { ...fullBeat(5, 'Neu') }, gate: d.gate });
  const p = ctx.saveNewBeat(1, null, { keepAdding: false });
  assert.equal(ctx.busy, true);
  // Buchwechsel: Karte wird zurückgesetzt, neues Buch.
  nav.selectedBookId = 2;
  ctx.resetPlot = lifecycleMethods.resetPlot;
  Object.assign(ctx, linksMethods);
  ctx.closeActionMenu = () => {};
  ctx.resetPlot();
  d.release();
  await p;
  assert.deepEqual(ctx.beats, [], 'Beat des alten Buchs landet nicht im neuen Board');
  assert.equal(ctx._undoStack.length, 0, 'kein Record in der neuen Historie');
  assert.equal(ctx.busy, false);
  nav.selectedBookId = 1;
});

test('Mutations-Guard: Buchwechsel während PATCH → kein _replaceBeat, kein Record; busy einer neuen Mutation bleibt', async () => {
  const b = fullBeat(1, 'Titel');
  const ctx = makeCtx({ beats: [b] });
  nav.selectedBookId = 1;
  await ctx.startEditBeat(b);
  ctx.beatDraft.titel = 'Neu';
  const d = deferred();
  fetchQueue.push({ ok: true, body: { ...b, titel: 'Neu' }, gate: d.gate });
  const p = ctx.saveEditBeat(b);
  nav.selectedBookId = 2;
  ctx._clearHistory();                       // resetPlot-Kern: Epoche weiter
  ctx.busy = false; ctx._activeMutation = null;
  const other = { ...fullBeat(9, 'Fremd'), act_id: 3 };
  ctx.beats = [other];
  const m2 = ctx._beginMutation();           // Mutation im neuen Buch läuft schon
  d.release();
  const ok = await p;
  assert.equal(ok, false);
  assert.deepEqual(ctx.beats, [other]);
  assert.equal(ctx._undoStack.length, 0);
  assert.equal(ctx.busy, true, 'die alte Antwort gibt busy der neuen Mutation nicht frei');
  m2.end();
  assert.equal(ctx.busy, false);
  nav.selectedBookId = 1;
});

test('stiller Reload während einer Mutation wartet und läuft danach genau einmal', async () => {
  const ctx = makeCtx({ beats: [fullBeat(1, 'A')] });
  delete ctx.loadBoard; ctx.loadBoard = lifecycleMethods.loadBoard;
  ctx.loadIdeaBacklinks = () => {}; ctx.loadConsistencyRuns = () => {}; ctx.loadBrainstormRuns = () => {};
  const m = ctx._beginMutation();
  await ctx.loadBoard({ silent: true });
  await ctx.loadBoard({ silent: true });
  assert.equal(fetchLog.length, 0, 'kein GET /plot während busy');
  assert.equal(ctx._pendingWake, true);
  fetchQueue.push({ ok: true, body: { acts: [], threads: [], beats: ctx.beats, relations: [] } });
  m.end();
  await flush();
  assert.equal(fetchLog.filter(f => f.url.startsWith('/plot?')).length, 1, 'genau ein Reload danach');
  assert.equal(ctx._pendingWake, false);
});

for (const weg of ['Mutation', 'Undo']) {
  test(`stiller Reload: ${weg} während des Ladens abgeschlossen → die ältere Antwort überschreibt sie nicht`, async () => {
    const ctx = makeCtx({ beats: [{ ...fullBeat(1, 'A'), zeit: null }], geburtsjahre: {}, geburtsjahrAusText: [], beatAnchorInfo: null });
    ctx.loadBoard = lifecycleMethods.loadBoard;
    ctx.loadIdeaBacklinks = () => {}; ctx.loadConsistencyRuns = () => {}; ctx.loadBrainstormRuns = () => {};
    const alt = structuredClone(ctx.beats);
    const neu = [{ ...alt[0], zeit: '1999' }];
    const realFetch = globalThis.fetch;
    let release;
    const gate = new Promise((r) => { release = r; });
    let boardGets = 0;
    globalThis.fetch = async (url) => {
      let body = {};
      if (String(url).startsWith('/plot?')) {
        const first = ++boardGets === 1;
        if (first) await gate;
        body = { acts: [], threads: [], beats: structuredClone(first ? alt : neu), relations: [] };
      }
      return { ok: true, status: 200, json: async () => body, clone() { return this; } };
    };
    try {
      const load = ctx.loadBoard({ silent: true });
      // Schreiben beginnt und endet, während GET /plot noch unterwegs ist.
      const m = weg === 'Mutation' ? ctx._beginMutation() : null;
      if (!m) ctx._historySetBusy(true);
      ctx.beats = structuredClone(neu);
      ctx._undoStack = [{ kind: 'x' }];
      if (m) m.end(); else ctx._historySetBusy(false);
      release();
      await load;
      assert.equal(ctx.beats[0].zeit, '1999', 'gespeicherte Zeit bleibt stehen');
      assert.equal(ctx._undoStack.length, 1, 'Rückgängig bleibt möglich');
      assert.equal(boardGets, 2, 'überholte Antwort verworfen, einmal frisch geholt');
    } finally { globalThis.fetch = realFetch; }
  });
}

test('stiller Reload während eines Drags wartet bis zum Drag-Ende', async () => {
  const ctx = makeCtx({ beats: [fullBeat(1, 'A')] });
  ctx.loadBoard = lifecycleMethods.loadBoard;
  ctx.loadIdeaBacklinks = () => {}; ctx.loadConsistencyRuns = () => {}; ctx.loadBrainstormRuns = () => {};
  ctx._dragBeatId = 1;
  await ctx.loadBoard({ silent: true });
  assert.equal(fetchLog.length, 0);
  ctx._endBeatDrag();
  await flush();
  assert.equal(fetchLog.filter(f => f.url.startsWith('/plot?')).length, 1);
});

test('gescheiterter Order-PUT: Fehlermeldung überlebt den Rollback-Reload, kein Record', async () => {
  const beats = [{ ...fullBeat(1, 'A'), sort_order: 0 }, { ...fullBeat(2, 'B'), sort_order: 1 }];
  const ctx = makeCtx({ beats });
  ctx.loadBoard = lifecycleMethods.loadBoard;
  ctx.loadIdeaBacklinks = () => {}; ctx.loadConsistencyRuns = () => {}; ctx.loadBrainstormRuns = () => {};
  fetchQueue.push({ ok: false, status: 400, body: { error_code: 'ORDER_INVALID' } });
  fetchQueue.push({ ok: true, body: { acts: [], threads: [], beats: [fullBeat(1, 'A'), { ...fullBeat(2, 'B'), sort_order: 1 }], relations: [] } });
  const prevT = window.__app.t;
  window.__app.t = (k) => (k === 'error.ORDER_INVALID' ? 'Reihenfolge ungültig' : k);
  ctx._dragBeatId = 2;
  await ctx._dropBeat(1, null, 1);
  window.__app.t = prevT;
  assert.equal(ctx.errorMessage, 'Reihenfolge ungültig', 'Code-Text statt generischem Fehler, auch nach dem Reload');
  assert.equal(ctx._undoStack.length, 0);
  assert.deepEqual(ctx.beats.map(b => b.id), [1, 2], 'Server-Stand wiederhergestellt');
  assert.equal(ctx.busy, false);
});

test('_plotErrorText: plot.error.<CODE> vor error.<CODE>, sonst Fallback', () => {
  const ctx = makeCtx();
  const known = new Set(['plot.error.X', 'error.Y']);
  const prevT = window.__app.t;
  window.__app.t = (k) => (known.has(k) ? `[${k}]` : k);
  assert.equal(ctx._plotErrorText({ code: 'X' }), '[plot.error.X]');
  assert.equal(ctx._plotErrorText({ code: 'Y' }), '[error.Y]');
  assert.equal(ctx._plotErrorText({ code: 'Z' }), 'plot.error.save');
  assert.equal(ctx._plotErrorText({}, 'plot.error.delete'), 'plot.error.delete');
  window.__app.t = prevT;
});

test('Drop ans sichtbare Zell-Ende landet hinter dem letzten sichtbaren Beat, nicht hinter ausgeblendeten', async () => {
  // Zelle: 1, 2, 3 (verworfen, eingeklappt). Beat 4 kommt aus Akt 2 ans sichtbare Ende (hinter 2).
  const beats = [
    { ...fullBeat(1, 'A'), sort_order: 0 }, { ...fullBeat(2, 'B'), sort_order: 1 },
    { ...fullBeat(3, 'C'), sort_order: 2, verworfen: 1 }, { ...fullBeat(4, 'D'), act_id: 2, sort_order: 0 },
  ];
  const ctx = makeCtx({ beats });
  ctx._dragBeatId = 4;
  await ctx._dropBeat(1, null, null, { afterBeatId: 2 });
  assert.deepEqual(ctx.beatsForCell(1, null).map(b => b.id), [1, 2, 4, 3]);
  const put = fetchLog.find(f => f.url === '/plot/beats/order');
  assert.deepEqual(put.body.order.find(o => o.actId === 1).beatIds, [1, 2, 4, 3]);
});

test('↑/↓ mit aktivem Filter tauscht mit dem nächsten sichtbaren Nachbarn', async () => {
  const beats = [
    { ...fullBeat(1, 'Alpha'), sort_order: 0 }, { ...fullBeat(2, 'Zeta'), sort_order: 1 },
    { ...fullBeat(3, 'Alpha2'), sort_order: 2 },
  ];
  const ctx = makeCtx({ beats });
  ctx.plotFilters = { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: 'alpha' };
  ctx._visibleBeatEl = () => null;
  assert.equal(ctx.canMoveBeatStep(beats[0], 1), true);
  await ctx.moveBeatStep(beats[0], 1);
  // 1 springt über den ausgeblendeten 2 hinter 3.
  assert.deepEqual(ctx.beatsForCell(1, null).map(b => b.id), [2, 3, 1]);
  assert.equal(ctx.canMoveBeatStep(ctx.beats.find(b => b.id === 1), 1), false, 'sichtbar schon unten');
  await ctx.moveBeatStep(ctx.beats.find(b => b.id === 1), -1);
  assert.deepEqual(ctx.beatsForCell(1, null).map(b => b.id), [2, 1, 3]);
});

test('Mutations-Guard hält unter Alpine-Proxy: end() gibt busy frei', async () => {
  // Alpine reicht jedes in den State geschriebene Objekt als Proxy zurück —
  // ein Identitätsvergleich gegen das Roh-Objekt schlüge dort immer fehl.
  const raw = makeCtx({ beats: [], newBeatTitel: 'X' });
  const ctx = new Proxy(raw, {
    set(t, k, v) { t[k] = (v && typeof v === 'object') ? new Proxy(v, {}) : v; return true; },
  });
  fetchQueue.push({ ok: true, body: { ...fullBeat(7, 'X') } });
  await ctx.saveNewBeat(1, null, { keepAdding: false });
  assert.equal(raw.busy, false);
  assert.deepEqual(raw.beats.map(b => b.id), [7]);
});

test('Speichern mit leerem Titel: Panel bleibt offen, übrige Änderungen bleiben (Enter, Cmd+S)', async () => {
  const b = fullBeat(1, 'Titel');
  const ctx = makeCtx({ beats: [b] });
  await ctx.startEditBeat(b);
  ctx.beatDraft.titel = ' ';
  ctx.beatDraft.beschreibung = 'neu';
  assert.equal(await ctx.saveEditBeat(b), false);
  assert.equal(ctx.editingBeatId, 1);
  assert.equal(ctx.beatDraft.beschreibung, 'neu');
  // Das Template hängt Enter und Cmd+S an saveEditBeat, nur der Klick daneben verwirft.
  const html = readFileSync(new URL('../../public/partials/plot-beat-edit.html', import.meta.url), 'utf8');
  assert.match(html, /\$editKeys\(\$event, \{ save: \(\) => saveEditBeat\(beat\)/);
  assert.match(html, /\$enter\(\$event, \(\) => saveEditBeat\(beat\)\)/);
});

test('Neuer Beat: eine inzwischen geöffnete andere Zelle behält ihren Text', async () => {
  const ctx = makeCtx({ addingCell: '1:null', newBeatTitel: 'A' });
  fetchQueue.push({ ok: true, body: fullBeat(5, 'A') });
  const p = ctx.saveNewBeat(1, null, { keepAdding: false });
  ctx.startAddBeat(2, 7);
  ctx.newBeatTitel = 'B halb getippt';
  await p;
  assert.deepEqual(ctx.beats.map(b => b.id), [5]);
  assert.equal(ctx.addingCell, '2:7');
  assert.equal(ctx.newBeatTitel, 'B halb getippt');
});

test('Archiv-Schalter bleibt erreichbar, solange er eingeschaltet ist', () => {
  const keys = (show) => boardUiMethods.viewMenuSpec.call({
    beats: [], plotShowArchived: show, archivedActCount: () => 0,
  }).items.map(i => i.key);
  assert.deepEqual(keys(true), ['archived']);
  assert.deepEqual(keys(false), []);
});

test('Neuer Beat mit Verknüpfung: Buchwechsel mitten im Anlegen lässt keinen losen Beat zurück', async () => {
  const place = { titel: 'N', act_id: 1, thread_id: null, sort_order: null };
  const relOf = (id) => ({ from_beat_id: 9, to_beat_id: id, typ: 'fuehrt_zu' });
  const ctx = makeCtx({ ...linkPickMethods });
  fetchQueue.push({ ok: true, body: fullBeat(5, 'N') }, { ok: true, body: { id: 3 } });
  let p = ctx._createBeatAt(place, relOf);
  nav.selectedBookId = 2;
  assert.equal(await p, null);
  assert.deepEqual(fetchLog.map(f => f.url), ['/plot/beats', '/plot/beat-relations']);
  assert.equal(fetchLog[1].body.book_id, 1, 'Verknüpfung gehört ins alte Buch');
  // Scheitert die Verknüpfung, geht der Beat auch nach dem Wechsel wieder weg.
  nav.selectedBookId = 1; fetchLog = [];
  fetchQueue.push({ ok: true, body: fullBeat(6, 'N') }, { ok: false, body: {} });
  p = ctx._createBeatAt(place, relOf);
  nav.selectedBookId = 2;
  assert.equal(await p, null);
  assert.deepEqual(fetchLog.at(-1), { url: '/plot/beats/6', method: 'DELETE', body: null });
  nav.selectedBookId = 1;
});
