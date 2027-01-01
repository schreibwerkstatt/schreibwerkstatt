// Textstelle einer Idee (public/js/book/idee-passage.js): Wortlaut aus der Markierung,
// Wiederfinden nach Änderungen am Text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { passageText, findPassage, openPassages, PASSAGE_QUOTE_MAX } from '../../public/js/book/idee-passage.js';

const server = createRequire(import.meta.url)('../../lib/idee-passage.js');
const at = (text, hit) => hit && text.slice(hit.start, hit.end);

test('passageText: auf ganze Wörter erweitert, Leerraum kollabiert, ohne Wort null', () => {
  const text = 'Sie ging zum  Hafen.\nDann kam er.';
  const s = text.indexOf('afen');
  assert.deepEqual(passageText(text, s, s + 2), { quote: 'Hafen', start: s - 1 });
  assert.equal(passageText(text, 9, text.indexOf('kam') + 1).quote, 'zum Hafen. Dann kam');
  assert.equal(passageText('a … b', 1, 4), null);
  const long = passageText('Wort '.repeat(400), 0, 2000);
  assert.ok(long.quote.length <= PASSAGE_QUOTE_MAX && long.quote.endsWith('Wort'));
  assert.equal(PASSAGE_QUOTE_MAX, server.PASSAGE_QUOTE_MAX);
});

test('findPassage: im Block das nächste Vorkommen, tolerant gegen Satzzeichen', () => {
  const text = 'Er lief. Er lief, und er lief.';
  const block = { start: 0, end: text.length };
  const near = text.lastIndexOf('er lief');
  assert.equal(findPassage(text, { quote: 'er lief', bid: 'a', start: near }, block).start, near);
  assert.equal(findPassage(text, { quote: 'Er lief', bid: 'a', start: 0 }, block).start, 0);
  assert.equal(at('Er sagte: «Geh weg!»', findPassage('Er sagte: «Geh weg!»', { quote: 'sagte „Geh weg', bid: null, start: null })), 'sagte: «Geh weg');
});

test('findPassage: verschoben gefunden, umgeschrieben nicht; ein kurzes Wort nur im Block', () => {
  const text = 'Neu davor.\nDas alte Haus am Fluss.\nDas Haus brennt.';
  const long = { quote: 'Das alte Haus am Fluss', bid: 'weg', start: 0 };
  assert.equal(at(text, findPassage(text, long, null)), 'Das alte Haus am Fluss');
  assert.equal(at(text, findPassage(text, long, { start: 0, end: 10 })), 'Das alte Haus am Fluss');
  assert.equal(findPassage(text.replace('alte', 'neue'), long, null), null);
  assert.equal(findPassage(text, { quote: 'Haus', bid: 'weg', start: 0 }, null), null);
  // «Haus» steckt in «Hausboot», zählt dort aber nicht.
  assert.equal(findPassage('Das Hausboot', { quote: 'Haus', bid: 'a', start: 4 }, { start: 0, end: 12 }), null);
});

test('openPassages: nur offene Ideen dieses Abschnitts mit Stelle', () => {
  const passage = { quote: 'x', bid: null, start: null };
  const rows = [
    { id: 1, page_id: 7, status: 'offen', passage }, { id: 2, page_id: 7, status: 'erledigt', passage },
    { id: 3, page_id: 7, status: 'offen', passage: null }, { id: 4, page_id: 8, status: 'offen', passage },
  ];
  assert.deepEqual(openPassages(rows, 7), [{ id: 1, passage }]);
});
