// Unit: Eval-Kategorien des Leser-Modells (samples/reader/eval.js): Kontrast-
// fragen auch mit genau zwei Figuren, Warum-Karten per Figuren-ID.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildReaderEvalPrompts } = require('../../routes/jobs/finetune-export/samples/reader/eval.js');

// Fängt die Subjekte je Kategorie ab, statt Eval-Zeilen zu bauen.
function run(ctx) {
  const got = {};
  const quota = (cat, subjects, spec) => { (got[cat] ||= []).push(subjects.map(s => ({ s, row: spec.build(s, 'seen') }))); };
  buildReaderEvalPrompts({ langIsEn: false, opts: {}, displayName: 'Buch', ...ctx }, { quota, inBook: () => false, valUnits: new Set() });
  return got;
}
const fc = (txt) => ({ ziel: [txt], sehnsucht: [], innen: [] });

test('Eval psyche: zwei Figuren ergeben eine Kontrastfrage, drei zwei verschiedene', () => {
  const two = new Map([
    ['1', { X: 'Anna', fc: fc('Anna will endlich Anerkennung im Betrieb finden') }],
    ['2', { X: 'Peter', fc: fc('Peter will seine Familie zusammenhalten um jeden Preis') }],
  ]);
  const pairs2 = run({ psycheFacetsByFig: two }).psyche[1].map(x => x.s);
  assert.deepEqual(pairs2, [['1', '2']]);
  const three = new Map([...two, ['3', { X: 'Lea', fc: fc('Lea will fort aus dem Dorf und neu anfangen') }]]);
  const pairs3 = run({ psycheFacetsByFig: three }).psyche[1].map(x => x.s);
  assert.equal(pairs3.length, 2);
  for (const [a, b] of pairs3) assert.notEqual(a, b);
  assert.notDeepEqual([...pairs3[0]].sort(), [...pairs3[1]].sort());
});

test('Eval why: Warum-Karte findet die Hauptfigur per ID, nicht per Name', () => {
  const figRows = [{ fig_id: 'a', name: 'Hans' }, { fig_id: 'b', name: 'Hans' }];
  const tierByFig = new Map([['a', 'main'], ['b', 'main']]);
  const card = { id: 'evt:3:motive', subject: 'Der Streit', statement: 'Hans will Recht behalten.',
    fields: { figur: 'Hans', figId: 'b', bedeutung: 'Hans will Recht behalten gegenüber allen anderen' } };
  const why = run({ figRows, tierByFig, factCards: [card] }).why[0];
  assert.equal(why.length, 1);
  assert.equal(why[0].s.f.fig_id, 'b');
});
