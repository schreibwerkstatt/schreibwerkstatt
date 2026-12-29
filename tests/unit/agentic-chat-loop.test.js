'use strict';
// Geteilter agentischer Loop (routes/jobs/agentic-chat.js) mit gemocktem
// callAIWithTools: Reihenfolge final_answer ↔ andere Werkzeuge, Budget-Abbruch,
// pause_turn (serverseitige Web-Suche), leere Antwort, Kosten-Deckel pro Antwort,
// stopBeforeRound-Hook, konstante Werkzeugliste im Synthese-Turn, Ablehnung
// (refusal), Zwischenstände in der Statuszeile und web_search-Queries in context_info.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('agentic-loop');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const ai = require('../../lib/ai');
const { createJob, jobs } = require('../../routes/jobs/shared');
const { makeAgenticChatJob, EMPTY_ANSWER_MARKER, REFUSAL_MARKER } = require('../../routes/jobs/agentic-chat');
const appSettings = require('../../lib/app-settings');

const USER = 'loop@example.com';
const BOOK = 81001;
appUsers.createUser({ email: USER });
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Loop', datetime('now'), datetime('now'))`).run(BOOK);

function newSession() {
  // title gesetzt → kein KI-Titel-Call am Ende.
  const id = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
                         VALUES (?, 'book', ?, 'T', datetime('now'), datetime('now'))`).run(BOOK, USER).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Frage?', datetime('now'))`).run(id);
  return id;
}

const FINAL = { name: 'final_answer' };
const TOOLS = [{ name: 'side_effect' }, { name: 'lookup' }, FINAL];
const ALL = TOOLS.map(t => t.name);

function res(over) {
  return {
    text: '', toolUses: [], rawContentBlocks: [], stopReason: 'end_turn',
    tokensIn: 100, tokensOut: 10, truncated: false, model: 'claude-sonnet-4-6', ...over,
  };
}
const tu = (name, input = {}, id = name + Math.random()) => ({ id, name, input });

// Mock-Sequenz: jede Runde liefert das nächste Ergebnis; Aufrufe werden protokolliert.
function mockCalls(seq) {
  const calls = [];
  ai.callAIWithTools = async (messages, system, tools) => {
    calls.push({ messages: structuredClone(messages), tools: tools.map(t => t.name) });
    const next = seq.shift();
    if (!next) throw new Error('Mock-Sequenz erschöpft');
    return typeof next === 'function' ? next(calls.length) : next;
  };
  return calls;
}

function makeJob(over = {}) {
  const executed = [];
  let captured = null;
  const run = makeAgenticChatJob({
    startLabel: 'Test', errLabel: 'Test',
    callProvider: 'claude',
    resolveProvider: () => 'claude',
    loadSession: (sid) => db.prepare(`SELECT cs.*, b.name AS book_name FROM chat_sessions cs JOIN books b ON b.book_id = cs.book_id WHERE cs.id = ?`).get(sid),
    async prepare() {
      return {
        systemPrompt: [{ text: 'sys' }], tools: TOOLS, maxToolIter: 4, tokenBudget: 1_000_000,
        forceFinalInstruction: 'FORCE', ctx: { effects: [] },
        ...(over.prep || {}),
      };
    },
    async executeTool(name, input, ctx) {
      executed.push(name);
      if (name === 'side_effect') ctx.effects.push(input.v);
      if (over.toolResult) return over.toolResult(name, input);
      return { ok: true, name };
    },
    ...(over.fallbackJob ? { fallbackJob: over.fallbackJob } : {}),
    consumeFinalAnswer: ({ finalUse }) => JSON.stringify({ antwort: finalUse.input?.antwort ?? '' }),
    parseFinal: (finalText) => {
      const o = JSON.parse(finalText);
      return o.antwort;
    },
    buildContextInfo: (args) => { captured = args; return { stop: args.stopReason, effects: args.ctx.effects, webQueries: args.webQueries }; },
    buildSummary: () => 'summary',
    ...(over.config || {}),
  });
  return { run, executed, ctx: () => captured };
}

async function runFailing(job, sessionId) {
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await job.run(jobId, sessionId, 1, 'Frage?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'error', 'Job muss scheitern');
  return { jobId, job: j };
}

async function runJob(job, sessionId) {
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await job.run(jobId, sessionId, 1, 'Frage?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  const msg = db.prepare(`SELECT content, context_info FROM chat_messages WHERE id = ?`).get(j.result.assistant_message_id);
  return { result: j.result, content: msg.content, ci: JSON.parse(msg.context_info) };
}

test('(a) final_answer neben anderen Werkzeugen: die anderen laufen zuerst (Seiteneffekte bleiben)', async () => {
  mockCalls([res({
    stopReason: 'tool_use',
    toolUses: [tu('final_answer', { antwort: 'fertig' }), tu('side_effect', { v: 42 })],
  })]);
  const job = makeJob();
  const out = await runJob(job, newSession());
  assert.deepEqual(job.executed, ['side_effect']);
  assert.deepEqual(out.ci.effects, [42]);
  assert.equal(out.content, 'fertig');
  assert.equal(out.ci.stop, 'final_answer');
});

test('(b) Budget-Überschreitung in derselben Runde verwirft final_answer nicht', async () => {
  mockCalls([res({
    stopReason: 'tool_use', tokensIn: 5_000_000,
    toolUses: [tu('final_answer', { antwort: 'trotzdem da' })],
  })]);
  const out = await runJob(makeJob({ prep: { tokenBudget: 1000 } }), newSession());
  assert.equal(out.content, 'trotzdem da');
});

test('(b) Budget-Überschreitung ohne final_answer → Runde nicht ausgeführt, Synthese statt Erzähltext', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', tokensIn: 5_000_000, text: 'Ich schaue nach …', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'aus dem Gesammelten' })] }),
  ]);
  const job = makeJob({ prep: { tokenBudget: 1000, inputCapInstruction: 'BUDGET' } });
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'aus dem Gesammelten');
  assert.equal(out.ci.stop, 'context_budget');
  assert.deepEqual(job.executed, [], 'die Runde über dem Budget wird nicht mehr ausgeführt');
  assert.deepEqual(calls[1].tools, ALL, 'Werkzeugliste bleibt im Synthese-Turn gleich (Cache-Präfix)');
  assert.equal(calls[1].messages.at(-1).content, 'BUDGET');
  // Kein halber Assistant-Turn mit tool_use ohne tool_result.
  assert.equal(calls[1].messages.some(m => m.role === 'assistant' && Array.isArray(m.content)), false);
});

test('(c) pause_turn: Assistant-Inhalt anhängen und weiterlaufen, kein Abschluss', async () => {
  const paused = [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'Mauerfall Datum' } }];
  const calls = mockCalls([
    res({ stopReason: 'pause_turn', rawContentBlocks: paused, text: 'Zwischenstand' }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'nach Pause' })] }),
  ]);
  const out = await runJob(makeJob(), newSession());
  assert.equal(out.content, 'nach Pause');
  assert.equal(calls.length, 2);
  const last = calls[1].messages.at(-1);
  assert.equal(last.role, 'assistant');
  assert.deepEqual(last.content, paused);
  // web_search-Queries landen in context_info (webQueries-Feld des Loops).
  assert.deepEqual(out.ci.webQueries, ['Mauerfall Datum']);
});

test('(d) leere antwort aus final_answer → i18n-Marker statt roher JSON-Hülle', async () => {
  mockCalls([res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: '   ' })] })]);
  const out = await runJob(makeJob(), newSession());
  assert.equal(out.content, EMPTY_ANSWER_MARKER);
});

test('(d) leere Prosa-Antwort → i18n-Marker', async () => {
  mockCalls([res({ stopReason: 'end_turn', text: '' })]);
  const out = await runJob(makeJob(), newSession());
  assert.equal(out.content, EMPTY_ANSWER_MARKER);
});

test('stop_reason tool_use ohne tool_use-Block, ohne Text → Synthese statt leerer User-Nachricht', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', rawContentBlocks: [{ type: 'thinking', thinking: '', signature: 's' }] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'gerettet' })] }),
  ]);
  const out = await runJob(makeJob({ prep: { inputCapInstruction: 'BUDGET' } }), newSession());
  assert.equal(out.content, 'gerettet');
  assert.equal(out.ci.stop, 'empty_tool_turn');
  assert.deepEqual(calls[2].tools, ALL, 'Werkzeugliste bleibt im Synthese-Turn gleich (Cache-Präfix)');
  assert.equal(calls[2].messages.at(-1).content, 'FORCE');
  for (const m of calls[2].messages) {
    if (m.role === 'user') assert.ok(Array.isArray(m.content) ? m.content.length : String(m.content).trim(), 'keine leere User-Nachricht');
  }
});

test('stop_reason tool_use ohne tool_use-Block, mit Text → Prosa-Abschluss', async () => {
  const calls = mockCalls([res({ stopReason: 'tool_use', text: 'Direkte Antwort' })]);
  const out = await runJob(makeJob(), newSession());
  assert.equal(out.content, 'Direkte Antwort');
  assert.equal(out.ci.stop, 'prose');
  assert.equal(calls.length, 1);
});

test('Kosten-Deckel: kumulierte Input-Tokens erreicht → Synthese mit unveränderter Werkzeugliste', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', tokensIn: 600, toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', tokensIn: 600, toolUses: [tu('final_answer', { antwort: 'synthetisiert' })] }),
  ]);
  const out = await runJob(makeJob({ prep: { inputTokenCap: 500, inputCapInstruction: 'BUDGET' } }), newSession());
  assert.equal(out.content, 'synthetisiert');
  assert.equal(out.ci.stop, 'input_cap');
  assert.deepEqual(calls[1].tools, ALL, 'Werkzeugliste bleibt im Synthese-Turn gleich (Cache-Präfix)');
  assert.equal(calls[1].messages.at(-1).content, 'BUDGET');
});

test('Iterationsdeckel: Synthese-Turn mit forceFinalInstruction', async () => {
  const seq = [];
  for (let i = 0; i < 2; i++) seq.push(res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }));
  seq.push(res({ stopReason: 'end_turn', text: 'Prosa-Synthese' }));
  const calls = mockCalls(seq);
  const out = await runJob(makeJob({ prep: { maxToolIter: 2 } }), newSession());
  assert.equal(out.content, 'Prosa-Synthese');
  assert.equal(out.ci.stop, 'max_iter');
  assert.equal(calls[2].messages.at(-1).content, 'FORCE');
});

test('stopBeforeRound: Hook beendet die Recherche vor der nächsten Runde → Synthese', async () => {
  const seen = [];
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'nach Deckel' })] }),
  ]);
  const stopBeforeRound = ({ iter, webSearches }) => { seen.push({ iter, webSearches }); return 'web_cap'; };
  const out = await runJob(makeJob({ prep: { stopBeforeRound } }), newSession());
  assert.equal(out.content, 'nach Deckel');
  assert.equal(out.ci.stop, 'web_cap');
  assert.deepEqual(seen, [{ iter: 1, webSearches: 0 }], 'Runde 1 läuft immer, gefragt wird ab Runde 2');
  assert.deepEqual(calls.map(c => c.tools), [ALL, ALL]);
  assert.equal(calls[1].messages.at(-1).content, 'FORCE');
});

test('Synthese-Turn: Werkzeug statt Antwort → «nicht ausgeführt» + zweiter Versuch', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', rawContentBlocks: [{ type: 'tool_use', id: 'x1', name: 'lookup', input: {} }], toolUses: [tu('lookup', {}, 'x1')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'beim zweiten Mal' })] }),
  ]);
  const job = makeJob({ prep: { maxToolIter: 1 } });
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'beim zweiten Mal');
  assert.deepEqual(job.executed, ['lookup'], 'der Synthese-Aufruf wird nicht ausgeführt');
  const last = calls[2].messages.at(-1);
  assert.equal(last.role, 'user');
  assert.equal(last.content[0].tool_use_id, 'x1');
  assert.equal(last.content[0].is_error, true);
  assert.equal(last.content.at(-1).text, 'FORCE');
  assert.equal(job.ctx().toolLog.at(-1).errorKey, 'chat.toolError.synthesisOnly');
});

test('Synthese-Turn: zweimal Werkzeug statt Antwort → Hinweis statt Endlosschleife', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('lookup', {}, 'y1')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('lookup', {}, 'y2')] }),
  ]);
  const out = await runJob(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.equal(calls.length, 3);
  assert.equal(out.content, '__i18n:chat.errors.maxIterReached__');
});

test('refusal in einer Runde: Hinweis gespeichert, Werkzeuge der Runde nicht ausgeführt', async () => {
  const calls = mockCalls([
    res({ stopReason: 'refusal', stopDetails: { category: 'bio' }, text: 'Teil', toolUses: [tu('side_effect', { v: 1 })] }),
  ]);
  const job = makeJob();
  const out = await runJob(job, newSession());
  assert.equal(out.content, REFUSAL_MARKER);
  assert.equal(out.ci.stop, 'refusal');
  assert.deepEqual(job.executed, []);
  assert.equal(calls.length, 1);
});

test('refusal im Synthese-Turn: Hinweis statt Fehler', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'refusal', stopDetails: null }),
  ]);
  const out = await runJob(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.equal(out.content, REFUSAL_MARKER);
  assert.equal(out.ci.stop, 'refusal');
});

test('Zwischenstand: der Satz neben den Aufrufen steht in der Statuszeile und als Notiz, die Denk-Zusammenfassung nicht', async () => {
  let during = null;
  let n = 0;
  ai.callAIWithTools = async (_m, _s, _t, onProgress) => {
    n++;
    onProgress({ note: "I'm checking Manuel's age." });   // Denk-Zusammenfassung: bleibt draussen
    if (n === 1) return res({ stopReason: 'tool_use', text: 'Ich prüfe das Alter von Manuel.', toolUses: [tu('lookup')] });
    return res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] });
  };
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  jobs.get(jobId).status = 'running';   // updateJob schreibt nur laufende Jobs (sonst Queue)
  const job = makeJob({ toolResult: () => { during = { ...jobs.get(jobId) }; return { ok: true }; } });
  await job.run(jobId, newSession(), 1, 'Frage?', USER);
  assert.equal(during.statusText, 'job.phase.agentNote');
  assert.deepEqual(during.statusParams, { current: 1, total: 4, note: 'Ich prüfe das Alter von Manuel.' });
  const j = jobs.get(jobId);
  const ci = JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id).context_info);
  assert.equal(ci.tool_rounds[0].note, 'Ich prüfe das Alter von Manuel.');
  assert.equal(ci.tool_rounds[1].note, undefined, 'Antwort-Runde ohne Text: keine Notiz, auch nicht aus der Denk-Zusammenfassung');
});

test('effortSettingKey: Claude-Effort des Chats geht in den Job-Bag, bestehender Bag bleibt', async () => {
  const { runWithContext, getContext } = require('../../lib/log-context');
  appSettings.set('ai.claude.effort.plotchat', 'high');
  let bag = null;
  ai.callAIWithTools = async () => {
    bag = getContext()?.aiJob;
    return res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] });
  };
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await runWithContext({ aiJob: { provider: 'claude', model: 'claude-opus-5-5' } }, () =>
    makeJob({ config: { effortSettingKey: 'ai.claude.effort.plotchat' } }).run(jobId, newSession(), 1, 'Frage?', USER));
  assert.deepEqual(bag, { provider: 'claude', model: 'claude-opus-5-5', effort: 'high' });
});

test('Synthese-Turn: abgeschnittene Antwort ist ein Fehler, keine Antwort', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'max_tokens', truncated: true, text: 'Halbe Ant' }),
  ]);
  const sid = newSession();
  const { job } = await runFailing(makeJob({ prep: { maxToolIter: 1 } }), sid);
  assert.equal(job.error, 'job.error.aiTruncated');
  const n = db.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ? AND role = 'assistant'`).get(sid).n;
  assert.equal(n, 0);
});

test('Synthese-Turn: Provider-Fehler endet als Job-Fehler (i18n) und bucht die Runden ins Ledger', async () => {
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    if (n === 1) return res({ stopReason: 'tool_use', tokensIn: 700, tokensOut: 30, toolUses: [tu('lookup')] });
    const e = new Error('Claude 529: overloaded'); e.code = 'AI_OVERLOADED'; e.status = 529; throw e;
  };
  const { jobId, job } = await runFailing(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.equal(job.error, 'job.error.agentSynthesisOverloaded');
  const row = db.prepare(`SELECT source, type, tokens_in, tokens_out FROM ai_cost_ledger WHERE source_ref = ?`).get(`chatjob:${jobId}`);
  assert.deepEqual({ ...row }, { source: 'chat', type: 'book', tokens_in: 700, tokens_out: 30 });
});

test('Abgebrochene Runde: ihr Verbrauch zählt zu den bezahlten Runden im Ledger', async () => {
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    if (n === 1) return res({ stopReason: 'tool_use', tokensIn: 700, tokensOut: 30, toolUses: [tu('lookup')] });
    throw Object.assign(new Error('job.error.aiTimeout'), { code: 'AI_TIMEOUT', aiUsage: { tokensIn: 900, tokensOut: 40, cacheReadIn: 800, model: 'claude-sonnet-4-6' } });
  };
  const { jobId } = await runFailing(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  const row = db.prepare(`SELECT tokens_in, tokens_out, cache_read_in FROM ai_cost_ledger WHERE source_ref = ?`).get(`chatjob:${jobId}`);
  assert.deepEqual({ ...row }, { tokens_in: 1600, tokens_out: 70, cache_read_in: 800 });
});

test('Synthese-Turn: Überlast mit eigenem i18n-Key (overloadError) bleibt agentSynthesisOverloaded', async () => {
  const { overloadError } = require('../../lib/ai/shared');
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    if (n === 1) return res({ stopReason: 'tool_use', toolUses: [tu('lookup')] });
    throw overloadError('Claude', 529);
  };
  const { job } = await runFailing(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.equal(job.error, 'job.error.agentSynthesisOverloaded');
});

test('Synthese-Turn: final_answer mit kaputtem Argument-JSON → Fehler statt leerer Antwort', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [{ id: 'f1', name: 'final_answer', input: {}, parseError: 'Unexpected end' }] }),
  ]);
  const { job } = await runFailing(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.equal(job.error, 'job.error.agentFinalAnswerInvalid');
});

test('parseError: Werkzeug wird nicht mit {} ausgeführt, Modell bekommt ehrliches tool_result', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [{ id: 'l1', name: 'lookup', input: {}, parseError: 'Bad JSON' }, { id: 'f0', name: 'final_answer', input: {}, parseError: 'x' }] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'zweiter Anlauf' })] }),
  ]);
  const job = makeJob();
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'zweiter Anlauf');
  assert.deepEqual(job.executed, []);
  const results = calls[1].messages.at(-1).content;
  assert.equal(results.length, 2, 'jeder tool_use bekommt genau ein tool_result');
  assert.ok(results.every(r => r.is_error && /kein gültiges JSON/.test(r.content)));
  assert.doesNotMatch(results[0].content, /errorKey/, 'UI-Key geht nicht ans Modell');
});

test('Deckel pro Runde: überzählige Aufrufe bekommen ein tool_result statt ausgeführt zu werden', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup', {}, 'a'), tu('lookup', {}, 'b'), tu('lookup', {}, 'c')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] }),
  ]);
  const job = makeJob({ prep: { maxToolsPerRound: 2 } });
  await runJob(job, newSession());
  assert.equal(job.executed.length, 2);
  const results = calls[1].messages.at(-1).content;
  assert.deepEqual(results.map(r => r.tool_use_id), ['a', 'b', 'c']);
  assert.equal(results[2].is_error, true);
  assert.match(results[2].content, /höchstens 2/);
  const log = job.ctx().toolLog;
  assert.equal(log[2].errorKey, 'chat.toolError.roundLimit');
});

test('Kontextfenster-Schutz vor dem Call: Synthese mit gekürzten Ergebnissen der letzten Runde', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', tokensIn: 100, rawContentBlocks: [{ type: 'tool_use', id: 'cb1', name: 'lookup', input: {} }], toolUses: [tu('lookup', {}, 'cb1')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'gekürzt synthetisiert' })] }),
  ]);
  const job = makeJob({ prep: { tokenBudget: 2000, inputCapInstruction: 'BUDGET' }, toolResult: () => ({ text: 'x'.repeat(40000) }) });
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'gekürzt synthetisiert');
  assert.equal(out.ci.stop, 'context_budget');
  assert.equal(calls.length, 2, 'keine zweite Recherche-Runde');
  assert.deepEqual(calls[1].tools, ALL, 'Werkzeugliste bleibt im Synthese-Turn gleich (Cache-Präfix)');
  const toolMsg = calls[1].messages.at(-2).content;
  assert.match(toolMsg[0].content, /gekürzt: Kontext-Budget/);
  assert.ok(toolMsg[0].content.length < 40000);
});

test('AI_TOOLS_UNSUPPORTED nach beantworteter Runde: kein Rückfall, Job-Fehler', async () => {
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    if (n === 1) return res({ stopReason: 'tool_use', toolUses: [tu('lookup')] });
    const e = new Error('tools nicht unterstützt'); e.code = 'AI_TOOLS_UNSUPPORTED'; throw e;
  };
  let fellBack = false;
  await runFailing(makeJob({ fallbackJob: async () => { fellBack = true; } }), newSession());
  assert.equal(fellBack, false);
});

test('userPreamble + cacheHistory: Erst-Kontext vor der Frage, Breakpoint am Historien-Ende', async () => {
  const sid = newSession();
  // Verlauf: frühere Runde + aktuelle Frage (newSession legte 'Frage?' an).
  db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sid);
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)`);
  ins.run(sid, 'user', 'alt', '2026-01-01T00:00:01Z');
  ins.run(sid, 'assistant', 'alte Antwort', '2026-01-01T00:00:02Z');
  ins.run(sid, 'user', 'Frage?', '2026-01-01T00:00:03Z');
  const calls = mockCalls([res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] })]);
  await runJob(makeJob({ prep: { userPreamble: 'ERST-KONTEXT', cacheHistory: true } }), sid);
  const msgs = calls[0].messages;
  assert.equal(msgs.length, 3);
  assert.equal(msgs[1].cacheBreakpoint, true);
  assert.deepEqual(msgs[2].content.map(b => b.text.trim()), ['ERST-KONTEXT', 'Frage?']);
  const stored = db.prepare(`SELECT content FROM chat_messages WHERE session_id = ? AND role = 'user' ORDER BY id DESC`).get(sid);
  assert.equal(stored.content, 'Frage?', 'persistiert wird nur die Frage');
});

test('buildAgenticHistory: Rollen alternieren ab user, Marker neutralisiert, Belege angehängt', () => {
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat');
  const sid = newSession();
  db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sid);
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)`);
  let t = 0;
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++t)).toISOString();
  ins.run(sid, 'user', 'Anker-Frage', null, at());
  ins.run(sid, 'assistant', 'Anker-Antwort', null, at());
  for (let i = 0; i < 6; i++) {
    ins.run(sid, 'user', `F${i}`, null, at());
    const ci = i === 5 ? JSON.stringify({ citations: [{ n: 1, page_id: 7, page_name: 'Kap 1', quote: 'Stefan war achtundzwanzig.', valid: true }, { n: 2, quote: 'erfunden', valid: false }] }) : null;
    ins.run(sid, 'assistant', i === 4 ? '__i18n:chat.errors.maxIterReached__' : `A${i}`, ci, at());
  }
  ins.run(sid, 'user', 'aktuell', null, at());
  // 15 Nachrichten: nach dem Anker 13; Raster 4, Tail 5–8 → Fenster ab F4.
  const h = buildAgenticHistory(sid, 8);
  assert.deepEqual(h.slice(0, 3).map(m => m.content), ['Anker-Frage', 'Anker-Antwort', 'F4']);
  assert.equal(h[0].role, 'user');
  for (let i = 1; i < h.length; i++) assert.notEqual(h[i].role, h[i - 1].role, `Rollen-Folge bei ${i}`);
  assert.equal(h.at(-1).content, 'aktuell');
  const joined = h.map(m => m.content).join('\n');
  assert.doesNotMatch(joined, /__i18n:/);
  assert.match(joined, /Keine inhaltliche Antwort/);
  assert.match(joined, /Belege der vorigen Antwort \(Verlauf — nicht in der Antwort wiedergeben\): \(1\) Abschnitt «Kap 1» \(page_id 7\): «Stefan war achtundzwanzig\.»/);
  assert.doesNotMatch(joined, /erfunden/);
});

test('buildAgenticHistory: Antwort ohne Belege trägt die gelesenen Abschnitte, mit Belegen nur die Belege', () => {
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat');
  const sid = newSession();
  db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sid);
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)`);
  let t = 0;
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++t)).toISOString();
  const calls = [{ name: 'search_passages', ok: true, view: { hits: [{ t: 'ref', k: 'page', id: '42', v: 'Abschied' }] } }];
  ins.run(sid, 'user', 'F1', null, at());
  ins.run(sid, 'assistant', 'Prosa ohne Belege', JSON.stringify({ mode: 'agent', tool_calls: calls }), at());
  ins.run(sid, 'user', 'F2', null, at());
  ins.run(sid, 'assistant', 'Mit Belegen', JSON.stringify({
    mode: 'agent', tool_calls: calls,
    citations: [{ n: 1, page_id: 7, page_name: 'Kap 1', quote: 'Zitat.', valid: true }],
  }), at());
  ins.run(sid, 'user', 'F3', null, at());
  const h = buildAgenticHistory(sid, 10);
  assert.match(h[1].content, /Gelesene Abschnitte .*«Abschied» \(page_id 42\)/);
  assert.match(h[3].content, /Belege der vorigen Antwort/);
  assert.doesNotMatch(h[3].content, /Gelesene Abschnitte/);
});

test('buildAgenticHistory: Buch-Chat trägt den Status früherer Ideen-Vorschläge, Plot-Chat nicht (eigener Gedächtnis-Block)', () => {
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat');
  const run = (kind) => {
    const sid = newSession();
    db.prepare('UPDATE chat_sessions SET kind = ?, page_id = NULL WHERE id = ?').run(kind, sid);
    db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(sid);
    const ins = db.prepare('INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)');
    ins.run(sid, 'user', 'F1', null, '2026-01-01T00:00:01.000Z');
    ins.run(sid, 'assistant', 'Antwort', JSON.stringify({
      mode: 'agent',
      citations: [{ n: 1, page_id: 7, page_name: 'Kap 1', quote: 'Zitat.', valid: true }],
      proposals: [
        { type: 'idee_create', fields: { content: 'Semester nachrechnen' } },
        { type: 'idee_create', fields: { content: 'Namen angleichen' }, status: 'discarded' },
        { type: 'idee_create', fields: { content: 'Alter prüfen' }, applied_at: '2026-01-01T00:00:02.000Z' },
      ],
    }), '2026-01-01T00:00:02.000Z');
    ins.run(sid, 'user', 'F2', null, '2026-01-01T00:00:03.000Z');
    return buildAgenticHistory(sid, 10)[1].content;
  };
  const book = run('book');
  assert.match(book, /Belege der vorigen Antwort/);
  assert.match(book, /1\. \[nur vorgeschlagen, NICHT als Idee erfasst\] Semester nachrechnen/);
  assert.match(book, /2\. \[verworfen\] Namen angleichen/);
  assert.match(book, /3\. \[als Idee erfasst\] Alter prüfen/);
  assert.doesNotMatch(run('plot'), /Ideen-Vorschläge/);
});

test('buildAgenticHistory: das Fenster rückt in Sprüngen vor — der Präfix bleibt über mehrere Turns gleich', () => {
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat');
  const sid = newSession();
  db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sid);
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)`);
  let t = 0;
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++t)).toISOString();
  const firstAfterAnchor = [];
  for (let i = 0; i < 14; i++) {
    ins.run(sid, 'user', `F${i}`, null, at());
    const h = buildAgenticHistory(sid, 10).slice(0, -1);
    if (h.length > 2) firstAfterAnchor.push(h[2].content);
    for (let k = 1; k < h.length; k++) assert.notEqual(h[k].role, h[k - 1].role);
    assert.ok(h.length <= 12, `höchstens Anker + 10, war ${h.length}`);
    ins.run(sid, 'assistant', `A${i}`, null, at());
  }
  // Ein gleitendes Fenster wechselte den Anfang mit jedem Turn; das Raster hält ihn
  // jeweils drei Turns lang.
  const changes = firstAfterAnchor.filter((v, i) => i > 0 && v !== firstAfterAnchor[i - 1]).length;
  assert.ok(changes <= Math.ceil(firstAfterAnchor.length / 3), `${changes} Wechsel bei ${firstAfterAnchor.length} Turns`);
});

test('buildAgenticHistory: ein Beleg-Echo in der gespeicherten Antwort wird entfernt, der Verlaufs-Hinweis bleibt', () => {
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat');
  const sid = newSession();
  db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sid);
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)`);
  let t = 0;
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++t)).toISOString();
  ins.run(sid, 'user', 'Frage', null, at());
  const ci = JSON.stringify({ citations: [{ n: 1, page_id: 7, page_name: 'Kap 1', quote: 'Stefan war achtundzwanzig.', valid: true }] });
  // Antwort mit Echo (so hat das Modell den alten Verlaufs-Hinweis nachgeschrieben).
  ins.run(sid, 'assistant', 'Antwort.\n\n[Belege dieser Antwort: (1) Abschnitt «Kap 1» (page_id 7): «Stefan war achtundzwanzig.»]', ci, at());
  ins.run(sid, 'user', 'aktuell', null, at());
  const h = buildAgenticHistory(sid, 8);
  const assistant = h.find(m => m.role === 'assistant');
  assert.equal(assistant.content, 'Antwort.\n\n[Belege der vorigen Antwort (Verlauf — nicht in der Antwort wiedergeben): (1) Abschnitt «Kap 1» (page_id 7): «Stefan war achtundzwanzig.»]',
    'nur das Echo ist entfernt, der Verlaufs-Hinweis bleibt');
});

test('Beleg-Echo in der Antwort wird vor dem Speichern entfernt (Belege stehen in der Liste unter der Antwort)', async () => {
  const echo = '[Belege dieser Antwort: (1) Abschnitt «Kap 1» (page_id 7): «Stefan war achtundzwanzig.»]';
  mockCalls([res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: `Antwort im Ton Ihres Textes.\n\n${echo}` })] })]);
  const out = await runJob(makeJob(), newSession());
  assert.equal(out.content, 'Antwort im Ton Ihres Textes.');
});

test('_handleChatPost: laufender Job derselben Session → 409, Nachricht wird nicht gespeichert', () => {
  const { _handleChatPost } = require('../../routes/jobs/chat/shared');
  // Die Dedup-Antwort kommt erst nach Besitz- und Rechteprüfung.
  require('../../db/book-access').grantAccess(BOOK, USER, 'editor', USER);
  const sid = newSession();
  const before = db.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?`).get(sid).n;
  const running = createJob('book-chat', BOOK, USER, 'x', null, sid);
  let status = 200, body = null;
  const resStub = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  _handleChatPost({ body: { session_id: sid, message: 'Neue Frage' }, session: { user: { email: USER } } }, resStub, {
    jobType: 'book-chat', kind: 'book', labelFn: () => ({ key: 'x' }), runFn: () => {},
  });
  assert.equal(status, 409);
  assert.deepEqual(body, { error_code: 'CHAT_JOB_RUNNING', jobId: running });
  const after = db.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?`).get(sid).n;
  assert.equal(after, before);
});

// Nachtrag während eines Laufs (alle fünf Chats teilen _handleChatPost).
function postChat(body) {
  const { _handleChatPost } = require('../../routes/jobs/chat/shared');
  require('../../db/book-access').grantAccess(BOOK, USER, 'editor', USER);
  let status = 200, out = null;
  const resStub = { status(c) { status = c; return this; }, json(b) { out = b; return this; } };
  const started = [];
  return _handleChatPost({ body, session: { user: { email: USER } } }, resStub, {
    jobType: 'book-chat', kind: 'book', labelFn: () => ({ key: 'x' }), runFn: (...a) => { started.push(a); },
  }).then(() => ({ status, body: out, started }));
}
const lastUserMsg = (sid) => db.prepare(`SELECT content, context_info FROM chat_messages WHERE session_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`).get(sid);

test('_handleChatPost nachtrag: laufender Job wird beendet, die Nachricht startet einen neuen Lauf mit Nachtrag-Kennzeichen', async () => {
  const sid = newSession();
  const running = createJob('book-chat', BOOK, USER, 'x', null, sid);
  jobs.get(running).status = 'running';
  // Der Job reagiert auf den Abbruch wie ein echter: kurz danach terminal.
  setTimeout(() => { jobs.get(running).status = 'cancelled'; }, 80);
  const r = await postChat({ session_id: sid, message: 'ich meinte Kapitel 2', nachtrag: true });
  assert.equal(r.status, 200);
  assert.ok(jobs.get(running).cancelled, 'Abbruch signalisiert');
  assert.notEqual(r.body.jobId, running);
  const msg = lastUserMsg(sid);
  assert.equal(msg.content, 'ich meinte Kapitel 2');
  assert.equal(JSON.parse(msg.context_info).nachtrag, true);
});

test('_handleChatPost nachtrag ohne laufenden Job: normale Nachricht, ohne Kennzeichen', async () => {
  const sid = newSession();
  const r = await postChat({ session_id: sid, message: 'Frage', nachtrag: true });
  assert.equal(r.status, 200);
  assert.equal(lastUserMsg(sid).context_info, null);
});

test('splitCurrentTurn: Nachtrag-Kennzeichen der aktuellen Nachricht erreicht formatTurn', () => {
  const { splitCurrentTurn } = require('../../routes/jobs/shared/queries');
  const sid = newSession();
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'user', ?, ?, ?)`);
  const t0 = Date.now();
  ins.run(sid, 'Erste Frage', null, new Date(t0).toISOString());
  ins.run(sid, 'Nachtrag', JSON.stringify({ nachtrag: true }), new Date(t0 + 1000).toISOString());
  let seen = null;
  splitCurrentTurn([{ role: 'user', content: 'x' }], 'Nachtrag', { sessionId: sid, formatTurn: (pending, msg, opts) => { seen = { pending, opts }; return msg; } });
  assert.equal(seen.pending.at(-1), 'Erste Frage');
  assert.deepEqual(seen.opts, { nachtrag: true });
});

test('buildPendingTurn nachtrag: beide Nachrichten beantworten, die frühere fällt nicht weg', async () => {
  const { buildPendingTurn } = await import('../../public/js/prompts/chat-pending-turn.js');
  const normal = buildPendingTurn(['A'], 'B');
  const nt = buildPendingTurn(['A'], 'B', { nachtrag: true });
  assert.match(normal, /sonst beantworte die aktuelle Nachricht/);
  assert.match(nt, /als Nachtrag geschickt/);
  assert.match(nt, /beantworte auch die frühere/);
  assert.doesNotMatch(nt, /sonst beantworte die aktuelle Nachricht/);
});

test('toolResultCaps: reicht das Rundenbudget nicht mehr für den eigenen Deckel → nicht ausgeführt statt hart geschnitten', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup', {}, 'l1'), tu('lookup', {}, 'l2'), tu('lookup', {}, 'l3')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] }),
  ]);
  const job = makeJob({
    prep: { toolResultCap: 1000, toolResultCaps: { lookup: 3000 }, roundResultCapChars: 7000 },
    toolResult: () => ({ meta: 'vorn', text: 'x'.repeat(2900) }),
  });
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'ok');
  assert.deepEqual(job.executed, ['lookup', 'lookup'], 'der dritte Aufruf passt nicht mehr ins Budget');
  const results = calls[1].messages.at(-1).content;
  assert.equal(results.length, 3, 'Paarung tool_use ↔ tool_result bleibt vollständig');
  for (const r of results.slice(0, 2)) assert.ok(!r.content.endsWith('…'), 'ausgeführte Ergebnisse ungeschnitten');
  assert.match(results[2].content, /Ergebnis-Budget dieser Runde/);
});

test('Werkzeug-Verlauf: jeder Aufruf trägt eine Sicht, Anthropic-Websuchen stehen als Zeile mit Trefferzahl', async () => {
  const search = [
    { type: 'server_tool_use', id: 'ws1', name: 'web_search', input: { query: 'Mauerfall Datum' } },
    { type: 'web_search_tool_result', tool_use_id: 'ws1', content: [
      { type: 'web_search_result', url: 'https://a.example', title: 'A' },
      { type: 'web_search_result', url: 'https://b.example', title: 'B' },
    ] },
    { type: 'server_tool_use', id: 'ws2', name: 'web_search', input: { query: 'Kaputt' } },
    { type: 'web_search_tool_result', tool_use_id: 'ws2', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
  ];
  mockCalls([
    res({ stopReason: 'tool_use', rawContentBlocks: search, text: 'Ich suche zuerst im Web.', toolUses: [tu('lookup', { pattern: 'Mauer', limit: 5 })] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const job = makeJob({ toolResult: () => ({ results: [1, 2, 3] }), prep: { maxToolsPerRound: 1 } });
  const out = await runJob(job, newSession());
  const log = job.ctx().toolLog;
  const [ws1, ws2] = log.filter(e => e.name === 'web_search');
  assert.equal(ws1.server, true);
  assert.deepEqual(ws1.view.subject, [{ t: 'q', v: 'Mauerfall Datum' }]);
  assert.deepEqual(ws1.view.result, { key: 'chat.toolResult.hits', params: { n: 2 } });
  assert.equal(ws2.ok, false);
  assert.equal(ws2.errorKey, 'chat.toolError.webSearchFailed');
  assert.deepEqual(ws2.errorParams, { code: 'max_uses_exceeded' });
  const lookup = log.find(e => e.name === 'lookup');
  assert.deepEqual(lookup.view.subject, [{ t: 'q', v: 'Mauer' }], 'technische Argumente (limit) fallen weg');
  assert.deepEqual(lookup.view.result, { key: 'chat.toolResult.entries', params: { n: 3 } });
  assert.equal(lookup.skipped, undefined);
});

test('Anthropic-Websuchen landen auch in job_runs.web_searches (Job-Statistik), nicht nur in chat_messages', async () => {
  const search = [
    { type: 'server_tool_use', id: 'wa', name: 'web_search', input: { query: 'A' } },
    { type: 'web_search_tool_result', tool_use_id: 'wa', content: [] },
    { type: 'server_tool_use', id: 'wb', name: 'web_search', input: { query: 'B' } },
    { type: 'web_search_tool_result', tool_use_id: 'wb', content: [] },
  ];
  mockCalls([
    res({ stopReason: 'tool_use', rawContentBlocks: search, toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const jobId = createJob('research-chat', BOOK, USER, 'x');
  jobs.get(jobId).status = 'running';   // updateJob schreibt nur laufende Jobs (sonst Queue)
  await makeJob().run(jobId, newSession(), 1, 'Frage?', USER);
  assert.equal(jobs.get(jobId).status, 'done');
  const row = db.prepare('SELECT web_searches FROM job_runs WHERE job_id = ?').get(jobId);
  assert.equal(row.web_searches, 2);
});

test('Werkzeug-Verlauf: Rundenprotokoll in context_info, übersprungene Aufrufe markiert, Live-Stand im Job', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', text: 'Ich schaue zwei Stellen nach.', tokensIn: 500, tokensOut: 20,
      toolUses: [tu('lookup', { pattern: 'A' }), tu('lookup', { pattern: 'B' })] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const job = makeJob({ prep: { maxToolsPerRound: 1 } });
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  jobs.get(jobId).status = 'running'; // sonst ignoriert updateJob den Live-Stand (ohne Queue gestartet)
  await job.run(jobId, newSession(), 1, 'Frage?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', j.error);
  const ci = JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id).context_info);
  assert.deepEqual(ci.tool_rounds.map(r => r.iter), [1, 2], 'Rundenprotokoll landet für jeden Chat im context_info');
  const log = job.ctx().toolLog;
  assert.equal(log[1].skipped, true, 'über dem Rundendeckel: übersprungen, nicht Fehler');
  assert.equal(log[1].errorKey, 'chat.toolError.roundLimit');
  assert.equal(j.liveTools.length, 2, 'Live-Kopie des Logs am Job');
  assert.equal(j.liveTools[0].input, undefined, 'Live-Kopie ohne Rohargumente');
  const { durationMs: _d, ...round1 } = j.liveRounds[0];
  assert.deepEqual(round1, { iter: 1, tokIn: 500, tokOut: 20, note: 'Ich schaue zwei Stellen nach.' });
  assert.equal(j.liveRounds[1].note, undefined, 'Antwort-Runde: Text ist Antwort, keine Notiz');
});

test('nicht angebotenes Werkzeug: nicht ausgeführt, eigenes tool_result mit notOffered, Lauf geht weiter', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('get_secret', {}, 'n1'), tu('lookup', {}, 'n2')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] }),
  ]);
  const job = makeJob();
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'ok');
  assert.deepEqual(job.executed, ['lookup'], 'nur der angebotene Aufruf erreicht den Executor');
  const results = calls[1].messages.at(-1).content;
  assert.equal(results[0].tool_use_id, 'n1');
  assert.equal(results[0].is_error, true);
  const entry = job.ctx().toolLog.find(e => e.name === 'get_secret');
  assert.equal(entry.skipped, true);
  assert.equal(entry.errorKey, 'chat.toolError.notOffered');
});

test('Handler wirft: stabiler errorKey (generisch, mit Code), Rohtext nur fürs Modell', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup', {}, 'e1'), tu('side_effect', { v: 1 }, 'e2')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] }),
  ]);
  const job = makeJob({ toolResult: (name) => {
    if (name === 'lookup') throw new Error('SQLITE_BUSY: database is locked');
    const e = new Error('kaputt'); e.code = 'E_X'; throw e;
  } });
  await runJob(job, newSession());
  const [a, b] = job.ctx().toolLog;
  assert.equal(a.errorKey, 'chat.toolError.failed');
  assert.equal(a.errorParams, undefined);
  assert.equal(b.errorKey, 'chat.toolError.failedCode');
  assert.deepEqual(b.errorParams, { code: 'E_X' });
  assert.match(calls[1].messages.at(-1).content[0].content, /SQLITE_BUSY/, 'Modell sieht den Rohtext');
});

test('abgeschnittene Werkzeug-Runde: Aufrufe verfallen, Synthese statt Job-Fehler', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'max_tokens', truncated: true, toolUses: [tu('side_effect', { v: 9 })], rawContentBlocks: [{ type: 'text', text: 'hal' }] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'aus dem Gesammelten' })] }),
  ]);
  const job = makeJob();
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'aus dem Gesammelten');
  assert.equal(out.ci.stop, 'truncated_round');
  assert.deepEqual(job.executed, ['lookup'], 'Aufrufe der abgeschnittenen Runde laufen nicht');
  assert.equal(calls[2].messages.at(-1).content, 'FORCE');
  assert.ok(!calls[2].messages.some(m => m.role === 'assistant' && JSON.stringify(m.content).includes('"hal"')), 'abgeschnittener Turn bleibt draussen');
});

// Modell kann kein tool_removal: Synthese mit verkürzter Liste. Explizit gestubbt,
// damit der Test nicht am Default-Modell hängt.
async function withoutToolRemoval(fn) {
  const orig = ai.providerSupportsToolRemoval;
  ai.providerSupportsToolRemoval = () => false;
  try { return await fn(); } finally { ai.providerSupportsToolRemoval = orig; }
}

test('Synthese ohne serverseitige Werkzeuge; Runden davor mit vollem Satz', () => withoutToolRemoval(async () => {
  const server = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  await runJob(makeJob({ prep: { tools: [...TOOLS, server], maxToolIter: 1 } }), newSession());
  assert.deepEqual(calls[0].tools, [...ALL, 'web_search']);
  assert.deepEqual(calls[1].tools, ALL);
}));

// Modell kann tool_removal: Liste bleibt gleich (Cache-Präfix), eine system-Nachricht
// hinter der Anweisung zieht die Server-Werkzeuge zurück, Denkblöcke bleiben.
async function withToolRemoval(fn) {
  const orig = ai.providerSupportsToolRemoval;
  ai.providerSupportsToolRemoval = () => true;
  try { return await fn(); } finally { ai.providerSupportsToolRemoval = orig; }
}
const REMOVAL = { role: 'system', content: [{ type: 'tool_removal', tool: { type: 'tool_reference', name: 'web_search' } }] };

test('Synthese mit tool_removal: gleiche Werkzeugliste, Removal als letzte Nachricht, Denkblöcke bleiben', () => withToolRemoval(async () => {
  const server = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };
  const think = { type: 'thinking', thinking: 'ich überlege', signature: 'sig' };
  const calls = mockCalls([
    res({ stopReason: 'tool_use', rawContentBlocks: [think, { type: 'tool_use', id: 'r1', name: 'lookup', input: {} }], toolUses: [tu('lookup', {}, 'r1')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const out = await runJob(makeJob({ prep: { tools: [...TOOLS, server], maxToolIter: 1 } }), newSession());
  assert.equal(out.content, 'fertig');
  assert.deepEqual(calls[1].tools, [...ALL, 'web_search'], 'Liste unverändert');
  const sent = calls[1].messages;
  assert.deepEqual(sent.at(-1), REMOVAL);
  assert.equal(sent.at(-2).content, 'FORCE');
  const asst = sent.find(m => m.role === 'assistant');
  assert.deepEqual(asst.content.map(b => b.type), ['thinking', 'tool_use'], 'Präfix unverändert → Denkblock bleibt');
}));

test('Synthese mit tool_removal nach pause_turn: Removal bleibt letzte Nachricht', () => withToolRemoval(async () => {
  const server = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'pause_turn', text: 'Ich suche noch …' }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  await runJob(makeJob({ prep: { tools: [...TOOLS, server], maxToolIter: 1 } }), newSession());
  const sent = calls[2].messages;
  assert.deepEqual(sent.at(-1), REMOVAL);
  assert.equal(sent.at(-2).content[0].text, 'FORCE');
  assert.equal(sent.filter(m => m.role === 'system').length, 1);
}));

test('Synthese ohne Server-Werkzeug: kein tool_removal, auch wenn das Modell es kann', () => withToolRemoval(async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  await runJob(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.ok(!calls[1].messages.some(m => m.role === 'system'));
}));

test('Synthese endet mit pause_turn: Zwischenstand ist keine Antwort, zweiter Versuch, sonst Hinweis', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'pause_turn', text: 'Ich suche noch weiter …' }),
    res({ stopReason: 'pause_turn', text: 'Immer noch …' }),
  ]);
  const out = await runJob(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.equal(calls.length, 3);
  assert.equal(calls[2].messages.at(-1).content[0].text, 'FORCE');
  assert.equal(out.content, '__i18n:chat.errors.maxIterReached__');
});

test('tool_rounds trägt Cache-Anteile; Verlauf speichert lange Eingaben gekürzt', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', cacheReadIn: 900, cacheCreationIn: 50, toolUses: [tu('lookup', { pattern: 'x'.repeat(5000), ids: Array.from({ length: 80 }, (_, i) => i) })] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] }),
  ]);
  const job = makeJob();
  const out = await runJob(job, newSession());
  const ci = out.ci;
  assert.equal(ci.tool_rounds[0].cacheReadIn, 900);
  assert.equal(ci.tool_rounds[0].cacheCreationIn, 50);
  assert.equal(ci.tool_rounds[1].cacheReadIn, undefined);
  const logged = job.ctx().toolLog[0].input;
  assert.ok(logged.pattern.length <= 501);
  assert.equal(logged.ids.length, 51);
});

test('_fitMessagesToBudget: ältere Runden und Websuchen werden mitgekürzt, Paarung bleibt', () => {
  const { _fitMessagesToBudget } = require('../../routes/jobs/agentic-chat/helpers');
  const big = 'x'.repeat(20000);
  const msgs = [
    { role: 'user', content: 'Frage' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'lookup', input: {} },
      { type: 'server_tool_use', id: 's', name: 'web_search', input: { query: 'q' } },
      { type: 'web_search_tool_result', tool_use_id: 's', content: [{ type: 'web_search_result', url: 'https://e.x', title: 'T', encrypted_content: big }] }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: big }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'b', name: 'lookup', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b', content: big }] },
    { role: 'user', content: 'FORCE' },
  ];
  const estimate = (m) => Math.ceil(JSON.stringify(m).length / 4);
  // Budget, das nur mit beiden Runden UND ohne Treffer der Websuche reicht.
  const fit = _fitMessagesToBudget(msgs, estimate, 2500, 4);
  assert.equal(fit.trimmed, true);
  assert.equal(fit.rounds, 2);
  assert.equal(fit.webDropped, 1);
  assert.ok(estimate(fit.messages) <= 2500, `noch ${estimate(fit.messages)}`);
  assert.equal(fit.messages[2].content[0].tool_use_id, 'a');
  assert.equal(fit.messages[4].content[0].tool_use_id, 'b');
  assert.equal(fit.messages[1].content[2].tool_use_id, 's');
  assert.equal(fit.messages[1].content[2].content.type, 'web_search_tool_result_error');
  assert.equal(msgs[4].content[0].content, big, 'Eingabe bleibt unverändert');
  // Passt schon: nichts angefasst.
  const ok = _fitMessagesToBudget(msgs, estimate, 1e9, 4);
  assert.equal(ok.trimmed, false);
  assert.equal(ok.messages, msgs);
});

test('Synthese mit geändertem Präfix (Server-Werkzeug weg): Denkblöcke nur aus dem Request entfernt', () => withoutToolRemoval(async () => {
  const server = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };
  const think = { type: 'thinking', thinking: 'ich überlege', signature: 'sig' };
  const calls = mockCalls([
    res({ stopReason: 'tool_use', rawContentBlocks: [think, { type: 'tool_use', id: 'k1', name: 'lookup', input: {} }], toolUses: [tu('lookup', {}, 'k1')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const out = await runJob(makeJob({ prep: { tools: [...TOOLS, server], maxToolIter: 1 } }), newSession());
  assert.equal(out.content, 'fertig');
  const sent = calls[1].messages;
  assert.ok(!JSON.stringify(sent).includes('"thinking"'), 'kein Denkblock im Synthese-Request');
  const asst = sent.find(m => m.role === 'assistant');
  assert.deepEqual(asst.content.map(b => b.type), ['tool_use'], 'Turn bleibt mit seinem tool_use stehen');
}));

test('Synthese ohne Präfix-Änderung: Denkblöcke bleiben im Request', async () => {
  const think = { type: 'thinking', thinking: 'ich überlege', signature: 'sig' };
  const calls = mockCalls([
    res({ stopReason: 'tool_use', rawContentBlocks: [think, { type: 'tool_use', id: 'k2', name: 'lookup', input: {} }], toolUses: [tu('lookup', {}, 'k2')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  await runJob(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  const asst = calls[1].messages.find(m => m.role === 'assistant');
  assert.deepEqual(asst.content.map(b => b.type), ['thinking', 'tool_use']);
});

test('Synthese nach pause_turn + Web-Deckel: offener server_tool_use und leerer Turn fallen aus dem Request', async () => {
  const server = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };
  const calls = mockCalls([
    res({ stopReason: 'pause_turn', rawContentBlocks: [
      { type: 'thinking', thinking: 't', signature: 's' },
      { type: 'server_tool_use', id: 'p1', name: 'web_search', input: { query: 'a' } },
      { type: 'web_search_tool_result', tool_use_id: 'p1', content: [] },
      { type: 'server_tool_use', id: 'p2', name: 'web_search', input: { query: 'b' } },
    ] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const stopBeforeRound = () => 'web_cap';
  await runJob(makeJob({ prep: { tools: [...TOOLS, server], stopBeforeRound } }), newSession());
  const sent = calls[1].messages;
  const asst = sent.filter(m => m.role === 'assistant');
  assert.equal(asst.length, 1);
  assert.deepEqual(asst[0].content.map(b => b.type), ['server_tool_use', 'web_search_tool_result'], 'gepaarte Suche bleibt, offene und Denkblock fallen weg');
  assert.equal(asst[0].content[0].id, 'p1');
});

test('_synthesisRequestMessages: Paar der dynamisch filternden Suche (code_execution) bleibt stehen', () => {
  const { _synthesisRequestMessages } = require('../../routes/jobs/agentic-chat/helpers');
  const asst = { role: 'assistant', content: [
    { type: 'server_tool_use', id: 'c1', name: 'code_execution', input: {} },
    { type: 'server_tool_use', id: 'w1', name: 'web_search', input: { query: 'q' } },
    { type: 'web_search_tool_result', tool_use_id: 'w1', content: [] },
    { type: 'code_execution_tool_result', tool_use_id: 'c1', content: { type: 'encrypted_code_execution_result' } },
    { type: 'server_tool_use', id: 'w2', name: 'web_search', input: { query: 'offen' } },
  ] };
  const out = _synthesisRequestMessages([{ role: 'user', content: 'a' }, asst, { role: 'user', content: 'FORCE' }]);
  assert.equal(out.removedOpen, 1);
  assert.deepEqual(out.messages[1].content.map(b => b.id || b.tool_use_id), ['c1', 'w1', 'w1', 'c1']);
});

test('_synthesisRequestMessages: leerer Turn fällt weg, Rollen bleiben im Wechsel, Eingabe unverändert', () => {
  const { _synthesisRequestMessages } = require('../../routes/jobs/agentic-chat/helpers');
  const msgs = [
    { role: 'user', content: 'Frage' },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 't' }, { type: 'server_tool_use', id: 'x', name: 'web_search', input: {} }] },
    { role: 'user', content: 'FORCE' },
  ];
  const out = _synthesisRequestMessages(msgs);
  assert.equal(out.removedOpen, 1);
  assert.deepEqual(out.messages, [{ role: 'user', content: [{ type: 'text', text: 'Frage' }, { type: 'text', text: 'FORCE' }] }]);
  assert.equal(msgs[1].content.length, 2, 'gespeicherte Historie unangetastet');
  const same = _synthesisRequestMessages([{ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 't' }, { type: 'text', text: 'b' }] }]);
  assert.equal(same.stripped, false);
  assert.equal(same.thinkingStripped, 0);
});

test('final_answer-Runde: reine Lese-Werkzeuge laufen nicht mehr, Seiteneffekte schon', async () => {
  mockCalls([res({
    stopReason: 'tool_use',
    toolUses: [tu('list_chapters'), tu('side_effect', { v: 1 }), tu('final_answer', { antwort: 'fertig' })],
  })]);
  const job = makeJob({ prep: { tools: [...TOOLS, { name: 'list_chapters' }] } });
  const out = await runJob(job, newSession());
  assert.deepEqual(job.executed, ['side_effect']);
  const skipped = job.ctx().toolLog.find(e => e.name === 'list_chapters');
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.errorKey, 'chat.toolError.finalRound');
  assert.equal(out.content, 'fertig');
});

// Darauf baut der Buch-Chat (propose_idee statt final_answer.ideen): endet die
// Antwort in Prosa, bleibt ein früher gesammelter Vorschlag erhalten.
test('Vorschlag (collectTools) in Runde 1, Prosa-Abschluss in Runde 2: Vorschlag bleibt', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('side_effect', { v: 'idee' }), tu('lookup')] }),
    res({ stopReason: 'end_turn', text: 'Antwort in Prosa' }),
  ]);
  const out = await runJob(makeJob({ prep: { collectTools: ['side_effect'] } }), newSession());
  assert.equal(out.ci.stop, 'prose');
  assert.equal(out.content, 'Antwort in Prosa');
  assert.deepEqual(out.ci.effects, ['idee']);
});

test('collectTools zählen nicht gegen maxToolsPerRound, Lese-Werkzeuge schon', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [
      ...Array.from({ length: 5 }, (_, i) => tu('side_effect', { v: i })),
      tu('lookup'), tu('lookup'), tu('lookup'),
    ] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] }),
  ]);
  const job = makeJob({ prep: { maxToolsPerRound: 2, collectTools: ['side_effect'] } });
  const out = await runJob(job, newSession());
  assert.deepEqual(out.ci.effects, [0, 1, 2, 3, 4], 'alle Vorschläge gesammelt');
  assert.equal(job.executed.filter(n => n === 'lookup').length, 2, 'Lese-Aufrufe gedeckelt');
  const limited = job.ctx().toolLog.filter(e => e.errorKey === 'chat.toolError.roundLimit');
  assert.equal(limited.length, 1);
});

test('Synthese: ein Vorschlag (collectTools) ohne final_answer läuft, die zweite Synthese antwortet', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('side_effect', { v: 7 }), tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'zusammen' })] }),
  ]);
  const job = makeJob({ prep: { maxToolIter: 1, collectTools: ['side_effect'] } });
  const out = await runJob(job, newSession());
  assert.deepEqual(out.ci.effects, [7]);
  assert.equal(out.content, 'zusammen');
  assert.equal(job.executed.filter(n => n === 'lookup').length, 1, 'Lese-Aufruf in der Synthese nicht ausgeführt');
  // Die zweite Synthese sieht das echte Ergebnis des Vorschlags, nicht «nicht ausgeführt».
  const lastUser = calls[2].messages.at(-1).content;
  const results = lastUser.filter(b => b.type === 'tool_result');
  assert.equal(results.length, 2);
  assert.ok(!results[0].is_error, 'Vorschlag ausgeführt');
  assert.equal(results[1].is_error, true, 'Lese-Aufruf nicht ausgeführt');
  assert.equal(job.ctx().rounds, 3);
});

test('parallelTools: aufeinanderfolgende Aufrufe laufen gleichzeitig, Ergebnisse in Aufrufreihenfolge', async () => {
  let inFlight = 0, maxInFlight = 0;
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup', { d: 20 }, 'a'), tu('lookup', { d: 0 }, 'b'), tu('side_effect', { v: 1 }, 'c')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] }),
  ]);
  const job = makeJob({
    prep: { parallelTools: ['lookup'] },
    toolResult: async (name, input) => {
      if (name !== 'lookup') return { ok: true };
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, input.d));
      inFlight--;
      return { ok: true, d: input.d };
    },
  });
  await runJob(job, newSession());
  assert.equal(maxInFlight, 2);
  const ids = calls[1].messages.at(-1).content.map(b => b.tool_use_id);
  assert.deepEqual(ids, ['a', 'b', 'c']);
});

test('buildAgenticHistory: Recherche-Antwort ohne alte Belegmarker, mit Quellen-Notiz', () => {
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat');
  const sid = newSession();
  db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sid);
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)`);
  ins.run(sid, 'user', 'Wann eröffnet?', null, '2026-01-01T00:00:01.000Z');
  ins.run(sid, 'assistant', 'Eröffnet 2016 [3]. Umbau 2019 [1, 4] folgte, siehe [Chronik](https://ex.org/a).',
    JSON.stringify({ mode: 'research', answer_sources: [{ url: 'https://ex.org/a', title: 'Chronik' }] }), '2026-01-01T00:00:02.000Z');
  ins.run(sid, 'user', 'Und der Umbau?', null, '2026-01-01T00:00:03.000Z');
  ins.run(sid, 'assistant', 'Der <cite index="2-1">Umbau 2019</cite> folgte.',
    JSON.stringify({ mode: 'research' }), '2026-01-01T00:00:04.000Z');
  ins.run(sid, 'user', 'Lies die Quelle genauer', null, '2026-01-01T00:00:05.000Z');
  const [a, b] = buildAgenticHistory(sid).filter(m => m.role === 'assistant').map(m => m.content);
  assert.match(a, /^Eröffnet 2016\. Umbau 2019 folgte, siehe \[Chronik\]\(https:\/\/ex\.org\/a\)\./, 'Markdown-Link bleibt');
  assert.match(a, /\[Quellen der vorigen Antwort .*\(1\) Chronik — https:\/\/ex\.org\/a\]/);
  assert.equal(b, 'Der Umbau 2019 folgte.');
  const { stripHistoryNote } = require('../../lib/chat-history-note');
  assert.equal(stripHistoryNote(`Antwort.\n\n[Quellen der vorigen Antwort (Verlauf — nicht in der Antwort wiedergeben; diese URLs sind lesbar): (1) X — https://x]`), 'Antwort.');
});

test('Synthese: Vorschlag erst im ZWEITEN Versuch, ohne final_answer → läuft trotzdem, parseFinal bekommt ctx', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('lookup', {}, 'z1')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('side_effect', { v: 9 }, 'z2')] }),
  ]);
  let parseCtx = null;
  const job = makeJob({
    prep: { maxToolIter: 1, collectTools: ['side_effect'] },
    config: { parseFinal: (finalText, logger, ctx) => { parseCtx = ctx; return JSON.parse(finalText).antwort; } },
  });
  const out = await runJob(job, newSession());
  assert.deepEqual(out.ci.effects, [9], 'Vorschlag aus dem zweiten Synthese-Versuch gesammelt');
  assert.ok(parseCtx && Array.isArray(parseCtx.effects), 'parseFinal bekommt den ctx des Laufs');
});

test('_handleChatPost: client_msg_id einer FREMDEN Session verrät keine job_id (Besitz vor Dedup)', () => {
  const { _handleChatPost } = require('../../routes/jobs/chat/shared');
  const sid = newSession();
  db.prepare(`UPDATE chat_messages SET client_msg_id = 'cm-1', job_id = 'job-geheim' WHERE session_id = ?`).run(sid);
  appUsers.createUser({ email: 'fremd@example.com' });
  let status = 200, body = null;
  const resStub = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  _handleChatPost({ body: { session_id: sid, message: 'x', client_msg_id: 'cm-1' }, session: { user: { email: 'fremd@example.com' } } }, resStub, {
    jobType: 'book-chat', kind: 'book', labelFn: () => ({ key: 'x' }), runFn: () => {},
  });
  assert.equal(status, 404, JSON.stringify(body));
  assert.ok(!JSON.stringify(body).includes('job-geheim'));
});

test('abgeschnittene Werkzeug-Runde: verworfene Aufrufe stehen als übersprungen im Verlauf, Synthese-Runde markiert', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'max_tokens', truncated: true, toolUses: [tu('side_effect', { v: 9 })] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'aus dem Gesammelten' })] }),
  ]);
  const job = makeJob();
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await job.run(jobId, newSession(), 1, 'Frage?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', j.error);
  const dropped = job.ctx().toolLog.find(e => e.name === 'side_effect');
  assert.equal(dropped.skipped, true);
  assert.equal(dropped.errorKey, 'chat.toolError.truncatedRound');
  assert.equal(dropped.iter, 2);
  const ci = JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id).context_info);
  assert.deepEqual(ci.tool_rounds.map(r => !!r.synth), [false, false, true], 'nur der Synthese-Turn trägt synth');
});

test('gescheiterter Lauf: Teil-Verlauf hängt an der Frage (run_failed), nicht am Modell-Verlauf', async () => {
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    if (n === 1) return res({ stopReason: 'tool_use', text: 'Ich schaue nach.', toolUses: [tu('lookup', { pattern: 'A' })] });
    throw Object.assign(new Error('job.error.aiTruncated'), { i18nParams: { max: 1 } });
  };
  const sid = newSession();
  const userMsgId = db.prepare(`SELECT id FROM chat_messages WHERE session_id = ? AND role = 'user'`).get(sid).id;
  db.prepare('UPDATE chat_messages SET context_info = ? WHERE id = ?').run(JSON.stringify({ book_chat_mode: 'full' }), userMsgId);
  const job = makeJob();
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await job.run(jobId, sid, userMsgId, 'Frage?', USER);
  assert.equal(jobs.get(jobId).status, 'error');
  const ci = JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(userMsgId).context_info);
  assert.equal(ci.book_chat_mode, 'full', 'bestehender Kontext der Frage bleibt');
  assert.equal(ci.run_failed.cancelled, false);
  assert.equal(ci.run_failed.error, 'job.error.aiTruncated');
  assert.deepEqual(ci.run_failed.errorParams, { max: 1 });
  assert.deepEqual(ci.run_failed.tool_calls.map(c => c.name), ['lookup']);
  assert.equal(ci.run_failed.tool_rounds[0].note, 'Ich schaue nach.');
  const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat/history');
  assert.ok(!JSON.stringify(buildAgenticHistory(sid)).includes('run_failed'), 'Modell sieht den Teil-Verlauf nicht');
});

test('gescheiterter Lauf ohne Runde: nichts an die Frage gehängt', async () => {
  ai.callAIWithTools = async () => { throw new Error('job.error.aiTruncated'); };
  const sid = newSession();
  const userMsgId = db.prepare(`SELECT id FROM chat_messages WHERE session_id = ? AND role = 'user'`).get(sid).id;
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await makeJob().run(jobId, sid, userMsgId, 'Frage?', USER);
  assert.equal(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(userMsgId).context_info, null);
});

test('roundStatus: Stand nach der Runde hängt als Text hinter den tool_results, der Hook sieht die Websuchen', async () => {
  const seen = [];
  const search = [
    { type: 'server_tool_use', id: 'ws1', name: 'web_search', input: { query: 'a' } },
    { type: 'web_search_tool_result', tool_use_id: 'ws1', content: [{ type: 'web_search_result', url: 'https://a.example', title: 'A' }] },
  ];
  const calls = mockCalls([
    res({ stopReason: 'tool_use', rawContentBlocks: search, toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const roundStatus = ({ webSearches }) => { seen.push(webSearches); return `Suchen: ${webSearches}`; };
  const out = await runJob(makeJob({ prep: { roundStatus } }), newSession());
  assert.equal(out.content, 'fertig');
  assert.deepEqual(seen, [1]);
  const last = calls[1].messages.at(-1);
  assert.equal(last.role, 'user');
  assert.equal(last.content[0].type, 'tool_result', 'tool_results bleiben vorn (Paarung)');
  assert.deepEqual(last.content.at(-1), { type: 'text', text: 'Suchen: 1' });
});

test('roundStatus: null → keine Zusatz-Nachricht', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  await runJob(makeJob({ prep: { roundStatus: () => null } }), newSession());
  assert.ok(calls[1].messages.at(-1).content.every(b => b.type === 'tool_result'));
});

test('serverToolDigest: Suchen aus der Code-Ausführung, Wiederholungen, Fehler von Suche und Code', () => {
  const { serverToolDigest } = require('../../routes/jobs/agentic-chat/tool-view');
  assert.equal(serverToolDigest([{ type: 'text', text: 'x' }]), null, 'ohne Server-Werkzeug kein Eintrag');
  const caller = { type: 'code_execution_20250825', tool_id: 'ce1' };
  const d = serverToolDigest([
    { type: 'server_tool_use', id: 'ce1', name: 'code_execution', input: { code: '…' } },
    { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'TCS layoffs' }, caller },
    { type: 'web_search_tool_result', tool_use_id: 's1', caller, content: [] },
    { type: 'server_tool_use', id: 's2', name: 'web_search', input: { query: 'TCS layoffs' } },
    { type: 'web_search_tool_result', tool_use_id: 's2', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
    { type: 'code_execution_tool_result', tool_use_id: 'ce1', content: { type: 'code_execution_result', return_code: 1, stderr: 'Traceback …\nTimeoutError: search', stdout: '' } },
    { type: 'server_tool_use', id: 'ce2', name: 'code_execution', input: {} },
    { type: 'code_execution_tool_result', tool_use_id: 'ce2', content: { type: 'code_execution_tool_result_error', error_code: 'execution_time_exceeded' } },
  ]);
  assert.equal(d.searches, 2);
  assert.equal(d.viaCode, 1);
  assert.deepEqual(d.repeated, [{ query: 'TCS layoffs', n: 2 }]);
  assert.deepEqual(d.searchErrors, ['max_uses_exceeded']);
  assert.equal(d.codeRuns, 2);
  assert.deepEqual(d.codeErrors, ['rc=1: TimeoutError: search', 'execution_time_exceeded']);
  assert.match(d.line, /web_search×2 \(1 aus Code\)/);
  assert.match(d.line, /wiederholt: «TCS layoffs»×2/);
  assert.match(d.line, /max_uses_exceeded/);
  assert.match(d.line, /execution_time_exceeded/);
});

test('Synthese-Turn verlangt final_answer (forceTool), Werkzeug-Runden nicht', async () => {
  const opts = [];
  let n = 0;
  ai.callAIWithTools = async (_m, _s, _t, _p, _mx, _sig, _prov, o) => {
    opts.push(o?.forceTool ?? null);
    n++;
    if (n === 1) return res({ stopReason: 'tool_use', toolUses: [tu('lookup')] });
    return res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] });
  };
  const out = await runJob(makeJob({ prep: { maxToolIter: 1 } }), newSession());
  assert.equal(out.content, 'fertig');
  assert.deepEqual(opts, [null, 'final_answer']);
});

// Ein denkendes Modell (Qwen mit Thinking, Claude adaptiv) schweigt in seiner
// Denkphase minutenlang — ohne eigenen Status steht die Zeile auf «Werkzeuge 1/4 …».
test('Denkphase einer Runde steht in der Statuszeile, erster Output nimmt sie zurück', async () => {
  const seen = [];
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  jobs.get(jobId).status = 'running';
  const snap = () => { const j = jobs.get(jobId); seen.push([j.statusText, j.statusParams]); };
  ai.callAIWithTools = async (_m, _s, _t, onProgress) => {
    onProgress({ chars: 0, tokIn: 50, thinking: true });
    snap();
    onProgress({ chars: 20, tokIn: 50 });
    snap();
    return res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] });
  };
  await makeJob().run.call(null, jobId, newSession(), 1, 'Frage?', USER);
  assert.deepEqual(seen[0], ['job.phase.agentThinking', { current: 1, total: 4 }]);
  assert.deepEqual(seen[1], ['job.phase.agentTools', { current: 1, total: 4 }]);
});

test('unbeantwortete Frage (Lauf abgebrochen) + Nachtrag: das Modell sieht beide im aktuellen Turn', async () => {
  const calls = mockCalls([res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] })]);
  const sid = newSession(); // 'Frage?' ohne Antwort — der Lauf dazu wurde abgebrochen
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', ?, datetime('now', '+1 second'))`);
  const nachtragId = ins.run(sid, 'ich meinte kapitelbewertung').lastInsertRowid;
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await makeJob().run(jobId, sid, nachtragId, 'ich meinte kapitelbewertung', USER);
  assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
  const msgs = calls[0].messages;
  const text = (m) => (typeof m.content === 'string' ? m.content : m.content.map(b => b.text).join(''));
  assert.equal(msgs.at(-1).role, 'user');
  assert.match(text(msgs.at(-1)), /FRÜHERE NACHRICHT OHNE ANTWORT ===\n\nFrage\?[\s\S]*AKTUELLE NACHRICHT ===\n\nich meinte kapitelbewertung/, 'ursprüngliche Frage bleibt erhalten, gekennzeichnet');
  for (let i = 1; i < msgs.length; i++) assert.notEqual(msgs[i].role, msgs[i - 1].role, `Rollen-Folge bei ${i}`);
});

test('erneut getippte, gleichlautende Frage nach Abbruch erscheint nur einmal', async () => {
  const calls = mockCalls([res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'ok' })] })]);
  const sid = newSession();
  const id = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Frage?', datetime('now', '+1 second'))`).run(sid).lastInsertRowid;
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await makeJob().run(jobId, sid, id, 'Frage?', USER);
  const msgs = calls[0].messages;
  const text = (m) => (typeof m.content === 'string' ? m.content : m.content.map(b => b.text).join(''));
  assert.equal(msgs.length, 1);
  assert.equal(text(msgs[0]).match(/Frage\?/g).length, 1);
});

// Prod 22.12.: das Modell rief `code_execution` parallel zu drei Client-Werkzeugen, die
// API stoppte mit tool_use ohne Code-Ergebnis. Unverändert zurückgespielt lehnt die
// Folge-Anfrage mit 400 «code_execution tool use … without a corresponding
// code_execution_tool_result» ab.
test('Werkzeug-Runde: offener Server-Aufruf (code_execution ohne Ergebnis) geht nicht in die nächste Runde', async () => {
  const look = tu('lookup');
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [look], rawContentBlocks: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: 'Ich prüfe …' },
      { type: 'server_tool_use', id: 'srv1', name: 'code_execution', input: { code: 'x' } },
      { type: 'tool_use', id: look.id, name: 'lookup', input: {} },
    ] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const out = await runJob(makeJob(), newSession());
  assert.equal(out.content, 'fertig');
  const turn = calls[1].messages.find(m => m.role === 'assistant');
  assert.ok(!turn.content.some(b => b.type === 'server_tool_use'), 'offener Aufruf fällt weg');
  assert.ok(turn.content.some(b => b.type === 'tool_use' && b.id === look.id), 'Client-Aufruf bleibt (Paarung mit tool_result)');
  assert.equal(turn.content[0].type, 'thinking', 'Denkblock VOR dem entfernten Aufruf bleibt');
});

// Ruft das Modell web_search zusammen mit eigenen Werkzeugen, stoppt die API für diese,
// ohne die Suche laufen zu lassen. Sie fällt aus dem Verlauf — ohne Meldung stellte das
// Modell sie erneut, und jede verfallene Suche zählte gegen Deckel und Kosten.
test('Werkzeug-Runde: nicht ausgeführte Web-Suche zählt nicht, steht als solche im Verlauf und wird dem Modell gemeldet', async () => {
  const calls = mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')], rawContentBlocks: [
      { type: 'server_tool_use', id: 'ok1', name: 'web_search', input: { query: 'Aare 2005' } },
      { type: 'web_search_tool_result', tool_use_id: 'ok1', content: [{ type: 'web_search_result', url: 'https://a.ch', title: 'A' }] },
      { type: 'server_tool_use', id: 'offen1', name: 'web_search', input: { query: 'Hochwasser Olten' } },
    ] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'fertig' })] }),
  ]);
  const seen = [];
  const job = makeJob({ prep: { roundStatus: (i) => { seen.push(i); return 'STAND'; } } });
  const jobId = createJob('research-chat', BOOK, USER, 'x');
  jobs.get(jobId).status = 'running';
  await job.run(jobId, newSession(), 1, 'Frage?', USER);
  assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
  assert.equal(seen[0].webSearches, 1);
  assert.deepEqual(seen[0].unrunSearches, ['Hochwasser Olten']);
  assert.equal(db.prepare('SELECT web_searches FROM job_runs WHERE job_id = ?').get(jobId).web_searches, 1, 'nicht bezahlt gebucht');
  const row = job.ctx().toolLog.filter(e => e.name === 'web_search')[1];
  assert.equal(row.skipped, true);
  assert.equal(row.errorKey, 'chat.toolError.searchNotRun');
  assert.equal(calls.length, 2);
});

test('_roundAssistantTurn: vollständige Paare und programmatische Aufrufe bleiben, Denkblock danach fällt mit', () => {
  const { _roundAssistantTurn } = require('../../routes/jobs/agentic-chat/helpers');
  const paired = [
    { type: 'server_tool_use', id: 'c1', name: 'code_execution', input: {} },
    { type: 'code_execution_tool_result', tool_use_id: 'c1', content: {} },
    { type: 'tool_use', id: 't1', name: 'lookup', input: {} },
  ];
  assert.equal(_roundAssistantTurn(paired), paired, 'nichts offen → unverändert (selbe Referenz)');
  const programmatic = [
    { type: 'server_tool_use', id: 'c2', name: 'code_execution', input: {} },
    { type: 'tool_use', id: 't2', name: 'lookup', input: {}, caller: { type: 'code_execution_20250825', tool_id: 'c2' } },
  ];
  assert.equal(_roundAssistantTurn(programmatic), programmatic, 'wartet auf unsere tool_results → nicht offen');
  const interleaved = _roundAssistantTurn([
    { type: 'thinking', thinking: '', signature: 'a' },
    { type: 'server_tool_use', id: 'c3', name: 'code_execution', input: {} },
    { type: 'thinking', thinking: '', signature: 'b' },
    { type: 'tool_use', id: 't3', name: 'lookup', input: {} },
  ]);
  assert.deepEqual(interleaved.map(b => b.type), ['tool_use']);
});

// ── Fertige Antwort als Text neben einem Vorschlag (prep.answerBesideCollect) ──
const LONG = 'Am besten passt der Schluss des Kapitels, weil dort der Entscheid fällt. '.repeat(12).trim();
const besidePrep = { collectTools: ['side_effect'], answerBesideCollect: true };
const beside = (over = {}) => res({ stopReason: 'tool_use', text: LONG, toolUses: [tu('side_effect', { v: 'idee' })], ...over });
const later = () => res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'nochmals' })] });

test('Antwort neben Vorschlag: der Text ist die Antwort, keine zweite Runde', async () => {
  const calls = mockCalls([beside(), later()]);
  const out = await runJob(makeJob({ prep: besidePrep }), newSession());
  assert.equal(out.content, LONG);
  assert.equal(out.ci.stop, 'prose');
  assert.deepEqual(out.ci.effects, ['idee']);
  assert.equal(calls.length, 1);
});

test('Antwort neben Vorschlag: Zwischenstand, Lese-Werkzeug, Fehlschlag oder ohne opt-in → nächste Runde', async () => {
  const cases = [
    ['kurzer Text', beside({ text: 'Ich halte die Idee fest.' }), { prep: besidePrep }],
    ['Lese-Werkzeug dabei', beside({ toolUses: [tu('side_effect', { v: 'x' }), tu('lookup')] }), { prep: besidePrep }],
    ['Vorschlag abgelehnt', beside(), { prep: besidePrep, toolResult: () => ({ error: 'nein', errorKey: 'chat.toolError.invalidParam' }) }],
    ['ohne opt-in', beside(), { prep: { collectTools: ['side_effect'] } }],
  ];
  for (const [label, first, over] of cases) {
    const calls = mockCalls([first, later()]);
    const out = await runJob(makeJob(over), newSession());
    assert.equal(out.content, 'nochmals', label);
    assert.equal(calls.length, 2, label);
  }
});

// ── Werkzeug-Aufruf als Text statt als tool_use (./agentic-chat/leaked-calls.js) ──
const LEAK_TOOLS = [
  { name: 'side_effect', input_schema: { type: 'object', properties: { v: { type: 'string' }, n: { type: 'integer' }, list: { type: 'array' } } } },
  { name: 'lookup' }, FINAL,
];
const leak = (name, params) => `<invoke name="${name}">\n${Object.entries(params).map(([k, v]) => `<parameter name="${k}">${v}</parameter>`).join('\n')}\n</invoke>`;
const leakPrep = { tools: LEAK_TOOLS, collectTools: ['side_effect'] };

test('Sammel-Werkzeug als Text in der Prosa-Antwort: Aufruf läuft, Markup fehlt in der Antwort', async () => {
  const calls = mockCalls([res({ text: `Die Antwort.\n\n${leak('side_effect', { v: 'Durfte er die Waffe behalten?' })}` })]);
  const out = await runJob(makeJob({ prep: leakPrep }), newSession());
  assert.equal(out.content, 'Die Antwort.');
  assert.deepEqual(out.ci.effects, ['Durfte er die Waffe behalten?']);
  assert.equal(out.ci.stop, 'prose');
  assert.equal(calls.length, 1, 'keine zusätzliche Runde');
});

test('Als Text geschriebene Aufrufe: Hülle, mehrere, fehlendes Ende, Typen nach Schema', async () => {
  const inputs = [];
  const text = `A\n<function_calls>\n${leak('side_effect', { v: '7', n: '7', list: '["x"]' })}\n</function_calls>\nB\n<invoke name="side_effect">\n<parameter name="v">offen`;
  mockCalls([res({ text })]);
  const out = await runJob(makeJob({ prep: leakPrep, toolResult: (_n, input) => { inputs.push(input); return { ok: true }; } }), newSession());
  assert.equal(out.content, 'A\n\nB');
  assert.deepEqual(inputs, [{ v: '7', n: 7, list: ['x'] }, { v: 'offen' }]);
});

test('Lese-Werkzeug als Text: der Text davor ist keine Antwort → Synthese', async () => {
  mockCalls([
    res({ text: `Ich schaue nach.\n${leak('lookup', { q: 'x' })}` }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'gerettet' })] }),
  ]);
  const job = makeJob({ prep: leakPrep });
  const out = await runJob(job, newSession());
  assert.equal(out.content, 'gerettet');
  assert.deepEqual(job.executed, []);
});

test('final_answer als Text: sein Inhalt ist die Antwort', async () => {
  mockCalls([res({ text: `Moment.\n${leak('final_answer', { antwort: 'Inhalt' })}` })]);
  const out = await runJob(makeJob({ prep: leakPrep }), newSession());
  assert.equal(out.content, 'Inhalt');
  assert.equal(out.ci.stop, 'final_answer');
});

test('Synthese-Turn in Prosa mit Aufruf als Text: gleiche Behandlung, Text bleibt die Antwort', async () => {
  mockCalls([
    res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }),
    res({ text: `Antwort.\n${leak('side_effect', { v: 'q' })}\n${leak('lookup', { q: 'x' })}` }),
  ]);
  const out = await runJob(makeJob({ prep: { ...leakPrep, maxToolIter: 1 } }), newSession());
  assert.equal(out.content, 'Antwort.');
  assert.deepEqual(out.ci.effects, ['q']);
});

test('Markup eines nicht angebotenen Namens bleibt Text der Antwort', async () => {
  const text = `Beispiel: ${leak('irgendwas', { a: 'b' })}`;
  mockCalls([res({ text })]);
  const out = await runJob(makeJob({ prep: leakPrep }), newSession());
  assert.equal(out.content, text);
});

test('Text neben Vorschlag mit ausgeschriebenem Lese-Aufruf: nichts davon läuft, nächste Runde', async () => {
  const text = `${LONG}\n${leak('side_effect', { v: 'geschrieben' })}\n${leak('lookup', { q: 'x' })}`;
  const calls = mockCalls([beside({ text }), later()]);
  const out = await runJob(makeJob({ prep: { ...leakPrep, answerBesideCollect: true } }), newSession());
  assert.equal(out.content, 'nochmals');
  assert.deepEqual(out.ci.effects, ['idee']);
  assert.equal(calls.length, 2);
});

// Zweite Form: echtes final_answer, aber das Aufruf-Markup hängt im Feld `antwort`.
const finalWith = (antwort, over = {}) => res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort, ...over })] });

test('final_answer mit Markup-Rest am Ende der antwort: Rest fällt weg', async () => {
  for (const tail of ['</antwort>\n</invoke>', '</parameter>\n</invoke>\n</function_calls>', '\n</invoke>']) {
    mockCalls([finalWith(`Die Antwort.${tail}`)]);
    assert.equal((await runJob(makeJob({ prep: leakPrep }), newSession())).content, 'Die Antwort.', tail);
  }
});

test('final_answer: im Text gelandete Felder und Vorschläge kommen an, gesetzte Felder bleiben', async () => {
  const tools = [LEAK_TOOLS[0], { name: 'final_answer', input_schema: { type: 'object', properties: { antwort: { type: 'string' }, zitate: { type: 'array' } } } }];
  const text = `Antwort.</antwort>\n<parameter name="zitate">[{"page_id":1,"quote":"q"}]</parameter>\n</invoke>\n${leak('side_effect', { v: 'idee' })}`;
  for (const [over, want] of [[{}, [{ page_id: 1, quote: 'q' }]], [{ zitate: [] }, []]]) {
    mockCalls([finalWith(text, over)]);
    let seen = null;
    const job = makeJob({ prep: { ...leakPrep, tools }, config: { consumeFinalAnswer: ({ finalUse }) => { seen = finalUse.input; return JSON.stringify({ antwort: finalUse.input.antwort }); } } });
    const out = await runJob(job, newSession());
    assert.equal(out.content, 'Antwort.');
    assert.deepEqual(seen.zitate, want);
    assert.deepEqual(out.ci.effects, ['idee']);
  }
});

test('final_answer im Synthese-Turn: Markup-Rest fällt ebenso weg', async () => {
  mockCalls([res({ stopReason: 'tool_use', toolUses: [tu('lookup')] }), finalWith('Synthese.</antwort>\n</invoke>')]);
  assert.equal((await runJob(makeJob({ prep: { ...leakPrep, maxToolIter: 1 } }), newSession())).content, 'Synthese.');
});

test('final_answer: Markup mitten im Satz ist Inhalt und bleibt stehen', async () => {
  const text = 'Das Tag </invoke> schliesst den Aufruf.';
  mockCalls([finalWith(text)]);
  assert.equal((await runJob(makeJob({ prep: leakPrep }), newSession())).content, text);
});

// ── Prosa-Abschluss mit serverseitiger Suche (./server-prose.js) ──────────────
const _searchBlocks = (...urls) => [
  { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } },
  { type: 'web_search_tool_result', tool_use_id: 's1', content: urls.map(url => ({ type: 'web_search_result', url, title: url })) },
];
const _seg = (text, ...urls) => ({ text, urls });

test('Prosa nach Server-Suchen: Zwischenstände stehen im Verlauf statt in der Antwort, Belege als Marker', async () => {
  mockCalls([res({
    text: 'Ich suche das Baujahr.Ich suche gezielter.Das Haus ist 1993 fertig.\n\nMehr.',
    rawContentBlocks: _searchBlocks('https://a.ch', 'https://b.ch', 'https://a.ch'),
    textParts: [[_seg('Ich suche das Baujahr.')], [_seg('Ich suche gezielter.')],
      [_seg('Das Haus ist '), _seg('1993 fertig.\n\n', 'https://b.ch', 'https://a.ch', 'https://fremd.ch'), _seg('Mehr.')]],
  })]);
  const job = makeJob();
  const { content, ci } = await runJob(job, newSession());
  assert.equal(content, 'Das Haus ist <cite index="2,1">1993 fertig.</cite>\n\nMehr.');
  // Das Frontend muss den Marker erkennen (sonst steht er als Text in der Antwort).
  const { citedSources } = await import('../../public/js/chat/research-chat-render.js');
  assert.deepEqual(citedSources(content, [{ url: 'https://a.ch' }, { url: 'https://b.ch' }]).map(q => q.url), ['https://a.ch', 'https://b.ch']);
  assert.equal(ci.stop, 'prose');
  assert.deepEqual(job.ctx().citedUrls, ['https://b.ch', 'https://a.ch']);
  assert.equal(ci.tool_rounds[0].note, 'Ich suche das Baujahr. Ich suche gezielter.');
});

test('Belege eines Zwischentexts gehören nicht zur späteren final_answer', async () => {
  for (const prep of [{ collectTools: ['side_effect'] }, { collectTools: ['side_effect'], answerBesideCollect: true }]) {
    mockCalls([
      res({
        stopReason: 'tool_use', text: 'Zwischenstand.', toolUses: [tu('side_effect', { v: 'x' })],
        rawContentBlocks: _searchBlocks('https://a.ch'), textParts: [[_seg('Zwischenstand.', 'https://a.ch')]],
      }),
      res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'Fertig.' })] }),
    ]);
    const job = makeJob({ prep });
    assert.equal((await runJob(job, newSession())).content, 'Fertig.');
    assert.deepEqual(job.ctx().citedUrls, []);
  }
});

test('Belege eines unfertigen Textes gehören nicht zur Synthese', async () => {
  mockCalls([
    res({
      text: 'x', rawContentBlocks: _searchBlocks('https://a.ch'),
      textParts: [[_seg('Ich schaue nach.', 'https://a.ch'), _seg(`\n${leak('lookup', { q: 'x' })}`)]],
    }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'Fertig.' })] }),
  ]);
  const job = makeJob({ prep: leakPrep });
  assert.equal((await runJob(job, newSession())).content, 'Fertig.');
  assert.deepEqual(job.ctx().citedUrls, []);
});

test('Prosa nach Server-Suchen: ein längerer Textteil vor der letzten Suche ist Antwort und bleibt', async () => {
  const lang = 'Der Bau stammt aus dem Jahr 1993. '.repeat(12).trim();
  mockCalls([res({
    text: 'x', rawContentBlocks: _searchBlocks('https://a.ch'),
    textParts: [[_seg('Ich suche.')], [_seg(lang)], [_seg('Nachtrag.')]],
  })]);
  const { content } = await runJob(makeJob(), newSession());
  assert.equal(content, `${lang}\n\nNachtrag.`);
});

test('Server-Suche ohne Text danach: der Zwischenstand ist keine Antwort → Synthese', async () => {
  const calls = mockCalls([
    res({ text: 'Ich suche.', rawContentBlocks: _searchBlocks('https://a.ch'), textParts: [[_seg('Ich suche.')], []] }),
    res({ stopReason: 'tool_use', toolUses: [tu('final_answer', { antwort: 'Fertig.' })] }),
  ]);
  const { content } = await runJob(makeJob(), newSession());
  assert.equal(calls.length, 2);
  assert.match(JSON.stringify(calls[1]), /web_search_tool_result.*https:\/\/a\.ch/, 'die Synthese sieht die bezahlten Treffer');
  assert.equal(content, 'Fertig.');
});

test('Abgebrochene Runde mit Server-Suche: bezahlt, aber keine Verlaufszeile ohne Suchbegriff', () => {
  const { makeRunLog } = require('../../routes/jobs/agentic-chat/run-log');
  const log = makeRunLog({ jobId: 'x', updateJob: () => {} });
  const state = { rounds: 0, webSearches: 0, webQueries: [], webResults: [], unrunSearches: [] };
  log.serverWeb({ aborted: true, rawContentBlocks: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }] }, state);
  assert.equal(state.webSearches, 1);
  assert.deepEqual([log.toolLog.length, state.webQueries.length], [0, 0]);
});
