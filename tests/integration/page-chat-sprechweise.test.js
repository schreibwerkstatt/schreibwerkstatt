'use strict';
// Integration: die Sprechweise aus dem Figurenkatalog (figures.stimme) erreicht den
// Abschnitts-Chat (runChatJob) und das Abschnitts-Lektorat (runCheckJob), KI-Call
// gestubbt; eine ausgemusterte Figur («nicht mehr im Text») nicht.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { bootstrap, waitForJob } = require('./_helpers/setup');

const OWNER = 'pcstimme-owner@test.dev';
const BOOK = 9643;
const [QUELLE, WECHSEL, HIER] = [964301, 964302, 964303];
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
  const page = (id, name, position) => ({ id, book_id: BOOK, name, chapter_id: 96431, position, updated_at: ALT });
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Autobuch' }],
    chapters: [{ id: 96431, book_id: BOOK, name: 'K1', position: 1 }],
    pages: [page(QUELLE, 'Anfang', 1), page(WECHSEL, 'Wechsel', 2), page(HIER, 'Ende', 3)],
    pageBodies: { [QUELLE]: '<p>Anfang.</p>', [WECHSEL]: '<p>Neu.</p>', [HIER]: '<p>«Hm…», antwortete Robert. Frieda schwieg.</p>' },
  });
  require('../../db/book-access').grantAccess(BOOK, OWNER, 'editor', OWNER);
  const ins = db.prepare('INSERT INTO figures (book_id, fig_id, name, stimme, stale, updated_at, user_email) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ins.run(BOOK, 'f1', 'Robert', 'Gewandt und schlagfertig.', 0, ALT, OWNER);
  ins.run(BOOK, 'f2', 'Frieda', 'Ausgemusterte Stimme.', 1, ALT, OWNER);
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

test('Abschnitts-Chat: Sprechweise der Figur im Abschnitt steht im Prompt', async () => {
  const prompt = await ask();
  assert.ok(prompt.includes('- Robert: Gewandt und schlagfertig.'));
  assert.ok(!prompt.includes('Ausgemusterte Stimme'));
});

test('Abschnitts-Lektorat: dieselbe Sprechweise samt Regelblock', async () => {
  ctx.mockAi.reset();
  ctx.mockAi.on((e) => e.schemaKeys.includes('fehler'), { fehler: [], szenen: [], stilanalyse: 'ok', fazit: 'ok' });
  const id = ctx.shared.createJob('check', BOOK, OWNER, 'job.label.checkPage', null, HIER);
  ctx.shared.enqueueJob(id, () => ctx.lektorat.runCheckJob(id, HIER, BOOK, OWNER));
  const job = await waitForJob(ctx.shared, id);
  assert.equal(job.status, 'done', job.error || '');
  const prompts = ctx.mockAi.log.map(e => JSON.stringify(e)).join('\n');
  assert.ok(prompts.includes('- Robert: Gewandt und schlagfertig.'));
  assert.ok(prompts.includes('Soziolekt-Regeln'));
  assert.ok(!prompts.includes('Ausgemusterte Stimme'));
});
