'use strict';
// search_passages bei mehr Treffern als max_results: die gezeigten Treffer decken
// das ganze Buch ab (nicht nur seinen Anfang), ganze Wörter vor Wortteilen, dazu
// Gesamtzahl und Verteilung je Abschnitt. Und: «.*» in einem Muster verschluckt
// keine anderen Treffer. (routes/jobs/chat-tools/{passage-scan,hit-spread}.js)

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('chat-tools-hit-spread');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { tool_search_passages } = require('../../routes/jobs/chat-tools/tools-text');

const { boundWildcards } = require('../../routes/jobs/chat-tools/regex-scan');

const NOW = '2026-01-01T00:00:00.000Z';
let nextId = 850000;
function book(sections) {
  const bookId = ++nextId;
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(bookId, `B${bookId}`, NOW, NOW);
  const ids = sections.map(([name, html]) => {
    const id = ++nextId;
    db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, position) VALUES (?, ?, ?, ?, ?)').run(id, bookId, name, `<p>${html}</p>`, id);
    return id;
  });
  return { bookId, ids };
}
const pagesOf = (r) => new Set(r.results.map(h => h.page_id));

for (const regex of [true, false]) {
  test(`Deckel (regex=${regex}): Treffer über alle Abschnitte verteilt, Gesamtzahl und Verteilung`, async () => {
    const { bookId, ids } = book([
      ['Anfang', 'Turnverein. '.repeat(10)], ['Mitte', 'Der Turnverein.'], ['Leer', 'Nichts.'], ['Schluss', 'Ein Turnverein, kein Turnverein.'],
    ]);
    const r = await tool_search_passages({ pattern: 'Turnverein', regex, max_results: 4 }, { bookId });
    assert.equal(r.results.length, 4);
    assert.deepEqual(pagesOf(r), new Set([ids[0], ids[1], ids[3]]));
    assert.equal(r.capped, true);
    assert.equal(r.total_matches, 13);
    assert.equal(r.pages_with_matches, 3);
    assert.equal(r.matches_per_section, `Anfang (${ids[0]}): 10; Mitte (${ids[1]}): 1; Schluss (${ids[3]}): 2`);
    assert.match(r.hint, /4 von 13 Treffern/);
    assert.doesNotMatch(r.hint, /UNGEPRÜFT/);
  });

  test(`Deckel (regex=${regex}): ganzes Wort vor Wortteil, Wortteile getrennt gezählt`, async () => {
    const { bookId, ids } = book([
      ['Lärm', 'Er war überfordert und überfordert, sie forderte viel, überfordert.'], ['Auto', 'Sein Ford stand da.'],
    ]);
    const r = await tool_search_passages({ pattern: 'Ford', regex, max_results: 1 }, { bookId });
    assert.equal(r.results[0].page_id, ids[1]);
    assert.equal(r.results[0].match, 'Ford');
    assert.equal(r.total_matches, 5);
    assert.equal(r.inner_word_matches, 3);
    assert.equal(r.matches_per_section, `Lärm (${ids[0]}): 1; Auto (${ids[1]}): 1`);
  });

  test(`genau max_results Treffer (regex=${regex}): vollständig, kein Deckel-Hinweis`, async () => {
    const { bookId } = book([['A', 'Anna und Anna.']]);
    const r = await tool_search_passages({ pattern: 'Anna', regex, max_results: 2 }, { bookId });
    assert.equal(r.results.length, 2);
    assert.equal(r.capped, undefined);
    assert.equal(r.total_matches, undefined);
  });
}

test('mehr Abschnitte als max_results: die Auswahl reicht bis zum Buchende', async () => {
  const { bookId, ids } = book(Array.from({ length: 50 }, (_, i) => [`S${i}`, 'Regen.']));
  const r = await tool_search_passages({ pattern: 'Regen', regex: true, max_results: 5 }, { bookId });
  const at = r.results.map(h => ids.indexOf(h.page_id));
  assert.equal(new Set(at).size, 5);
  assert.ok(at[0] < 10 && at[4] >= 40, `Abschnitte ${at}`);
  assert.match(r.matches_per_section, /10 weitere Abschnitte$/);
});

test('in einem einzelnen Abschnitt: Gesamtzahl ohne Abschnitts-Verteilung', async () => {
  const { bookId, ids } = book([['A', 'Anna '.repeat(8)], ['B', 'Anna']]);
  const r = await tool_search_passages({ pattern: 'Anna', page_id: ids[0], max_results: 3 }, { bookId });
  assert.equal(r.total_matches, 8);
  assert.equal(r.matches_per_section, undefined);
});

test('«.*» verschluckt keine Treffer dazwischen und sagt seine Reichweite', async () => {
  const filler = 'Wort '.repeat(2000);
  const { bookId } = book([['A', `Die Werkstatt. ${filler} Seine Garage. ${filler} Das Auto.`]]);
  const r = await tool_search_passages({ pattern: 'Garag|Werkstatt.*Auto|Occasion', regex: true }, { bookId });
  assert.deepEqual(r.results.map(h => h.match), ['Garag']);
  assert.match(r.wildcard_note, /200 Zeichen/);
  const near = await tool_search_passages({ pattern: 'Seine.*Garage', regex: true }, { bookId });
  assert.equal(near.results.length, 1);
});

test('langer Treffer: gekürzt mit Anfang und Ende, Länge genannt', async () => {
  const { bookId } = book([['A', `Start ${'x'.repeat(5000)} Ziel danach`]]);
  const r = await tool_search_passages({ pattern: 'Start x{5000} Ziel'.replace('x{5000}', '[x]*'), regex: true }, { bookId });
  const [h] = r.results;
  assert.equal(h.match_chars, 5011);
  assert.ok(h.match.length < 300 && h.snippet.length < 600, `${h.match.length}/${h.snippet.length}`);
  assert.match(h.match, /^Start x.*Ziel$/);
  assert.match(h.snippet, /danach$/);
});

test('boundWildcards: nur offene Platzhalter, nicht maskierte Punkte und Klassen', () => {
  const cases = {
    'a.*b': 'a.{0,200}b', 'a.+?b': 'a.{1,200}?b', 'a.{3,}b': 'a.{3,200}b', 'a[\\s\\S]*b': 'a[\\s\\S]{0,200}b',
    'a\\.*b': 'a\\.*b', '[.*]+': '[.*]+', '[^.]{0,80}x': '[^.]{0,80}x', 'a.b': 'a.b', '\\[.*': '\\[.{0,200}', 'a.{2,5}': 'a.{2,5}',
  };
  for (const [src, want] of Object.entries(cases)) assert.equal(boundWildcards(src), want, src);
});
