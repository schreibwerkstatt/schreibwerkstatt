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

// Prod-Beleg (28.12.): «Ford Focus Kombi» wurde gegen den Fakt «Ford Fiesta» gemeldet,
// weil der Abschnitt mit dem Autowechsel erst nach der Analyse entstand. Mit `pages`
// trägt jeder Fakt seine Fundstelle samt Lage und die Marke «älterer Stand».
const ALT = '2026-11-07T21:39:39.440Z';
const SEITEN = [
  { id: 1, name: 'Die junge Familie', updated_at: '2026-07-20T00:00:00.000Z' },
  { id: 2, name: 'Die erste Tat', updated_at: '2026-11-19T00:00:00.000Z' },
  { id: 3, name: 'Die zerbrochene Familie', updated_at: '2026-12-28T00:00:00.000Z' },
  { id: 4, name: 'Danach', updated_at: '2026-07-20T00:00:00.000Z' },
];
const auto = (o) => F({ kategorie: 'objekt', subjekt: 'Auto', fakt: 'Ford Fiesta', seite: 'Die junge Familie', updated_at: ALT, ...o });
const waehle = (facts, pages = SEITEN) => selectPageWorldFacts({
  facts, text: 'Das Auto stand da.', pageName: 'Die zerbrochene Familie', pageId: '3', pages,
}).welt;

test('Fakt trägt Fundstelle, Lage und «veraltet», wenn ein anderer Abschnitt seither geändert wurde', () => {
  assert.deepEqual(waehle([auto()]), [{
    kategorie: 'objekt', subjekt: 'Auto', fakt: 'Ford Fiesta',
    seite: 'Die junge Familie', lage: 'vorher', veraltet: true,
  }]);
  assert.equal(waehle([auto({ seite: 'Danach' })])[0].lage, 'nachher');
});

test('Nicht veraltet: nur der geprüfte Abschnitt selbst ist neuer, oder der Autor pflegt den Fakt', () => {
  const nurSelbst = SEITEN.map(p => (p.id === 2 ? { ...p, updated_at: '2026-07-20T00:00:00.000Z' } : p));
  assert.equal('veraltet' in waehle([auto()], nurSelbst)[0], false);
  assert.equal('veraltet' in waehle([auto({ manuell: true })])[0], false);
});

test('Mehrdeutiger oder unbekannter Abschnittsname: Fundstelle ohne Lage', () => {
  const doppelt = [...SEITEN, { id: 5, name: 'Die junge Familie', updated_at: ALT }];
  assert.equal('lage' in waehle([auto()], doppelt)[0], false);
  assert.equal(waehle([auto({ seite: 'Umbenannt' })])[0].seite, 'Umbenannt');
});

test('Ohne Seitenliste bleibt die Form unverändert', () => {
  assert.deepEqual(waehle([auto()], null), [{ kategorie: 'objekt', subjekt: 'Auto', fakt: 'Ford Fiesta' }]);
});

test('Schreibvariante ß/ss und zerlegter Umlaut: Subjekt im Text und eigener Abschnitt werden erkannt', () => {
  const facts = [F({ subjekt: 'Bahnhofstraße', fakt: 'a' }), F({ subjekt: 'Turm', fakt: 'b', seite: 'Auf der Straße' })];
  const { welt } = selectPageWorldFacts({ facts, text: 'Der Turm an der Bahnhofstrasse.', pageName: 'Auf der Strasse' });
  assert.deepEqual(welt.map(f => f.fakt), ['a']);
});
