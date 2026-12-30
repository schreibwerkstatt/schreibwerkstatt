// Aggregation der Fehler-Heatmap (lib/fehler-heatmap.js).
//
// Warum ueberhaupt testbar: die Verdichtung lag als 160-Zeilen-Block im
// Route-Handler von /history/fehler-heatmap und war damit nur ueber einen
// HTTP-Request mit DB-Bestand erreichbar. Als pure Funktion sind die drei Modi
// und die kumulative applied-Union direkt pruefbar — genau die Stellen, an denen
// sich die Karte still verrechnen kann.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildFehlerHeatmap, buildFehlerHeatmapPaced, normalizeMode, MODES } from '../../lib/fehler-heatmap.js';

const page = (page_id, chapter_id, words, extra = {}) => ({
  page_id, chapter_id, chapter_name: chapter_id ? `Kapitel ${chapter_id}` : null,
  page_name: `Seite ${page_id}`, words, position: null, ...extra,
});
const finding = (typ, original, extra = {}) => ({ typ, original, korrektur: original + '!', erklaerung: 'weil', ...extra });
const check = (page_id, findings, extra = {}) => ({ page_id, errors_json: JSON.stringify(findings), ...extra });
const applied = (page_id, findings, extra = {}) => ({ page_id, applied_errors_json: JSON.stringify(findings), ...extra });

test('normalizeMode: nur die drei Modi, sonst open', () => {
  for (const m of MODES) assert.equal(normalizeMode(m), m);
  assert.equal(normalizeMode('bogus'), 'open');
  assert.equal(normalizeMode(undefined), 'open');
  assert.equal(normalizeMode(null), 'open');
});

test('open (Default) zaehlt nur Findings, die NICHT angenommen wurden', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000)],
    checks: [check(1, [finding('stil', 'A'), finding('stil', 'B'), finding('grammatik', 'C')], { id: 5 })],
    appliedRows: [applied(1, [finding('stil', 'A')], { id: 5 })],
  });
  assert.equal(r.mode, 'open');
  assert.equal(r.matrix[10].stil.count, 1);        // B bleibt offen, A ist angenommen
  assert.equal(r.matrix[10].grammatik.count, 1);
  assert.deepEqual(r.totals, { stil: 1, grammatik: 1 });
});

test('applied zaehlt die Union ueber ALLE Checks der Seite, dedupliziert per original', () => {
  // Kumulativ: der juengste Check kennt A nicht mehr, angenommen bleibt es doch.
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000)],
    checks: [check(1, [finding('stil', 'B')])],
    appliedRows: [
      applied(1, [finding('stil', 'A')]),
      applied(1, [finding('stil', 'A'), finding('grammatik', 'C')]), // A doppelt gemeldet
    ],
    mode: 'applied',
  });
  assert.equal(r.matrix[10].stil.count, 1, 'A nur einmal gezaehlt');
  assert.equal(r.matrix[10].grammatik.count, 1);
});

test('all zaehlt alle Findings des juengsten Checks, unabhaengig von applied', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000)],
    checks: [check(1, [finding('stil', 'A'), finding('stil', 'B')])],
    appliedRows: [applied(1, [finding('stil', 'A')])],
    mode: 'all',
  });
  assert.equal(r.matrix[10].stil.count, 2);
});

test('Dichte per1k rechnet gegen die GEPRUEFTEN Woerter, nicht gegen das ganze Kapitel', () => {
  // Zwei Seiten a 500 Woerter, nur Seite 1 geprueft, 2 Befunde. Gegen den
  // vollen Kapitelumfang (1000) waeren das 2.0/1k — die Haelfte der Wahrheit,
  // weil die ungeprueften 500 Woerter nichts ueber ihre Fehlerdichte sagen.
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 500), page(2, 10, 500)],
    checks: [check(1, [finding('stil', 'A'), finding('stil', 'B')])],
    appliedRows: [],
  });
  assert.equal(r.matrix[10].stil.per1k, 4, '2 Befunde auf 500 geprueften Woertern = 4.0/1k');
  assert.equal(r.matrix[10].stil.pages, 1, 'nur Seite 1 traegt den Typ');

  const ch = r.chapters.find(c => c.chapter_id === 10);
  assert.equal(ch.words, 1000, 'words bleibt der Umfang des Kapitels');
  assert.equal(ch.words_checked, 500, 'words_checked ist der Bezug der Dichte');

  // Voll geprueft: beide Groessen fallen zusammen, per1k unveraendert zur
  // alten Rechnung.
  const full = buildFehlerHeatmap({
    pages: [page(1, 10, 500), page(2, 10, 500)],
    checks: [check(1, [finding('stil', 'A'), finding('stil', 'B')]), check(2, [])],
    appliedRows: [],
  });
  assert.equal(full.matrix[10].stil.per1k, 2);

  const zero = buildFehlerHeatmap({
    pages: [page(1, 10, 0)],
    checks: [check(1, [finding('stil', 'A')])],
    appliedRows: [],
  });
  assert.equal(zero.matrix[10].stil.per1k, 0, 'kein Nenner → 0 statt Infinity');
});

test('ungeprueft ist nicht fehlerfrei: pages_checked zaehlt nur Seiten mit Check', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 100), page(2, 10, 100), page(3, 10, 100)],
    checks: [check(1, [])],
    appliedRows: [],
  });
  const ch = r.chapters.find(c => c.chapter_id === 10);
  assert.equal(ch.pages_total, 3);
  assert.equal(ch.pages_checked, 1);
  assert.equal(ch.words, 300);
});

test('Seiten ohne Kapitel landen unter __uncat__ und sortieren ans Ende', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, null, 100), page(2, 7, 100), page(3, 2, 100)],
    checks: [check(1, [finding('stil', 'A')]), check(2, [finding('stil', 'B')])],
    appliedRows: [],
  });
  assert.deepEqual(r.chapters.map(c => c.chapter_id), [2, 7, null]);
  assert.equal(r.matrix.__uncat__.stil.count, 1);
});

test('Kapitel stehen in Lesereihenfolge (position), nicht nach chapter_id', () => {
  // Buchorganizer-Fall: Kapitel 30 wurde nachtraeglich VOR Kapitel 10
  // einsortiert. `position` sagt die Lesereihenfolge, `chapter_id` die
  // Anlage-Reihenfolge — nach ID sortiert stuende die Heatmap quer zum Buch.
  const r = buildFehlerHeatmap({
    pages: [
      page(1, 10, 100, { position: 1 }),
      page(2, 30, 100, { position: 0 }),
      page(3, 20, 100, { position: 2 }),
    ],
    checks: [],
    appliedRows: [],
  });
  assert.deepEqual(r.chapters.map(c => c.chapter_id), [30, 10, 20]);
});

test('Kapitel ohne position haengen hinten und fallen auf die chapter_id zurueck', () => {
  const r = buildFehlerHeatmap({
    pages: [
      page(1, 40, 100),                    // position null
      page(2, 30, 100, { position: 5 }),
      page(3, 20, 100),                    // position null
      page(4, null, 100),                  // unkategorisiert
    ],
    checks: [],
    appliedRows: [],
  });
  assert.deepEqual(r.chapters.map(c => c.chapter_id), [30, 20, 40, null]);
});

test('details: pro Kapitel+Typ absteigend nach Anzahl, max 3 Beispiele je Seite', () => {
  const many = ['a', 'b', 'c', 'd', 'e'].map(o => finding('stil', o));
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 100), page(2, 10, 100)],
    checks: [check(1, many), check(2, [finding('stil', 'z')])],
    appliedRows: [],
  });
  const rows = r.details['10:stil'];
  assert.deepEqual(rows.map(x => x.count), [5, 1], 'absteigend');
  assert.equal(rows[0].samples.length, 3, 'Beispiele gedeckelt');
  assert.deepEqual(rows[0].samples[0], { original: 'a', korrektur: 'a!', erklaerung: 'weil', typ: 'stil' });
});

test('kaputtes JSON und Findings ohne Typ kippen die Antwort nicht', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 100), page(2, 10, 100)],
    checks: [
      { page_id: 1, errors_json: '{kein json' },
      { page_id: 2, errors_json: JSON.stringify([{ original: 'X' }, finding('stil', 'Y')]) },
    ],
    appliedRows: [{ page_id: 2, applied_errors_json: 'auch kaputt' }],
  });
  assert.equal(r.matrix[10].stil.count, 1);
  assert.equal(r.chapters[0].pages_checked, 2, 'kaputter Check zaehlt als geprueft');
});

test('leere Eingabe liefert eine wohlgeformte, leere Antwort', () => {
  const r = buildFehlerHeatmap({});
  assert.deepEqual(r, { mode: 'open', chapters: [], matrix: {}, totals: {}, own: [], details: {} });
});

test('open zaehlt Findings ohne original als offen (wie die Fassungs-Kennzahl)', () => {
  // Ohne `original` laesst sich nichts als angenommen erkennen — der Befund ist
  // also offen. Heatmap und Trend (lib/lektorat-metrics.js) zaehlen gleich.
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 100)],
    checks: [{ page_id: 1, errors_json: JSON.stringify([{ typ: 'stil' }]) }],
    appliedRows: [],
  });
  assert.equal(r.matrix[10].stil.count, 1);
});

test('open: Annahme aus aelterem Lauf, VOR dem juengsten gespeichert, verdeckt nichts', () => {
  // Der juengste Lauf hat den bereits korrigierten Text gesehen. Meldet er
  // dasselbe `original` erneut, ist das ein weiteres, echtes Vorkommen.
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000)],
    checks: [check(1, [finding('fuellwort', 'halt')], { id: 2, checked_at: '2026-05-02T10:00:00.000Z' })],
    appliedRows: [applied(1, [finding('fuellwort', 'halt')],
      { id: 1, checked_at: '2026-05-01T10:00:00.000Z', saved_at: '2026-05-01T11:00:00.000Z' })],
  });
  assert.equal(r.matrix[10].fuellwort.count, 1);
});

test('open: Annahme aus aelterem Lauf, NACH dem juengsten gespeichert, verdeckt', () => {
  // Aus der Historie heraus uebernommen, nachdem schon neu lektoriert war:
  // die Korrektur betrifft den Text, den der juengste Lauf gesehen hat.
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000)],
    checks: [check(1, [finding('fuellwort', 'halt')], { id: 2, checked_at: '2026-05-02T10:00:00.000Z' })],
    appliedRows: [applied(1, [finding('fuellwort', 'halt')],
      { id: 1, checked_at: '2026-05-01T10:00:00.000Z', saved_at: '2026-05-03T09:00:00.000Z' })],
  });
  assert.equal(r.matrix[10].fuellwort, undefined);
});

test('open: eine Annahme deckt genau einen gleichlautenden Befund', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000)],
    checks: [check(1, [finding('fuellwort', 'halt'), finding('fuellwort', 'halt')], { id: 3 })],
    appliedRows: [applied(1, [finding('fuellwort', 'halt')], { id: 3 })],
  });
  assert.equal(r.matrix[10].fuellwort.count, 1);
});

test('Nenner: Wortzahl des Laufs (page_checks.words), Abdeckung nach heutigem Umfang', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000), page(2, 10, 1000)],
    checks: [check(1, [finding('stil', 'A')], { words: 500 }), check(2, [], { words: null })],
    appliedRows: [],
  });
  const ch = r.chapters[0];
  assert.equal(ch.words_checked, 1500, 'Lauf-Woerter (500) + Fallback auf heute (1000)');
  assert.equal(ch.words_covered, 2000, 'heutiger Umfang der gepruefen Seiten');
});

test('per1k geht ungerundet raus — seltene Typen bleiben unterscheidbar', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 30000)],
    checks: [check(1, [finding('stil', 'A')])],
    appliedRows: [],
  });
  assert.ok(Math.abs(r.matrix[10].stil.per1k - 1 / 30) < 1e-9, 'nicht auf 0.0 gerundet');
});

test('Seite auf ein geloeschtes Kapitel faellt unter __uncat__ (Zeile kommt aus dem JOIN mit chapter_id null)', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, null, 100)],
    checks: [check(1, [finding('stil', 'A')])],
    appliedRows: [],
  });
  assert.equal(r.chapters[0].chapter_id, null);
  assert.equal(r.matrix.__uncat__.stil.count, 1);
});

// ── Gliederung: ein Oberkapitel deckt seinen Teilbaum ─────────────────────
// Prod-Anlass (22.12.): das Tagebuch hat 18 Oberkapitel ohne eigene Abschnitte
// über 183 Unterkapiteln — die Oberkapitel fehlten in der Heatmap ganz.

const outline = [
  { chapter_id: 1, chapter_name: 'Teil', parent_chapter_id: null, position: 0 },
  { chapter_id: 11, chapter_name: 'A', parent_chapter_id: 1, position: 1 },
  { chapter_id: 12, chapter_name: 'B', parent_chapter_id: 1, position: 2 },
  { chapter_id: 2, chapter_name: 'Solo', parent_chapter_id: null, position: 3 },
];

test('Gliederung: Oberkapitel ohne eigene Abschnitte bekommt eine Zeile mit der Summe seines Teilbaums', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 11, 1000), page(2, 12, 3000), page(3, 2, 500)],
    checks: [
      check(1, [finding('stil', 'A'), finding('grammatik', 'X')], { words: 1000 }),
      check(2, [finding('stil', 'B'), finding('stil', 'C')], { words: 3000 }),
    ],
    appliedRows: [],
    chapters: outline,
  });
  assert.deepEqual(r.chapters.map(c => [c.chapter_id, c.depth, c.parent_key, c.has_children]), [
    [1, 1, null, true], [11, 2, '1', false], [12, 2, '1', false], [2, 1, null, false],
  ]);
  const teil = r.chapters[0];
  assert.equal(teil.chapter_name, 'Teil');
  assert.equal(teil.pages_total, 2);
  assert.equal(teil.pages_checked, 2);
  assert.equal(teil.words_checked, 4000);
  assert.equal(r.matrix[1].stil.count, 3);
  assert.equal(r.matrix[1].stil.pages, 2);
  assert.equal(r.matrix[1].stil.per1k, 3 / 4000 * 1000);
  // Detail des Oberkapitels: die Abschnitte seines Teilbaums.
  assert.deepEqual(r.details['1:stil'].map(d => d.page_id), [2, 1]);
});

test('Gliederung: die Summen des Buchs zählen jeden Befund einmal, nicht je Ebene', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 11, 1000), page(2, 12, 3000)],
    checks: [check(1, [finding('stil', 'A')]), check(2, [finding('stil', 'B')])],
    appliedRows: [],
    chapters: outline,
  });
  assert.deepEqual(r.totals, { stil: 2 });
});

test('Gliederung: ohne Kapitelliste bleibt die Heatmap flach (Tiefe 1)', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000), page(2, null, 100)],
    checks: [check(1, [finding('stil', 'A')])],
    appliedRows: [],
  });
  assert.deepEqual(r.chapters.map(c => [c.chapter_id, c.depth, c.has_children]), [[10, 1, false], [null, 1, false]]);
});

test('own: Eigenwerte je Kapitel, jeder Befund genau einmal (Summen gehen hierüber)', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 1, 500), page(2, 11, 1000), page(3, 11, 100)],
    checks: [check(1, [finding('stil', 'A')]), check(2, [finding('stil', 'B'), finding('grammatik', 'C')])],
    chapters: outline,
  });
  assert.deepEqual(r.own, [
    { chapter_id: 1, pages_total: 1, pages_checked: 1, words: 500, words_checked: 500, typen: { stil: 1 }, pages: { 1: 1 } },
    { chapter_id: 11, pages_total: 2, pages_checked: 1, words: 1100, words_checked: 1000, typen: { stil: 1, grammatik: 1 }, pages: { 2: 2 } },
  ]);
});

test('buildFehlerHeatmapPaced: gleiche Antwort, Pause je Abschnitt, details abschaltbar', async () => {
  const pages = [page(1, 11, 1000), page(2, 12, 3000), page(3, 2, 500)];
  const checks = [check(1, [finding('stil', 'A')]), check(2, [finding('stil', 'B')])];
  const source = { pages, chapters: outline, checkFor: id => checks.find(c => c.page_id === id), appliedFor: () => [] };
  let pauses = 0;
  const timing = {};
  const pace = async () => { pauses++; };
  const full = buildFehlerHeatmap({ pages, checks, chapters: outline });
  assert.deepEqual(await buildFehlerHeatmapPaced(source, { mode: 'open', pace, timing }), full);
  assert.ok(pauses >= pages.length, `nur ${pauses} Pausen`);
  assert.ok(timing.busyMs >= 0);
  const { details, ...rest } = full;
  assert.deepEqual(await buildFehlerHeatmapPaced(source, { mode: 'open', details: false, pace }), rest);
});

test('leere Abschnitte zählen nicht zur Abdeckung (wie lektoratCoverage)', () => {
  const r = buildFehlerHeatmap({
    pages: [page(1, 10, 1000), page(2, 10, 0, { leer: 1 }), page(3, 10, 0, { leer: 1 })],
    checks: [check(1, []), check(3, [])],
  });
  assert.equal(r.chapters[0].pages_total, 1);
  assert.equal(r.chapters[0].pages_checked, 1);
});
