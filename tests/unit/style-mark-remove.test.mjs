// «Entfernen» im Stilmarkierungs-Tooltip: welcher Ausschnitt fällt
// (docs/notebook-editor.md «Stilmarkierungen»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removalEdit } from '../../public/js/editor/notebook/style-mark-remove.js';

function apply(text, word, opts) {
  const start = text.indexOf(word);
  const { start: s, end: e, insert } = removalEdit(text, start, start + word.length, opts);
  return text.slice(0, s) + insert + text.slice(e);
}

test('mitten im Satz: Wort und folgendes Leerzeichen fallen', () => {
  assert.equal(apply('Das war eigentlich klar.', 'eigentlich'), 'Das war klar.');
});

test('vor Satzzeichen: das vorangehende Leerzeichen fällt', () => {
  assert.equal(apply('Er kam eigentlich.', 'eigentlich'), 'Er kam.');
  assert.equal(apply('Er kam halt, dann ging er.', 'halt'), 'Er kam, dann ging er.');
});

test('Satzanfang: Folgewort übernimmt die Grossschreibung', () => {
  assert.equal(apply('Eigentlich wollte er gehen.', 'Eigentlich', { sentenceStart: true }), 'Wollte er gehen.');
  assert.equal(apply('Ja. Eigentlich übte er.', 'Eigentlich', { sentenceStart: true }), 'Ja. Übte er.');
});

test('Satzanfang mit grossem Folgewort bleibt unverändert gross', () => {
  assert.equal(apply('Eigentlich Peter kam.', 'Eigentlich', { sentenceStart: true }), 'Peter kam.');
});

test('ohne Satzanfang keine Grossschreibung', () => {
  assert.equal(apply('Das Eigentlich wollte.', 'Eigentlich'), 'Das wollte.');
});

test('geschütztes Leerzeichen zählt als Leerzeichen', () => {
  assert.equal(apply('Das war\u00a0eigentlich\u00a0klar.', 'eigentlich'), 'Das war\u00a0klar.');
});

test('allein im Knoten: nur das Wort', () => {
  assert.equal(apply('eigentlich', 'eigentlich'), '');
});
