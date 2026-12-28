'use strict';
// Integration: POST /jobs/chat `mode` («Logik prüfen»/«Folgen prüfen»). Der Modus
// steht als context_info.page_chat_mode an der Frage und überlebt «Erneut fragen»;
// unbekannter Modus bzw. Provider ohne Werkzeuge → Fehler, bevor die Nachricht
// gespeichert wird. Der Job ist gestubbt.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'pcmode-owner@test.dev';
const BOOK = 9631;
const PAGE = 96311;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx; let db; let srv;
let tools = true;
const runs = [];
let hold; // Promise: der Lauf bleibt offen, bis der Test ihn beendet

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  // Stubs VOR dem Router: beide Seiten destrukturieren beim require.
  const ai = require('../../lib/ai');
  ai.providerSupportsTools = () => tools;
  const modPath = path.resolve(__dirname, '../../routes/jobs/chat/page-chat-mode.js');
  delete require.cache[modPath];
  const real = require(modPath);
  require.cache[modPath].exports = {
    ...real, runPageChatJobDispatch: (jobId, sessionId, userMsgId) => { runs.push({ userMsgId, mode: real.requestedPageChatMode(userMsgId) }); return hold; },
  };
  delete require.cache[require.resolve('../../routes/jobs/chat')];
  const { chatRouter } = require('../../routes/jobs/chat');
  const appUsers = require('../../db/app-users');
  if (!appUsers.getUser(OWNER)) appUsers.createUser({ email: OWNER });
  seedBook({ id: BOOK, name: 'Modusbuch', user: OWNER, now: NOW });
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'S', '<p>Text.</p>', ?)").run(PAGE, BOOK, NOW);
  srv = await startApp({ user: OWNER, mount: (app) => { app.use('/jobs', chatRouter); } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

const session = () => db.prepare(
  "INSERT INTO chat_sessions (book_id, page_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, 'page', ?, ?, ?)",
).run(BOOK, PAGE, OWNER, NOW, NOW).lastInsertRowid;
const count = (sid) => db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?').get(sid).n;
const post = (body) => srv.api('POST', '/jobs/chat', { message: 'Prüf die Logik.', ...body });
const tick = () => new Promise((r) => setImmediate(r));

test('unbekannter Modus → 400, ohne Werkzeuge → 422; keine Nachricht gespeichert', async () => {
  const sid = session();
  let r = await post({ session_id: sid, mode: 'turbo' });
  assert.deepEqual([r.status, r.json.error_code], [400, 'PAGE_CHAT_MODE_INVALID']);
  tools = false;
  try {
    r = await post({ session_id: sid, mode: 'logik' });
    assert.deepEqual([r.status, r.json.error_code], [422, 'PAGE_CHAT_MODE_UNAVAILABLE']);
  } finally { tools = true; }
  assert.equal(count(sid), 0);
});

test('Modus steht an der Frage und erreicht den Job; ohne Modus bleibt es klassisch', async () => {
  for (const mode of ['logik', 'folgen', undefined]) {
    const r = await post({ session_id: session(), mode });
    assert.equal(r.status, 200);
    await tick();
    assert.equal(runs.at(-1).mode, mode ?? null);
  }
});

test('«Erneut fragen» behält den Modus der offenen Frage', async () => {
  const sid = session();
  const offen = db.prepare("INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'user', 'x', ?, ?)")
    .run(sid, JSON.stringify({ page_chat_mode: 'folgen' }), NOW).lastInsertRowid;
  const r = await post({ session_id: sid, retry_of: offen });
  assert.equal(r.status, 200);
  await tick();
  assert.equal(runs.at(-1).mode, 'folgen');
  assert.equal(count(sid), 1);
});

test('Nachtrag während der Prüfung behält ihren Modus; ohne laufende Prüfung bleibt er klassisch', async () => {
  const { failJob } = require('../../routes/jobs/shared');
  for (const mode of ['logik', undefined]) {
    const sid = session();
    let release;
    hold = new Promise((res) => { release = res; });
    const a = await post({ session_id: sid, mode });
    await tick();
    hold = undefined;
    // Der gestubbte Lauf endet nicht von selbst: wie der echte auf den Abbruch reagieren.
    setTimeout(() => {
      failJob(a.json.jobId, Object.assign(new Error('Abbruch'), { name: 'AbortError' }));
      release();
    }, 100);
    const vorher = runs.length;
    const r = await post({ session_id: sid, message: 'Achte auf das Alter.', nachtrag: true });
    assert.equal(r.status, 200);
    for (let i = 0; i < 100 && runs.length === vorher; i++) await new Promise((res) => setTimeout(res, 10));
    assert.equal(runs.length, vorher + 1);
    assert.equal(runs.at(-1).mode, mode ?? null);
    const ci = JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(runs.at(-1).userMsgId).context_info);
    assert.equal(ci.nachtrag, true);
  }
});
