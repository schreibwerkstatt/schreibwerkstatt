// Vorschlags-Chats (Plot, Ideen): Neu-Vorschläge, die der User in einem FRÜHEREN
// Gespräch zum selben Buch verworfen hat, stehen im Vorspann der Frage. Wer je
// Thema ein neues Gespräch beginnt, bekäme sie sonst wieder vorgeschlagen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('proposal-memory-earlier');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const { plotChatContext } = require('../../routes/jobs/plot-chat');
const { ideenChatContext } = require('../../routes/jobs/ideen-chat');

const USER = 'earlier@example.com';
const OTHER = 'other@example.com';
const BOOK = 81201;
const BOOK2 = 81202;
const now = new Date().toISOString();
for (const email of [USER, OTHER]) appUsers.createUser({ email });
for (const id of [BOOK, BOOK2]) db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, `B${id}`, now, now);

function session(kind, proposals, { book = BOOK, user = USER } = {}) {
  const id = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at) VALUES (?, ?, ?, 'T', ?, ?)`)
    .run(book, kind, user, now, now).lastInsertRowid;
  if (proposals.length) {
    db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)`)
      .run(id, JSON.stringify({ proposals }), now);
  }
  return { id, book_id: book };
}
const beat = (titel, extra = {}) => ({ type: 'beat_create', fields: { titel }, ...extra });
const idee = (content, extra = {}) => ({ type: 'idee_create', fields: { content }, ...extra });
const DISC = { status: 'discarded' };

test('Plot-Chat: verworfene neue Beats früherer Gespräche, sonst nichts', async () => {
  session('plot', [
    beat('Sturmgewehr bleibt', DISC), beat('Offener Beat'), beat('Übernommener Beat', { applied_at: now, applied_id: 1 }),
    { type: 'beat_update', beat_id: 1, fields: { titel: 'Alte Änderung' }, ...DISC },
    beat('Doch genommen', DISC),
  ]);
  session('plot', [beat('Sturmgewehr bleibt', DISC), beat('Doch genommen', { applied_at: now, applied_id: 2 })]);
  session('plot', [beat('Fremder User', DISC)], { user: OTHER });
  session('plot', [beat('Fremdes Buch', DISC)], { book: BOOK2 });
  session('ideen', [idee('Aus dem Ideen-Chat', DISC)]);
  const cur = session('plot', [beat('Hier verworfen', DISC)]);

  const mem = (await plotChatContext(cur, USER)).proposalMemory;
  const [here, earlier] = mem.split('IN FRÜHEREN GESPRÄCHEN VERWORFEN');
  assert.match(here, /Hier verworfen/);
  assert.ok(earlier, 'Block früherer Gespräche fehlt');
  assert.equal(earlier.match(/Sturmgewehr bleibt/g).length, 1, 'ohne Dubletten');
  for (const no of ['Hier verworfen', 'Offener Beat', 'Übernommener Beat', 'Alte Änderung', 'Doch genommen', 'Fremder User', 'Fremdes Buch', 'Aus dem Ideen-Chat']) {
    assert.ok(!earlier.includes(no), no);
  }
});

test('Ideen-Chat: dieselbe Regel; ohne Verworfenes kein Block', async () => {
  const cur = session('ideen', []);
  assert.match((await ideenChatContext(cur, USER)).proposalMemory, /IN FRÜHEREN GESPRÄCHEN VERWORFEN[\s\S]*Aus dem Ideen-Chat/);
  const leer = session('ideen', [], { book: BOOK2 });
  assert.equal((await ideenChatContext(leer, USER)).proposalMemory, '');
});
