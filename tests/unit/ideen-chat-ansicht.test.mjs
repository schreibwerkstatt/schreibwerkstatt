// Ideen-Chat: Übernehmen lässt die Ansicht des Boards stehen, springt nur auf
// «Im Board zeigen» und speichert einen offenen Entwurf zuerst
// (public/js/chat/ideen-chat-proposals.js). Gegenstück: plot-chat-ansicht.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const navStore = { selectedBookId: 7 };
globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k, tn: (k) => k, appConfirm: async () => true };
window.Alpine = { store: (name) => (name === 'nav' ? navStore : {}) };
window.dispatchEvent = () => {};
globalThis.Alpine = window.Alpine;

const { ideenChatMethods } = await import('../../public/js/chat/ideen-chat.js');
const { ideenBoardActions } = await import('../../public/js/book/ideen-board/actions.js').then(
  (m) => ({ ideenBoardActions: Object.values(m).find(v => v && typeof v.revealIdee === 'function') }));

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const IDEE = { id: 5, content: 'Alt', status: 'offen', page_id: null, chapter_id: null, links: [] };

function makeCard(proposals, extra = {}) {
  const writes = [];
  globalThis.fetch = async (url, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : {};
    let res = {};
    if (String(url).includes('chat-proposal')) {
      res = { proposal: body.action === 'applied' ? { applied_at: 'x', applied_id: body.applied_id } : {} };
    } else if (String(url).startsWith('/ideen')) {
      writes.push({ url: String(url), body });
      res = { ...IDEE, ...body, id: opts.method === 'POST' ? 9 : 5 };
    }
    return new Response(JSON.stringify(res), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const msg = { id: 1, context_info: { proposals } };
  const card = {
    ...ideenChatMethods,
    _ideeRevealPatch: ideenBoardActions._ideeRevealPatch, ideeHiddenInView: ideenBoardActions.ideeHiddenInView,
    ideen: [{ ...IDEE }], stages: null, busy: false, errorMessage: '', editingId: null,
    laneOrder: [{ key: 'book', kind: 'book' }], collapsedLanes: [], collapsedChapters: [], query: '',
    revealed: [], flashed: [],
    _filterArgs() { return { laneOrder: this.laneOrder, query: this.query }; },
    _replaceIdee(row) { this.ideen = this.ideen.map(i => (i.id === row.id ? row : i)); },
    _publishCounts() {}, _ensureBoardSortables: async () => {},
    revealIdee(id) { this.revealed.push(id); }, flashIdee(id) { this.flashed.push(id); },
    ...extra,
  };
  return { card, msg, writes };
}
const CREATE = () => ({ type: 'idee_create', fields: { content: 'Neue Idee' }, labels: {} });
const UPDATE = () => ({ type: 'idee_update', idee_id: 5, fields: { content: 'Neu' }, before: { content: 'Alt' }, labels: {} });

test('neue Idee: Suche bleibt stehen, kein Sprung, Hinweis an der Karte', async () => {
  const { card, msg } = makeCard([CREATE()], { query: 'treffer' });
  await card.applyIdeenProposal(msg, 0);
  assert.equal(card.ideen.length, 2);
  assert.equal(card.query, 'treffer');
  assert.deepEqual(card.revealed, []);
  assert.deepEqual(card.flashed, [9]);
  const view = card.ideenProposalView(msg, 0);
  assert.ok(view.notes.includes('ideenBoard.chat.hidden'));
  assert.equal(view.canShow, true);
  view.show();
  assert.deepEqual(card.revealed, [9]);
  card.query = '';
  assert.ok(!card.ideenProposalView(msg, 0).notes.includes('ideenBoard.chat.hidden'));
});

test('Stufen-Änderung meldet kein «ausgeblendet» — wer Erledigte ausblendet, will sie nicht sehen', () => {
  const p = { ...UPDATE(), fields: { status: 'erledigt' }, before: { status: 'offen' }, applied_at: 'x' };
  const { card, msg } = makeCard([p], { query: 'treffer' });
  assert.ok(!card.ideenProposalView(msg, 0).notes.includes('ideenBoard.chat.hidden'));
  assert.equal(card.ideenProposalView(msg, 0).canShow, true);
});

test('«Im Board zeigen» fehlt, wenn die Idee weg ist; Verknüpfung zeigt die Bezugs-Idee', () => {
  const gone = makeCard([{ ...UPDATE(), applied_at: 'x' }], { ideen: [] });
  assert.equal(gone.card.ideenProposalView(gone.msg, 0).canShow, false);
  const link = makeCard([
    { ...CREATE(), applied_at: 'x', applied_id: 5 },
    { type: 'link_create', idee_ref: 1, target_kind: 'beat', target_id: 1, applied_at: 'x' },
  ]);
  link.card.ideenProposalView(link.msg, 1).show();
  assert.deepEqual(link.card.revealed, [5]);
});

test('offener Entwurf wird zuerst gespeichert', async () => {
  const { card, msg, writes } = makeCard([CREATE()], {
    editingId: 5, async commitEdit(i) { assert.equal(i.id, 5); assert.equal(writes.length, 0); this.saved = true; this.editingId = null; },
  });
  await card.applyIdeenProposal(msg, 0);
  assert.equal(card.saved, true);
  assert.equal(writes.length, 1);
});

test('Entwurf nicht speicherbar: nichts übernehmen, Grund an der Karte', async () => {
  const { card, msg, writes } = makeCard([CREATE()], { editingId: 5, async commitEdit() {} });
  await card.applyIdeenProposal(msg, 0);
  assert.equal(writes.length, 0);
  assert.equal(card.ideenProposalView(msg, 0).error, 'ideenBoard.chat.editOpen');
  assert.equal(card.busy, false);
});

test('Entwurf ändert den Text des Vorschlags: erst «veraltet», zweiter Klick überschreibt', async () => {
  const { card, msg, writes } = makeCard([UPDATE()], {
    editingId: 5, async commitEdit() { this.ideen[0].content = 'Von Hand'; this.editingId = null; },
  });
  await card.applyIdeenProposal(msg, 0);
  assert.equal(writes.length, 0);
  assert.ok(card.ideenProposalView(msg, 0).notes.includes('ideenBoard.chat.stale'));
  await card.applyIdeenProposal(msg, 0);
  assert.equal(card.ideen[0].content, 'Neu');
});
