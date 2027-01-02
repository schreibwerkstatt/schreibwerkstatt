// Plot-Werkstatt, Reiter «Verknüpfungen»: Beat suchen/neu anlegen beim Verknüpfen
// (links-pick.js), Kette (links-chain.js), Reihenfolge der Typen (links-geometry.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import plotLimits from '../../lib/plot-limits.js';
import { orderLinkTypes } from '../../public/js/book/plot/links-geometry.js';
import { linkChainIds } from '../../public/js/book/plot/links-chain.js';
import { nearestCell, rankPickBeats } from '../../public/js/book/plot/links-pick.js';
import { linksMethods, plotLinksState } from '../../public/js/book/plot/links.js';
import { relationMethods } from '../../public/js/book/plot/relations.js';
import { historyMethods } from '../../public/js/book/plot/history.js';
import { beatRestoreMethods } from '../../public/js/book/plot/beat-restore.js';
import { boardMethods } from '../../public/js/book/plot/derived/board.js';
import { BEAT_REL_TYPES } from '../../public/js/book/plot/constants.js';
import { mutationMethods } from '../../public/js/book/plot/mutation.js';
import { memoMethods } from '../../public/js/cards/card-memo.js';

const rel = (id, from, to, typ = 'fuehrt-zu') => ({ id, from_beat_id: from, to_beat_id: to, typ });
const act = (id, position) => ({ id, position, thread_id: null, name: `Akt ${id}` });
const beat = (id, actId, sort = 0, extra = {}) => ({ id, act_id: actId, thread_id: null, sort_order: sort, titel: `B${id}`, ...extra });
const actMap = new Map([act(1, 0), act(2, 1), act(3, 2)].map(a => [a.id, a]));

test('Typen: Ziel früher → «zahlt ein auf» zuerst, sonst «führt zu», «bereitet vor»', () => {
  const back = orderLinkTypes(BEAT_REL_TYPES, beat(1, 2), beat(2, 1), actMap);
  assert.equal(back[0], 'zahlt-ein');
  const fwd = orderLinkTypes(BEAT_REL_TYPES, beat(1, 1), beat(2, 2), actMap);
  assert.deepEqual(fwd.slice(0, 2), ['fuehrt-zu', 'bereitet-vor']);
  assert.deepEqual([...back].sort(), [...BEAT_REL_TYPES].sort(), 'keiner fällt weg');
  // Verschiedene Stränge im selben Akt sind nicht vergleichbar.
  assert.equal(orderLinkTypes(BEAT_REL_TYPES, beat(1, 1, 5, { thread_id: 9 }), beat(2, 1), actMap)[0], 'fuehrt-zu');
  // Neuer Beat ohne ID, zwischen zwei Plätzen.
  assert.equal(orderLinkTypes(BEAT_REL_TYPES, beat(1, 1, 3), { act_id: 1, thread_id: null, sort_order: 1.5 }, actMap)[0], 'zahlt-ein');
});

test('Kette: Ursachen und Folgen, aber nicht die übrigen Folgen einer Ursache', () => {
  const rels = [rel(1, 1, 2), rel(2, 2, 3), rel(3, 1, 4), rel(4, 5, 2, 'zahlt-ein'), rel(5, 2, 6, 'spiegelt')];
  assert.deepEqual([...linkChainIds(2, rels)].sort(), [1, 2, 3, 5]);
  assert.deepEqual([...linkChainIds(4, rels)].sort(), [1, 4]);
  assert.deepEqual([...linkChainIds(1, [rel(1, 1, 2), rel(2, 2, 1)])].sort(), [1, 2], 'Kreis endet');
});

test('nearestCell: erst die Zeile, dann die Spalte', () => {
  const cells = [{ x: 0, w: 100 }, { x: 200, w: 100 }];
  const rows = [{ y: 0, h: 50, cells }, { y: 100, h: 50, cells }];
  assert.deepEqual(nearestCell(rows, 190, 90), { row: 1, cell: 1 });
  assert.deepEqual(nearestCell(rows, 110, 10), { row: 0, cell: 0 });
  assert.equal(nearestCell([], 0, 0), null);
});

test('Suche: unverknüpfte Beats der Ablagestelle zuerst, Partner zuletzt, verworfene nie', () => {
  const beats = [beat(1, 1), beat(2, 2), beat(3, 3), beat(4, 2, 1), beat(5, 2, 2, { verworfen: 1 }), beat(6, 1, 1)];
  const args = { beats, actById: actMap, relations: [rel(1, 1, 2)], fromId: 1, spot: { act_id: 2, thread_id: null } };
  assert.deepEqual(rankPickBeats({ ...args, query: '' }).map(b => b.id), [4, 6, 3, 2]);
  const named = [beat(1, 1), beat(2, 2, 0, { titel: 'Renate und der Streit' }), beat(3, 3, 0, { titel: 'Streit mit Renate' })];
  assert.deepEqual(rankPickBeats({ ...args, relations: [], beats: named, query: 'streit renate' }).map(b => b.id), [2, 3]);
  assert.deepEqual(rankPickBeats({ ...args, relations: [], beats: named, query: 'streit' }).map(b => b.id), [3, 2]);
});

test('Suche findet auch Beschreibung, Akt und Strang, Titeltreffer zuerst', () => {
  const beats = [beat(1, 1), beat(2, 2, 0, { titel: 'Streit', beschreibung: 'mit dem Gürtel' }), beat(3, 3, 0, { titel: 'Der Gürtel' }), beat(4, 3, 1, { titel: 'Reise', thread_id: 7 })];
  const args = { beats, actById: actMap, relations: [], fromId: 1, spot: { act_id: 2, thread_id: null }, placeOf: (b) => `Akt ${b.act_id}${b.thread_id ? ' / Fabio' : ''}` };
  assert.deepEqual(rankPickBeats({ ...args, query: 'gürtel' }).map(b => b.id), [3, 2]);
  assert.deepEqual(rankPickBeats({ ...args, query: 'fabio reise' }).map(b => b.id), [4]);
});

function ctxWith(t, { relFails = false } = {}) {
  const calls = [];
  let nextId = 100;
  const orig = { fetch: globalThis.fetch, window: globalThis.window };
  globalThis.window = { __app: { t: (k) => k } };
  globalThis.fetch = async (url, opt = {}) => {
    calls.push(`${opt.method} ${url}`);
    if (relFails && url === '/plot/beat-relations') return new Response('{"error_code":"X"}', { status: 500, headers: { 'Content-Type': 'application/json' } });
    const out = opt.method === 'POST' ? { sort_order: 9, id: nextId++, ...JSON.parse(opt.body) } : { ok: true };
    return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = orig.fetch; globalThis.window = orig.window; });
  const scope = () => ({ bookId: 1, ok: () => true, end() {} });
  const card = {
    ...memoMethods, ...boardMethods, ...historyMethods, ...beatRestoreMethods, ...relationMethods, ...plotLinksState(), ...linksMethods,
    beats: [beat(1, 1, 0), beat(2, 2, 0), beat(3, 2, 1)], acts: [...actMap.values()], threads: [], relations: [rel(5, 1, 2)],
    busy: false, errorMessage: '', _memos: {}, _undoStack: [], _redoStack: [], _inHistoryFlight: false, shown: [],
    ...mutationMethods, _beginMutation: scope, _mutationScope: scope,
    _plotErrorText: () => 'fehler',
    _persistCells: async (c) => { card.persisted = c; return true; },
    _revealPickedLink(r, beatId) { this.shown.push(r?.id ?? null); this.scrolledTo = beatId; },
    _revealLooseBeat(b) { this.shown.push(`beat${b.id}`); },
    _pruneBeatsLocal(ids) {
      this.beats = this.beats.filter(b => !ids.includes(b.id));
      this.relations = this.relations.filter(r => !ids.includes(r.from_beat_id) && !ids.includes(r.to_beat_id));
    },
  };
  return { card, calls };
}
const neu = { titel: 'Neu', act_id: 2, thread_id: null, sort_order: 0.5 };

test('Neuer Beat: am gewünschten Platz, verknüpft, EIN Undo-Schritt nimmt beides zurück', async (t) => {
  const { card } = ctxWith(t);
  const made = await card.createLink({ from: 1, to: null, neu }, 'fuehrt-zu');
  assert.deepEqual([made.from_beat_id, made.to_beat_id, made.typ], [1, 100, 'fuehrt-zu']);
  assert.deepEqual(card.beatsForCell(2, null).map(b => b.id), [2, 100, 3], 'zwischen den Nachbarn');
  assert.deepEqual(card._undoStack.map(r => r.kind), ['create-beat']);
  await card.historyUndo();
  assert.deepEqual(card.beats.map(b => b.id), [1, 2, 3]);
  assert.deepEqual(card.relations.map(r => r.id), [5]);
});

test('Neuer Beat davor: er ist die Quelle, steht vor dem Beat, und die Typen passen zur Richtung', async (t) => {
  const { card } = ctxWith(t);
  const before = { ctx: 'linknew', from: null, to: 3, neu };
  card.actionMenuTarget = before;
  assert.equal(card.linkMenuNewTypes()[0], 'fuehrt-zu');
  const made = await card.createLink(before, 'fuehrt-zu');
  assert.deepEqual([made.from_beat_id, made.to_beat_id], [100, 3]);
  assert.equal(card.scrolledTo, 100, 'gezeigt wird der neue Beat, nicht der alte');
  assert.deepEqual(card.beatsForCell(2, null).map(b => b.id), [2, 100, 3]);
  await card.historyUndo();
  assert.deepEqual(card.relations.map(r => r.id), [5]);
});

test('Loser Beat aus der Zelle: ohne Verknüpfung, ein Undo-Schritt', async (t) => {
  const { card, calls } = ctxWith(t);
  await card.createLooseBeat({ titel: 'Lose', act_id: 2, thread_id: null, sort_order: null });
  assert.deepEqual(calls, ['POST /plot/beats']);
  assert.deepEqual(card.shown, ['beat100']);
  assert.deepEqual(card.relations.map(r => r.id), [5]);
  assert.deepEqual(card._undoStack.map(r => r.kind), ['create-beat']);
});

test('Nur anlegen: das Fenster bietet keine bestehenden Beats an, Enter trifft immer den neuen', (t) => {
  const { card } = ctxWith(t);
  const spot = { act_id: 2, thread_id: null, sort_order: 0.5 };
  card.linkPick = { from: 1, to: null, create: false, spot, query: 'B', active: 0 };
  assert.ok(card.linkPickRows().length > 1);
  card.linkPick = { ...card.linkPick, create: true };
  assert.deepEqual(card.linkPickRows().map(r => r.key), ['neu']);
});

test('Davor/danach nur im Reiter, nicht an verworfenen Beats und nicht im archivierten Akt', (t) => {
  const { card } = ctxWith(t);
  assert.equal(card.canCreateBeside(card.beats[0]), false, 'Board');
  card.plotView = 'links';
  assert.equal(card.canCreateBeside(card.beats[0]), true);
  assert.equal(card.canCreateBeside({ ...card.beats[0], verworfen: 1 }), false);
  card.acts = card.acts.map(a => ({ ...a, archiviert: 1 }));
  assert.equal(card.canCreateBeside(card.beats[0]), false);
});

test('Scheitert die Verknüpfung, bleibt kein loser Beat und kein Undo-Schritt', async (t) => {
  const { card, calls } = ctxWith(t, { relFails: true });
  assert.equal(await card.createLink({ from: 1, to: null, neu }, 'fuehrt-zu'), null);
  assert.ok(calls.includes('DELETE /plot/beats/100'));
  assert.equal(card.beats.length, 3);
  assert.equal(card._undoStack.length, 0);
  assert.ok(card.errorMessage);
});

test('Kette in der Ansicht: nur ihre Beats, verdeckte zählen nur aus ihr, Umfang wählen beendet sie', () => {
  const beats = [beat(1, 1), beat(2, 2), beat(3, 3), beat(4, 1, 1), beat(5, 2, 1)];
  const lane = { id: null, thread: null };
  const acts = [...actMap.values()];
  const card = {
    ...memoMethods, ...plotLinksState(), ...linksMethods, _memos: {}, plotFilters: {}, plotFilterActive: () => false, acts, beats,
    relations: [rel(1, 1, 2), rel(2, 4, 5)],
    gridRows() { return this._grid ??= [{ kind: 'header', key: 'h', thread: null, acts }, { kind: 'lane', key: 'l', lane }]; },
    filteredBeatsForCell: (id) => beats.filter(b => b.act_id === id),
  };
  card.plotLinksAll = true;
  card.linkChainId = 1;
  assert.deepEqual(card.linkRows()[1].cells.map(c => c.beats.map(b => b.id)), [[1], [2]]);
  assert.equal(card.hiddenLinkCount(), 0);
  card.setLinkScope(true);
  assert.equal(card.linkRows()[1].cells.length, 3);
});

test('Suchfeld nimmt keinen Titel an, den die Route ablehnt (sonst wäre er nach dem Schliessen weg)', () => {
  const html = readFileSync(new URL('../../public/partials/plot-links-pick.html', import.meta.url), 'utf8');
  assert.equal(Number(/class="plot-link-pick-input"[^>]*maxlength="(\d+)"/.exec(html)[1]), plotLimits.PLOT_LIMITS.beatTitel);
});
