'use strict';
// routes/jobs/komplett/phases/orte.js — Phase 3 (Orte) der Komplettanalyse.
//
// Abgesichert wird, was den Job abbrechen oder Verknüpfungen still verlieren liess:
//   * KI-Konsolidierung liefert doppelte ort_N → UNIQUE(book_id, loc_id, user_email)
//     → id wird IMMER neu vergeben (beide KI-Pfade, wie bei den Songs).
//   * Serieller KI-Pfad (ohne Prefetch, lokale Provider) löst figuren_namen auf.
//   * Output-Cap im maxTokens-Slot (9. Argument), nicht im expectedChars-Slot.
//   * Varianten, die in einem Ort aufgegangen sind, bleiben über ortNamen auflösbar.
//   * Regelbasierter Fallback vereinigt Kapitel.

const test = require('node:test');
const assert = require('node:assert/strict');
const { karte } = require('./_helpers/namens-karte');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-orte-phase3');

require('../../db/migrations');
const { db } = require('../../db/connection');
const {
  runPhase3, buildFallbackOrte, buildOrtNameLookup, ortAliasesFromSources,
} = require('../../routes/jobs/komplett/phases/orte');

const USER = 'autor@x.ch';
const NOW = new Date().toISOString();
const log = { info() {}, warn() {} };
let seq = 0;

function newBook() {
  const bookId = 7700 + (++seq);
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, USER);
  const chapterId = 77000 + (++seq);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(chapterId, bookId, 'Kapitel 1', 0, NOW);
  return { bookId, chapterId };
}

function makeCtx(bookId, chapterId, callImpl) {
  const calls = [];
  return {
    calls,
    ctx: {
      jobId: 'test-job', bookIdInt: bookId, email: USER, tok: { in: 0, out: 0 }, log,
      bookName: 'Testbuch', effectiveProvider: 'ollama', warnings: [],
      idMaps: { chNameToId: { 'Kapitel 1': chapterId }, pageNameToIdByChapter: {} },
      prompts: {
        buildLocationsConsolidationPrompt: () => 'prompt',
        SCHEMA_ORTE_KONSOL: { type: 'object' },
      },
      sys: { SYSTEM_ORTE_BLOCKS: [] },
      call: async (...args) => { calls.push(args); return callImpl(...args); },
    },
  };
}

test('runPhase3 seriell: doppelte ort_N der KI werden neu nummeriert, figuren_namen aufgelöst, Cap im maxTokens-Slot', async () => {
  const { bookId, chapterId } = newBook();
  const { ctx, calls } = makeCtx(bookId, chapterId, () => ({
    orte: [
      { id: 'ort_1', name: 'Burg Falkenstein', typ: 'GEBAEUDE', figuren_namen: ['Anna'], kapitel: ['Kapitel 1'] },
      { id: 'ort_1', name: 'Marktplatz', typ: 'ANDERE', figuren_namen: ['Bert'], kapitel: ['Kapitel 1'] },
    ],
  }));
  const chapterOrte = [{ kapitel: 'Kapitel 1', orte: [{ name: 'Burg Falkenstein' }, { name: 'Marktplatz' }] }];
  const { orte, ortNamen } = await runPhase3(ctx, chapterOrte, [], false,
    karte({ Anna: 'fig_1', Bert: 'fig_2' }));

  assert.deepEqual(orte.map(o => o.id), ['ort_1', 'ort_2']);
  assert.deepEqual(orte.map(o => o.figuren), [['fig_1'], ['fig_2']]);
  assert.equal(ortNamen.finde('Marktplatz'), 'ort_2');
  const rows = db.prepare('SELECT loc_id FROM locations WHERE book_id = ? ORDER BY loc_id').all(bookId);
  assert.deepEqual(rows.map(r => r.loc_id), ['ort_1', 'ort_2']);

  assert.equal(calls.length, 1);
  const args = calls[0];
  assert.equal(args[6], null, 'expectedChars-Slot bleibt frei');
  assert.ok(Number.isFinite(args[8]) && args[8] > 0, 'Cap steht im maxTokens-Slot');
});

test('runPhase3 prefetched: doppelte ort_N werden ebenfalls neu nummeriert', async () => {
  const { bookId, chapterId } = newBook();
  const { ctx } = makeCtx(bookId, chapterId, () => { throw new Error('darf nicht rufen'); });
  const prefetchedOrteRaw = { orte: [
    { id: 'ort_3', name: 'Kirche', figuren_namen: [] },
    { id: 'ort_3', name: 'Schule', figuren_namen: [] },
  ] };
  const { orte } = await runPhase3(ctx, [], [], false, karte(), { prefetchedOrteRaw });
  assert.deepEqual(orte.map(o => o.id), ['ort_1', 'ort_2']);
});

test('runPhase3 Single-Pass: im Dedup aufgegangene Variante bleibt auflösbar', async () => {
  const { bookId, chapterId } = newBook();
  const { ctx } = makeCtx(bookId, chapterId, () => { throw new Error('kein Call im Single-Pass'); });
  const chapterOrte = [{ kapitel: '', orte: [
    { name: 'Mathys AG', typ: 'GEBAEUDE' },
    { name: 'Mathys AG Produktionsstätte Bettlach', typ: 'GEBAEUDE' },
  ] }];
  const { orte, ortNamen } = await runPhase3(ctx, chapterOrte, [], true, karte());
  assert.equal(orte.length, 1);
  assert.equal(ortNamen.finde('Mathys AG'), orte[0].id);
  assert.equal(ortNamen.finde('mathys ag'), orte[0].id);
});

test('runPhase3 Multi-Pass: doppelt gelieferter Ort der KI wird zusammengeführt, Variante bleibt auflösbar', async () => {
  const { bookId, chapterId } = newBook();
  const { ctx } = makeCtx(bookId, chapterId, () => ({
    orte: [
      { name: 'Mathys AG', typ: 'GEBAEUDE', figuren_namen: ['Anna'], kapitel: ['Kapitel 1'] },
      { name: 'Mathys AG Produktionsstätte Bettlach', typ: 'GEBAEUDE', figuren_namen: ['Bert'], kapitel: ['Kapitel 1'] },
      { name: 'Marktplatz', typ: 'ANDERE', figuren_namen: [], kapitel: ['Kapitel 1'] },
    ],
  }));
  const chapterOrte = [{ kapitel: 'Kapitel 1', orte: [{ name: 'Mathys AG' }, { name: 'Marktplatz' }] }];
  const { orte, ortNamen } = await runPhase3(ctx, chapterOrte, [], false,
    karte({ Anna: 'fig_1', Bert: 'fig_2' }));
  assert.equal(orte.length, 2, 'keine Dublette');
  const mathys = orte.find(o => o.name.startsWith('Mathys'));
  assert.deepEqual([...mathys.figuren].sort(), ['fig_1', 'fig_2'], 'Figuren beider Varianten');
  assert.equal(ortNamen.finde('Mathys AG'), mathys.id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM locations WHERE book_id = ?').get(bookId).n, 2);
});

test('runPhase3 Fallback: Varianten über Kapitel hinweg werden zusammengeführt', async () => {
  const { bookId, chapterId } = newBook();
  const { ctx } = makeCtx(bookId, chapterId, () => { throw new Error('KI aus'); });
  const chapterOrte = [
    { kapitel: 'Kapitel 1', orte: [{ name: 'Mathys AG', typ: 'GEBAEUDE', figuren_namen: ['Anna'], kapitel: ['Kapitel 1'] }] },
    { kapitel: 'Kapitel 1', orte: [{ name: 'Mathys AG Produktionsstätte Bettlach', typ: 'GEBAEUDE', figuren_namen: ['Bert'], kapitel: ['Kapitel 1'] }] },
  ];
  const { orte } = await runPhase3(ctx, chapterOrte, [], false,
    karte({ Anna: 'fig_1', Bert: 'fig_2' }));
  assert.equal(orte.length, 1);
  assert.deepEqual([...orte[0].figuren].sort(), ['fig_1', 'fig_2']);
});

test('buildFallbackOrte: Kapitel werden vereinigt, Rohdaten bleiben unverändert', () => {
  const chapterOrte = [
    { kapitel: 'K1', orte: [{ name: 'Wald', kapitel: [{ name: 'K1', haeufigkeit: 1 }] }] },
    { kapitel: 'K2', orte: [{ name: 'wald', typ: 'NATUR', kapitel: [{ name: 'K2', haeufigkeit: 2 }, { name: 'K1', haeufigkeit: 4 }] }] },
  ];
  const out = buildFallbackOrte(chapterOrte, karte());
  assert.equal(out.length, 1);
  // Über Chunks summiert: ein grosses Kapitel liegt auf mehreren Chunks gleichen Namens.
  assert.deepEqual(out[0].kapitel, [{ name: 'K1', haeufigkeit: 5 }, { name: 'K2', haeufigkeit: 2 }]);
  assert.equal(out[0].typ, 'NATUR', 'leeres Feld aus späterem Vorkommen gefüllt');
  assert.deepEqual(chapterOrte[0].orte[0].kapitel, [{ name: 'K1', haeufigkeit: 1 }], 'Eingabe nicht mutiert');
});

test('buildFallbackOrte: innerhalb eines Chunks Maximum, nicht Summe', () => {
  const out = buildFallbackOrte([
    { kapitel: 'K1', orte: [
      { name: 'Bahnhof', kapitel: [{ name: 'K1', haeufigkeit: 2 }] },
      { name: 'Bahnhof', kapitel: [{ name: 'K1', haeufigkeit: 3 }] },
    ] },
  ], karte());
  assert.deepEqual(out[0].kapitel, [{ name: 'K1', haeufigkeit: 3 }]);
});

test('buildFallbackOrte: verschiedene Katalog-Anker bleiben getrennt, ankerloser geht im einzigen auf', () => {
  const zwei = buildFallbackOrte([
    { kapitel: 'K1', orte: [{ name: 'Bahnhof', katalog_id: 'L1' }] },
    { kapitel: 'K2', orte: [{ name: 'Bahnhof', katalog_id: 'L2' }, { name: 'Bahnhof' }] },
  ], karte());
  assert.equal(zwei.length, 3, 'zwei Anker → ankerloser bleibt eigener Eintrag');
  const einer = buildFallbackOrte([
    { kapitel: 'K1', orte: [{ name: 'Bahnhof', katalog_id: 'L1', kapitel: [{ name: 'K1', haeufigkeit: 1 }] }] },
    { kapitel: 'K2', orte: [{ name: 'bahnhof', land: 'ch', kapitel: [{ name: 'K2', haeufigkeit: 1 }] }] },
  ], karte());
  assert.equal(einer.length, 1);
  assert.equal(einer[0].katalog_id, 'L1');
  assert.equal(einer[0].land, 'ch');
  assert.deepEqual(einer[0].kapitel.map(k => k.name), ['K1', 'K2']);
});

test('buildOrtNameLookup: Alias überschreibt nie einen echten Ortsnamen', () => {
  const orte = [{ id: 'ort_1', name: 'Bahnhof Olten' }, { id: 'ort_2', name: 'Bahnhof' }];
  const ortNamen = buildOrtNameLookup(orte, [['Bahnhof', 'Olten Bahnhof'], []]);
  assert.equal(ortNamen.finde('Bahnhof'), 'ort_2');
  assert.equal(ortNamen.finde('Olten Bahnhof'), 'ort_1');
});

test('ortAliasesFromSources: eindeutige Variante wird Alias, mehrdeutige nicht', () => {
  const orte = [
    { name: 'Mathys AG Produktionsstätte Bettlach', typ: 'GEBAEUDE' },
    { name: 'Restaurant Kreuz (Olten)', typ: 'GEBAEUDE' },
    { name: 'Restaurant Kreuz (Bern)', typ: 'GEBAEUDE' },
  ];
  const aliases = ortAliasesFromSources(orte, [{ kapitel: 'K1', orte: [
    { name: 'Mathys AG Bettlach', typ: 'GEBAEUDE' },
    { name: 'Restaurant Kreuz', typ: 'GEBAEUDE' },
    { name: 'Restaurant Kreuz (Olten)', typ: 'GEBAEUDE' },
  ] }]);
  assert.deepEqual(aliases[0], ['Mathys AG Bettlach']);
  assert.deepEqual(aliases[1], []);
  assert.deepEqual(aliases[2], []);
});

test('listLocationsForBook: erste Erwähnung als Kapitelname → erste_erwaehnung_chapter_id', () => {
  const { listLocationsForBook } = require('../../db/locations-read');
  const { bookId, chapterId } = newBook();
  const ins = db.prepare(`INSERT INTO locations (book_id, loc_id, name, erste_erwaehnung, user_email, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)`);
  ins.run(bookId, 'ort_1', 'Wald', 'Kapitel 1', USER, NOW);
  ins.run(bookId, 'ort_2', 'See', 'Irgendein Abschnitt', USER, NOW);
  ins.run(bookId, 'ort_3', 'Berg', 'constructor', USER, NOW);
  const { orte } = listLocationsForBook(bookId, USER);
  const by = Object.fromEntries(orte.map(o => [o.name, o]));
  assert.equal(by.Wald.erste_erwaehnung_chapter_id, chapterId);
  assert.equal(by.See.erste_erwaehnung_chapter_id, null);
  assert.equal(by.Berg.erste_erwaehnung_chapter_id, null, 'Prototyp-Schlüssel sind kein Kapitel');
});

// ── Ort-Hierarchie (teil_von → parent_id) ──────────────────────────────────
const parentOf = (bookId, name) => db.prepare(
  'SELECT p.name FROM locations l LEFT JOIN locations p ON p.id = l.parent_id WHERE l.book_id = ? AND l.name = ?',
).get(bookId, name)?.name ?? null;

test('runPhase3 Single-Pass: teil_von_name wird zum Elternort (Name ohne Gross-/Kleinschreibung), unbekannter Elternort fällt weg', async () => {
  const { bookId, chapterId } = newBook();
  const { ctx } = makeCtx(bookId, chapterId, () => { throw new Error('kein Call im Single-Pass'); });
  const chapterOrte = [{ kapitel: '', orte: [
    { name: 'Berlin', typ: 'stadt' },
    { name: 'Bahnhof Zoo', typ: 'gebaeude', teil_von_name: 'Berlin' },
    { name: 'Mission der Heilsarmee', typ: 'raum', teil_von_name: 'bahnhof zoo' },
    { name: 'Küchenzelt', typ: 'raum', teil_von_name: 'Zeltdorf' }, // Elternort nicht erfasst
  ] }];
  await runPhase3(ctx, chapterOrte, [], true, karte());
  assert.equal(parentOf(bookId, 'Bahnhof Zoo'), 'Berlin');
  assert.equal(parentOf(bookId, 'Mission der Heilsarmee'), 'Bahnhof Zoo');
  assert.equal(parentOf(bookId, 'Küchenzelt'), null);
  assert.equal(parentOf(bookId, 'Berlin'), null);
});

test('runPhase3 Multi-Pass: teil_von der Konsolidierung (id derselben Antwort) wird zum Elternort', async () => {
  const { bookId, chapterId } = newBook();
  const { ctx } = makeCtx(bookId, chapterId, () => ({
    orte: [
      { id: 'ort_7', name: 'Hamburg', typ: 'stadt', kapitel: ['Kapitel 1'] },
      { id: 'ort_9', name: 'Hamburger Hauptbahnhof', typ: 'gebaeude', teil_von: 'ort_7', kapitel: ['Kapitel 1'] },
    ],
  }));
  const chapterOrte = [{ kapitel: 'Kapitel 1', orte: [{ name: 'Hamburg' }, { name: 'Hamburger Hauptbahnhof' }] }];
  await runPhase3(ctx, chapterOrte, [], false, karte());
  assert.equal(parentOf(bookId, 'Hamburger Hauptbahnhof'), 'Hamburg');
});

test('dedupeLocationsWithinRun: teil_von_name übersteht das Verschmelzen', () => {
  const { dedupeLocationsWithinRun } = require('../../lib/entity-match');
  const { orte } = dedupeLocationsWithinRun([
    { name: 'Mathys AG', typ: 'gebaeude' },
    { name: 'Mathys AG Produktionsstätte Bettlach', typ: 'gebaeude', teil_von_name: 'Bettlach' },
  ]);
  assert.equal(orte.length, 1);
  assert.equal(orte[0].teil_von_name, 'Bettlach');
});

test('Orte-Merge: Schreibvariante ß/ss ist derselbe Ort, in Fallback, Quellnamen und Alias', () => {
  const { restoreOmittedOrte } = require('../../routes/jobs/komplett/phases/orte/orte-merge');
  const chapterOrte = [
    { kapitel: 'K1', orte: [{ name: 'Die Große Halle' }] },
    { kapitel: 'K2', orte: [{ name: 'Die Grosse Halle' }] },
  ];
  assert.equal(buildFallbackOrte(chapterOrte, karte()).length, 1);
  const ki = [{ id: 'ort_1', name: 'Reithalle', quellnamen: ['Die Grosse Halle'] }];
  const { restored, quellOf } = restoreOmittedOrte(ki, chapterOrte, karte());
  assert.deepEqual(restored, []);
  assert.deepEqual(ortAliasesFromSources(ki, chapterOrte, quellOf), [['Die Große Halle']]);
});
