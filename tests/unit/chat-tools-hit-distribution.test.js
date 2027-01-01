'use strict';
// search_passages am Trefferdeckel: Verteilung aller Treffer je Jahr (bzw. je
// Monat innerhalb eines Jahrs) in Büchern mit datierten Abschnitten
// (routes/jobs/chat-tools/hit-distribution.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('chat-tools-hit-distribution');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { bucketHits } = require('../../routes/jobs/chat-tools/hit-distribution');
const { tool_search_passages } = require('../../routes/jobs/chat-tools/tools-text');

const DIARY = 84001;
const NOVEL = 84002;
const NOW = '2026-01-01T00:00:00.000Z';
for (const [id, name] of [[DIARY, 'Tagebuch'], [NOVEL, 'Roman']]) {
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, name, NOW, NOW);
}
const page = (id, book, name, html) => db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, position) VALUES (?, ?, ?, ?, ?)').run(id, book, name, html, id);
// 2006: fünf Treffer in zwei Einträgen (füllen den Deckel), 2020 und 2026 die eigentlichen Stellen.
page(840101, DIARY, '2006-10-01', '<p>nüchtern, nüchtern und nüchtern.</p>');
page(840102, DIARY, '2006-10-02', '<p>Ganz nüchtern. Wieder nüchtern.</p>');
page(840103, DIARY, '2020-05-03', '<p>Heute nüchtern.</p>');
page(840104, DIARY, '2026-12-20', '<p>Eine Phase der Nüchternheit, nüchtern bleiben.</p>');
page(840105, DIARY, 'Vorwort', '<p>Nüchtern betrachtet.</p>');
page(840201, NOVEL, 'Kapitel 1', '<p>nüchtern nüchtern nüchtern</p>');

test('bucketHits: je Jahr sortiert, undatierte am Ende', () => {
  const ed = new Map([[1, { year: 2020, monthKey: '2020-05' }], [2, { year: 2006, monthKey: '2006-10' }]]);
  const r = bucketHits(new Map([[1, 2], [2, 5], [3, 1]]), ed);
  assert.deepEqual(r, { unit: 'jahr', text: '2006: 5, 2020: 2, ohne Datum: 1' });
});

test('bucketHits: alle Treffer in einem Jahr → je Monat', () => {
  const ed = new Map([[1, { year: 2020, monthKey: '2020-05' }], [2, { year: 2020, monthKey: '2020-02' }], [3, { year: 2020, monthKey: '2020-05' }]]);
  assert.deepEqual(bucketHits(new Map([[1, 1], [2, 4], [3, 2]]), ed), { unit: 'monat', text: '2020-02: 4, 2020-05: 3' });
});

for (const regex of [true, false]) {
  test(`search_passages (regex=${regex}): am Deckel im Tagebuch Verteilung aller Treffer + Hinweis auf zeitraum`, async () => {
    const r = await tool_search_passages({ pattern: 'nüchtern', regex, max_results: 3 }, { bookId: DIARY });
    assert.equal(r.capped, true);
    assert.equal(r.results.length, 3);
    assert.equal(r.total_matches, 9);
    assert.equal(r.pages_with_matches, 5);
    assert.equal(r.matches_per_year, '2006: 5, 2020: 1, 2026: 2, ohne Datum: 1');
    assert.match(r.hint, /mit zeitraum gezielt nachsuchen/);
  });
}

test('search_passages: zeitraum innerhalb eines Jahrs → Verteilung je Monat', async () => {
  const r = await tool_search_passages({ pattern: 'nüchtern', regex: true, max_results: 1, zeitraum: '2006' }, { bookId: DIARY });
  assert.equal(r.matches_per_month, '2006-10: 5');
});

test('search_passages: ohne Deckel keine Verteilung; Buch ohne Daten keine Jahresverteilung', async () => {
  const open = await tool_search_passages({ pattern: 'Heute', max_results: 30 }, { bookId: DIARY });
  assert.equal(open.capped, undefined);
  assert.equal(open.total_matches, undefined);
  const novel = await tool_search_passages({ pattern: 'nüchtern', regex: true, max_results: 2 }, { bookId: NOVEL });
  assert.equal(novel.capped, true);
  assert.equal(novel.total_matches, 3);
  assert.equal(novel.matches_per_year, undefined);
  assert.doesNotMatch(novel.hint, /zeitraum/);
});
