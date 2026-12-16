// Plot-Chat-Vorschläge im Frontend (public/js/chat/plot-chat-proposals.js):
// pure Zustandslogik gegen das Board — übernommen/verworfen/offen, „Angelegtes
// wieder weg" (Undo), Blockaden (Ziel weg, Bezugs-Akt noch nicht übernommen),
// Stale-Hinweis — und die Diff-Zeilen eines Beat-Änderungs-Vorschlags.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposalStatus, refAppliedId, beatUpdateRows, relationBeatId, afterBeatId, discardedDependency } from '../../public/js/chat/plot-chat-proposals.js';
import { proposalStatusContract } from './_helpers/proposal-chat-contract.js';

const board = {
  acts: [{ id: 1, thread_id: null }, { id: 2, thread_id: null }],
  threads: [{ id: 7 }],
  beats: [{ id: 10, act_id: 1, thread_id: null, titel: 'Alt', beschreibung: '', fig_ids: ['a'], draft_fig_ids: [], verworfen: 0 }],
};

// Gemeinsamer Status-Vertrag mit dem Ideen-Chat.
proposalStatusContract({
  name: 'Plot-Chat',
  status: proposalStatus,
  items: board,
  create: { type: 'beat_create', act_id: 1, thread_id: null, fields: { titel: 'Neu' } },
  existingId: 10, missingId: 999,
  update: { type: 'beat_update', beat_id: 10, fields: { titel: 'Neu' }, before: { titel: 'Alt' } },
  changedItems: { ...board, beats: [{ ...board.beats[0], titel: 'Anders' }] },
});

test('verworfen bleibt verworfen; Änderung an gelöschtem Beat ist blockiert', () => {
  assert.equal(proposalStatus({ type: 'act_update', act_id: 1, status: 'discarded' }, [], board).state, 'discarded');
  const st = proposalStatus({ type: 'beat_update', beat_id: 404, fields: { titel: 'x' }, before: { titel: 'y' } }, [], board);
  assert.deepEqual(st.blocked, { key: 'plot.chat.block.beatGone' });
});

test('act_ref: blockiert, bis der Akt-Vorschlag übernommen ist und der Akt existiert', () => {
  const actP = { type: 'act_create', name: 'Auflösung' };
  const beatP = { type: 'beat_create', act_ref: 1, thread_id: null, fields: { titel: 'Showdown' } };
  let st = proposalStatus(beatP, [actP, beatP], board);
  assert.equal(st.blocked.key, 'plot.chat.block.refAct');
  assert.equal(st.blocked.params.name, 'Auflösung');
  const appliedAct = { ...actP, applied_at: 'x', applied_id: 2 };
  st = proposalStatus(beatP, [appliedAct, beatP], board);
  assert.equal(st.blocked, null);
  assert.equal(refAppliedId([appliedAct], 1, 'act', board), 2);
  // Akt wieder entfernt (Undo) → erneut blockiert.
  assert.equal(refAppliedId([{ ...appliedAct, applied_id: 99 }], 1, 'act', board), null);
  // Falsche Art: act_ref auf einen Strang-Vorschlag liefert nichts.
  assert.equal(refAppliedId([{ type: 'thread_create', applied_at: 'x', applied_id: 7 }], 1, 'act', board), null);
});

test('stale: Figuren des Beats seit dem Vorschlag geändert', () => {
  const fp = { type: 'beat_update', beat_id: 10, fields: { figure_ids: [] }, before: { figure_ids: ['a'] } };
  assert.equal(proposalStatus(fp, [fp], board).stale, false);
  const otherFigs = { ...board, beats: [{ ...board.beats[0], fig_ids: ['b'] }] };
  assert.equal(proposalStatus(fp, [fp], otherFigs).stale, true);
});

test('Verschiebung: Ziel-Akt gelöscht → blockiert; Beat inzwischen woanders → stale', () => {
  const p = { type: 'beat_move', beat_id: 10, act_id: 3, thread_id: null, before: { act_id: 1, thread_id: null } };
  assert.equal(proposalStatus(p, [p], board).blocked.key, 'plot.chat.block.actGone');
  const ok = { ...p, act_id: 2 };
  assert.equal(proposalStatus(ok, [ok], board).stale, false);
  const moved = { ...board, beats: [{ ...board.beats[0], act_id: 2 }] };
  assert.equal(proposalStatus(ok, [ok], moved).stale, true);
});

test('beatUpdateRows: Wort-Diff für Text, Vorher/Nachher für Felder, Flag für verworfen', () => {
  const rows = beatUpdateRows({
    type: 'beat_update',
    fields: { titel: 'Der neue Brief', chapter_id: 5, figure_ids: ['a'], draft_figure_ids: [], verworfen: 1 },
    before: { titel: 'Der Brief', chapter_id: null, figure_ids: [], draft_figure_ids: [], verworfen: 0 },
    labels: { chapter: 'Kap. 2', figuren: ['Anna'], figuren_before: [] },
  });
  assert.deepEqual(rows.map(r => r.key), ['titel', 'chapter', 'figuren', 'verworfen']);
  assert.ok(rows[0].diff.some(part => part.t === 'add' && part.v.includes('neue')));
  assert.deepEqual([rows[1].before, rows[1].after], ['—', 'Kap. 2']);
  assert.deepEqual([rows[2].before, rows[2].after], ['—', 'Anna']);
  assert.equal(rows[3].flag, 'on');
  assert.deepEqual(beatUpdateRows({ type: 'beat_create' }), []);
});

test('Beziehung: offen; übernommen solange die Kante besteht; Beat weg → blockiert', () => {
  const b = { ...board, beats: [...board.beats, { id: 11, act_id: 1, thread_id: null }], relations: [{ id: 50, from_beat_id: 10, to_beat_id: 11, typ: 'fuehrt-zu' }] };
  const p = { type: 'relation_create', from_beat_id: 10, to_beat_id: 11, typ: 'fuehrt-zu' };
  assert.equal(proposalStatus(p, [p], b).state, 'open');
  assert.equal(proposalStatus({ ...p, applied_at: 'x', applied_id: 50 }, [], b).state, 'applied');
  const undone = proposalStatus({ ...p, applied_at: 'x', applied_id: 51 }, [], b);
  assert.equal(undone.state, 'open');
  assert.equal(undone.removed, true);
  assert.deepEqual(proposalStatus({ ...p, to_beat_id: 404 }, [], b).blocked, { key: 'plot.chat.block.beatGone' });
});

test('Beziehung zu neuem Beat: blockiert, bis der Beat übernommen ist', () => {
  const beatP = { type: 'beat_create', act_id: 1, thread_id: null, fields: { titel: 'Payoff' } };
  const relP = { type: 'relation_create', from_beat_id: 10, to_beat_ref: 1, typ: 'bereitet-vor' };
  let st = proposalStatus(relP, [beatP, relP], board);
  assert.equal(st.blocked.key, 'plot.chat.block.refBeat');
  assert.equal(st.blocked.params.name, 'Payoff');
  const applied = { ...beatP, applied_at: 'x', applied_id: 10 };
  st = proposalStatus(relP, [applied, relP], board);
  assert.equal(st.blocked, null);
  assert.equal(relationBeatId(relP, 'to', [applied, relP], board), 10);
});

test('beatUpdateRows: Status als Schlüssel, Orte und Motive mit Vorher-Namen', () => {
  const rows = beatUpdateRows({
    type: 'beat_update', beat_id: 10,
    fields: { status: 'im_buch', location_ids: ['loc_a'], motif_ids: [] },
    before: { status: 'geplant', location_ids: [], motif_ids: [3] },
    labels: { orte: ['Hafen'], orte_before: [], motive: [], motive_before: ['Spiegel'] },
  });
  assert.deepEqual(rows.map(r => [r.key, r.before, r.after]), [
    ['status', 'geplant', 'im_buch'], ['orte', '—', 'Hafen'], ['motive', 'Spiegel', '—'],
  ]);
  assert.equal(rows[0].i18n, 'plot.status.');
});

test('stale: Orte des Beats seit dem Vorschlag geändert', () => {
  const b = { ...board, beats: [{ ...board.beats[0], locations: [{ id: 'loc_b', name: 'Turm' }] }] };
  const p = { type: 'beat_update', beat_id: 10, fields: { location_ids: ['loc_a'] }, before: { location_ids: [] } };
  assert.equal(proposalStatus(p, [p], b).stale, true);
  assert.equal(proposalStatus(p, [p], board).stale, false);
});

test('Bezug verworfen: der abhängige Vorschlag entfällt mit Grund (auch über eine Kette)', () => {
  const beatP = { type: 'beat_create', act_id: 1, thread_id: null, fields: { titel: 'Armeewaffe' }, status: 'discarded' };
  const rel = { type: 'relation_create', from_beat_ref: 1, to_beat_id: 10, typ: 'bereitet-vor' };
  const list = [beatP, rel];
  const st = proposalStatus(rel, list, board);
  assert.deepEqual(st.blocked, { key: 'plot.chat.block.refDiscarded', params: { name: 'Armeewaffe' } });
  // Kette: Akt verworfen → Beat im Akt → Kante am Beat.
  const act = { type: 'act_create', name: 'Epilog', status: 'discarded' };
  const inAct = { type: 'beat_create', act_ref: 1, thread_id: null, fields: { titel: 'Nachgang' } };
  const edge = { type: 'relation_create', from_beat_ref: 2, to_beat_id: 10, typ: 'fuehrt-zu' };
  assert.equal(discardedDependency(edge, [act, inAct, edge]), act);
  assert.equal(proposalStatus(edge, [act, inAct, edge], board).blocked.key, 'plot.chat.block.refDiscarded');
  // Wieder geöffnet: wieder «übernimm zuerst».
  assert.equal(proposalStatus(rel, [{ ...beatP, status: undefined }, rel], board).blocked.key, 'plot.chat.block.refBeat');
});

test('Position: Verschiebung hinter einen erst noch verschobenen Beat ist blockiert, bis die Verschiebung übernommen ist', () => {
  const b2 = { id: 11, act_id: 2, thread_id: null, titel: 'Entdeckung' };
  const b3 = { id: 12, act_id: 2, thread_id: null, titel: 'Hose' };
  const bd = { ...board, beats: [...board.beats, b2, b3] };
  const move1 = { type: 'beat_move', beat_id: 11, act_id: 1, thread_id: null, after_beat_id: 10, before: { act_id: 2, thread_id: null }, labels: { beat: 'Entdeckung' } };
  const move2 = { type: 'beat_move', beat_id: 12, act_id: 1, thread_id: null, after_beat_id: 11, after_move_ref: 1, before: { act_id: 2, thread_id: null } };
  let st = proposalStatus(move2, [move1, move2], bd);
  assert.deepEqual(st.blocked, { key: 'plot.chat.block.refMove', params: { name: 'Entdeckung' } });
  st = proposalStatus(move2, [{ ...move1, applied_at: 'x', applied_id: 11 }, move2], bd);
  assert.equal(st.blocked, null);
  // Verschiebung verworfen: kein Block — der Beat landet am Ende der Zelle.
  st = proposalStatus(move2, [{ ...move1, status: 'discarded' }, move2], bd);
  assert.equal(st.blocked, null);
});

test('Position: neuer Beat hinter neuem Beat (after_beat_ref) — blockiert bis übernommen, dann dessen id', () => {
  const first = { type: 'beat_create', act_id: 1, thread_id: null, at_start: true, fields: { titel: 'Frist' } };
  const second = { type: 'beat_create', act_id: 1, thread_id: null, after_beat_ref: 1, fields: { titel: 'Kontrollverlust' } };
  assert.equal(proposalStatus(second, [first, second], board).blocked.key, 'plot.chat.block.refBeat');
  assert.equal(afterBeatId(second, [first, second], board), null);
  const applied = { ...first, applied_at: 'x', applied_id: 10 };
  assert.equal(proposalStatus(second, [applied, second], board).blocked, null);
  assert.equal(afterBeatId(second, [applied, second], board), 10);
  assert.equal(afterBeatId({ after_beat_id: 10 }, [], board), 10);
});
