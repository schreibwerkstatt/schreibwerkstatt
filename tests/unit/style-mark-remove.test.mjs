// «Entfernen» im Stilmarkierungs-Tooltip: welcher Ausschnitt fällt
// (docs/notebook-editor.md «Stilmarkierungen»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removalEdit } from '../../public/js/editor/notebook/style-mark-remove.js';

function apply(text, word, opts) {
  const start = text.indexOf(word);
  const edit = removalEdit(text, start, start + word.length, opts);
  if (!edit) return null;
  const { start: s, end: e, insert } = edit;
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

test('steht das Wort allein, gibt es nichts zu entfernen (null)', () => {
  assert.equal(apply('eigentlich', 'eigentlich'), null);
  assert.equal(apply('Kannst du? Vielleicht. Mal sehen.', 'Vielleicht', { sentenceStart: true }), null);
  assert.equal(apply('«Vielleicht», sagte er.', 'Vielleicht', { sentenceStart: true }), null);
  assert.equal(apply('Er kam (vielleicht) zu spät.', 'vielleicht'), null);
  assert.equal(apply('Er kam – vielleicht – zu spät.', 'vielleicht'), null);
  // Teil einer Bindestrich-Verbindung.
  assert.equal(apply('Ein Ganz-oder-gar-nicht.', 'Ganz'), null);
});

test('Komma dahinter fällt mit, wenn davor kein Satzteil steht', () => {
  assert.equal(apply('Natürlich, er kam zu spät.', 'Natürlich', { sentenceStart: true }), 'Er kam zu spät.');
  assert.equal(apply('Ja. Natürlich, er kam.', 'Natürlich', { sentenceStart: true }), 'Ja. Er kam.');
  assert.equal(apply('«Natürlich, er kam.»', 'Natürlich', { sentenceStart: true }), '«Er kam.»');
  assert.equal(apply('Er blieb – natürlich, weil es regnete.', 'natürlich'), 'Er blieb – weil es regnete.');
});

test('Komma davor fällt mit, wenn der Satz danach endet', () => {
  assert.equal(apply('Er war einsam, natürlich. Dann ging er.', 'natürlich'), 'Er war einsam. Dann ging er.');
  assert.equal(apply('Schwierig, einfach? Ja.', 'einfach'), 'Schwierig? Ja.');
});

test('zwischen zwei Kommas bleibt höchstens eines, englisch keines', () => {
  assert.equal(apply('Er kam, natürlich, weil es regnete.', 'natürlich'), 'Er kam, weil es regnete.');
  assert.equal(apply('It was, actually, good.', 'actually', { language: 'en' }), 'It was good.');
  assert.equal(apply('Yes, finally, I made it.', 'finally', { language: 'en' }), 'Yes, I made it.');
});

test('verdoppeltes Wort: «sehr, sehr» verliert das Komma', () => {
  assert.equal(apply('Er war sehr, sehr müde.', 'sehr'), 'Er war sehr müde.');
});
