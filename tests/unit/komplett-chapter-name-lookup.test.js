'use strict';
// Kapitelnamen aus KI-Antworten → chapter_id (db/write-helpers.js#chapterIdByName),
// dieselbe Toleranz wie bei Abschnittsnamen (komplett-first-mention-lookup.test.js):
// gerade vs. typografische Apostrophe/Anführungszeichen, ##-Präfix, Leerraum, Gross/Klein.
//
// Prod (Buch 30): 39 von 54 Kapitelnamen tragen typografische Zeichen («I’d dance in a
// supermarket.»). Schreibt die KI den geraden Apostroph, verlor der exakte Lookup den
// Kapitel-Bezug von Songs, Orten, Figuren, Szenen, Zeitstrahl und Welt-Fakten.

const test = require('node:test');
const assert = require('node:assert/strict');
const { karte } = require('./_helpers/namens-karte');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-chapter-name-lookup');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { seedBook } = require('./_helpers/seed');
const { chapterIdByName } = require('../../db/write-helpers');
const { saveSongsToDb } = require('../../db/songs');
const { saveOrteToDb } = require('../../db/locations-write');
const { saveFaktenToDb } = require('../../db/world-facts');
const { saveZeitstrahlEvents } = require('../../db/zeitstrahl');

const USER = 'autor@x.ch';
const NOW = new Date().toISOString();
const CURLY = 'I’d dance in a supermarket.';
const STRAIGHT = "I'd dance in a supermarket.";

test('chapterIdByName: exakt zuerst, dann typografisch tolerant, mehrdeutig = null', () => {
  const ch = { [CURLY]: 10, '«Ankunft»': 11, 'Teil I › Einleitung': 12 };
  assert.equal(chapterIdByName(ch, CURLY), 10);
  assert.equal(chapterIdByName(ch, STRAIGHT), 10);
  assert.equal(chapterIdByName(ch, "## i'd  dance in a Supermarket. "), 10);
  assert.equal(chapterIdByName(ch, '"Ankunft"'), 11);
  assert.equal(chapterIdByName(ch, 'teil i › einleitung'), 12);
  assert.equal(chapterIdByName(ch, { name: STRAIGHT }), 10);
  assert.equal(chapterIdByName(ch, 'Gibt es nicht'), null);
  assert.equal(chapterIdByName(ch, ''), null);
  assert.equal(chapterIdByName(null, CURLY), null);
  // Zwei Kapitel, die nur typografisch verschieden heissen: keins raten.
  const amb = { 'Marie’s Lied': 1, "Marie's Lied": 2 };
  assert.equal(chapterIdByName(amb, 'Marie’s Lied'), 1);
  assert.equal(chapterIdByName(amb, 'marie’s lied'), null);
});

function bookWithCurlyChapter() {
  const bookId = seedBook(db, { owner: USER });
  const chapterId = 87000 + bookId;
  const pageId = 88000 + bookId;
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(chapterId, bookId, CURLY, 0, NOW);
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(pageId, bookId, chapterId, 'Im Laden', 0, NOW);
  return { bookId, chapterId, pageId };
}

test('saveSongsToDb: Kapitel mit geradem Apostroph trifft das Kapitel mit typografischem', () => {
  const { bookId, chapterId } = bookWithCurlyChapter();
  saveSongsToDb(bookId, [{ titel: 'Song', interpret: 'X', kapitel: [{ name: STRAIGHT, haeufigkeit: 2 }] }], USER);
  const rows = db.prepare('SELECT sc.chapter_id FROM song_chapters sc JOIN songs s ON s.id = sc.song_id WHERE s.book_id = ?').all(bookId);
  assert.deepEqual(rows.map(r => r.chapter_id), [chapterId]);
});

test('saveOrteToDb: Kapitel mit geradem Apostroph trifft das Kapitel mit typografischem', () => {
  const { bookId, chapterId } = bookWithCurlyChapter();
  saveOrteToDb(bookId, [{ id: 'ort_1', name: 'Supermarkt', typ: 'gebaeude', kapitel: [{ name: STRAIGHT, haeufigkeit: 1 }] }], USER);
  const rows = db.prepare('SELECT lc.chapter_id FROM location_chapters lc JOIN locations l ON l.id = lc.location_id WHERE l.book_id = ?').all(bookId);
  assert.deepEqual(rows.map(r => r.chapter_id), [chapterId]);
});

test('saveFaktenToDb: Kapitel mit geradem Apostroph trifft das Kapitel mit typografischem', () => {
  const { bookId, chapterId } = bookWithCurlyChapter();
  saveFaktenToDb(bookId, [{ kapitel: STRAIGHT, fakten: [{ kategorie: 'regel', subjekt: 'Laden', fakt: 'hat Musik' }] }], USER);
  const rows = db.prepare('SELECT wfc.chapter_id FROM world_fact_chapters wfc JOIN world_facts wf ON wf.id = wfc.fact_id WHERE wf.book_id = ?').all(bookId);
  assert.deepEqual(rows.map(r => r.chapter_id), [chapterId]);
});

test('saveFaktenToDb: ohne Kapitel führt der Abschnittsname typografisch tolerant zum Kapitel', () => {
  const bookId = seedBook(db, { owner: USER });
  const chapterId = 97000 + bookId;
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(chapterId, bookId, 'Kapitel 1', 0, NOW);
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(98000 + bookId, bookId, chapterId, CURLY, 0, NOW);
  saveFaktenToDb(bookId, [{ kapitel: null, fakten: [{ kategorie: 'regel', subjekt: 'Laden', fakt: 'hat Musik', seite: STRAIGHT }] }], USER);
  const rows = db.prepare('SELECT wfc.chapter_id FROM world_fact_chapters wfc JOIN world_facts wf ON wf.id = wfc.fact_id WHERE wf.book_id = ?').all(bookId);
  assert.deepEqual(rows.map(r => r.chapter_id), [chapterId]);
});

test('saveZeitstrahlEvents: Kapitel mit geradem Apostroph trifft das Kapitel mit typografischem', () => {
  const { bookId, chapterId } = bookWithCurlyChapter();
  saveZeitstrahlEvents(bookId, USER, [{ datum: '2001', ereignis: 'Tanz', kapitel: [STRAIGHT] }], { [CURLY]: chapterId });
  const rows = db.prepare('SELECT zc.chapter_id FROM zeitstrahl_event_chapters zc JOIN zeitstrahl_events z ON z.id = zc.event_id WHERE z.book_id = ?').all(bookId);
  assert.deepEqual(rows.map(r => r.chapter_id), [chapterId]);
});

test('Szenen: Kapitelname der KI bleibt erhalten und löst typografisch tolerant auf', () => {
  const { remapSzenen } = require('../../routes/jobs/komplett/remap');
  const { resolveSzenenForSave } = require('../../routes/jobs/komplett/szenen-save');
  const CH = { [CURLY]: 10, 'Anderes': 20 };
  const MAP = { 10: { 'Im Laden': 101 }, 20: { 'Im Laden': 201 } };
  // Chunk-Kapitel «Anderes», die KI nennt das Kapitel der Szene mit geradem Apostroph.
  const szenen = remapSzenen([{ kapitel: 'Anderes', szenen: [{ titel: 'Tanz', kapitel: STRAIGHT, seite: 'Im Laden' }] }],
    { figNamen: karte(), ortNamen: karte() }, { chNameToId: CH, pageNameToIdByChapter: MAP });
  assert.equal(szenen[0].kapitel, STRAIGHT);
  const { szenen: [s] } = resolveSzenenForSave(
    [{ titel: 'Tanz', kapitel: STRAIGHT, seite: 'Im Laden', fig_ids: [], ort_ids: [] }],
    { chNameToId: CH, pageNameToIdByChapter: MAP });
  assert.equal(s.chapterId, 10);
  assert.equal(s.pageId, 101);
});

test('rebuildFigureAppearances: Kapitel mit geradem Apostroph trifft das Kapitel mit typografischem', () => {
  const { bookId, chapterId } = bookWithCurlyChapter();
  const { rebuildFigureAppearances } = require('../../db/figures/queries');
  db.prepare('INSERT INTO figures (book_id, user_email, fig_id, name, sort_order, updated_at) VALUES (?, ?, ?, ?, 0, ?)')
    .run(bookId, USER, 'fig_1', 'Anna', NOW);
  rebuildFigureAppearances(bookId, USER, [{ id: 'fig_1', kapitel: [{ name: STRAIGHT, haeufigkeit: 3 }] }],
    { chNameToId: { [CURLY]: chapterId } });
  const rows = db.prepare('SELECT fa.chapter_id FROM figure_appearances fa JOIN figures f ON f.id = fa.figure_id WHERE f.book_id = ?').all(bookId);
  assert.deepEqual(rows.map(r => r.chapter_id), [chapterId]);
});

test('enrichBelegWithIds: Beziehungs-Beleg mit geradem Apostroph trifft Kapitel und Abschnitt', () => {
  const { enrichBelegWithIds } = require('../../db/figures/refs');
  const idMaps = { chNameToId: { [CURLY]: 10 }, pageNameToIdByChapter: { 10: { 'Im Laden': 101 } } };
  const b = enrichBelegWithIds({ kapitel: STRAIGHT, seite: 'Im Laden' }, idMaps);
  assert.equal(b.chapter_id, 10);
  assert.equal(b.page_id, 101);
  // Feld-Verwechslung: Kapitelname (gerader Apostroph) im seite-Feld
  const v = enrichBelegWithIds({ kapitel: '', seite: STRAIGHT }, idMaps);
  assert.equal(v.chapter_id, 10);
  assert.equal(v.page_id, null);
});
