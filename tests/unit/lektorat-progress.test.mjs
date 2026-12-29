import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { lektoratProgress, markPreviouslyRejected } = require('../../lib/lektorat-progress.js');

const F = (typ, original, korrektur = '') => ({ typ, original, korrektur, erklaerung: '' });
const prevRow = (fehler, applied = null) => ({
  checked_at: '2026-10-01T10:00:00.000Z',
  errors_json: JSON.stringify(fehler),
  applied_errors_json: applied ? JSON.stringify(applied) : null,
});

test('ohne Vorlauf → null', () => {
  assert.equal(lektoratProgress(null, [F('stil', 'x')], 'x'), null);
});

test('behoben entscheidet der Text, nicht das Modell', () => {
  const prev = prevRow([F('grammatik', 'der Hund bellen'), F('stil', 'sehr sehr schön')]);
  // „der Hund bellen" ist umgeschrieben, „sehr sehr schön" steht noch da und
  // wird diesmal nicht gemeldet → Streuung, nicht behoben.
  const p = lektoratProgress(prev, [], 'Der Hund bellt. Es war sehr sehr schön.');
  assert.equal(p.fixed, 1);
  assert.equal(p.notReported, 1);
  assert.equal(p.remaining, 0);
  assert.equal(p.added, 0);
  assert.deepEqual(p.fixedItems.map(f => f.original), ['der Hund bellen']);
});

test('geblieben und neu, Abgleich als Multimenge mit normalisiertem Whitespace', () => {
  const prev = prevRow([F('fuellwort', 'eigentlich'), F('fuellwort', 'eigentlich')]);
  const now = [F('fuellwort', 'eigentlich'), F('fuellwort', 'eigentlich'), F('fuellwort', 'eigentlich'), F('grammatik', 'zwei\n\nZeilen')];
  const p = lektoratProgress(prev, now, 'eigentlich eigentlich eigentlich zwei Zeilen');
  assert.equal(p.remaining, 2);
  assert.equal(p.added, 2);
  assert.equal(p.fixed, 0);
});

test('per Übernahme behoben wird mitgezählt', () => {
  const prev = prevRow([F('rechtschreibung', 'Fehlr'), F('stil', 'umgeschrieben')], [F('rechtschreibung', 'Fehlr', 'Fehler')]);
  const p = lektoratProgress(prev, [], 'Ein Fehler, sauber.');
  assert.equal(p.fixed, 2);
  assert.equal(p.viaApply, 1);
});

test('Typ-Delta: nur Typen mit Veränderung, Verbesserung zuerst', () => {
  const prev = prevRow([F('grammatik', 'a'), F('grammatik', 'b'), F('stil', 'c')]);
  const now = [F('stil', 'c'), F('wiederholung', 'd')];
  const p = lektoratProgress(prev, now, 'c d');
  assert.deepEqual(p.byType, [{ typ: 'grammatik', delta: -2 }, { typ: 'wiederholung', delta: 1 }]);
  assert.equal(p.prevCount, 3);
  assert.equal(p.count, 2);
});

test('Befunde ohne original: aktuell neu, im Vorlauf übergangen; korrupte Zeile kippt nichts', () => {
  const p = lektoratProgress(prevRow([F('stil', '')]), [F('stil', '')], 'text');
  assert.equal(p.added, 1);
  assert.equal(p.fixed, 0);
  assert.equal(p.notReported, 0);
  const q = lektoratProgress({ checked_at: null, errors_json: '{kaputt', applied_errors_json: 'x' }, [F('stil', 'a')], 'a');
  assert.equal(q.prevCount, 0);
  assert.equal(q.added, 1);
});

test('Normalform der Fundstellen-Suche: andere Anführungszeichen sind nicht „behoben"', async () => {
  const { normalizeMatchText } = await import('../../public/js/utils/text-match.js');
  // Modell zitiert mit geraden Anführungszeichen, im Text stehen «».
  const prev = prevRow([F('stil', '"Ja", sagte er')]);
  const text = '«Ja», sagte er leise.';
  assert.equal(lektoratProgress(prev, [], text).fixed, 1, 'ohne Faltung: fälschlich behoben');
  const p = lektoratProgress(prev, [], text, normalizeMatchText);
  assert.equal(p.fixed, 0);
  assert.equal(p.notReported, 1);
});

// Im Vorlauf stehen gelassene Befunde (übernommen wurde etwas anderes) werden markiert.
test('markPreviouslyRejected: nicht übernommen + Stelle unverändert → abgelehnt', () => {
  const text = 'Er ging schnell nach Hause. Sie lachte laut.';
  const prev = prevRow(
    [F('stil', 'ging schnell', 'eilte'), F('stil', 'lachte laut', 'lachte'), F('grammatik', 'Sie lachten', 'Sie lachte')],
    [F('grammatik', 'Sie lachten', 'Sie lachte')],
  );
  const out = markPreviouslyRejected(prev, [
    F('stil', 'ging schnell', 'rannte'),
    F('wiederholung', 'lachte laut', 'x'),
    F('stil', 'nach Hause', 'heim'),
  ], text);
  assert.equal(out[0].abgelehnt, true);
  assert.equal(out[1].abgelehnt, true, 'gleiche Stelle, anderer Typ: derselbe Autorenentscheid');
  assert.equal('abgelehnt' in out[2], false, 'neu gemeldet');
});

test('markPreviouslyRejected: alle entschiedenen Läufe zählen, nicht nur der Vorlauf', () => {
  const text = 'Er ging schnell nach Hause. Sie lachte laut.';
  const aelter = prevRow([F('stil', 'ging schnell', 'eilte'), F('grammatik', 'Hause', 'Haus')], [F('grammatik', 'Hause', 'Haus')]);
  const vorlauf = prevRow([F('stil', 'lachte laut', 'lachte')]);   // ohne Übernahme: nicht entschieden
  const out = markPreviouslyRejected([vorlauf, aelter], [
    F('satzbau', 'ging schnell', 'rannte'),
    F('stil', 'lachte laut', 'kicherte'),
  ], text);
  assert.equal(out[0].abgelehnt, true, 'im älteren Lauf stehen gelassen');
  assert.equal('abgelehnt' in out[1], false, 'Vorlauf ohne Übernahme entscheidet nichts');
});

test('markPreviouslyRejected: ein Befund ohne Vorschlag war nicht ablehnbar', () => {
  const text = 'Er ging schnell nach Hause. Sie lachte laut.';
  const prev = prevRow(
    [F('stil', 'ging schnell'), F('stil', 'lachte laut', 'lachte laut'), F('grammatik', 'Hause', 'Haus')],
    [F('grammatik', 'Hause', 'Haus')],
  );
  const out = markPreviouslyRejected(prev, [F('stil', 'ging schnell'), F('stil', 'lachte laut', 'kicherte')], text);
  assert.equal('abgelehnt' in out[0], false, 'es gab nichts zu übernehmen');
  assert.equal('abgelehnt' in out[1], false, 'Vorschlag gleich der Stelle');
});

test('markPreviouslyRejected: umgeschriebene Stelle ist nicht mehr abgelehnt', () => {
  const prev = prevRow([F('stil', 'ging schnell', 'eilte'), F('grammatik', 'Hause', 'Haus')], [F('grammatik', 'Hause', 'Haus')]);
  const out = markPreviouslyRejected([prev], [F('stil', 'ging schnell', 'eilte')], 'Er ging rasch heim.');
  assert.equal('abgelehnt' in out[0], false);
});

test('markPreviouslyRejected: ohne Übernahme im Vorlauf ist nichts entschieden', () => {
  const prev = prevRow([F('stil', 'ging schnell', 'eilte')]);
  const out = markPreviouslyRejected(prev, [F('stil', 'ging schnell', 'eilte')], 'Er ging schnell.');
  assert.equal('abgelehnt' in out[0], false);
  assert.deepEqual(markPreviouslyRejected(null, [], 'x'), []);
});

test('behoben zählt Vorkommen im Text, nicht nur ob die Stelle irgendwo steht', () => {
  // Vorlauf meldet „sagte er" zweimal; eine Stelle umgeschrieben, eine steht noch
  // und wird erneut gemeldet → eine behoben, nichts „nicht erneut gemeldet".
  const prev = prevRow([F('stil', 'sagte er'), F('stil', 'sagte er')]);
  const p = lektoratProgress(prev, [F('stil', 'sagte er')], 'Er rief laut. Dann sagte er nichts.');
  assert.equal(p.remaining, 1);
  assert.equal(p.fixed, 1);
  assert.equal(p.notReported, 0);
});

test('viaApply als Multimenge: eine Übernahme deckt genau eine behobene Stelle', () => {
  const prev = prevRow([F('fuellwort', 'plötzlich'), F('fuellwort', 'plötzlich')], [F('fuellwort', 'plötzlich')]);
  const p = lektoratProgress(prev, [], 'Er kam.');
  assert.equal(p.fixed, 2);
  assert.equal(p.viaApply, 1);
});

test('früher abgelehnt als Multimenge: eins übernommen, eins stehen gelassen', () => {
  const run = prevRow([F('fuellwort', 'plötzlich', 'auf einmal'), F('fuellwort', 'plötzlich', 'auf einmal')], [F('fuellwort', 'plötzlich', 'auf einmal')]);
  const out = markPreviouslyRejected([run], [F('fuellwort', 'plötzlich', 'auf einmal')], 'Er kam plötzlich.');
  assert.equal(out[0].abgelehnt, true);
});

test('Korrektur ändert nur den Strich: gesetzt zählt als behoben, sonst als nicht gemeldet', async () => {
  const { normalizeMatchText } = await import('../../public/js/utils/text-match.js');
  const prev = prevRow([F('grammatik', 'Olten - Aarau', 'Olten – Aarau')]);
  const done = lektoratProgress(prev, [], 'Die Linie Olten – Aarau fuhr.', normalizeMatchText);
  assert.equal(done.fixed, 1);
  assert.equal(done.notReported, 0);
  const still = lektoratProgress(prev, [], 'Die Linie Olten - Aarau fuhr.', normalizeMatchText);
  assert.equal(still.fixed, 0);
  assert.equal(still.notReported, 1);
});
