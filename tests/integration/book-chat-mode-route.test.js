'use strict';
// Integration: POST /jobs/book-chat `mode` («Nochmals mit ganzem Buch»).
//   - `mode: 'full'` landet als context_info.book_chat_mode an der Frage; der Job
//     liest es von dort (_requestedMode).
//   - ein unbekannter Modus ist ein 400, bevor die Nachricht gespeichert wird.
// Der Job selbst ist hier gestubbt (require.cache) — geprüft wird der Weg bis zum
// Job, nicht der KI-Call.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'bcmode-owner@test.dev';
const BOOK = 9621;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx; let db; let srv; let sid;
const runs = [];
let hold; // Promise: der Lauf bleibt offen, bis der Test ihn beendet

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  // Job-Stub VOR dem Router laden: der Router destrukturiert beim require.
  const real = require('../../routes/jobs/chat/book-chat');
  const modPath = path.resolve(__dirname, '../../routes/jobs/chat/book-chat.js');
  require.cache[modPath].exports = {
    ...real,
    runBookChatJobDispatch: (jobId, sessionId, userMsgId) => { runs.push({ jobId, sessionId, userMsgId }); return hold; },
  };
  delete require.cache[require.resolve('../../routes/jobs/chat')];
  const { chatRouter } = require('../../routes/jobs/chat');

  const appUsers = require('../../db/app-users');
  if (!appUsers.getUser(OWNER)) appUsers.createUser({ email: OWNER });
  seedBook({ id: BOOK, name: 'Modusbuch', user: OWNER, now: NOW });
  sid = db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'book', ?, ?, ?)",
  ).run(BOOK, OWNER, NOW, NOW).lastInsertRowid;

  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/jobs', chatRouter);
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

const post = (body) => srv.api('POST', '/jobs/book-chat', body);
const msgCount = () => db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?').get(sid).n;

test('unbekannter Modus → 400, keine Nachricht gespeichert', async () => {
  const before = msgCount();
  const r = await post({ session_id: sid, message: 'Wer ist Anna?', mode: 'turbo' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'BOOK_CHAT_MODE_INVALID');
  assert.equal(msgCount(), before);
});

test("mode 'full' steht an der Frage und erreicht den Job", async () => {
  const r = await post({ session_id: sid, message: 'Wer ist Anna?', mode: 'full' });
  assert.equal(r.status, 200);
  await new Promise((res) => setImmediate(res));
  const run = runs.at(-1);
  assert.ok(run, 'Job wurde gestartet');
  const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(run.userMsgId);
  assert.deepEqual(JSON.parse(row.context_info), { book_chat_mode: 'full' });
  const { _requestedMode } = require('../../routes/jobs/chat/book-chat');
  assert.equal(_requestedMode(run.userMsgId), 'full');
});

test('ohne Modus: keine context_info, normaler Lauf', async () => {
  // Der gestubbte Job der vorigen Frage endet nie — eigene Session, sonst 409.
  const sid2 = db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'book', ?, ?, ?)",
  ).run(BOOK, OWNER, NOW, NOW).lastInsertRowid;
  const r = await post({ session_id: sid2, message: 'Und Tom?' });
  assert.equal(r.status, 200);
  await new Promise((res) => setImmediate(res));
  const run = runs.at(-1);
  const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(run.userMsgId);
  assert.equal(row.context_info, null);
  const { _requestedMode } = require('../../routes/jobs/chat/book-chat');
  assert.equal(_requestedMode(run.userMsgId), null);
});

test('`supersedes`: Antwort dieser Session landet an der Frage, fremde ID fällt still weg', async () => {
  const mk = () => db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'book', ?, ?, ?)",
  ).run(BOOK, OWNER, NOW, NOW).lastInsertRowid;
  const sidA = mk();
  const sidB = mk();
  const ins = (s, role) => db.prepare('INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)')
    .run(s, role, 'x', NOW).lastInsertRowid;
  ins(sidA, 'user');
  const answer = ins(sidA, 'assistant');
  const foreign = ins(sidB, 'assistant');

  let r = await post({ session_id: sidA, message: 'Nochmal', supersedes: answer, mode: 'full' });
  assert.equal(r.status, 200);
  await new Promise((res) => setImmediate(res));
  let row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(runs.at(-1).userMsgId);
  assert.deepEqual(JSON.parse(row.context_info), { book_chat_mode: 'full', supersedes: answer });

  r = await post({ session_id: sidB, message: 'Fremd', supersedes: answer });
  assert.equal(r.status, 200);
  await new Promise((res) => setImmediate(res));
  row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(runs.at(-1).userMsgId);
  assert.equal(row.context_info, null, 'Antwort einer anderen Session wird nicht abgelöst');
  assert.ok(foreign);
});

test('Nachtrag in den laufenden Lauf mit ganzem Buch behält den Modus; sonst nicht', async () => {
  const { failJob } = require('../../routes/jobs/shared');
  const { _requestedMode } = require('../../routes/jobs/chat/book-chat');
  for (const mode of ['full', undefined]) {
    const s = db.prepare(
      "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'book', ?, ?, ?)",
    ).run(BOOK, OWNER, NOW, NOW).lastInsertRowid;
    let release;
    hold = new Promise((res) => { release = res; });
    const a = await post({ session_id: s, message: 'Wer ist Anna?', mode });
    await new Promise((res) => setImmediate(res));
    hold = undefined;
    // Der gestubbte Lauf endet nicht von selbst: wie der echte auf den Abbruch reagieren.
    setTimeout(() => {
      failJob(a.json.jobId, Object.assign(new Error('Abbruch'), { name: 'AbortError' }));
      release();
    }, 100);
    const vorher = runs.length;
    const r = await post({ session_id: s, message: 'Und ihre Mutter?', nachtrag: true });
    assert.equal(r.status, 200);
    for (let i = 0; i < 100 && runs.length === vorher; i++) await new Promise((res) => setTimeout(res, 10));
    assert.equal(runs.length, vorher + 1);
    assert.equal(_requestedMode(runs.at(-1).userMsgId), mode ?? null);
  }
});
