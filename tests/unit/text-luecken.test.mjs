// Textlücken (routes/jobs/text-luecken.js) und ihr Prompt-Block
// (public/js/prompts/luecken-block.js): Buchbewertung + Kontinuitätsprüfung.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { findTextGaps } = require('../../routes/jobs/text-luecken.js');
const { _buildLueckenBlock } = await import('../../public/js/prompts/luecken-block.js');
const K = await import('../../public/js/prompts/komplett/kontinuitaet.js');
const R = await import('../../public/js/prompts/review.js');

const ch = (id, name, parent_id = null) => ({ id, name, path: name, parent_id });
const pg = (id, chapter_id, name = `S${id}`) => ({ id, chapter_id, name });
const gaps = (chaptersFlat, pages, written, opts = {}) =>
  findTextGaps({ chaptersFlat, pages, writtenIds: new Set(written.map(String)), ...opts });

test('leeres Kapitel zwischen zwei geschriebenen, mit Nachbarn', () => {
  const g = gaps([ch(1, 'A'), ch(2, 'B'), ch(3, 'C')], [pg(1, 1), pg(2, 2), pg(3, 3)], [1, 3]);
  assert.deepEqual(g.map(x => [x.art, x.name, x.vor, x.nach]), [['kapitel', 'B', 'A', 'C']]);
});

test('Folgekapitel nur mit includeEnd', () => {
  const args = [[ch(1, 'A'), ch(2, 'B')], [pg(1, 1), pg(2, 2)], [1]];
  assert.deepEqual(gaps(...args), []);
  assert.deepEqual(gaps(...args, { includeEnd: true }).map(x => x.name), ['B']);
});

test('Oberkapitel ohne eigenen Text mit geschriebenem Unterkapitel ist keine Lücke', () => {
  assert.deepEqual(gaps([ch(1, 'Teil 1'), ch(2, 'A', 1), ch(3, 'Teil 2'), ch(4, 'B', 3)], [pg(1, 2), pg(2, 4)], [1, 2]), []);
});

test('leerer Teilbaum zählt einmal, am Oberkapitel', () => {
  const g = gaps([ch(1, 'A'), ch(2, 'Teil'), ch(3, 'U', 2), ch(4, 'Z')], [pg(1, 1), pg(2, 3), pg(3, 4)], [1, 3]);
  assert.deepEqual(g.map(x => x.name), ['Teil']);
});

test('leerer Abschnitt im geschriebenen Kapitel, in Lesereihenfolge', () => {
  const g = gaps([ch(1, 'A'), ch(2, 'B'), ch(3, 'C')], [pg(1, 1), pg(2, 1), pg(3, 1), pg(4, 2), pg(5, 3)], [1, 3, 5]);
  assert.deepEqual(g.map(x => [x.art, x.name, x.kapitel ?? null]), [['abschnitt', 'S2', 'A'], ['kapitel', 'B', null]]);
  assert.deepEqual([g[0].vor, g[0].nach], ['S1', 'S3']);
});

test('ganz ohne Text: keine Aussage', () => {
  assert.deepEqual(gaps([ch(1, 'A')], [pg(1, 1)], [], { includeEnd: true }), []);
});

test('Block: leer ohne Lücken, Deckel genannt', () => {
  assert.equal(_buildLueckenBlock(null, 'review'), '');
  const e = { art: 'kapitel', name: 'B', vor: 'A', nach: 'C' };
  assert.match(_buildLueckenBlock({ fertig: false, gesamt: 4, eintraege: [e] }, 'review'), /3 weitere/);
});

test('Block steht in Single- und Multi-Pass beider Prüfungen, ohne Lücken bleibt der Prompt wortgleich', () => {
  const luecken = { fertig: false, gesamt: 1, eintraege: [{ art: 'kapitel', name: 'B', vor: 'A', nach: 'C' }] };
  const builds = [
    (l) => K.buildKontinuitaetSinglePassPrompt('Buch', null, [], [], {}, null, l),
    (l) => K.buildKontinuitaetCheckPrompt('Buch', [], [], [], null, {}, l),
    (l) => R.buildBookReviewSinglePassPrompt('Buch', 1, 'Text', { luecken: l }),
    (l) => R.buildBookReviewMultiPassPrompt('Buch', [], 1, { luecken: l }),
  ];
  for (const b of builds) {
    assert.match(b(luecken), /TEXTLÜCKEN[^]*Kapitel «B» \(zwischen «A» und «C»\)/);
    assert.equal(b(null), b(undefined));
    assert.ok(!b(null).includes('TEXTLÜCKEN'));
  }
});
