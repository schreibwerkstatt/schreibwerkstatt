// Unit: Sprechweise der Figuren als Prüfgrundlage für EINEN Abschnitt
// (lib/lektorat-soziolekt.js über lib/lektorat-weltfakten.js) — Lektorat-Typ
// «soziolekt» und Welt-Block des Abschnitts-Chats.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { selectPageWorldFacts, MAX_SOZIOLEKT } = require('../../lib/lektorat-weltfakten');

let id = 0;
const fig = (name, stimme = null, o = {}) => ({ id: ++id, name, kurzname: null, weitere_namen: null, aliases: null, stimme, ...o });
const fakt = (subjekt, text, o = {}) => ({ kategorie: 'soziolekt', subjekt, fakt: text, seite: null, chapter_ids: [], ...o });
const waehle = (o) => selectPageWorldFacts({ facts: [], ...o }).soziolekte;

// Prod-Beleg (29.12.): Robert hat 51 erkennbare Reden und eine gepflegte Sprechweise,
// aber keinen Soziolekt-Fakt — das Lektorat sah für ihn nichts. Abdeckung 66 %.
test('Figur mit Sprechweise, aber ohne Soziolekt-Fakt, liefert die Prüfgrundlage', () => {
  assert.deepEqual(
    waehle({ figuren: [fig('Robert', 'Gewandt und schlagfertig.')], text: '«Hm…», antwortete Robert.' }),
    [{ subjekt: 'Robert', fakt: 'Gewandt und schlagfertig.' }]);
});

test('Sprechweise der Figur geht den Soziolekt-Fakten vor; ohne Sprechweise gelten die Fakten', () => {
  const facts = [fakt('Stefan', 'antwortet einsilbig'), fakt('Stefan', 'sagt «Okay»'), fakt('Hans', 'Managementjargon'), fakt('Hans', 'Kaderrhetorik.')];
  const figuren = [fig('Stefan', 'Schroff.'), fig('Hans', '  ')];
  assert.deepEqual(waehle({ facts, figuren, text: 'Stefan und Hans schwiegen.' }), [
    { subjekt: 'Stefan', fakt: 'Schroff.' },
    { subjekt: 'Hans', fakt: 'Managementjargon. Kaderrhetorik.' },
  ]);
});

test('Paar-Fakt entfällt erst, wenn jede genannte Figur eine Sprechweise hat', () => {
  const facts = [fakt('Stefan, Oliver', 'reden im Dialekt')];
  const text = 'Stefan schwieg.';
  assert.equal(waehle({ facts, figuren: [fig('Stefan', 'Schroff.'), fig('Oliver')], text }).length, 2);
  assert.equal(waehle({ facts, figuren: [fig('Stefan', 'Schroff.'), fig('Oliver', 'Derb.')], text }).length, 1);
});

test('Wer spricht, kommt vor bloss Genannten; der Name IN der Rede zählt nicht als Sprecher', () => {
  const figuren = [fig('Anna', 'A.'), fig('Ben', 'B.'), fig('Clara', 'C.')];
  const text = 'Anna sass am Fenster.\n«Anna, komm!», rief Clara.\n«Gleich», sagte Clara.\n«Nein», brummte Ben.';
  assert.deepEqual(waehle({ figuren, text }).map(s => s.subjekt), ['Clara', 'Ben', 'Anna']);
});

test('Deckel zählt Figuren und lässt die Sprechenden stehen', () => {
  const namen = 'Anton Berta Cäsar Dora Emil Frieda Gustav Heinrich Ida Julius Konrad Ludwig Martha Nora'.split(' ');
  const text = `${namen.join(', ')} waren da.\n«Ja», sagte Nora.`;
  const out = waehle({ figuren: namen.map(n => fig(n, `${n} spricht.`)), text });
  assert.equal(out.length, MAX_SOZIOLEKT);
  assert.equal(out[0].subjekt, 'Nora');
});

test('Kurzname, weitere Namen, Alias und Vorname treffen; ein geteilter Familienname nicht', () => {
  const figuren = [
    fig('Robert Meier', 'R.', { kurzname: 'Röbi' }), fig('Susanne Meier', 'S.', { weitere_namen: '["Sanni"]' }),
    fig('Karl Frei', 'K.', { aliases: '["Kari"]' }),
  ];
  const namen = (text) => waehle({ figuren, text }).map(s => s.subjekt);
  assert.deepEqual(namen('Röbi lachte.'), ['Robert Meier']);
  assert.deepEqual(namen('Sanni lachte.'), ['Susanne Meier']);
  assert.deepEqual(namen('Karis Hut fiel.'), ['Karl Frei']);
  assert.deepEqual(namen('Robert lachte.'), ['Robert Meier']);
  assert.deepEqual(namen('Bei Meier brannte Licht.'), []);
});

test('Figur nicht im Text, oder nur als Teil eines Worts: keine Prüfgrundlage', () => {
  assert.deepEqual(waehle({ figuren: [fig('Ben', 'B.')], text: 'Wir haben gelebt.' }), []);
});

test('Überlange Sprechweise wird gekürzt', () => {
  const [s] = waehle({ figuren: [fig('Ben', 'wort '.repeat(800))], text: 'Ben ging.' });
  assert.ok(s.fakt.length <= 600);
});

// Prod-Beleg (29.12.): «Die beiden Jungs aus Olten» traf über «Olten» in 47 von 74
// Abschnitten und belegte einen Platz im Deckel.
test('Beschreibung statt Name trifft nur als Ganzes; Adelspartikel machen keine Beschreibung', () => {
  const figuren = [
    fig('Die beiden Jungs aus Olten', 'Szenejargon.'), fig('Polizist der Stadtpolizei', 'Amtlich.'),
    fig('Walther von der Heide', 'W.'), fig('Karl de Vries', 'K.'),
  ];
  const namen = (text) => waehle({ figuren, text }).map(s => s.subjekt);
  assert.deepEqual(namen('In Olten wartete die Stadtpolizei.'), []);
  assert.deepEqual(namen('Die beiden Jungs aus Olten lachten.'), ['Die beiden Jungs aus Olten']);
  assert.deepEqual(namen('Walther und Vries schwiegen.'), ['Walther von der Heide', 'Karl de Vries']);
});

test('Rufname einer Figur ohne Eigennamen trifft im Fliesstext nicht', () => {
  const figuren = [fig('Kellnerin im Rumpel', 'Breiter Dialekt.', { kurzname: 'Kellnerin', namenlos: 1 })];
  assert.deepEqual(waehle({ figuren, text: 'Eine Kellnerin im Chöbu nickte.' }), []);
  assert.equal(waehle({ figuren, text: 'Die Kellnerin im Rumpel nickte.' }).length, 1);
});

test('Familienname in Schreibvariante ß/ss ist geteilt und nennt keine der beiden Figuren', () => {
  const figuren = [fig('Anna Strauss', 'spricht leise'), fig('Hans Strauß', 'spricht laut')];
  assert.deepEqual(waehle({ figuren, text: 'Strauss kam herein.' }), []);
});

test('Name in der anderen Schreibung (ß/ss) trifft die Figur im Text', () => {
  for (const [name, text] of [['Strauß', 'Strauss nickte.'], ['Strauss', 'Strauß nickte.']]) {
    assert.equal(waehle({ figuren: [fig(name, 'knapp')], text }).length, 1, name);
  }
});
