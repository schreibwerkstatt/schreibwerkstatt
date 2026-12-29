'use strict';
// Recherche-Chat: eine kleine Sachfrage läuft auf der Stufe `research-lookup` mit
// höchstens vier Suchen, eine breite und jede nicht einstufbare unverändert.
// Provider-Calls sind gestubbt, alles dazwischen ist echt.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const USER = 'autor@test.dev';
const BOOK = 9432;
const NOW = '2026-01-01T00:00:00.000Z';
let ctx; let db; let ai; let appSettings; let runResearchChatJob; let createJob; let jobs; let runWithContext; let getContext;
let real;

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  ai = require('../../lib/ai');
  appSettings = require('../../lib/app-settings');
  ({ runWithContext, getContext } = require('../../lib/log-context'));
  ({ runResearchChatJob } = require('../../routes/jobs/research-chat'));
  ({ createJob, jobs } = require('../../routes/jobs/shared'));
  real = { callAI: ai.callAI, tools: ai.callAIWithTools };
  seedBook({ id: BOOK, name: 'Olten', user: USER, role: 'owner', now: NOW });
  appSettings.set('ai.provider', 'claude');
  appSettings.set('ai.claude.api_key', 'sk-test');
  appSettings.set('ai.claude.model', 'claude-opus-5-5');
  appSettings.set('websearch.claude', 'anthropic');
});
test.after(() => { ai.callAI = real.callAI; ai.callAIWithTools = real.tools; ctx.cleanup(); });

async function run(question, triage) {
  const seen = { triageCalls: [] };
  ai.callAI = async (...args) => { seen.triageCalls.push(args); return triage(); };
  ai.callAIWithTools = async (_m, _s, tools) => {
    seen.model = getContext().aiJob?.model || null;
    seen.cap = tools.find(t => t.name === 'web_search').max_uses;
    const use = { id: 'z', name: 'final_answer', input: { antwort: 'ok' } };
    return { text: '', toolUses: [use], rawContentBlocks: [{ type: 'tool_use', ...use }], stopReason: 'tool_use', tokensIn: 10, tokensOut: 5, truncated: false, model: seen.model || 'claude-opus-5-5' };
  };
  const sid = db.prepare("INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at) VALUES (?, 'research', ?, 'T', ?, ?)").run(BOOK, USER, NOW, NOW).lastInsertRowid;
  const mid = db.prepare("INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', ?, ?)").run(sid, question, NOW).lastInsertRowid;
  const jobId = createJob('research-chat', BOOK, USER, 'x');
  await runWithContext({ user: USER }, () => runResearchChatJob(jobId, sid, mid, question, USER));
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${JSON.stringify(j.error)}`);
  const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  const ledger = db.prepare('SELECT * FROM ai_cost_ledger WHERE source_ref = ?').get(`chatjob:triage:${jobId}`);
  return { ...seen, ci: JSON.parse(row.context_info), ledger };
}
const answer = (text) => () => ({ text, truncated: false, tokensIn: 400, tokensOut: 8, provider: 'claude', model: 'claude-haiku-5-5' });

test('kleine Sachfrage: Standard-Stufe, vier Suchen, Einstufung gebucht', async () => {
  const r = await run('Welchen Stil hat der Aarhof in Olten?', answer('{"art":"klein"}'));
  assert.equal(r.model, 'claude-sonnet-5-5');
  assert.equal(r.cap, 4);
  assert.equal(r.ci.lookup, true);
  assert.equal(r.ci.web_search_cap, 4);
  assert.equal(r.triageCalls[0].at(-1), 'claude-haiku-5-5');
  assert.equal(r.ledger?.model, 'claude-haiku-5-5');
});

test('breite Frage, Fehler und unklare Antwort: unverändert volle Recherche', async () => {
  for (const triage of [answer('{"art":"breit"}'), answer('{"art":"vielleicht"}'), () => { throw new Error('offline'); }]) {
    const r = await run('Wie lief eine Scheidung 2005 ab?', triage);
    assert.equal(r.model, null, 'kein Stufen-Modell gebunden');
    assert.equal(r.cap, 10);
    assert.equal(r.ci.lookup, undefined);
  }
});

test('lange Frage: keine Einstufung', async () => {
  const r = await run('Kontext. '.repeat(60), answer('{"art":"klein"}'));
  assert.equal(r.triageCalls.length, 0);
  assert.equal(r.cap, 10);
});
