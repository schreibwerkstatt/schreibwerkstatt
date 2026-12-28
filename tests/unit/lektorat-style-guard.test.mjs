// Stil-Schutz des Lektorats, deterministischer Teil (lib/lektorat-style-guard.js):
// erledigte Stil-Stellen werden nicht erneut gemeldet — stehen gelassene, vom
// Lektorat selbst formulierte und im Stilprofil festgehaltene. Echte Fehler bleiben.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { dropSettledStyle } = require('../../lib/lektorat-style-guard.js');
const { anchorAmbiguous } = require('../../lib/lektorat-anchor.js');
const { postProcessFehler } = require('../../routes/jobs/lektorat-page.js');
const { STYLISTIC_TYPEN } = require('../../routes/jobs/lektorat-filter.js');
const { countInText, normalizeMatchText } = await import('../../public/js/utils/text-match.js');
const { appendEigenheit } = await import('../../public/js/book/stil-eigenheiten.js');

const F = (typ, original, korrektur = 'x') => ({ typ, original, korrektur, erklaerung: 'e' });
const run = (fehler, applied) => ({ errors_json: JSON.stringify(fehler), applied_errors_json: JSON.stringify(applied) });
const drop = (fehler, text, opts = {}) => dropSettledStyle(fehler, {
  text, isStyle: (t) => STYLISTIC_TYPEN.has(t), norm: normalizeMatchText, ...opts,
});
const orig = (r) => r.fehler.map(f => f.original);

const LANG = 'Er wähnte sich ungestört in der Kammer.';
const TEXT = `${LANG} Der Mann schwieg beharrlich weiter. Sie ging in den wald.`;

test('stehen gelassene Stil-Stelle entfällt, der Tippfehler bleibt', () => {
  const prev = [run([F('stil', LANG), F('stil', 'weg')], [F('stil', 'weg', 'fort')])];
  const r = drop([F('satzbau', LANG), F('rechtschreibung', 'wald', 'Wald')], TEXT, { prevRuns: prev });
  assert.deepEqual(orig(r), ['wald']);
  assert.deepEqual(r.dropped.map(f => f.original), [LANG]);
});

test('Lauf ohne übernommenen Stil-Befund ist kein Entscheid über den Stil', () => {
  const prev = [run([F('stil', LANG), F('grammatik', 'weg')], [F('grammatik', 'weg', 'fort')])];
  assert.deepEqual(orig(drop([F('stil', LANG)], TEXT, { prevRuns: prev })), [LANG]);
});

test('harter Befund an einer stehen gelassenen Stelle bleibt', () => {
  const prev = [run([F('stil', LANG), F('stil', 'weg')], [F('stil', 'weg', 'fort')])];
  assert.equal(drop([F('grammatik', LANG)], TEXT, { prevRuns: prev }).fehler.length, 1);
  assert.equal(drop([F('tempuswechsel', LANG)], TEXT, { prevRuns: prev }).fehler.length, 1);
});

test('vom Lektorat selbst formulierte Stelle wird nicht weitergeschliffen', () => {
  const satz = 'Der Mann schwieg beharrlich weiter.';
  const prev = [run([F('stil', 'Der Mann sagte nichts.', satz)], [F('stil', 'Der Mann sagte nichts.', satz)])];
  assert.deepEqual(orig(drop([F('stil', satz)], TEXT, { prevRuns: prev })), []);
  assert.deepEqual(orig(drop([F('fuellwort', 'schwieg beharrlich')], TEXT, { prevRuns: prev })), [], 'Teil der Korrektur');
  // Ein kleiner Ersatz macht nicht den ganzen Satz zur Lektorats-Formulierung.
  const klein = [run([F('stil', 'still', 'beharrlich')], [F('stil', 'still', 'beharrlich')])];
  assert.deepEqual(orig(drop([F('stil', satz)], TEXT, { prevRuns: klein })), [satz]);
  // Eine Grammatik-Korrektur hat den Stil des Satzes nicht beurteilt.
  const gram = [run([F('grammatik', 'x', satz)], [F('grammatik', 'x', satz)])];
  assert.deepEqual(orig(drop([F('stil', satz)], TEXT, { prevRuns: gram })), [satz]);
});

test('im Stilprofil festgehaltene Stelle entfällt, auch mit anderen Anführungszeichen', () => {
  const satz = '„Nun denn“, sprach er folglich.';
  const profil = appendEigenheit('Lange Sätze.', { label: 'Stil', original: satz, erklaerung: 'gestelzt' });
  const text = 'Vorher. «Nun denn», sprach er folglich. Nachher.';
  assert.deepEqual(orig(drop([F('stil', '«Nun denn», sprach er folglich.')], text, { stilprofil: profil })), []);
  assert.equal(drop([F('stil', 'Vorher.')], text, { stilprofil: profil }).fehler.length, 1);
});

test('Nachbearbeitung wendet den Schutz an, bevor die Obergrenze Plätze vergibt', () => {
  const satz = (i) => `Satz Nummer ${i} steht hier.`;
  const text = Array.from({ length: 12 }, (_, i) => satz(i)).join(' ');
  const alle = Array.from({ length: 12 }, (_, i) => F('stil', satz(i), `Neu ${i}.`));
  const prev = [run([alle[0], F('stil', 'weg')], [F('stil', 'weg', 'fort')])];
  const out = postProcessFehler(alle, {
    text, locale: 'de-CH', validTypen: new Set(['stil']), neighbour: { text, excerpts: [] },
    countInText, normText: normalizeMatchText, prevRuns: prev,
  });
  assert.equal(out.settled.length, 1);
  assert.equal(out.fehler.length, 10);
  assert.ok(!out.fehler.some(f => f.original === satz(0)));
});

test('Wort aus einer übernommenen Korrektur gilt nur an deren Stelle als entschieden', () => {
  const satz = 'Er ging wieder langsam über die Brücke nach Hause.';
  const prev = [run([F('stil', 'Er lief.', satz)], [F('stil', 'Er lief.', satz)])];
  const text = `${satz} Am Abend kam sie wieder. Der Rücken schmerzte.`;
  // Mehrdeutig: welche Stelle gemeint ist, ist offen — melden.
  assert.deepEqual(orig(drop([F('wiederholung', 'wieder')], text, { prevRuns: prev })), ['wieder']);
  // Verankert ausserhalb bzw. innerhalb der Korrektur.
  const aussen = { ...F('wiederholung', 'wieder'), _stelle: text.lastIndexOf('wieder') };
  assert.equal(drop([aussen], text, { prevRuns: prev }).dropped.length, 0);
  const innen = { ...F('wiederholung', 'wieder'), _stelle: text.indexOf('wieder') };
  assert.equal(drop([innen], text, { prevRuns: prev }).dropped.length, 1);
  // Beide Vorkommen in der Korrektur: egal welches gemeint ist, entschieden.
  const doppelt = 'Er ging wieder und wieder nach Hause.';
  const prev2 = [run([F('stil', 'Er lief.', doppelt)], [F('stil', 'Er lief.', doppelt)])];
  assert.equal(drop([F('wiederholung', 'wieder')], doppelt, { prevRuns: prev2 }).dropped.length, 1);
});

test('verankert gespeicherte Stelle wird am kurzen Zitat des nächsten Laufs wiedererkannt', () => {
  const text = 'Er war sehr müde heute.\n\nSie war sehr müde gestern.';
  const kurz = { ...F('stil', 'sehr müde', 'erschöpft'), _stelle: text.lastIndexOf('sehr müde') };
  const [gespeichert] = anchorAmbiguous([kurz], text, countInText);
  assert.notEqual(gespeichert.original, 'sehr müde');
  const prev = [run([gespeichert, F('stil', 'weg')], [F('stil', 'weg', 'fort')])];
  assert.equal(drop([kurz], text, { prevRuns: prev, countInText }).dropped.length, 1, 'stehen gelassen');
  const profil = appendEigenheit('', { label: 'Stil', original: gespeichert.original, erklaerung: '' });
  assert.equal(drop([kurz], text, { stilprofil: profil, countInText }).dropped.length, 1, 'mein Stil');
  const andere = { ...kurz, _stelle: text.indexOf('sehr müde') };
  assert.equal(drop([andere], text, { prevRuns: prev, stilprofil: profil, countInText }).dropped.length, 0, 'andere Stelle');
});

test('Befund ohne Korrekturvorschlag gilt nicht als stehen gelassen', () => {
  const prev = [run([F('show_vs_tell', LANG, ''), F('stil', 'weg')], [F('stil', 'weg', 'fort')])];
  assert.deepEqual(orig(drop([F('show_vs_tell', LANG, '')], TEXT, { prevRuns: prev })), [LANG]);
});
