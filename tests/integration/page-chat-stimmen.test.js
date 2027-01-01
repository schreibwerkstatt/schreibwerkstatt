'use strict';
// Integration: der Abschnitts-Chat (runChatJob, KI-Call gestubbt) bekommt zur erfassten
// Sprechweise einer Figur die Häufigkeit ihrer typischen Wörter und echte Sätze aus
// anderen Abschnitten; gerade Anführungszeichen stehen im Prompt im Stil des Buchs.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { bootstrap } = require('./_helpers/setup');

const OWNER = 'pcstimme-owner@test.dev';
const BOOK = 9642;
const [FRUEHER, HIER] = [964201, 964202];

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
  const bodies = {
    [FRUEHER]: '<p>«Alsdann, packen wir die Kiste», brummte Tom.</p>',
    [HIER]: '<p>"Komm jetzt endlich rein", sagte Tom.</p>',
  };
  const page = (id, name, position) => ({ id, book_id: BOOK, name, chapter_id: 96421, position, updated_at: '2020-01-01T00:00:00.000Z' });
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Stimmenbuch' }],
    chapters: [{ id: 96421, book_id: BOOK, name: 'K1', position: 1 }],
    pages: [page(FRUEHER, 'Anfang', 1), page(HIER, 'Ende', 2)],
    pageBodies: bodies,
  });
  require('../../db/book-access').grantAccess(BOOK, OWNER, 'editor', OWNER);
  const fid = db.prepare("INSERT INTO figures (book_id, fig_id, name, stimme, user_email, updated_at) VALUES (?, 'fig_1', 'Tom', 'Altmodisch: «Alsdann», «Mitnichten».', ?, '2020-01-01T00:00:00.000Z')")
    .run(BOOK, OWNER).lastInsertRowid;
  const mention = db.prepare('INSERT OR REPLACE INTO page_figure_mentions (page_id, figure_id, count) VALUES (?, ?, 1)');
  mention.run(FRUEHER, fid);
  mention.run(HIER, fid);
  const search = require('../../lib/search');
  for (const id of [FRUEHER, HIER]) search.upsertPage(id);
});
test.after(() => ctx.cleanup());

test('Stimmen-Block und Anführungszeichen im Prompt', async () => {
  const now = new Date().toISOString();
  const sid = db.prepare(
    "INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, created_at, last_message_at) VALUES (?, ?, 'page', ?, 'T', ?, ?)",
  ).run(BOOK, HIER, OWNER, now, now).lastInsertRowid;
  const uid = db.prepare("INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Mehr nach Tom?', ?)")
    .run(sid, now).lastInsertRowid;
  const { createJob } = require('../../routes/jobs/shared');
  const { runChatJob } = require('../../routes/jobs/chat/page-chat');
  await runChatJob(createJob('chat', BOOK, OWNER, 'job.label.chat', null, sid), sid, uid, 'Mehr nach Tom?', OWNER);
  const prompt = calls.at(-1);
  assert.ok(prompt.includes('=== STIMMEN AUS DEM BUCH'));
  assert.ok(prompt.includes('«Alsdann» in 1 von 2 Abschnitten'));
  assert.ok(!prompt.includes('«Mitnichten» in'), 'ohne Treffer keine Zahl');
  assert.ok(prompt.includes('Sagt im Buch: «Alsdann, packen wir die Kiste»'));
  assert.ok(!prompt.includes('Sagt im Buch: «Komm jetzt'), 'aktueller Abschnitt ist kein Beleg');
  assert.ok(prompt.includes('«Komm jetzt endlich rein», sagte Tom.'));
});
