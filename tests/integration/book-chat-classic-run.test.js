'use strict';
// Integration: klassischer Buch-Chat-Lauf (runBookChatJob) mit gestubbtem KI-Call.
//   - «Ganzes Buch» mit veralteten page_stats: passt der geladene Text nicht, steht
//     fullPossible=false an der Antwort (sonst böte die Karte den Knopf endlos an).
//   - Suchtext aus dem UNGEKÜRZTEN Verlauf: eine Folgefrage findet ihr Subjekt auch,
//     wenn das Budget den Verlauf aus dem Prompt kürzt.
//   - Seiten-Cache: ein während des Lesens überholter Stand wird nicht abgelegt.
//   - Verlauf: eine per `supersedes` abgelöste Runde sieht das Modell nicht mehr.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { bootstrap } = require('./_helpers/setup');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'bcrun-owner@test.dev';
const BOOK = 9631;
const NOW = '2026-01-01T00:00:00.000Z';
const FILLER_PAGES = 40;
const HINNERK = 963199;

let ctx; let db;
const calls = [];
const AI_CFG = { inputBudgetChars: 60000, inputBudgetTokens: 15000, charsPerToken: 4, maxTokensOut: 1000 };

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  // lib/ai stubben, BEVOR die Job-Module es destrukturieren.
  const realAi = require('../../lib/ai');
  const aiPath = path.resolve(__dirname, '../../lib/ai.js');
  require.cache[require.resolve(aiPath)].exports = {
    ...realAi,
    resolveProvider: () => 'claude',
    getContextConfigFor: () => AI_CFG,
    callAIChat: async (messages, system) => {
      calls.push({ messages, system });
      return { text: JSON.stringify({ antwort: 'ok' }), truncated: false, tokensIn: 1, tokensOut: 1, provider: 'claude', model: 'm', genDurationMs: 1 };
    },
  };

  const appUsers = require('../../db/app-users');
  if (!appUsers.getUser(OWNER)) appUsers.createUser({ email: OWNER });
  const pages = [];
  const pageBodies = {};
  for (let i = 1; i <= FILLER_PAGES; i++) {
    const id = 963100 + i;
    pages.push({ id, book_id: BOOK, name: `F${i}`, chapter_id: 96311, position: i, updated_at: NOW });
    pageBodies[id] = `<p>${'Lorem ipsum dolor sit amet. '.repeat(72)}</p>`;
  }
  pages.push({ id: HINNERK, book_id: BOOK, name: 'Hinnerk', chapter_id: 96311, position: FILLER_PAGES + 1, updated_at: NOW });
  pageBodies[HINNERK] = `<p>${'Hinnerk hütet den Leuchtturm. '.repeat(50)}</p>`;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Laufbuch' }],
    chapters: [{ id: 96311, book_id: BOOK, name: 'K1', position: 1 }],
    pages, pageBodies,
  });
  require('../../db/book-access').grantAccess(BOOK, OWNER, 'editor', OWNER);
  // Veraltete Stats: winzig gegenüber dem echten Text.
  const ins = db.prepare('INSERT INTO page_stats (page_id, book_id, words, chars) VALUES (?, ?, ?, ?)');
  for (const p of pages) ins.run(p.id, BOOK, 2, 10);
});
test.after(() => ctx.cleanup());

function newSession() {
  return db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at) VALUES (?, 'book', ?, 'T', ?, ?)",
  ).run(BOOK, OWNER, NOW, NOW).lastInsertRowid;
}
let tick = 0;
function addMsg(sid, role, content, contextInfo = null) {
  tick++;
  const at = `2026-01-01T00:00:${String(tick).padStart(2, '0')}.000Z`;
  return db.prepare('INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(sid, role, content, contextInfo ? JSON.stringify(contextInfo) : null, at).lastInsertRowid;
}
async function run(sid, userMsgId, message) {
  const { createJob } = require('../../routes/jobs/shared');
  const { runBookChatJob } = require('../../routes/jobs/chat/book-chat');
  const jobId = createJob('book-chat', BOOK, OWNER, 'job.label.bookChat', null, sid);
  await runBookChatJob(jobId, sid, userMsgId, message, OWNER);
  const row = db.prepare("SELECT context_info FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1").get(sid);
  assert.ok(row, 'Antwort gespeichert');
  return JSON.parse(row.context_info);
}

test('Ganzes Buch mit veralteten Stats: Überlauf → fullPossible=false', async () => {
  require('../../routes/jobs/chat/shared').bookPageCache.clear();
  const sid = newSession();
  const uid = addMsg(sid, 'user', 'Wer?', { book_chat_mode: 'full' });
  const ci = await run(sid, uid, 'Wer?');
  assert.equal(ci.fullRequested, true);
  assert.equal(ci.fullOverflow, true);
  assert.notEqual(ci.retrievalMode, 'full');
  assert.equal(ci.fullPossible, false, 'gemessener Text passt nicht → kein erneuter Knopf');
});

test('Folgefrage bei gekürztem Verlauf: Suchtext trägt die Vorfrage', async () => {
  const sid = newSession();
  addMsg(sid, 'user', 'Was macht Hinnerk im Turm?');
  addMsg(sid, 'assistant', 'x'.repeat(30000));
  const q = 'Und wie alt ist er geworden?';
  const uid = addMsg(sid, 'user', q);
  const ci = await run(sid, uid, q);
  assert.equal(ci.historyTrimmed > 0, true, 'Budget hat den Verlauf gekürzt');
  assert.deepEqual(ci.pages.map(p => p.id), [HINNERK]);
});

test('Seiten-Cache: Speichern während des Lesens → überholter Stand wird nicht abgelegt', async () => {
  const { bookPageCache, bookPageCacheGeneration, storeBookPageCache } = require('../../routes/jobs/chat/shared');
  const contentStore = require('../../lib/content-store');
  bookPageCache.clear();
  const key = `${BOOK}:${OWNER}`;
  const gen = bookPageCacheGeneration(BOOK);
  await contentStore.savePage(963101, { html: '<p>Neu.</p>' }, null);
  assert.equal(storeBookPageCache(key, BOOK, [{ text: 'alt' }], gen), false);
  assert.equal(bookPageCache.has(key), false);
  assert.equal(storeBookPageCache(key, BOOK, [{ text: 'neu' }], bookPageCacheGeneration(BOOK)), true);
  bookPageCache.clear();
});

test('Verlauf: per `supersedes` abgelöste Runde fehlt im Modell-Verlauf', () => {
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat');
  const sid = newSession();
  addMsg(sid, 'user', 'Frage null');
  addMsg(sid, 'assistant', 'Antwort null');
  addMsg(sid, 'user', 'Frage eins');
  const capped = addMsg(sid, 'assistant', 'Gekappte Antwort');
  addMsg(sid, 'user', 'Frage eins', { supersedes: capped });
  const h = buildAgenticHistory(sid);
  assert.deepEqual(h.map(m => [m.role, m.content]), [
    ['user', 'Frage null'], ['assistant', 'Antwort null'], ['user', 'Frage eins'],
  ]);
});
