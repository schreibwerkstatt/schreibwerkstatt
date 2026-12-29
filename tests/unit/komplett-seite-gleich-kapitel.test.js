'use strict';
// Komplettanalyse: Ein Abschnitt, der genauso heisst wie sein Kapitel (Buch mit einem
// Abschnitt je Kapitel), wird aufgelöst. Die KI liefert dort `seite` = Kapitelname, und
// das ist richtig. Verworfen wird der Kapitelname als `seite` nur, wenn das Kapitel
// keinen Abschnitt dieses Namens hat (Feld-Verwechslung der KI). Gilt für alle vier
// Schreibpfade mit Abschnittsbezug: Szenen, Figuren-Lebensereignisse,
// Zeitstrahl-Ereignisse, Beziehungs-Belege. Doku: docs/komplett.md.

const test = require('node:test');
const assert = require('node:assert/strict');
const { karte } = require('./_helpers/namens-karte');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-seite-gleich-kapitel');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { remapSzenen } = require('../../routes/jobs/komplett/remap');
const { updateFigurenEvents } = require('../../db/figures');
const { enrichBelegWithIds } = require('../../db/figures/refs');
const { saveZeitstrahlEvents } = require('../../db/zeitstrahl');

const BOOK = 7301;
const USER = 'autor@x.ch';
const CH_GLEICH = 9301;   // Kapitel mit gleichnamigem Abschnitt
const CH_ANDERS = 9302;   // Kapitel, dessen Abschnitt anders heisst
const PAGE_GLEICH = 9401;
const PAGE_ANDERS = 9402;
const KAP_GLEICH = 'Kapitel 1: Das erste Date';
const KAP_ANDERS = 'Kapitel 2';

const idMaps = {
  chNameToId: { [KAP_GLEICH]: CH_GLEICH, [KAP_ANDERS]: CH_ANDERS },
  pageNameToIdByChapter: {
    [CH_GLEICH]: { [KAP_GLEICH]: PAGE_GLEICH },
    [CH_ANDERS]: { 'Im Café': PAGE_ANDERS },
  },
};
const noopLog = { info() {}, warn() {} };

test.before(() => {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'Autor');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'Testbuch', now, now, USER);
  const ch = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)');
  ch.run(CH_GLEICH, BOOK, KAP_GLEICH, 0, now);
  ch.run(CH_ANDERS, BOOK, KAP_ANDERS, 1, now);
  const pg = db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, updated_at) VALUES (?, ?, ?, ?, ?)');
  pg.run(PAGE_GLEICH, BOOK, CH_GLEICH, KAP_GLEICH, now);
  pg.run(PAGE_ANDERS, BOOK, CH_ANDERS, 'Im Café', now);
  db.prepare('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'fig_1', 'Liliane', USER, now);
});

test('remapSzenen: seite = Kapitelname bleibt, wenn das Kapitel einen gleichnamigen Abschnitt hat', () => {
  const out = remapSzenen([
    { kapitel: KAP_GLEICH, szenen: [{ titel: 'A', kapitel: KAP_GLEICH, seite: KAP_GLEICH }] },
    { kapitel: KAP_ANDERS, szenen: [{ titel: 'B', kapitel: KAP_ANDERS, seite: KAP_ANDERS }] },
  ], { figNamen: karte(), ortNamen: karte() }, idMaps, noopLog);
  assert.equal(out[0].seite, KAP_GLEICH);
  assert.equal(out[1].seite, null, 'Kapitel ohne gleichnamigen Abschnitt: Kapitelname ist keine seite');
});

test('updateFigurenEvents: Lebensereignis bekommt den gleichnamigen Abschnitt', () => {
  updateFigurenEvents(BOOK, [{ fig_id: 'fig_1', lebensereignisse: [
    { ereignis: 'Erstes Date', datum: '', kapitel: KAP_GLEICH, seite: KAP_GLEICH },
    { ereignis: 'Streit', datum: '', kapitel: KAP_ANDERS, seite: KAP_ANDERS },
  ] }], USER, idMaps);
  const rows = db.prepare(
    'SELECT ereignis, chapter_id, page_id FROM figure_events e JOIN figures f ON f.id = e.figure_id WHERE f.book_id = ? ORDER BY e.sort_order'
  ).all(BOOK);
  assert.deepEqual(rows.map(r => [r.ereignis, r.chapter_id, r.page_id]), [
    ['Erstes Date', CH_GLEICH, PAGE_GLEICH],
    ['Streit', CH_ANDERS, null],
  ]);
});

test('saveZeitstrahlEvents: Ereignis bekommt den gleichnamigen Abschnitt', () => {
  saveZeitstrahlEvents(BOOK, USER, [
    { ereignis: 'Erstes Date', datum_label: '2022', kapitel: [KAP_GLEICH], seiten: [KAP_GLEICH] },
    { ereignis: 'Streit', datum_label: '2022', kapitel: [KAP_ANDERS], seiten: [KAP_ANDERS] },
  ], idMaps.chNameToId, idMaps.pageNameToIdByChapter);
  const pages = (ereignis) => db.prepare(`
    SELECT p.page_id FROM zeitstrahl_event_pages p JOIN zeitstrahl_events e ON e.id = p.event_id
    WHERE e.book_id = ? AND e.ereignis = ?`).all(BOOK, ereignis).map(r => r.page_id);
  assert.deepEqual(pages('Erstes Date'), [PAGE_GLEICH]);
  assert.deepEqual(pages('Streit'), []);
});

test('enrichBelegWithIds: Beziehungs-Beleg bekommt den gleichnamigen Abschnitt', () => {
  const gleich = enrichBelegWithIds({ kapitel: KAP_GLEICH, seite: KAP_GLEICH }, idMaps);
  assert.equal(gleich.chapter_id, CH_GLEICH);
  assert.equal(gleich.page_id, PAGE_GLEICH);
  assert.equal(gleich.seite, KAP_GLEICH);
  const anders = enrichBelegWithIds({ kapitel: KAP_ANDERS, seite: KAP_ANDERS }, idMaps);
  assert.equal(anders.chapter_id, CH_ANDERS);
  assert.equal(anders.page_id, null);
});
