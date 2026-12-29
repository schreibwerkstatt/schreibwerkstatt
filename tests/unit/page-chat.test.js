'use strict';
// Seiten-Chat (kind='page'): Antwort-Parsing (Vorschläge, Titelvarianten,
// Parse-Fallback), Kontext-Budget (Seiten-Deckel, Änderungs-Diff statt zweiter
// Vollfassung, Verlauf gekürzt), Verlauf mit Vorschlags-Status, Fehlerpfad bei
// nicht ladbarer Seite. callAIChat ist gemockt.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('page-chat');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const ai = require('../../lib/ai');

// Mock VOR dem Require des Jobs: page-chat.js destrukturiert callAIChat beim Laden.
const aiCalls = [];
let nextReply = () => JSON.stringify({ antwort: 'ok', vorschlaege: [], titel_varianten: [] });
// Einmal-Überschreibung des Ergebnisses (z.B. truncated) — der Job hält die Mock-Funktion selbst.
let nextResult = null;
ai.callAIChat = async (messages, system) => {
  aiCalls.push({ messages: structuredClone(messages), system });
  const text = nextReply();
  const over = nextResult; nextResult = null;
  return { text, truncated: false, tokensIn: 10, tokensOut: 5, provider: 'claude', model: 'test', genDurationMs: 5, ...over };
};

const { _parseChatResponse, _sanitizeVorschlaege, _sanitizeTitelVarianten } = require('../../routes/jobs/chat/shared');
const { pageChatBudget, computePageChangeHunks, fitHistory } = require('../../routes/jobs/chat/page-chat-context');
const { buildChatMessageHistory, createJob, jobs } = require('../../routes/jobs/shared');
const { runChatJob } = require('../../routes/jobs/chat/page-chat');

const USER = 'pagechat@example.com';
const BOOK = 82001;
const PAGE = 82011;
appUsers.createUser({ email: USER });
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'PC', datetime('now'), datetime('now'))`).run(BOOK);
db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Seite 1', ?, datetime('now'))`)
  .run(PAGE, BOOK, '<p>Der Hund bellt laut. Die Katze schläft.</p>');

const sysText = (system) => (Array.isArray(system) ? system.map(b => b.text).join('\n') : String(system));

function newSession({ pageId = PAGE, opening = null } = {}) {
  return db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, opening_page_text, created_at, last_message_at)
                     VALUES (?, ?, 'page', ?, 'T', ?, datetime('now'), datetime('now'))`).run(BOOK, pageId, USER, opening).lastInsertRowid;
}
let tsCounter = 0;
function addMsg(sessionId, role, content, vorschlaege = null) {
  const ts = new Date(Date.UTC(2026, 0, 1, 0, 0, tsCounter++)).toISOString();
  return db.prepare(`INSERT INTO chat_messages (session_id, role, content, vorschlaege, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(sessionId, role, content, vorschlaege ? JSON.stringify(vorschlaege) : null, ts).lastInsertRowid;
}
async function runJob(sessionId, message) {
  const userMsgId = addMsg(sessionId, 'user', message);
  const jobId = createJob('chat', BOOK, USER, 'job.label.chat', null, sessionId);
  await runChatJob(jobId, sessionId, userMsgId, message, USER);
  return jobs.get(jobId);
}

// ── Parsing ──────────────────────────────────────────────────────────────────

test('_parseChatResponse: Vorschläge + Titelvarianten aus validem JSON', () => {
  const r = _parseChatResponse(JSON.stringify({
    antwort: 'Hier.',
    vorschlaege: [{ original: 'bellt laut', ersatz: 'bellt leise', begruendung: 'ruhiger' }],
    titel_varianten: ['«Nachtwache»', 'Nachtwache', 'Der stille Hund'],
  }));
  assert.equal(r.fallback, false);
  assert.equal(r.lostVorschlaege, false);
  assert.deepEqual(r.vorschlaege, [{ original: 'bellt laut', ersatz: 'bellt leise', begruendung: 'ruhiger' }]);
  assert.deepEqual(r.titel_varianten, ['Nachtwache', 'Der stille Hund']);
});

test('_parseChatResponse: kaputtes JSON mit Vorschlägen → Fallback + lostVorschlaege', () => {
  // Fehlendes Komma + Müll dahinter: auch jsonrepair gibt hier auf.
  const broken = '{"antwort": "x", "vorschlaege": [{"original": "a" "ersatz": "b"}}} trailing { broken';
  const r = _parseChatResponse(broken);
  assert.equal(r.fallback, true);
  assert.equal(r.lostVorschlaege, true);
  assert.deepEqual(r.vorschlaege, []);
  assert.deepEqual(r.titel_varianten, []);
});

test('_parseChatResponse: Prosa ohne Vorschläge → Fallback ohne lostVorschlaege', () => {
  const r = _parseChatResponse('Einfach nur Text.');
  assert.equal(r.fallback, true);
  assert.equal(r.lostVorschlaege, false);
});

test('_sanitizeVorschlaege: leere/identische raus, Status-Felder des Modells verworfen', () => {
  const out = _sanitizeVorschlaege([
    { original: 'a', ersatz: 'b', applied: true, status: 'discarded', begruendung: '' },
    { original: ' ', ersatz: 'x' },
    { original: 'gleich', ersatz: 'gleich' },
    { original: 'c', ersatz: 42 },
    null,
  ]);
  assert.deepEqual(out, [{ original: 'a', ersatz: 'b' }]);
  assert.deepEqual(_sanitizeVorschlaege('kein array'), []);
});

test('_sanitizeTitelVarianten: trimmt, entquotet, dedupliziert, deckelt auf 5', () => {
  const out = _sanitizeTitelVarianten([
    '  „Der  Titel“ ', 'der titel', 'Das «Ende» naht', 7, '', 'x'.repeat(201),
    'A', 'B', 'C', 'D', 'E',
  ]);
  assert.deepEqual(out, ['Der Titel', 'Das «Ende» naht', 'A', 'B', 'C']);
  assert.deepEqual(_sanitizeTitelVarianten(undefined), []);
});

// ── Kontext-Budget ───────────────────────────────────────────────────────────

test('computePageChangeHunks: null bei gleichem Stand, sonst kompakte Hunks', () => {
  assert.equal(computePageChangeHunks('Gleich.', 'Gleich.'), null);
  assert.equal(computePageChangeHunks('', 'Neu.'), null);
  const before = 'Anfang. ' + 'Füllwort '.repeat(30) + 'Der Hund bellt laut. Ende.';
  const after = 'Anfang. ' + 'Füllwort '.repeat(30) + 'Der Hund bellt leise. Ende.';
  const c = computePageChangeHunks(before, after);
  assert.equal(c.hunks.length, 1);
  assert.equal(c.hunks[0].removed, 'laut');
  assert.equal(c.hunks[0].added, 'leise');
  assert.ok(c.hunks[0].before.length <= 61, 'Kontext gedeckelt');
  assert.equal(c.heavy, false);
  assert.equal(c.omitted, 0);
});

test('computePageChangeHunks: Budget kappt Hunks und weist den Rest aus', () => {
  // Jede zehnte Stelle geändert, mit genug Gleichtext dazwischen für eigene Hunks.
  const words = Array.from({ length: 400 }, (_, i) => `wort${i}`);
  const after = words.map((w, i) => (i % 10 === 0 ? w + 'x' : w)).join(' ');
  const c = computePageChangeHunks(words.join(' '), after, { maxChars: 300 });
  assert.ok(c.hunks.length > 0, 'mindestens ein Hunk');
  assert.ok(c.omitted > 0, 'Rest ausgewiesen');
  assert.equal(c.hunks.length + c.omitted, 40);
  assert.equal(c.heavy, false);
});

test('fitHistory: älteste zuerst raus, erste verbleibende ist eine User-Nachricht', () => {
  const h = [
    { role: 'user', content: 'u1'.repeat(200) },
    { role: 'assistant', content: 'a1'.repeat(200) },
    { role: 'user', content: 'u2' },
    { role: 'assistant', content: 'a2' },
  ];
  const all = fitHistory(h, 100000);
  assert.equal(all.dropped, 0);
  assert.equal(all.messages.length, 4);
  const cut = fitHistory(h, 400);
  assert.equal(cut.dropped, 2);
  assert.equal(cut.messages[0].role, 'user');
  assert.equal(cut.messages[0].content, 'u2');
  const none = fitHistory(h, 0);
  assert.equal(none.messages.length, 0);
});

test('pageChatBudget: Seite ≤ 45 %, Gesamt ≤ 90 % des Input-Budgets', () => {
  const b = pageChatBudget({ inputBudgetChars: 100000 });
  assert.equal(b.pageMax, 45000);
  assert.equal(b.total, 90000);
  assert.ok(b.changeNoteMax >= 1000 && b.changeNoteMax <= 6000);
});

// ── Verlauf mit Vorschlags-Status ────────────────────────────────────────────

test('buildChatMessageHistory: annotate hängt Vorschläge samt Status an; ohne annotate unverändert', async () => {
  const { formatProposalNote } = require('../../lib/chat-history-note');
  const sid = newSession();
  addMsg(sid, 'user', 'Frage');
  addMsg(sid, 'assistant', 'Antwort', [
    { original: 'bellt laut', ersatz: 'bellt leise', applied: true },
    { original: 'Die Katze', ersatz: 'Die alte Katze', status: 'discarded' },
    { original: 'schläft', ersatz: 'döst' },
  ]);
  const plain = buildChatMessageHistory(sid);
  assert.equal(plain[1].content, 'Antwort');
  const annotated = buildChatMessageHistory(sid, {
    annotate: (r) => (r.role === 'assistant' && r.vorschlaege ? formatProposalNote(JSON.parse(r.vorschlaege)) : ''),
  });
  assert.match(annotated[1].content, /\[übernommen\] «bellt laut» → «bellt leise»/);
  assert.match(annotated[1].content, /\[verworfen\]/);
  assert.match(annotated[1].content, /\[offen\] «schläft» → «döst»/);
});

// ── Job ──────────────────────────────────────────────────────────────────────

test('runChatJob: Verlauf trägt frühere Vorschläge, Titelvarianten landen in context_info', async () => {
  const sid = newSession();
  addMsg(sid, 'user', 'Erste Frage');
  addMsg(sid, 'assistant', 'Erste Antwort', [{ original: 'bellt laut', ersatz: 'bellt leise', applied: true }]);
  nextReply = () => JSON.stringify({ antwort: 'Titel:', vorschlaege: [], titel_varianten: ['Hundenacht', 'Bellen'] });
  aiCalls.length = 0;
  const job = await runJob(sid, 'Gib mir Titel');
  assert.equal(job.status, 'done', job.error);
  const { messages, system } = aiCalls[0];
  assert.equal(messages.at(-1).content, 'Gib mir Titel');
  assert.match(messages[1].content, /\[übernommen\]/);
  assert.match(sysText(system), /titel_varianten/);
  const row = db.prepare(`SELECT context_info FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(sid);
  assert.deepEqual(JSON.parse(row.context_info), { titel_varianten: ['Hundenacht', 'Bellen'] });
});

test('runChatJob: geänderte Seite → Diff-Abschnitt statt zweiter Vollfassung', async () => {
  const sid = newSession({ opening: 'Der Hund bellt sehr laut. Die Katze schläft.' });
  // Der Diff bezieht sich auf eine frühere Antwort — ab der zweiten Runde.
  addMsg(sid, 'user', 'Erste Frage');
  addMsg(sid, 'assistant', 'Erste Antwort');
  nextReply = () => JSON.stringify({ antwort: 'ok', vorschlaege: [], titel_varianten: [] });
  aiCalls.length = 0;
  const job = await runJob(sid, 'Was hat sich geändert?');
  assert.equal(job.status, 'done', job.error);
  const sys = sysText(aiCalls[0].system);
  assert.match(sys, /ÄNDERUNGEN DES AUTORS SEIT CHAT-START/);
  assert.match(sys, /\[-sehr-\]/);
  assert.ok(!sys.includes('Der Hund bellt sehr laut. Die Katze schläft.'), 'keine zweite Vollfassung');
});

test('runChatJob: kaputtes JSON → context_info.parse_fallback + lost_vorschlaege', async () => {
  const sid = newSession();
  nextReply = () => '{"antwort": "x", "vorschlaege": [{"original": "a" "ersatz": "b"}}} trailing { broken';
  const job = await runJob(sid, 'Verbessere');
  assert.equal(job.status, 'done', job.error);
  const row = db.prepare(`SELECT context_info, vorschlaege FROM chat_messages WHERE session_id = ? AND role = 'assistant'`).get(sid);
  assert.deepEqual(JSON.parse(row.context_info), { parse_fallback: true, lost_vorschlaege: true });
  assert.equal(row.vorschlaege, null);
});

test('runChatJob: Seite nicht ladbar → Job-Fehler mit i18n-Key statt Antwort über leere Seite', async (t) => {
  const contentStore = require('../../lib/content-store');
  // Der Job liest über den Abschnitts-Leser (loadPagesBatch).
  const realLoad = contentStore.loadPagesBatch;
  contentStore.loadPagesBatch = async () => { throw Object.assign(new Error('weg'), { status: 404 }); };
  t.after(() => { contentStore.loadPagesBatch = realLoad; });
  const sid = newSession();
  aiCalls.length = 0;
  const job = await runJob(sid, 'Hallo?');
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.pageChatLoadFailed');
  assert.equal(aiCalls.length, 0, 'kein KI-Call');
});

test('runChatJob: langer Verlauf wird gekürzt (älteste zuerst) und ausgewiesen statt die Session zu töten', async () => {
  // Nachrichtengrösse am echten Budget des effektiven Providers ausrichten:
  // zwölf Nachrichten à einem Viertel des Gesamtbudgets = dreifacher Überlauf.
  const { getContextConfigFor, resolveProvider } = require('../../lib/ai');
  const per = Math.ceil(pageChatBudget(getContextConfigFor(resolveProvider({ userEmail: USER }))).total / 4);
  const sid = newSession();
  for (let i = 0; i < 6; i++) {
    addMsg(sid, 'user', `Frage ${i} ` + 'x'.repeat(per));
    addMsg(sid, 'assistant', `Antwort ${i} ` + 'y'.repeat(per));
  }
  nextReply = () => JSON.stringify({ antwort: 'kurz', vorschlaege: [], titel_varianten: [] });
  aiCalls.length = 0;
  const job = await runJob(sid, 'Und jetzt?');
  assert.equal(job.status, 'done', job.error);
  const { messages } = aiCalls[0];
  assert.equal(messages[0].role, 'user');
  assert.ok(/ältere Nachrichten dieses Gesprächs wurden aus Platzgründen weggelassen/.test(messages[0].content), 'Kürzungs-Hinweis vorn');
  assert.ok(!messages.some(m => m.content.includes('Frage 0 ')), 'älteste Runde fehlt');
  assert.ok(messages.some(m => m.content.includes('Antwort 5 ')), 'jüngste Runde bleibt');
  const row = db.prepare(`SELECT context_info FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(sid);
  assert.ok(JSON.parse(row.context_info).history_trimmed > 0);
});

test('runChatJob: Seite über dem Deckel → eigener Fehler statt Kontext-Überlauf', async () => {
  const { getContextConfigFor, resolveProvider } = require('../../lib/ai');
  const { pageMax } = pageChatBudget(getContextConfigFor(resolveProvider({ userEmail: USER })));
  const BIG = 82012;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Gross', ?, datetime('now'))`)
    .run(BIG, BOOK, '<p>' + 'Wort '.repeat(Math.ceil(pageMax / 5) + 100) + '</p>');
  const sid = newSession({ pageId: BIG });
  aiCalls.length = 0;
  const job = await runJob(sid, 'Hallo?');
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.pageChatPageTooLarge');
  assert.equal(aiCalls.length, 0);
});

// ── Fundstellen-Prüfung beim Erzeugen (routes/jobs/chat/page-chat-verify.js) ──
// Neuer Text ist weder Fehlerkorrektur noch Stil. Ohne eigene Kategorie landete er
// unter «Stil» oder, schlimmer, im Sammelknopf «Nur Korrekturen übernehmen».
test('Vorschlags-Kategorie «ergaenzung»: Server, Schema, Prompt und Labels kennen dieselben Werte', async () => {
  const { SCHEMA_CHAT } = await import('../../public/js/prompts/page-chat.js');
  const { buildChatSystemPrompt } = await import('../../public/js/prompts/chat.js');
  const typen = SCHEMA_CHAT.properties.vorschlaege.items.properties.typ.enum;
  assert.deepEqual([...typen].sort(), ['ergaenzung', 'korrektur', 'stil']);
  const prompt = JSON.stringify(buildChatSystemPrompt('Titel', 'Der Hund bellt.', [], null, 'System'));
  for (const typ of typen) {
    assert.deepEqual(_sanitizeVorschlaege([{ original: 'a', ersatz: 'b', typ }]), [{ original: 'a', ersatz: 'b', typ }]);
    assert.ok(prompt.includes(typ), `Prompt nennt «${typ}» nicht`);
    for (const lang of ['de', 'en']) {
      assert.ok(require(`../../public/js/i18n/${lang}.json`)[`chat.typ.${typ}`], `${lang}: chat.typ.${typ} fehlt`);
    }
  }
  assert.deepEqual(_sanitizeVorschlaege([{ original: 'a', ersatz: 'b', typ: 'anderes' }]), [{ original: 'a', ersatz: 'b' }]);
});

test('_sanitizeVorschlaege: original/ersatz getrimmt gespeichert', () => {
  assert.deepEqual(_sanitizeVorschlaege([{ original: ' bellt laut ', ersatz: 'bellt leise ' }]),
    [{ original: 'bellt laut', ersatz: 'bellt leise' }]);
});

test('runChatJob: original gegen den Abschnittstext geprüft → match not_found/ambiguous, Modell-Feld verworfen', async () => {
  const pageId = 82091;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Seite 2', ?, datetime('now'))`)
    .run(pageId, BOOK, '<p>Sie sagte: «Komm her». Er kam.</p><p>Er kam.</p>');
  const sid = newSession({ pageId });
  nextReply = () => JSON.stringify({
    antwort: 'Vorschläge',
    vorschlaege: [
      { original: 'sagte: "Komm her"', ersatz: 'rief: "Komm her"', match: 'not_found' },
      { original: 'Er kam.', ersatz: 'Er ging.' },
      { original: 'Das steht nirgends', ersatz: 'Anders' },
    ],
    titel_varianten: [],
  });
  aiCalls.length = 0;
  const job = await runJob(sid, 'Verbessere');
  assert.equal(job.status, 'done', job.error);
  // Prompt-Text mit Absatzgrenze (htmlToTextForPrompt).
  assert.match(sysText(aiCalls[0].system), /Er kam\.\n\nEr kam\./);
  const row = db.prepare(`SELECT vorschlaege FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(sid);
  const vs = JSON.parse(row.vorschlaege);
  assert.equal(vs[0].match, undefined, 'Anführungszeichen-Variante gilt als gefunden; Modell-`match` verworfen');
  assert.equal(vs[1].match, 'ambiguous');
  assert.equal(vs[2].match, 'not_found');
});

test('runChatJob: ein Echo des Verlaufs-Anhangs in der Antwort wird entfernt (Vorschläge stehen in der Liste darunter)', async () => {
  const sid = newSession();
  const echo = '[Deine Änderungsvorschläge in dieser Antwort, Status beim Autor:\n1. [offen] «Der Hund bellt laut.» → «Der Hund bellt leise.»\n]';
  nextReply = () => JSON.stringify({ antwort: `Der Hund bellt laut.\n\n${echo}`, vorschlaege: [], titel_varianten: [] });
  const job = await runJob(sid, 'Wie klingt der Hund?');
  assert.equal(job.status, 'done', job.error);
  const row = db.prepare(`SELECT content FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(sid);
  assert.equal(row.content, 'Der Hund bellt laut.');
});

test('runChatJob: eine gespeicherte Antwort mit Echo kommt ohne Echo im Verlauf an (Anhang frisch angehängt)', async () => {
  const sid = newSession();
  const echo = '[Deine Änderungsvorschläge in dieser Antwort, Status beim Autor:\n1. [offen] «Der Hund bellt laut.» → «Der Hund bellt leise.»\n]';
  addMsg(sid, 'user', 'Frage');
  addMsg(sid, 'assistant', `Alte Antwort\n\n${echo}`, [{ original: 'Der Hund bellt laut.', ersatz: 'Der Hund bellt leise.' }]);
  nextReply = () => JSON.stringify({ antwort: 'ok', vorschlaege: [], titel_varianten: [] });
  await runJob(sid, 'Und?');
  const hist = aiCalls.at(-1).messages.find(m => m.role === 'assistant');
  assert.match(hist.content, /^Alte Antwort/, 'das Echo steht nicht mehr im Verlauf');
  assert.equal((hist.content.match(/Deine Änderungsvorschläge in dieser Antwort/g) || []).length, 1,
    'nur der frisch angehängte Verlaufs-Anhang steht im Verlauf');
});

test('formatProposalNote: nicht gefundener offener Vorschlag wird markiert', () => {
  const { formatProposalNote } = require('../../lib/chat-history-note');
  const out = formatProposalNote([{ original: 'a', ersatz: 'b', match: 'not_found' }, { original: 'c', ersatz: 'd' }]);
  assert.match(out, /\[offen, Stelle nicht im Text gefunden\] «a»/);
  assert.match(out, /\[offen\] «c»/);
});

// ── Ausgangsstand erst bei der ersten Frage ─────────────────────────────────

test('runChatJob: erste Runde → kein Diff, Ausgangsstand = Text, den das Modell sieht', async () => {
  // Snapshot beim Öffnen der Karte, danach weitergeschrieben: das ist für die
  // erste Antwort schlicht der Text, keine „Änderung seit Chat-Start".
  const sid = newSession({ opening: 'Der Hund bellt sehr laut. Die Katze schläft.' });
  nextReply = () => JSON.stringify({ antwort: 'ok', vorschlaege: [], titel_varianten: [] });
  aiCalls.length = 0;
  const job = await runJob(sid, 'Erste Frage');
  assert.equal(job.status, 'done', job.error);
  assert.doesNotMatch(sysText(aiCalls[0].system), /ÄNDERUNGEN DES AUTORS SEIT CHAT-START/);
  const { opening_page_text } = db.prepare('SELECT opening_page_text FROM chat_sessions WHERE id = ?').get(sid);
  assert.equal(opening_page_text, 'Der Hund bellt laut. Die Katze schläft.');

  // Zweite Runde ohne Edit dazwischen: weiterhin kein Diff.
  aiCalls.length = 0;
  const job2 = await runJob(sid, 'Zweite Frage');
  assert.equal(job2.status, 'done', job2.error);
  assert.doesNotMatch(sysText(aiCalls[0].system), /ÄNDERUNGEN DES AUTORS SEIT CHAT-START/);
});

// ── Vorprüfung im POST-Handler ───────────────────────────────────────────────

const OWNED_BOOK = 82002;
const OWNED_PAGE = 82021;
const OWNED_BIG = 82022;
db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, 'PC2', datetime('now'), datetime('now'), ?)`)
  .run(OWNED_BOOK, USER);
require('../../db/book-access').grantAccess(OWNED_BOOK, USER, 'owner', USER);
db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Klein', ?, datetime('now'))`)
  .run(OWNED_PAGE, OWNED_BOOK, '<p>Kurz.</p>');

function ownedSession(pageId) {
  return db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, created_at, last_message_at)
                     VALUES (?, ?, 'page', ?, 'T', datetime('now'), datetime('now'))`).run(OWNED_BOOK, pageId, USER).lastInsertRowid;
}
function post(sid, cfg, body = {}) {
  const { _handleChatPost } = require('../../routes/jobs/chat/shared');
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  const p = _handleChatPost({ body: { session_id: sid, message: 'Frage', ...body }, session: { user: { email: USER } } }, res, {
    jobType: 'chat', kind: 'page', labelFn: () => ({ key: 'x', params: null }), runFn: async () => {}, ...cfg,
  });
  return p.then(() => out);
}
const msgCount = (sid) => db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?').get(sid).n;

test('pageChatPreflight: Abschnitt über dem Deckel → 422 mit chars/max, sonst null', async () => {
  const { pageChatPreflight } = require('../../routes/jobs/chat/page-chat');
  const { getContextConfigFor, resolveProvider } = require('../../lib/ai');
  const { pageMax } = pageChatBudget(getContextConfigFor(resolveProvider({ userEmail: USER })));
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Gross', ?, datetime('now'))`)
    .run(OWNED_BIG, OWNED_BOOK, '<p>' + 'Wort '.repeat(Math.ceil(pageMax / 5) + 100) + '</p>');
  assert.equal(await pageChatPreflight({ page_id: OWNED_PAGE, book_id: OWNED_BOOK }, USER), null);
  const block = await pageChatPreflight({ page_id: OWNED_BIG, book_id: OWNED_BOOK }, USER);
  assert.equal(block.status, 422);
  assert.equal(block.error_code, 'PAGE_CHAT_PAGE_TOO_LARGE');
  assert.equal(block.params.max, pageMax);
  assert.ok(block.params.chars > pageMax);
  // Nicht ladbar ist kein Vorab-Befund — der Job meldet pageChatLoadFailed.
  assert.equal(await pageChatPreflight({ page_id: 999999, book_id: OWNED_BOOK }, USER), null);
});

test('pageChatPreflight: Frage über dem Deckel → 422 PAGE_CHAT_MESSAGE_TOO_LARGE, vor dem Laden des Abschnitts', async () => {
  const { pageChatPreflight } = require('../../routes/jobs/chat/page-chat');
  const { getContextConfigFor, resolveProvider } = require('../../lib/ai');
  const { messageMax } = pageChatBudget(getContextConfigFor(resolveProvider({ userEmail: USER })));
  assert.equal(await pageChatPreflight({ page_id: OWNED_PAGE, book_id: OWNED_BOOK }, USER, 'kurz'), null);
  const block = await pageChatPreflight({ page_id: OWNED_PAGE, book_id: OWNED_BOOK }, USER, 'x'.repeat(messageMax + 1));
  assert.equal(block.status, 422);
  assert.equal(block.error_code, 'PAGE_CHAT_MESSAGE_TOO_LARGE');
  assert.deepEqual(block.params, { chars: messageMax + 1, max: messageMax });
});

test('_handleChatPost: Preflight lehnt ab → Antwort raus, keine Frage in der Session', async () => {
  const sid = ownedSession(OWNED_PAGE);
  const out = await post(sid, {
    preflight: async (req, res) => { res.status(422).json({ error_code: 'PAGE_CHAT_PAGE_TOO_LARGE' }); return false; },
  });
  assert.equal(out.status, 422);
  assert.equal(msgCount(sid), 0);
});

test('_handleChatPost: Doppel-Send während des async Preflights → kein zweiter Insert', async () => {
  const sid = ownedSession(OWNED_PAGE);
  const cmid = 'race-1';
  let firstDone = null;
  const out = await post(sid, {
    // Während dieser Preflight wartet, läuft derselbe Send noch einmal durch
    // (Connection-Loss-Retry) und speichert die Frage.
    preflight: async () => {
      firstDone = await post(sid, {}, { client_msg_id: cmid });
      return true;
    },
  }, { client_msg_id: cmid });
  assert.equal(firstDone.status, 200);
  assert.ok(firstDone.body.jobId);
  assert.equal(out.body.existing, true, 'zweiter Durchlauf erkennt den ersten');
  assert.equal(out.body.jobId, firstDone.body.jobId);
  assert.equal(msgCount(sid), 1);
});

test('_handleChatPost: retry_of ersetzt die unbeantwortete Frage — für jede Chat-Art, ohne eigenen Preflight', async () => {
  const sid = ownedSession(OWNED_PAGE);
  const open = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Frage', datetime('now'))`)
    .run(sid).lastInsertRowid;
  // Kein preflight in der cfg: das Ersetzen gehört dem gemeinsamen Handler.
  const out = await post(sid, {}, { retry_of: open });
  assert.equal(out.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE id = ?').get(open).n, 0, 'alte Frage gelöscht');
  assert.equal(msgCount(sid), 1, 'neue Frage an ihrer Stelle, nicht doppelt');
});

test('_handleChatPost: retry_of behält den Kontext der Frage, nicht den aktuellen, ohne Lauf-Spuren', async () => {
  const sid = ownedSession(OWNED_PAGE);
  const ci = { research_context: { kind: 'page', id: 1 }, run_failed: { cancelled: true }, repeat_of: 7 };
  const open = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at, context_info) VALUES (?, 'user', 'Frage', datetime('now'), ?)`)
    .run(sid, JSON.stringify(ci)).lastInsertRowid;
  // Der Chip zeigt inzwischen etwas anderes — die Wiederholung darf es nicht übernehmen.
  const out = await post(sid, { contextFn: () => ({ research_context: { kind: 'page', id: 2 } }) }, { retry_of: open });
  assert.equal(out.status, 200);
  const row = db.prepare(`SELECT context_info FROM chat_messages WHERE session_id = ? AND role = 'user'`).get(sid);
  const got = JSON.parse(row.context_info);
  assert.deepEqual(got.research_context, { kind: 'page', id: 1 });
  assert.equal(got.run_failed, undefined, 'Teil-Verlauf des alten Laufs reist nicht mit');
  assert.notEqual(got.repeat_of, 7, 'alte Wiederholungs-Markierung reist nicht mit');
});

test('_handleChatPost: retry_of auf eine schon beantwortete Frage → neuer Kontext aus contextFn', async () => {
  const sid = ownedSession(OWNED_PAGE);
  const q = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'Frage', datetime('now'))`).run(sid).lastInsertRowid;
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'assistant', 'Antwort', datetime('now'))`).run(sid);
  await post(sid, { contextFn: () => ({ research_context: { kind: 'page', id: 2 } }) }, { retry_of: q });
  const last = db.prepare(`SELECT context_info FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT 1`).get(sid);
  assert.deepEqual(JSON.parse(last.context_info).research_context, { kind: 'page', id: 2 });
});

test('pageChatPreflight: rechnet mit der Modellstufe des Jobs `chat`, nicht mit dem globalen Modell', async () => {
  const appSettings = require('../../lib/app-settings');
  const { pageChatPreflight, _jobContextConfig } = require('../../routes/jobs/chat/page-chat');
  const { getContextConfigFor, resolveProvider } = require('../../lib/ai');
  const { getContext } = require('../../lib/log-context');
  const prevTier = appSettings.get('ai.claude.tier.job.chat');
  const prevWin = appSettings.get('ai.claude.context_window.tier.light');
  try {
    appSettings.set('ai.claude.tier.job.chat', 'light');
    appSettings.set('ai.claude.context_window.tier.light', 40000);
    const globalMax = pageChatBudget(getContextConfigFor(resolveProvider({ userEmail: USER }))).pageMax;
    const tierMax = pageChatBudget(_jobContextConfig(USER)).pageMax;
    assert.ok(tierMax < globalMax, `Stufe (${tierMax}) kleiner als global (${globalMax})`);
    assert.equal(getContext().aiJob, undefined, 'kein Stufen-Bag bleibt am Aufrufer hängen');
    const pid = 82099;
    db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Mittel', ?, datetime('now'))`)
      .run(pid, OWNED_BOOK, '<p>' + 'Wort '.repeat(Math.ceil(tierMax / 5) + 100) + '</p>');
    const block = await pageChatPreflight({ page_id: pid, book_id: OWNED_BOOK }, USER);
    assert.equal(block?.status, 422, 'passt global, aber nicht in die Stufe des Jobs');
    assert.equal(block.params.max, tierMax);
  } finally {
    appSettings.set('ai.claude.tier.job.chat', prevTier);
    appSettings.set('ai.claude.context_window.tier.light', prevWin);
  }
});

test('runChatJob: abgeschnittene Antwort → Job-Fehler, Verbrauch trotzdem im Kosten-Ledger', async () => {
  const sid = newSession();
  nextResult = { text: '{"antwort":"hal', truncated: true, tokensIn: 1234, tokensOut: 99 };
  {
    const before = db.prepare(`SELECT COUNT(*) AS n FROM ai_cost_ledger WHERE type = 'page' AND tokens_in = 1234`).get().n;
    const job = await runJob(sid, 'Frage, die abgeschnitten wird');
    assert.equal(job.status, 'error');
    const after = db.prepare(`SELECT COUNT(*) AS n FROM ai_cost_ledger WHERE type = 'page' AND tokens_in = 1234`).get().n;
    assert.equal(after, before + 1);
  }
});

test('runChatJob: Session einer anderen Art → sessionNotFound, kein KI-Call', async () => {
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, created_at, last_message_at)
                          VALUES (?, NULL, 'book', ?, 'B', datetime('now'), datetime('now'))`).run(BOOK, USER).lastInsertRowid;
  const n = aiCalls.length;
  const job = await runJob(sid, 'Frage');
  assert.equal(job.status, 'error');
  assert.equal(aiCalls.length, n);
});

test('splitCurrentTurn: offene Frage gekennzeichnet im Turn, gleichlautende (auch mehrabsätzige) nur einmal', async () => {
  const { splitCurrentTurn } = require('../../routes/jobs/shared');
  const { buildPendingTurn } = await import('../../public/js/prompts/chat-pending-turn.js');
  const A = { role: 'assistant', content: 'A' };
  const fmt = { formatTurn: buildPendingTurn };
  assert.deepEqual(splitCurrentTurn([{ role: 'user', content: 'F' }, A, { role: 'user', content: 'neu' }], 'neu', { open: [], ...fmt }),
    { history: [{ role: 'user', content: 'F' }, A], turn: 'neu', text: 'neu' });
  const r = splitCurrentTurn([{ role: 'user', content: 'alt\n\nnachtrag' }], 'nachtrag', { open: ['alt'], ...fmt });
  assert.deepEqual(r.history, []);
  assert.equal(r.text, 'alt\n\nnachtrag', 'Klartext für Suche, Figuren, Titel — ohne Kennzeichnung');
  assert.match(r.turn, /=== FRÜHERE NACHRICHT OHNE ANTWORT ===\n\nalt\n\n=== AKTUELLE NACHRICHT ===\n\nnachtrag$/);
  const q = 'Absatz eins\n\nAbsatz zwei';
  assert.equal(splitCurrentTurn([{ role: 'user', content: `${q}\n\n${q}` }], q, { open: [q], ...fmt }).turn, q,
    'mehrabsätzige Frage, wortgleich neu getippt: nur einmal');
  assert.equal(splitCurrentTurn([{ role: 'user', content: 'g\n\ng\n\nx' }], 'x', { open: ['g', 'g'], ...fmt }).turn.match(/\bg\b/g).length, 1);
  assert.deepEqual(splitCurrentTurn([], 'x'), { history: [], turn: 'x', text: 'x' });
});

test('openQuestions: nur unbeantwortete Fragen vor der aktuellen, jünger als 1 h', () => {
  const { openQuestions } = require('../../routes/jobs/shared');
  const sid = newSession();
  const at = (min) => new Date(Date.UTC(2026, 1, 1, 0, 0, 0) + min * 60000).toISOString();
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)`);
  ins.run(sid, 'user', 'beantwortet', at(0));
  ins.run(sid, 'assistant', 'A', at(1));
  ins.run(sid, 'user', 'zu alt', at(2));
  ins.run(sid, 'user', 'offen', at(72));
  ins.run(sid, 'user', 'aktuell', at(102));
  assert.deepEqual(openQuestions(sid), ['offen']);
  // SQLite-Form ohne Zone (datetime('now')) zählt als UTC.
  const sid2 = newSession();
  ins.run(sid2, 'user', 'offen', '2026-02-01 00:00:00');
  ins.run(sid2, 'user', 'aktuell', '2026-02-01 00:59:00');
  assert.deepEqual(openQuestions(sid2), ['offen']);
  const sid3 = newSession();
  ins.run(sid3, 'user', 'F', at(0));
  ins.run(sid3, 'assistant', 'A', at(1));
  assert.deepEqual(openQuestions(sid3), [], 'letzte Nachricht ist eine Antwort');
});

test('runChatJob: offene Frage + Nachtrag gekennzeichnet; offene Frage älter als 1 h fällt weg', async () => {
  const sid = newSession();
  const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', ?, ?)`);
  ins.run(sid, 'Uralte Frage zum Wetter', '2025-06-01T00:00:00.000Z');
  addMsg(sid, 'user', 'Was macht der Hund?');
  const job = await runJob(sid, 'ich meinte die Katze');
  assert.equal(job.status, 'done', job.error);
  const msgs = aiCalls.at(-1).messages;
  assert.equal(msgs.length, 1, 'kein Verlauf: beide Fragen gehören zum Turn');
  const last = String(msgs.at(-1).content);
  assert.match(last, /FRÜHERE NACHRICHT OHNE ANTWORT ===\n\nWas macht der Hund\?[\s\S]*AKTUELLE NACHRICHT ===\n\nich meinte die Katze/);
  assert.doesNotMatch(last, /Uralte Frage/);
});

test('runChatJob: Figur, die nur die offene Frage nennt, steht im Figuren-Nachtrag', async () => {
  const B = 82005;
  db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'PF', datetime('now'), datetime('now'))`).run(B);
  const T = '2026-01-01T00:00:00.000Z';
  const c1 = db.prepare('INSERT INTO chapters (book_id, chapter_name, position, updated_at) VALUES (?, ?, 0, ?)').run(B, 'Eins', T).lastInsertRowid;
  const c2 = db.prepare('INSERT INTO chapters (book_id, chapter_name, position, updated_at) VALUES (?, ?, 1, ?)').run(B, 'Zwei', T).lastInsertRowid;
  const P = 82051;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, body_html, updated_at) VALUES (?, ?, 'S', ?, 0, '<p>Es regnet.</p>', ?)`).run(P, B, c1, T);
  const fig = (figId, name, ch) => {
    const id = db.prepare('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)').run(B, figId, name, USER, T).lastInsertRowid;
    db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit) VALUES (?, ?, 1)').run(id, ch);
  };
  fig('fig_1', 'Hanna Moser', c1);
  fig('fig_2', 'Konrad Weissbach', c2);
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, created_at, last_message_at)
                          VALUES (?, ?, 'page', ?, 'T', datetime('now'), datetime('now'))`).run(B, P, USER).lastInsertRowid;
  addMsg(sid, 'user', 'Wie wirkt Konrad Weissbach hier?');
  const userMsgId = addMsg(sid, 'user', 'ich meinte im Dialog');
  const jobId = createJob('chat', B, USER, 'job.label.chat', null, sid);
  await runChatJob(jobId, sid, userMsgId, 'ich meinte im Dialog', USER);
  assert.equal(jobs.get(jobId).status, 'done', jobs.get(jobId).error);
  const last = String(aiCalls.at(-1).messages.at(-1).content);
  assert.match(last, /FIGUREN AUS DER FRAGE[\s\S]*Konrad Weissbach/);
});

test('runChatJob: übernommene Lektorat-Befunde fehlen im Prompt, offene, Szenen und Fazit bleiben', async () => {
  const P = 82061;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'L', '<p>Er kam morgen. Er ging plözlich.</p>', datetime('now'))`).run(P, BOOK);
  const fehler = [
    { typ: 'rechtschreibung', original: 'Morgen kam er', korrektur: 'morgen kam er', erklaerung: 'UEBERNOMMEN-A' },
    { typ: 'rechtschreibung', original: 'plözlich', korrektur: 'plötzlich', erklaerung: 'OFFEN-B' },
  ];
  db.prepare(`INSERT INTO page_checks (page_id, book_id, checked_at, error_count, errors_json, applied_errors_json, szenen_json, fazit, user_email, saved, saved_at)
              VALUES (?, ?, '2026-01-01T10:00:00.000Z', 2, ?, ?, ?, 'FAZIT-C', ?, 1, '2026-01-01T10:05:00.000Z')`)
    .run(P, BOOK, JSON.stringify(fehler), JSON.stringify([fehler[0]]),
      JSON.stringify([{ titel: 'Szene X', wertung: 'mittel', kommentar: 'SZENE-D' }]), USER);
  const sid = newSession({ pageId: P });
  const job = await runJob(sid, 'Was sagt das Lektorat?');
  assert.equal(job.status, 'done', job.error);
  const sys = sysText(aiCalls.at(-1).system);
  assert.doesNotMatch(sys, /UEBERNOMMEN-A/, 'übernommener Befund steht nicht mehr im Prompt');
  assert.match(sys, /OFFEN-B/);
  assert.match(sys, /SZENE-D/);
  assert.match(sys, /FAZIT-C/);
  assert.match(sys, /1 Befund bereits übernommen/);
});

// ── Verlauf-Minimum + Kürzen der Zusatzblöcke (page-chat-context.js) ─────────

test('historyReserve: was der Verlauf braucht, höchstens der Mindestanteil; ohne Verlauf 0', () => {
  const { historyReserve, HISTORY_MIN_SHARE } = require('../../routes/jobs/chat/page-chat-context');
  assert.equal(historyReserve([], 100000), 0);
  const klein = historyReserve([{ role: 'user', content: 'x'.repeat(100) }], 100000);
  assert.ok(klein > 100 && klein < 1000);
  assert.equal(historyReserve([{ role: 'user', content: 'x'.repeat(90000) }], 100000), Math.floor(100000 * HISTORY_MIN_SHARE));
});

test('shrinkKontextCaps: passt → null; sonst alle Zusatzblöcke mit gleichem Faktor', () => {
  const { shrinkKontextCaps } = require('../../routes/jobs/chat/page-chat-context');
  const sizes = { figuren: 4000, zeitstrahl: 2000, lektorat: 2000, abschnitt: 10000 };
  assert.equal(shrinkKontextCaps(sizes, 20000, 20000), null);
  // 8000 schrumpfbar, 12000 fest; Platz 16000 → Faktor 0,5.
  const caps = shrinkKontextCaps(sizes, 20000, 16000);
  assert.equal(caps.figuren, 2000);
  assert.equal(caps.zeitstrahl, 1000);
  assert.equal(caps.lektorat, 1000);
  assert.equal(caps.szenen, 0);
  // Fester Teil allein zu gross → alles auf 0, der Job entscheidet über den Fehler.
  assert.equal(shrinkKontextCaps(sizes, 20000, 5000).figuren, 0);
  assert.equal(shrinkKontextCaps({ abschnitt: 10000 }, 20000, 5000), null, 'nichts zu kürzen');
});

test('runChatJob: kleines Fenster, grosser Abschnitt → Zusatzblöcke schrumpfen, Verlauf behält seinen Mindestplatz', async () => {
  const appSettings = require('../../lib/app-settings');
  const { _jobContextConfig } = require('../../routes/jobs/chat/page-chat');
  const { HISTORY_MIN_SHARE } = require('../../routes/jobs/chat/page-chat-context');
  const prevTier = appSettings.get('ai.claude.tier.job.chat');
  const prevWin = appSettings.get('ai.claude.context_window.tier.light');
  try {
    appSettings.set('ai.claude.tier.job.chat', 'light');
    appSettings.set('ai.claude.context_window.tier.light', 80000);
    const budget = pageChatBudget(_jobContextConfig(USER));
    const B2 = 82101;
    const P2 = 82111;
    db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Eng', datetime('now'), datetime('now'))`).run(B2);
    db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Lang', ?, datetime('now'))`)
      .run(P2, B2, '<p>' + 'Wort '.repeat(Math.floor(budget.pageMax * 0.95 / 5)) + '</p>');
    // Figuren-Dossiers weit über dem Figuren-Deckel (25 % des Budgets).
    for (let i = 0; i < 150; i++) {
      db.prepare(`INSERT INTO figures (book_id, fig_id, name, beschreibung, updated_at, user_email) VALUES (?, ?, ?, ?, datetime('now'), ?)`)
        .run(B2, `f${i}`, `Figur ${i}`, 'Beschreibung. '.repeat(12), USER);
    }
    const sid = db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, title, created_at, last_message_at)
                            VALUES (?, ?, 'page', ?, 'T', datetime('now'), datetime('now'))`).run(B2, P2, USER).lastInsertRowid;
    // Verlauf: sechs Runden, zusammen mehr als der Mindestanteil (kleine Nachrichten,
    // damit das Kürzen in Runden den Platz fein ausnutzt).
    const per = Math.ceil(budget.total * HISTORY_MIN_SHARE / 8);
    for (let i = 0; i < 6; i++) {
      addMsg(sid, 'user', `Frage ${i} ` + 'x'.repeat(per));
      addMsg(sid, 'assistant', `Antwort ${i} ` + 'y'.repeat(per));
    }
    nextReply = () => JSON.stringify({ antwort: 'kurz', vorschlaege: [], titel_varianten: [] });
    aiCalls.length = 0;
    const userMsgId = addMsg(sid, 'user', 'Und jetzt?');
    const jobId = createJob('chat', B2, USER, 'job.label.chat', null, sid);
    // Wie die Queue (shared/queue.js#drainQueue): eigener ALS-Kontext, sonst bindet
    // bindJobTier die Modellstufe nicht und der Job rechnet mit dem globalen Fenster.
    const { runWithContext } = require('../../lib/log-context');
    await runWithContext({}, () => runChatJob(jobId, sid, userMsgId, 'Und jetzt?', USER));
    const job = jobs.get(jobId);
    assert.equal(job.status, 'done', job.error);
    const { messages, system } = aiCalls[0];
    const sysChars = sysText(system).length;
    const verlauf = messages.slice(0, -1).reduce((n, m) => n + m.content.length, 0);
    assert.ok(sysChars + messages.at(-1).content.length + verlauf <= budget.total, 'passt ins Budget');
    assert.ok(verlauf >= budget.total * HISTORY_MIN_SHARE * 0.7, `Verlauf behält seinen Platz (${verlauf})`);
    assert.ok(messages.some(m => m.content.includes('Antwort 5 ')), 'jüngste Runde bleibt');
    assert.match(sysText(system), /Figur 0/, 'Figuren-Block bleibt, nur kleiner');
  } finally {
    appSettings.set('ai.claude.tier.job.chat', prevTier);
    appSettings.set('ai.claude.context_window.tier.light', prevWin);
  }
});

test('Abgebrochener Call: der angefallene Verbrauch steht im Ledger', async () => {
  const real = nextReply;
  nextReply = () => { throw Object.assign(new Error('job.error.aiTimeout'), { code: 'AI_TIMEOUT', aiUsage: { provider: 'claude', model: 'claude-opus-5-5', tokensIn: 900, tokensOut: 40, cacheReadIn: 800 } }); };
  try {
    const job = await runJob(newSession(), 'Frage');
    assert.equal(job.status, 'error');
    const row = db.prepare('SELECT tokens_in, tokens_out, cache_read_in FROM ai_cost_ledger WHERE source_ref = ?').get(`chatjob:${job.id}`);
    assert.deepEqual({ ...row }, { tokens_in: 900, tokens_out: 40, cache_read_in: 800 });
  } finally { nextReply = real; }
});
