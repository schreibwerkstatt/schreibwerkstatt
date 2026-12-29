'use strict';
// Unit: Phase 2 der Komplettanalyse meldet jede Beziehung, die beim Zusammenführen
// verloren geht (docs/komplett.md «Nicht gespeicherte Beziehungen»). Was bleibt, ändert
// sich dadurch nicht. Die Log-Zeilen selbst: tests/integration/komplett-beziehungen-log.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  preMergeChapterFiguren, mergeDuplicateFiguren, dropCopiedRelations, weggelasseneBeziehungen,
} = require('../../routes/jobs/komplett/figuren-merge');

const bz = (figur_id, name, typ, o = {}) => ({ figur_id, name, typ, ...o });

test('Vorab-Merge der Kapitel: anderer Typ zum selben Ziel, Ziel ohne Namen', () => {
  const { chapterFiguren, abgelehnteBeziehungen } = preMergeChapterFiguren([
    { kapitel: 'K1', figuren: [{ id: 'fig_1', name: 'Anna', beziehungen: [bz('fig_2', 'Bert', 'freund')] }] },
    { kapitel: 'K2', figuren: [{ id: 'fig_7', name: 'Anna', beziehungen: [
      bz('fig_2', 'Bert', 'freund'), bz('fig_3', 'Bert', 'feind'), bz('fig_4', 'Clara', 'kollege'), bz('fig_9', undefined, 'mentor'),
    ] }] },
  ]);
  assert.deepEqual(chapterFiguren[0].figuren[0].beziehungen.map(b => `${b.name}:${b.typ}`), ['Bert:freund', 'Clara:kollege']);
  assert.deepEqual(abgelehnteBeziehungen, [
    { von: 'Anna', zu: 'Bert', typ: 'feind', grund: 'Paar schon verbunden: freund' },
    { von: 'Anna', zu: undefined, typ: 'mentor', grund: 'Ziel ohne Namen' },
  ]);
});

test('Merge der fertigen Liste: zwei Einträge derselben Figur, Beziehung untereinander', () => {
  const { figuren, abgelehnteBeziehungen } = mergeDuplicateFiguren([
    { id: 'fig_1', name: 'Anna', beschreibung: 'Die Ältere der beiden.', beziehungen: [bz('fig_3', 'Bert', 'freund')] },
    { id: 'fig_2', name: 'Anna', beziehungen: [bz('fig_3', 'Bert', 'feind'), bz('fig_1', 'Anna', 'verwandt'), bz('fig_4', 'Clara', 'kollege')] },
    { id: 'fig_3', name: 'Bert', beziehungen: [bz('fig_2', 'Anna', 'freund'), bz('fig_1', 'Anna', 'freund')] },
    { id: 'fig_4', name: 'Clara', beziehungen: [bz('fig_99', 'Niemand', 'freund')] },
  ]);
  assert.deepEqual(figuren.map(f => `${f.name}: ${f.beziehungen.map(b => `${b.figur_id} ${b.typ}`).join(', ')}`),
    ['Anna: fig_3 freund, fig_4 kollege', 'Bert: fig_1 freund', 'Clara: ']);
  assert.deepEqual(abgelehnteBeziehungen, [
    { von: 'Anna', zu: 'Bert', typ: 'feind', grund: 'Paar schon verbunden: freund' },
    { von: 'Anna', zu: 'Anna', typ: 'verwandt', grund: 'dieselbe Figur' },
    { von: 'Clara', zu: 'Niemand', typ: 'freund', grund: 'Figur unbekannt' },
  ]);
});

test('kopierte Beziehung an einen Namensvetter wird genannt', () => {
  const beschreibung = 'Unterrichtet Anna in der Primarschule in Mathematik.';
  const weg = [];
  const n = dropCopiedRelations([
    { id: 'fig_1', name: 'Anna', beziehungen: [bz('fig_2', 'Herr Koch', 'mentor', { beschreibung }), bz('fig_3', 'Herr Koch', 'mentor', { beschreibung })] },
    { id: 'fig_2', name: 'Herr Koch (Primarschule)' }, { id: 'fig_3', name: 'Herr Koch (Frohheim)' },
  ], (b) => weg.push(b));
  assert.equal(n, 1);
  assert.deepEqual(weg, [{ von: 'Anna', zu: 'Herr Koch (Frohheim)', typ: 'mentor', grund: 'Kopie an einen Namensvetter' }]);
});

test('KI-Konsolidierung: weggelassene Paare, je Paar einmal; Umbenanntes und Mehrdeutiges zählt als unklar', () => {
  const eingabe = [
    { kapitel: 'K1', figuren: [
      { id: 'fig_1', name: 'Anna', beziehungen: [bz('fig_2', 'Bert', 'freund'), bz('fig_3', 'Clara', 'kollege'), bz('fig_4', 'Dora', 'feind')] },
      { id: 'fig_3', name: 'Clara', beziehungen: [bz('fig_1', 'Anna', 'kollege'), bz('fig_5', 'Emil', 'freund')] },
    ] },
  ];
  const { weggelassen, unklar } = weggelasseneBeziehungen(eingabe, [
    { id: 'fig_1', name: 'Anna', beziehungen: [] },
    { id: 'fig_2', name: 'Bert', beziehungen: [bz('fig_1', 'Anna', 'rivale')] }, // Paar da, Typ hat die KI entschieden
    { id: 'fig_3', name: 'Clara Weber', kurzname: 'Clara', beziehungen: [] },
    { id: 'fig_5', name: 'Emil', beziehungen: [] }, { id: 'fig_6', name: 'Emil', beziehungen: [] },
  ]);
  assert.deepEqual(weggelassen, [{ von: 'Anna', zu: 'Clara Weber', typ: 'kollege', grund: 'von der KI weggelassen' }]);
  assert.equal(unklar, 2);
});
