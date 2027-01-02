// Plot-Werkstatt, Reiter «Verknüpfungen»: Pfeilverlauf und Prüfung (links-geometry.js),
// Zeilen-Plan (links.js) sowie Undo von Löschen/Ändern einer Beziehung (relations.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLinkPaths, linkWarnings } from '../../public/js/book/plot/links-geometry.js';
import { linksMethods, plotLinksState } from '../../public/js/book/plot/links.js';
import { relationMethods } from '../../public/js/book/plot/relations.js';
import { historyMethods } from '../../public/js/book/plot/history.js';
import { beatRestoreMethods } from '../../public/js/book/plot/beat-restore.js';
import { lifecycleMethods } from '../../public/js/book/plot/lifecycle.js';
import { boardUiMethods } from '../../public/js/book/plot/board-ui.js';
import { aiMethods } from '../../public/js/book/plot/ai.js';
import { mutationMethods } from '../../public/js/book/plot/mutation.js';
import { memoMethods } from '../../public/js/cards/card-memo.js';

const rel = (id, from, to, typ = 'fuehrt-zu') => ({ id, from_beat_id: from, to_beat_id: to, typ });
const box = (x, y) => ({ x, y, w: 100, h: 40 });

test('Pfeil nach rechts und links endet an der zugewandten Kante des Ziels', () => {
  const rects = new Map([[1, box(0, 0)], [2, box(200, 0)]]);
  const [fwd] = computeLinkPaths(rects, [rel(1, 1, 2)]);
  assert.match(fwd.d, /^M100 20C/);
  assert.match(fwd.head, /^M200 20/);
  const [back] = computeLinkPaths(rects, [rel(1, 2, 1)]);
  assert.match(back.d, /^M200 20C/);
  assert.match(back.head, /^M100 20/);
});

test('gleiche Spalte: Nachbarn senkrecht, sonst Bogen an den Karten vorbei', () => {
  const rects = new Map([[1, box(0, 0)], [2, box(0, 60)], [3, box(0, 120)]]);
  const byId = Object.fromEntries(computeLinkPaths(rects, [rel(1, 1, 2), rel(2, 1, 3), rel(3, 3, 2)]).map(p => [p.id, p]));
  assert.match(byId[1].d, /^M50 40V/, 'Nachbar darunter');
  assert.match(byId[2].d, /^M100 .*C/, 'Karte 2 liegt dazwischen');
  assert.match(byId[3].d, /^M100 .*C/, 'nach oben');
});

test('zwei Verknüpfungen desselben Nachbarpaars liegen nicht aufeinander', () => {
  const rects = new Map([[1, box(0, 0)], [2, box(0, 60)]]);
  const [a, b] = computeLinkPaths(rects, [rel(1, 1, 2), rel(2, 1, 2, 'motiviert')]);
  assert.notEqual(a.d, b.d);
});

test('mehrere Pfeile an einer Kante teilen sich die Höhe, geordnet nach dem Gegenstück', () => {
  const rects = new Map([[1, box(0, 100)], [2, box(200, 200)], [3, box(200, 0)]]);
  const byId = Object.fromEntries(computeLinkPaths(rects, [rel(1, 1, 2), rel(2, 1, 3)]).map(p => [p.id, p]));
  const y = (p) => Number(p.d.match(/^M\S+ (\S+?)C/)[1]);
  assert.ok(y(byId[2]) < y(byId[1]), 'das obere Ziel bekommt den oberen Anschluss');
  assert.ok(y(byId[2]) >= 100 && y(byId[1]) <= 140);
});

test('Pfeil über eine fremde Spalte läuft durch die Lücke, nicht hinter der Karte durch', () => {
  const rects = new Map([[1, box(0, 0)], [2, box(200, 0)], [3, box(200, 60)], [4, box(400, 0)]]);
  for (const r of [rel(1, 1, 4), rel(1, 4, 1)]) {
    const [p] = computeLinkPaths(rects, [r]);
    const m = p.d.match(/ (-?[\d.]+) (-?[\d.]+)H/);
    assert.ok(m, 'waagrechtes Stück durch die Spalte');
    const y = Number(m[2]);
    for (const c of [rects.get(2), rects.get(3)]) assert.ok(y < c.y || y > c.y + c.h, `y=${y} liegt in einer Karte`);
  }
  // Zweiter Pfeil derselben Strecke nimmt eine andere Höhe.
  const [a, b] = computeLinkPaths(rects, [rel(1, 1, 4), rel(2, 1, 4, 'motiviert')]);
  const lane = (p) => p.d.match(/ (\S+)H/)[1];
  assert.notEqual(lane(a), lane(b));
});

test('lange Pfeile, die sich quer überlappen, laufen nie auf derselben Linie', () => {
  const rects = new Map([1, 2, 3, 4, 5, 6].map(i => [i, box((i - 1) * 150, 100)]));
  const paths = computeLinkPaths(rects, [rel(1, 1, 3), rel(2, 1, 4), rel(3, 2, 5), rel(4, 6, 1), rel(5, 3, 6)]);
  const runs = paths.map(p => { const m = p.d.match(/ (\S+) (\S+)H(-?[\d.]+)/).slice(1).map(Number); return { y: m[1], x0: Math.min(m[0], m[2]), x1: Math.max(m[0], m[2]) }; });
  runs.forEach((a, i) => runs.slice(i + 1).forEach(b => {
    if (a.x0 < b.x1 && b.x0 < a.x1) assert.ok(Math.abs(a.y - b.y) >= 4, `${JSON.stringify(a)} auf ${JSON.stringify(b)}`);
  }));
});

test('ohne sichtbare Karte kein Pfeil', () => {
  assert.deepEqual(computeLinkPaths(new Map([[1, box(0, 0)]]), [rel(1, 1, 2)]), []);
});

const act = (id, position, threadId = null) => ({ id, position, thread_id: threadId });
const beat = (id, actId, sort = 0, extra = {}) => ({ id, act_id: actId, thread_id: null, sort_order: sort, titel: `B${id}`, ...extra });
const maps = (beats, acts) => [new Map(beats.map(b => [b.id, b])), new Map(acts.map(a => [a.id, a]))];

test('linkWarnings: Reihenfolge je Typ', () => {
  const [b, a] = maps([beat(1, 1), beat(2, 2)], [act(1, 0), act(2, 1)]);
  assert.deepEqual(linkWarnings(rel(1, 1, 2), b, a), []);
  assert.deepEqual(linkWarnings(rel(1, 2, 1), b, a), ['reihenfolge']);
  // zahlt-ein: vom Payoff zurück aufs Setup, die Ursache ist das Ziel.
  assert.deepEqual(linkWarnings(rel(1, 2, 1, 'zahlt-ein'), b, a), []);
  assert.deepEqual(linkWarnings(rel(1, 1, 2, 'zahlt-ein'), b, a), ['reihenfolge']);
  assert.deepEqual(linkWarnings(rel(1, 2, 1, 'spiegelt'), b, a), []);
  assert.deepEqual(linkWarnings(rel(1, 2, 1, 'blockiert'), b, a), []);
});

test('linkWarnings: nur vergleichbare Beats, und ein verworfener Beat', () => {
  const acts = [act(1, 0), act(2, 1), act(3, 0, 7)];
  const [b, a] = maps([beat(1, 1, 0), beat(2, 1, 1), beat(3, 1, 5, { thread_id: 9 }), beat(4, 3),
    beat(5, 2, 0, { verworfen: 1 }), beat(6, 2, 1, { verworfen: 1 })], acts);
  assert.deepEqual(linkWarnings(rel(1, 2, 1), b, a), ['reihenfolge'], 'gleiche Zelle');
  assert.deepEqual(linkWarnings(rel(1, 3, 1), b, a), [], 'anderer Strang im selben Akt');
  assert.deepEqual(linkWarnings(rel(1, 5, 4), b, a), ['verworfen'], 'andere Aktstruktur');
  assert.deepEqual(linkWarnings(rel(1, 6, 5), b, a), [], 'beide verworfen');
});

function linkCtx() {
  const acts = [act(1, 0), act(2, 1), act(3, 2)];
  const beats = [beat(1, 1), beat(2, 2), beat(3, 3), beat(4, 1, 1)];
  const lane = { id: null, thread: null };
  return {
    ...memoMethods, ...plotLinksState(), ...linksMethods,
    acts, beats, relations: [rel(1, 1, 2)], plotFilters: {}, _memos: {},
    plotFilterActive() { return !!this.hide; },
    gridRows() { return this._grid ??= [{ kind: 'header', key: 'h', thread: null, acts }, { kind: 'lane', key: 'l', lane }]; },
    filteredBeatsForCell(actId) { return beats.filter(b => b.act_id === actId && !this.hide?.has(b.id)); },
  };
}

test('linkRows: Grundansicht nur verknüpfte Beats und ihre Akte, «Alle Beats» alles', () => {
  const ctx = linkCtx();
  let [head, lane] = ctx.linkRows();
  assert.deepEqual(head.acts.map(a => a.id), [1, 2]);
  assert.deepEqual(lane.cells.map(c => c.beats.map(b => b.id)), [[1], [2]]);
  ctx.plotLinksAll = true;
  [head, lane] = ctx.linkRows();
  assert.deepEqual(head.acts.map(a => a.id), [1, 2, 3]);
  assert.deepEqual(lane.cells.map(c => c.beats.map(b => b.id)), [[1, 4], [2], [3]]);
});

test('linkRows: «Alle Beats» zeigt auch leere Bahnen (dort legt das Plus an), mit Filter und in der Grundansicht nicht', () => {
  const ctx = linkCtx();
  ctx._grid = [...ctx.gridRows(), { kind: 'lane', key: 'l9', lane: { id: 9, thread: { id: 9 } } }];
  const inner = ctx.filteredBeatsForCell;
  ctx.filteredBeatsForCell = function (actId, laneId) { return laneId === 9 ? [] : inner.call(this, actId); };
  const lanes = () => { ctx._memos = {}; return ctx.linkRows().filter(r => r.kind === 'lane'); };
  assert.equal(lanes().length, 1);
  ctx.plotLinksAll = true;
  assert.deepEqual(lanes().map(r => r.cells.map(c => c.lines)), [[2, 1, 1], [0, 0, 0]]);
  ctx.hide = new Set([2]);
  assert.equal(lanes().length, 1);
});

test('hiddenLinkCount zählt, was ein Filter verdeckt', () => {
  const ctx = linkCtx();
  assert.equal(ctx.hiddenLinkCount(), 0);
  ctx.hide = new Set([2]);
  ctx._memos = {};
  assert.equal(ctx.hiddenLinkCount(), 1);
});

// ── Schreiben + Undo gegen einen kleinen Server ─────────────────────────────
function serverCtx(t, relations) {
  let nextId = 100;
  const db = new Map(relations.map(r => [r.id, { ...r }]));
  const orig = { fetch: globalThis.fetch, window: globalThis.window };
  globalThis.window = { __app: { t: (k) => k } };
  globalThis.fetch = async (url, opt = {}) => {
    const id = Number(url.split('/').pop());
    const body = opt.body ? JSON.parse(opt.body) : null;
    let out = { ok: true };
    if (opt.method === 'POST') { const { book_id, ...f } = body; out = { id: nextId++, ...f }; db.set(out.id, out); }
    else if (opt.method === 'PATCH') { out = { ...db.get(id), ...body }; db.set(id, out); }
    else db.delete(id);
    return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = orig.fetch; globalThis.window = orig.window; });
  const scope = () => ({ bookId: 1, ok: () => true, end() {} });
  const ctx = {
    ...lifecycleMethods, ...historyMethods, ...beatRestoreMethods, ...relationMethods, ...linksMethods,
    beats: [beat(1, 1), beat(2, 2)], acts: [], threads: [], relations: relations.map(r => ({ ...r })),
    busy: false, errorMessage: '', _memos: {}, _undoStack: [], _redoStack: [], _inHistoryFlight: false,
    ...mutationMethods, _beginMutation: scope, _mutationScope: scope,
  };
  return { ctx, db };
}

test('gelöschte Beziehung: Undo legt neu an, ältere Records folgen der neuen ID, Redo löscht wieder', async (t) => {
  const { ctx, db } = serverCtx(t, [rel(5, 1, 2)]);
  assert.equal(await ctx.setLinkTyp(ctx.relations[0], 'motiviert'), true);
  await ctx.deleteBeatRelationById(5);
  assert.equal(db.size, 0);

  await ctx.historyUndo();
  assert.deepEqual(ctx.relations, [rel(100, 1, 2, 'motiviert')]);
  await ctx.historyUndo(); // Typwechsel zeigt jetzt auf die neue ID
  assert.deepEqual([...db.values()], [rel(100, 1, 2)]);

  await ctx.historyRedo();
  await ctx.historyRedo();
  assert.equal(db.size, 0);
  assert.equal(ctx.relations.length, 0);
});

test('Richtung umkehren samt Undo', async (t) => {
  const { ctx, db } = serverCtx(t, [rel(5, 1, 2)]);
  await ctx.reverseLink(ctx.relations[0]);
  assert.deepEqual([...db.values()], [rel(5, 2, 1)]);
  await ctx.historyUndo();
  assert.deepEqual([...db.values()], [rel(5, 1, 2)]);
});

test('dieselbe Aussage in Gegenrichtung wird abgelehnt', async (t) => {
  const { ctx, db } = serverCtx(t, [rel(5, 1, 2, 'bereitet-vor')]);
  assert.equal(ctx.createLink({ from: 2, to: 1 }, 'zahlt-ein'), null);
  assert.equal(ctx.errorMessage, 'error.RELATION_EXISTS');
  assert.equal(db.size, 1);
});

test('Brainstorm-Lauf aus der Historie öffnet im Board, wo sein Panel sitzt', () => {
  const ctx = { ...linkCtx(), ...boardUiMethods, plotView: 'links', _revealAct() {}, _revealThread() {}, openBrainstormRun(r) { this.opened = r; } };
  ctx.openBrainstormRunChecked({ id: 1, act_id: 1, thread_id: null });
  assert.equal(ctx.plotView, 'board');
  assert.equal(ctx.opened.id, 1);
});

test('Ziehen an der Karte nur mit der Maus, nie am ⋯-Knopf, nie bei Ctrl+Klick', () => {
  const started = (pointerType, inside, ctrlKey = false) => {
    const card = { ...linksMethods, ...plotLinksState(), busy: false };
    const prev = globalThis.document;
    globalThis.document = { addEventListener() {} };
    try {
      card.onLinkNodeDown({ button: 0, isPrimary: true, pointerType, ctrlKey, clientX: 0, clientY: 0,
        target: { closest: (sel) => (sel === inside ? {} : null) } }, { id: 1 });
    } finally { globalThis.document = prev; }
    return card._linkDrag != null;
  };
  assert.equal(started('mouse', null), true);
  assert.equal(started('touch', null), false, 'der Finger scrollt');
  assert.equal(started('mouse', null, true), false, 'Rechtsklick auf dem Mac');
  assert.equal(started('mouse', '.plot-icon-btn'), false);
});

test('Sprung aus «Zu prüfen» hebt Filter und Archiv auf, lässt die Faltung des Boards aber stehen', (t) => {
  const orig = globalThis.window;
  globalThis.window = { __app: { t: (k) => k } };
  t.after(() => { globalThis.window = orig; });
  const ctx = {
    ...linkCtx(), $nextTick() {}, plotShowArchived: false, plotFilters: { text: 'x' }, verworfenOpen: {}, folded: [],
    plotFilterActive() { return !!this.plotFilters.text; }, _beatMatchesFilter: () => false,
    _revealAct(id) { this.folded.push(id); }, _revealThread(id) { this.folded.push(id); }, toggleVerworfen(id) { this.folded.push(id); },
    _unhideBeat: aiMethods._unhideBeat,
  };
  ctx.acts[1].archiviert = 1;
  ctx.hide = new Set([1, 2]);
  ctx.showLink(ctx.relations[0]);
  assert.equal(ctx.plotFilters.text, '');
  assert.equal(ctx.plotShowArchived, true);
  assert.equal(ctx.linkPinnedRelId, 1);
  assert.deepEqual(ctx.folded, []);
});
