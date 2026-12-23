// Erscheinungsdatum (public/js/sources/issued-date.js): erwartete Lesart je
// Schreibweise. Der Server laedt dieselbe Datei (lib/issued-date.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as esm from '../../public/js/sources/issued-date.js';

const CASES = {
  '': null, '  ': null, 'x': null, 'o. J.': null,
  '2024': '2024', '2024-03': '2024-03', '2024-3-5': '2024-03-05', '2024-03-12': '2024-03-12',
  '2024/03/12/': '2024-03-12', '2024/03//': '2024-03', '2024///': '2024',
  '2015-05-27T00:00:00Z': '2015-05-27',
  '12.3.2024': '2024-03-12', '12. 3. 2024': '2024-03-12', '29.2.2024': '2024-02-29',
  '31.2.2024': null, '29.2.2023': null, '2024-13': null, '0999': null,
  '12. März 2024': '2024-03-12', '12. Maerz 2024': '2024-03-12', '1. Dez. 2020': '2020-12-01',
  '12 March 2024': '2024-03-12', 'March 12, 2024': '2024-03-12', 'Sept. 3, 2021': '2021-09-03',
  'März 2024': '2024-03', 'May 1999': '1999-05', 'Blau 2024': null,
};

test('parseIssuedDate: erwartete Werte', () => {
  for (const [input, want] of Object.entries(CASES)) {
    assert.equal(esm.parseIssuedDate(input), want, `ESM ${JSON.stringify(input)}`);
  }
});

test('issuedParts: Teile der ISO-partiellen Form', () => {
  assert.deepEqual(esm.issuedParts('2024'), { year: '2024', month: null, day: null });
  assert.deepEqual(esm.issuedParts('2024-03'), { year: '2024', month: 3, day: null });
  assert.deepEqual(esm.issuedParts('2024-03-12'), { year: '2024', month: 3, day: 12 });
  assert.equal(esm.issuedParts('x'), null);
});

test('parseIssuedDate: zerlegter Umlaut (NFD), Punkt am Ende, Uhrzeit nach Leerzeichen', () => {
  assert.equal(esm.parseIssuedDate('12. Ma\u0308rz 2024'), '2024-03-12');
  assert.equal(esm.parseIssuedDate('Ma\u0308rz 2024'), '2024-03');
  assert.equal(esm.parseIssuedDate('12.03.2024.'), '2024-03-12');
  assert.equal(esm.parseIssuedDate('2024-03-12 10:15'), '2024-03-12');
  assert.equal(esm.parseIssuedDate('2024-03-12 10:15:30'), '2024-03-12');
});
