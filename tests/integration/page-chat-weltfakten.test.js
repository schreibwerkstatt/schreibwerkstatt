'use strict';
// Integration: Welt-Fakten im Abschnitts-Chat (runChatJob, KI-Call gestubbt) tragen
// Fundstelle und Stand. Ein Fakt, seit dessen Erhebung ein anderer Abschnitt geändert
// wurde, heisst «älterer Stand» — ein dort erzählter Wechsel ist kein Widerspruch.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { bootstrap } = require('./_helpers/setup');

const OWNER = 'pcwelt-owner@test.dev';
const BOOK = 9641;
const [QUELLE, WECHSEL, HIER] = [964101, 964102, 964103];
const ALT = '2020-01-01T00:00:00.000Z';

let ctx; let db;
const calls = [];

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  const realAi = require('../../lib/ai');
  require.cache[require.resolve(path.resolve(__dirname, '../../lib/ai.js'))].exports = {
    ...realAi,
    resolveProvider: () => 'claude',
    callAIChat: async (messages, system) => {
      calls.push(system.map(b => b.text).join('\n'));
      return { text: JSON.stringify({ antwort: 'ok', vorschlaege: [] }), truncated: false, tokensIn: 1, tokensOut: 1, provider: 'claude', model: 'm', genDurationMs: 1 };
    },
  };
  const appUsers = require('../../db/app-users');
  if (!appUsers.getUser(OWNER)) appUsers.createUser({ email: OWNER });
  const page = (id, name, position) => ({ id, book_id: BOOK, name, chapter_id: 96411, position, updated_at: ALT });
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Autobuch' }],
    chapters: [{ id: 96411, book_id: BOOK, name: 'K1', position: 1 }],
    pages: [page(QUELLE, 'Anfang', 1), page(WECHSEL, 'Wechsel', 2), page(HIER, 'Ende', 3)],
    pageBodies: { [QUELLE]: '<p>Ein Fiesta.</p>', [WECHSEL]: '<p>Neu.</p>', [HIER]: '<p>Das Auto, ein Focus, stand da.</p>' },
  });
  require('../../db/book-access').grantAccess(BOOK, OWNER, 'editor', OWNER);
  require('../../db/schema').saveFaktenToDb(BOOK, [{ kapitel: 'K1', fakten: [
    { kategorie: 'objekt', subjekt: 'Auto', fakt: 'Stefan fährt einen Fiesta', seite: 'Anfang' },
  ] }], OWNER);
});
test.after(() => ctx.cleanup());

async function ask() {
  const now = new Date().toISOString();
  const sid = db.prepare(
    "INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, created_at, last_message_at) VALUES (?, ?, 'page', ?, 'T', ?, ?)",
  ).run(BOOK, HIER, OWNER, now, now).lastInsertRowid;
  const uid = db.prepare("INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Stimmt das?', ?)")
    .run(sid, now).lastInsertRowid;
  const { createJob } = require('../../routes/jobs/shared');
  const { runChatJob } = require('../../routes/jobs/chat/page-chat');
  const jobId = createJob('chat', BOOK, OWNER, 'job.label.chat', null, sid);
  await runChatJob(jobId, sid, uid, 'Stimmt das?', OWNER);
  return calls.at(-1);
}

test('Fundstelle immer, «älterer Stand» samt Hinweis erst nach Änderung eines anderen Abschnitts', async () => {
  const frisch = await ask();
  assert.ok(frisch.includes('- Auto: Stefan fährt einen Fiesta [aus «Anfang», früher im Buch]'));
  assert.ok(!frisch.includes('älterer Stand'));

  // Der offene Abschnitt selbst zählt nicht: er steht vollständig im Prompt.
  const set = db.prepare("UPDATE pages SET updated_at = '2999-01-01T00:00:00.000Z' WHERE page_id = ?");
  set.run(HIER);
  assert.ok(!(await ask()).includes('älterer Stand'));

  set.run(WECHSEL);
  const alt = await ask();
  assert.ok(alt.includes('- Auto: Stefan fährt einen Fiesta [aus «Anfang», früher im Buch; älterer Stand]'));
  assert.ok(alt.includes('kein Widerspruch'));
});
