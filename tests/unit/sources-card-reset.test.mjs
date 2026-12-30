// Quellen-Karte: der Buchwechsel (`resetState`) muss jeden buchbezogenen
// Anzeige-Zustand verwerfen. Fehlt ein Feld, steht im neuen Buch die Anzeige des
// alten — «Index: laeuft gerade» ohne Poll, die Zitat-Kennzahlen von Buch A.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../public/js/cards/sources-card.js', import.meta.url), 'utf8');
const block = (name) => {
  const start = src.indexOf(`${name}: () => ({`);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('}),', start));
};

test('resetState verwirft Index-, Anhang-, Formular- und Kennzahl-Zustand', () => {
  const b = block('resetState');
  // Laufanzeigen räumt der Lifecycle mit dem Poller (jobRuns).
  assert.match(src, /timer: '_srcIndexTimer', idle: \{ srcDocIndexing: false \}/);
  for (const key of ['srcDocBusy', 'srcDocError', 'quoteStats', 'srcEditingReadonly']) {
    assert.match(b, new RegExp(`\\b${key}:`), key);
  }
});

test('resetStateView verwirft den Schreibschutz des Formulars', () => {
  assert.match(block('resetStateView'), /\bsrcEditingReadonly:/);
});
