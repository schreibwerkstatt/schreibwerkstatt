// JSON-Rest im Textfeld (lib/ai/schema-leak.js): mit Structured Outputs schliesst ein
// Modell ein Feld gelegentlich mit «»» statt mit «"». Für das Schema läuft der String
// weiter, und Klammern samt Modell-Kommentar landen im gespeicherten Text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cutSchemaLeak, cutResultLeaks } = require('../../lib/ai/schema-leak.js');

const SOURCE = 'Lilli bleibt hartnäckig. Tom wehrt ab.';
const cut = (text, source = SOURCE) => cutSchemaLeak(text, source);

test('schneidet den JSON-Rest samt verirrtem Schlusszeichen ab (Formen von Prod)', () => {
  const forms = [
    '»}]}All in one line is required, but I have produced a multi-line?-->{',
    '»},{',
    '»}, {',
    '»}]}.replace(/ /g,',
    "}]}`N/A`ANNOTATION WARNING: none.ERROR?'));;>FirstChunk|}~ ?> ~stop`</br>`}}]`",
    '”}',
    '"}]}',
  ];
  for (const rest of forms) {
    assert.deepEqual(cut(`Tom wehrt ab, Lilli bleibt hartnäckig.${rest}`),
      { text: 'Tom wehrt ab, Lilli bleibt hartnäckig.', leak: rest }, rest);
  }
});

test('ein echtes schliessendes Anführungszeichen bleibt stehen', () => {
  assert.equal(cut('Lilli liest «Der Vater.»}]}').text, 'Lilli liest «Der Vater.»');
  assert.equal(cut('Lilli liest «Der Vater».»}]}').text, 'Lilli liest «Der Vater».');
  assert.equal(cut('Lilli liest „Der Vater.“}]}').text, 'Lilli liest „Der Vater.“');
  assert.equal(cut('Lilli says "no."}]}').text, 'Lilli says "no."');
});

test('ohne vollständigen Satz vor dem Rest ist der Text unbrauchbar', () => {
  assert.deepEqual(cut('Lilli fragt Tom, ob»}]}'), { text: '', leak: '»}]}' });
  assert.equal(cut('»}]}').text, '');
});

test('saubere Texte und Klammern aus dem Quelltext bleiben unberührt', () => {
  assert.deepEqual(cut('Lilli bleibt [hartnäckig] und liest «Der Vater».'),
    { text: 'Lilli bleibt [hartnäckig] und liest «Der Vater».', leak: '' });
  assert.deepEqual(cut('Lea schreibt die Funktion {}.', 'Lea tippt: function a() {}'),
    { text: 'Lea schreibt die Funktion {}.', leak: '' });
});

test('Liste aus Strings: auch die eckige Klammer und das nächste Element fallen weg', () => {
  assert.deepEqual(cut('Schreibe eine Szene am Bahnhof.»]}'), { text: 'Schreibe eine Szene am Bahnhof.', leak: '»]}' });
  assert.equal(cut('Schreibe eine Szene [kurz].»]}').text, 'Schreibe eine Szene [kurz].');
  assert.equal(cut('Wer ist Tom?», «Wer ist Lilli?»]}').text, 'Wer ist Tom?');
  assert.equal(cut('Wer ist Tom?»,»antwort»:»Tom ist Berater.»}').text, 'Wer ist Tom?');
  assert.equal(cut('Er fragt «Kommst du?», «Wann?» und geht.»}').text, 'Er fragt «Kommst du?», «Wann?» und geht.');
});

test('umgekehrte und einfache Guillemets am Satzende bleiben stehen', () => {
  assert.equal(cut('Tom geht. Er sagt »Nein.«»}]}').text, 'Tom geht. Er sagt »Nein.«');
  assert.equal(cut('Tom geht. Er sagt »Nein.«}]}').text, 'Tom geht. Er sagt »Nein.«');
  assert.equal(cut('Tom liest ‹Der Vater.›»}]}').text, 'Tom liest ‹Der Vater.›');
});

test('cutResultLeaks: alle Textfelder einer Antwort, Rest unverändert', () => {
  const leaks = [];
  const out = cutResultLeaks({ qa: [{ nr: 1, frage: 'Wer ist Tom?', antwort: 'Tom ist Berater.»}]}' }, { frage: 'Wo»},{', antwort: null }] },
    { name: 'Tom' }, (leak, kept) => leaks.push([leak, kept]));
  assert.deepEqual(out, { qa: [{ nr: 1, frage: 'Wer ist Tom?', antwort: 'Tom ist Berater.' }, { frage: '', antwort: null }] });
  assert.deepEqual(leaks, [['»}]}', true], ['»},{', false]]);
});

test('cutResultLeaks: trägt der Stoff selbst Klammern, bleibt die Antwort unberührt', () => {
  const r = { instructions: ['Erkläre die Funktion greet() { return 1 }.'] };
  assert.deepEqual(cutResultLeaks(r, { titel: 'Code', stellen: ['function greet() { return 1 }'] }), r);
});
