'use strict';
// Integration: Wortschatz-Scan (routes/jobs/lexicon-scan.js) über das Dummy-Buch
// und Lesepfad GET /lexicon/:book_id (routes/lexicon.js).
//
// Geprüft wird, was die Unit-Tests nicht sehen: dass der Job über den Content-Store
// liest und Kapitel-Band + Idiolekt + Verlauf wirklich schreibt; dass der Delta-Skip
// an der EINGANGS-Signatur hängt (eine neue Figur bzw. ein neues Referenzbuch löst
// einen Neu-Scan aus, obwohl keine Seite geändert wurde); und dass ein Lektor nichts
// sieht, was aus den übrigen Büchern des Besitzers abgeleitet ist.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const dummy = require('./_helpers/dummy-book');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'lex-owner@test.dev';
const LEKTOR = 'lex-lektor@test.dev';
const BOOK = 103;
const OTHER_BOOK = 104;

let ctx; let db; let srv; let scan; let lexiconDb;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  const appUsers = require('../../db/app-users');
  const bookAccess = require('../../db/book-access');
  for (const email of [OWNER, LEKTOR]) if (!appUsers.getUser(email)) appUsers.createUser({ email });
  dummy.seedDummyBook(ctx.dbSeed, BOOK);
  db.prepare('UPDATE books SET owner_email = ? WHERE book_id = ?').run(OWNER, BOOK);
  bookAccess.grantAccess(BOOK, OWNER, 'owner', OWNER);
  bookAccess.grantAccess(BOOK, LEKTOR, 'lektor', OWNER);
  scan = require('../../routes/jobs/lexicon-scan');
  lexiconDb = require('../../db/lexicon');

  // Ohne srv.user: jeder Request nennt seinen User, ohne `as` ist er abgemeldet.
  srv = await startApp({ mount: (app) => {
    app.use('/lexicon', require('../../routes/lexicon'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

async function runScan(bookId, force = false) {
  const jobId = ctx.shared.createJob('lexicon-scan', bookId, OWNER, 'job.label.lexiconScan');
  ctx.shared.enqueueJob(jobId, () => scan.runLexiconScanJob(jobId, bookId, OWNER, { force }));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
  assert.equal(job.status, 'done', job.error || '');
  return job;
}

const get = (bookId, user) => srv.api('GET', `/lexicon/${bookId}`, null, { as: user });

test('Scan schreibt Kennzahlen, Kapitel-Band und stempelt den Tagesverlauf', async () => {
  const { localIsoDate } = require('../../lib/local-date');
  db.prepare('INSERT INTO book_stats_history (book_id, recorded_at, words) VALUES (?,?,?)').run(BOOK, localIsoDate(), 1);

  const job = await runScan(BOOK);
  assert.equal(job.result.skipped, false);
  const stats = lexiconDb.getBookLexicon(BOOK);
  assert.ok(stats.tokens > 1000);
  const sig = lexiconDb.getLexiconSignature(BOOK);
  assert.ok(sig.input_sig && sig.content_sig && sig.input_sig !== sig.content_sig);

  const chapters = lexiconDb.listChapterLexicon(BOOK);
  assert.equal(chapters.length, 4, 'vier Kapitel im Dummy-Buch');
  assert.ok(chapters.every(c => c.tokens > 0 && c.chapter_name));

  const hist = db.prepare('SELECT mtld, lex_density FROM book_stats_history WHERE book_id = ?').get(BOOK);
  assert.equal(hist.mtld, stats.mtld);
  assert.equal(hist.lex_density, stats.lex_density);
});

test('Delta-Skip: unverändert → übersprungen; neue Figur → neu gescannt', async () => {
  assert.equal((await runScan(BOOK)).result.skipped, true);

  db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email)
              VALUES (?, 'fig_lea', 'Lea Brunner', '2026-01-01T00:00:00Z', ?)`).run(BOOK, OWNER);
  const job = await runScan(BOOK);
  assert.equal(job.result.skipped, false, 'die Namensliste gehört zur Eingangs-Signatur');
  const terms = lexiconDb.listLexiconTerms(BOOK).map(t => t.term);
  assert.equal(terms.includes('brunner'), false, 'neuer Figurenname fällt aus der Wortliste');
  assert.equal(terms.includes('brunners'), false, 'samt Genitiv');
});

test('Delta-Skip: neues Referenzbuch desselben Besitzers → neu gescannt, Keyness entsteht', async () => {
  dummy.seedDummyBook(ctx.dbSeed, OTHER_BOOK);
  db.prepare('UPDATE books SET owner_email = ? WHERE book_id = ?').run(OWNER, OTHER_BOOK);
  await runScan(OTHER_BOOK);

  const job = await runScan(BOOK);
  assert.equal(job.result.skipped, false, 'die Referenz gehört zur Eingangs-Signatur');
  assert.equal(job.result.hasReference, true);
  // Kein gegenseitiges Anstossen: der Fingerabdruck nimmt den TEXTstand der
  // anderen Bücher, und der hat sich durch den Neu-Scan von 103 nicht geändert.
  assert.equal((await runScan(BOOK)).result.skipped, true);
  assert.equal((await runScan(OTHER_BOOK)).result.skipped, true);
});

test('Nacht-Cron: unveränderte Bücher bekommen keinen Job, geänderte schon', async () => {
  const lexJobsFor = (bookId) => [...ctx.shared.jobs.values()].filter(j => j.type === 'lexicon-scan' && j.bookId === String(bookId)).length;
  const before = lexJobsFor(BOOK) + lexJobsFor(OTHER_BOOK);
  const res = await scan.scanAllBooks();
  assert.ok(res.unchanged >= 2, `beide gescannten Bücher unverändert (${JSON.stringify(res)})`);
  assert.equal(lexJobsFor(BOOK) + lexJobsFor(OTHER_BOOK), before, 'kein Job, keine job_runs-Zeile für unveränderte Bücher');

  db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email)
              VALUES (?, 'fig_cron', 'Mara Kessler', '2026-01-01T00:00:00Z', ?)`).run(BOOK, OWNER);
  await scan.scanAllBooks();
  const jobs = [...ctx.shared.jobs.values()].filter(j => j.type === 'lexicon-scan' && j.bookId === String(BOOK));
  assert.equal(jobs.length, lexJobsFor(BOOK));
  const job = await waitForJob(ctx.shared, jobs[jobs.length - 1].id, { timeoutMs: 10000 });
  assert.equal(job.result.skipped, false, 'geänderte Eingangs-Signatur → Scan läuft');
});

test('GET /lexicon: Besitzer sieht Vergleiche, Lektor nicht', async () => {
  const owner = await get(BOOK, OWNER);
  assert.equal(owner.status, 200);
  assert.equal(owner.json.isOwner, true);
  assert.ok(owner.json.peers && owner.json.peers.books === 1);
  assert.equal(owner.json.chapters.length, 4);

  const lektor = await get(BOOK, LEKTOR);
  assert.equal(lektor.status, 200);
  assert.equal(lektor.json.isOwner, false);
  assert.equal(lektor.json.peers, null);
  assert.ok(lektor.json.terms.every(t => t.keyness === null && t.kind !== 'key'));
  assert.ok(lektor.json.hapax.every(h => h.novel === null));
  assert.equal(lektor.json.stats.tokens, owner.json.stats.tokens, 'die Kennzahlen DIESES Buchs sieht er');
});

test('GET /lexicon: outdated nach Änderung einer Eingabe, frisch nach dem Scan; canScan ab Lektor', async () => {
  await runScan(BOOK);
  const fresh = await get(BOOK, OWNER);
  assert.equal(fresh.json.outdated, false);
  assert.equal(fresh.json.canScan, true);
  assert.equal((await get(BOOK, LEKTOR)).json.canScan, true, 'Scan-Route verlangt lektor');

  db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email)
              VALUES (?, 'fig_outd', 'Nora Vogt', '2026-01-01T00:00:00Z', ?)`).run(BOOK, OWNER);
  assert.equal((await get(BOOK, OWNER)).json.outdated, true, 'dieselbe Signatur wie der Delta-Skip');
  await runScan(BOOK);
  assert.equal((await get(BOOK, OWNER)).json.outdated, false);
  // Die Übersichts-Kachel rechnet das nicht (lädt bei jedem Buchwechsel).
  assert.equal((await srv.api('GET', `/lexicon/${BOOK}?summary=1`, null, { as: OWNER })).json.outdated, undefined);
});

test('GET /lexicon: ohne Zugriff 403, ohne Login 401, ungültige ID 400', async () => {
  assert.equal((await get(BOOK, 'fremd@test.dev')).status, 403);
  assert.equal((await srv.api('GET', `/lexicon/${BOOK}`)).status, 401);
  assert.equal((await get('abc', OWNER)).status, 400);
});

test('GET /lexicon?summary=1: nur Kennzahlen und Vergleich, keine Ranglisten', async () => {
  const r = await srv.api('GET', `/lexicon/${BOOK}?summary=1`, null, { as: OWNER });
  const { json } = r;
  assert.equal(r.status, 200);
  assert.ok(json.stats && json.peers);
  assert.equal(json.terms, undefined);
  assert.equal(json.hapax, undefined);
  assert.equal(json.chapters, undefined);
});

test('Sprache: Umstellung auf Englisch → stale, Neu-Scan, eigene Sprach-Referenz', async () => {
  const { saveBookSettings } = require('../../db/book-settings');
  require('../../db/book-access').grantAccess(OTHER_BOOK, OWNER, 'owner', OWNER);
  assert.equal(lexiconDb.getBookLexicon(OTHER_BOOK).language, 'de');
  saveBookSettings(OTHER_BOOK, { language: 'en', region: 'US', buchtyp: null, buch_kontext: null });

  const before = await get(OTHER_BOOK, OWNER);
  assert.equal(before.json.stale, true, 'gespeicherter Scan hat die alte Sprache');

  const job = await runScan(OTHER_BOOK);
  assert.equal(job.result.skipped, false, 'die Sprache gehört zur Eingangs-Signatur');
  assert.equal(job.result.hasReference, false, 'kein anderes englisches Buch → keine Referenz');
  assert.equal(lexiconDb.getBookLexicon(OTHER_BOOK).language, 'en');

  const after = await get(OTHER_BOOK, OWNER);
  assert.equal(after.json.stale, false);
  assert.equal(after.json.peers, null, 'deutsches Buch taugt nicht als Vergleich');

  // Das deutsche Buch verliert seine einzige Referenz und rechnet neu.
  const de = await runScan(BOOK);
  assert.equal(de.result.skipped, false);
  assert.equal(de.result.hasReference, false);
  saveBookSettings(OTHER_BOOK, { language: 'de', region: 'CH', buchtyp: null, buch_kontext: null });
});

test('Delta-Skip: Abschnitt wechselt das Kapitel bei gleicher Reihenfolge → neu gescannt', async () => {
  // Wie db/book-order.js#materializeTree beim Ziehen im Baum: `chapter_id` ändert
  // sich, `updated_at` nicht. Der letzte Abschnitt von Kapitel 1 wird erster von
  // Kapitel 2 — die Leserichtung bleibt gleich, Kapitel-Band und Streuung nicht.
  await runScan(BOOK);
  const ch1 = BOOK * 1000 + 1;
  const ch2 = BOOK * 1000 + 2;
  const last = db.prepare('SELECT page_id FROM pages WHERE chapter_id = ? ORDER BY position DESC LIMIT 1').get(ch1).page_id;
  const before = require('../../lib/content-store').flattenTree(
    await require('../../lib/content-store').bookTree(BOOK, { userEmail: OWNER })).map(f => f.page.id);
  db.prepare('UPDATE pages SET chapter_id = ?, position = -1 WHERE page_id = ?').run(ch2, last);
  db.prepare('DELETE FROM book_order WHERE book_id = ?').run(BOOK);
  const after = require('../../lib/content-store').flattenTree(
    await require('../../lib/content-store').bookTree(BOOK, { userEmail: OWNER })).map(f => f.page.id);
  assert.deepEqual(after, before, 'Vorbedingung: Leserichtung unverändert');

  assert.equal((await get(BOOK, OWNER)).json.outdated, true, 'Kapitelzuordnung gehört zur Signatur');
  const job = await runScan(BOOK);
  assert.equal(job.result.skipped, false);
  assert.equal((await get(BOOK, OWNER)).json.outdated, false);
});

// Der Buchtext ging als Ganzes an den Worker, und zwei Wortlisten mit zehntausenden
// Einträgen kamen zurück: beides kopiert der Hauptprozess am Stück (beim Tagebuch
// 94 + 128 ms, npm run perf:server).
test('Worker liest den Text selbst und gibt keine Wortlisten zurück', async () => {
  const { TASKS } = require('../../lib/worker-task/tasks');
  const orig = TASKS.analyzeLexicon.run;
  let args; let result;
  TASKS.analyzeLexicon.run = async (...a) => { args = a.slice(0, -1); result = await orig(...a); return result; };
  try { await runScan(BOOK, true); } finally { TASKS.analyzeLexicon.run = orig; }
  const textLen = db.prepare('SELECT SUM(LENGTH(body_html)) FROM pages WHERE book_id = ?').pluck().get(BOOK);
  assert.ok(JSON.stringify(args).length < textLen / 2, 'Argumente tragen den Buchtext');
  assert.deepEqual(Object.keys(result).filter(k => result[k] instanceof Map), []);
  const freq = JSON.parse(db.prepare('SELECT freq_json FROM book_lexicon WHERE book_id = ?').pluck().get(BOOK));
  assert.ok(Object.keys(freq).length > 50);
  assert.ok(Object.values(freq).every(n => n >= 3));
});
