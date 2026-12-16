'use strict';
// Integration: Plot-Chat-Routen.
//  - POST /chat/session/plot + GET /chat/sessions/plot/:book_id (editor+)
//  - POST /jobs/plot-chat: Lektor → 403, Session anderer Art → 404 (beides vor
//    dem Speichern der Frage). Der Erfolgsfall startet einen echten KI-Job und
//    wird hier bewusst nicht gefahren (Job beider Pfade mit gemocktem Provider:
//    tests/unit/plot-chat-job.test.js).
//  - PATCH /plot/chat-proposal: Status übernommen/verworfen/wieder offen,
//    Besitz über die Session, nur kind='plot'.
//  - Ideen-Vorschläge des Plot-Chats (idee_create): Status nur über
//    PATCH /ideen/chat-proposal, die Board-Route weist sie ab und umgekehrt.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'autor@test.dev';
const LEKTOR = 'lektor@test.dev';
const OTHER = 'fremd@test.dev';
const BOOK = 9511;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx; let db; let srv; let appSettings;
let plotSessionId; let researchSessionId; let msgId; let researchMsgId;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  appSettings = require('../../lib/app-settings');
  const appUsers = require('../../db/app-users');
  for (const email of [OWNER, LEKTOR, OTHER]) {
    if (!db.prepare('SELECT 1 FROM app_users WHERE email = ?').get(email)) appUsers.createUser({ email, displayName: email });
  }
  seedBook({ id: BOOK, user: OWNER, role: 'editor', now: NOW });
  const access = require('../../db/book-access');
  access.grantAccess(BOOK, LEKTOR, 'lektor', OWNER);
  access.grantAccess(BOOK, OTHER, 'editor', OWNER);
  const mkSession = (kind) => db.prepare(
    'INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, ?, ?, ?)'
  ).run(BOOK, kind, OWNER, NOW, NOW).lastInsertRowid;
  plotSessionId = mkSession('plot');
  researchSessionId = mkSession('research');
  const proposals = [
    { type: 'beat_create', ref: 1, act_id: 1, thread_id: null, fields: { titel: 'A' } },
    { type: 'act_create', ref: 2, name: 'B', thread_id: null },
  ];
  const mkMsg = (sid) => db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(sid, JSON.stringify({ mode: 'plot', proposals }), NOW).lastInsertRowid;
  msgId = mkMsg(plotSessionId);
  researchMsgId = mkMsg(researchSessionId);

  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/jobs', require('../../routes/jobs/chat').chatRouter);
    app.use('/chat', require('../../routes/chat'));
    app.use('/plot', require('../../routes/plot'));
    app.use('/ideen', require('../../routes/ideen'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

const userMsgCount = (sid) => db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ? AND role = 'user'").get(sid).n;
const proposalsOf = (id) => JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(id).context_info).proposals;

test('Session anlegen + auflisten (kind=plot), Lektor darf nicht', async () => {
  const created = await srv.api('POST', '/chat/session/plot', { book_id: BOOK });
  assert.equal(created.status, 200);
  assert.equal(db.prepare('SELECT kind FROM chat_sessions WHERE id = ?').get(created.json.id).kind, 'plot');
  const list = await srv.api('GET', `/chat/sessions/plot/${BOOK}`);
  assert.equal(list.status, 200);
  assert.ok(list.json.some(s => s.id === plotSessionId), 'Session mit Nachrichten erscheint');
  assert.ok(!list.json.some(s => s.id === researchSessionId), 'keine Session anderer Art');
  const denied = await srv.api('POST', '/chat/session/plot', { book_id: BOOK }, { as: LEKTOR });
  assert.equal(denied.status, 403);
});

test('POST /jobs/plot-chat: Lektor → 403, keine verwaiste Frage', async () => {
  const sid = db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'plot', ?, ?, ?)"
  ).run(BOOK, LEKTOR, NOW, NOW).lastInsertRowid;
  const r = await srv.api('POST', '/jobs/plot-chat', { session_id: sid, message: 'Drei Beats für Akt 2?' }, { as: LEKTOR });
  assert.equal(r.status, 403);
  assert.equal(userMsgCount(sid), 0);
});

test('POST /jobs/plot-chat: Session anderer Art → 404', async () => {
  const r = await srv.api('POST', '/jobs/plot-chat', { session_id: researchSessionId, message: 'x' });
  assert.equal(r.status, 404);
  assert.equal(userMsgCount(researchSessionId), 0);
});

test('PATCH /plot/chat-proposal: übernommen → applied_at + applied_id', async () => {
  const r = await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: 0, action: 'applied', applied_id: 42 });
  assert.equal(r.status, 200);
  assert.equal(r.json.proposal.applied_id, 42);
  const p = proposalsOf(msgId)[0];
  assert.ok(p.applied_at);
  assert.equal(p.applied_id, 42);
  assert.equal(p.fields.titel, 'A', 'Vorschlags-Inhalt bleibt erhalten');
  // Verwerfen eines übernommenen Vorschlags → 409
  const d = await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: 0, action: 'discarded' });
  assert.equal(d.status, 409);
  assert.equal(d.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
});

test('PATCH /plot/chat-proposal: verwerfen + wieder öffnen, anderer Index unberührt', async () => {
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: 1, action: 'discarded' })).status, 200);
  assert.equal(proposalsOf(msgId)[1].status, 'discarded');
  assert.ok(proposalsOf(msgId)[0].applied_at, 'Index 0 bleibt übernommen');
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: 1, action: 'reopen' })).status, 200);
  assert.equal(proposalsOf(msgId)[1].status, undefined);
});

test('PATCH /plot/chat-proposal: fremde Session, Recherche-Nachricht, Unsinn → 404/400', async () => {
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: 1, action: 'discarded' }, { as: OTHER })).status, 404);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: researchMsgId, index: 0, action: 'applied' })).status, 404);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: 9, action: 'applied' })).status, 404);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: 0, action: 'kaputt' })).status, 400);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: msgId, index: -1, action: 'applied' })).status, 400);
});

test('PATCH /plot/chat-proposal: zweites «applied» → 409; nach Undo des Angelegten erneut übernehmbar', async () => {
  const plot = require('../../db/plot');
  const act = plot.createAct(BOOK, OWNER, { name: 'Akt' });
  const beat = plot.createBeat(BOOK, act.id, OWNER, { titel: 'Angelegt' });
  const m = db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(plotSessionId, JSON.stringify({ mode: 'plot', proposals: [
    { type: 'beat_create', ref: 1, act_id: act.id, thread_id: null, fields: { titel: 'Angelegt' } },
    { type: 'act_update', ref: 2, act_id: act.id, name: 'Neu', before: { name: 'Akt' } },
  ] }), NOW).lastInsertRowid;
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: beat.id })).status, 200);
  const again = await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: beat.id + 1 });
  assert.equal(again.status, 409);
  assert.equal(again.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
  assert.equal(again.json.proposal.applied_id, beat.id);
  plot.deleteBeat(beat.id);
  const re = await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: 555 });
  assert.equal(re.status, 200);
  assert.equal(proposalsOf(m)[0].applied_id, 555);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 1, action: 'applied', applied_id: act.id })).status, 200);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 1, action: 'applied', applied_id: act.id })).status, 409);
});

test('PATCH /plot/chat-proposal: Beziehung — 409 solange die Kante besteht, nach Löschen erneut übernehmbar', async () => {
  const plot = require('../../db/plot');
  const act = plot.createAct(BOOK, OWNER, { name: 'Akt R' });
  const a = plot.createBeat(BOOK, act.id, OWNER, { titel: 'Setup' });
  const b = plot.createBeat(BOOK, act.id, OWNER, { titel: 'Payoff' });
  const rel = plot.createBeatRelation(BOOK, OWNER, { fromBeatId: a.id, toBeatId: b.id, typ: 'bereitet-vor' });
  const m = db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(plotSessionId, JSON.stringify({ mode: 'plot', proposals: [
    { type: 'relation_create', ref: 1, from_beat_id: a.id, to_beat_id: b.id, typ: 'bereitet-vor' },
  ] }), NOW).lastInsertRowid;
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: rel.id })).status, 200);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: rel.id })).status, 409);
  plot.deleteBeatRelation(rel.id, OWNER);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: 777 })).status, 200);
});

test('PATCH /plot/chat-proposal: claim reserviert vor dem Schreiben; zweiter claim → 409 CLAIMED, force reserviert neu', async () => {
  const m = db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(plotSessionId, JSON.stringify({ mode: 'plot', proposals: [
    { type: 'act_create', ref: 1, name: 'Neu' },
  ] }), NOW).lastInsertRowid;
  const c1 = await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'claim' });
  assert.equal(c1.status, 200);
  assert.ok(proposalsOf(m)[0].claimed_at);
  // Zweiter Tab / verlorener Status: nicht still nochmals schreiben.
  const c2 = await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'claim' });
  assert.equal(c2.status, 409);
  assert.equal(c2.json.error_code, 'PROPOSAL_CLAIMED');
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'claim', force: true })).status, 200);
  // Übernommen: Reservierung weg; ein weiterer claim meldet «schon übernommen».
  const act = require('../../db/plot').createAct(BOOK, OWNER, { name: 'Neu' });
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: act.id })).status, 200);
  assert.equal(proposalsOf(m)[0].claimed_at, undefined);
  const c3 = await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'claim' });
  assert.equal(c3.status, 409);
  assert.equal(c3.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
});

test('PATCH /plot/chat-proposal: unclaim gibt eine Reservierung frei', async () => {
  const m = db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(plotSessionId, JSON.stringify({ mode: 'plot', proposals: [{ type: 'act_create', ref: 1, name: 'Neu' }] }), NOW).lastInsertRowid;
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'claim' })).status, 200);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'unclaim' })).status, 200);
  assert.equal((await srv.api('PATCH', '/plot/chat-proposal', { message_id: m, index: 0, action: 'claim' })).status, 200);
});

test('Plot-Chat-Ideen: Status über PATCH /ideen/chat-proposal, nicht über die Board-Route — und umgekehrt', async () => {
  const proposals = [
    { type: 'beat_create', ref: 1, act_id: 1, thread_id: null, fields: { titel: 'A' } },
    { type: 'idee_create', ref: 2, fields: { content: 'Scheidungsfrist 2004 prüfen' }, labels: {} },
  ];
  const id = db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(plotSessionId, JSON.stringify({ mode: 'plot', proposals }), NOW).lastInsertRowid;
  const viaPlot = await srv.api('PATCH', '/plot/chat-proposal', { message_id: id, index: 1, action: 'discarded' });
  assert.equal(viaPlot.status, 404);
  const boardViaIdeen = await srv.api('PATCH', '/ideen/chat-proposal', { message_id: id, index: 0, action: 'discarded' });
  assert.equal(boardViaIdeen.status, 404);
  const ok = await srv.api('PATCH', '/ideen/chat-proposal', { message_id: id, index: 1, action: 'applied', applied_id: 4711 });
  assert.equal(ok.status, 200);
  const after = proposalsOf(id);
  assert.equal(after[1].applied_id, 4711);
  assert.equal(after[0].applied_at, undefined);
});
