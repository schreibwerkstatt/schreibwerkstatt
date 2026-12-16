// Plot-Chat: Vorschläge, die innerhalb EINER Antwort aufeinander aufbauen, und
// Prüfpunkte als Ideen (routes/jobs/plot-chat-tools.js, plot/proposal-position.js,
// idee-create-proposal.js, proposal-chat-shared.js).
//  - Ketten in einer Zelle: «53 hinter 101 verschieben, dann 78 hinter 53» — 78
//    gilt als hinter einem Beat, den erst die erste Verschiebung in die Zelle legt
//    (after_move_ref); neue Beats hinter neuen Beats per after_beat_ref.
//  - Strang eines neuen Beats wird nie still «ohne Strang», wenn das Buch Stränge hat.
//  - Verzählter Bezug: die Fehlermeldung nennt die passenden Nummern.
//  - propose_idee: idee_create am Abschnitt, Kapitel oder Buch, gedeckelt.
//  - Gedächtnis: ein offener Vorschlag am verworfenen Bezug entfällt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('plot-chat-proposal-chain');

const schema = require('../../db/schema');
const appUsers = require('../../db/app-users');
const plot = require('../../db/plot');
const { db } = require('../../db/connection');
const { executePlotChatTool } = require('../../routes/jobs/plot-chat-tools');
const { collectClassicProposals } = require('../../routes/jobs/plot-chat');
const { sessionPlotProposalMemory } = require('../../routes/jobs/plot-chat-context');
const { nextProposalSeq } = require('../../routes/jobs/proposal-chat-shared');

const USER = 'plotchain@x.test';
const BOOK = 770202;
const CHAPTER_ID = 880202;
const PAGE_ID = 990202;

appUsers.createUser({ email: USER, displayName: 'Plot Chain' });
schema.upsertBookByName(BOOK, 'Plot-Ketten-Testbuch');

const krise = plot.createAct(BOOK, USER, { name: 'Zweite Krise' });
const amok = plot.createAct(BOOK, USER, { name: 'Amoklauf-Akt' });
const stefan = plot.createThread(BOOK, USER, { name: 'Stefan' });
const eifersucht = plot.createBeat(BOOK, krise.id, USER, { titel: 'Eifersucht akzentuiert sich', threadId: stefan.id });
const entdeckung = plot.createBeat(BOOK, amok.id, USER, { titel: 'Stefan erwischt Renate', threadId: stefan.id });
const hose = plot.createBeat(BOOK, amok.id, USER, { titel: 'Macht sich in die Hose', threadId: stefan.id });
const trennung = plot.createBeat(BOOK, amok.id, USER, { titel: 'Renate scheidet sich', threadId: stefan.id });

const chapterNames = new Map([[CHAPTER_ID, 'Teil 2 › Die verlorene Liebe']]);
// Wie der Job: jeder Vorschlags-Aufruf bekommt seine Aufrufnummer (proposal-chat.js#runTool).
const mkCtx = () => ({
  bookId: BOOK, userEmail: USER, proposals: [], chapterNames,
  pageById: new Map([[PAGE_ID, { name: 'Das Vereinsleben' }]]),
  offeredTools: new Set(), logger: { info() {}, warn() {} },
});
async function call(name, input, ctx) {
  nextProposalSeq(ctx);
  return executePlotChatTool(name, input, ctx);
}

test('Kette von Verschiebungen in dieselbe Zelle: after_beat_id auf einen eben verschobenen Beat', async () => {
  const ctx = mkCtx();
  const a = await call('propose_beat_move', { beat_id: entdeckung.id, act_id: krise.id, after_beat_id: eifersucht.id, begruendung: 'b' }, ctx);
  assert.equal(a.ok, true, a.error);
  const b = await call('propose_beat_move', { beat_id: hose.id, act_id: krise.id, after_beat_id: entdeckung.id, begruendung: 'b' }, ctx);
  assert.equal(b.ok, true, b.error);
  const c = await call('propose_beat_move', { beat_id: trennung.id, act_id: krise.id, after_beat_id: hose.id, begruendung: 'b' }, ctx);
  assert.equal(c.ok, true, c.error);
  const [p1, p2, p3] = ctx.proposals;
  assert.equal(p1.after_move_ref, undefined, 'Eifersucht liegt schon im Board dort');
  assert.equal(p2.after_beat_id, entdeckung.id);
  assert.equal(p2.after_move_ref, p1.ref);
  assert.equal(p3.after_move_ref, p2.ref);
  assert.equal(p3.labels.after, 'Macht sich in die Hose');
});

test('after_beat_id auf einen Beat, den eine frühere Verschiebung WEG aus der Zelle legt → Fehler', async () => {
  const ctx = mkCtx();
  await call('propose_beat_move', { beat_id: hose.id, act_id: krise.id, begruendung: 'b' }, ctx);
  const bad = await call('propose_beat_move', { beat_id: trennung.id, after_beat_id: hose.id, begruendung: 'b' }, ctx);
  assert.match(bad.error, /frühere Verschiebung/);
  assert.equal(ctx.proposals.length, 1);
});

test('neue Beats in Folge: after_beat_ref auf einen neuen Beat derselben Zelle, Strang wird geerbt', async () => {
  const ctx = mkCtx();
  const first = await call('propose_beat', { act_id: amok.id, thread_id: stefan.id, at_start: true, titel: 'Die Frist ist um', begruendung: 'b' }, ctx);
  assert.equal(first.ok, true, first.error);
  const next = await call('propose_beat', { act_id: amok.id, after_beat_ref: first.ref, titel: 'Kontrollverlust', begruendung: 'b' }, ctx);
  assert.equal(next.ok, true, next.error);
  const p = ctx.proposals[1];
  assert.equal(p.after_beat_ref, ctx.proposals[0].ref);
  assert.equal(p.thread_id, stefan.id, 'Strang vom Bezugs-Beat');
  assert.equal(p.labels.after, 'Die Frist ist um');
  // Bezugs-Beat in einer anderen Zelle → Fehler.
  const wrong = await call('propose_beat', { act_id: krise.id, thread_id: stefan.id, after_beat_ref: first.ref, titel: 'X', begruendung: 'b' }, ctx);
  assert.equal(wrong.errorKey, 'chat.toolError.proposalWrongCell');
});

test('neuer Beat ohne Strangangabe in einem Buch mit Strängen → Fehler mit den Strängen; ohne_strang geht', async () => {
  const ctx = mkCtx();
  const bad = await call('propose_beat', { act_id: amok.id, at_start: true, titel: 'Klage', begruendung: 'b' }, ctx);
  assert.match(bad.error, /in welchen Strang/);
  assert.match(bad.error, /Stefan \(thread_id/);
  const ok = await call('propose_beat', { act_id: amok.id, ohne_strang: true, titel: 'Waffendebatte', begruendung: 'b' }, ctx);
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ctx.proposals[0].thread_id, null);
  assert.ok((await call('propose_beat', { act_id: amok.id, ohne_strang: true, thread_id: stefan.id, titel: 'X', begruendung: 'b' }, ctx)).error);
  // Hinter einem Beat eines Strangs: der Strang gilt.
  const after = await call('propose_beat', { act_id: amok.id, after_beat_id: hose.id, titel: 'Y', begruendung: 'b' }, ctx);
  assert.equal(after.ok, true, after.error);
  assert.equal(ctx.proposals.at(-1).thread_id, stefan.id);
});

test('klassischer Pfad: ohne Strangangabe bleibt «ohne Strang» der Rückfall (keine Korrektur-Runde)', async () => {
  const ctx = mkCtx();
  const { proposals, rejected } = await collectClassicProposals([
    { werkzeug: 'propose_beat', act_id: amok.id, titel: 'Klage', begruendung: 'b' },
  ], ctx, null);
  assert.equal(rejected, 0);
  assert.equal(proposals[0].thread_id, null);
});

test('verzählter Bezug: Fehlermeldung nennt die passenden Nummern samt Titel', async () => {
  const ctx = mkCtx();
  await call('propose_beat', { act_id: amok.id, thread_id: stefan.id, titel: 'Entlassung aus der Dienstpflicht', begruendung: 'b' }, ctx); // 1
  await call('propose_beat', { beat_id: hose.id, zeit: '2004', begruendung: 'b' }, ctx);                                                   // 2
  await call('propose_beat', { act_id: amok.id, thread_id: stefan.id, titel: 'Waffendebatte', begruendung: 'b' }, ctx);              // 3
  const bad = await call('propose_beat_relation', { from_beat_ref: 2, to_beat_id: trennung.id, typ: 'spiegelt', begruendung: 'b' }, ctx);
  assert.match(bad.error, /Nr\. 2 ist beat_update/);
  assert.match(bad.error, /1 «Entlassung aus der Dienstpflicht», 3 «Waffendebatte»/);
});

test('propose_idee: am Abschnitt, am Kapitel, am Buch; fremder Abschnitt und Dublette', async () => {
  const ctx = mkCtx();
  const a = await call('propose_idee', { content: 'Rostock-Lichtenhagen war im August 1992, nicht im Frühling', page_id: PAGE_ID, begruendung: 'b' }, ctx);
  assert.equal(a.ok, true, a.error);
  const b = await call('propose_idee', { content: 'Scheidungsfrist 2004 prüfen', chapter_id: CHAPTER_ID, begruendung: 'b' }, ctx);
  assert.equal(b.ok, true, b.error);
  const c = await call('propose_idee', { content: 'Armee XXI: Waffenübernahme prüfen', begruendung: 'b' }, ctx);
  assert.equal(c.ok, true, c.error);
  assert.deepEqual(ctx.proposals.map(p => [p.type, p.fields.page_id ?? null, p.fields.chapter_id ?? null]), [
    ['idee_create', PAGE_ID, null], ['idee_create', null, CHAPTER_ID], ['idee_create', null, null],
  ]);
  assert.equal(ctx.proposals[0].labels.anchor, 'Das Vereinsleben');
  assert.deepEqual(ctx.proposals[2].labels, {});
  assert.equal((await call('propose_idee', { content: 'X', page_id: 1, begruendung: 'b' }, ctx)).errorKey, 'chat.toolError.proposalNotInBook');
  const dup = await call('propose_idee', { content: 'scheidungsfrist 2004 prüfen', chapter_id: CHAPTER_ID, begruendung: 'b' }, ctx);
  assert.equal(dup.ref, b.ref);
  assert.equal(ctx.proposals.length, 3);
});

test('propose_idee: höchstens 5 neue Ideen pro Antwort', async () => {
  const ctx = mkCtx();
  for (let i = 0; i < 5; i++) assert.equal((await call('propose_idee', { content: `Punkt ${i}`, begruendung: 'b' }, ctx)).ok, true);
  assert.match((await call('propose_idee', { content: 'Punkt 6', begruendung: 'b' }, ctx)).error, /Höchstens 5/);
});

test('Gedächtnis: offener Vorschlag am verworfenen Bezug entfällt (auch über eine Kette)', () => {
  const now = new Date().toISOString();
  const sid = db.prepare(
    `INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'plot', ?, ?, ?)`
  ).run(BOOK, USER, now, now).lastInsertRowid;
  const proposals = [
    { type: 'beat_create', fields: { titel: 'Armeewaffe' }, ref: 1, status: 'discarded' },
    { type: 'relation_create', from_beat_ref: 1, to_beat_id: hose.id, typ: 'bereitet-vor', labels: { from: 'Armeewaffe', to: 'Tat' }, ref: 2 },
    { type: 'beat_create', fields: { titel: 'Frist' }, ref: 3, applied_at: now, applied_id: 999999 },
    { type: 'beat_create', fields: { titel: 'Hinter Waffe' }, after_beat_ref: 1, ref: 4 },
  ];
  db.prepare(
    `INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)`
  ).run(sid, JSON.stringify({ proposals }), now);
  const mem = sessionPlotProposalMemory(sid);
  assert.deepEqual(mem.map(m => m.state), ['discarded', 'obsolete', 'applied', 'open'],
    'Positions-Bezug (after_beat_ref) lässt den Vorschlag gelten — er landet am Ende');
});
