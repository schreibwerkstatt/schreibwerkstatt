'use strict';
// Facetten des Tagebuch-Rückblicks (routes/jobs/rueckblick-facets.js): Namen
// normalisieren, Varianten zusammenführen, Textsuche, Map-Reduce-Merge und der
// Verlauf über die Monate. Pure — kein DB-Bootstrap.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  splitName, mergeNennungen, findTermDays, mergeRueckblickFacets, buildRueckblickVerlauf,
} = require('../../routes/jobs/rueckblick-facets');

test('splitName: Klammer-Zusatz und Schrägstrich', () => {
  assert.deepEqual(splitName('Charlotte (Charlotti)'), { name: 'Charlotte', slashAliase: [], zusatz: 'Charlotti' });
  assert.deepEqual(splitName('Basel / Basel-Stadt'), { name: 'Basel', slashAliase: ['Basel-Stadt'], zusatz: '' });
  assert.deepEqual(splitName('  Anna '), { name: 'Anna', slashAliase: [], zusatz: '' });
  assert.deepEqual(splitName('(nur Klammer)'), { name: '(nur Klammer)', slashAliase: [], zusatz: '' }, 'ohne Name davor bleibt es stehen');
});

test('mergeNennungen: gemeinsamer Name/Alias verschmilzt — auch über Ketten', () => {
  const out = mergeNennungen([
    { name: 'Anna', aliase: ['Anni'], belege: ['a'] },
    { name: 'Bernd', belege: ['b'] },
    { name: 'Anna-Lena', aliase: ['Anni', 'Lena'], belege: ['c'] },
    { name: 'lena', belege: ['d'] },
  ], 'name');
  assert.equal(out.length, 2);
  assert.equal(out[0].name, 'Anna', 'Name des ersten Treffers bleibt kanonisch');
  assert.deepEqual(out[0].aliase.sort(), ['Anna-Lena', 'Anni', 'Lena']);
  assert.deepEqual(out[0].belege.sort(), ['a', 'c', 'd']);
});

test('mergeNennungen: Themen nur bei gleichem Label (case-insensitiv), ohne aliase-Feld', () => {
  const out = mergeNennungen([{ label: 'Arbeit', belege: ['a'] }, { label: 'arbeit', belege: ['b'] }, { label: 'Liebe', belege: ['c'] }], 'label');
  assert.deepEqual(out.map(t => [t.label, t.belege]), [['Arbeit', ['a', 'b']], ['Liebe', ['c']]]);
  assert.equal('aliase' in out[0], false);
});

test('findTermDays: ganzes Wort, Genitiv, Grossschreibung, Mindestlänge', async () => {
  const entries = [
    { datum: 'd1', text: 'Annas Tag.' },
    { datum: 'd2', text: 'Hannah kam.' },
    { datum: 'd3', text: 'Jo und Bo.' },
    { datum: 'd4', text: 'anna klein.' },
  ];
  assert.deepEqual([...await findTermDays(['Anna'], entries)], ['d1']);
  assert.deepEqual([...await findTermDays(['Jo'], entries)], [], 'unter der Mindestlänge wird nicht gesucht');
  assert.deepEqual([...await findTermDays(['Hannah', 'Anna'], entries)].sort(), ['d1', 'd2']);
  const sharp = [{ datum: 'd5', text: 'Strauss kam.' }, { datum: 'd6', text: 'Bei Strauß.' }, { datum: 'd7', text: 'Die Strassen.' }];
  for (const name of ['Strauß', 'Strauss']) assert.deepEqual([...await findTermDays([name], sharp)], ['d5', 'd6'], name);
});

test('mergeRueckblickFacets: Belege-Union, Aliase verbinden Teile, haeufigkeit = eindeutige Tage', () => {
  const parts = [
    { monat: '2024-01', themen: [{ label: 'Arbeit', belege: ['2024-01-03'] }], personen: [{ name: 'Anna', aliase: ['Anni'], belege: ['2024-01-05'] }], orte: [] },
    { monat: '2024-02', themen: [{ label: 'arbeit', belege: ['2024-01-03', '2024-02-08'] }], personen: [{ name: 'Anni', belege: ['2024-02-09'] }], orte: [] },
  ];
  const m = mergeRueckblickFacets(parts);
  assert.equal(m.themen.length, 1);
  assert.equal(m.themen[0].haeufigkeit, 2);
  assert.deepEqual(m.themen[0].belege, ['2024-01-03', '2024-02-08']);
  assert.equal(m.personen.length, 1);
  assert.equal(m.personen[0].name, 'Anna');
  assert.equal(m.personen[0].haeufigkeit, 2);
});

test('mergeRueckblickFacets: Belege von Einträgen, die nur auf Monat oder Jahr datiert sind, bleiben', () => {
  const parts = [
    { monat: '2006-11', themen: [{ label: 'Umzug', belege: ['2006-11-03'] }], personen: [], orte: [] },
    { monat: '2006-12', themen: [{ label: 'Revolution', belege: ['2006-12'] }], personen: [{ name: 'Rosa', belege: ['2006-12 '] }], orte: [] },
    { monat: '2006', themen: [{ label: 'Rückschau', belege: ['2006'] }], personen: [], orte: [] },
  ];
  const m = mergeRueckblickFacets(parts);
  const byLabel = Object.fromEntries(m.themen.map(t => [t.label, t.belege]));
  assert.deepEqual(byLabel.Revolution, ['2006-12']);
  assert.deepEqual(byLabel['Rückschau'], ['2006']);
  assert.deepEqual(m.personen[0].belege, ['2006-12']);
});

test('buildRueckblickVerlauf: Monate chronologisch, Belegtage je Monat, Aliase verbinden, Name des jüngsten Monats', () => {
  const rows = [
    { id: 2, zeitraum: '2024-02', entry_count: 10, result: {
      themen: [{ label: 'Arbeit', belege: ['2024-02-01'] }],
      personen: [{ name: 'Oli', belege: ['2024-02-01', '2024-02-03'] }],
      orte: [],
    } },
    { id: 1, zeitraum: '2024-01', entry_count: 5, result: {
      themen: [{ label: 'Arbeit', belege: ['2024-01-02'] }, { label: 'Umzug', belege: ['2024-01-03'] }],
      personen: [{ name: 'Olivia', aliase: ['Oli'], belege: ['2024-01-02'] }, { name: 'Bernd', belege: ['2024-01-04'] }],
      orte: [{ name: 'Basel', belege: ['2024-01-02'] }],
    } },
    { id: 3, zeitraum: '2024', entry_count: 15, result: { personen: [{ name: 'X', belege: ['2024-01-01'] }] } }, // Jahr: ignoriert
    { id: 4, zeitraum: '2024-03', entry_count: 3, result: null }, // kaputt: ignoriert
  ];
  const v = buildRueckblickVerlauf(rows);
  assert.deepEqual(v.months, [{ zeitraum: '2024-01', id: 1, entries: 5 }, { zeitraum: '2024-02', id: 2, entries: 10 }]);
  assert.deepEqual(v.personen.map(p => [p.name, p.perMonth, p.total, p.months]), [
    ['Oli', { '2024-01': 1, '2024-02': 2 }, 3, 2],
    ['Bernd', { '2024-01': 1 }, 1, 1],
  ]);
  assert.deepEqual(v.personen[0].aliase, ['Olivia'], 'ältere Schreibweise wird Alias');
  assert.deepEqual(v.themen.map(t => [t.name, t.months]), [['Arbeit', 2], ['Umzug', 1]]);
  assert.equal('aliase' in v.themen[0], false);
  assert.deepEqual(v.orte.map(o => o.name), ['Basel']);
});

test('clusterThemen: Teil-Labels zu Themen des Zeitraums, Belege vereinigt', () => {
  const { clusterThemen } = require('../../routes/jobs/rueckblick-facets');
  const merged = [
    { label: 'Kulturpessimismus und Zivilisationskritik', haeufigkeit: 2, belege: ['2006-10-01', '2006-10-05'] },
    { label: 'Kulturpessimismus und Untergang des Abendlandes', haeufigkeit: 1, belege: ['2006-12-07'] },
    { label: 'Arbeit', haeufigkeit: 3, belege: ['2006-10-02', '2006-11-02', '2006-12-02'] },
    { label: 'Zugreisen', haeufigkeit: 1, belege: ['2006-11-09'] },
  ];
  const out = clusterThemen(merged, [
    { label: 'Kulturkritik', quellLabels: ['Kulturpessimismus und Zivilisationskritik', 'kulturpessimismus und untergang des abendlandes (1×)'] },
    { label: 'Arbeit', quellLabels: [] },
    { label: 'Erfunden', quellLabels: ['gibt es nicht'] },
  ]);
  assert.deepEqual(out.map(t => [t.label, t.belege]), [
    ['Kulturkritik', ['2006-10-01', '2006-10-05', '2006-12-07']],
    ['Arbeit', ['2006-10-02', '2006-11-02', '2006-12-02']],
    ['Zugreisen', ['2006-11-09']],
  ], 'Label des Clusters zählt als eigene Quelle; ohne Quelle fällt der Cluster; nicht zugeordnete bleiben');
  assert.equal(out[0].haeufigkeit, 3);
});

test('clusterThemen: ohne Zuordnung bleiben die zusammengeführten Themen, ein Label nur in einem Cluster', () => {
  const { clusterThemen } = require('../../routes/jobs/rueckblick-facets');
  const merged = [{ label: 'A', haeufigkeit: 1, belege: ['2024-01-01'] }];
  assert.deepEqual(clusterThemen(merged, undefined), merged);
  assert.deepEqual(clusterThemen(merged, []), merged);
  const twice = clusterThemen(merged, [{ label: 'X', quellLabels: ['A'] }, { label: 'Y', quellLabels: ['A'] }]);
  assert.deepEqual(twice.map(t => t.label), ['X']);
});

test('overlongLabels: Labels über THEMEN_LABEL_MAX_WORDS Wörter', () => {
  const { overlongLabels, THEMEN_LABEL_MAX_WORDS } = require('../../routes/jobs/rueckblick-facets');
  assert.equal(THEMEN_LABEL_MAX_WORDS, 4);
  assert.deepEqual(overlongLabels([
    { label: 'Krankheit der Mutter' }, { label: 'Blog, Journalismus und Medien' },
    { label: 'Zugreisen und Pendeln zwischen Basel, Olten und Zürich' },
  ]), ['Zugreisen und Pendeln zwischen Basel, Olten und Zürich']);
});
