// Mehrdeutige Fundstellen mit bekannter Stelle werden verankert statt markiert
// (lib/lektorat-anchor.js#anchorAmbiguous): im Lauf in Stücken weiss der Merge, in
// welchem Stück ein Befund steht (mergePasses → `_stelle`). Steht `original` im
// ganzen Abschnitt mehrfach, wird es — samt `korrektur` — um Nachbarwörter
// verlängert, bis es eindeutig ist. Prod-Beleg (page_checks seit 2026-10-01):
// 6 von 6 mehrdeutigen harten Befunden nie übernommen, 4 Fehler stehen noch im
// Text («zeit» trifft «gleichzeitig», «auf die  Couch» mit Doppel-Leerzeichen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { countInText } from '../../public/js/utils/text-match.js';

const require = createRequire(import.meta.url);
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('lektorat-anchor');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
require('../../db/migrations');
const { anchorAmbiguous } = require('../../lib/lektorat-anchor.js');
const { mergePasses } = require('../../lib/lektorat-consolidate.js');
const { postProcessFehler } = require('../../routes/jobs/lektorat-page.js');

const ZEIT = 'Ich frage, ob sie zeit haben. Er lacht gleichzeitig.\n\nDas vorzeitige Ende kam.';
const COUCH = 'Ich lege mich auf die Couch.\n\nEr trägt sie wieder auf die  Couch, während er lacht.\n\nIch lege mich wieder auf die Couch.';

test('Teilstring-Treffer: «zeit» wird um ein Nachbarwort verlängert, Korrektur gleich mit', () => {
  const start = ZEIT.indexOf('zeit');
  const [f] = anchorAmbiguous([{ typ: 'rechtschreibung', original: 'zeit', korrektur: 'Zeit', _stelle: start }], ZEIT, countInText);
  assert.equal(countInText(ZEIT, f.original), 1, `eindeutig: ${f.original}`);
  assert.ok(f.original.includes('zeit') && f.original.length > 4);
  assert.equal(f.korrektur, f.original.replace('zeit', 'Zeit'));
  assert.equal('_stelle' in f, false, 'Hilfsfeld fällt weg');
  assert.equal('mehrdeutig' in f, false);
});

test('Doppel-Leerzeichen: Normalform zählt die korrekten Stellen mit, Verlängerung macht es eindeutig', () => {
  const start = COUCH.indexOf('auf die  Couch');
  const [f] = anchorAmbiguous([{ typ: 'rechtschreibung', original: 'auf die  Couch', korrektur: 'auf die Couch', _stelle: start }], COUCH, countInText);
  assert.equal(countInText(COUCH, f.original), 1, `eindeutig: ${f.original}`);
  assert.ok(COUCH.includes(f.original), 'zeichengenau aus dem Text');
  assert.equal(f.korrektur, f.original.replace('auf die  Couch', 'auf die Couch'));
});

test('Verlängerung überschreitet keinen Zeilenumbruch — sonst bleibt der Befund unverändert', () => {
  const text = 'dass\n\nEr sagte, dass er kommt.\n\ndass';
  const start = 0;
  const [f] = anchorAmbiguous([{ typ: 'grammatik', original: 'dass', korrektur: 'das', _stelle: start }], text, countInText);
  assert.equal(f.original, 'dass');
  assert.equal(f.korrektur, 'das');
  assert.equal('_stelle' in f, false);
});

test('ohne `_stelle` oder mit veralteter Stelle: unverändert (Markierung macht markAmbiguous)', () => {
  const out = anchorAmbiguous([
    { typ: 'rechtschreibung', original: 'zeit', korrektur: 'Zeit' },
    { typ: 'rechtschreibung', original: 'zeit', korrektur: 'Zeit', _stelle: 3 },
  ], ZEIT, countInText);
  assert.deepEqual(out.map(f => f.original), ['zeit', 'zeit']);
  assert.equal('_stelle' in out[1], false);
});

test('eindeutiges original bleibt wie es ist', () => {
  const start = ZEIT.indexOf('ob sie zeit');
  const [f] = anchorAmbiguous([{ typ: 'grammatik', original: 'ob sie zeit', korrektur: 'ob sie Zeit', _stelle: start }], ZEIT, countInText);
  assert.equal(f.original, 'ob sie zeit');
});

test('mergePasses in Stücken: `_stelle` nur, wenn original im eigenen Stück genau einmal steht', () => {
  const text = 'Er kam spät. Es war zeit.\n\nSie ging gleichzeitig. Es war zeit zu gehen, zeit.';
  const s2 = text.indexOf('Sie ging');
  const out = mergePasses([
    [{ typ: 'rechtschreibung', original: 'zeit', korrektur: 'Zeit' }],
    [{ typ: 'rechtschreibung', original: 'zeit zu gehen', korrektur: 'Zeit zu gehen' }],
  ], text, [0, s2]);
  const a = out.find(f => f.original === 'zeit');
  const b = out.find(f => f.original === 'zeit zu gehen');
  assert.equal(a._stelle, text.indexOf('zeit'), 'im ersten Stück eindeutig');
  assert.equal(b._stelle, text.indexOf('zeit zu gehen'));
  // «zeit» im zweiten Stück zweimal (plus «gleichzeitig») → Stelle unbekannt
  const out2 = mergePasses([[], [{ typ: 'rechtschreibung', original: 'zeit.', korrektur: 'Zeit.' }]], text, [0, s2]);
  assert.equal('_stelle' in out2[0], true);
  const out3 = mergePasses([[], [{ typ: 'rechtschreibung', original: 'zeit', korrektur: 'Zeit' }]], text, [0, s2]);
  assert.equal('_stelle' in out3[0], false, 'im eigenen Stück mehrfach');
});

test('mergePasses ohne Stücke setzt keine Stelle (das Modell sah den ganzen Text)', () => {
  const out = mergePasses([[{ typ: 'rechtschreibung', original: 'zeit', korrektur: 'Zeit' }]], ZEIT);
  assert.equal('_stelle' in out[0], false);
});

test('postProcessFehler: verankert mit Stelle, markiert ohne, Hilfsfeld nie im Ergebnis', () => {
  const start = ZEIT.indexOf('zeit');
  const { fehler } = postProcessFehler([
    { typ: 'rechtschreibung', original: 'zeit', korrektur: 'Zeit', erklaerung: 'Substantiv gross.', _stelle: start },
    { typ: 'rechtschreibung', original: 'zeitig', korrektur: 'Zeitig', erklaerung: 'x' },
  ], { text: ZEIT + ' Und zeitig.', locale: 'de-CH', validTypen: new Set(['rechtschreibung']), neighbour: null, countInText });
  const verankert = fehler.find(f => f.korrektur.includes('Zeit') && !f.korrektur.startsWith('Zeitig'));
  assert.ok(verankert && verankert.original !== 'zeit', 'verlängert');
  assert.equal('mehrdeutig' in verankert, false);
  const markiert = fehler.find(f => f.original === 'zeitig');
  assert.equal(markiert.mehrdeutig, true);
  assert.ok(fehler.every(f => !('_stelle' in f)));
});
