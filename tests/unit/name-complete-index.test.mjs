// Unit-Tests der Namens-Autovervollständigung (Notebook-Editor), pure Teil:
// Index-Aufbau, Präfix-Vorschlag mit «gemeinsames Stück» bei Mehrdeutigkeit,
// Wort vor dem Caret. DOM-Verhalten: tests/e2e-app/notebook-name-complete.spec.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  buildNameCompleteIndex, nameCompleteIndexFor, suggestCompletion, wordBeforeCaret, MIN_PREFIX,
} = await import('../../public/js/editor/notebook/name-complete-index.js');

const idx = (figuren, orte = []) => buildNameCompleteIndex(figuren, orte);

test('Präfix ab drei Zeichen: Rest des Namens in Katalog-Schreibweise', () => {
  const i = idx([{ id: 'f1', name: 'Leander' }]);
  assert.equal(MIN_PREFIX, 3);
  assert.equal(suggestCompletion(i, 'Le'), null);
  assert.deepEqual(suggestCompletion(i, 'Lea'), { text: 'Leander', suffix: 'nder', matches: 1 });
  assert.deepEqual(suggestCompletion(i, 'LEAN'), { text: 'Leander', suffix: 'der', matches: 1 });
});

test('klein getipptes Wort schlägt keinen grossgeschriebenen Namen vor', () => {
  const i = idx([{ id: 'f1', name: 'Leander' }], [
    { id: 'o1', name: 'Zweifamilienhaus an der Feigelstrasse' },
    { id: 'o2', name: 'altes Schulhaus' }, { id: 'o3', name: 'Altenburg' },
  ]);
  assert.equal(suggestCompletion(i, 'zwe'), null);
  assert.equal(suggestCompletion(i, 'lea'), null);
  assert.equal(suggestCompletion(i, 'Zwe')?.text, 'Zweifamilienhaus an der Feigelstrasse');
  // Klein geschriebene Katalognamen passen; der grosse zählt nicht als mehrdeutig.
  assert.deepEqual(suggestCompletion(i, 'alt'), { text: 'altes Schulhaus', suffix: 'es Schulhaus', matches: 1 });
});

test('vollständig getippter Name: kein Vorschlag', () => {
  const i = idx([{ id: 'f1', name: 'Leander' }]);
  assert.equal(suggestCompletion(i, 'Leander'), null);
  assert.equal(suggestCompletion(i, 'Leanderx'), null);
});

test('Namensformen der Figur: Vollname, Kurzname, Vor-/Nachname, bestätigte Aliasse', () => {
  const i = idx([{ id: 'f1', name: 'Lea Brunner', kurzname: 'Leni', aliases: ['Frau Doktor'] }]);
  assert.equal(suggestCompletion(i, 'Bru')?.text, 'Brunner');
  assert.equal(suggestCompletion(i, 'Len')?.text, 'Leni');
  assert.equal(suggestCompletion(i, 'Frau')?.text, 'Frau Doktor');
  // «Lea» ist selbst ein Name und Präfix von «Lea Brunner»: gemeinsames Stück
  // ist das Getippte → nichts zu ergänzen.
  assert.equal(suggestCompletion(i, 'Lea'), null);
});

test('Orte mit Name und Aliassen; ausgemusterte Einträge fallen weg', () => {
  const i = idx(
    [{ id: 'f1', name: 'Zacharias', stale: true }],
    [{ id: 'o1', name: 'Zürichberg', aliases: ['Zürcher Hausberg'] }, { id: 'o2', name: 'Grindelwald', stale: true }],
  );
  assert.equal(suggestCompletion(i, 'Zac'), null);
  assert.equal(suggestCompletion(i, 'Gri'), null);
  assert.equal(suggestCompletion(i, 'Zürc')?.text, 'Zürcher Hausberg');
  assert.equal(suggestCompletion(i, 'Züri')?.text, 'Zürichberg');
});

test('mehrdeutig: nur das gemeinsame Stück, sonst nichts', () => {
  const i = idx([{ id: 'f1', name: 'Annabel' }, { id: 'f2', name: 'Annalena' }, { id: 'f3', name: 'Annette' }]);
  // Ann → Annabel/Annalena/Annette teilen nur «Ann»
  assert.equal(suggestCompletion(i, 'Ann'), null);
  // Anna → Annabel/Annalena teilen «Anna»
  assert.equal(suggestCompletion(i, 'Anna'), null);
  const j = idx([{ id: 'f1', name: 'Annabel' }, { id: 'f2', name: 'Annabelle' }]);
  assert.deepEqual(suggestCompletion(j, 'Ann'), { text: 'Annabel', suffix: 'abel', matches: 2 });
});

test('gemeinsames Stück endet nicht im Leerraum', () => {
  // Nur Ortsnamen (keine Vornamen-Form dazwischen): gemeinsam «Bad » → «Bad».
  const i = idx([], [{ id: 'o1', name: 'Bader Hof' }, { id: 'o2', name: 'Bader Gasse' }]);
  assert.equal(suggestCompletion(i, 'Bad')?.text, 'Bader');
  // Vorname ist selbst eine Form: «Han» → «Hans» (Hans Meier / Hans Müller).
  const k = idx([{ id: 'f1', name: 'Hans Meier' }, { id: 'f2', name: 'Hans Müller' }]);
  assert.equal(suggestCompletion(k, 'Han')?.text, 'Hans');
});

test('verschiedene Schreibweise im gemeinsamen Teil: kein Vorschlag', () => {
  const i = idx([{ id: 'f1', name: 'Marie' }], [{ id: 'o1', name: 'MARIENBAD' }]);
  assert.equal(suggestCompletion(i, 'Mar'), null);
});

test('Index je Katalog-Stand gemerkt, neuer Stand baut neu', () => {
  const figs = [{ id: 'f1', name: 'Leander' }];
  const orte = [];
  const a = nameCompleteIndexFor(figs, orte);
  assert.equal(nameCompleteIndexFor(figs, orte), a);
  assert.notEqual(nameCompleteIndexFor([...figs], orte), a);
  assert.notEqual(nameCompleteIndexFor(figs, []), a);
});

test('grosser Katalog: Binärsuche, Treffer korrekt', () => {
  const figs = Array.from({ length: 2000 }, (_, n) => ({ id: 'f' + n, name: 'Figur' + String(n).padStart(4, '0') }));
  figs.push({ id: 'x', name: 'Xaver Quast' });
  const i = idx(figs);
  // «Xaver» (Vorname) und «Xaver Quast» teilen «Xaver».
  assert.equal(suggestCompletion(i, 'Xav')?.text, 'Xaver');
  assert.equal(suggestCompletion(i, 'Qua')?.text, 'Quast');
  assert.equal(suggestCompletion(i, 'Figur199'), null);  // Figur1990–1999: nichts gemeinsam darüber hinaus
  assert.equal(suggestCompletion(i, 'Figur0001'), null); // ganz getippt
});

test('wordBeforeCaret: Wortende am Caret, nicht mitten im Wort', () => {
  assert.deepEqual(wordBeforeCaret('Da kam Lea', 10), { start: 7, word: 'Lea' });
  assert.deepEqual(wordBeforeCaret('Da kam Lea.', 10), { start: 7, word: 'Lea' });
  assert.equal(wordBeforeCaret('Da kam Leander', 10), null);
  assert.equal(wordBeforeCaret('Da kam ', 7), null);
  assert.deepEqual(wordBeforeCaret('«’Lea', 5), { start: 2, word: 'Lea' });
  assert.deepEqual(wordBeforeCaret('Anna-Le', 7), { start: 0, word: 'Anna-Le' });
});
