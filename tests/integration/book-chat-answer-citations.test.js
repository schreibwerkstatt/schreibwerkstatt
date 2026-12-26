'use strict';
// Integration: Belege des Buch-Chats ohne Zutun des Modells.
//   - `zitate` ohne Position ({page_id, quote}): der Server sucht die Stelle.
//   - Antwort ohne `zitate` (z.B. Prosa-Abschluss ohne final_answer): Belege aus den
//     «…»-Zitaten der Antwort, gesucht in den Abschnitten, die der Lauf gelesen hat.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

const BOOK = 9401, FOREIGN = 9402;
const T = '2026-01-01T10:00:00.000Z';
const log = { info() {}, warn() {} };
let agent, tools;

test.before(() => {
  const ctx = bootstrap();
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Eigen' }, { id: FOREIGN, name: 'Fremd' }],
    chapters: [
      { id: 94011, book_id: BOOK, name: 'K1', position: 1 },
      { id: 94021, book_id: FOREIGN, name: 'F1', position: 1 },
    ],
    pages: [
      { id: 940101, book_id: BOOK, name: 'Die junge Familie', chapter_id: 94011, position: 1, updated_at: T },
      { id: 940102, book_id: BOOK, name: 'Der Brief', chapter_id: 94011, position: 2, updated_at: T },
      { id: 940201, book_id: FOREIGN, name: 'Geheim', chapter_id: 94021, position: 1, updated_at: T },
    ],
    pageBodies: {
      940101: '<p>Er sagte: «Das geht nicht – nie.» Die junge Familie zog um. Es war schon spät. Nein.</p>',
      940102: '<p>Anna verbrannte den Brief im Garten. Es war schon spät.</p>',
      940201: '<p>Der Fremde stand lange am Fenster.</p>',
    },
  });
  agent = require('../../routes/jobs/chat/book-chat-agent');
  tools = require('../../routes/jobs/chat-tools');
});

const validate = (zitate) => tools.validateFinalAnswerCitations(zitate, { bookId: BOOK });
const call = (name, input) => ({ name, input, ok: true });
const info = (antwort, over = {}) => agent._bookChatContextInfo({
  toolLog: over.toolLog || [], rounds: 1, costUsd: 0, stopReason: over.stopReason || 'prose', antwort, logger: log,
  ctx: { bookId: BOOK, images: [], proposals: [], citations: null, ...over.ctx },
});

test('zitate ohne Position: gültig, auch kurz und mit anderen Zeichenformen; Erfundenes ungültig', async () => {
  const out = await validate([
    { page_id: 940102, quote: 'verbrannte den Brief' },
    { page_id: 940101, quote: 'Nein.' },
    { page_id: 940101, quote: '"Das geht nicht - nie."' },
    { page_id: 940101, quote: 'Das steht nirgends im Text.' },
    { page_id: 940201, quote: 'stand lange am Fenster' },
    { page_id: 940101 },
  ]);
  assert.deepEqual(out.map(o => o.valid), [true, true, true, false, false, false]);
  assert.deepEqual(out.slice(3).map(o => o.reason), ['quote_mismatch', 'page_not_in_book', 'bad_shape']);
  assert.equal(out[0].length, 'verbrannte den Brief'.length);
});

test('Prosa-Abschluss: geprüfte Zitate werden Belege, Erfundenes und Abschnittsnamen nicht', async () => {
  const ci = await info(
    'In «Die junge Familie» heisst es «Das geht nicht – nie.», später «Anna verbrannte den Brief». Erfunden: «Anna las den Brief nie wieder».',
    { toolLog: [call('get_pages', { ids: [940101] }), call('quote_passage', { page_id: 940102, pattern: 'x' })] },
  );
  assert.deepEqual(ci.citations.map(c => [c.n, c.page_id, c.page_name, c.quote, c.valid]), [
    [1, 940101, 'Die junge Familie', 'Das geht nicht – nie.', true],
    [2, 940102, 'Der Brief', 'Anna verbrannte den Brief', true],
  ]);
});

test('Prosa-Abschluss: ganzes Kapitel und Erst-Kontext zählen als gelesen, Ungelesenes und Fremdes nicht', async () => {
  const a = 'Es steht da: «Anna verbrannte den Brief».';
  assert.equal((await info(a, { toolLog: [call('get_chapter_text', { chapter_id: 94011 })] })).citations.length, 1);
  assert.equal((await info(a, { ctx: { preContextPageIds: [940102] } })).citations.length, 1);
  assert.equal((await info(a, { toolLog: [call('get_pages', { ids: [940101] })] })).citations, undefined);
  assert.equal((await info(a, { toolLog: [{ ...call('get_pages', { ids: [940102] }), ok: false }] })).citations, undefined);
  assert.equal((await info('«Der Fremde stand lange am Fenster.»', { toolLog: [call('get_pages', { ids: [940201] })] })).citations, undefined);
});

test('Prosa-Abschluss: mehrdeutige Fundstelle nur mit quote_passage auf genau einer Seite', async () => {
  const a = 'Dort steht «Es war schon spät».';
  const read = call('get_pages', { ids: [940101, 940102] });
  assert.equal((await info(a, { toolLog: [read] })).citations, undefined);
  const ci = await info(a, { toolLog: [read, call('quote_passage', { page_id: 940102, pattern: 'Es war schon spät' })] });
  assert.deepEqual(ci.citations.map(c => c.page_id), [940102]);
});

test('Belege aus final_answer bleiben unverändert', async () => {
  const citations = [{ n: 1, page_id: 940101, page_name: 'x', quote: 'y', valid: true }];
  const ci = await info('«Anna verbrannte den Brief»', { stopReason: 'final_answer', ctx: { citations }, toolLog: [call('get_pages', { ids: [940102] })] });
  assert.deepEqual(ci.citations, citations);
});
