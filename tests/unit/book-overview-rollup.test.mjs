// Tests für Sub-Kapitel-Rollup auf Wurzel-Kapitel.
// Buchorganizer + Sidebar + PDF zeigen die volle Hierarchie; Buch-Overview-Tiles
// aggregieren stattdessen auf Top-Level-Kapitel (Sub-Kapitel-Werte addieren
// sich zum Root). Hier abgesichert: Distribution, Findings, LektoratTime,
// Figuren-Matrix, Orte-Matrix, chapter_count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bookOverviewMethods } from '../../public/js/book-overview.js';

// Nav-State (tree/pages) lebt in Alpine.store('nav') (kein Root-Proxy mehr). Die
// Tests setzen weiterhin globalThis.window.__app.{tree,pages}; dieser Shim
// aliassiert store('nav') darauf, sodass die Methoden ihre Nav-Daten finden.
globalThis.Alpine = { store: (n) => (n === 'nav' ? (globalThis.window?.__app || {}) : {}) };

// Tree-Shape spiegelt tree.js#loadPages: flach, depth-annotiert, parent_id.
// Buch hat:
//   Root A (id=1, depth=1) — pages 100, 101
//     Sub A1 (id=2, depth=2, parent=1) — pages 110, 111
//     Sub A2 (id=3, depth=2, parent=1) — pages 120
//       Sub A2a (id=4, depth=3, parent=3) — pages 130
//   Root B (id=5, depth=1) — pages 200
function makeTree() {
  return [
    { type: 'chapter', id: 1, name: 'Root A', depth: 1, parent_id: null,
      pages: [{ id: 100 }, { id: 101 }] },
    { type: 'chapter', id: 2, name: 'Sub A1', depth: 2, parent_id: 1,
      pages: [{ id: 110 }, { id: 111 }] },
    { type: 'chapter', id: 3, name: 'Sub A2', depth: 2, parent_id: 1,
      pages: [{ id: 120 }] },
    { type: 'chapter', id: 4, name: 'Sub A2a', depth: 3, parent_id: 3,
      pages: [{ id: 130 }] },
    { type: 'chapter', id: 5, name: 'Root B', depth: 1, parent_id: null,
      pages: [{ id: 200 }] },
    // Solo-Wrapper (Spezialseite ohne Kapitel) — muss ignoriert werden
    { type: 'chapter', id: 'solo-999', name: 'Vorwort', depth: 1, parent_id: null,
      solo: true, pages: [{ id: 999 }] },
  ];
}

function makeCtx(tree) {
  globalThis.window = { __app: { tree, tokEsts: {}, pages: [] } };
  return { _memos: {}, ...bookOverviewMethods };
}

test('_chapterRollup: rootOf folgt parent_id-Kette bis depth=1', () => {
  const ctx = makeCtx(makeTree());
  const { roots, rootOf } = ctx._chapterRollup();
  assert.equal(roots.length, 2, 'nur zwei Top-Level-Kapitel');
  assert.deepEqual(roots.map(r => r.id), [1, 5]);
  assert.equal(rootOf(2).id, 1);
  assert.equal(rootOf(3).id, 1);
  assert.equal(rootOf(4).id, 1, 'depth-3 rollt zu depth-1');
  assert.equal(rootOf(5).id, 5);
  assert.equal(rootOf(999), null, 'solo-Wrapper nicht im rollup');
});

test('overviewChapterDistribution: Sub-Kapitel-Chars summieren zum Root', () => {
  const tree = makeTree();
  const tokEsts = {
    100: { chars: 1000, words: 200 }, 101: { chars: 500, words: 100 },
    110: { chars: 300, words: 60 }, 111: { chars: 200, words: 40 },
    120: { chars: 800, words: 160 },
    130: { chars: 100, words: 20 },
    200: { chars: 2000, words: 400 },
  };
  globalThis.window = { __app: { tree, tokEsts, pages: [] } };
  const ctx = { _memos: {}, ...bookOverviewMethods };
  const dist = ctx.overviewChapterDistribution();
  assert.equal(dist.length, 2);
  const a = dist.find(r => r.id === 1);
  const b = dist.find(r => r.id === 5);
  assert.equal(a.chars, 1000 + 500 + 300 + 200 + 800 + 100, 'Root A inkl. aller Subs');
  assert.equal(a.words, 200 + 100 + 60 + 40 + 160 + 20);
  assert.equal(a.pages, 6, '2 + 2 + 1 + 1');
  assert.equal(b.chars, 2000);
  assert.equal(b.pages, 1);
});

test('overviewChapterFindings: heat.matrix-rows auf Root gemerged', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewHeat = {
    chapters: [
      { chapter_id: 1, chapter_name: 'Root A', words: 300, words_checked: 300, pages_total: 2, pages_checked: 2 },
      { chapter_id: 2, chapter_name: 'Sub A1', words: 100, words_checked: 60, pages_total: 2, pages_checked: 1 },
      { chapter_id: 4, chapter_name: 'Sub A2a', words: 20, words_checked: 20, pages_total: 1, pages_checked: 1 },
      { chapter_id: 5, chapter_name: 'Root B', words: 400, pages_total: 1, pages_checked: 0 },
    ],
    matrix: {
      1: { stil: { count: 3 }, grammatik: { count: 1 } },
      2: { stil: { count: 2 } },
      4: { grammatik: { count: 5 } },
      5: {},
    },
  };
  const out = ctx.overviewChapterFindings();
  const a = out.find(r => r.id === 1);
  const b = out.find(r => r.id === 5);
  // Root A: 4 + 2 + 5 = 11
  assert.equal(a.count, 11);
  assert.equal(a.words, 300 + 100 + 20);
  assert.equal(a.pages_total, 2 + 2 + 1);
  assert.equal(a.pages_checked, 2 + 1 + 1);
  // Dichte nur über die geprüften Wörter: 11 Befunde / 380 Wörter.
  assert.equal(a.words_checked, 300 + 60 + 20);
  assert.equal(a.per1k, Math.round((11 / 380) * 1000 * 10) / 10);
  // Ungeprüfte Kapitel (pages_checked = 0) fallen aus dem Output.
  assert.equal(b, undefined, 'ungeprüfte Kapitel werden gefiltert');
  assert.equal(out.length, 1);
});

test('overviewChapterLektoratTime: per_chapter-rows auf Root summiert', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewLektoratTime = {
    per_chapter: [
      { chapter_id: 1, seconds: 100, pages_count: 2 },
      { chapter_id: 2, seconds: 50, pages_count: 2 },
      { chapter_id: 3, seconds: 30, pages_count: 1 },
      { chapter_id: 4, seconds: 20, pages_count: 1 },
      { chapter_id: 5, seconds: 200, pages_count: 1 },
    ],
  };
  const out = ctx.overviewChapterLektoratTime();
  // Kapitel ohne erfasste Zeit fallen raus; hier haben beide Roots Zeit.
  const a = out.find(r => r.id === 1);
  const b = out.find(r => r.id === 5);
  assert.equal(a.seconds, 100 + 50 + 30 + 20);
  assert.equal(a.pages_count, 2 + 2 + 1 + 1);
  assert.equal(b.seconds, 200);
});

test('overviewLektoratTime: Name-Fallback für rows ohne chapter_id', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewLektoratTime = {
    per_chapter: [
      { chapter_name: 'Sub A2', seconds: 60, pages_count: 1 },
      { chapter_name: 'Root B', seconds: 90, pages_count: 1 },
    ],
  };
  const out = ctx.overviewChapterLektoratTime();
  assert.equal(out.find(r => r.id === 1)?.seconds, 60, 'Sub A2 via Name → Root A');
  assert.equal(out.find(r => r.id === 5)?.seconds, 90);
});

test('overviewFigurePresence: Szenen aus Sub-Kapiteln in Root-Spalte', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewFiguren = [
    { id: 'f1', name: 'Anna', kurzname: 'Anna' },
    { id: 'f2', name: 'Bert', kurzname: 'Bert' },
  ];
  ctx.overviewSzenen = [
    { chapter_id: 1, fig_ids: ['f1'] },
    { chapter_id: 2, fig_ids: ['f1', 'f2'] },
    { chapter_id: 4, fig_ids: ['f1'] },
    { chapter_id: 5, fig_ids: ['f2'] },
  ];
  const out = ctx.overviewFigurePresence();
  assert.equal(out.rows.length, 2, 'nur zwei Root-Zeilen');
  const rowA = out.rows.find(r => r.id === 1);
  const rowB = out.rows.find(r => r.id === 5);
  const cellAnnaA = rowA.cells.find(c => c.id === 'f1');
  const cellAnnaB = rowB.cells.find(c => c.id === 'f1');
  assert.equal(cellAnnaA.value, 3, 'Anna: 1 (Root) + 1 (Sub A1) + 1 (Sub A2a)');
  assert.equal(cellAnnaB.value, 0);
  const cellBertA = rowA.cells.find(c => c.id === 'f2');
  assert.equal(cellBertA.value, 1);
});

test('overviewFigurePresence: Hauptfiguren vorn, Einmal-Statisten füllen auf', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewFiguren = [
    { id: 'haupt', name: 'Anna', kurzname: 'Anna' },
    { id: 'statist', name: 'Kellner', kurzname: 'Kellner' },
  ];
  ctx.overviewSzenen = [
    { chapter_id: 1, fig_ids: ['haupt'] },
    { chapter_id: 5, fig_ids: ['haupt'] },
    { chapter_id: 1, fig_ids: ['statist'] },
  ];
  const out = ctx.overviewFigurePresence();
  assert.deepEqual(out.cols.map(f => f.id), ['haupt', 'statist'], 'mehrfach auftretende Figur zuerst');
});

test('overviewTopFiguren: Figuren mit mehreren Szenen stehen vorn', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewFiguren = [
    { id: 'haupt', name: 'Anna', kurzname: 'Anna' },
    { id: 'statist', name: 'Kellner', kurzname: 'Kellner' },
  ];
  ctx.overviewSzenen = [
    { chapter_id: 1, fig_ids: ['haupt'] },
    { chapter_id: 5, fig_ids: ['haupt'] },
    { chapter_id: 1, fig_ids: ['statist'] },
  ];
  assert.deepEqual(ctx.overviewTopFiguren().map(f => f.id), ['haupt', 'statist']);
});

test('overviewOrtPresence: location-Kapitel-rows aggregiert', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewOrte = [
    {
      id: 'o1', name: 'Wald', typ: 'natur',
      kapitel: [
        { chapter_id: 1, name: 'Root A', haeufigkeit: 2 },
        { chapter_id: 2, name: 'Sub A1', haeufigkeit: 3 },
        { chapter_id: 4, name: 'Sub A2a', haeufigkeit: 1 },
        { chapter_id: 5, name: 'Root B', haeufigkeit: 4 },
      ],
    },
  ];
  const out = ctx.overviewOrtPresence();
  assert.equal(out.rows.length, 2);
  const rowA = out.rows.find(r => r.id === 1);
  const rowB = out.rows.find(r => r.id === 5);
  assert.equal(rowA.cells[0].value, 2 + 3 + 1, 'Wald: Root + Sub A1 + Sub A2a');
  assert.equal(rowB.cells[0].value, 4);
});

test('overviewOrtPresence: wiederkehrende Orte vorn, Einmal-Nennungen füllen auf', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  // Ein wiederkehrender Ort (2 Kapitel) + zwei Einmal-Nennungen aus demselben Kapitel.
  ctx.overviewOrte = [
    { id: 'wieder', name: 'Marktplatz', typ: 'andere', kapitel: [
      { chapter_id: 1, name: 'Root A', haeufigkeit: 1 },
      { chapter_id: 5, name: 'Root B', haeufigkeit: 1 },
    ] },
    { id: 'einmal1', name: 'Gasse', typ: 'andere', kapitel: [
      { chapter_id: 1, name: 'Root A', haeufigkeit: 1 },
    ] },
    { id: 'einmal2', name: 'Brunnen', typ: 'andere', kapitel: [
      { chapter_id: 1, name: 'Root A', haeufigkeit: 1 },
    ] },
  ];
  const out = ctx.overviewOrtPresence();
  assert.deepEqual(out.cols.map(p => p.id), ['wieder', 'einmal1', 'einmal2'], 'mehrfach erwähnter Ort zuerst');
});

test('overviewOrtPresence: Fallback zeigt Einmal-Nennungen, wenn kein Ort wiederkehrt', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewOrte = [
    { id: 'a', name: 'Gasse', typ: 'andere', kapitel: [{ chapter_id: 1, name: 'Root A', haeufigkeit: 1 }] },
    { id: 'b', name: 'Brunnen', typ: 'andere', kapitel: [{ chapter_id: 5, name: 'Root B', haeufigkeit: 1 }] },
  ];
  const out = ctx.overviewOrtPresence();
  assert.equal(out.cols.length, 2, 'Fallback: beide Einmal-Orte sichtbar');
});

test('overviewTopOrte: mehrfach erwähnte Schauplätze stehen vorn', () => {
  const tree = makeTree();
  const ctx = makeCtx(tree);
  ctx.overviewOrte = [
    { id: 'wieder', name: 'Marktplatz', kapitel: [
      { chapter_id: 1, name: 'Root A', haeufigkeit: 1 },
      { chapter_id: 5, name: 'Root B', haeufigkeit: 1 },
    ] },
    { id: 'einmal', name: 'Gasse', kapitel: [{ chapter_id: 1, name: 'Root A', haeufigkeit: 1 }] },
  ];
  assert.deepEqual(ctx.overviewTopOrte().map(o => o.id), ['wieder', 'einmal']);
});

test('overviewLatest.chapter_count: Sub-Kapitel zählen nicht eigenständig', () => {
  const tree = makeTree();
  // Pages mit chapter_id — quer durch Hierarchie
  const pages = [
    { id: 100, chapter_id: 1 }, { id: 101, chapter_id: 1 },
    { id: 110, chapter_id: 2 }, { id: 111, chapter_id: 2 },
    { id: 120, chapter_id: 3 },
    { id: 130, chapter_id: 4 },
    { id: 200, chapter_id: 5 },
  ];
  const tokEsts = Object.fromEntries(pages.map(p => [p.id, { chars: 100, words: 20 }]));
  globalThis.window = { __app: { tree, tokEsts, pages } };
  const ctx = { _memos: {}, overviewStats: [], ...bookOverviewMethods };
  const latest = ctx.overviewLatest();
  assert.equal(latest.chapter_count, 2, 'zwei Roots — nicht fünf');
});

test('overviewLatest: Buch ohne Abschnitte zeigt Live-Null statt eines älteren Snapshots', () => {
  // Frisch angelegt: ein leeres Kapitel, kein Abschnitt; der Cron-Snapshot ist
  // von gestern und kennt das Kapitel noch nicht.
  const tree = [{ type: 'chapter', id: 7, depth: 1, parent_id: null, solo: false, pages: [] }];
  globalThis.window = { __app: { tree, tokEsts: {}, pages: [], treeLoading: false } };
  const ctx = { _memos: {}, overviewStats: [{ recorded_at: '2026-10-17', chars: 0, chapter_count: 0 }], ...bookOverviewMethods };
  const latest = ctx.overviewLatest();
  assert.equal(latest.fromSnapshot, false, 'kein «Stand: gestern»');
  assert.equal(latest.chars, 0);
  assert.equal(latest.chapter_count, 1, 'leeres Top-Level-Kapitel zählt');
  assert.equal(ctx.overviewSnapshotAsOf(), '');
});

// Ausgeschlossene Kapitel (`excluded`, kaskadiert auf Unterkapitel) fehlen in
// allen Kapitel-Kacheln; die Hero-Gliederung zählt sie weiter.
function distTokEsts() {
  return {
    100: { chars: 1000 }, 101: { chars: 500 },
    110: { chars: 300 }, 111: { chars: 200 },
    120: { chars: 800 }, 130: { chars: 100 },
    200: { chars: 2000 },
  };
}

test('ausgeschlossenes Unterkapitel: Zeichen fehlen in der Verteilung (inkl. Unter-Unterkapitel)', () => {
  const tree = makeTree();
  tree.find(c => c.id === 3).excluded = true; // Sub A2 + darunter Sub A2a
  globalThis.window = { __app: { tree, tokEsts: distTokEsts(), pages: [] } };
  const ctx = { _memos: {}, ...bookOverviewMethods };
  const a = ctx.overviewChapterDistribution().find(r => r.id === 1);
  assert.equal(a.chars, 1000 + 500 + 300 + 200, 'Sub A2 (800) und Sub A2a (100) fehlen');
  assert.equal(a.pages, 4);
});

test('ausgeschlossenes Wurzel-Kapitel: fehlt als Zeile in Verteilung und Präsenz-Matrix', () => {
  const tree = makeTree();
  tree.find(c => c.id === 5).excluded = true;
  globalThis.window = { __app: { tree, tokEsts: distTokEsts(), pages: [] } };
  const ctx = { _memos: {}, ...bookOverviewMethods };
  assert.deepEqual(ctx.overviewChapterDistribution().map(r => r.id), [1]);
  ctx.overviewOrte = [
    { id: 'o', name: 'Markt', kapitel: [
      { chapter_id: 1, name: 'Root A', haeufigkeit: 2 },
      { chapter_id: 5, name: 'Root B', haeufigkeit: 9 },
    ] },
  ];
  const m = ctx.overviewOrtPresence();
  assert.deepEqual(m.rows.map(r => r.id), [1]);
  assert.equal(m.rows[0].cells[0].value, 2);
});

test('Ausschluss in place umgeschaltet → Rollup rechnet neu (Signatur in den Deps)', () => {
  const tree = makeTree();
  globalThis.window = { __app: { tree, tokEsts: distTokEsts(), pages: [] } };
  const ctx = { _memos: {}, ...bookOverviewMethods };
  assert.equal(ctx.overviewChapterDistribution().length, 2);
  tree.find(c => c.id === 5).excluded = true; // gleiche tree-Referenz
  assert.equal(ctx.overviewChapterDistribution().length, 1);
});

test('overviewLatest.chapter_count zählt ausgeschlossene Kapitel mit', () => {
  const tree = makeTree();
  tree.find(c => c.id === 5).excluded = true;
  const pages = [{ id: 100, chapter_id: 1 }, { id: 200, chapter_id: 5 }];
  const tokEsts = { 100: { chars: 10 }, 200: { chars: 20 } };
  globalThis.window = { __app: { tree, tokEsts, pages } };
  const ctx = { _memos: {}, overviewStats: [], ...bookOverviewMethods };
  assert.equal(ctx.overviewLatest().chapter_count, 2);
});

// Gleichnamige Unterkapitel in zwei Teilen: «Einleitung» in Root A (id 2) und
// Root B (id 6). Name→Kapitel wäre geraten — der Rollup kennt den Namen nicht.
function treeWithDupNames() {
  const tree = makeTree();
  tree.find(c => c.id === 2).name = 'Einleitung';
  tree.push({ type: 'chapter', id: 6, name: 'Einleitung', depth: 2, parent_id: 5, pages: [{ id: 210 }] });
  return tree;
}

test('Rollup: doppelter Kapitelname löst nicht über den Namen auf', () => {
  const ctx = makeCtx(treeWithDupNames());
  const { rootOfName, rootOf } = ctx._chapterRollup();
  assert.equal(rootOfName('Einleitung'), null);
  assert.equal(rootOfName('Sub A2').id, 1, 'eindeutige Namen bleiben auflösbar');
  assert.equal(rootOf(6).id, 5, 'per ID eindeutig');
});

test('Präsenz: Fundstelle mit ID im ausgeschlossenen Teil fällt nicht per Namen in einen anderen', () => {
  const tree = treeWithDupNames();
  tree.find(c => c.id === 5).excluded = true; // Root B samt Unterkapitel id 6
  const ctx = makeCtx(tree);
  ctx.overviewOrte = [{ id: 'o', name: 'Markt', kapitel: [
    { chapter_id: 1, name: 'Root A', haeufigkeit: 2 },
    // ID zeigt ins ausgeschlossene Kapitel, der mitgelieferte Name auf Root A.
    { chapter_id: 6, name: 'Root A', haeufigkeit: 7 },
  ] }];
  const m = ctx.overviewOrtPresence();
  assert.equal(m.rows[0].cells[0].value, 2);
});

test('Präsenz: Name-Fallback nur ohne ID', () => {
  const ctx = makeCtx(makeTree());
  ctx.overviewOrte = [{ id: 'o', name: 'Markt', kapitel: [
    { chapter_id: null, name: 'Sub A1', haeufigkeit: 3 },
    { chapter_id: 9999, name: 'Root B', haeufigkeit: 5 }, // gelöschte ID
  ] }];
  const m = ctx.overviewOrtPresence();
  assert.deepEqual(m.rows.map(r => r.cells[0].value), [3, 0]);
});

test('Top-Listen: Fundstellen in ausgeschlossenen Kapiteln zählen nicht', () => {
  const tree = makeTree();
  tree.find(c => c.id === 3).excluded = true; // Sub A2 + Sub A2a
  const ctx = makeCtx(tree);
  ctx.overviewOrte = [
    { id: 'a', name: 'Hafen', kapitel: [{ chapter_id: 4, name: 'Sub A2a', haeufigkeit: 9 }] },
    { id: 'b', name: 'Markt', kapitel: [{ chapter_id: 1, name: 'Root A', haeufigkeit: 2 }] },
  ];
  assert.deepEqual(ctx.overviewTopOrte().map(o => [o.id, o.total]), [['b', 2]], 'Hafen nur im ausgeschlossenen Kapitel');
  ctx.overviewSongs = [{ id: 's', titel: 'Lied', kapitel: [
    { chapter_id: 3, name: 'Sub A2', haeufigkeit: 4 }, { chapter_id: 5, name: 'Root B', haeufigkeit: 1 },
  ] }];
  assert.equal(ctx.overviewTopSongs()[0].total, 1);
  ctx.overviewFiguren = [{ id: 'f1', name: 'Anna' }, { id: 'f2', name: 'Ben' }];
  ctx.overviewSzenen = [
    { chapter_id: 4, fig_ids: ['f1'] }, { chapter_id: 4, fig_ids: ['f1'] },
    { chapter_id: 1, fig_ids: ['f2'] },
  ];
  assert.deepEqual(ctx.overviewTopFiguren().map(f => [f.id, f.mentions]), [['f2', 1]], 'Anna nur in ausgeschlossenen Szenen');
});

test('Findings: Zeile mit unbekannter ID fällt nicht per Namen in ein Kapitel', () => {
  const ctx = makeCtx(makeTree());
  ctx.overviewHeat = {
    chapters: [
      { chapter_id: 1, chapter_name: 'Root A', pages_checked: 1, pages_total: 1, words: 100, words_checked: 100 },
      { chapter_id: 9999, chapter_name: 'Root B', pages_checked: 1, pages_total: 1, words: 100, words_checked: 100 },
    ],
    matrix: { 1: { stil: { count: 2 } }, 9999: { stil: { count: 5 } } },
  };
  assert.deepEqual(ctx.overviewChapterFindings().map(r => [r.id, r.count]), [[1, 2]]);
});

test('overviewShowsOtherBook: nur beim Buchwechsel, nicht beim Refresh desselben Buchs', () => {
  const ctx = makeCtx(makeTree());
  Object.assign(ctx, { overviewLoading: true, overviewBookId: 2, overviewDataBookId: 1 });
  assert.equal(ctx.overviewShowsOtherBook(), true);
  ctx.overviewDataBookId = 2;
  assert.equal(ctx.overviewShowsOtherBook(), false);
  Object.assign(ctx, { overviewLoading: false, overviewDataBookId: 1 });
  assert.equal(ctx.overviewShowsOtherBook(), false);
});

test('Szenen-Zahl und -Wertung: Szenen in ausgeschlossenen Kapiteln zählen nicht', () => {
  const tree = makeTree();
  tree.find(c => c.id === 3).excluded = true; // Sub A2 + Sub A2a
  const ctx = makeCtx(tree);
  ctx.overviewSzenen = [
    { chapter_id: 4, wertung: 'stark' },
    { chapter_id: 1, wertung: 'schwach' },
    { chapter_id: null, kapitel: 'Sub A2', wertung: 'mittel' },
  ];
  assert.equal(ctx.overviewSzenenCount(), 1);
  assert.deepEqual(ctx.overviewSzenenWertung(), { stark: 0, mittel: 0, schwach: 1, ohne: 0 });
});

test('Analyse-Hinweis: Szenen nur in ausgeschlossenen Kapiteln heissen nicht «nie analysiert»', () => {
  const tree = makeTree();
  tree.find(c => c.id === 3).excluded = true;
  const ctx = makeCtx(tree);
  window.__app.pages = [{ id: 120 }];
  ctx.overviewForbidden = [];
  ctx.overviewSzenen = [{ chapter_id: 4, wertung: 'stark' }];
  assert.equal(ctx.overviewNeedsAnalysis(), false);
});

test('_chapterRollup: Zyklus in parent_id hängt nicht', () => {
  const tree = [
    { type: 'chapter', id: 1, name: 'A', parent_id: 2, pages: [] },
    { type: 'chapter', id: 2, name: 'B', parent_id: 1, pages: [] },
  ];
  const ctx = makeCtx(tree);
  assert.doesNotThrow(() => ctx._chapterRollup().anyRootOf(1));
});

test('overviewIsEmptyBook: nur fertig geladenes Buch ohne Abschnitte', () => {
  const ctx = makeCtx(makeTree());
  ctx.overviewLoading = false;
  window.__app.treeLoading = false;
  window.__app.pages = [];
  assert.equal(ctx.overviewIsEmptyBook(), true);
  window.__app.treeLoading = true;
  assert.equal(ctx.overviewIsEmptyBook(), false, 'Baum lädt noch');
  window.__app.treeLoading = false;
  ctx.overviewLoading = true;
  assert.equal(ctx.overviewIsEmptyBook(), false, 'Übersicht lädt noch');
  ctx.overviewLoading = false;
  window.__app.pages = [{ id: 1 }];
  assert.equal(ctx.overviewIsEmptyBook(), false);
});
