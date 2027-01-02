'use strict';
// Szene ↔ Schauplatz per Kennung (routes/jobs/komplett/szenen-ort-refs.js): das Modell
// verweist auf orte[].id derselben Antwort bzw. auf die bek_N-Liste eines Gap-Passes; der
// Server trägt den exakten Ortsnamen ein. Dazu die Einreihung nachgezogener Szenen.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  answerOrtRefMap, knownOrtRefs, resolveSzenenOrtRefs, anchorGapSzenen, placeGapSzenen, buildPageOrder,
} = require('../../routes/jobs/komplett/szenen-ort-refs');

test('Kennung aus derselben Antwort wird zum exakten Ortsnamen — auch bei gleichnamigen Räumen', () => {
  const orte = [
    { id: 'ort_1', name: 'Küche der WG' },
    { id: 'ort_2', name: 'Küche in Toms Wohnung' },
  ];
  const szenen = [{ titel: 'Krisensitzung', orte_refs: ['ort_1'] }, { titel: 'Abendessen', orte_refs: ['ORT_2 '] }];
  const dropped = resolveSzenenOrtRefs(szenen, answerOrtRefMap(orte));
  assert.equal(dropped, 0);
  assert.deepEqual(szenen.map(s => s.orte_namen), [['Küche der WG'], ['Küche in Toms Wohnung']]);
  assert.ok(szenen.every(s => !('orte_refs' in s)), 'orte_refs fällt weg, damit Cache und Remap nur Namen sehen');
});

test('Gap-Szene: bek_N aus der Liste, unbekannte Kennung verworfen, Klarname bleibt als Rettungsweg', () => {
  const known = knownOrtRefs([{ name: 'Bad der WG' }, 'Toms Wohnung', { name: 'bad der wg' }]);
  assert.deepEqual(known.lines, ['bek_1: Bad der WG', 'bek_2: Toms Wohnung']);
  const szenen = [{ titel: 'x', orte_refs: ['bek_2', 'bek_9', 'ort_4', 'Möbelhaus'], orte_namen: ['Toms Wohnung'] }];
  const dropped = resolveSzenenOrtRefs(szenen, known.map);
  assert.equal(dropped, 2);
  assert.deepEqual(szenen[0].orte_namen, ['Toms Wohnung', 'Möbelhaus']);
});

test('Nachgezogene Szenen landen hinter ihrem Anker, nicht am Kapitelende', () => {
  const a = { titel: 'A', kapitel: 'K1' }, b = { titel: 'B', kapitel: 'K1' }, c = { titel: 'C', kapitel: 'K2' };
  const x = { titel: 'x', kapitel: 'K1', nach: 1 };
  const y = { titel: 'y', kapitel: 'K1', nach: 1 };   // gleicher Anker: Reihenfolge bleibt
  const z = { titel: 'z', kapitel: 'K2', nach: 0 };   // Kapitelanfang
  const w = { titel: 'w', kapitel: 'K1' };            // ohne Anker: Ende des Kapitels
  const v = { titel: 'v', kapitel: 'K1', nach: 3 };   // Anker in anderem Kapitel: Ende des Kapitels
  const fresh = [x, y, z, w, v];
  anchorGapSzenen(fresh, [a, b, c, ...fresh]);
  assert.equal(x.nach_titel, 'A');
  assert.equal(z.nach_start, true);
  const target = placeGapSzenen([a, b, c], fresh);
  assert.deepEqual(target.map(s => s.titel), ['A', 'x', 'y', 'B', 'w', 'v', 'z', 'C']);
  assert.ok(target.every(s => !('nach' in s) && !('nach_titel' in s) && !('nach_start' in s)));
});

// Prod-Lauf «Ohne Geld» (29.11.2026): drei Hannover-Szenen (Abschnitt 1 des Kapitels)
// kamen ohne Anker zurück und landeten hinter den Bremen-Szenen (Abschnitte 2–3).
test('Gap-Szene ohne Anker reiht sich nach ihrem Abschnitt ein, nicht ans Kapitelende', () => {
  const pageOrder = buildPageOrder([
    { kapitel: 'Berlin', seiten: ['Ohne Geld'] },
    { kapitel: 'Nach Norden', seiten: ['Hannover', 'Ankunft in Bremen', 'Ein Eidgenosse in Bremen'] },
  ]);
  const h1 = { titel: 'Bekifftes Warten', kapitel: 'Nach Norden', seite: 'Hannover' };
  const b1 = { titel: 'Vor der WG', kapitel: 'Nach Norden', seite: 'Ankunft in Bremen' };
  const b2 = { titel: 'Bodensee-Schweizer', kapitel: 'Nach Norden', seite: 'Ein Eidgenosse in Bremen' };
  const target = [{ titel: 'Obdachlos', kapitel: 'Berlin', seite: 'Ohne Geld' }, h1, b1, b2];
  const h2 = { titel: 'Ankunft in Hannover', kapitel: 'Nach Norden', seite: 'Hannover' };
  const h3 = { titel: 'Brainware-Frau', kapitel: 'Nach Norden', seite: 'Hannover' };
  const stats = {};
  placeGapSzenen(target, [h2, h3], { pageOrder, stats });
  assert.deepEqual(target.map(s => s.titel),
    ['Obdachlos', 'Bekifftes Warten', 'Ankunft in Hannover', 'Brainware-Frau', 'Vor der WG', 'Bodensee-Schweizer']);
  assert.deepEqual(stats, { abschnitt: 2 });
});

test('Gap-Szene: Anker, der dem Abschnitt widerspricht, weicht der Abschnitts-Reihenfolge', () => {
  const pageOrder = buildPageOrder([{ kapitel: 'K', seiten: ['S1', 'S2', 'S3'] }]);
  const a = { titel: 'A', kapitel: 'K', seite: 'S1' };
  const c = { titel: 'C', kapitel: 'K', seite: 'S3' };
  // Anker «C» (S3), Szene steht aber in S2 → gehört vor C.
  const x = { titel: 'x', kapitel: 'K', seite: 'S2', nach_titel: 'C' };
  // Anker «A» (S1) für eine S1-Szene ist stimmig → bleibt Anker.
  const y = { titel: 'y', kapitel: 'K', seite: 'S1', nach_titel: 'A' };
  const target = [a, c];
  const stats = {};
  placeGapSzenen(target, [x, y], { pageOrder, stats });
  assert.deepEqual(target.map(s => s.titel), ['A', 'y', 'x', 'C']);
  assert.deepEqual(stats, { anker: 1, abschnitt: 1 });
});

test('Gap-Szene: Abschnitt ohne bekannte Szenen im Kapitel → vor die erste spätere Szene', () => {
  const pageOrder = buildPageOrder([{ kapitel: 'K1', seiten: ['A'] }, { kapitel: 'K2', seiten: ['B', 'C'] }]);
  const target = [{ titel: 'a', kapitel: 'K1', seite: 'A' }, { titel: 'c', kapitel: 'K2', seite: 'C' }];
  const stats = {};
  placeGapSzenen(target, [{ titel: 'b', kapitel: 'K2', seite: 'B' }], { pageOrder, stats });
  assert.deepEqual(target.map(s => s.titel), ['a', 'b', 'c']);
  assert.equal(stats.abschnitt, 1);
});

test('Gap-Szene ohne auflösbaren Abschnitt: Kapitelende wie bisher, gezählt', () => {
  const pageOrder = buildPageOrder([{ kapitel: 'K', seiten: ['S1'] }]);
  const target = [{ titel: 'A', kapitel: 'K', seite: 'S1' }, { titel: 'Z', kapitel: 'L', seite: null }];
  const stats = {};
  placeGapSzenen(target, [{ titel: 'x', kapitel: 'K', seite: 'Unbekannt' }], { pageOrder, stats });
  assert.deepEqual(target.map(s => s.titel), ['A', 'x', 'Z']);
  assert.deepEqual(stats, { ende: 1 });
});

test('Titel-Anker überlebt den Cache: andere Liste im Folgelauf, gleiche Einreihung', () => {
  const x = { titel: 'x', kapitel: 'K1', nach: 2 };
  anchorGapSzenen([x], [{ titel: 'A', kapitel: 'K1' }, { titel: 'B', kapitel: 'K1' }]);
  const cached = JSON.parse(JSON.stringify(x));
  const target = [{ titel: 'Neu', kapitel: 'K1' }, { titel: 'A', kapitel: 'K1' }, { titel: 'B', kapitel: 'K1' }, { titel: 'C', kapitel: 'K1' }];
  placeGapSzenen(target, [cached]);
  assert.deepEqual(target.map(s => s.titel), ['Neu', 'A', 'B', 'x', 'C']);
});

test('teil_von: Kennung der Antwort bzw. bek_N → Name, Klarname bleibt, Selbstbezug und Unbekanntes fallen weg', () => {
  const { resolveOrtTeilVon } = require('../../routes/jobs/komplett/szenen-ort-refs');
  const orte = [
    { id: 'ort_1', name: 'Berlin', teil_von: '' },
    { id: 'ort_2', name: 'Bahnhof Zoo', teil_von: 'ORT_1' },
    { id: 'ort_3', name: 'Bremer WG', teil_von: 'bek_2' },
    { id: 'ort_4', name: 'Küchenzelt', teil_von: 'Zeltdorf' },
    { id: 'ort_5', name: 'Turm', teil_von: 'ort_5' },
    { id: 'ort_6', name: 'Keller', teil_von: 'ort_99' },
  ];
  resolveOrtTeilVon(orte, answerOrtRefMap(orte), knownOrtRefs(['Hamburg', 'Bremen']).map);
  assert.deepEqual(orte.map(o => o.teil_von_name ?? null), [null, 'Berlin', 'Bremen', 'Zeltdorf', null, null]);
  assert.ok(orte.every(o => !('teil_von' in o)));
});

test('Schreibvariante ß/ss: bekannter Ort nur einmal gelistet, Abschnitt der Gap-Szene gefunden', () => {
  assert.equal(knownOrtRefs([{ name: 'Hauptstrasse' }, { name: 'Hauptstraße' }]).lines.length, 1);
  const a = { titel: 'A', kapitel: 'K1', seite: 'Auf der Strasse' }, b = { titel: 'B', kapitel: 'K1', seite: 'Daheim' };
  const target = [a, b];
  placeGapSzenen(target, [{ titel: 'x', kapitel: 'K1', seite: 'Auf der Straße' }],
    { pageOrder: buildPageOrder([{ kapitel: 'K1', seiten: ['Auf der Strasse', 'Daheim'] }]) });
  assert.deepEqual(target.map(s => s.titel), ['A', 'x', 'B']);
});
