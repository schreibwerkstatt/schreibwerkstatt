// Unit-Tests für die Figuren-Präsenz-Aggregation (pure, ohne Alpine).
// Deckt Matrix-Aufbau, Screen-Time, Auftritt/Abgang, interne Abwesenheits-Lücke,
// Wendepunkt-Verankerung und die Befund-Heuristiken ab.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { computePresence, computeFindings, chapterIsEmpty, presenceMethods } = await import('../../public/js/book/figuren-presence.js');

// 6 Kapitel in Lese-Reihenfolge.
const CH = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6'];
// Spaltenachse als Kapitel-Optionen (ID = Index+1, wie k()).
const AXIS = CH.map((label, i) => ({ value: i + 1, label }));

function fig(id, typ, kapitel, extra = {}) {
  return { id, name: id, typ, stale: false, kapitel, lebensereignisse: [], arc: null, ...extra };
}
// Auftritt-Helper: Kapitelname → {chapter_id, name, haeufigkeit}. chapter_id = Index+1.
function k(name, hae = 1) { return { chapter_id: CH.indexOf(name) + 1, name, haeufigkeit: hae }; }

test('Matrix: haeufigkeit, total, first/last-Index', () => {
  const data = computePresence([fig('A', 'hauptfigur', [k('K1', 2), k('K3', 1), k('K6', 3)])], AXIS);
  const row = data.rows[0];
  assert.deepEqual(row.haeByCol, [2, 0, 1, 0, 0, 3]);
  assert.equal(row.total, 6);
  assert.equal(row.firstIdx, 0);
  assert.equal(row.lastIdx, 5);
  assert.equal(data.maxCell, 3);
});

test('Interne Abwesenheits-Lücke = längster Null-Lauf zwischen erstem und letztem Auftritt', () => {
  const data = computePresence([fig('A', 'hauptfigur', [k('K1'), k('K5')])], AXIS);
  const row = data.rows[0];
  // K2,K3,K4 = 3 Kapitel Lücke; K6 zählt nicht (nach letztem Auftritt).
  assert.equal(row.maxGap.len, 3);
  assert.equal(CH[row.maxGap.fromIdx], 'K2');
  assert.equal(CH[row.maxGap.toIdx], 'K4');
});

test('stale-Figuren + Figuren ohne Auftritt fallen raus', () => {
  const data = computePresence([
    fig('A', 'hauptfigur', [k('K1')]),
    fig('S', 'nebenfigur', [k('K2')], { stale: true }),
    fig('Z', 'randfigur', []),
  ], AXIS);
  assert.deepEqual(data.rows.map(r => r.id), ['A']);
});

test('Zeilen-Sortierung: Typ-Tier, dann Gesamtpräsenz absteigend', () => {
  const data = computePresence([
    fig('Neben', 'nebenfigur', [k('K1', 9)]),
    fig('HauptKlein', 'hauptfigur', [k('K1', 1)]),
    fig('HauptGross', 'hauptfigur', [k('K1', 5)]),
  ], AXIS);
  assert.deepEqual(data.rows.map(r => r.id), ['HauptGross', 'HauptKlein', 'Neben']);
});

test('Wendepunkt-Events werden per chapter_id auf Spalten gemappt', () => {
  const a = fig('A', 'hauptfigur', [k('K1'), k('K4')], {
    lebensereignisse: [
      { subtyp: 'wendepunkt', chapter_id: 4 },   // → Spalte 3
      { subtyp: 'geburt', chapter_id: 1 },        // kein Wendepunkt
      { subtyp: 'wendepunkt', chapter_id: null }, // ohne Kapitel → ignoriert
    ],
  });
  const row = computePresence([a], AXIS).rows[0];
  assert.ok(row.wpCols.has(3));
  assert.equal(row.wpCols.size, 1);
  assert.equal(row.wendepunktCount, 1);
});

test('Befund gap: Hauptfigur mit langer Lücke, Nebenfigur nicht', () => {
  const data = computePresence([
    fig('Haupt', 'hauptfigur', [k('K1'), k('K6')]),   // 4 Kapitel Lücke
    fig('Neben', 'nebenfigur', [k('K1'), k('K6')]),   // gleiche Lücke, aber kein Core-Typ
  ], AXIS);
  const gaps = data.findings.filter(f => f.kind === 'gap');
  assert.deepEqual(gaps.map(f => f.figName), ['Haupt']);
  assert.equal(gaps[0].len, 4);
});

test('Befund lateEntrance / earlyExit für Core-Typen', () => {
  const late = computePresence([fig('A', 'hauptfigur', [k('K5'), k('K6')])], AXIS).findings;
  assert.ok(late.some(f => f.kind === 'lateEntrance' && f.chapter === 'K5'));
  const early = computePresence([fig('B', 'antagonist', [k('K1'), k('K2')])], AXIS).findings;
  assert.ok(early.some(f => f.kind === 'earlyExit' && f.chapter === 'K2'));
});

test('Einzelkapitel-Figur: kein lateEntrance/earlyExit (kein Bogen)', () => {
  // Figur tritt nur in einem mittleren Kapitel auf → weder "spät ein" noch "früh ab".
  const f = computePresence([fig('Solo', 'hauptfigur', [k('K4')])], AXIS).findings;
  assert.ok(!f.some(x => x.kind === 'lateEntrance'), 'kein lateEntrance');
  assert.ok(!f.some(x => x.kind === 'earlyExit'), 'kein earlyExit');
});

test('Episodische Anthologie: Ko-Präsenz-Lücke flutet nicht bei Einzelkapitel-Antagonist', () => {
  // Antagonist nur in einem Kapitel → "teilt kein Kapitel mit X" wäre trivial für jede Hauptfigur.
  const co = computePresence([
    fig('Held1', 'hauptfigur', [k('K1')]),
    fig('Held2', 'hauptfigur', [k('K2')]),
    fig('Böse', 'antagonist', [k('K5')]),
  ], AXIS).findings.filter(f => f.kind === 'coPresenceGap');
  assert.equal(co.length, 0);
});

test('Episodik: erkannt bei Hauptfigur-pro-Kapitel, Linse umgedreht auf Wiederkehr', () => {
  // 5 Einzelkapitel-Hauptfiguren (episodisch) + 1 Figur, die 3 Kapitel verbindet.
  const data = computePresence([
    fig('A', 'hauptfigur', [k('K1')]),
    fig('B', 'hauptfigur', [k('K2')]),
    fig('C', 'hauptfigur', [k('K3')]),
    fig('D', 'hauptfigur', [k('K4')]),
    fig('E', 'hauptfigur', [k('K5')]),
    fig('Faden', 'nebenfigur', [k('K1'), k('K3'), k('K6')]),
  ], AXIS);
  assert.equal(data.episodic, true);
  // Keine Bogen-Anomalien mehr — nur der Wiederkehr-Befund für die Verbindungsfigur.
  assert.deepEqual(data.findings.map(f => f.kind), ['recurring']);
  const r = data.findings[0];
  assert.equal(r.figName, 'Faden');
  assert.equal(r.count, 3);
  assert.equal(r.fromChapter, 'K1');
  assert.equal(r.toChapter, 'K6');
});

test('Episodik: normaler Roman-Cast wird NICHT als episodisch erkannt', () => {
  const data = computePresence([
    fig('A', 'hauptfigur', [k('K1'), k('K2'), k('K5')]),
    fig('B', 'hauptfigur', [k('K1'), k('K3'), k('K6')]),
    fig('C', 'hauptfigur', [k('K2'), k('K4'), k('K6')]),
  ], AXIS);
  assert.equal(data.episodic, false);
  assert.ok(!data.findings.some(f => f.kind === 'recurring'));
});

test('Befund flatArc: Hauptfigur ohne deklarierte UND belegte Wendepunkte', () => {
  const flat = computePresence([fig('A', 'hauptfigur', [k('K1'), k('K2'), k('K3')])], AXIS).findings;
  assert.ok(flat.some(f => f.kind === 'flatArc'));
  // Mit deklariertem Wendepunkt → kein flatArc.
  const withArc = computePresence([
    fig('B', 'hauptfigur', [k('K1'), k('K2'), k('K3')], { arc: { wendepunkte: ['Krise'] } }),
  ], AXIS).findings;
  assert.ok(!withArc.some(f => f.kind === 'flatArc'));
});

test('Befund coPresenceGap: Haupt- und Antagonist teilen kein Kapitel', () => {
  const data = computePresence([
    fig('Held', 'hauptfigur', [k('K1'), k('K2')]),
    fig('Böse', 'antagonist', [k('K5'), k('K6')]),
  ], AXIS);
  const co = data.findings.filter(f => f.kind === 'coPresenceGap');
  assert.equal(co.length, 1);
  assert.equal(co[0].figName, 'Held');
  assert.equal(co[0].otherName, 'Böse');
  // Teilen sie ein Kapitel → kein Befund.
  const shared = computePresence([
    fig('Held', 'hauptfigur', [k('K1'), k('K3')]),
    fig('Böse', 'antagonist', [k('K3'), k('K6')]),
  ], AXIS).findings.filter(f => f.kind === 'coPresenceGap');
  assert.equal(shared.length, 0);
});

test('computeFindings ist ohne Auftrittsdaten leer (leere Kapitelachse)', () => {
  assert.deepEqual(computeFindings([], []), []);
});

test('Gleichnamige Kapitel bleiben getrennte Spalten (Achse nach ID)', () => {
  const axis = [{ value: 7, label: 'Teil I › Einleitung' }, { value: 8, label: 'Teil II › Einleitung' }];
  const data = computePresence([fig('A', 'hauptfigur', [{ chapter_id: 8, name: 'Einleitung', haeufigkeit: 2 }])], axis);
  assert.deepEqual(data.rows[0].haeByCol, [0, 2]);
  assert.deepEqual(data.chapterIds, [7, 8]);
});

// ── Zählung aus den Szenen ───────────────────────────────────────────────────
// `kapitel.haeufigkeit` ist eine KI-Angabe, die ohne Wert auf 1 fällt: eine
// Hauptfigur mit 35 Szenen stand als «1» in der Matrix. Gezählt wird darum wie in
// der Buch-Übersicht aus den Szenen.
const szene = (chapterId, figIds, extra = {}) => ({ chapter_id: chapterId, fig_ids: figIds, ...extra });

test('Szenen schlagen die gemeldete Häufigkeit', () => {
  const data = computePresence(
    [fig('Dennis', 'hauptfigur', [k('K3', 1)]), fig('Robert', 'hauptfigur', [k('K2', 12)])], AXIS,
    [szene(3, ['Dennis']), szene(3, ['Dennis']), szene(3, ['Dennis', 'Robert']), szene(2, ['Robert'])]);
  assert.equal(data.unit, 'szenen');
  assert.deepEqual(data.rows.map(r => [r.id, r.total]), [['Dennis', 3], ['Robert', 2]]);
  const robert = data.rows.find(r => r.id === 'Robert');
  assert.deepEqual(robert.countByCol, [0, 1, 1, 0, 0, 0], 'Szene in nicht gemeldetem Kapitel zählt mit');
});

test('Kapitel ohne eigene Szene: anwesend, aber nicht gezählt', () => {
  const data = computePresence([fig('A', 'nebenfigur', [k('K1', 4), k('K3')])], AXIS, [szene(1, ['A'])]);
  const row = data.rows[0];
  assert.deepEqual(row.cols, [0, 2]);
  assert.deepEqual(row.countByCol, [1, 0, 0, 0, 0, 0]);
  assert.equal(row.total, 1);
});

test('Verwaiste Szenen und Szenen ohne Kapitel zählen nicht; ohne Szenen gilt die Häufigkeit', () => {
  const data = computePresence([fig('A', 'hauptfigur', [k('K1', 4)])], AXIS,
    [szene(1, ['A'], { stale: true }), szene(null, ['A'])]);
  assert.equal(data.unit, 'abschnitte');
  assert.equal(data.rows[0].total, 4);
});

test('Legende: Lücke und Wendepunkt nur, wenn sie vorkommen', () => {
  const ohne = computePresence([fig('A', 'hauptfigur', [k('K1'), k('K2')])], AXIS);
  assert.equal(ohne.hasGaps, false);
  assert.equal(ohne.hasWendepunkte, false);
  const mit = computePresence([fig('A', 'hauptfigur', [k('K1'), k('K3')], {
    lebensereignisse: [{ subtyp: 'wendepunkt', chapter_id: 1 }] })], AXIS);
  assert.equal(mit.hasGaps, true);
  assert.equal(mit.hasWendepunkte, true);
});

// ── Leere Kapitel ────────────────────────────────────────────────────────────
// Ein angelegtes, noch ungeschriebenes Kapitel ist keine Abwesenheit: in einem halb
// geschriebenen Buch galten sonst alle Kernfiguren als «verschwindet früh».
const axisLeer = (...leer) => AXIS.map(c => ({ ...c, empty: leer.includes(c.label) }));
const kinds = (data) => data.findings.map(f => f.kind).filter(x => x !== 'flatArc');

test('Leere Schlusskapitel: kein «verschwindet früh»', () => {
  const a = [fig('A', 'hauptfigur', [k('K1'), k('K2'), k('K3'), k('K4')])];
  assert.deepEqual(kinds(computePresence(a, AXIS)), ['earlyExit'], 'geschriebene Kapitel ohne Figur melden weiter');
  assert.deepEqual(kinds(computePresence(a, axisLeer('K5', 'K6'))), []);
});

test('Leere Anfangskapitel: kein «tritt erst spät auf»', () => {
  const a = [fig('A', 'hauptfigur', [k('K3'), k('K4'), k('K5'), k('K6')])];
  assert.deepEqual(kinds(computePresence(a, AXIS)), ['lateEntrance']);
  assert.deepEqual(kinds(computePresence(a, axisLeer('K1', 'K2'))), []);
});

test('Lücke zählt nur geschriebene Kapitel und reicht über leere hinweg', () => {
  const a = [fig('A', 'hauptfigur', [k('K1'), k('K6')])];
  const row = computePresence(a, axisLeer('K2', 'K4')).rows[0];
  assert.deepEqual(row.maxGap, { len: 2, fromIdx: 2, toIdx: 4 });
  const nurLeer = computePresence(a, axisLeer('K2', 'K3', 'K4', 'K5'));
  assert.equal(nurLeer.hasGaps, false);
  assert.deepEqual(kinds(nurLeer), []);
});

test('Leeres Kapitel bleibt Spalte; mit Auftritt gilt es als geschrieben', () => {
  const data = computePresence([fig('A', 'hauptfigur', [k('K1'), k('K5')])], axisLeer('K5', 'K6'));
  assert.equal(data.chapters.length, 6);
  assert.deepEqual(data.emptyCols, [false, false, false, false, false, true]);
});

test('chapterIsEmpty: nur bei bekanntem Umfang 0 aller Abschnitte', () => {
  const kap = (...ids) => ({ pages: ids.map(id => ({ id })) });
  assert.equal(chapterIsEmpty(kap(1), { 1: { chars: 0 } }), true);
  assert.equal(chapterIsEmpty(kap(), {}), true);
  assert.equal(chapterIsEmpty(kap(1, 2), { 1: { chars: 0 }, 2: { chars: 9 } }), false);
  assert.equal(chapterIsEmpty(kap(1), {}), false, 'Umfang noch nicht geladen');
});

// ── Beziehung ohne gemeinsame Szene ──────────────────────────────────────────
const bez = (...ids) => ({ beziehungen: ids.map(id => ({ figur_id: id, typ: 'freund' })) });
const dreiKap = [k('K1'), k('K2'), k('K3')];
const sceneGaps = (figuren, szenen) => computePresence(figuren, AXIS, szenen).findings.filter(f => f.kind === 'sceneGap');

test('Befund sceneGap: erfasste Beziehung, nie eine gemeinsame Szene; je Paar einmal', () => {
  const figuren = [fig('A', 'hauptfigur', dreiKap, bez('B')), fig('B', 'nebenfigur', dreiKap, bez('A')), fig('C', 'nebenfigur', dreiKap)];
  const getrennt = [szene(1, ['A', 'C']), szene(1, ['B'])];
  assert.deepEqual(sceneGaps(figuren, getrennt).map(f => [f.figId, f.otherId, f.relTyp]), [['A', 'B', 'freund']],
    'B/C ohne Beziehung melden nicht');
  assert.deepEqual(sceneGaps(figuren, [...getrennt, szene(2, ['A', 'B'])]), []);
  assert.deepEqual(sceneGaps(figuren, [...getrennt, szene(null, ['A', 'B'])]), [], 'Szene ohne Kapitel zählt als Begegnung');
  assert.equal(sceneGaps(figuren, [...getrennt, szene(2, ['A', 'B'], { stale: true })]).length, 1);
});

test('sceneGap: nicht ohne Szenen, nicht für Randauftritte oder Figuren ohne Szene', () => {
  const ab = (kapB) => [fig('A', 'hauptfigur', dreiKap, bez('B', 'weg')), fig('B', 'nebenfigur', kapB)];
  assert.deepEqual(sceneGaps(ab(dreiKap), []), []);
  assert.deepEqual(sceneGaps(ab([k('K1')]), [szene(1, ['A']), szene(1, ['B'])]), [], 'B nur in einem Kapitel');
  assert.deepEqual(sceneGaps(ab(dreiKap), [szene(1, ['A'])]), [], 'B hat noch keine Szene');
});

test('sceneGap verdoppelt coPresenceGap nicht', () => {
  const figuren = [fig('H', 'hauptfigur', dreiKap, bez('G')), fig('G', 'antagonist', [k('K4'), k('K5'), k('K6')])];
  const f = computePresence(figuren, AXIS, [szene(1, ['H']), szene(4, ['G'])]).findings.map(x => x.kind);
  assert.ok(f.includes('coPresenceGap'));
  assert.ok(!f.includes('sceneGap'));
});

test('sceneGap: Text nennt beide Figuren und die Beziehung', () => {
  const ctx = { ...presenceMethods, _t: (k, p) => k + (p ? JSON.stringify(p) : '') };
  assert.equal(ctx.figurenPresenceFindingText({ kind: 'sceneGap', figName: 'A', otherName: 'B', relTyp: 'freund' }),
    'figuren.presence.finding.sceneGap{"name":"A","other":"B","typ":"figuren.bz.freund"}');
});
