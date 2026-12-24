'use strict';
// search_passages / quote_passage (Buch-, Recherche-, Plot-, Ideen-Chat): ein Wort,
// das ein Inline-Tag teilt («<em>Haus</em>tür»), steht im Plain-Text als «Haus
// tür». Die wörtliche Suche muss es finden, ohne zwei getippte Wörter («der Art»)
// als eines zu werten. Offsets bleiben die des Plain-Texts (lib/quote-verify.js#literalMatches).

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('chat-tools-inline-gap');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { tool_search_passages, tool_quote_passage } = require('../../routes/jobs/chat-tools/tools-text');
const { htmlToPlainText } = require('../../lib/html-text');

const BOOK = 85001;
const NOW = '2026-01-01T00:00:00.000Z';
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(BOOK, 'Roman', NOW, NOW);
const HTML = '<p>Die <em>Haus</em>tür klemmte. Von der Art her egal.</p>';
db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, position) VALUES (?, ?, ?, ?, ?)').run(850101, BOOK, 'Eins', HTML, 1);

test('search_passages: Wort über Inline-Tag-Grenze gefunden, Offset im Plain-Text', async () => {
  const r = await tool_search_passages({ pattern: 'Haustür' }, { bookId: BOOK });
  assert.equal(r.results.length, 1);
  const hit = r.results[0];
  assert.equal(hit.match, 'Haus tür');
  assert.equal(htmlToPlainText(HTML).slice(hit.offset, hit.offset + hit.match.length), 'Haus tür');
});

test('search_passages: getipptes Leerzeichen bleibt Wortgrenze', async () => {
  const r = await tool_search_passages({ pattern: 'derart' }, { bookId: BOOK });
  assert.equal(r.results.length, 0);
});

test('quote_passage (pattern): zitiert das geteilte Wort mit gültigem Offset', async () => {
  const r = await tool_quote_passage({ page_id: 850101, pattern: 'Haustür', context_chars: 0 }, { bookId: BOOK });
  assert.equal(r.quote, 'Haus tür');
  assert.equal(r.length, 'Haus tür'.length);
});
