// Plot-Chat: Übernehmen lässt die Ansicht des Boards stehen (Filter, Faltung,
// Archiv, Scroll), springt nur auf «Im Board zeigen» und speichert einen offenen
// Beat-Entwurf, statt ihn zu verwerfen (public/js/chat/plot-chat-proposals.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const navStore = { selectedBookId: 7 };
globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k, tn: (k) => k, appConfirm: async () => false, refreshPlotBeatCounts() {} };
window.Alpine = { store: (name) => (name === 'nav' ? navStore : {}) };
window.dispatchEvent = () => {};
globalThis.Alpine = window.Alpine;

const { plotChatMethods } = await import('../../public/js/chat/plot-chat.js');
const { historyMethods } = await import('../../public/js/book/plot/history.js');
const { mutationMethods } = await import('../../public/js/book/plot/mutation.js');
const { boardUiMethods } = await import('../../public/js/book/plot/board-ui.js');
const { aiMethods } = await import('../../public/js/book/plot/ai.js');
const { boardMethods } = await import('../../public/js/book/plot/derived/board.js');
const { coverageMethods } = await import('../../public/js/book/plot/derived/coverage.js');

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const BEAT = { id: 5, act_id: 1, thread_id: null, titel: 'Alt', beschreibung: '', status: 'geplant', verworfen: 0, sort_order: 0, fig_ids: [], draft_fig_ids: [] };

function makeCard(proposal, extra = {}) {
  const writes = [];
  globalThis.fetch = async (url, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : {};
    let res;
    if (String(url).includes('chat-proposal')) {
      res = { proposal: body.action === 'applied' ? { applied_at: 'x', applied_id: body.applied_id } : {} };
    } else if (!String(url).startsWith('/plot/')) {
      res = {};
    } else {
      writes.push({ url: String(url), body });
      res = { ...BEAT, ...body, id: 5 };
    }
    return new Response(JSON.stringify(res), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const msg = { id: 1, context_info: { proposals: [proposal] } };
  const card = {
    ...historyMethods, ...mutationMethods, ...boardMethods, ...coverageMethods, ...aiMethods, ...boardUiMethods, ...plotChatMethods,
    _memo: (_k, _d, fn) => fn(),
    acts: [{ id: 1, name: 'A', position: 0, thread_id: null, archiviert: 0 }], threads: [], relations: [],
    beats: [{ ...BEAT }],
    plotFilters: { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: '' },
    plotHideImBuch: false, plotHideVerworfen: false, plotShowArchived: false,
    collapsedActs: {}, verworfenOpen: {}, busy: false, errorMessage: '', editingBeatId: null,
    scrolled: [], flashed: [], recorded: 0,
    $nextTick(fn) { fn?.(); return Promise.resolve(); },
    scrollToBeat(id) { this.scrolled.push(id); },
    setPlotView(v) { this.view = v; },
    flashBeat(id) { this.flashed.push(id); },
    toggleActCollapsed(id) { this.collapsedActs = this.collapsedActs[id] ? {} : { [id]: true }; },
    effectiveChapterIdForBeat: () => null,
    _mutationScope: () => ({ bookId: 7, ok: () => true }),
    _beatFieldSnapshot: (b) => ({ titel: b.titel }),
    _recordBeatFields() { this.recorded++; },
    _replaceBeat(row) { this.beats = this.beats.map(b => (b.id === row.id ? { ...b, ...row } : b)); },
    cancelEditBeat() { this.editingBeatId = null; this.cancelled = true; },
    ...extra,
  };
  return { card, msg, writes };
}

const UPDATE = () => ({ type: 'beat_update', beat_id: 5, fields: { titel: 'Neu' }, before: { titel: 'Alt' }, labels: {} });

test('Übernehmen verstellt Filter, «im Buch»-Schalter und Faltung nicht und scrollt nicht', async () => {
  const { card, msg } = makeCard(UPDATE(), {
    plotFilters: { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: 'treffer' },
    plotHideImBuch: true, collapsedActs: { 1: true },
  });
  await card.applyPlotProposal(msg, 0);
  assert.equal(card.beats[0].titel, 'Neu');
  assert.equal(card.plotFilters.text, 'treffer');
  assert.equal(card.plotHideImBuch, true);
  assert.deepEqual(card.collapsedActs, { 1: true });
  assert.deepEqual(card.scrolled, []);
  assert.deepEqual(card.flashed, [5]);
  // Verborgenes Ziel: Hinweis an der Vorschlagskarte statt eines Sprungs.
  assert.ok(card.plotProposalView(msg, 0).notes.includes('plot.chat.hidden'));
});

test('Hinweis «ausgeblendet» nur, solange etwas das Ziel verbirgt', () => {
  const p = { ...UPDATE(), applied_at: 'x' };
  const hidden = (extra) => {
    const { card, msg } = makeCard(p, extra);
    return card.plotProposalView(msg, 0).notes.includes('plot.chat.hidden');
  };
  const act = (a) => ({ acts: [{ id: 1, name: 'A', position: 0, thread_id: null, archiviert: 0, ...a }] });
  assert.equal(hidden({}), false);
  assert.equal(hidden({ collapsedActs: { 1: true } }), true);
  assert.equal(hidden(act({ archiviert: 1 })), true);
  assert.equal(hidden({ ...act({ archiviert: 1 }), plotShowArchived: true }), false);
  const verworfen = { beats: [{ ...BEAT, verworfen: 1 }] };
  assert.equal(hidden(verworfen), true, 'Verworfen-Faltung im flachen Board');
  assert.equal(hidden({ ...verworfen, verworfenOpen: { 1: true } }), false);
  assert.equal(hidden({ ...verworfen, threads: [{ id: 3 }] }), false, 'Grid kennt keine Faltung');
});

test('«Im Board zeigen» macht sichtbar und springt — Beat, Akt und Strang', () => {
  const beat = makeCard({ ...UPDATE(), applied_at: 'x' }, { collapsedActs: { 1: true } });
  beat.card.plotProposalView(beat.msg, 0).show();
  assert.deepEqual(beat.card.collapsedActs, {});
  assert.deepEqual(beat.card.scrolled, [5]);

  const seen = [];
  const act = makeCard({ type: 'act_update', act_id: 1, name: 'B', applied_at: 'x' }, { _revealAct: (id, o) => seen.push(['act', id, o]) });
  const av = act.card.plotProposalView(act.msg, 0);
  assert.equal(av.canShow, true);
  av.show();
  assert.equal(act.card.view, 'board');
  const th = makeCard({ type: 'thread_create', name: 'S', applied_at: 'x', applied_id: 3 }, { threads: [{ id: 3 }], _scrollToPlotLane: (id) => seen.push(['thread', id]) });
  const tv = th.card.plotProposalView(th.msg, 0);
  assert.equal(tv.canShow, true);
  tv.show();
  assert.deepEqual(seen, [['act', 1, { scroll: true }], ['thread', 3]]);
});

test('offener Beat-Entwurf wird vor dem Übernehmen gespeichert, nicht verworfen', async () => {
  const order = [];
  const { card, msg, writes } = makeCard(UPDATE(), {
    editingBeatId: 6,
    async commitEditBeat(b) { order.push(b.id); assert.equal(writes.length, 0); this.editingBeatId = null; return true; },
  });
  card.beats.push({ ...BEAT, id: 6 });
  await card.applyPlotProposal(msg, 0);
  assert.deepEqual(order, [6]);
  assert.equal(card.cancelled, undefined);
  assert.equal(writes.length, 1);
});

test('scheitert das Speichern des Entwurfs, wird nichts übernommen und der Grund gezeigt', async () => {
  const { card, msg, writes } = makeCard(UPDATE(), { editingBeatId: 5, async commitEditBeat() { return false; } });
  await card.applyPlotProposal(msg, 0);
  assert.equal(writes.length, 0);
  assert.equal(card.editingBeatId, 5);
  assert.equal(card.plotProposalView(msg, 0).error, 'plot.chat.editOpen');
  assert.equal(card.busy, false);
});

test('Entwurf ändert genau die Felder des Vorschlags: erst der Hinweis «veraltet», kein stilles Überschreiben', async () => {
  const { card, msg, writes } = makeCard(UPDATE(), {
    editingBeatId: 5,
    async commitEditBeat() { this.beats[0].titel = 'Von Hand'; this.editingBeatId = null; return true; },
  });
  await card.applyPlotProposal(msg, 0);
  assert.equal(writes.length, 0);
  assert.equal(card.beats[0].titel, 'Von Hand');
  assert.ok(card.plotProposalView(msg, 0).notes.includes('plot.chat.stale'));
  // Der zweite Klick übernimmt bewusst.
  await card.applyPlotProposal(msg, 0);
  assert.equal(card.beats[0].titel, 'Neu');
});
