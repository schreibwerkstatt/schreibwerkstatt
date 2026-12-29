'use strict';
// «Erste Erwähnung» der Komplettanalyse → page_id (db/write-helpers.js#resolveFirstMentionPageId),
// geteilt von Songs, Schauplätzen und Figuren.
//
// Prod (Buch 30): Abschnittstitel mit typografischem Apostroph («I’d dance in a
// supermarket.»), die KI schreibt den geraden («I'd …») — der exakte Lookup verfehlte
// den Abschnitt, 7 Songs, 30 Orte und 2 Figuren standen ohne Abschnitts-Verweis da.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-first-mention-lookup');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { seedBook } = require('./_helpers/seed');
const { pageIdInChapter, resolveFirstMentionPageId } = require('../../db/write-helpers');
const { saveSongsToDb } = require('../../db/songs');
const { saveOrteToDb } = require('../../db/locations-write');

const USER = 'autor@x.ch';
const NOW = new Date().toISOString();

const MAP = {
  10: { 'I’d dance in a supermarket.': 101, 'Prolog': 102 },
  11: { '«Ankunft»': 111, 'Prolog': 112 },
  0:  { 'Vorwort': 1 },
};
const CH = { 'Kapitel A': 10, 'Kapitel B': 11 };

test('pageIdInChapter: exakt zuerst, dann typografisch tolerant', () => {
  assert.equal(pageIdInChapter(MAP, 10, 'I’d dance in a supermarket.'), 101);
  assert.equal(pageIdInChapter(MAP, 10, "I'd dance in a supermarket."), 101);
  assert.equal(pageIdInChapter(MAP, 10, "i'd  dance in a Supermarket. "), 101);
  assert.equal(pageIdInChapter(MAP, 11, '"Ankunft"'), 111);
  assert.equal(pageIdInChapter(MAP, null, 'Vorwort'), 1);
  assert.equal(pageIdInChapter(MAP, 10, 'Gibt es nicht'), null);
  assert.equal(pageIdInChapter(MAP, 99, 'Prolog'), null);
});

test('resolveFirstMentionPageId: Kapitel-Bezug vor buchweit eindeutigem Treffer, mehrdeutig = null', () => {
  assert.equal(resolveFirstMentionPageId("I'd dance in a supermarket.", [{ name: 'Kapitel A' }], CH, MAP), 101);
  // ohne Kapitel-Bezug: buchweit eindeutig
  assert.equal(resolveFirstMentionPageId("I'd dance in a supermarket.", [], CH, MAP), 101);
  // «Prolog» steht in zwei Kapiteln: nur mit Kapitel-Bezug auflösbar
  assert.equal(resolveFirstMentionPageId('Prolog', [], CH, MAP), null);
  assert.equal(resolveFirstMentionPageId('Prolog', ['Kapitel B'], CH, MAP), 112);
  // Markdown-Header aus dem Prompt-Text wird gestrippt
  assert.equal(resolveFirstMentionPageId('### Vorwort', [], CH, MAP), 1);
  assert.equal(resolveFirstMentionPageId('', [], CH, MAP), null);
});

// Prod (Buch 1): ein Kapitel «Der Vater» und in einem anderen Kapitel ein Abschnitt
// «Der Vater». Die KI nannte das Kapitel, 159 Einträge verwiesen auf jenen Abschnitt.
test('resolveFirstMentionPageId: ein Kapitelname meint das Kapitel, nicht den gleichnamigen Abschnitt anderswo', () => {
  const map = { 20: { 'Ankunft': 201 }, 21: { 'Der Vater': 540 }, 22: { 'Epilog': 220 } };
  const ch = { 'Der Vater': 20, 'Der Unauffällige': 21, 'Epilog': 22 };
  assert.equal(resolveFirstMentionPageId('Der Vater', ['Der Vater'], ch, map), null);
  assert.equal(resolveFirstMentionPageId('Der Vater', ['Der Vater', 'Der Unauffällige'], ch, map), null);
  assert.equal(resolveFirstMentionPageId('Der Vater', [], ch, map), null);
  // Der Eintrag kommt nur im Kapitel des Abschnitts vor: dann ist der Abschnitt gemeint.
  assert.equal(resolveFirstMentionPageId('Der Vater', ['Der Unauffällige'], ch, map), 540);
  // Kapitel mit einem gleichnamigen Abschnitt darin
  assert.equal(resolveFirstMentionPageId('Epilog', [], ch, map), 220);
});

function bookWithCurlyPage() {
  const bookId = seedBook(db, { owner: USER });
  const chapterId = 77000 + bookId;
  const pageId = 78000 + bookId;
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(chapterId, bookId, 'Kapitel 1', 0, NOW);
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(pageId, bookId, chapterId, 'I’d dance in a supermarket.', 0, NOW);
  return { bookId, pageId };
}

test('saveSongsToDb: erste Erwähnung mit geradem Apostroph trifft den Abschnitt mit typografischem', () => {
  const { bookId, pageId } = bookWithCurlyPage();
  saveSongsToDb(bookId, [{
    titel: 'What a Girl Wants', interpret: 'Christina Aguilera',
    erste_erwaehnung: "I'd dance in a supermarket.", kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }],
  }], USER);
  const row = db.prepare('SELECT erste_erwaehnung_page_id FROM songs WHERE book_id = ?').get(bookId);
  assert.equal(row.erste_erwaehnung_page_id, pageId);
});

test('saveOrteToDb: erste Erwähnung mit geradem Apostroph trifft den Abschnitt mit typografischem', () => {
  const { bookId, pageId } = bookWithCurlyPage();
  saveOrteToDb(bookId, [{
    id: 'ort_1', name: 'Supermarkt', typ: 'gebaeude',
    erste_erwaehnung: "I'd dance in a supermarket.", kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }],
  }], USER);
  const row = db.prepare('SELECT erste_erwaehnung_page_id FROM locations WHERE book_id = ?').get(bookId);
  assert.equal(row.erste_erwaehnung_page_id, pageId);
});

// Dieselbe Toleranz an den `seite`-Feldern (Szenen, Lebensereignisse, Beziehungs-Belege,
// Zeitstrahl): der Name kommt aus derselben KI-Antwort zurück.
test('resolveSzenenForSave: seite mit geradem Apostroph trifft den Abschnitt', () => {
  const { resolveSzenenForSave } = require('../../routes/jobs/komplett/szenen-save');
  const { szenen: [s] } = resolveSzenenForSave(
    [{ titel: 'Tanz', kapitel: 'Kapitel A', seite: "I'd dance in a supermarket.", fig_ids: [], ort_ids: [] }],
    { chNameToId: CH, pageNameToIdByChapter: MAP });
  assert.equal(s.pageId, 101);
});

test('enrichBelegWithIds: seite mit geradem Apostroph trifft den Abschnitt', () => {
  const { enrichBelegWithIds } = require('../../db/figures/refs');
  const b = enrichBelegWithIds({ kapitel: 'Kapitel A', seite: "I'd dance in a supermarket." },
    { chNameToId: CH, pageNameToIdByChapter: MAP });
  assert.equal(b.page_id, 101);
});

test('usablePageRef: Kapitelname als seite typografisch tolerant erkannt', () => {
  const { usablePageRef } = require('../../lib/ungrouped-chapter');
  const map = { 5: { 'I’d go.': 50 }, 6: {} };
  // Kapitel und Abschnitt heissen gleich (nur typografisch verschieden) → verwendbar
  assert.equal(usablePageRef("I'd go.", 'I’d go.', 5, map), "I'd go.");
  // Kapitelname ohne gleichnamigen Abschnitt → Feld-Verwechslung, verworfen
  assert.equal(usablePageRef("I'd go.", 'I’d go.', 6, map), null);
});
