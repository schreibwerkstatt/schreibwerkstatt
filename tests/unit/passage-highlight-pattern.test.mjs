// Suchmuster der Fundstellen-Markierung (public/js/book/passage-highlight.js).
// Getestet wird die reine Musterbildung gegen Klartext — Range und Highlight-API
// brauchen ein DOM und sind hier nicht Gegenstand.
//
// `loose` setzt nur die Wortschatz-Karte: ihre Wendungen und Wörter sind aus
// Token gebaut (Satzzeichen zwischen den Wörtern fallen weg, ß → ss, Apostroph-
// und Bindestrich-Varianten vereinheitlicht, lib/lexicon/tokenize.js), die Stelle
// im Text hat sie noch. Alle übrigen Aufrufer suchen wie bisher.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { snippetPattern } from '../../public/js/book/passage-highlight.js';

const hits = (src, text) => new RegExp(src, 'u').test(text.toLowerCase());

test('loose: Satzzeichen zwischen den Wörtern einer Wendung', () => {
  const { phrase } = snippetPattern('nein nein nein', { loose: true });
  assert.ok(hits(phrase, '»Nein, nein, nein!«, rief sie.'));
});

test('loose: ss findet ß, Apostroph- und Bindestrich-Varianten', () => {
  assert.ok(hits(snippetPattern('Strasse', { loose: true }).phrase, 'Die Straße war leer.'));
  assert.ok(hits(snippetPattern("geht's", { loose: true }).phrase, 'Wie geht’s dir?'));
  assert.ok(hits(snippetPattern('E-Mail', { loose: true }).phrase, 'Eine E\u2011Mail kam.'));
  assert.ok(hits(snippetPattern('Strasse', { loose: true }).word, 'Die Straße war leer.'), 'auch der Ein-Wort-Rückfall');
});

test('ohne loose: unverändert nur Leerraum zwischen den Wörtern, keine Faltung', () => {
  const { phrase } = snippetPattern('nein nein', {});
  assert.equal(hits(phrase, 'Nein, nein.'), false);
  assert.ok(hits(phrase, 'nein\n nein'));
  assert.equal(hits(snippetPattern('Strasse', {}).phrase, 'Straße'), false);
});

test('Sonderzeichen im Snippet bleiben Literale', () => {
  assert.ok(hits(snippetPattern('(ca. 3)', {}).phrase, 'etwa (ca. 3) Tage'));
  assert.equal(hits(snippetPattern('a.b', { loose: true }).phrase, 'axb'), false);
});

// Der Volltext-Index streicht das weiche Trennzeichen (lib/search.js#htmlToIndexText),
// der Abschnittstext im DOM traegt es noch: das Muster muss darueber hinweg finden.
test('ohne loose: weiches Trennzeichen im Text stoert den Treffer nicht', () => {
  const { phrase, word } = snippetPattern('die Worttrennung hier', {});
  assert.ok(hits(phrase, 'Und die Wort­trennung hier.'));
  assert.ok(hits(word, 'Wort­trennung'));
  assert.ok(hits(phrase, 'Und die Worttrennung hier.'));
});
