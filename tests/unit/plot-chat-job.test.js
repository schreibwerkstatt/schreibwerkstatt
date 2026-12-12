'use strict';
// Plot-Chat-Job (routes/jobs/plot-chat.js) einmal komplett mit gemocktem
// callAIWithTools: System-Prompt trägt Board + Figuren, Werkzeugsatz = Lese-
// Teilmenge des Buch-Chats + propose_*, ein Vorschlag landet in
// context_info.proposals, das Board bleibt unverändert.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('plot-chat-job');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const plot = require('../../db/plot');
const appSettings = require('../../lib/app-settings');
const ai = require('../../lib/ai');
const { createJob, jobs } = require('../../routes/jobs/shared');
const { runPlotChatJob } = require('../../routes/jobs/plot-chat');

const USER = 'plotjob@example.com';
const BOOK = 81101;
appUsers.createUser({ email: USER });
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Plotbuch', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run(BOOK);
appSettings.set('ai.provider', 'claude');
const act = plot.createAct(BOOK, USER, { name: 'Akt Eins' });
plot.createBeat(BOOK, act.id, USER, { titel: 'Erster Beat' });

function newSession() {
  const id = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
                         VALUES (?, 'plot', ?, 'T', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run(BOOK, USER).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Beat?', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run(id);
  return id;
}

const res = (over) => ({
  text: '', toolUses: [], rawContentBlocks: [], stopReason: 'end_turn',
  tokensIn: 100, tokensOut: 10, truncated: false, model: 'claude-sonnet-4-6', ...over,
});

test('Vorschlag landet in context_info.proposals, Board unverändert', async () => {
  const calls = [];
  ai.callAIWithTools = async (messages, system, tools) => {
    calls.push({ system, messages: [...messages], tools: tools.map(t => t.name) });
    if (calls.length === 1) {
      return res({
        stopReason: 'tool_use',
        toolUses: [{ id: 't1', name: 'propose_beat', input: { act_id: act.id, titel: 'Zweiter Beat', begruendung: 'Steigerung' } }],
        rawContentBlocks: [{ type: 'tool_use', id: 't1', name: 'propose_beat', input: {} }],
      });
    }
    return res({ stopReason: 'tool_use', toolUses: [{ id: 't2', name: 'final_answer', input: { antwort: 'Siehe Vorschlag.' } }] });
  };
  const beatsBefore = plot.listBeats(BOOK, USER).length;
  const sid = newSession();
  const jobId = createJob('plot-chat', BOOK, USER, 'x');
  await runPlotChatJob(jobId, sid, 1, 'Beat?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  assert.equal(j.result.proposals, 1);

  // System-Prompt = nur der stabile Block; Board/Ideen stehen als Vorspann in der
  // aktuellen User-Nachricht (Cache-Präfix: Werkzeuge + System + Verlauf).
  const sysOnly = calls[0].system.map(b => b.text).join('\n');
  const lastUser = calls[0].messages.at(-1);
  const sysText = lastUser.content.map(b => b.text).join('');
  assert.equal(calls[0].system.length, 1, 'nur der stabile Block im System-Prompt');
  assert.doesNotMatch(sysOnly, /=== FRAGE ===/);
  assert.match(sysText, /=== FRAGE ===/);
  assert.match(sysText, new RegExp(`AKT \\[#${act.id}\\] «Akt Eins»`));
  assert.match(sysText, /«Erster Beat»/);
  // Board steht ungekürzt im Vorspann → get_plot_board wäre doppelt bezahlt.
  assert.ok(!calls[0].tools.includes('get_plot_board'), 'ungekürztes Board: kein get_plot_board');
  assert.ok(calls[0].tools.includes('propose_beat_move'));
  assert.ok(!calls[0].tools.includes('generate_image'), 'kein Bild-Werkzeug im Plot-Chat');

  const msg = db.prepare('SELECT content, context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  const ci = JSON.parse(msg.context_info);
  assert.equal(msg.content, 'Siehe Vorschlag.');
  assert.equal(ci.mode, 'plot');
  assert.equal(ci.proposals.length, 1);
  assert.equal(ci.proposals[0].type, 'beat_create');
  assert.equal(ci.proposals[0].fields.titel, 'Zweiter Beat');
  assert.equal(plot.listBeats(BOOK, USER).length, beatsBefore);
});

test('Nur Vorschläge, leere Antwort → eigener Hinweis-Marker statt Abbruch', async () => {
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    return res({
      stopReason: 'tool_use',
      toolUses: [
        { id: 'p', name: 'propose_act', input: { name: 'Akt Zwei', begruendung: 'fehlt' } },
        { id: 'f', name: 'final_answer', input: { antwort: '' } },
      ],
    });
  };
  const sid = newSession();
  const jobId = createJob('plot-chat', BOOK, USER, 'x');
  await runPlotChatJob(jobId, sid, 1, 'Akt?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  assert.equal(n, 1);
  const msg = db.prepare('SELECT content FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  assert.equal(msg.content, '__i18n:plot.chat.proposalsOnly__');
});

test('Klassischer Pfad (Ollama): JSON-Vorschläge durch dieselben Handler, ungültige fallen heraus', async () => {
  const { runPlotChatJobDispatch } = require('../../routes/jobs/plot-chat');
  appSettings.set('ai.provider', 'ollama');
  let sawSchema = null;
  ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
  ai.callAIChat = async (messages, system, onProgress, max, signal, provider, schema) => {
    sawSchema = schema;
    return {
      text: JSON.stringify({
        antwort: 'Zwei Ideen.',
        vorschlaege: [
          { werkzeug: 'propose_beat', act_id: act.id, titel: 'Klassischer Beat', beschreibung: '', begruendung: 'passt' },
          { werkzeug: 'propose_beat', act_id: 999999, titel: 'Ins Leere', begruendung: 'falsche id' },
        ],
      }),
      truncated: false, tokensIn: 50, tokensOut: 20, provider: 'ollama', model: 'llama3.2',
    };
  };
  const sid = newSession();
  const jobId = createJob('plot-chat', BOOK, USER, 'x');
  await runPlotChatJobDispatch(jobId, sid, 1, 'Beat?', USER);
  appSettings.set('ai.provider', 'claude');
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  assert.ok(sawSchema?.properties?.vorschlaege, 'Schema für Constrained Decoding übergeben');
  const msg = db.prepare('SELECT content, context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  const ci = JSON.parse(msg.context_info);
  assert.equal(msg.content, 'Zwei Ideen.');
  assert.equal(ci.mode, 'plot-classic');
  assert.equal(ci.proposals.length, 1);
  assert.equal(ci.proposals[0].fields.titel, 'Klassischer Beat');
  assert.equal(ci.proposals[0].fields.beschreibung, undefined, 'leerer String wird weggelassen');
  assert.equal(ci.rejected, 1);
});

test('Endpunkt lehnt Werkzeuge zur Laufzeit ab → derselbe Job klassisch', async () => {
  ai.callAIWithTools = async () => { const e = new Error('tools unsupported'); e.code = 'AI_TOOLS_UNSUPPORTED'; throw e; };
  ai.callAIChat = async () => ({
    text: JSON.stringify({ antwort: 'Klassisch beantwortet.', vorschlaege: [] }),
    truncated: false, tokensIn: 5, tokensOut: 5, provider: 'claude', model: 'claude-sonnet-4-6',
  });
  const sid = newSession();
  const jobId = createJob('plot-chat', BOOK, USER, 'x');
  await runPlotChatJob(jobId, sid, 1, 'Frage?', USER);
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  const msg = db.prepare('SELECT content FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  assert.equal(msg.content, 'Klassisch beantwortet.');
});

test('Klassischer Pfad: Ablehnung (stop_reason refusal) → Hinweis-Marker, Vorschläge verfallen', async () => {
  const { runPlotChatJobDispatch } = require('../../routes/jobs/plot-chat');
  const { REFUSAL_MARKER } = require('../../routes/jobs/agentic-chat');
  appSettings.set('ai.provider', 'ollama');
  ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
  ai.callAIChat = async () => ({
    text: JSON.stringify({ antwort: 'Teil', vorschlaege: [{ werkzeug: 'propose_beat', act_id: act.id, titel: 'X', begruendung: 'y' }] }),
    truncated: false, stopReason: 'refusal', stopDetails: { category: 'x' },
    tokensIn: 50, tokensOut: 2, provider: 'ollama', model: 'llama3.2',
  });
  const sid = newSession();
  const jobId = createJob('plot-chat', BOOK, USER, 'x');
  await runPlotChatJobDispatch(jobId, sid, 1, 'Beat?', USER);
  appSettings.set('ai.provider', 'claude');
  const j = jobs.get(jobId);
  assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
  const msg = db.prepare('SELECT content, context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
  assert.equal(msg.content, REFUSAL_MARKER);
  const ci = JSON.parse(msg.context_info);
  assert.equal(ci.refused, true);
  assert.equal(ci.proposals, undefined);
});

test('Synthese ohne final_answer, aber Vorschläge gesammelt → Hinweis statt Fehler', async () => {
  appSettings.set('jobs.plot_chat.max_tool_iter', 1);
  let n = 0;
  ai.callAIWithTools = async () => {
    n++;
    // Jede Runde (auch die erzwungene Synthese) nur Vorschlags-Aufrufe, nie final_answer.
    return res({
      stopReason: 'tool_use',
      toolUses: [{ id: `p${n}`, name: 'propose_beat', input: { act_id: act.id, titel: `Beat ${n}`, begruendung: 'b' } }],
      rawContentBlocks: [{ type: 'tool_use', id: `p${n}`, name: 'propose_beat', input: {} }],
    });
  };
  try {
    const sid = newSession();
    const jobId = createJob('plot-chat', BOOK, USER, 'x');
    await runPlotChatJob(jobId, sid, 1, 'Beats?', USER);
    const j = jobs.get(jobId);
    assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
    const msg = db.prepare('SELECT content, context_info FROM chat_messages WHERE id = ?').get(j.result.assistant_message_id);
    assert.equal(msg.content, '__i18n:plot.chat.proposalsCut__');
    assert.ok(JSON.parse(msg.context_info).proposals.length >= 1);
  } finally {
    appSettings.set('jobs.plot_chat.max_tool_iter', 8);
  }
});

test('Klassischer Pfad: Board im Vorspann der Frage, System-Prompt nur stabil; Budget kürzt den Verlauf', async () => {
  const { runPlotChatJobDispatch } = require('../../routes/jobs/plot-chat');
  appSettings.set('ai.provider', 'ollama');
  appSettings.set('ai.ollama.context_window', 8192);
  appSettings.set('ai.ollama.max_tokens_out', 1024);
  let seen = null;
  ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
  ai.callAIChat = async (messages, system) => {
    seen = { messages, system };
    return { text: JSON.stringify({ antwort: 'ok', vorschlaege: [] }), truncated: false, tokensIn: 5, tokensOut: 5, provider: 'ollama', model: 'llama3.2' };
  };
  try {
    const sid = newSession();
    // Langer Verlauf: passt nicht ins Budget, die ältesten Runden fallen weg.
    for (let i = 0; i < 12; i++) {
      db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
        .run(sid, i % 2 ? 'assistant' : 'user', `Runde ${i} ` + 'w'.repeat(4000));
    }
    db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Neue Frage', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run(sid);
    const jobId = createJob('plot-chat', BOOK, USER, 'x');
    await runPlotChatJobDispatch(jobId, sid, 1, 'Neue Frage', USER);
    const j = jobs.get(jobId);
    assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
    const sys = (Array.isArray(seen.system) ? seen.system : [{ text: seen.system }]).map(b => b.text).join('\n');
    assert.doesNotMatch(sys, /AKTUELLES BEAT-BOARD/);
    const last = seen.messages.at(-1);
    assert.equal(last.role, 'user');
    assert.match(last.content, /AKTUELLES BEAT-BOARD[\s\S]*=== FRAGE ===\n\nNeue Frage$/);
    const { getContextConfigFor } = require('../../lib/ai');
    const budget = getContextConfigFor('ollama').inputBudgetChars;
    const total = sys.length + seen.messages.reduce((s, m) => s + m.content.length, 0);
    assert.ok(total <= budget, `Prompt ${total} > Budget ${budget}`);
    assert.ok(seen.messages.length < 13, 'älteste Runden weggelassen');
    assert.equal(seen.messages[0].role, 'user', 'Verlauf beginnt mit user');
  } finally {
    appSettings.set('ai.provider', 'claude');
    appSettings.set('ai.ollama.context_window', 32000);
    appSettings.set('ai.ollama.max_tokens_out', 16000);
  }
});

test('Klassischer Pfad: Handlungsverlauf aus den Inhaltsangaben im Vorspann', async () => {
  const { runPlotChatJobDispatch } = require('../../routes/jobs/plot-chat');
  const T = '2026-01-01T00:00:00.000Z';
  const chId = db.prepare('INSERT INTO chapters (book_id, chapter_name, position, updated_at) VALUES (?, ?, 0, ?)').run(BOOK, 'Aufbruch', T).lastInsertRowid;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html) VALUES (8110101, ?, 'Brief', ?, 0, ?, '<p>x</p>')`).run(BOOK, chId, T);
  db.prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at) VALUES (8110101, ?, 's', 'Anna findet den Brief ihres Bruders.', 'm', ?, ?)`).run(BOOK, T, T);
  appSettings.set('ai.provider', 'ollama');
  let seen = '';
  ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
  ai.callAIChat = async (messages) => {
    seen = String(messages.at(-1).content);
    return { text: JSON.stringify({ antwort: 'Ok.', vorschlaege: [] }), truncated: false, tokensIn: 5, tokensOut: 5, provider: 'ollama', model: 'llama3.2' };
  };
  try {
    const jobId = createJob('plot-chat', BOOK, USER, 'x');
    await runPlotChatJobDispatch(jobId, newSession(), 1, 'Wo stehen wir?', USER);
    assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
    assert.match(seen, /=== HANDLUNGSVERLAUF/);
    assert.match(seen, /\[Aufbruch\]\n- «Brief»: Anna findet den Brief ihres Bruders\./, 'ohne page-id');
  } finally {
    appSettings.set('ai.provider', 'claude');
    db.prepare('DELETE FROM pages WHERE page_id = 8110101').run();
    db.prepare('DELETE FROM chapters WHERE chapter_id = ?').run(chId);
  }
});

test('Klassischer Pfad: offene Frage + Nachtrag gekennzeichnet im Turn', async () => {
  const { runPlotChatJobDispatch } = require('../../routes/jobs/plot-chat');
  appSettings.set('ai.provider', 'ollama');
  let seen = null;
  ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
  ai.callAIChat = async (messages) => {
    seen = messages;
    return { text: JSON.stringify({ antwort: 'Ok.', vorschlaege: [] }), truncated: false, tokensIn: 5, tokensOut: 5, provider: 'ollama', model: 'llama3.2' };
  };
  try {
    const sid = newSession(); // «Beat?» ohne Antwort
    db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'ich meinte den zweiten Akt', strftime('%Y-%m-%dT%H:%M:%fZ','now', '+1 second'))`).run(sid);
    const jobId = createJob('plot-chat', BOOK, USER, 'x');
    await runPlotChatJobDispatch(jobId, sid, 1, 'ich meinte den zweiten Akt', USER);
    assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
    assert.equal(seen.length, 1);
    assert.match(String(seen[0].content), /FRÜHERE NACHRICHT OHNE ANTWORT ===\n\nBeat\?\n\n=== AKTUELLE NACHRICHT ===\n\nich meinte den zweiten Akt$/);
  } finally {
    appSettings.set('ai.provider', 'claude');
  }
});

test('Klassischer Pfad über Budget: Handlungsverlauf wird gekürzt, bevor der Gesprächsverlauf weicht', async () => {
  const { runPlotChatJobDispatch } = require('../../routes/jobs/plot-chat');
  const { getContextConfigFor } = require('../../lib/ai');
  const T = '2026-01-01T00:00:00.000Z';
  const chId = db.prepare('INSERT INTO chapters (book_id, chapter_name, position, updated_at) VALUES (?, ?, 0, ?)').run(BOOK, 'Lang', T).lastInsertRowid;
  const pageIds = [];
  for (let i = 0; i < 60; i++) {
    const pid = 8110200 + i;
    pageIds.push(pid);
    db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html) VALUES (?, ?, ?, ?, ?, ?, '<p>x</p>')`).run(pid, BOOK, `Abschnitt ${i}`, chId, i, T);
    db.prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at) VALUES (?, ?, 's', ?, 'm', ?, ?)`)
      .run(pid, BOOK, `Inhalt ${i}: ` + 'Handlung '.repeat(16), T, T);
  }
  appSettings.set('ai.provider', 'ollama');
  appSettings.set('ai.ollama.context_window', 8192);
  appSettings.set('ai.ollama.max_tokens_out', 1024);
  let seen = null;
  ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
  ai.callAIChat = async (messages, system) => {
    seen = { messages, system };
    return { text: JSON.stringify({ antwort: 'ok', vorschlaege: [] }), truncated: false, tokensIn: 5, tokensOut: 5, provider: 'ollama', model: 'llama3.2' };
  };
  const total = () => (Array.isArray(seen.system) ? seen.system : [{ text: seen.system }]).reduce((n, b) => n + b.text.length, 0)
    + seen.messages.reduce((s, m) => s + m.content.length, 0);
  const verlaufLen = () => {
    const m = /=== HANDLUNGSVERLAUF[^\n]*\n([\s\S]*?)(?:\n\n===|$)/.exec(seen.messages.at(-1).content);
    return m ? m[1].length : 0;
  };
  try {
    const budget = getContextConfigFor('ollama').inputBudgetChars;
    // Eichlauf ohne Verlauf: Grösse des Prompts und des Handlungsverlaufs.
    let jobId = createJob('plot-chat', BOOK, USER, 'x');
    await runPlotChatJobDispatch(jobId, newSession(), 1, 'Beat?', USER);
    assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
    const base = total();
    const full = verlaufLen();
    assert.ok(full > 3000, `Handlungsverlauf im Eichlauf (${full})`);
    // Verlauf so gross, dass er nur ohne die Hälfte des Handlungsverlaufs passt.
    const histChars = budget - base + Math.floor(full / 2);
    const sid = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, title, created_at, last_message_at)
                            VALUES (?, 'plot', ?, 'T', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run(BOOK, USER).lastInsertRowid;
    const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)`);
    ins.run(sid, 'user', 'U' + 'u'.repeat(Math.floor(histChars / 2)), '2026-01-01T00:00:00.000Z');
    ins.run(sid, 'assistant', 'A' + 'a'.repeat(Math.floor(histChars / 2)), '2026-01-01T00:00:01.000Z');
    ins.run(sid, 'user', 'Beat?', '2026-01-01T00:00:02.000Z');
    jobId = createJob('plot-chat', BOOK, USER, 'x');
    await runPlotChatJobDispatch(jobId, sid, 1, 'Beat?', USER);
    assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
    assert.equal(seen.messages.length, 3, 'Gesprächsverlauf bleibt');
    const v = verlaufLen();
    assert.ok(v > 0 && v < full, `Handlungsverlauf gekürzt (${v} < ${full})`);
    assert.ok(total() <= budget, `Prompt ${total()} > Budget ${budget}`);
  } finally {
    appSettings.set('ai.provider', 'claude');
    appSettings.set('ai.ollama.context_window', 32000);
    appSettings.set('ai.ollama.max_tokens_out', 16000);
    for (const pid of pageIds) {
      db.prepare('DELETE FROM page_summaries WHERE page_id = ?').run(pid);
      db.prepare('DELETE FROM pages WHERE page_id = ?').run(pid);
    }
    db.prepare('DELETE FROM chapters WHERE chapter_id = ?').run(chId);
  }
});
