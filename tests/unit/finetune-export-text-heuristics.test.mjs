// Unit: Finetune-Export — Heuristiken in lib/text.js und lib/names.js:
// Zitat-Paarung bei kurzen Zitaten, geteilte Rede, Satzenden nach
// typografischen Anführungszeichen, mehrdeutige Abkürzungen, Zahlen vor
// Satzende, Sprecher bei Pronomen-Begleitsatz und Hash-Auflösung.
//
// Jede dieser Stellen erzeugt still falsche Samples: Erzähltext als Zitat,
// ein Satzfragment als Dialogzeile, Prompt/Completion mitten im Satz geteilt
// oder ein Zitat der falschen Figur zugeordnet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { extractDialogs, splitSentences, splitAtSentence } = require('../../routes/jobs/finetune-export/lib/text.js');
const { findSpeaker, hashSplit } = require('../../routes/jobs/finetune-export/lib/names.js');

test('extractDialogs: kurzes Zitat paart nicht Schluss- mit nächstem Öffnungszeichen', () => {
  const cases = [
    ['Anna sah ihn an. »Ja.« Sie nickte und ging dann langsam zur Tür. »Gut, dann komm eben mit.«', ['Gut, dann komm eben mit.']],
    ['Er sagte "Hallo" und ging. Dann rief sie "Warte doch, ich komme mit dir!"', ['Warte doch, ich komme mit dir!']],
    ['«Nein.» Er drehte sich um und verliess das Zimmer. «Dann eben nicht, du Sturkopf.»', ['Dann eben nicht, du Sturkopf.']],
  ];
  for (const [text, want] of cases) {
    assert.deepEqual(extractDialogs(text).map(d => d.quote), want, text);
  }
});

test('extractDialogs: geteilte Rede wird zu einem Zitat zusammengefügt', () => {
  const text = '„Ich komme gleich wieder“, sagte er, „aber erst morgen früh.“ Dann ging er.';
  const dl = extractDialogs(text);
  assert.equal(dl.length, 1, JSON.stringify(dl));
  assert.equal(dl[0].quote, 'Ich komme gleich wieder, aber erst morgen früh.');
  assert.equal(dl[0].start, 0);
  assert.equal(dl[0].end, text.indexOf('“ Dann') + 1);
  // Kleingeschriebene Fortsetzung ohne Begleitsatz-Muster: kein eigenes Zitat.
  const odd = '»Wir gehen jetzt los.« Er zögerte lange. »und nimm den Schirm mit, bitte.«';
  assert.deepEqual(extractDialogs(odd).map(d => d.quote), ['Wir gehen jetzt los.']);
});

test('Satzenden: nach “ ‘ ‚ wird geteilt', () => {
  assert.deepEqual(splitSentences('„Komm sofort her!“ Er ging.'), ['„Komm sofort her!“', 'Er ging.']);
  assert.deepEqual(splitSentences('‚Komm sofort her!‘ Er ging.'), ['‚Komm sofort her!‘', 'Er ging.']);
  assert.deepEqual(splitAtSentence('„Komm sofort her, sofort!“ Er ging ganz langsam.', 0.5),
    ['„Komm sofort her, sofort!“', 'Er ging ganz langsam.']);
  // Folgesatz beginnt mit typografischem Öffnungszeichen.
  assert.deepEqual(splitAtSentence('Er sah sie lange an. “Come here now,” she said.', 0.5),
    ['Er sah sie lange an.', '“Come here now,” she said.']);
});

test('splitAtSentence ohne Satzgrenze: Schnitt an der Wortgrenze, wörtliche Teile', () => {
  const text = 'aaaa bbbb cccc dddd eeee ffff gggg';
  const [a, b] = splitAtSentence(text, 0.5);
  assert.equal(a, 'aaaa bbbb cccc');
  assert.equal(b, 'dddd eeee ffff gggg');
  assert.ok(text.startsWith(a) && text.endsWith(b));
});

test('Abkürzungen: mehrdeutige Wörter/Namen sind vor Grossbuchstaben Satzende', () => {
  assert.deepEqual(splitSentences('Er sprach mit Max. Dann ging er.'), ['Er sprach mit Max.', 'Dann ging er.']);
  assert.deepEqual(splitSentences('Das war die Art. Sie mochte es.'), ['Das war die Art.', 'Sie mochte es.']);
  assert.deepEqual(splitSentences('He talked to Ed. Then he left.'), ['He talked to Ed.', 'Then he left.']);
  assert.deepEqual(splitSentences('Ich weiss dies. Du nicht.'), ['Ich weiss dies.', 'Du nicht.']);
  // Als Abkürzung vor Kleinbuchstabe oder Ziffer weiterhin kein Satzende.
  assert.deepEqual(splitSentences('Es passen max. 5 Leute hinein. Gut so.'), ['Es passen max. 5 Leute hinein.', 'Gut so.']);
  assert.deepEqual(splitSentences('Nach 5 Min. war alles vorbei.'), ['Nach 5 Min. war alles vorbei.']);
  assert.deepEqual(splitSentences('Siehe Art. 3 der Verfassung.'), ['Siehe Art. 3 der Verfassung.']);
  // Eindeutige Abkürzungen bleiben es auch vor Grossbuchstaben.
  assert.deepEqual(splitSentences('Er traf Dr. Huber in St. Gallen.'), ['Er traf Dr. Huber in St. Gallen.']);
});

test('Zahlen: vor Grossbuchstabe ohne Monat/Artikel Satzende, sonst Ordnungszahl', () => {
  assert.deepEqual(splitSentences('Sie war damals 17. Dann zog sie weg.'), ['Sie war damals 17.', 'Dann zog sie weg.']);
  assert.deepEqual(splitSentences('Er kam am 17. März zurück.'), ['Er kam am 17. März zurück.']);
  assert.deepEqual(splitSentences('Bis zum 3. Mal ging es gut.'), ['Bis zum 3. Mal ging es gut.']);
  assert.deepEqual(splitSentences('Seit 17. Mai war es still.'), ['Seit 17. Mai war es still.']);
  assert.deepEqual(splitSentences('Sie hatten beide die 1. Klasse besucht. Er kam 1999. Dann ging er.'),
    ['Sie hatten beide die 1. Klasse besucht.', 'Er kam 1999.', 'Dann ging er.']);
});

test('findSpeaker: Pronomen-Begleitsatz direkt am Zitat → kein Sprecher', () => {
  const t1 = 'Ich sah Anna lange an. «Ich weiss wirklich nicht, was ich sagen soll», sagte ich leise.';
  assert.equal(findSpeaker(t1, t1.indexOf('«'), t1.indexOf('»') + 1, ['Anna']), null);
  const t2 = 'Anna stand am Fenster. «Kommst du heute noch mit zu mir?», fragte er.';
  assert.equal(findSpeaker(t2, t2.indexOf('«'), t2.indexOf('»') + 1, ['Anna']), null);
  const t3 = 'Anna stood by the window. "I really do not know what to say," he said.';
  assert.equal(findSpeaker(t3, t3.indexOf('"'), t3.lastIndexOf('"') + 1, ['Anna']), null);
  const t4 = 'Ben sah Anna an. Er sagte: «Ich bleibe heute Abend lieber hier.»';
  assert.equal(findSpeaker(t4, t4.indexOf('«'), t4.indexOf('»') + 1, ['Anna', 'Ben']), null);
  // Name am Redeverb bleibt eindeutig.
  const t5 = 'Ich sah Anna lange an. «Ich weiss wirklich nicht, was ich sagen soll», sagte Anna leise.';
  assert.equal(findSpeaker(t5, t5.indexOf('«'), t5.indexOf('»') + 1, ['Anna']), 'Anna');
  // «sagte Erika» ist kein Pronomen «er».
  const t6 = '«Ich weiss wirklich nicht, was ich sagen soll», sagte Erika leise.';
  assert.equal(findSpeaker(t6, 0, t6.indexOf('»') + 1, ['Erika']), 'Erika');
});

test('findSpeaker: Namen in anderen Zitaten (Anrede) zählen nicht', () => {
  const t = '«Anna, komm sofort her zu mir!» Lange Stille. «Ich habe es dir doch schon gesagt.»';
  const s = t.lastIndexOf('«');
  assert.equal(findSpeaker(t, s, t.length, ['Anna']), null);
  // Zwei Namen, einer nur in der Anrede: der andere ist eindeutig.
  const t2 = '«Ben, hör mir jetzt endlich zu!» Anna schüttelte den Kopf. «Ich gehe nicht mit dir.»';
  const s2 = t2.lastIndexOf('«');
  assert.equal(findSpeaker(t2, s2, t2.length, ['Anna', 'Ben']), 'Anna');
});

test('findSpeaker: geteilte Rede — Begleitsatz zwischen den Teilen zählt', () => {
  const text = 'Anna und Ben standen am Tor. „Ich komme gleich wieder“, sagte Ben, „aber erst morgen früh.“';
  const [d] = extractDialogs(text);
  assert.equal(findSpeaker(text, d.start, d.end, ['Anna', 'Ben']), 'Ben');
});

test('hashSplit: 32 Bit Auflösung, Wertebereich [0, 1)', () => {
  const seen = new Set();
  for (let i = 0; i < 30000; i++) {
    const v = hashSplit('id' + i, 7);
    assert.ok(v >= 0 && v < 1);
    seen.add(v);
  }
  assert.ok(seen.size > 29990, `nur ${seen.size} verschiedene Werte`);
});
