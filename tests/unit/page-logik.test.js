'use strict';
// «Logik prüfen»/«Folgen prüfen» im Abschnitts-Chat (routes/jobs/chat/page-logik-*.js):
// Zitatprüfung des Werkzeugs propose_widerspruch, Speicherform (vorschlaege-Spalte,
// context_info.logik_befunde/proposals), Umfang bei «Folgen», Verlaufs-Notiz und
// Prompt (nur angebotene Werkzeuge). callAIWithTools ist gemockt.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('page-logik');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const ai = require('../../lib/ai');
const { createJob, jobs, buildChatMessageHistory } = require('../../routes/jobs/shared');
const { runPageLogikJob, WITHHELD_TOOLS } = require('../../routes/jobs/chat/page-logik-agent');
const { runPageChatJobDispatch } = require('../../routes/jobs/chat/page-chat-mode');
const { buildAgenticHistory } = require('../../routes/jobs/agentic-chat/history');
const { stripHistoryNote, formatBefundeNote } = require('../../lib/chat-history-note');

const USER = 'logik@example.com';
const LEKTOR = 'logik-lektor@example.com';
const [BOOK, FREMD] = [83001, 83002];
const [HIER, DORT, FREMDSEITE] = [83011, 83012, 83021];
for (const u of [USER, LEKTOR]) appUsers.createUser({ email: u });
const book = db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, datetime('now'), datetime('now'))`);
book.run(BOOK, 'Logikbuch'); book.run(FREMD, 'Fremd');
const page = db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, ?, ?, datetime('now'))`);
const HIER_TEXT = 'Lena war im Mai 1990 schon achtzehn Jahre alt. Es regnete den ganzen Tag. Sie nahm den Bus. Sie nahm den Hut.';
page.run(HIER, BOOK, 'Der Mai', `<p>${HIER_TEXT}</p>`);
page.run(DORT, BOOK, 'Die Geburt', '<p>Im Herbst 1975 kam Lena zur Welt, mitten in der Nacht.</p>');
page.run(FREMDSEITE, FREMD, 'Fremd', '<p>Im Herbst 1975 kam Lena zur Welt.</p>');
db.prepare(`INSERT INTO book_access (book_id, user_email, role, granted_at, granted_by) VALUES (?, ?, 'lektor', datetime('now'), ?)`).run(BOOK, LEKTOR, USER);

function session(user = USER, opening = null) {
  return db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, opening_page_text, created_at, last_message_at)
                     VALUES (?, ?, 'page', ?, 'T', ?, datetime('now'), datetime('now'))`).run(BOOK, HIER, user, opening).lastInsertRowid;
}
let ts = 0;
function msg(sid, role, content, ci = null) {
  return db.prepare('INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(sid, role, content, ci ? JSON.stringify(ci) : null, new Date(Date.now() - 60000 + ts++).toISOString()).lastInsertRowid;
}
const tu = (name, input) => ({ id: name + Math.random(), name, input });
const res = (toolUses) => ({
  text: '', toolUses, rawContentBlocks: toolUses.map(t => ({ type: 'tool_use', ...t })), stopReason: 'tool_use',
  tokensIn: 100, tokensOut: 10, truncated: false, model: 'claude-sonnet-4-6',
});
const final = (antwort = 'Fertig.') => tu('final_answer', { antwort });
const W = (over = {}) => tu('propose_widerspruch', {
  erklaerung: 'Geboren 1975, im Mai 1990 wäre sie vierzehn.', gewissheit: 'sicher',
  zitat_hier: 'Lena war im Mai 1990 schon achtzehn', page_id: DORT, zitat_dort: 'Im Herbst 1975 kam Lena zur Welt', ...over,
});

/** Lauf mit fester Antwortfolge; liefert Nachricht, Aufrufe und Werkzeug-Ergebnisse der ersten Runde. */
async function run(seq, { user = USER, mode = 'logik', sid = session(user), via = runPageLogikJob } = {}) {
  const calls = [];
  ai.callAIWithTools = async (messages, system, tools) => {
    calls.push({ messages: structuredClone(messages), system, tools });
    return res(seq.shift());
  };
  const uid = msg(sid, 'user', 'Prüf die Logik.', { page_chat_mode: mode });
  const jobId = createJob('chat', BOOK, user, 'job.label.chat', null, sid);
  await via(jobId, sid, uid, 'Prüf die Logik.', user);
  const job = jobs.get(jobId);
  assert.equal(job.status, 'done', `Job nicht done: ${job.error}`);
  const row = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(job.result.assistant_message_id);
  const results = (calls[1]?.messages.at(-1).content || []).filter(b => b.type === 'tool_result').map(b => JSON.parse(b.content));
  const ci = JSON.parse(row.context_info);
  // Ablehnungsgrund je Aufruf (`null` = angenommen), aus dem Werkzeug-Verlauf der Antwort.
  const rejects = ci.tool_calls.filter(c => c.name === 'propose_widerspruch').map(c => c.errorKey?.split('.').pop() ?? null);
  return { sid, job, calls, results, rejects, content: row.content, vorschlaege: JSON.parse(row.vorschlaege || 'null'), ci };
}
const preambleOf = (r) => r.calls[0].messages.at(-1).content.map(b => b.text).join('');

test('belegter Widerspruch mit Ersetzung: Befund, Vorschlag und Payload tragen dieselbe Nummer', async () => {
  const r = await run([[W({ original: 'achtzehn', ersatz: 'vierzehn' })], [final()]]);
  assert.equal(r.results[0].ok, true);
  assert.deepEqual(r.vorschlaege, [{ original: 'achtzehn', ersatz: 'vierzehn', typ: 'korrektur', befund: 1 }]);
  assert.deepEqual(r.ci.logik_befunde, [{
    n: 1, erklaerung: 'Geboren 1975, im Mai 1990 wäre sie vierzehn.', gewissheit: 'sicher',
    zitat: 'Lena war im Mai 1990 schon achtzehn', page_id: DORT, page_name: 'Die Geburt', zitat_dort: 'Im Herbst 1975 kam Lena zur Welt',
  }]);
  assert.equal(r.ci.page_chat_mode, 'logik');
  assert.equal(r.job.result.proposals, 1);
  assert.ok(r.job.result.updatedAt);
});

test('Unbelegtes erreicht den Autor nie: erfundenes Zitat hier/dort, fremdes Buch, zu kurzes Zitat, zweimal dieselbe Stelle', async () => {
  const r = await run([[
    W({ zitat_hier: 'Lena war im Mai 1990 schon zwanzig' }),
    W({ zitat_dort: 'Im Winter 1975 kam Lena zur Welt' }),
    W({ page_id: FREMDSEITE }),
    W({ zitat_hier: 'Lena' }),
    W({ page_id: undefined, zitat_dort: 'Lena war im Mai 1990 schon achtzehn' }),
  ], [final()]]);
  assert.deepEqual(r.rejects, [
    'proposalEvidence', 'proposalEvidence', 'proposalNotInBook', 'proposalEvidence', 'proposalConflict',
  ]);
  assert.equal(r.ci.logik_befunde, undefined);
  assert.equal(r.vorschlaege, null);
});

test('Leer mitgeschickte Felder heissen «nicht angegeben»: page_id 0 oder "" ist derselbe Abschnitt', async () => {
  for (const leer of [0, '', null]) {
    const r = await run([[W({ page_id: leer, zitat_dort: 'Es regnete den ganzen Tag' }), final()]]);
    assert.deepEqual(r.ci.logik_befunde?.map(b => b.page_id), [HIER], JSON.stringify(leer));
  }
});

test('Ersetzung nur an eindeutiger Stelle; ein abgelehnter Aufruf hinterlässt nichts Halbes', async () => {
  const r = await run([[
    W({ original: 'Sie nahm den', ersatz: 'Er nahm den' }),
    W({ original: 'steht nicht da', ersatz: 'x' }),
    W({ original: 'achtzehn' }),
  ], [final()]]);
  assert.deepEqual(r.rejects, ['proposalAmbiguous', 'proposalEvidence', 'proposalMissing']);
  assert.equal(r.ci.logik_befunde, undefined);
});

test('Doppelt gemeldet zählt einmal; zwei verschiedene Ersetzungen derselben Stelle werden abgelehnt', async () => {
  const r = await run([[
    W({ original: 'achtzehn', ersatz: 'vierzehn' }), W({ original: 'achtzehn', ersatz: 'vierzehn' }),
    W({ zitat_dort: 'mitten in der Nacht', original: 'achtzehn', ersatz: 'fünfzehn' }),
  ], [final()]]);
  assert.equal(r.results[1].ok, true);
  assert.deepEqual(r.rejects, [null, null, 'proposalConflict']);
  assert.equal(r.ci.logik_befunde.length, 1);
  assert.equal(r.vorschlaege.length, 1);
});

test('Idee am anderen Abschnitt; ohne Schreibrecht fehlt das Feld und wird abgelehnt', async () => {
  const idee = 'Geburtsjahr von Lena auf 1972 ändern';
  const r = await run([[W({ idee })], [final()]]);
  assert.deepEqual(r.ci.proposals, [{
    type: 'idee_create', fields: { content: idee, page_id: DORT }, labels: { anchor: 'Die Geburt', anchor_kind: 'page' }, ref: 1, befund: 1,
  }]);
  const l = await run([[W({ idee })], [final()]], { user: LEKTOR });
  const def = l.calls[0].tools.find(t => t.name === 'propose_widerspruch');
  assert.equal('idee' in def.input_schema.properties, false);
  assert.deepEqual(l.rejects, ['proposalNotAllowed']);
  assert.equal(l.ci.proposals, undefined);
});

test('Eine Behebung je Widerspruch: neben einer Ersetzung fällt die Idee weg', async () => {
  const r = await run([[W({ original: 'achtzehn', ersatz: 'vierzehn', idee: 'Geburtsjahr auf 1972 ändern' })], [final()]]);
  assert.equal(r.ci.logik_befunde.length, 1);
  assert.equal(r.vorschlaege.length, 1);
  assert.equal(r.ci.proposals, undefined);
});

test('Nachgereichte Behebung hängt am schon gemeldeten Widerspruch, eine zweite nicht', async () => {
  const fix = { original: 'achtzehn', ersatz: 'vierzehn' };
  const r = await run([[W()], [W(fix)], [W({ idee: 'Geburtsjahr ändern' })], [final()]]);
  assert.equal(r.ci.logik_befunde.length, 1);
  assert.deepEqual(r.vorschlaege, [{ ...fix, typ: 'korrektur', befund: 1 }]);
  assert.equal(r.ci.proposals, undefined);
});

test('Widerspruch ohne Behebung: erfassbar als Idee am geprüften Abschnitt, nur mit Schreibrecht', async () => {
  const r = await run([[W({ original: 'achtzehn', ersatz: 'vierzehn' }), W({ zitat_dort: 'mitten in der Nacht' })], [final()]]);
  assert.equal(r.ci.proposals.length, 1);
  const [p] = r.ci.proposals;
  assert.deepEqual([p.type, p.fields.page_id, p.befund, p.aus_befund], ['idee_create', HIER, 2, true]);
  for (const s of ['Geboren 1975', 'Lena war im Mai 1990 schon achtzehn', 'Die Geburt', 'mitten in der Nacht']) assert.ok(p.fields.content.includes(s), s);
  assert.equal(r.job.result.proposals, 1, 'kein Vorschlag des Modells: zählt nicht mit');
  assert.doesNotMatch(buildAgenticHistory(r.sid).at(-1).content, /Ideen-Vorschl/);
  assert.equal((await run([[W()], [final()]], { user: LEKTOR })).ci.proposals, undefined);
});

test('Folgen: Änderungen seit Gesprächsbeginn im Vorspann; ohne Änderung der ganze Abschnitt', async () => {
  const sid = session(USER, HIER_TEXT.replace('achtzehn', 'vierzehn'));
  msg(sid, 'user', 'Vorher'); msg(sid, 'assistant', 'Antwort');
  const r = await run([[final()]], { sid, mode: 'folgen' });
  assert.match(preambleOf(r), /\[-vierzehn-\] ?\{\+achtzehn\+\}/);
  assert.match(preambleOf(r), /nur die Folgen dieser Änderungen/);
  assert.equal(r.ci.page_chat_mode, 'folgen');

  const neu = await run([[final()]], { mode: 'folgen' });
  assert.match(preambleOf(neu), /der ganze Abschnitt/);
  assert.equal(db.prepare('SELECT opening_page_text AS t FROM chat_sessions WHERE id = ?').get(neu.sid).t, HIER_TEXT, 'erste Runde setzt den Ausgangsstand');
});

test('Befunde ohne Schlusswort: Hinweis statt «keine Antwort»', async () => {
  const r = await run([[W()], [final('')]]);
  assert.equal(r.content, '__i18n:chat.logik.onlyFindings__');
});

test('Dispatcher: Modus an der Frage wählt den agentischen Pfad', async () => {
  const r = await run([[final('Stimmig.')]], { via: runPageChatJobDispatch });
  assert.equal(r.content, 'Stimmig.');
  assert.equal(r.ci.mode, 'agent');
});

test('Verlauf: gemeldete Widersprüche reisen als Notiz mit, ein Echo fällt weg', async () => {
  const r = await run([[W()], [final()]]);
  const last = buildAgenticHistory(r.sid).at(-1).content;
  assert.match(last, /\[Gemeldete Widersprüche[\s\S]*1\. Geboren 1975[\s\S]*«Die Geburt» \(page_id 83012\)/);
  assert.equal(stripHistoryNote(`Antwort.\n\n${formatBefundeNote(r.ci.logik_befunde)}`), 'Antwort.');
  assert.ok(buildChatMessageHistory(r.sid).length);
});

test('Prompt nennt nur angebotene Werkzeuge; zurückgehaltene fehlen im Satz', async () => {
  const P = await import('../../public/js/prompts.js');
  const r = await run([[final()]]);
  const offered = new Set(r.calls[0].tools.map(t => t.name));
  for (const n of WITHHELD_TOOLS) {
    assert.ok(P.CHAT_TOOL_ACCESS[n]?.book, `${n}: kein Werkzeug des Buch-Chats`);
    assert.ok(!offered.has(n), n);
  }
  const text = r.calls[0].system.map(b => b.text).join('\n') + JSON.stringify(r.calls[0].tools.map(t => [t.description, t.input_schema]));
  const named = P.CHAT_TOOLS.map(t => t.name).filter(n => new RegExp(`(?<![a-z_])${n}(?![a-z_])`).test(text));
  assert.deepEqual(named.filter(n => !offered.has(n)), []);
  const leer = P.buildPageLogikSystemPrompt({ bookName: 'B', system: 'S', toolNames: ['final_answer'], maxToolIter: 3, ideen: false })[0].text;
  assert.deepEqual(P.CHAT_TOOLS.map(t => t.name).filter(n => leer.includes(n)), []);
});

// Eigenes Buch mit Gliederung: vier Abschnitte in Lesereihenfolge, geprüft wird der letzte.
const REIHE = 83003;
const [R1, R2, R3, R4] = [83031, 83032, 83033, 83034];
book.run(REIHE, 'Reihenbuch');
[[R1, 'Eins', 'ERSTERTEXT am Anfang.'], [R2, 'Zwei', 'ZWEITERTEXT in der Mitte.'], [R3, 'Drei', 'DRITTERTEXT kurz davor.'], [R4, 'Vier', 'VIERTERTEXT wird geprüft.']]
  .forEach(([id, name, text], i) => {
    page.run(id, REIHE, name, `<p>${text}</p>`);
    db.prepare('UPDATE pages SET position = ? WHERE page_id = ?').run(i, id);
  });
async function runReihe(seq, pageId = R4) {
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, created_at, last_message_at)
                          VALUES (?, ?, 'page', ?, 'T', datetime('now'), datetime('now'))`).run(REIHE, pageId, USER).lastInsertRowid;
  return run(seq, { sid });
}

test('Vorspann trägt die zwei vorhergehenden Abschnitte im Volltext, vor dem geprüften', async () => {
  const r = await runReihe([[final()]]);
  const p = preambleOf(r);
  assert.doesNotMatch(p, /ERSTERTEXT/);
  const at = ['ZWEITERTEXT', 'DRITTERTEXT', 'GEPRÜFTER ABSCHNITT', 'VIERTERTEXT'].map(s => p.indexOf(s));
  assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])), String(at));
  assert.doesNotMatch(preambleOf(await runReihe([[final()]], R1)), /DAVOR/);
});

test('Umfang: der Server zählt, was im Volltext vorlag, und die Suchen', async () => {
  const s = (input) => tu('search_passages', input);
  const r = await runReihe([
    [tu('get_pages', { ids: [R1, R4] }), s({ pattern: 'Anfang' }), s({ pattern: 'Mitte', chapter_id: 1 })],
    [final()],
  ]);
  assert.deepEqual(r.ci.logik_umfang, {
    gelesen: [{ page_id: R2, page_name: 'Zwei' }, { page_id: R3, page_name: 'Drei' }, { page_id: R1, page_name: 'Eins' }],
    suchen: 1, uebrige: 0,
  });
  const ohne = await runReihe([[final()]]);
  assert.equal(ohne.ci.logik_umfang.uebrige, 1);
});

test('Umfang: ein nur teilweise geladener Abschnitt zählt erst, wenn er ganz vorlag', async () => {
  const teil = await runReihe([[tu('get_pages', { ids: [R1], offset: 8 })], [final()]]);
  assert.ok(!teil.ci.logik_umfang.gelesen.some(g => g.page_id === R1));
});
