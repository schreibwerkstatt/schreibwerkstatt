'use strict';
// Integration: Buch-/User-Scope der Buch-Chat-Werkzeuge und das Alters-Werkzeug.
//   - get_pages liefert Seiten eines FREMDEN Buchs nicht aus (missing, ohne Inhalt).
//   - search_similar/Erst-Kontext: Szenen/Figuren eines anderen Users fallen weg
//     (resolveEntityTitle mit userEmail).
//   - get_figure_age rechnet deterministisch aus Steckbrief/Geburts-Ereignis/Zeitstrahl.
//   - Zitat-Fussnoten (_buildCitations): Seitenname nur für Seiten im eigenen Buch.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');

let ctx;
let TOOLS;
let db;

const BOOK = 9301;
const FOREIGN = 9302;
const U = 'alice@example.com';
const V = 'bob@example.com';
const T = '2026-01-01T10:00:00.000Z';
const call = (name, input = {}, user = U) => TOOLS[name](input, { bookId: BOOK, userEmail: user, inputBudgetChars: 100000 });
const ids = {};

function seed() {
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Eigen' }, { id: FOREIGN, name: 'Fremd' }],
    chapters: [
      { id: 93011, book_id: BOOK, name: 'K1', position: 1 },
      { id: 93021, book_id: FOREIGN, name: 'FK1', position: 1 },
    ],
    pages: [
      { id: 930101, book_id: BOOK, name: 'Eigene Seite', chapter_id: 93011, position: 1, updated_at: T },
      { id: 930201, book_id: FOREIGN, name: 'Geheime Seite', chapter_id: 93021, position: 1, updated_at: T },
    ],
    pageBodies: {
      930101: '<p>Anna kam 1961 zur Welt.</p>',
      930201: '<p>STRENG GEHEIMER FREMDTEXT</p>',
    },
  });

  db.prepare('INSERT OR REPLACE INTO book_settings (book_id, zeitlinie_real, updated_at) VALUES (?, 1, ?)').run(BOOK, T);
  const insFig = db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, geburtstag, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  ids.anna  = insFig.run(BOOK, U, 'fig_anna', 'Anna Adler', 'Anna', '12. März 1961', 0, T).lastInsertRowid;
  ids.bert  = insFig.run(BOOK, U, 'fig_bert', 'Bert Berg', 'Bert', null, 1, T).lastInsertRowid;
  ids.cleo  = insFig.run(BOOK, U, 'fig_cleo', 'Cleo Cron', 'Cleo', null, 2, T).lastInsertRowid;
  ids.fremd = insFig.run(BOOK, V, 'fig_fremd', 'Fremdfigur', null, null, 0, T).lastInsertRowid;

  // Zeitstrahl des Users: Geburt Bert (nur Jahr), Mauerfall mit Tag.
  const insZe = db.prepare(`INSERT INTO zeitstrahl_events (book_id, user_email, datum, datum_year, datum_month, datum_day, datum_unsicher, ereignis, subtyp, sort_order)
                            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`);
  const bertBirth = insZe.run(BOOK, U, '1970', 1970, null, null, 'Bert wird geboren', 'geburt', 0).lastInsertRowid;
  insZe.run(BOOK, U, '9. November 1989', 1989, 11, 9, 'Mauerfall in Berlin', null, 1);
  insZe.run(BOOK, U, '1. Februar 1989', 1989, 2, 1, 'Anna zieht um', null, 2);
  db.prepare('INSERT INTO zeitstrahl_event_figures (event_id, figure_id, sort_order) VALUES (?, ?, 0)').run(bertBirth, ids.bert);

  const insSc = db.prepare('INSERT INTO figure_scenes (book_id, user_email, titel, chapter_id, page_id, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ids.sceneU = insSc.run(BOOK, U, 'Eigene Szene', 93011, 930101, 0, T).lastInsertRowid;
  ids.sceneV = insSc.run(BOOK, V, 'Fremde Szene', 93011, 930101, 1, T).lastInsertRowid;
}

test.before(() => {
  ctx = bootstrap();
  TOOLS = require('../../routes/jobs/chat-tools').TOOLS;
  db = require('../../db/connection').db;
  seed();
});

test('get_pages: Seite eines fremden Buchs → missing, kein Inhalt', async () => {
  const r = await call('get_pages', { ids: [930101, 930201, 99999999] });
  assert.deepEqual(r.pages.map(p => p.page_id), [930101]);
  assert.deepEqual(r.missing.map(m => m.page_id), [930201, 99999999]);
  assert.ok(!JSON.stringify(r).includes('GEHEIM'), 'Fremdtext darf nicht im Ergebnis stehen');
});

test('übrige Seiten-/Kapitel-Werkzeuge weisen fremde IDs ab', async () => {
  assert.match((await call('quote_passage', { page_id: 930201, offset: 0, length: 5 })).error, /nicht im aktuellen Buch/);
  assert.match((await call('quote_passage', { page_id: 930201, pattern: 'GEHEIM' })).error, /nicht im aktuellen Buch/);
  assert.match((await call('get_chapter_text', { chapter_id: 93021 })).error, /nicht im aktuellen Buch/);
  assert.match(call('list_revisions', { page_id: 930201 }).error, /nicht im aktuellen Buch/);
  assert.match(call('list_revisions', { page_id: 930201, diff: true }).error, /nicht im aktuellen Buch/);
  assert.match(call('get_dialogue', { page_id: 930201 }).error, /nicht im aktuellen Buch/);
  const rep = call('find_repetitions', { scope: 'page', page_id: 930201 });
  assert.ok(!JSON.stringify(rep).includes('GEHEIM'));
});

test('erfundene Kapitel-/Abschnitts-ID im Filter → Fehler statt «keine Treffer»', async () => {
  // Das Modell rät `chapter_id: 1`; eine leere Liste läse es als «kommt im Buch nicht vor».
  for (const [name, input] of [
    ['search_passages', { pattern: 'Anna', chapter_id: 1 }],
    ['search_passages', { pattern: 'Anna|Bert', regex: true, chapter_id: 93021 }],
    ['get_dialogue', { chapter_id: 1 }],
    ['get_stil_metrics', { scope: 'chapter', chapter_id: 1 }],
  ]) {
    const r = await call(name, input);
    assert.equal(r.errorKey, 'chat.toolError.chapterNotInBook', `${name} ${JSON.stringify(input)}`);
  }
  assert.equal((await call('search_passages', { pattern: 'GEHEIM', page_id: 930201 })).errorKey, 'chat.toolError.pageNotInBook');
  assert.equal((await call('search_passages', { pattern: 'Anna', chapter_id: 93011 })).results.length, 1);
  // page_id hat Vorrang vor chapter_id (Werkzeug-Beschreibung).
  assert.equal((await call('search_passages', { pattern: 'Anna', page_id: 930101, chapter_id: 1 })).results.length, 1);
});

test('resolveEntityTitle: mit userEmail fallen Szenen/Figuren anderer User weg', () => {
  const { resolveEntityTitle } = require('../../routes/jobs/chat-tools/shared');
  assert.equal(resolveEntityTitle('scene', ids.sceneU, { userEmail: U }), 'Eigene Szene');
  assert.equal(resolveEntityTitle('scene', ids.sceneV, { userEmail: U }), null);
  assert.equal(resolveEntityTitle('figure', ids.fremd, { userEmail: U }), null);
  assert.equal(resolveEntityTitle('figure', ids.fremd, { userEmail: V }), 'Fremdfigur');
  // Ohne Scope-Angabe: unverändert (Altverhalten für Aufrufer ohne User).
  assert.equal(resolveEntityTitle('scene', ids.sceneV), 'Fremde Szene');
});

test('get_figure_age: exakt mit Monat/Tag aus dem Steckbrief, zu Jahr und Ereignis', async () => {
  const r = await call('get_figure_age', { figur_name: 'Anna', ereignis: 'Mauerfall', jahr: 2000 });
  assert.deepEqual(r.geburt, { jahr: 1961, monat: 3, tag: 12, quelle: 'steckbrief' });
  assert.equal(r.zeitlinie_real, true);
  assert.equal(r.zum_jahr.jahr, 2000);
  assert.deepEqual([r.zum_jahr.alter_von, r.zum_jahr.alter_bis], [38, 39]); // nur Jahr → Spanne
  assert.equal(r.zu_ereignissen.length, 1);
  assert.equal(r.zu_ereignissen[0].alter, 28);   // 9.11.1989, Geburtstag im März vorbei
  assert.equal(r.zu_ereignissen[0].exakt, true);
  const r2 = await call('get_figure_age', { figur_name: 'Anna', ereignis: 'zieht um' });
  assert.equal(r2.zu_ereignissen[0].alter, 27);  // 1.2.1989, Geburtstag noch nicht
});

test('get_figure_age: nach dem Tod kein Alter mehr, sondern das beim Tod erreichte', async (t) => {
  db.prepare("UPDATE figures SET verstorben = 1, todestag = '1. Juli 1995' WHERE id = ?").run(ids.anna);
  t.after(() => db.prepare('UPDATE figures SET verstorben = 0, todestag = NULL WHERE id = ?').run(ids.anna));
  const r = await call('get_figure_age', { figur_name: 'Anna', ereignis: 'Mauerfall', jahr: 2000 });
  assert.deepEqual(r.tod, { jahr: 1995, monat: 7, tag: 1 });
  assert.equal(r.zum_jahr.verstorben, true);
  assert.equal(r.zum_jahr.beim_tod.alter, 34);
  assert.equal(r.zum_jahr.alter, undefined);
  assert.equal(r.zu_ereignissen[0].alter, 28, 'vor dem Tod wie bisher');
  const alle = await call('get_figure_age', { jahr: 2000 });
  const anna = alle.figuren.find(f => f.fig_id === 'fig_anna');
  assert.deepEqual([anna.verstorben, anna.tod.jahr], [true, 1995]);
  const { getFiguren } = require('../../routes/jobs/shared/queries');
  assert.equal(getFiguren(BOOK, U).find(f => f.id === 'fig_anna').verstorben, '1. Juli 1995');
});

test('get_figure_age: Geburtsjahr aus dem Geburts-Ereignis → Spanne, ohne Geburtsjahr → Hinweis', async () => {
  const r = await call('get_figure_age', { figur_id: 'fig_bert', jahr: 1989 });
  assert.equal(r.geburt.quelle, 'geburts_ereignis');
  assert.deepEqual([r.zum_jahr.alter_von, r.zum_jahr.alter_bis], [18, 19]);
  const c = await call('get_figure_age', { figur_name: 'Cleo', jahr: 1989 });
  assert.equal(c.geburt, null);
  assert.match(c.zum_jahr.hinweis, /Kein Geburtsjahr/);
  assert.match(c.hinweis, /Kein Geburtsjahr/);
  // Figur eines anderen Users ist für U nicht sichtbar.
  assert.match((await call('get_figure_age', { figur_id: 'fig_fremd' })).error, /nicht gefunden/);
  const none = await call('get_figure_age', { figur_name: 'Anna', ereignis: 'Mondlandung' });
  assert.deepEqual(none.zu_ereignissen, []);
  assert.match(none.ereignis_hinweis, /Kein datiertes Ereignis/);
  // Ohne Alters-Lauf nennt der Hinweis den Weg dorthin.
  assert.match(c.hinweis, /Alters-Analyse/);
});

test('get_figure_age: Schulstufe aus dem Buch-Schulsystem (im Code gerechnet)', async () => {
  const { setBookSchulsystem } = require('../../db/book-settings');
  const { setSchoolPath } = require('../../db/figure-school-paths');
  const { schoolPath } = require('../../lib/esm-bridge');
  const sp = await schoolPath();
  // Ohne Schulsystem kein Feld.
  assert.equal((await call('get_figure_age', { figur_name: 'Anna', jahr: 1975 })).zum_jahr.schulstufe, undefined);
  setBookSchulsystem(BOOK, sp.schulsystemAusVorlage('ch_so_1990'));
  // Anna: 12.3.1961 → eingeschult August 1967; Weg Bez → Obergym → Herbst 1973 = 1. Bez.
  setSchoolPath(ids.anna, { weg: 'bez_gym' }, 'autor');
  const r = await call('get_figure_age', { figur_name: 'Anna', jahr: 1973 });
  assert.equal(r.zum_jahr.schulstufe.herbst.klasse, '1. Bez');
  assert.equal(r.zum_jahr.schulstufe.herbst.schuljahr, '1973/1974');
  assert.equal(r.zum_jahr.schulstufe.fruehjahr.klasse, '6. Primar');
  assert.equal(r.schulweg.quelle, 'autor');
  // Übertritt nach der 2. Bez: Herbst 1975 = 1. Obergym.
  const g = await call('get_figure_age', { figur_name: 'Anna', jahr: 1975 });
  assert.equal(g.zum_jahr.schulstufe.herbst.klasse, '1. Obergym');
  // Schulzeit als Zeiträume: Primar ab Aug 1967 bis Sommer 1973, dann 2 Jahre Bez.
  const zeit = r.schulweg.schulzeit;
  assert.deepEqual(zeit.stufen.slice(0, 2), [
    { stufe: 'Primarschule', von: 1967, bis: 1973 },
    { stufe: 'Bezirksschule', von: 1973, bis: 1975 },
  ]);
  assert.equal(zeit.unsicher, undefined);
  // Liste aller Figuren trägt dieselbe Schulzeit; Bert (nur Jahr) als unsicher.
  const all = await call('get_figure_age', { jahr: 1975 });
  assert.deepEqual(all.figuren.find(f => f.fig_id === 'fig_anna').schulzeit, zeit);
  assert.equal(all.figuren.find(f => f.fig_id === 'fig_bert').schulzeit.unsicher, true);
  setBookSchulsystem(BOOK, null);
});

test('get_figure_age: ohne Figur, mit jahr+monat → alle Figuren zum Stichtag, nur eigene', async () => {
  const r = await call('get_figure_age', { jahr: 2001, monat: 6 });
  assert.deepEqual(r.stichtag, { jahr: 2001, monat: 6 });
  const anna = r.figuren.find(f => f.fig_id === 'fig_anna');
  assert.equal(anna.alter, 40);            // März 1961 → Juni 2001: Geburtstag vorbei
  assert.equal(anna.exakt, true);
  const bert = r.figuren.find(f => f.fig_id === 'fig_bert');
  assert.deepEqual([bert.alter_von, bert.alter_bis], [30, 31]); // nur Geburtsjahr
  assert.deepEqual(r.ohne_geburtsjahr, ['Cleo Cron']);
  assert.ok(!JSON.stringify(r).includes('Fremdfigur'));
  // Einzelfigur mit Monat: exakt statt Spanne.
  const e = await call('get_figure_age', { figur_name: 'Anna', jahr: 2001, monat: 2 });
  assert.equal(e.zum_jahr.alter, 39);
  assert.match((await call('get_figure_age', {})).error, /erforderlich/);
});

test('ageAt: Spanne ohne Monat, exakt mit Monat, vor der Geburt markiert', async () => {
  const { ageAt } = await require('../../lib/esm-bridge').ageAtModule();
  assert.deepEqual(ageAt({ y: 1960 }, { y: 1990 }), { alter_von: 29, alter_bis: 30, exakt: false });
  assert.deepEqual(ageAt({ y: 1960, m: 5 }, { y: 1990, m: 6 }), { alter: 30, exakt: true });
  assert.deepEqual(ageAt({ y: 1960, m: 5, d: 20 }, { y: 1990, m: 5, d: 19 }), { alter: 29, exakt: true });
  assert.equal(ageAt({ y: 1990 }, { y: 1980 }).vor_geburt, true);
  assert.equal(ageAt({ y: null }, { y: 1980 }), null);
});

test('Zitat-Fussnoten: Seitenname nur im eigenen Buch, ungültige markiert', () => {
  const { _buildCitations } = require('../../routes/jobs/chat/book-chat-agent');
  const out = _buildCitations(
    [
      { page_id: 930101, offset: 0, length: 4, quote: 'Anna' },
      { page_id: 930201, offset: 0, length: 6, quote: 'STRENG' },
      { page_id: 930101, offset: 0, length: 4, quote: 'Otto' },
    ],
    [
      { page_id: 930101, valid: true },
      { page_id: 930201, valid: false, reason: 'page_not_in_book' },
      { page_id: 930101, valid: false, reason: 'quote_mismatch', expected: 'Otto', actual: 'Anna' },
    ],
    BOOK,
  );
  assert.deepEqual(out[0], { n: 1, page_id: 930101, page_name: 'Eigene Seite', quote: 'Anna', valid: true });
  assert.equal(out[1].page_id, null);
  assert.equal(out[1].page_name, null);
  assert.equal(out[1].reason, 'page_not_in_book');
  assert.equal(out[2].valid, false);
  assert.equal(out[2].reason, 'quote_mismatch');
});

test('Zitat-Fussnoten: fremde Seite ohne Link, auch wenn der Validator vor der Buchprüfung abbricht', () => {
  const { _buildCitations } = require('../../routes/jobs/chat/book-chat-agent');
  // bad_shape: offset fehlt → der Validator prüft das Buch gar nicht erst.
  const shape = _buildCitations(
    [{ page_id: 930201, quote: 'STRENG' }],
    [{ page_id: 930201, valid: false, reason: 'bad_shape' }],
    BOOK,
  );
  assert.equal(shape[0].page_id, null);
  assert.equal(shape[0].page_name, null);
  // Validator-Fehler: eine Sammelzeile ohne Buchprüfung.
  const err = _buildCitations(
    [{ page_id: 930201, offset: 0, length: 6, quote: 'STRENG' }, { page_id: 930101, offset: 0, length: 4, quote: 'Anna' }],
    [{ valid: false, reason: 'validator_error: boom' }],
    BOOK,
  );
  assert.equal(err[0].page_id, null);
  assert.equal(err[0].page_name, null);
  // Eigene Seite bleibt verlinkt, auch ohne Validator-Zeile.
  assert.equal(err[1].page_id, 930101);
  assert.equal(err[1].page_name, 'Eigene Seite');
  // Ohne Buch-ID kein Link.
  assert.equal(_buildCitations([{ page_id: 930101, quote: 'Anna' }], null, null)[0].page_id, null);
});

test('_retrievalQuery: Folgefrage trägt die letzte Runde mit', () => {
  const { _retrievalQuery } = require('../../routes/jobs/chat/book-chat-agent');
  const q = _retrievalQuery('und wie alt war sie da?', [
    { role: 'user', content: 'Wann zog Anna nach Berlin?' },
    { role: 'assistant', content: '1989, im Februar.' },
  ]);
  assert.match(q, /Anna nach Berlin/);
  assert.match(q, /1989/);
  assert.ok(q.endsWith('und wie alt war sie da?'));
  assert.equal(_retrievalQuery('nur Frage', []), 'nur Frage');
});

test('getFiguren: Geburtsjahr nach derselben Vorrangregel wie get_figure_age, Widerspruch ausgewiesen', async () => {
  const { getFiguren } = require('../../routes/jobs/shared/queries');
  // Alters-Index: Bert widerspricht seinem Geburts-Ereignis (1970), Dora hat nur den Index.
  const T2 = '2026-01-02T10:00:00.000Z';
  ids.dora = db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, sort_order, updated_at) VALUES (?, ?, 'fig_dora', 'Dora Dorn', 3, ?)`).run(BOOK, U, T2).lastInsertRowid;
  const insAge = db.prepare('INSERT INTO figure_ages (figure_id, book_id, geburtsjahr) VALUES (?, ?, ?)');
  insAge.run(ids.bert, BOOK, 1971);
  insAge.run(ids.dora, BOOK, 1980);

  const byId = Object.fromEntries(getFiguren(BOOK, U).map(f => [f.id, f]));
  assert.equal(byId.fig_anna.geburtstag, '12. März 1961');
  assert.equal(byId.fig_anna.geburtsjahr, 1961);
  assert.equal(byId.fig_anna.geburtsjahr_quelle, 'steckbrief');
  assert.equal(byId.fig_anna.geburtsjahr_widerspruch, undefined);
  assert.equal(byId.fig_bert.geburtsjahr, 1970);
  assert.equal(byId.fig_bert.geburtsjahr_quelle, 'geburts_ereignis');
  assert.deepEqual(byId.fig_bert.geburtsjahr_widerspruch,
    [{ quelle: 'geburts_ereignis', jahr: 1970 }, { quelle: 'alters_index', jahr: 1971 }]);
  assert.equal(byId.fig_dora.geburtsjahr, 1980);
  assert.equal(byId.fig_dora.geburtsjahr_quelle, 'alters_index');
  assert.equal(byId.fig_cleo.geburtsjahr, undefined);
  assert.equal(byId.fig_fremd, undefined);
  // Werkzeug und Block sagen dasselbe.
  assert.deepEqual((await call('get_figure_age', { figur_id: 'fig_bert' })).geburtsjahr_widerspruch, byId.fig_bert.geburtsjahr_widerspruch);
  // … und die Stichtag-Liste aller Figuren ebenso.
  const all = await call('get_figure_age', { jahr: 2001 });
  assert.deepEqual(all.figuren.find(f => f.fig_id === 'fig_bert').geburtsjahr_widerspruch, byId.fig_bert.geburtsjahr_widerspruch);
  assert.equal(all.figuren.find(f => f.fig_id === 'fig_anna').geburtsjahr_widerspruch, undefined);
});

// Prod (Dez 2026): die Hälfte der Buch-Chat-Antworten endete in Prosa statt über
// final_answer — ein Feld `ideen` darin ging dann mit. propose_idee sammelt sofort.
test('propose_idee: sammelt idee_create sofort, nur Orte im eigenen Buch, ohne Schreibrecht abgelehnt', async () => {
  const { _executeBookChatTool } = require('../../routes/jobs/chat/book-chat-agent');
  const ctx = { bookId: BOOK, userEmail: U, ideenAllowed: true, proposals: [] };
  const ok = await _executeBookChatTool('propose_idee', { page_id: 930101, content: 'Augenfarbe prüfen', begruendung: 'grün vs. blau' }, ctx);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ctx.proposals.length, 1);
  assert.deepEqual(ctx.proposals[0].fields, { content: 'Augenfarbe prüfen', page_id: 930101 });
  assert.deepEqual(ctx.proposals[0].labels, { anchor: 'Eigene Seite', anchor_kind: 'page' });
  assert.equal(ctx.proposals[0].type, 'idee_create');
  assert.equal(ctx.proposals[0].begruendung, 'grün vs. blau');
  // Fremder Abschnitt: Fehler ans Modell statt stiller Wegfall.
  const foreign = await _executeBookChatTool('propose_idee', { page_id: 930201, content: 'X' }, ctx);
  assert.equal(foreign.errorKey, 'chat.toolError.proposalNotInBook');
  // Dieselbe Idee am selben Ort: nicht doppelt.
  await _executeBookChatTool('propose_idee', { page_id: 930101, content: 'augenfarbe prüfen' }, ctx);
  assert.equal(ctx.proposals.length, 1);
  // Ohne Ort = Buch-Idee.
  await _executeBookChatTool('propose_idee', { content: 'Titel überdenken' }, ctx);
  assert.deepEqual(ctx.proposals[1].fields, { content: 'Titel überdenken' });
  const denied = { bookId: BOOK, userEmail: U, ideenAllowed: false, proposals: [] };
  const r = await _executeBookChatTool('propose_idee', { page_id: 930101, content: 'Y' }, denied);
  assert.equal(r.errorKey, 'chat.toolError.proposalNotAllowed');
  assert.equal(denied.proposals.length, 0);
});

test('final_answer trägt keine Ideen mehr: ein Feld `ideen` wird ignoriert', async () => {
  const { _consumeFinalAnswer } = require('../../routes/jobs/chat/book-chat-agent');
  const ctx = { bookId: BOOK, userEmail: U, ideenAllowed: true, proposals: [] };
  await _consumeFinalAnswer({ input: { antwort: 'A', ideen: [{ page_id: 930101, inhalt: 'Z' }] } }, ctx, [], 1, { info() {}, warn() {} });
  assert.equal(ctx.proposals.length, 0);
  assert.equal(ctx.ideenProposals, undefined);
});

test('Wortlaut-Suche toleriert Leerraum vor Satzzeichen (get_pages-Sicht «da?» vs. Index-Sicht «da ?»)', async () => {
  const { db: cdb } = require('../../db/connection');
  cdb.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?')
    .run('<p>Anna fragte: «Bist du <em>da</em>?» und lief zur <a href="#">Tür</a>.</p>', 930101);
  const q = await call('quote_passage', { page_id: 930101, pattern: 'Bist du da?' });
  assert.equal(q.error, undefined, JSON.stringify(q));
  assert.match(q.quote, /^Bist du da ?\?$/);
  const s = await call('search_passages', { pattern: 'zur Tür.', page_id: 930101 });
  assert.equal(s.results.length, 1, JSON.stringify(s));
  const nan = await call('search_passages', { pattern: 'Anna', max_results: 'viele' });
  assert.ok(nan.results.length >= 1 && nan.results.length <= 30, 'nicht-numerisches max_results → Default');
});

test('search_passages: am Trefferdeckel capped + Gesamtzahl im Hinweis, darunter nicht', async () => {
  const { db: cdb } = require('../../db/connection');
  cdb.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?')
    .run('<p>Anna sah Anna, dann wieder Anna.</p>', 930101);
  for (const regex of [false, true]) {
    const cut = await call('search_passages', { pattern: 'Anna', regex, max_results: 2, page_id: 930101 });
    assert.equal(cut.results.length, 2, JSON.stringify(cut));
    assert.equal(cut.capped, true, `regex=${regex}`);
    assert.equal(cut.total_matches, 3);
    assert.match(cut.hint, /2 von 3 Treffern/);
    assert.match(cut.hint, /max_results erhöhen/);
    const all = await call('search_passages', { pattern: 'Anna', regex, max_results: 5, page_id: 930101 });
    assert.equal(all.results.length, 3);
    assert.equal(all.capped, undefined, `regex=${regex}: alle Treffer → kein capped`);
  }
});

test('search_passages regex: katastrophales Backtracking blockiert den Prozess nicht (Zeitdeckel, Fehler statt Hänger)', async () => {
  const { db: cdb } = require('../../db/connection');
  cdb.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(`<p>${'a'.repeat(40)}</p>`, 930101);
  let ticks = 0;
  const iv = setInterval(() => { ticks++; }, 20);
  const t0 = Date.now();
  const r = await call('search_passages', { pattern: '(a|aa)+b', regex: true, page_id: 930101 });
  clearInterval(iv);
  assert.ok(Date.now() - t0 < 6000, 'Zeitdeckel greift');
  assert.ok(ticks >= 5, `Event-Loop lief weiter (${ticks} Ticks)`);
  assert.equal(r.errorKey, 'chat.toolError.regexTimeout', JSON.stringify(r));
});

test('search_passages regex: Zeitdeckel nach Treffern liefert das Teilergebnis mit Hinweis statt Fehler', async () => {
  const { db: cdb } = require('../../db/connection');
  cdb.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(`<p>${'a'.repeat(40)}</p>`, 930101);
  // Kleinere page_id: listPagesForPassageSearch liefert ohne ORDER BY in rowid-Folge,
  // der Treffer-Abschnitt wird also vor dem hängenden gescannt.
  cdb.prepare("INSERT OR REPLACE INTO pages (page_id, book_id, page_name, chapter_id, body_html, position, updated_at) VALUES (930100, ?, 'Davor', 93011, ?, 0, ?)")
    .run(BOOK, '<p>ab und nochmals aab</p>', T);
  try {
    const r = await call('search_passages', { pattern: '(a|aa)+b', regex: true, chapter_id: 93011 });
    assert.equal(r.error, undefined, JSON.stringify(r));
    assert.equal(r.incomplete, true);
    assert.match(r.hint, /UNGEPRÜFT/);
    assert.deepEqual(r.results.map(x => x.page_id), [930100, 930100]);
  } finally {
    cdb.prepare('DELETE FROM pages WHERE page_id = 930100').run();
  }
});

test('get_dialogue ohne Figur: Abbruch am Limit meldet keine falsche Gesamtzahl', async () => {
  const { db: cdb } = require('../../db/connection');
  cdb.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?')
    .run('<p>«Komm her», sagte Anna. «Nein», rief Bert.</p>', 930101);
  cdb.prepare("INSERT OR REPLACE INTO pages (page_id, book_id, page_name, chapter_id, body_html, position, updated_at) VALUES (930102, ?, 'Zweite', 93011, ?, 2, ?)")
    .run(BOOK, '<p>«Wo bist du?», fragte Cleo. «Hier», sagte Anna. «Gut», sagte Bert.</p>', T);
  const r = await call('get_dialogue', { limit: 1 });
  assert.equal(r.results.length, 1);
  assert.notEqual(r.total_results, 1, 'nicht «1 Dialog im Buch», wenn weitere Abschnitte ungezählt blieben');
  assert.equal(r.truncated, true);
});

test('Zitat-Prüfung: length ≤ 0 ohne Zitattext ist ein Formfehler, keine gültige leere Fussnote', async () => {
  const { validateFinalAnswerCitations } = require('../../routes/jobs/chat-tools');
  const out = await validateFinalAnswerCitations([
    { page_id: 930101, offset: 5, length: 0 },
    { page_id: 930101, offset: 10, length: -5 },
    { page_id: 930101, offset: 0, length: 0, quote: '' },
  ], { bookId: BOOK });
  assert.deepEqual(out.map(o => o.valid), [false, false, false]);
  assert.deepEqual(out.map(o => o.reason), ['bad_shape', 'bad_shape', 'bad_shape']);
});

// Recherche-Übergabe reist wie propose_idee als Sammel-Werkzeug: ein Prosa-Abschluss
// ohne final_answer nahm die früheren final_answer-Felder mit.
test('propose_recherche: sammelt sofort in ctx.recherche, ohne Frage abgelehnt; final_answer ignoriert Alt-Felder', async () => {
  const { _executeBookChatTool, _consumeFinalAnswer } = require('../../routes/jobs/chat/book-chat-agent');
  const ctx = { bookId: BOOK, userEmail: U, proposals: [] };
  const ok = await _executeBookChatTool('propose_recherche', { frage: '  Wann fiel die Berliner Mauer?  ' }, ctx);
  assert.equal(ok.ok, true);
  assert.deepEqual(ctx.recherche, { frage: 'Wann fiel die Berliner Mauer?' });
  const bad = await _executeBookChatTool('propose_recherche', { frage: '' }, { bookId: BOOK });
  assert.equal(bad.errorKey, 'chat.toolError.proposalMissing');
  const fresh = { bookId: BOOK, userEmail: U, proposals: [] };
  await _consumeFinalAnswer({ input: { antwort: 'A', recherche_hinweis: true, recherche_frage: 'X' } }, fresh, [], 1, { info() {}, warn() {} });
  assert.equal(fresh.recherche, undefined);
});

test('context_info: «ganzes Buch» nur nach Deckel-Abbruch geprüft, Recherche-Frage übernommen', async () => {
  const { _bookChatContextInfo } = require('../../routes/jobs/chat/book-chat-agent');
  const fullCheck = { bookId: BOOK, userEmail: U, aiCfg: { inputBudgetChars: 400000 }, messageLen: 5 };
  const base = { toolLog: [], rounds: 1, costUsd: 0 };
  const ctx = { images: [], fullCheck, recherche: { frage: 'F?' } };
  const capped = await _bookChatContextInfo({ ...base, ctx, stopReason: 'max_iter' });
  assert.equal(capped.fullPossible, true);
  assert.equal(capped.recherche_hinweis, true);
  assert.equal(capped.recherche_frage, 'F?');
  const done = await _bookChatContextInfo({ ...base, ctx, stopReason: 'final_answer' });
  assert.equal(done.fullPossible, false, 'reguläre Antwort: keine Messung, kein Knopf');
});
