// Motiv-Konsistenz — die deterministische Messschicht der Motiv-Werkstatt.
//
// Zwei Dinge werden hier festgehalten:
//  1. Die Befunde selbst (welche Konstellation aus Kanten + Fundstellen erzeugt
//     welchen Code) — sie sind das ganze Feature, und sie sind pure Rechnung.
//  2. Die BEWUSSTE Kopie der Typ-Liste: die Familien-Tabelle lebt serverseitig
//     (CJS, lib/motif-consistency.js), die Picker-Reihenfolge im Browser-Bundle
//     (ESM, public/js/book/motiv/constants.js). Sie duerfen nicht driften —
//     ein Typ, den das Frontend anbietet und der Server nicht kennt, erzeugt
//     stumm eine unpruefbare Kante.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { MOTIF_REL_TYPES as FRONTEND_TYPES } from '../../public/js/book/motiv/constants.js';

const require = createRequire(import.meta.url);
const {
  MOTIF_REL_TYPES, MOTIF_REL_FAMILY, relFamily, computeMotifFindings,
} = require('../../lib/motif-consistency.js');
const de = require('../../public/js/i18n/de.json');
const en = require('../../public/js/i18n/en.json');

// Motiv-Fabrik: `chapters` = Soll-Bruecke, `occ` = Ist-Kapitel [id, …].
function motif(id, name, occ = [], { soll = [], count = null } = {}) {
  return {
    id, name,
    occurrenceCount: count == null ? occ.length : count,
    occChapters: occ.map(c => ({ chapterId: c, n: 1 })),
    chapters: soll.map(c => ({ id: c, name: `K${c}` })),
  };
}
const rel = (id, from, to, typ) => ({ id, from_motif_id: from, to_motif_id: to, typ });
const codes = (fs) => fs.map(f => f.code);

test('Typ-Familien: nur kuratierte Typen tragen eine Erwartung', () => {
  assert.equal(relFamily('verstaerkt'), 'gleichlauf');
  assert.equal(relFamily('kontrastiert'), 'spannung');
  assert.equal(relFamily('erinnert an'), null, 'Freitext wird nicht interpretiert');
  assert.equal(relFamily(''), null);
  assert.equal(relFamily(null), null);
});

test('Frontend-Picker und Server-Familien kennen dieselben Typen', () => {
  assert.deepEqual([...FRONTEND_TYPES].sort(), [...MOTIF_REL_TYPES].sort());
  assert.deepEqual([...MOTIF_REL_TYPES].sort(), Object.keys(MOTIF_REL_FAMILY).sort());
});

test('jeder Kanten-Typ hat ein Label in beiden Locales', () => {
  for (const t of MOTIF_REL_TYPES) {
    assert.ok(de[`motiv.relation.type.${t}`], `de fehlt: motiv.relation.type.${t}`);
    assert.ok(en[`motiv.relation.type.${t}`], `en fehlt: motiv.relation.type.${t}`);
  }
});

test('ungescannt liefert nichts — ungeprueft ist nicht abwesend', () => {
  const motifs = [motif(1, 'Wasser', [], { count: 0 }), motif(2, 'Feuer', [], { count: 0 })];
  const relations = [rel(9, 1, 2, 'verstaerkt')];
  assert.deepEqual(computeMotifFindings({ motifs, relations, chapterOrder: [1, 2, 3], scanned: false }), []);
  // Mit Scan wird aus derselben Lage ein Befund.
  assert.deepEqual(
    codes(computeMotifFindings({ motifs, relations, chapterOrder: [1, 2, 3], scanned: true })),
    ['geistNachbar'],
  );
});

test('Geist-Nachbar: Kante zeigt auf ein Motiv ohne jede Fundstelle', () => {
  const motifs = [motif(1, 'Wasser', [1, 2]), motif(2, 'Feuer', [], { count: 0 })];
  const found = computeMotifFindings({
    motifs, relations: [rel(9, 1, 2, 'erinnert an')], chapterOrder: [1, 2, 3],
  });
  assert.deepEqual(codes(found), ['geistNachbar']);
  assert.equal(found[0].motiv_id, 1);
  assert.equal(found[0].partner, 'Feuer');
  assert.equal(found[0].relation_id, 9, 'die Kante ist referenzierbar (Graph-Markierung)');
  // Gilt auch fuer Freitext-Typen: dafuer braucht es keine Erwartung, nur die Zahl 0.
  assert.equal(found[0].typ, 'erinnert an');
});

test('Spannungs-Kante ohne gemeinsames Kapitel', () => {
  const motifs = [motif(1, 'Wasser', [1, 2]), motif(2, 'Feuer', [7, 8])];
  const found = computeMotifFindings({
    motifs, relations: [rel(9, 1, 2, 'kontrastiert')], chapterOrder: [1, 2, 7, 8],
  });
  assert.deepEqual(codes(found), ['kontrastOhneBeruehrung']);
  assert.deepEqual(found[0].params, { kapitelFrom: 2, kapitelTo: 2 });
});

test('Spannungs-Kante mit Beruehrung ist in Ordnung', () => {
  const motifs = [motif(1, 'Wasser', [1, 2]), motif(2, 'Feuer', [2, 8])];
  assert.deepEqual(computeMotifFindings({
    motifs, relations: [rel(9, 1, 2, 'kontrastiert')], chapterOrder: [1, 2, 8],
  }), []);
});

test('Gleichlauf-Kante mit zu duenner Ueberlappung', () => {
  // 1 gemeinsames von 4 Kapiteln des schmaleren Motivs = 0.25 < OVERLAP_MIN.
  const motifs = [motif(1, 'Wasser', [1, 2, 3, 4]), motif(2, 'Spiegel', [4, 7, 8, 9])];
  const found = computeMotifFindings({
    motifs, relations: [rel(9, 1, 2, 'verstaerkt')], chapterOrder: [1, 2, 3, 4, 7, 8, 9],
  });
  assert.deepEqual(codes(found), ['gleichlaufOhneDeckung']);
  assert.deepEqual(found[0].params, { shared: 1, smaller: 4 });
});

test('Gleichlauf-Kante mit genug Deckung schweigt', () => {
  const motifs = [motif(1, 'Wasser', [1, 2, 3, 4]), motif(2, 'Spiegel', [2, 3, 4, 9])];
  assert.deepEqual(computeMotifFindings({
    motifs, relations: [rel(9, 1, 2, 'verstaerkt')], chapterOrder: [1, 2, 3, 4, 9],
  }), []);
});

test('unbekannter Typ wird nicht als Familie interpretiert', () => {
  const motifs = [motif(1, 'Wasser', [1, 2]), motif(2, 'Feuer', [7, 8])];
  assert.deepEqual(computeMotifFindings({
    motifs, relations: [rel(9, 1, 2, 'erinnert an')], chapterOrder: [1, 2, 7, 8],
  }), [], 'kein Verteilungs-Befund ohne Erwartung');
});

test('Nabe ohne Substanz: viel verknuepft, im Text kaum da', () => {
  const chapterOrder = [1, 2, 3, 4, 5, 6, 7, 8];
  const motifs = [
    motif(1, 'Nabe', [1], { count: 1 }),
    ...[2, 3, 4, 5, 6].map(i => motif(i, `M${i}`, [1, 2, 3, 4, 5, 6, 7, 8], { count: 20 })),
  ];
  const relations = [rel(1, 1, 2, 'bedingt'), rel(2, 1, 3, 'bedingt'), rel(3, 1, 4, 'bedingt')];
  const found = computeMotifFindings({ motifs, relations, chapterOrder });
  const nabe = found.filter(f => f.code === 'nabeOhneSubstanz');
  assert.equal(nabe.length, 1);
  assert.equal(nabe[0].motiv, 'Nabe');
  assert.deepEqual(nabe[0].params, { kanten: 3, fundstellen: 1 });
});

test('Soll-Ist-Divergenz: zugeordnet hier, gefunden dort', () => {
  const motifs = [motif(1, 'Wasser', [7, 8], { soll: [1, 2] })];
  const found = computeMotifFindings({ motifs, relations: [], chapterOrder: [1, 2, 7, 8] });
  assert.deepEqual(codes(found), ['sollIstDivergenz']);
  assert.deepEqual(found[0].params, { soll: 2, ist: 2 });
});

test('Soll-Ist-Divergenz schweigt bei Ueberschneidung', () => {
  const motifs = [motif(1, 'Wasser', [2, 8], { soll: [1, 2] })];
  assert.deepEqual(computeMotifFindings({ motifs, relations: [], chapterOrder: [1, 2, 8] }), []);
});

// Beat-Verknüpfung: `beatPages` = Abschnitte der Beat-Fundstellen, `motifPages` = die des Motivs.
const beatLink = (motifId, beatPages, motifPages) =>
  ({ motif_id: motifId, beat_id: 50, titel: 'Trennung', beatPages, motifPages });

test('beatOhneMotiv: Motiv steht im Text, aber in keinem Abschnitt des Beats', () => {
  const motifs = [motif(1, 'Kontrolle', [1])];
  const found = computeMotifFindings({ motifs, chapterOrder: [1], beatLinks: [beatLink(1, [10, 11], [20])] });
  assert.deepEqual(codes(found), ['beatOhneMotiv']);
  assert.equal(found[0].schwere, 'schwach', 'Hinweis, kein Urteil');
  assert.equal(found[0].beat_id, 50);
  assert.deepEqual(found[0].params, { beat: 'Trennung' });
});

test('beatOhneMotiv schweigt bei gemeinsamem Abschnitt, unverortetem Beat, Motiv ohne Fundstelle und ungescannt', () => {
  const motifs = [motif(1, 'Kontrolle', [1])];
  const run = (l, extra = {}) => computeMotifFindings({ motifs, chapterOrder: [1], beatLinks: [l], ...extra });
  assert.deepEqual(run(beatLink(1, [10, 20], [20])), []);
  assert.deepEqual(run(beatLink(1, [], [20])), [], 'Beat nicht verortet = ungeprüft');
  assert.deepEqual(run(beatLink(1, [10], [])), [], 'Motiv nirgends gefunden = ungeprüft');
  assert.deepEqual(run(beatLink(1, [10], [20]), { scanned: false }), []);
});

test('Abbruch im Bogen: alles im vorderen Drittel', () => {
  const chapterOrder = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const motifs = [motif(1, 'Wasser', [1, 2], { count: 5 }), motif(2, 'Feuer', [1, 2, 3, 4, 5, 6, 7, 8, 9])];
  const found = computeMotifFindings({ motifs, relations: [rel(1, 1, 2, 'bedingt')], chapterOrder });
  const arc = found.filter(f => f.code === 'abbruchImBogen');
  assert.equal(arc.length, 1);
  assert.equal(arc[0].motiv, 'Wasser');
  assert.deepEqual(arc[0].params, { letztesKapitel: 2, kapitelGesamt: 9, fundstellen: 5 });
});

test('Befunde sind nach Schwere sortiert', () => {
  const motifs = [
    motif(1, 'Wasser', [1, 2, 3, 4]),
    motif(2, 'Spiegel', [4, 7, 8, 9]),   // gleichlaufOhneDeckung (mittel)
    motif(3, 'Feuer', [], { count: 0 }), // geistNachbar (stark)
  ];
  const relations = [rel(1, 1, 2, 'verstaerkt'), rel(2, 1, 3, 'verstaerkt')];
  const found = computeMotifFindings({ motifs, relations, chapterOrder: [1, 2, 3, 4, 7, 8, 9] });
  assert.deepEqual(codes(found), ['geistNachbar', 'gleichlaufOhneDeckung']);
});

test('jeder Befund-Code hat Text + Hinweis in beiden Locales', () => {
  const CODES = [
    'geistNachbar', 'kontrastOhneBeruehrung', 'gleichlaufOhneDeckung',
    'nabeOhneSubstanz', 'sollIstDivergenz', 'abbruchImBogen', 'beatOhneMotiv',
  ];
  for (const c of CODES) {
    for (const [name, loc] of [['de', de], ['en', en]]) {
      assert.ok(loc[`motiv.check.${c}`], `${name} fehlt: motiv.check.${c}`);
      assert.ok(loc[`motiv.check.${c}.hint`], `${name} fehlt: motiv.check.${c}.hint`);
    }
  }
});

// ── Ganzer Kapitelbaum (chapterStructure) ────────────────────────────────────
const { chapterStructure } = require('../../lib/motif-consistency.js');

// Teil 1 (nur Gliederung) › 1.1, 1.2 · Teil 2 (eigener Text) › 2.1 · 3 … 8 flach
const TREE = {
  chapters: [
    { id: 100, name: 'Teil 1', pages: [], subchapters: [
      { id: 101, name: '1.1', pages: [{ id: 1 }], subchapters: [] },
      { id: 102, name: '1.2', pages: [{ id: 2 }], subchapters: [] },
    ] },
    { id: 200, name: 'Teil 2', pages: [{ id: 3 }], subchapters: [
      { id: 201, name: '2.1', pages: [{ id: 4 }], subchapters: [] },
    ] },
    ...[3, 4, 5, 6, 7, 8].map(n => ({ id: n, name: `K${n}`, pages: [{ id: 10 + n }], subchapters: [] })),
  ],
};

test('chapterStructure: Reihenfolge, Bogen nur über Text-Kapitel, Teilbäume', () => {
  const s = chapterStructure(TREE);
  assert.deepEqual(s.order.slice(0, 5), [100, 101, 102, 200, 201]);
  assert.ok(!s.arcOrder.includes(100), 'reines Gliederungs-Kapitel zählt nicht im Bogen');
  assert.ok(s.arcOrder.includes(200), 'Kapitel mit eigenem Text zählt');
  assert.deepEqual([...s.descendants.get(100)].sort(), [100, 101, 102]);
  assert.equal(s.names.get(201), '2.1');
});

test('sollIstDivergenz: Soll auf Oberkapitel deckt Fundstellen im Unterkapitel', () => {
  const structure = chapterStructure(TREE);
  const motifs = [motif(1, 'Wasser', [101, 102], { soll: [100] })];
  assert.deepEqual(codes(computeMotifFindings({ motifs, relations: [], structure })), []);
  const weg = [motif(1, 'Wasser', [3], { soll: [100] })];
  assert.deepEqual(codes(computeMotifFindings({ motifs: weg, relations: [], structure })), ['sollIstDivergenz']);
});

test('Kantengrad zählt Partner, nicht Kanten; Gegenrichtung meldet einmal', () => {
  const motifs = [motif(1, 'A', [1]), motif(2, 'B', [2])];
  const relations = [rel(1, 1, 2, 'kontrastiert'), rel(2, 2, 1, 'bricht')];
  const fs = computeMotifFindings({ motifs, relations, chapterOrder: [1, 2] });
  assert.deepEqual(codes(fs), ['kontrastOhneBeruehrung'], 'ein Befund je Paar');
});

test('geistNachbar: Geist am Ausgangsende wird auch gemeldet', () => {
  const motifs = [motif(1, 'Geist', [], { count: 0 }), motif(2, 'Belegt', [1])];
  const fs = computeMotifFindings({ motifs, relations: [rel(5, 1, 2, 'verstaerkt')], chapterOrder: [1] });
  assert.equal(fs.length, 1);
  assert.equal(fs[0].code, 'geistNachbar');
  assert.equal(fs[0].motiv_id, 2, 'am belegten Ende gemeldet');
  assert.equal(fs[0].partner_id, 1, 'Partner ist der Geist');
  assert.equal(fs[0].relation_id, 5);
});

test('geistNachbar: zwei Geister mit Kanten in beide Richtungen melden einmal je Paar', () => {
  const motifs = [motif(1, 'A', [], { count: 0 }), motif(2, 'B', [], { count: 0 })];
  const relations = [rel(1, 1, 2, 'verstaerkt'), rel(2, 2, 1, 'spiegelt')];
  const fs = computeMotifFindings({ motifs, relations, chapterOrder: [1] });
  assert.deepEqual(codes(fs), ['geistNachbar'], 'ein Befund je Paar');
});

test('Befund-Texte: jede Zähl-Einheit hat beide Formen, jeder {…Text}-Platzhalter hat eine Einheit', () => {
  const { PARAM_UNITS } = require('../../lib/motif-consistency.js');
  assert.ok(Object.keys(PARAM_UNITS).length >= 5);
  for (const [code, units] of Object.entries(PARAM_UNITS)) {
    for (const [loc, msgs] of [['de', de], ['en', en]]) {
      for (const unit of Object.values(units)) {
        for (const k of [`motiv.check.unit.${unit}`, `motiv.check.unit.${unit}One`]) assert.ok(msgs[k], `${loc} fehlt: ${k}`);
      }
      const text = msgs[`motiv.check.${code}`];
      const textPh = [...text.matchAll(/\{(\w+)Text\}/g)].map(m => m[1]).sort();
      assert.deepEqual(textPh, Object.keys(units).sort(), `${loc} motiv.check.${code}: Zähl-Platzhalter ≠ PARAM_UNITS`);
    }
  }
  // Der Befund trägt die Zuordnung (Karte und Prompt lesen sie von dort).
  const found = computeMotifFindings({
    motifs: [motif(1, 'A', [1], { soll: [3] }), motif(2, 'B', [2])],
    relations: [rel(1, 1, 2, 'kontrastiert')], chapterOrder: [1, 2, 3],
  });
  for (const f of found) assert.deepEqual(f.plural, PARAM_UNITS[f.code]);
});

test('tnServer: Einzahl/Mehrzahl nach Locale', async () => {
  const { tnServer } = require('../../lib/i18n-server.js');
  assert.equal(tnServer('motiv.check.unit.fundstellen', 1, 'de'), '1 Fundstelle');
  assert.equal(tnServer('motiv.check.unit.fundstellen', 3, 'de'), '3 Fundstellen');
  assert.equal(tnServer('motiv.check.unit.fundstellen', 1, 'en'), '1 occurrence');
});
