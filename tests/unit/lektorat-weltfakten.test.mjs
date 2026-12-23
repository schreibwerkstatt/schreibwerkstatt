// Unit: Auswahl der Welt-Fakten für EINEN Abschnitt (lib/lektorat-weltfakten.js) —
// Grundlage der Lektorat-Typen «weltfakt»/«soziolekt» und des Abschnitts-Chat-Blocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { selectPageWorldFacts, MAX_WELT } = require('../../lib/lektorat-weltfakten');

const F = (o) => ({ kategorie: 'ort', subjekt: null, fakt: 'x', seite: null, chapter_ids: [], ...o });

test('Subjekt im Text schlägt Kapitel-Bezug; fremde Kapitel ohne Erwähnung fallen weg', () => {
  const facts = [
    F({ subjekt: 'Brunnen', fakt: 'Der Brunnen ist versiegt', chapter_ids: [1] }),
    F({ subjekt: 'Turm', fakt: 'Der Turm hat sieben Stockwerke', chapter_ids: [2] }),
    F({ subjekt: 'Hafen', fakt: 'Der Hafen ist gesperrt', chapter_ids: [2] }),
  ];
  const { welt } = selectPageWorldFacts({ facts, chapterId: 1, text: 'Sie stieg auf den TURM.' });
  assert.deepEqual(welt.map(f => f.subjekt), ['Turm', 'Brunnen']);
});

test('Fakten aus diesem Abschnitt selbst fallen weg (Überarbeitung, kein Widerspruch)', () => {
  const facts = [F({ subjekt: 'Turm', seite: 'Aufstieg' }), F({ subjekt: 'Turm', fakt: 'y', seite: 'Ankunft' })];
  const { welt } = selectPageWorldFacts({ facts, text: 'Der Turm', pageName: 'Aufstieg' });
  assert.deepEqual(welt.map(f => f.fakt), ['y']);
});

test('Soziolekt nur für Figuren im Text; erstes Wort eines Paar-Subjekts reicht', () => {
  const facts = [
    F({ kategorie: 'soziolekt', subjekt: 'Adrian', fakt: 'spricht biblisch' }),
    F({ kategorie: 'soziolekt', subjekt: 'Claudia', fakt: 'spricht jovial' }),
    F({ kategorie: 'historie', subjekt: 'Adrian und Renate', fakt: 'waren Klassenkameraden' }),
  ];
  const r = selectPageWorldFacts({ facts, text: '«Gott hilft», sagte Adrian.' });
  assert.deepEqual(r.soziolekte.map(f => f.subjekt), ['Adrian']);
  assert.deepEqual(r.welt.map(f => f.subjekt), ['Adrian und Renate']);
});

test('Deckel greift', () => {
  const facts = Array.from({ length: 100 }, (_, i) => F({ subjekt: 'Turm', fakt: `Fakt ${i}` }));
  assert.equal(selectPageWorldFacts({ facts, text: 'Turm' }).welt.length, MAX_WELT);
});

// Prod-Beleg (23.12.): Subjekt «Ben» stand als Teilstring in 8 von 8 Abschnitten
// («haben», «leben»), als Wort in einem — der Fakt verdrängte Kapitel-Fakten im Deckel.
test('Subjekt zählt nur als ganzes Wort (Genitiv-s erlaubt)', () => {
  const facts = [F({ kategorie: 'figur', subjekt: 'Ben', fakt: 'ist Arzt' })];
  assert.deepEqual(selectPageWorldFacts({ facts, text: 'Wir haben lange gelebt.' }).welt, []);
  assert.equal(selectPageWorldFacts({ facts, text: 'Dann kam Ben.' }).welt.length, 1);
  assert.equal(selectPageWorldFacts({ facts, text: 'Bens Mutter lachte.' }).welt.length, 1);
  const bern = [F({ subjekt: 'Bern', fakt: 'ist Bundesstadt' })];
  assert.deepEqual(selectPageWorldFacts({ facts: bern, text: 'Sie übernehmen das.' }).welt, []);
});

test('Paar-Subjekt trifft über jeden Teil, nicht nur den ersten', () => {
  const facts = [
    F({ kategorie: 'historie', subjekt: 'Renate und Stefan', fakt: 'sind verheiratet' }),
    F({ kategorie: 'soziolekt', subjekt: 'Stefan, Oliver', fakt: 'reden im Dialekt' }),
  ];
  const r = selectPageWorldFacts({ facts, text: 'Stefan schwieg.' });
  assert.deepEqual(r.welt.map(f => f.subjekt), ['Renate und Stefan']);
  assert.deepEqual(r.soziolekte.map(f => f.subjekt), ['Stefan, Oliver']);
});

test('Zeichendeckel überspringt einen zu langen Fakt, statt die Liste abzubrechen', () => {
  const facts = [
    F({ subjekt: 'Turm', fakt: 'kurz' }),
    F({ subjekt: 'Turm', fakt: 'x'.repeat(5000) }),
    F({ subjekt: 'Turm', fakt: 'auch kurz' }),
  ];
  assert.deepEqual(selectPageWorldFacts({ facts, text: 'Turm' }).welt.map(f => f.fakt), ['kurz', 'auch kurz']);
});
