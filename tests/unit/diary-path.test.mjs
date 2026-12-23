// Pfad- und Datums-Helfer des Ordner-Imports (lib/import-parsers/diary-path.js).
// Lauf: `node --test tests/unit/diary-path.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseDiaryPath, dateFromMtime, spreadSample, monthFromChapterName } = require('../../lib/import-parsers/diary-path');

test('parseDiaryPath: Jahr/Monat/Datei und Jahr/Datei', () => {
  assert.deepEqual(parseDiaryPath('Tagebuch/2020/März/05.docx'),
    { year: 2020, monthRaw: 'März', month: 3, file: '05.docx', fullPath: '2020/März/05.docx' });
  assert.deepEqual(parseDiaryPath('2021/2021-05-06.docx'),
    { year: 2021, monthRaw: null, month: null, file: '2021-05-06.docx', fullPath: '2021/2021-05-06.docx' });
});

test('parseDiaryPath: kein plausibles Jahr, Ressourcen-Forks, nackte Datei', () => {
  assert.equal(parseDiaryPath('0001/Jan/x.docx'), null);
  assert.equal(parseDiaryPath('9999/x.docx'), null);
  assert.equal(parseDiaryPath('__MACOSX/2020/Jan/x.docx'), null);
  assert.equal(parseDiaryPath('2020/Jan/._x.docx'), null);
  assert.equal(parseDiaryPath('x.docx'), null);
  // Jahresordner ist der erste plausible, nicht der Dateiname
  assert.equal(parseDiaryPath('Archiv/1234/2020/x.docx').year, 2020);
});

test('dateFromMtime: Pfad-Monat bekannt → Jahr UND Monat müssen passen', () => {
  const d = (y, m, day) => new Date(Date.UTC(y, m - 1, day, 12));
  assert.equal(dateFromMtime(d(2020, 4, 12), 2020, 4), '2020-04-12');
  // im Juli bearbeitet, Ordner April: Tag sagt nichts über den Eintrag
  assert.equal(dateFromMtime(d(2020, 7, 31), 2020, 4), null);
  assert.equal(dateFromMtime(d(2024, 4, 12), 2020, 4), null);
});

test('dateFromMtime: Pfad-Monat fehlt → Monat+Tag aus mtime, Jahr aus Pfad, nur echte Tage', () => {
  const d = (y, m, day) => new Date(Date.UTC(y, m - 1, day, 12));
  assert.equal(dateFromMtime(d(2024, 11, 7), 2020, null), '2020-11-07');
  assert.equal(dateFromMtime(d(2024, 2, 29), 2023, null), null);
  assert.equal(dateFromMtime(d(1980, 1, 1), 2020, null), null);
  assert.equal(dateFromMtime(undefined, 2020, null), null);
});

test('spreadSample: über das ganze Archiv verteilt', () => {
  const list = Array.from({ length: 100 }, (_, i) => ({ fullPath: `2020/${String(i).padStart(3, '0')}.docx` }));
  const s = spreadSample(list, 10);
  assert.equal(s.length, 10);
  assert.equal(s[0].fullPath, '2020/000.docx');
  assert.equal(s[9].fullPath, '2020/090.docx');
  assert.equal(spreadSample(list.slice(0, 3), 10).length, 3);
});

test('monthFromChapterName: Jahr muss zum Eltern-Kapitel passen', () => {
  assert.equal(monthFromChapterName('2020 März', 2020), 3);
  assert.equal(monthFromChapterName('März', 2020), 3);
  assert.equal(monthFromChapterName('2019 März', 2020), null);
});
