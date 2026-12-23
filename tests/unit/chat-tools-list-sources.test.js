'use strict';
// list_sources (routes/jobs/chat-tools/tools-sources.js): Quellen des Buchs für die
// agentischen Chats — Liste mit Zitier-Kennzahlen, Stellen-Filter über den
// Fund-Index (Kapitel inkl. Unterkapitel), Wortsuche, Detail mit Belegstellen,
// Buch-Scope und Verfügbarkeit.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('lsrc');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/schema');
const { createSource, linkSource, replacePageCitations } = require('../../db/sources');
const { executeTool, unavailableTools } = require('../../routes/jobs/chat-tools');

const USER = 'autor@test.dev';
const BOOK = 71001;
const OTHER_BOOK = 71002;
const EMPTY_BOOK = 71003;
const NOW = '2026-01-01T00:00:00.000Z';

for (const id of [BOOK, OTHER_BOOK, EMPTY_BOOK]) {
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, `B${id}`, NOW, NOW);
}
const chap = (id, name, pos, parent = null, book = BOOK) =>
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, parent_chapter_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, book, name, pos, parent, NOW);
const page = (id, chapterId, name, pos, book = BOOK) =>
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, book, chapterId, name, pos, NOW);

chap(801, 'Teil Eins', 1);
chap(802, 'Unterkapitel', 1, 801);
chap(803, 'Teil Zwei', 2);
chap(890, 'Fremd', 1, null, OTHER_BOOK);
page(9101, 802, 'Im Unterkapitel', 1);
page(9102, 803, 'Zweiter Teil', 1);
page(9190, 890, 'Fremdseite', 1, OTHER_BOOK);

const mueller = createSource(USER, {
  csl_type: 'article-journal', citekey: 'mueller2020', title: 'Über Brücken',
  authors: [{ family: 'Müller', given: 'Anna' }], year: '2020', container_title: 'Bauzeitschrift',
  note: 'Kapitel 3 ist das wichtigste.', tags: ['statik'],
});
const amt = createSource(USER, { csl_type: 'report', title: 'Verkehrsbericht', authors: [{ literal: 'Bundesamt für Verkehr' }], year: '2019' });
const ungenutzt = createSource(USER, { csl_type: 'book', title: 'Nie zitiert', authors: [{ family: 'Meier' }] });
const fremd = createSource(USER, { csl_type: 'book', title: 'Anderes Buch' });
for (const s of [mueller, amt, ungenutzt]) linkSource(BOOK, s.id, USER);
linkSource(OTHER_BOOK, fremd.id, USER);

replacePageCitations(9101, [{ sourceId: mueller.id, count: 2, firstOffset: 10 }]);
replacePageCitations(9102, [{ sourceId: mueller.id, count: 1, firstOffset: 5 }, { sourceId: amt.id, count: 1, firstOffset: 40 }]);

const ctx = (bookId = BOOK) => ({ bookId, userEmail: USER, logger: { warn() {}, info() {} } });
const ids = (out) => out.sources.map(s => s.id).sort((a, b) => a - b);

test('Liste: alle zugeordneten Quellen mit Kennzahlen, nicht zitierte gezählt', async () => {
  const out = await executeTool('list_sources', {}, ctx());
  assert.equal(out.total, 3);
  assert.equal(out.uncited, 1);
  assert.deepEqual(ids(out), [mueller.id, amt.id, ungenutzt.id].sort((a, b) => a - b));
  const m = out.sources.find(s => s.id === mueller.id);
  assert.deepEqual(m.authors, ['Müller, Anna']);
  assert.equal(m.citekey, 'mueller2020');
  assert.equal(m.cite_count, 3);
  assert.equal(m.cite_pages, 2);
  assert.deepEqual(m.tags, ['statik']);
  assert.deepEqual(out.sources.find(s => s.id === amt.id).authors, ['Bundesamt für Verkehr']);
  assert.ok(!out.sources.some(s => s.id === fremd.id), 'Quelle eines anderen Buchs');
});

test('Kapitel-Filter umfasst Unterkapitel, Abschnitts-Filter nur den Abschnitt', async () => {
  const teil1 = await executeTool('list_sources', { chapter_id: 801 }, ctx());
  assert.deepEqual(ids(teil1), [mueller.id]);
  assert.equal(teil1.matched, 1);
  const p2 = await executeTool('list_sources', { page_id: 9102 }, ctx());
  assert.deepEqual(ids(p2), [mueller.id, amt.id].sort((a, b) => a - b));
});

test('Stellen-Filter auf fremdes Kapitel/fremden Abschnitt → Fehler statt leerer Liste', async () => {
  assert.equal((await executeTool('list_sources', { chapter_id: 890 }, ctx())).errorKey, 'chat.toolError.chapterNotInBook');
  assert.equal((await executeTool('list_sources', { page_id: 9190 }, ctx())).errorKey, 'chat.toolError.pageNotInBook');
});

test('Wortsuche über Personen, Zeitschrift und Tags', async () => {
  assert.deepEqual(ids(await executeTool('list_sources', { q: 'müller' }, ctx())), [mueller.id]);
  assert.deepEqual(ids(await executeTool('list_sources', { q: 'bauzeitschrift' }, ctx())), [mueller.id]);
  assert.deepEqual(ids(await executeTool('list_sources', { q: 'Bundesamt' }, ctx())), [amt.id]);
  assert.deepEqual(ids(await executeTool('list_sources', { q: 'STATIK' }, ctx())), [mueller.id]);
});

test('Detail: Felder, Belegstellen in Buch-Reihenfolge mit Kapitel', async () => {
  const out = await executeTool('list_sources', { source_id: mueller.id }, ctx());
  assert.equal(out.title, 'Über Brücken');
  assert.equal(out.note, 'Kapitel 3 ist das wichtigste.');
  assert.equal(out.cite_count, 3);
  assert.deepEqual(out.belege.map(b => [b.page_id, b.chapter_name, b.count]), [
    [9101, 'Unterkapitel', 2],
    [9102, 'Teil Zwei', 1],
  ]);
  const leer = await executeTool('list_sources', { source_id: ungenutzt.id }, ctx());
  assert.deepEqual(leer.belege, []);
});

test('Detail einer Quelle aus einem anderen Buch → notFound', async () => {
  const out = await executeTool('list_sources', { source_id: fremd.id }, ctx());
  assert.equal(out.errorKey, 'chat.toolError.notFound');
});

test('Verfügbarkeit: nur angeboten, wenn dem Buch eine Quelle zugeordnet ist', () => {
  assert.ok(!unavailableTools(['list_sources'], ctx()).has('list_sources'));
  assert.ok(unavailableTools(['list_sources'], ctx(EMPTY_BOOK)).has('list_sources'));
});
