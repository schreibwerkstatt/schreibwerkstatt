'use strict';
// Unit: Tagebuch-Rückblick Datums-Filter (rueckblick-dates.js, pure).

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseZeitraum, entryDate, matchesZeitraum } = require('../../routes/jobs/rueckblick-dates');

test('parseZeitraum: Monat + Jahr + ungültig', () => {
  assert.deepEqual(parseZeitraum('2024-03'), { year: 2024, month: 3 });
  assert.deepEqual(parseZeitraum('2024'), { year: 2024, month: null });
  assert.equal(parseZeitraum('2024-13'), null, 'Monat > 12 ungültig');
  assert.equal(parseZeitraum('foo'), null);
  assert.equal(parseZeitraum(''), null);
});

test('entryDate: ISO-Tagebuchname → iso/year/month/monthKey', () => {
  assert.deepEqual(entryDate('2024-03-15'), { iso: '2024-03-15', year: 2024, month: 3, monthKey: '2024-03' });
});

test('entryDate: nicht-datierter Name → null', () => {
  assert.equal(entryDate('Über mich'), null);
  assert.equal(entryDate(''), null);
});

test('matchesZeitraum: Monats-Zeitraum trifft nur denselben Monat', () => {
  const z = parseZeitraum('2024-03');
  assert.equal(matchesZeitraum(entryDate('2024-03-04'), z), true);
  assert.equal(matchesZeitraum(entryDate('2024-03-31'), z), true, 'Monatsgrenze inklusive');
  assert.equal(matchesZeitraum(entryDate('2024-04-01'), z), false, 'nächster Monat raus');
  assert.equal(matchesZeitraum(entryDate('2023-03-15'), z), false, 'anderes Jahr raus');
});

test('matchesZeitraum: Jahres-Zeitraum trifft alle Monate des Jahres', () => {
  const z = parseZeitraum('2024');
  assert.equal(matchesZeitraum(entryDate('2024-01-01'), z), true);
  assert.equal(matchesZeitraum(entryDate('2024-12-31'), z), true);
  assert.equal(matchesZeitraum(entryDate('2025-01-01'), z), false);
});

test('matchesZeitraum: null-Eintrag (kein Datum) trifft nie', () => {
  const z = parseZeitraum('2024');
  assert.equal(matchesZeitraum(entryDate('kein datum'), z), false);
  assert.equal(matchesZeitraum(null, z), false);
});

// ── Datumsbereich der Chat-Werkzeuge (zeitraum-Filter) ──────────────────────
const { parseDateRange, entryInRange } = require('../../routes/jobs/rueckblick-dates');

test('parseDateRange: Jahr, Monat, Tag, Bereich, offene Seite', () => {
  assert.deepEqual(parseDateRange('2005'), { from: '2005-01-01', to: '2005-12-31' });
  assert.deepEqual(parseDateRange('2005-03'), { from: '2005-03-01', to: '2005-03-31' });
  assert.deepEqual(parseDateRange('2005-03-14'), { from: '2005-03-14', to: '2005-03-14' });
  assert.deepEqual(parseDateRange('2005-03..2005-06'), { from: '2005-03-01', to: '2005-06-31' });
  assert.deepEqual(parseDateRange('2005..'), { from: '2005-01-01', to: '9999-12-31' });
  assert.deepEqual(parseDateRange('..2005-06'), { from: '0000-01-01', to: '2005-06-31' });
});

test('parseDateRange: ungültig → null', () => {
  for (const s of ['', '..', 'März 2005', '2005-13', '2005-06..2005-03', '2005-02-32', '2005..2006..2007', null]) {
    assert.equal(parseDateRange(s), null, String(s));
  }
});

test('entryInRange: Tag, nur Monat und nur Jahr datierte Einträge', () => {
  const r = parseDateRange('2005-03..2005-04');
  assert.equal(entryInRange(entryDate('2005-03-01'), r), true, 'Bereichsanfang inklusive');
  assert.equal(entryInRange(entryDate('2005-04-30'), r), true, 'Bereichsende inklusive');
  assert.equal(entryInRange(entryDate('2005-05-01'), r), false);
  assert.equal(entryInRange(entryDate('2005-04 Umzug'), r), true, 'Monats-Eintrag im Bereich');
  assert.equal(entryInRange(entryDate('2005 Rückschau'), r), true, 'Jahres-Eintrag überschneidet');
  assert.equal(entryInRange(entryDate('Über mich'), r), false, 'undatiert nie im Bereich');
});
