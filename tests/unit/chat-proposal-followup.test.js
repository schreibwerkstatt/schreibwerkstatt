'use strict';
// Angekündigter, nie abgegebener Vorschlag: Erkennung (agentic-chat/announced-proposals.js)
// und Nachfrage (agentic-chat/proposal-followup.js) durch den echten Loop, KI gemockt.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('proposal-followup');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const ai = require('../../lib/ai');
const { createJob, jobs } = require('../../routes/jobs/shared');
const { makeAgenticChatJob } = require('../../routes/jobs/agentic-chat');
const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat/history');
const { announcedProposal } = require('../../routes/jobs/agentic-chat/announced-proposals');

const USER = 'followup@example.com';
const BOOK = 81055;
appUsers.createUser({ email: USER });
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'F', datetime('now'), datetime('now'))`).run(BOOK);

test('Erkennung: behauptete Abgabe', () => {
  for (const [s, kind] of [
    ['Ich habe zu beiden Punkten unten eine Pendenz an diesem Abschnitt angeboten.', 'idee'],
    ['Unten findest du zwei Pendenzen für die Stelle.', 'idee'],
    ['Ich habe die Idee als Notiz angelegt.', 'idee'],
    ['Dazu lege ich dir eine Idee am Kapitel an.', 'idee'],
    ['I have added two ideas below.', 'idee'],
    ['Einen Fakten-Eintrag mit den Fristen habe ich dir fürs Archiv vorgeschlagen.', 'any'],
    ['Für den Eintrag liegt ein Ergänzungsvorschlag bereit.', 'any'],
  ]) assert.equal(announcedProposal(`Kurz gesagt: Nein.\n\n${s}`), kind, s);
});

test('Erkennung: Angebot, Frage, Verneinung, früherer Stand, Zitat sind keine Abgabe', () => {
  for (const s of [
    'Wenn du willst, lege ich dazu eine Idee an.',
    'Soll ich das als Pendenz festhalten?',
    'Neue Vorschläge habe ich diesmal keine abgegeben.',
    'Die Pendenz liegt schon unter meiner früheren Antwort bereit.',
    'Stefan sagt: «Ich habe eine Idee angelegt.»',
    'Ich habe in deine offenen Ideen geschaut.',
    'Die Idee ist gut.',
    '', null,
  ]) assert.equal(announcedProposal(s), null, String(s));
});

const PROMISE = 'Kurz: Nein. Ich habe unten eine Pendenz an diesem Abschnitt angeboten.';
const TOOLS = [{ name: 'lookup' }, { name: 'propose_idee' }, { name: 'propose_recherche' }, { name: 'final_answer' }];
const res = (over) => ({
  text: '', toolUses: [], rawContentBlocks: [], stopReason: 'end_turn',
  tokensIn: 100, tokensOut: 10, truncated: false, model: 'claude-sonnet-4-6', ...over,
});
const tu = (name, input = {}) => ({ id: `${name}_1`, name, input });
const prose = (text) => res({ text, rawContentBlocks: [{ type: 'text', text }] });
const uses = (...toolUses) => res({ stopReason: 'tool_use', toolUses, rawContentBlocks: toolUses.map(t => ({ type: 'tool_use', ...t })) });

async function run(seq, { prep = {}, config = {} } = {}) {
  const calls = [];
  ai.callAIWithTools = async (messages) => {
    calls.push(structuredClone(messages));
    const next = seq.shift();
    if (!next) throw new Error('Mock-Sequenz erschöpft');
    return next;
  };
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
    VALUES (?, 'book', ?, 'T', datetime('now'), datetime('now'))`).run(BOOK, USER).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Frage?', datetime('now'))`).run(sid);
  const job = makeAgenticChatJob({
    startLabel: 'Test', errLabel: 'Test', callProvider: 'claude', resolveProvider: () => 'claude',
    loadSession: (id) => db.prepare(`SELECT cs.*, b.name AS book_name FROM chat_sessions cs JOIN books b ON b.book_id = cs.book_id WHERE cs.id = ?`).get(id),
    prepare: async () => ({
      systemPrompt: [{ text: 'sys' }], tools: TOOLS, maxToolIter: 4, tokenBudget: 1_000_000, forceFinalInstruction: 'FORCE',
      collectTools: ['propose_idee', 'propose_recherche'], ctx: { proposals: [] }, ...prep,
    }),
    executeTool: async (name, input, ctx) => {
      if (name === 'propose_idee') ctx.proposals.push({ type: 'idee_create', fields: { content: input.content } });
      return { ok: true };
    },
    consumeFinalAnswer: ({ finalUse }) => JSON.stringify({ antwort: finalUse.input?.antwort ?? '' }),
    parseFinal: (t) => JSON.parse(t).antwort,
    buildContextInfo: ({ ctx, stopReason }) => ({ stop: stopReason, proposals: ctx.proposals }),
    buildSummary: () => 's', ...config,
  });
  const jobId = createJob('book-chat', BOOK, USER, 'x');
  await job(jobId, sid, 1, 'Frage?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  const msg = db.prepare('SELECT content, context_info, tokens_in FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  return { calls, sid, content: msg.content, tokensIn: msg.tokens_in, ci: JSON.parse(msg.context_info) };
}

test('Prosa-Antwort mit angekündigter Pendenz: Nachfrage holt sie, die Antwort bleibt', async () => {
  const out = await run([prose(PROMISE), uses(tu('propose_idee', { content: 'Prüfen' }))]);
  assert.equal(out.calls.length, 2);
  assert.deepEqual(out.ci.proposals.map(p => p.fields.content), ['Prüfen']);
  assert.equal(out.ci.missing_proposal, undefined);
  assert.equal(out.content, PROMISE);
  assert.equal(out.tokensIn, 200, 'Nachfrage ist gebucht');
  const [answer, ask] = out.calls[1].slice(-2);
  assert.equal(answer.role, 'assistant');
  assert.match(ask.content.at(-1).text, /`propose_idee`/);
  assert.doesNotMatch(ask.content.at(-1).text, /propose_recherche/);
});

test('final_answer mit angekündigter Pendenz: Aufruf bekommt sein tool_result, dann die Nachfrage', async () => {
  const out = await run([uses(tu('final_answer', { antwort: PROMISE })), uses(tu('propose_idee', { content: 'P' }))]);
  assert.equal(out.calls[1].at(-1).content[0].tool_use_id, 'final_answer_1');
  assert.equal(out.ci.proposals.length, 1);
  assert.equal(out.ci.stop, 'final_answer');
});

test('Nachfrage ohne Ergebnis oder mit Fehler: Hinweis und Verlaufs-Notiz, genau eine Nachfrage', async () => {
  for (const second of [[prose('Gern geschehen.')], []]) {
    const out = await run([prose(PROMISE), ...second]);
    assert.equal(out.calls.length, 2);
    assert.equal(out.ci.missing_proposal, 'idee');
    assert.equal(out.content, PROMISE);
    assert.match(buildAgenticHistory(out.sid).at(-1).content, /\[Nicht abgegeben .*existiert nicht\.\]/);
  }
});

test('«KEINE»: nichts gemeint, kein Hinweis', async () => {
  const out = await run([prose(PROMISE), prose('KEINE')]);
  assert.equal(out.ci.missing_proposal, undefined);
});

test('Keine Nachfrage: Vorschlag liegt vor, oder nichts angekündigt', async () => {
  const done = await run([uses(tu('propose_idee', { content: 'P' })), prose(PROMISE)]);
  assert.equal(done.calls.length, 2);
  assert.equal(done.ci.proposals.length, 1);
  assert.equal((await run([prose('Nein.')])).calls.length, 1);
});

test('Kosten-Deckel erreicht: kein weiterer Call, nur der Hinweis', async () => {
  const out = await run([prose(PROMISE)], { prep: { inputTokenCap: 100 } });
  assert.equal(out.calls.length, 1);
  assert.equal(out.ci.missing_proposal, 'idee');
});

test('Ohne propose_idee (Recherche-Chat über SearXNG): Ideen aus final_answer.ideen', async () => {
  const out = await run([prose(PROMISE), uses(tu('final_answer', { antwort: 'x', ideen: [{ inhalt: 'P' }] }))], {
    prep: { tools: [{ name: 'lookup' }, { name: 'final_answer' }], collectTools: ['propose_idee'] },
    config: { collectFromFinal: ({ finalUse, ctx }) => ctx.proposals.push(...finalUse.input.ideen.map(i => ({ type: 'idee_create', fields: { content: i.inhalt } }))) },
  });
  assert.equal(out.ci.proposals.length, 1);
  assert.equal(out.content, PROMISE);
});

test('Hinweis unter der Antwort: chatStopNote nennt den fehlenden Vorschlag', async () => {
  const { chatStopNote } = await import('../../public/js/chat/tool-log.js');
  assert.equal(chatStopNote({ missing_proposal: 'idee' }, k => k), 'chat.missingIdee');
  assert.equal(chatStopNote({ missing_proposal: 'any', stop_reason: 'max_iter' }, k => k), 'chat.stopMaxIter chat.missingProposal');
  assert.equal(chatStopNote({ stop_reason: 'prose' }, k => k), '');
});

test('Recherche-Chat: Pendenzen nur über propose_idee, final_answer.ideen nur ohne das Werkzeug', async () => {
  const P = await import('../../public/js/prompts.js');
  const ideen = (mode) => P.buildResearchChatTools({ webSearchMode: mode }).find(t => t.name === 'final_answer').input_schema.properties.ideen;
  assert.equal(ideen('anthropic'), undefined);
  assert.ok(ideen('searxng'));
  const block = (toolNames) => P.buildResearchWritingContextBlock({ kind: 'page', id: 77, name: 'A' }, { toolNames });
  assert.match(block(['propose_idee']), /`propose_idee` mit `page_id` 77/);
  assert.match(block([]), /final_answer\.ideen/);
});
