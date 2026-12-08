'use strict';
// Schweizer Schreibung im Chat-Job, Ende zu Ende über den Plot-Chat (beide Pfade —
// agentisch über die geteilte Schleife, klassisch über proposal-chat.js): deutsches
// Buch mit Region CH und ohne ß im Text → gespeicherte Antwort und Vorschläge auf ss.
// Schreibt der Buchtext selbst ß, bleibt alles, wie es das Modell geliefert hat.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('swiss-spelling-chat-job');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const plot = require('../../db/plot');
const { saveBookSettings } = require('../../db/book-settings');
const appSettings = require('../../lib/app-settings');
const ai = require('../../lib/ai');
const { _clearMemo } = require('../../lib/swiss-spelling-book');
const { createJob, jobs } = require('../../routes/jobs/shared');
const { runPlotChatJob, runPlotChatJobDispatch } = require('../../routes/jobs/plot-chat');

const USER = 'swiss@example.com';
const BOOK = 81301;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
appUsers.createUser({ email: USER });
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Buch', ${NOW}, ${NOW})`).run(BOOK);
db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, position, created_at, updated_at) VALUES (81302, ?, 'A', '<p>Sie ging über die Strasse.</p>', 1, ${NOW}, ${NOW})`).run(BOOK);
saveBookSettings(BOOK, { language: 'de', region: 'CH' });
const act = plot.createAct(BOOK, USER, { name: 'Akt Eins' });

function newSession() {
  const id = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
                         VALUES (?, 'plot', ?, 'T', ${NOW}, ${NOW})`).run(BOOK, USER).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Beat?', ${NOW})`).run(id);
  return id;
}

const res = (over) => ({
  text: '', toolUses: [], rawContentBlocks: [], stopReason: 'end_turn',
  tokensIn: 100, tokensOut: 10, truncated: false, model: 'claude-sonnet-4-6', ...over,
});

async function runAgentic() {
  appSettings.set('ai.provider', 'claude');
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    if (n === 1) {
      return res({
        stopReason: 'tool_use',
        toolUses: [{ id: 't1', name: 'propose_beat', input: { act_id: act.id, titel: 'Der große Streit', begruendung: 'Mehr Spannung' } }],
        rawContentBlocks: [{ type: 'tool_use', id: 't1', name: 'propose_beat', input: {} }],
      });
    }
    return res({ stopReason: 'tool_use', toolUses: [{ id: 't2', name: 'final_answer', input: { antwort: 'Ein großer Schritt.' } }] });
  };
  const jobId = createJob('plot-chat', BOOK, USER, 'x');
  await runPlotChatJob(jobId, newSession(), 1, 'Beat?', USER);
  return jobs.get(jobId);
}

async function runClassic() {
  appSettings.set('ai.provider', 'ollama');
  ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
  ai.callAIChat = async () => ({
    text: JSON.stringify({
      antwort: 'Ein großer Schritt.',
      vorschlaege: [{ werkzeug: 'propose_beat', act_id: act.id, titel: 'Der große Streit', begruendung: 'Mehr Spannung' }],
    }),
    truncated: false, tokensIn: 50, tokensOut: 20, provider: 'ollama', model: 'llama3.2',
  });
  const jobId = createJob('plot-chat', BOOK, USER, 'x');
  try { await runPlotChatJobDispatch(jobId, newSession(), 1, 'Beat?', USER); } finally { appSettings.set('ai.provider', 'claude'); }
  return jobs.get(jobId);
}

function stored(j) {
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  const msg = db.prepare('SELECT content, context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  return { content: msg.content, titel: JSON.parse(msg.context_info).proposals[0].fields.titel };
}

for (const [pfad, run] of [['agentisch', runAgentic], ['klassisch', runClassic]]) {
  test(`${pfad}: Schweizer Buch ohne ß → Antwort und Vorschlag auf ss`, async () => {
    _clearMemo();
    assert.deepEqual(stored(await run()), { content: 'Ein grosser Schritt.', titel: 'Der grosse Streit' });
  });

  test(`${pfad}: Buchtext mit ß → unverändert`, async () => {
    db.prepare("UPDATE pages SET body_html = '<p>Sie ging über die Straße.</p>' WHERE page_id = 81302").run();
    _clearMemo();
    try {
      assert.deepEqual(stored(await run()), { content: 'Ein großer Schritt.', titel: 'Der große Streit' });
    } finally {
      db.prepare("UPDATE pages SET body_html = '<p>Sie ging über die Strasse.</p>' WHERE page_id = 81302").run();
    }
  });
}
