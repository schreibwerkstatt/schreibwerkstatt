'use strict';
// Recherche-Chat, Suchweg Anthropic: schreibt das Modell seine Antwort als Text neben
// propose_research_item, ist dieser Text die Antwort — samt den Belegen, die die API am
// Text mitliefert. Ohne diese Regel schrieb eine weitere Runde sie nochmals.
// Provider-Calls sind gestubbt, alles dazwischen ist echt.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const USER = 'autor@test.dev';
const BOOK = 9433;
const NOW = '2026-01-01T00:00:00.000Z';
const URL = 'https://example.org/garage';
const ANSWER = 'In Kestenholz gab es 2002 eine Ford-Vertretung, sie passt zur Figur und zur Gegend. '.repeat(10).trim();
let ctx; let db; let ai; let real; let run;

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  ai = require('../../lib/ai');
  const appSettings = require('../../lib/app-settings');
  const { runWithContext } = require('../../lib/log-context');
  const { runResearchChatJob } = require('../../routes/jobs/research-chat');
  const { createJob, jobs } = require('../../routes/jobs/shared');
  real = { callAI: ai.callAI, tools: ai.callAIWithTools };
  seedBook({ id: BOOK, name: 'Olten', user: USER, role: 'owner', now: NOW });
  appSettings.set('ai.provider', 'claude');
  appSettings.set('ai.claude.api_key', 'sk-test');
  appSettings.set('websearch.claude', 'anthropic');
  ai.callAI = async () => ({ text: '{"art":"breit"}', truncated: false, tokensIn: 1, tokensOut: 1, provider: 'claude', model: 'claude-haiku-5-5' });
  run = async (rounds) => {
    let calls = 0;
    ai.callAIWithTools = async () => rounds[calls++];
    const question = 'Wo könnte Stefan sein Auto gekauft haben?';
    const sid = db.prepare("INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at) VALUES (?, 'research', ?, 'T', ?, ?)").run(BOOK, USER, NOW, NOW).lastInsertRowid;
    const mid = db.prepare("INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', ?, ?)").run(sid, question, NOW).lastInsertRowid;
    const jobId = createJob('research-chat', BOOK, USER, 'x');
    await runWithContext({ user: USER }, () => runResearchChatJob(jobId, sid, mid, question, USER));
    const j = jobs.get(jobId);
    assert.equal(j.status, 'done', `Job nicht done: ${JSON.stringify(j.error)}`);
    const row = db.prepare('SELECT content, context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
    return { calls, content: row.content, ci: JSON.parse(row.context_info) };
  };
});
test.after(() => { ai.callAI = real.callAI; ai.callAIWithTools = real.tools; ctx.cleanup(); });

const turn = (text, use, webBlocks = []) => ({
  text, textParts: [[{ text: 'Ich suche nach Garagen.', urls: [] }], [{ text, urls: webBlocks.length ? [URL] : [] }]],
  toolUses: [use],
  rawContentBlocks: [...webBlocks, { type: 'text', text }, { type: 'tool_use', ...use }],
  stopReason: 'tool_use', tokensIn: 10, tokensOut: 5, truncated: false, model: 'claude-opus-5-5',
});
const WEB = [
  { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'Ford Garage 2002' } },
  { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: URL, title: 'Garage', encrypted_content: 'x' }] },
];
const propose = { id: 'p', name: 'propose_research_item', input: { kind: 'fact', title: 'Ford-Garagen', body: 'Kestenholz', urls: [{ url: URL }] } };
const final = { id: 'f', name: 'final_answer', input: { antwort: 'nochmals geschrieben' } };

test('Antwort als Text neben dem Vorschlag: eine Runde, Vorschlag und Belege bleiben', async () => {
  const r = await run([turn(ANSWER, propose, WEB), turn('', final)]);
  assert.equal(r.calls, 1);
  assert.match(r.content, /In Kestenholz gab es 2002/);
  assert.match(r.content, /cite index="1"/);
  assert.doesNotMatch(r.content, /Ich suche nach Garagen/);
  assert.deepEqual(r.ci.proposals.map(p => p.title), ['Ford-Garagen']);
  assert.deepEqual(r.ci.answer_sources.map(s => s.url), [URL]);
});

test('kurzer Zwischenstand neben dem Vorschlag: die nächste Runde antwortet', async () => {
  const r = await run([turn('Ich halte den Fund fest.', propose, WEB), turn('', final)]);
  assert.equal(r.calls, 2);
  assert.equal(r.content, 'nochmals geschrieben');
});
