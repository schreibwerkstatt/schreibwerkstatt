'use strict';
// Ideen-Chat-Job (routes/jobs/ideen-chat.js) einmal komplett mit gemocktem
// Provider: System-Prompt trägt Ideen + Gliederung + Stufen, Werkzeugsatz =
// Lese-Teilmenge des Buch-Chats + propose_*, ein Vorschlag landet in
// context_info.proposals, die Ideen bleiben unverändert. Dazu der klassische
// Pfad und der Laufzeit-Rückfall.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('ideen-chat-job');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const ideenDb = require('../../db/ideen');
const appSettings = require('../../lib/app-settings');
const ai = require('../../lib/ai');
const { createJob, jobs } = require('../../routes/jobs/shared');
const { runIdeenChatJob, runIdeenChatJobDispatch } = require('../../routes/jobs/ideen-chat');
const { proposalChatJobContract } = require('./_helpers/proposal-chat-contract');

const USER = 'ideenjob@example.com';
const BOOK = 81201;
const NOW = '2026-01-01T00:00:00.000Z';
appUsers.createUser({ email: USER });
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Ideenbuch', ?, ?)`).run(BOOK, NOW, NOW);
appSettings.set('ai.provider', 'claude');
const ch = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(BOOK, 'Anfang').lastInsertRowid;
const PAGE = 8120101;
db.prepare(`INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, updated_at) VALUES (?, ?, ?, 'Szene eins', '<p>Sie schliesst die Tür ab.</p>', ?)`).run(PAGE, BOOK, ch, NOW);
const idee = ideenDb.createIdee({ bookId: BOOK, pageId: PAGE, userEmail: USER, content: 'Tür abschliessen lassen' });
const bookIdee = ideenDb.createIdee({ bookId: BOOK, userEmail: USER, content: 'Nachbarin einführen' });

function newSession() {
  const id = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
                         VALUES (?, 'ideen', ?, 'T', ?, ?)`).run(BOOK, USER, NOW, NOW).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Erledigt?', ?)`).run(id, NOW);
  return id;
}

const res = (over) => ({
  text: '', toolUses: [], rawContentBlocks: [], stopReason: 'end_turn',
  tokensIn: 100, tokensOut: 10, truncated: false, model: 'claude-sonnet-4-6', ...over,
});
const statusOf = (id) => db.prepare('SELECT status FROM ideen WHERE id = ?').get(id).status;

// Gemeinsamer Vertrag mit dem Plot-Chat (agentisch, Nur-Vorschläge, klassisch,
// Laufzeit-Rückfall) — hier mit Ideen-Fixtures und Ideen-Erwartungen.
proposalChatJobContract({
  name: 'Ideen-Chat', jobType: 'ideen-chat', mode: 'ideen', i18nChat: 'ideenBoard.chat',
  ai, appSettings, db, createJob, jobs, bookId: BOOK, user: USER, newSession, frage: 'Erledigt?',
  run: runIdeenChatJob, dispatch: runIdeenChatJobDispatch,
  agent: {
    // Erledigt-Vorschlag mit Beleg aus dem Abschnittstext.
    toolUse: { name: 'propose_idee', input: {
      idee_id: idee, status: 'erledigt', beleg: 'Sie schliesst die Tür ab.', beleg_page_id: PAGE, begruendung: 'steht im Text',
    } },
    antwort: 'Eine Pendenz ist erledigt.',
    type: 'idee_update',
    snapshot: () => statusOf(idee),
    assertUnchanged: (st) => assert.equal(statusOf(idee), st, 'Vorschlag schreibt nicht'),
    checkPrompt: ({ preface, tools }) => {
      assert.match(preface, new RegExp(`\\[#${idee}\\] \\(offen\\) · «Tür abschliessen lassen»`));
      assert.match(preface, new RegExp(`\\[#${bookIdee}\\]`));
      assert.match(preface, new RegExp(`Abschnitt \\[page#${PAGE}\\] «Szene eins»`));
      assert.match(preface, /AKTIVE STUFEN DIESES BUCHES/);
      assert.ok(tools.includes('get_pages'));
      assert.ok(tools.includes('propose_idee_link'));
      assert.ok(!tools.includes('list_ideen'), 'Ideen stehen im Prompt, kein Werkzeug dafür');
      // Doppelungen sind eine Pendenz-Quelle des Ideen-Chats, aber nur mit Redundanz-Lauf:
      // ohne Daten im Buch wird das Werkzeug nicht angeboten (chat-tools AVAILABILITY).
      assert.ok(!tools.includes('list_redundancies'), 'ohne Redundanz-Lauf nicht angeboten');
    },
    checkProposal: (p) => assert.equal(p.beleg.page_id, PAGE),
  },
  proposalsOnly: { toolUse: { name: 'propose_idee', input: { idee_id: bookIdee, chapter_id: ch, begruendung: 'passt' } } },
  classic: {
    antwort: 'Zwei Vorschläge.',
    valid: { werkzeug: 'propose_idee', content: 'Klassisch neu', page_id: PAGE, begruendung: 'Lücke' },
    // Erfundener Beleg: steht nicht im Abschnitt.
    invalid: { werkzeug: 'propose_idee', idee_id: idee, status: 'erledigt', beleg: 'erfunden', beleg_page_id: PAGE, begruendung: 'x' },
    checkProposal: (p) => assert.equal(p.fields.content, 'Klassisch neu'),
  },
});

test('Gekürzte Ideenliste → list_ideen nur in diesem Lauf angeboten, Vorspann nennt es', async () => {
  const BOOK2 = 81202;
  db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Volles Ideenbuch', ?, ?)`).run(BOOK2, NOW, NOW);
  // Mehr Ideen-Text, als der Deckel (15 % des Input-Budgets) fasst.
  const { getContextConfigFor } = require('../../lib/ai');
  const budget = Math.max(6000, Math.floor(getContextConfigFor('claude').inputBudgetChars * 0.15));
  const n = Math.ceil(budget / 380) + 5;
  for (let i = 0; i < n; i++) ideenDb.createIdee({ bookId: BOOK2, userEmail: USER, content: `Idee ${i} ` + 'x'.repeat(390) });
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
                          VALUES (?, 'ideen', ?, 'T', ?, ?)`).run(BOOK2, USER, NOW, NOW).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Was ist offen?', ?)`).run(sid, NOW);
  const calls = [];
  ai.callAIWithTools = async (messages, system, tools) => {
    calls.push({ messages: [...messages], tools: tools.map(t => t.name) });
    if (calls.length === 1) {
      return res({
        stopReason: 'tool_use',
        toolUses: [{ id: 'l1', name: 'list_ideen', input: { limit: 5 } }],
        rawContentBlocks: [{ type: 'tool_use', id: 'l1', name: 'list_ideen', input: {} }],
      });
    }
    return res({ stopReason: 'tool_use', toolUses: [{ id: 'f', name: 'final_answer', input: { antwort: 'Gelesen.' } }] });
  };
  const jobId = createJob('ideen-chat', BOOK2, USER, 'x');
  await runIdeenChatJob(jobId, sid, 1, 'Was ist offen?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  const tools = calls[0].tools;
  assert.ok(tools.includes('list_ideen'), 'list_ideen angeboten');
  assert.ok(tools.indexOf('list_ideen') < tools.indexOf('propose_idee'), 'vor den Ausgabe-Werkzeugen');
  const pre = calls[0].messages.at(-1).content.map(b => b.text).join('');
  assert.match(pre, /Ideenliste ist für den Prompt gekürzt.*`list_ideen`/);
  const ci = JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id).context_info);
  const call = ci.tool_calls.find(t => t.name === 'list_ideen');
  assert.ok(call?.ok, 'list_ideen lief');
});

test('Eine angeschnittene Idee (Liste ungekürzt) → list_ideen angeboten, Vorspann verweist auf idee_ids', async () => {
  const BOOK3 = 81203;
  db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Lange Idee', ?, ?)`).run(BOOK3, NOW, NOW);
  ideenDb.createIdee({ bookId: BOOK3, userEmail: USER, content: 'Absatzentwurf ' + 'y'.repeat(600) });
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
                          VALUES (?, 'ideen', ?, 'T', ?, ?)`).run(BOOK3, USER, NOW, NOW).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Zusammenführen?', ?)`).run(sid, NOW);
  const calls = [];
  ai.callAIWithTools = async (messages, system, tools) => {
    calls.push({ messages: [...messages], tools: tools.map(t => t.name) });
    return res({ stopReason: 'tool_use', toolUses: [{ id: 'f', name: 'final_answer', input: { antwort: 'Ok.' } }] });
  };
  const jobId = createJob('ideen-chat', BOOK3, USER, 'x');
  await runIdeenChatJob(jobId, sid, 1, 'Zusammenführen?', USER);
  assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
  assert.ok(calls[0].tools.includes('list_ideen'), 'list_ideen angeboten');
  const pre = calls[0].messages.at(-1).content.map(b => b.text).join('');
  assert.match(pre, /\[gekürzt, \d+ Zeichen\]/);
  assert.match(pre, /`list_ideen` mit `idee_ids`/);
  assert.doesNotMatch(pre, /Ideenliste ist für den Prompt gekürzt/, 'Liste selbst ist vollständig');
});
