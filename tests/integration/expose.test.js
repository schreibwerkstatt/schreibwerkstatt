'use strict';
// Integration: Exposé-Job (routes/jobs/expose.js) + Routen (routes/expose.js).
// Single-Pass mit Volltext, Multi-Pass über Inhaltsangaben (Cache + Abräumen),
// keine Doppelzeile bei unveränderter Eingabe, Figuren-IDs nur aus dem Katalog,
// Pflichtfelder, Buchtyp-Gate, Eckdaten nur als Rahmen, Autorfassung.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

let ctx, expose, srv;
const USER = 'tester@test.dev';
const VIEWER = 'mitarbeit@test.dev';
const NOW = '2026-10-25T10:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  expose = require('../../routes/jobs/expose');
  srv = await startApp({ user: USER, mount: (app) => {
    app.use('/expose', require('../../routes/expose'));
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });
test.beforeEach(() => { ctx.mockAi.reset(); ctx.dbSeed.reset(); });

const db = () => ctx.dbSchema.db;
const isSynopsis = (e) => e.schemaKeys.length === 1 && e.schemaKeys[0] === 'inhalt';
const isExpose = (e) => e.schemaKeys.includes('logline') && e.schemaKeys.includes('klappentext');

function romanResponse(figs = [{ fig_id: 'fig_1', text: 'Anna sucht ihren Bruder.' }]) {
  return { logline: 'Anna sucht.', kurzinhalt: 'Kurz.', synopse: 'Lang, mit Ende.', figuren: figs, klappentext: 'Lies mich.' };
}

function seed(bookId, { body = '<p>' + 'Anna ging weiter. '.repeat(60) + '</p>', pages = 1 } = {}) {
  const chapterId = bookId * 100;
  ctx.dbSeed.setBook({
    chapters: [{ id: chapterId, book_id: bookId, name: 'Kap 1' }],
    pages: Array.from({ length: pages }, (_, i) => ({ id: chapterId + 1 + i, book_id: bookId, chapter_id: chapterId, name: `S ${i + 1}`, updated_at: NOW })),
    pageBodies: Object.fromEntries(Array.from({ length: pages }, (_, i) => [chapterId + 1 + i, body])),
  });
  db().prepare(`INSERT INTO book_access (book_id, user_email, role) VALUES (?, ?, 'owner')`).run(bookId, USER);
  db().prepare(`INSERT INTO book_access (book_id, user_email, role) VALUES (?, ?, 'viewer')`).run(bookId, VIEWER);
  db().prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, typ, rolle, updated_at) VALUES (?, ?, 'fig_1', 'Anna', 'hauptfigur', 'Suchende', ?)`).run(bookId, USER, NOW);
  db().prepare(`INSERT INTO book_publication (book_id, author_name, zielgruppe, vergleichstitel, created_at, updated_at) VALUES (?, 'Autorin X', 'Familiensaga-Leser', 'Titel A – Autor B', ?, ?)`).run(bookId, NOW, NOW);
}

async function run(bookId) {
  const jobId = ctx.shared.createJob('expose', bookId, USER, 'job.label.expose');
  ctx.shared.enqueueJob(jobId, () => expose.runExposeJob(jobId, bookId, USER));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 8000 });
}

const rows = (bookId) => db().prepare('SELECT * FROM book_exposes WHERE book_id = ? ORDER BY id').all(bookId);

test('Single-Pass: Volltext + Eckdaten als Rahmen, Figuren nur aus dem Katalog', async () => {
  seed(301);
  let seen = null;
  ctx.mockAi.on(isExpose, ({ prompt }) => { seen = prompt; return romanResponse([{ fig_id: 'fig_1', text: 'Anna.' }, { fig_id: 'fig_99', text: 'Erfunden.' }]); });
  const job = await run(301);
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result.basis, 'single');
  assert.match(seen, /<manuskript>/);
  assert.match(seen, /Autor: Autorin X/);
  assert.match(seen, /Zielgruppe \(Angabe des Autors\): Familiensaga-Leser/);
  assert.match(seen, /\[id=fig_1\] Anna/);
  const [r] = rows(301);
  const result = JSON.parse(r.result_json);
  assert.deepEqual(result.figuren, [{ fig_id: 'fig_1', text: 'Anna.' }]);
  const warn = JSON.parse(r.warnungen_json).map(w => w.key);
  assert.ok(warn.includes('expose.warn.figurenDropped'));
  assert.ok(warn.includes('expose.warn.unfertig'), 'Buch nicht fertig → Hinweis');
  // Nichts aus dem Exposé landet in book_publication.
  assert.equal(db().prepare('SELECT description FROM book_publication WHERE book_id = 301').get().description, null);
});

test('Unveränderte Eingabe: kein zweiter KI-Call, keine zweite Zeile', async () => {
  seed(302);
  let calls = 0;
  ctx.mockAi.on(isExpose, () => { calls++; return romanResponse(); });
  assert.equal((await run(302)).status, 'done');
  const second = await run(302);
  assert.equal(second.status, 'done');
  assert.equal(second.result.unchanged, true);
  assert.equal(calls, 1);
  assert.equal(rows(302).length, 1);
});

test('Pflichtfeld leer → Fehler, keine Zeile', async () => {
  seed(303);
  ctx.mockAi.on(isExpose, () => ({ ...romanResponse(), synopse: '  ' }));
  const job = await run(303);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.exposeIncomplete');
  assert.equal(rows(303).length, 0);
});

test('Multi-Pass: Inhaltsangaben je Kapitel, Cache trifft beim zweiten Lauf', async () => {
  // 3 Seiten × ~56K Zeichen → Volltext-Prompt über dem Test-Budget (~162K).
  seed(304, { body: '<p>' + 'Anna ging weiter durch das Land. '.repeat(1700) + '</p>', pages: 3 });
  let syn = 0, exp = 0, lastPrompt = '';
  ctx.mockAi.on(isSynopsis, () => { syn++; return { inhalt: `Teil ${syn}: Anna reist.` }; });
  ctx.mockAi.on(isExpose, ({ prompt }) => { exp++; lastPrompt = prompt; return romanResponse(); });
  const job = await run(304);
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result.basis, 'multi');
  assert.ok(syn >= 2, 'mehrere Inhaltsangaben');
  assert.match(lastPrompt, /<inhaltsangaben>/);
  const cached = db().prepare('SELECT COUNT(*) AS n FROM expose_synopsis_cache WHERE book_id = 304').get().n;
  assert.equal(cached, syn);
  const synBefore = syn;
  await run(304);
  assert.equal(syn, synBefore, 'zweiter Lauf: alle Inhaltsangaben aus dem Cache');
  assert.equal(exp, 1, 'unveränderte Eingabe → kein neuer Exposé-Call');
});

test('Multi-Pass erzählend: frische Inhaltsangaben je Abschnitt ersetzen die Kapitel-Calls', async () => {
  seed(307, { body: '<p>' + 'Anna ging weiter durch das Land. '.repeat(1700) + '</p>', pages: 3 });
  const LATER = '2026-10-26T10:00:00.000Z';
  const ins = db().prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at) VALUES (?, 307, 'sig', ?, 'm', ?, ?)`);
  for (let i = 1; i <= 3; i++) ins.run(30700 + i, `Anna erreicht Ort ${i}.`, LATER, LATER);
  let syn = 0, lastPrompt = '';
  ctx.mockAi.on(isSynopsis, () => { syn++; return { inhalt: 'Kapitel.' }; });
  ctx.mockAi.on(isExpose, ({ prompt }) => { lastPrompt = prompt; return romanResponse(); });
  const job = await run(307);
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result.basis, 'multi');
  assert.equal(syn, 0, 'keine Zusammenfassung je Kapitel');
  assert.match(lastPrompt, /Inhaltsangaben je Abschnitt/);
  assert.match(lastPrompt, /\[Kap 1\]\n- «S 1»: Anna erreicht Ort 1\.\n- «S 2»: Anna erreicht Ort 2\./);

  // Eine veraltete Angabe → Lücke im Exposé wäre fehlende Handlung: zurück auf Kapitel-Calls.
  db().prepare(`UPDATE page_summaries SET updated_at = '2026-10-01T00:00:00.000Z' WHERE page_id = 30702`).run();
  db().prepare(`UPDATE pages SET updated_at = ? WHERE page_id = 30702`).run(LATER);
  const job2 = await run(307);
  assert.equal(job2.status, 'done', job2.error);
  assert.ok(syn >= 2, 'Kapitel-Zusammenfassungen');
  assert.doesNotMatch(lastPrompt, /Inhaltsangaben je Abschnitt/);
});

test('Buchtyp ohne Exposé (Lyrik) → Fehler', async () => {
  seed(305);
  db().prepare(`INSERT INTO book_settings (book_id, language, region, updated_at, buchtyp) VALUES (305, 'de', 'CH', ?, 'lyrik')`).run(NOW);
  const job = await run(305);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.exposeBuchtyp');
});

test('Routen: lesen, Autorfassung (nur Wortlaut), zurücksetzen, viewer 403, löschen', async () => {
  seed(306);
  ctx.mockAi.on(isExpose, () => romanResponse());
  await run(306);
  const req = (method, path, body, user = USER) => srv.api(method, path, body, { as: user });
  const list = await req('GET', '/expose/306');
  assert.equal(list.status, 200);
  const id = list.json.latest.id;
  assert.equal(list.json.history.length, 1);

  assert.equal((await req('GET', '/expose/306', null, VIEWER)).status, 403);

  // Autorfassung: neue Figur-ID wird ignoriert, Wortlaut übernommen.
  const patched = await req('PATCH', `/expose/306/${id}`, { edited: {
    logline: 'Meine Logline', figuren: [{ fig_id: 'fig_1', text: 'Mein Text' }, { fig_id: 'fig_x', text: 'neu' }],
  } });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.edited.logline, 'Meine Logline');
  assert.equal(patched.json.edited.synopse, 'Lang, mit Ende.', 'nicht gesendete Felder aus der KI-Fassung');
  assert.deepEqual(patched.json.edited.figuren, [{ fig_id: 'fig_1', text: 'Mein Text' }]);
  assert.equal(patched.json.result.logline, 'Anna sucht.', 'KI-Fassung bleibt erhalten');

  const reset = await req('PATCH', `/expose/306/${id}`, { edited: null });
  assert.equal(reset.json.edited, null);

  // Word: Eckdaten/Namen live, Download als .docx.
  const doc = await req('GET', `/expose/306/${id}/docx`);
  assert.equal(doc.status, 200);
  assert.match(doc.headers.get('content-type'), /wordprocessingml/);
  assert.match(doc.headers.get('content-disposition'), /-expose\.docx"/);
  assert.equal(doc.buf.subarray(0, 2).toString(), 'PK');

  // Erzählperspektive kommt live aus den Bucheinstellungen, beschriftet wie im Reiter.
  db().prepare(`INSERT INTO book_settings (book_id, language, region, updated_at, erzaehlperspektive) VALUES (306, 'de', 'CH', ?, 'ich')`).run(NOW);
  const docPov = await req('GET', `/expose/306/${id}/docx`);
  const xml = await (await require('jszip').loadAsync(docPov.buf)).file('word/document.xml').async('string');
  assert.match(xml, /Erzählperspektive:/);
  assert.match(xml, /1\. Person \(Ich-Erzähler\)/);

  assert.equal((await req('DELETE', `/expose/306/${id}`)).status, 200);
  assert.equal((await req('GET', `/expose/306/${id}`)).status, 404);
});

test('Word-HTML: Autorfassung vor KI-Fassung, Namen live, alles escaped, verwaiste Figur fällt weg', async () => {
  const { buildExposeHtml } = require('../../lib/expose-docx');
  const { escHtml } = await require('../../lib/esm-bridge').escapeUtil();
  const html = buildExposeHtml(escHtml, {
    run: { profil: 'narrativ', result: { logline: 'KI', synopse: 'A\n\nB', figuren: [] },
      edited: { logline: 'Autor <b>', kurzinhalt: 'K', synopse: 'A\n\nB', figuren: [{ fig_id: 'fig_1', text: 'T' }, { fig_id: 'fig_weg', text: 'X' }], klappentext: 'V' } },
    eckdaten: { autor: 'X & Y', normseiten: 12 },
    figurNamen: new Map([['fig_1', 'Anna Neu']]),
    kapitelNamen: new Map(),
    klappentext: 'Buch-Klappentext', vita: '', locale: 'de',
  });
  assert.match(html, /Autor &lt;b&gt;/);
  assert.doesNotMatch(html, />KI</);
  assert.match(html, /X &amp; Y/);
  assert.match(html, /ca\. 12 Normseiten/);
  assert.match(html, /<strong>Anna Neu:<\/strong> T/);
  assert.doesNotMatch(html, /fig_weg|>X</);
  assert.match(html, /<p>A<\/p>\n<p>B<\/p>/);
  assert.match(html, /Buch-Klappentext/, 'Klappentext des Buchs, nicht der Vorschlag');
  assert.doesNotMatch(html, />V</);
});

test('Word-HTML: Kontaktdaten des Kontos als letzter Abschnitt, escaped; ohne Daten kein Abschnitt', async () => {
  const { buildExposeHtml } = require('../../lib/expose-docx');
  const { escHtml } = await require('../../lib/esm-bridge').escapeUtil();
  const base = {
    run: { profil: 'narrativ', result: { logline: 'L', kurzinhalt: 'K', synopse: 'S', figuren: [] } },
    eckdaten: { autor: 'Cora' }, figurNamen: new Map(), kapitelNamen: new Map(),
    klappentext: '', vita: 'Vita', locale: 'de',
  };
  const html = buildExposeHtml(escHtml, { ...base, contact: { address: 'Gasse <1>\n8000 Zürich', email: 'c@example.org' } });
  assert.match(html, /<h2>Kontakt<\/h2>\n<p>Cora<br>Gasse &lt;1&gt;<br>8000 Zürich<br>c@example.org<\/p>$/);
  assert.ok(html.indexOf('Vita') < html.indexOf('Kontakt'));
  assert.doesNotMatch(buildExposeHtml(escHtml, { ...base, contact: {} }), /Kontakt/);
});

const BIG_BODY = '<p>' + 'Anna ging weiter durch das Land. '.repeat(1700) + '</p>';
const isCondense = (e) => isSynopsis(e) && /Ziehe die folgenden/.test(e.prompt);

test('Multi-Pass: zu lange Inhaltsangaben werden verdichtet, bevor der Exposé-Prompt das Budget sprengt', async () => {
  seed(308, { body: BIG_BODY, pages: 3 });
  let syn = 0, cond = 0, lastPrompt = '';
  // Je Kapitel-Teil 60K Zeichen → zusammen über dem Test-Budget (162K).
  ctx.mockAi.on(isCondense, () => { cond++; return { inhalt: `Verdichtet ${cond}.` }; });
  ctx.mockAi.on((e) => isSynopsis(e) && !isCondense(e), () => { syn++; return { inhalt: `T${syn} ` + 'x'.repeat(60000) }; });
  ctx.mockAi.on(isExpose, ({ prompt }) => { lastPrompt = prompt; return romanResponse(); });
  const job = await run(308);
  assert.equal(job.status, 'done', job.error);
  assert.ok(syn >= 3, 'Inhaltsangaben je Kapitel-Teil');
  assert.ok(cond >= 1, 'mindestens eine Verdichtung');
  assert.match(lastPrompt, /Verdichtet \d+\./);
  assert.doesNotMatch(lastPrompt, /x{1000}/, 'die langen Angaben stehen nicht mehr im Prompt');
  // Verdichtungen liegen im selben Cache und überleben das Abräumen.
  const cached = db().prepare('SELECT COUNT(*) AS n FROM expose_synopsis_cache WHERE book_id = 308').get().n;
  assert.equal(cached, syn + cond);
});

test('Multi-Pass: passt auch nach drei Verdichtungen nicht → klarer Fehler, kein Exposé-Call', async () => {
  seed(309, { body: BIG_BODY, pages: 3 });
  let exp = 0, n = 0;
  ctx.mockAi.on(isSynopsis, () => ({ inhalt: `V${n++} ` + 'x'.repeat(60000) }));
  ctx.mockAi.on(isExpose, () => { exp++; return romanResponse(); });
  const job = await run(309);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.exposeTooLong');
  assert.equal(exp, 0);
  assert.equal(rows(309).length, 0);
});

test('Umfang im Prompt aus page_stats — dieselbe Zahl wie Reiter und Word', async () => {
  seed(310);
  db().prepare('INSERT INTO page_stats (page_id, book_id, words, chars) VALUES (?, ?, ?, ?)').run(31001, 310, 10, 45000);
  let seen = '';
  ctx.mockAi.on(isExpose, ({ prompt }) => { seen = prompt; return romanResponse(); });
  assert.equal((await run(310)).status, 'done');
  assert.match(seen, /Umfang: ca\. 30 Normseiten/);
  const list = await srv.api('GET', '/expose/310', null, { as: USER });
  assert.equal(list.json.normseiten, 30);
});

test('Ohne Figurenkatalog: leere Figurenliste verlangt, Hinweis statt «verworfen»', async () => {
  seed(311);
  db().prepare('DELETE FROM figures WHERE book_id = 311').run();
  let seen = '';
  ctx.mockAi.on(isExpose, ({ prompt }) => { seen = prompt; return romanResponse([{ fig_id: 'erfunden', text: 'X.' }]); });
  assert.equal((await run(311)).status, 'done');
  assert.doesNotMatch(seen, /<figurenkatalog>/);
  assert.match(seen, /"figuren": \[\]/);
  assert.doesNotMatch(seen, /ID aus dem Figurenkatalog/);
  const warn = JSON.parse(rows(311)[0].warnungen_json).map(w => w.key);
  assert.ok(warn.includes('expose.warn.keineFiguren'));
  assert.ok(!warn.includes('expose.warn.figurenDropped'));
});

test('Unveränderte Eingabe: Stand-Hinweise (Zielumfang) werden trotzdem aufgefrischt', async () => {
  seed(312);
  db().prepare('INSERT INTO page_stats (page_id, book_id, words, chars) VALUES (?, ?, ?, ?)').run(31201, 312, 10, 1000);
  ctx.mockAi.on(isExpose, () => romanResponse());
  assert.equal((await run(312)).status, 'done');
  assert.ok(!JSON.parse(rows(312)[0].warnungen_json).some(w => w.key === 'expose.warn.zielumfang'));
  db().prepare(`INSERT INTO book_settings (book_id, language, region, updated_at, goal_target_chars) VALUES (312, 'de', 'CH', ?, 4000)`).run(NOW);
  const second = await run(312);
  assert.equal(second.result.unchanged, true);
  const warn = JSON.parse(rows(312)[0].warnungen_json);
  assert.deepEqual(warn.find(w => w.key === 'expose.warn.zielumfang'), { key: 'expose.warn.zielumfang', params: { pct: 25 } });
  assert.equal(warn[0].key, 'expose.warn.unfertig', '«nicht fertig» bleibt vorne');
  assert.equal(rows(312).length, 1);
});

test('Volltext-Lauf räumt Inhaltsangaben eines früheren, längeren Stands ab', async () => {
  seed(313);
  db().prepare(`INSERT INTO expose_synopsis_cache (book_id, user_email, provider, sig, inhalt_json) VALUES (313, ?, 'claude', 'alt', '"x"')`).run(USER);
  ctx.mockAi.on(isExpose, () => romanResponse());
  const job = await run(313);
  assert.equal(job.result.basis, 'single');
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM expose_synopsis_cache WHERE book_id = 313').get().n, 0);
});

test('Word-HTML: Erzählperspektive in den Eckdaten', async () => {
  const { buildExposeHtml } = require('../../lib/expose-docx');
  const { escHtml } = await require('../../lib/esm-bridge').escapeUtil();
  const html = buildExposeHtml(escHtml, {
    run: { profil: 'narrativ', result: { logline: 'L' }, edited: null },
    eckdaten: { erzaehlperspektive: 'Ich-Erzähler' },
    figurNamen: new Map(), kapitelNamen: new Map(), klappentext: '', vita: '', locale: 'de',
  });
  assert.match(html, /<strong>Erzählperspektive:<\/strong> Ich-Erzähler/);
});
