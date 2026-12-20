// Ideen-Chat: Vorschlags-Werkzeuge (routes/jobs/ideen-chat-tools.js) + Kontext
// (routes/jobs/ideen-chat-context.js) gegen eine Wegwerf-DB.
//  - propose_* validieren gegen den Ideen-Stand und sammeln in ctx.proposals,
//    schreiben aber NICHTS (der User übernimmt jeden Vorschlag einzeln).
//  - «erledigt» braucht einen Beleg, und der Beleg muss wörtlich im Abschnitt stehen.
//  - Anker-, Stufen- und Buch-Regeln spiegeln routes/ideen.js.
//  - Fremde Ideen (anderer User) sind unsichtbar.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('ideen-chat-tools');

const schema = require('../../db/schema');
const appUsers = require('../../db/app-users');
const ideenDb = require('../../db/ideen');
const plot = require('../../db/plot');
const { setBookIdeenStages } = require('../../db/book-settings');
const { db } = require('../../db/connection');
const { loadOrderedBookContents } = require('../../routes/jobs/shared');
const { executeIdeenChatTool, MAX_PROPOSALS } = require('../../routes/jobs/ideen-chat-tools');
const { collectClassicProposals } = require('../../routes/jobs/ideen-chat');
const {
  loadIdeenState, ideenOutline, gliederungOutline, targetsOutline, sessionIdeenProposalMemory,
} = require('../../routes/jobs/ideen-chat-context');

const USER = 'ideenchat@x.test';
const OTHER = 'fremd@x.test';
const BOOK = 770201;
const OTHER_BOOK = 770202;

appUsers.createUser({ email: USER, displayName: 'Ideen Chat' });
appUsers.createUser({ email: OTHER, displayName: 'Fremd' });
schema.upsertBookByName(BOOK, 'Ideen-Chat-Testbuch');
schema.upsertBookByName(OTHER_BOOK, 'Anderes Buch');

const NOW = '2026-01-01T00:00:00.000Z';
const ch1 = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(BOOK, 'Aufbruch').lastInsertRowid;
const ch2 = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(BOOK, 'Heimkehr').lastInsertRowid;
const chForeign = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(OTHER_BOOK, 'Fremd').lastInsertRowid;
const P1 = 7702011;
const P2 = 7702012;
const P_FOREIGN = 7702021;
const insPage = db.prepare(`INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, updated_at) VALUES (?, ?, ?, ?, ?, ?)`);
insPage.run(P1, BOOK, ch1, 'Der Brief', '<p>Anna öffnet den Brief. Darin steht: «Komm nach Hause, Vater ist krank.»</p>', NOW);
insPage.run(P2, BOOK, ch2, 'Am Bahnhof', '<p>Der Zug fährt ein.</p>', NOW);
insPage.run(P_FOREIGN, OTHER_BOOK, chForeign, 'Fremd', '<p>x</p>', NOW);
// «Heimkehr» hat zwei Abschnitte (Kapitel-Anker bleibt Kapitel-Anker), «Epilog»
// nur einen — dort ist ein Kapitel-Anker derselbe Ort wie sein Abschnitt.
insPage.run(7702014, BOOK, ch2, 'Ankunft', '<p>Sie steigt aus.</p>', NOW);
const chSole = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(BOOK, 'Epilog').lastInsertRowid;
const P_SOLE = 7702015;
insPage.run(P_SOLE, BOOK, chSole, 'Danach', '<p>Jahre später.</p>', NOW);
const iSole = ideenDb.createIdee({ bookId: BOOK, pageId: P_SOLE, userEmail: USER, content: 'Zeitsprung markieren' });

const iBook = ideenDb.createIdee({ bookId: BOOK, userEmail: USER, content: 'Die Schwester sollte am Bahnhof warten' });
const iPage = ideenDb.createIdee({ bookId: BOOK, pageId: P1, userEmail: USER, content: 'Brief: Grund der Heimkehr nennen' });
const iChapter = ideenDb.createIdee({ bookId: BOOK, chapterId: ch2, userEmail: USER, content: 'Zeitangabe prüfen' });
const iDone = ideenDb.createIdee({ bookId: BOOK, pageId: P2, userEmail: USER, content: 'Erledigte Sache' });
ideenDb.updateIdee(iDone, USER, { status: 'erledigt' });
const iForeign = ideenDb.createIdee({ bookId: BOOK, userEmail: OTHER, content: 'Private Pendenz von jemand anderem' });

const act = plot.createAct(BOOK, USER, { name: 'Akt 1' });
const beat = plot.createBeat(BOOK, act.id, USER, { titel: 'Heimkehr' });

const tree = await loadOrderedBookContents(BOOK, { includeExcluded: true });
const ideenCount = () => db.prepare('SELECT COUNT(*) AS n FROM ideen WHERE book_id = ?').get(BOOK).n;
const mkCtx = () => ({
  bookId: BOOK, userEmail: USER, tree, proposals: [],
  offeredTools: new Set(['get_pages']), logger: { info() {}, warn() {} },
});

test('Kontext: nur eigene Ideen, gruppiert nach Ort, mit ids', () => {
  const state = loadIdeenState(BOOK, USER, tree);
  assert.equal(state.ideen.length, 5);
  assert.ok(!state.ideeById.has(iForeign));
  const out = ideenOutline(state);
  assert.match(out, /^BUCH \(ohne Ort/);
  assert.match(out, new RegExp(`KAPITEL \\[chapter#${ch1}\\] «Aufbruch»`));
  assert.match(out, new RegExp(`ABSCHNITT \\[page#${P1}\\] «Der Brief»`));
  assert.match(out, new RegExp(`\\[#${iPage}\\] \\(offen\\)`));
  assert.ok(!out.includes('Private Pendenz'));
  const glied = gliederungOutline(state);
  assert.match(glied, new RegExp(`Abschnitt \\[page#${P2}\\] «Am Bahnhof»`));
  assert.match(targetsOutline(state), new RegExp(`\\[beat#${beat.id}\\] «Heimkehr»`));
});

test('propose_idee: Kapitel-Anker eines Einabschnitts-Kapitels wird zum Abschnitt', async () => {
  const ctx = mkCtx();
  const out = await executeIdeenChatTool('propose_idee', { content: 'Jahreszahl nennen', chapter_id: chSole }, ctx);
  assert.equal(out.ok, true);
  assert.deepEqual(ctx.proposals[0].fields, { content: 'Jahreszahl nennen', page_id: P_SOLE });
  assert.equal(ctx.proposals[0].labels.anchor_kind, 'page');
  // Umzug der Abschnitts-Idee «an ihr Kapitel» ist kein Ortswechsel.
  const move = await executeIdeenChatTool('propose_idee', { idee_id: iSole, chapter_id: chSole }, ctx);
  assert.ok(move.error);
});

test('propose_idee: neue Idee mit Ort wird gesammelt, nicht geschrieben', async () => {
  const ctx = mkCtx();
  const before = ideenCount();
  const out = await executeIdeenChatTool('propose_idee', { content: 'Vater im Spital zeigen', chapter_id: ch2, begruendung: 'Lücke' }, ctx);
  assert.equal(out.ok, true);
  assert.equal(ideenCount(), before);
  const p = ctx.proposals[0];
  assert.equal(p.type, 'idee_create');
  assert.deepEqual(p.fields, { content: 'Vater im Spital zeigen', chapter_id: ch2 });
  assert.equal(p.labels.anchor, 'Heimkehr');
  assert.equal(p.begruendung, 'Lücke');
});

test('propose_idee: Anker im fremden Buch, beide Anker, status bei neuer Idee → error', async () => {
  const ctx = mkCtx();
  assert.ok((await executeIdeenChatTool('propose_idee', { content: 'x', page_id: P_FOREIGN, begruendung: 'b' }, ctx)).error);
  assert.ok((await executeIdeenChatTool('propose_idee', { content: 'x', page_id: P1, chapter_id: ch1, begruendung: 'b' }, ctx)).error);
  assert.ok((await executeIdeenChatTool('propose_idee', { content: 'x', status: 'erledigt', begruendung: 'b' }, ctx)).error);
  assert.ok((await executeIdeenChatTool('propose_idee', { content: '  ', begruendung: 'b' }, ctx)).error);
  assert.equal(ctx.proposals.length, 0);
});

test('«erledigt»: ohne Beleg abgelehnt, mit erfundenem Zitat abgelehnt, mit wörtlichem Zitat gesammelt', async () => {
  const ctx = mkCtx();
  assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iPage, status: 'erledigt', begruendung: 'b' }, ctx)).error, /beleg/);
  assert.match((await executeIdeenChatTool('propose_idee', {
    idee_id: iPage, status: 'erledigt', beleg: 'Vater liegt im Sterben', beleg_page_id: P1, begruendung: 'b',
  }, ctx)).error, /steht so nicht/);
  // Toleranz gegenüber Anführungszeichen und Whitespace (lib/quote-verify.js).
  const ok = await executeIdeenChatTool('propose_idee', {
    idee_id: iPage, status: 'erledigt', beleg: '"Komm nach Hause,  Vater ist krank."', beleg_page_id: P1, begruendung: 'eingelöst',
  }, ctx);
  assert.equal(ok.ok, true);
  const p = ctx.proposals[0];
  assert.equal(p.type, 'idee_update');
  assert.deepEqual(p.fields, { status: 'erledigt' });
  assert.deepEqual(p.before, { status: 'offen' });
  assert.equal(p.beleg.page_id, P1);
  assert.equal(p.labels.beleg_page, 'Der Brief');
});

test('Stufe: abgeschaltete Stufe und No-Op werden abgelehnt', async () => {
  setBookIdeenStages(BOOK, ['offen', 'erledigt']);
  try {
    const ctx = mkCtx();
    assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iChapter, status: 'verworfen', begruendung: 'b' }, ctx)).error, /abgeschaltet/);
    assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iChapter, status: 'offen', begruendung: 'b' }, ctx)).error, /ändert/);
  } finally {
    setBookIdeenStages(BOOK, ['offen', 'in_arbeit', 'erledigt', 'verworfen']);
  }
});

test('Anker: Buch-Idee zuordnen und Art-Wechsel ja; abgeschlossene Idee, fremde Idee nein', async () => {
  const ctx = mkCtx();
  const ok = await executeIdeenChatTool('propose_idee', { idee_id: iBook, page_id: P2, begruendung: 'Bahnhof' }, ctx);
  assert.equal(ok.ok, true);
  assert.deepEqual(ctx.proposals[0].fields, { page_id: P2 });
  assert.equal(ctx.proposals[0].labels.anchor, 'Am Bahnhof');
  assert.equal(ctx.proposals[0].labels.anchor_before, null);
  // Kapitel-Idee → Abschnitt: Art-Wechsel erlaubt, `before` hält den alten Anker.
  assert.equal((await executeIdeenChatTool('propose_idee', { idee_id: iChapter, page_id: P1, begruendung: 'b' }, ctx)).ok, true);
  assert.deepEqual(ctx.proposals[1].fields, { page_id: P1 });
  assert.equal(ctx.proposals[1].before.page_id, null);
  assert.ok(ctx.proposals[1].before.chapter_id);
  assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iDone, page_id: P1, begruendung: 'b' }, ctx)).error, /abgeschlossen/);
  assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iForeign, content: 'gekapert', begruendung: 'b' }, ctx)).error, /gibt es nicht/);
});

test('propose_idee_link: gegen Zielliste, idee_ref auf neue Idee, Dublette abgelehnt', async () => {
  const ctx = mkCtx();
  assert.equal((await executeIdeenChatTool('propose_idee_link', { idee_id: iBook, target_kind: 'beat', target_id: beat.id, begruendung: 'b' }, ctx)).ok, true);
  assert.equal(ctx.proposals[0].labels.target, 'Heimkehr');
  assert.ok((await executeIdeenChatTool('propose_idee_link', { idee_id: iBook, target_kind: 'beat', target_id: 999999, begruendung: 'b' }, ctx)).error);
  assert.ok((await executeIdeenChatTool('propose_idee_link', { idee_id: iBook, target_kind: 'figur', target_id: 1, begruendung: 'b' }, ctx)).error);
  await executeIdeenChatTool('propose_idee', { content: 'Neu', begruendung: 'b' }, ctx);
  const refOut = await executeIdeenChatTool('propose_idee_link', { idee_ref: 2, target_kind: 'beat', target_id: beat.id, begruendung: 'b' }, ctx);
  assert.equal(refOut.ok, true);
  assert.equal(ctx.proposals[2].idee_ref, 2);
  assert.ok((await executeIdeenChatTool('propose_idee_link', { idee_ref: 1, target_kind: 'beat', target_id: beat.id, begruendung: 'b' }, ctx)).error);

  ideenDb.addIdeaLink(iChapter, BOOK, 'beat', beat.id, USER);
  const ctx2 = mkCtx();
  assert.match((await executeIdeenChatTool('propose_idee_link', { idee_id: iChapter, target_kind: 'beat', target_id: beat.id, begruendung: 'b' }, ctx2)).error, /schon verknüpft/);
});

test('Deckel und unbekannte Lese-Werkzeuge', async () => {
  const ctx = mkCtx();
  for (let i = 0; i < MAX_PROPOSALS; i++) ctx.proposals.push({ type: 'idee_create' });
  assert.match((await executeIdeenChatTool('propose_idee', { content: 'x', begruendung: 'b' }, ctx)).error, /Höchstens/);
  await assert.rejects(() => executeIdeenChatTool('get_stil_metrics', {}, mkCtx()), /Unbekanntes Werkzeug/);
});

test('klassischer Pfad: gültige Vorschläge durch dieselben Handler, Rest gezählt', async () => {
  const ctx = mkCtx();
  const { proposals, rejected } = await collectClassicProposals([
    { werkzeug: 'propose_idee', content: 'Klassisch neu', page_id: 0, chapter_id: null, begruendung: 'b' },
    { werkzeug: 'propose_idee', idee_id: iPage, status: 'erledigt', begruendung: 'ohne Beleg' },
    { werkzeug: 'gibts_nicht', begruendung: 'b' },
  ], ctx, null);
  assert.equal(proposals.length, 1);
  assert.deepEqual(proposals[0].fields, { content: 'Klassisch neu' });
  assert.equal(rejected, 2);
});

test('Gedächtnis: frühere Vorschläge der Session mit Status', () => {
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'ideen', ?, ?, ?)`)
    .run(BOOK, USER, NOW, NOW).lastInsertRowid;
  const ci = { proposals: [
    { type: 'idee_create', fields: { content: 'Eins' }, applied_at: NOW },
    { type: 'idee_update', idee_id: iPage, fields: { status: 'erledigt' }, labels: { idee: 'Brief' }, status: 'discarded' },
  ] };
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'a', ?, ?)`)
    .run(sid, JSON.stringify(ci), NOW);
  const mem = sessionIdeenProposalMemory(sid);
  assert.deepEqual(mem.map(m => m.state), ['applied', 'discarded']);
  assert.match(mem[1].label, /→ erledigt/);
});

// ── Beleg-Heuhaufen = der Text, den das Modell liest (htmlToText) ─────────────
const P_MARKUP = 7702013;
insPage.run(P_MARKUP, BOOK, ch1, 'Markup',
  '<p>Sie las das Buch <em>Der Prozess</em>, ging dann zum <a href="https://example.org">Bahnhof</a>.</p>'
  + '<table><thead><tr><th>Ort</th><th>Zeit</th></tr></thead><tbody><tr><td>Bern</td><td>Morgens</td></tr></tbody></table>'
  + '<p>Danach kam die Nachricht.</p>'
  + '<div class="msg-thread"><p class="msg-in">bin gleich da</p><p class="msg-out">ok, 5 min</p></div>', NOW);

test('Beleg-Prüfung: Inline-Markup, Tabelle und SMS-Verlauf wie im Lese-Werkzeug', async () => {
  const { pageQuoteHaystack, belegInPage } = require('../../routes/jobs/ideen-chat-tools');
  const { htmlToText } = require('../../routes/jobs/shared');
  const { normalizeForQuoteMatch } = require('../../lib/quote-verify');
  const html = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(P_MARKUP).body_html;
  // Ein Weg: derselbe HTML→Text wie get_pages/get_chapter_text.
  assert.equal(pageQuoteHaystack(html), normalizeForQuoteMatch(htmlToText(html)));
  // Satzzeichen direkt hinter einem Inline-Tag (kein Leerzeichen davor).
  assert.equal(await belegInPage(P_MARKUP, 'das Buch Der Prozess, ging dann zum Bahnhof'), true);
  // Tabellen sieht das Modell als Kurzform mit Kopf — ein Zitat daraus trägt.
  assert.equal(await belegInPage(P_MARKUP, 'Kopf: Ort | Zeit'), true);
  // Nachrichten eines SMS-Verlaufs bleiben Wortlaut.
  assert.equal(await belegInPage(P_MARKUP, 'ok, 5 min'), true);
  assert.equal(await belegInPage(P_MARKUP, 'Vater ist krank'), false);
  // Fremdes Buch bzw. unbekannter Abschnitt: nie ein Treffer.
  assert.equal(await belegInPage(P_MARKUP, 'ok, 5 min', OTHER_BOOK), false);
  assert.equal(await belegInPage(99999999, 'x'), false);

  const ctx = { ...mkCtx(), tree: await loadOrderedBookContents(BOOK, { includeExcluded: true }) };
  const out = await executeIdeenChatTool('propose_idee', {
    idee_id: iPage, status: 'erledigt', beleg: 'Buch Der Prozess, ging', beleg_page_id: P_MARKUP, begruendung: 'b',
  }, ctx);
  assert.equal(out.ok, true, out.error);
});

test('anker_loesen: offene Idee zurück ans Buch; nicht für Buch-Ideen, abgeschlossene, neue', async () => {
  const ctx = mkCtx();
  const ok = await executeIdeenChatTool('propose_idee', { idee_id: iChapter, anker_loesen: true, begruendung: 'passt nirgends' }, ctx);
  assert.equal(ok.ok, true, ok.error);
  const p = ctx.proposals[0];
  assert.deepEqual(p.fields, { page_id: null, chapter_id: null });
  assert.equal(p.before.chapter_id, ch2);
  assert.equal(p.labels.anchor_kind, 'book');
  assert.equal(p.labels.anchor_before, 'Heimkehr');
  assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iBook, anker_loesen: true, begruendung: 'b' }, ctx)).error, /keinem Ort/);
  assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iDone, anker_loesen: true, begruendung: 'b' }, ctx)).error, /wandert/);
  assert.match((await executeIdeenChatTool('propose_idee', { content: 'neu', anker_loesen: true, begruendung: 'b' }, ctx)).error, /nur bei Änderungen/);
  assert.match((await executeIdeenChatTool('propose_idee', { idee_id: iPage, anker_loesen: true, page_id: P2, begruendung: 'b' }, ctx)).error, /schliessen sich aus/);
});

test('Dieselbe neue Idee zweimal in einer Antwort → einmal gesammelt', async () => {
  const ctx = mkCtx();
  const a = await executeIdeenChatTool('propose_idee', { content: 'Zug verspätet', page_id: P2, begruendung: 'b' }, ctx);
  const b = await executeIdeenChatTool('propose_idee', { content: '  zug verspätet ', page_id: P2, begruendung: 'b' }, ctx);
  assert.equal(b.ok, true);
  assert.equal(b.ref, a.ref);
  assert.equal(ctx.proposals.length, 1);
  // Anderer Ort = andere Idee.
  await executeIdeenChatTool('propose_idee', { content: 'Zug verspätet', page_id: P1, begruendung: 'b' }, ctx);
  assert.equal(ctx.proposals.length, 2);
});

test('Leerer Text heisst «nicht ändern» — in beiden Pfaden gleich', async () => {
  const ctx = mkCtx();
  // agentisch (direkter Handler-Aufruf) und klassisch liefern dasselbe Ergebnis.
  const direct = await executeIdeenChatTool('propose_idee', { idee_id: iChapter, content: '', status: 'in_arbeit', begruendung: 'b' }, ctx);
  assert.equal(direct.ok, true);
  assert.deepEqual(ctx.proposals[0].fields, { status: 'in_arbeit' });
  const ctx2 = mkCtx();
  const { proposals } = await collectClassicProposals([
    { werkzeug: 'propose_idee', idee_id: iChapter, content: '', status: 'in_arbeit', begruendung: 'b' },
  ], ctx2, null);
  assert.deepEqual(proposals[0].fields, ctx.proposals[0].fields);
});

test('fitIdeenOutline: knappes Budget kürzt Texte und zählt abgeschlossene nur', () => {
  const { fitIdeenOutline } = require('../../routes/jobs/ideen-chat-context');
  const state = loadIdeenState(BOOK, USER, tree);
  const full = fitIdeenOutline(state);
  assert.equal(full.trimmed, false);
  assert.match(full.text, /Erledigte Sache/);
  const small = fitIdeenOutline(state, { budgetChars: full.text.length - 1 });
  assert.equal(small.trimmed, true);
  assert.doesNotMatch(small.text, /Erledigte Sache/);
  assert.match(small.text, /\+ 1 abgeschlossen: erledigt 1/);
  assert.match(small.text, new RegExp(`\\[#${iPage}\\]`), 'offene Ideen bleiben');
  const tiny = fitIdeenOutline(state, { budgetChars: 80 });
  assert.ok(tiny.text.length <= 80 + 80);
  assert.match(tiny.text, /gekürzt/);
});

test('Lange Idee: Vorspann markiert den Schnitt, clipped auch ohne gekürzte Liste', () => {
  const { fitIdeenOutline } = require('../../routes/jobs/ideen-chat-context');
  const long = 'Absatzentwurf: ' + 'Renate holt den Abschluss nach. '.repeat(20);
  const id = ideenDb.createIdee({ bookId: BOOK, pageId: P2, userEmail: USER, content: long });
  try {
    const state = loadIdeenState(BOOK, USER, tree);
    const r = fitIdeenOutline(state);
    assert.equal(r.trimmed, false, 'Liste als Ganzes passt');
    assert.equal(r.clipped, true, 'ein Ideentext steht angeschnitten da');
    const len = long.replace(/\s+/g, ' ').trim().length;
    assert.match(r.text, new RegExp(`\\[#${id}\\][^\\n]*\\[gekürzt, ${len} Zeichen\\]`));
  } finally {
    db.prepare('DELETE FROM ideen WHERE id = ?').run(id);
  }
  const short = fitIdeenOutline(loadIdeenState(BOOK, USER, tree));
  assert.equal(short.clipped, false, 'kurze Ideen: nichts angeschnitten');
  assert.doesNotMatch(short.text, /\[gekürzt,/);
});

test('list_ideen: idee_ids liefert den ungekürzten Text, Liste meldet content_chars, unbekannte id als Hinweis', async () => {
  const { executeTool } = require('../../routes/jobs/chat-tools');
  const long = 'Nachholbildung: ' + 'x'.repeat(600);
  const id = ideenDb.createIdee({ bookId: BOOK, pageId: P1, userEmail: USER, content: long });
  try {
    const c = { bookId: BOOK, userEmail: USER, inputBudgetChars: 100000 };
    const list = await executeTool('list_ideen', {}, c);
    const inList = list.ideen.find(i => i.id === id);
    assert.ok(inList.content.length <= 400, 'Liste kürzt');
    assert.equal(inList.content_chars, long.length);
    const full = await executeTool('list_ideen', { idee_ids: [id, iPage, 99999999, iForeign] }, c);
    assert.equal(full.ideen.find(i => i.id === id).content, long, 'Volltext');
    assert.equal(full.ideen.find(i => i.id === id).content_chars, undefined);
    assert.deepEqual(full.ideen.map(i => i.id).sort(), [id, iPage].sort(), 'nur die gewünschten, keine fremden');
    assert.match(full.hint, new RegExp(`99999999, ${iForeign}`));
  } finally {
    db.prepare('DELETE FROM ideen WHERE id = ?').run(id);
  }
});

test('Gedächtnis: übernommene, danach gelöschte neue Idee steht als «removed»', () => {
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'ideen', ?, ?, ?)`)
    .run(BOOK, USER, NOW, NOW).lastInsertRowid;
  const ci = { proposals: [
    { type: 'idee_create', fields: { content: 'Noch da' }, applied_at: NOW, applied_id: iBook },
    { type: 'idee_create', fields: { content: 'Wieder weg' }, applied_at: NOW, applied_id: 99999999 },
  ] };
  db.prepare(`INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'a', ?, ?)`)
    .run(sid, JSON.stringify(ci), NOW);
  const state = loadIdeenState(BOOK, USER, tree);
  assert.deepEqual(sessionIdeenProposalMemory(sid, state).map(m => m.state), ['applied', 'removed']);
  assert.deepEqual(sessionIdeenProposalMemory(sid).map(m => m.state), ['applied', 'applied'], 'ohne Stand keine Aussage');
});

test('propose_idee mit merge_ids: Dubletten zusammenführen, gesammelt statt geschrieben', async () => {
  const a = ideenDb.createIdee({ bookId: BOOK, pageId: P2, userEmail: USER, content: 'Bahnhof: Schwester wartet' });
  const b = ideenDb.createIdee({ bookId: BOOK, userEmail: USER, content: 'Schwester am Gleis' });
  const ctx = mkCtx();
  const before = ideenCount();
  const ok = await executeIdeenChatTool('propose_idee', {
    idee_id: a, merge_ids: [b, a, b], content: 'Bahnhof: Schwester wartet am Gleis', begruendung: 'derselbe Gedanke',
  }, ctx);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ideenCount(), before, 'nichts geschrieben');
  const p = ctx.proposals[0];
  assert.equal(p.type, 'idee_merge');
  assert.equal(p.idee_id, a);
  assert.deepEqual(p.merge_ids, [b], 'ohne Ziel, ohne Doppel');
  assert.equal(p.fields.content, 'Bahnhof: Schwester wartet am Gleis');
  assert.equal(p.before.content, 'Bahnhof: Schwester wartet');
  assert.equal(p.labels.merged[0].id, b);

  // Dieselbe Idee in einer zweiten Zusammenführung derselben Antwort → error.
  const again = await executeIdeenChatTool('propose_idee', { idee_id: iBook, merge_ids: [b], begruendung: 'x' }, ctx);
  assert.ok(again.error);
  // Ohne idee_id, mit Stufe, unbekannte id, fremde id → error.
  for (const input of [
    { merge_ids: [b] },
    { idee_id: a, merge_ids: [iBook], status: 'erledigt' },
    { idee_id: a, merge_ids: [99999999] },
    { idee_id: a, merge_ids: [iForeign] },
  ]) {
    const r = await executeIdeenChatTool('propose_idee', { ...input, begruendung: 'x' }, mkCtx());
    assert.ok(r.error, JSON.stringify(input));
  }
  // Abgeschlossenes Ziel nimmt keine offene Quelle.
  const closed = await executeIdeenChatTool('propose_idee', { idee_id: iDone, merge_ids: [iBook], begruendung: 'x' }, mkCtx());
  assert.ok(closed.error);
  ideenDb.deleteIdee(a, USER);
  ideenDb.deleteIdee(b, USER);
});

test('Ideenliste: offene Ideen tragen ihr Alter, ab der Board-Schwelle «LANGE OFFEN»', async () => {
  const { IDEE_STALE_DAYS } = require('../../routes/jobs/ideen-chat-context');
  const model = await import('../../public/js/book/ideen-board/model.js');
  assert.equal(IDEE_STALE_DAYS, model.IDEE_STALE_DAYS, 'Server-Schwelle = Board-Liste («liegengeblieben»)');
  const state = loadIdeenState(BOOK, USER, tree);
  const created = Date.parse(state.ideeById.get(iPage).created_at);
  state.now = created + (IDEE_STALE_DAYS + 3) * 24 * 60 * 60 * 1000;
  const text = ideenOutline(state);
  const line = text.split('\n').find(l => l.includes(`[#${iPage}]`));
  assert.match(line, new RegExp(`notiert vor ${IDEE_STALE_DAYS + 3} Tagen — LANGE OFFEN`));
  const doneLine = text.split('\n').find(l => l.includes(`[#${iDone}]`));
  assert.ok(!/notiert vor/.test(doneLine), 'abgeschlossene ohne Alter');
  state.now = created + 2 * 24 * 60 * 60 * 1000;
  assert.ok(!/LANGE OFFEN/.test(ideenOutline(state)));
});

test('Kontext: geprüfter Auto-Check-Fund steht an der offenen Idee', () => {
  const ideenCheck = require('../../db/ideen-check');
  ideenCheck.setHint(iPage, USER, { pageId: P1, beleg: 'Komm nach Hause, Vater ist krank.' });
  const out = ideenOutline(loadIdeenState(BOOK, USER, tree));
  assert.match(out, new RegExp(`\\[#${iPage}\\] \\(offen\\).*AUTO-CHECK eingelöst\\? «Komm nach Hause, Vater ist krank\\.» \\[page#${P1}\\]`));
  ideenCheck.clearHint(iPage, USER);
});

test('propose_idee «erledigt»: Kurzfragmente mit Auslassungen tragen keinen Beleg', async () => {
  const ctx = mkCtx();
  const out = await executeIdeenChatTool('propose_idee', {
    idee_id: iPage, status: 'erledigt', beleg: 'Anna … Brief … krank', beleg_page_id: P1,
  }, ctx);
  assert.ok(out.error);
  const ok = await executeIdeenChatTool('propose_idee', {
    idee_id: iPage, status: 'erledigt', beleg: 'Komm nach Hause, Vater ist krank.', beleg_page_id: P1,
  }, mkCtx());
  assert.equal(ok.ok, true, ok.error);
});

test('gliederungOutline: grosses Buch wird aufs Budget gekürzt, Kapitel bleiben, Kürzung ausgewiesen', () => {
  const chaptersFlat = Array.from({ length: 40 }, (_, i) => ({ id: 1000 + i, name: `Kapitel ${i}`, parent_id: null }));
  const pages = Array.from({ length: 1200 }, (_, i) => ({ id: 5000 + i, name: `Abschnitt mit langem Namen ${i}`, chapter_id: 1000 + (i % 40) }));
  const state = { chaptersFlat, chapterDepth: new Map(), pages, standByPage: new Map() };
  const full = gliederungOutline(state);
  const fitted = gliederungOutline(state, { budgetChars: 6000 });
  assert.ok(full.length > 6000);
  assert.ok(fitted.length <= 6200, `gekürzt auf ${fitted.length}`);
  assert.match(fitted, /chapter#1039/, 'alle Kapitel bleiben');
  assert.match(fitted, /gekürzt/);
});

test('gliederungOutline: Inhaltsangaben an den Abschnitten, fallen vor den Abschnitten weg', () => {
  const chaptersFlat = [{ id: 1, name: 'Aufbruch', parent_id: null }];
  const pages = [{ id: 11, name: 'Brief', chapter_id: 1 }, { id: 12, name: 'Bahnhof', chapter_id: 1 }];
  const summaries = new Map([[11, { inhalt: 'Anna liest den Brief.', stale: false }], [12, { inhalt: 'Ben wartet.', stale: true }]]);
  const state = { chaptersFlat, chapterDepth: new Map(), pages, summaries };
  const full = gliederungOutline(state);
  assert.match(full, /Abschnitt \[page#11\] «Brief» — Inhalt: Anna liest den Brief\./);
  assert.match(full, /«Bahnhof» — Inhalt: \(veraltet\) Ben wartet\./);
  const tight = gliederungOutline(state, { budgetChars: full.length - 1 });
  assert.match(tight, /Abschnitt \[page#12\] «Bahnhof»/, 'Abschnitte bleiben');
  assert.ok(!tight.includes('Inhalt:'), 'Angaben fallen zuerst');
});
