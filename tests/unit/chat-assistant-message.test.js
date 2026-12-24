'use strict';
// insertAssistantMessage (db/chat-sessions.js): der eine Speicherweg der Antwort
// aller fünf Chats — Spalten, NULL-Regeln, Session-Zeitstempel, Ledger-Zeile, und
// Nachricht + Zeitstempel atomar.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('chat-assistant-message');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { insertAssistantMessage, insertBookSession } = require('../../db/chat-sessions');

const BOOK = 7101;
const USER = 'asst@test';
db.prepare(`INSERT INTO app_users (email, created_at) VALUES (?, datetime('now'))`).run(USER);
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'AM', datetime('now'), datetime('now'))`).run(BOOK);

function newSession() {
  return insertBookSession({ bookId: BOOK, kind: 'book', userEmail: USER });
}

test('speichert alle Spalten, setzt last_message_at und schreibt die Ledger-Zeile', () => {
  const sid = newSession();
  const id = insertAssistantMessage(sid, {
    content: 'Antwort', contextInfo: { mode: 'x' }, vorschlaege: [{ original: 'a', ersatz: 'b' }],
    provider: 'claude', model: 'm1', tps: 12.5,
    tokensIn: 100, tokensOut: 20, cacheReadIn: 3, cacheCreationIn: 4, cacheCreation1hIn: 5, webSearches: 2,
  });
  const row = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  assert.equal(row.role, 'assistant');
  assert.equal(row.content, 'Antwort');
  assert.deepEqual(JSON.parse(row.context_info), { mode: 'x' });
  assert.deepEqual(JSON.parse(row.vorschlaege), [{ original: 'a', ersatz: 'b' }]);
  assert.deepEqual(
    [row.tokens_in, row.tokens_out, row.cache_read_in, row.cache_creation_in, row.cache_creation_1h_in, row.web_searches],
    [100, 20, 3, 4, 5, 2]);
  assert.equal(row.provider, 'claude');
  assert.equal(row.model, 'm1');
  assert.equal(row.tps, 12.5);
  const sess = db.prepare('SELECT last_message_at FROM chat_sessions WHERE id = ?').get(sid);
  assert.equal(sess.last_message_at, row.created_at);
  const led = db.prepare('SELECT source, tokens_in, web_searches FROM ai_cost_ledger WHERE source_ref = ?').get(`chatmsg:${id}`);
  assert.deepEqual({ ...led }, { source: 'chat', tokens_in: 100, web_searches: 2 });
});

test('ohne Vorschläge/Kontext/Cache-Angaben: NULL bzw. 0, wie vor dem gemeinsamen Weg', () => {
  const sid = newSession();
  const id = insertAssistantMessage(sid, { content: 'x', provider: 'ollama', model: 'q', tokensIn: 1, tokensOut: 1 });
  const row = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  assert.equal(row.vorschlaege, null);
  assert.equal(row.context_info, null);
  assert.equal(row.tps, null);
  assert.deepEqual([row.cache_read_in, row.cache_creation_in, row.cache_creation_1h_in, row.web_searches], [0, 0, 0, 0]);
});

test('Nachricht und Session-Zeitstempel atomar: scheitert der zweite Schritt, bleibt keine Nachricht stehen', () => {
  const sid = newSession();
  const before = db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?').get(sid).n;
  db.exec(`CREATE TEMP TRIGGER fail_touch BEFORE UPDATE OF last_message_at ON chat_sessions
           BEGIN SELECT RAISE(ABORT, 'touch failed'); END`);
  try {
    assert.throws(() => insertAssistantMessage(sid, { content: 'x', provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1 }), /touch failed/);
  } finally {
    db.exec('DROP TRIGGER fail_touch');
  }
  const after = db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?').get(sid).n;
  assert.equal(after, before);
});
