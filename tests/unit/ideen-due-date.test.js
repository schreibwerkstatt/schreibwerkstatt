'use strict';
// Fälligkeit einer Idee (`ideen.due_date`, Kalendertag YYYY-MM-DD, optional):
// Schema-CHECK, Schreibpfade (anlegen, ändern, entfernen, zusammenführen) gegen
// das ECHTE migrierte Schema, und die puren Regeln im Frontend (überfällig,
// Sortierung «Fällig», Filter «Überfällig»).
//
// Aussagen, die man der Anzeige nicht ansieht: eine Fälligkeit wechselt keine
// Board-Zelle (Rang bleibt), eine abgeschlossene Idee ist nie überfällig,
// Ideen ohne Termin stehen beim Sortieren in BEIDEN Richtungen hinten, und
// beim Zusammenführen fällt der Termin einer Dublette nicht still weg.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('ideen-due-date');

require('../../db/migrations');
const { db } = require('../../db/connection');
const ideenDb = require('../../db/ideen');
const { isValidIsoDay, parseOptionalIsoDay } = require('../../lib/iso-day');

const ROOT = path.join(__dirname, '..', '..');
const esm = (rel) => import(path.join(ROOT, rel));

const A = 'a@x.de';

function seed() {
  db.exec('PRAGMA foreign_keys = OFF');
  for (const t of ['idea_sources', 'idea_links', 'ideen', 'pages', 'chapters', 'books', 'app_users']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  db.exec('PRAGMA foreign_keys = ON');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO app_users (email, display_name, created_at) VALUES (?,?,?)').run(A, A, now);
  db.prepare('INSERT INTO books (book_id, name, owner_email, created_at, updated_at) VALUES (1, ?, ?, ?, ?)').run('Buch', A, now, now);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position) VALUES (5, 1, ?, 0)').run('Kapitel 1');
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, position) VALUES (10, 1, 5, ?, 0)').run('Seite A');
}

const mk = (over = {}) => ideenDb.createIdee({ bookId: 1, pageId: 10, chapterId: null, userEmail: A, content: 'Pendenz', ...over });

// ── Server ───────────────────────────────────────────────────────────────────

test('isValidIsoDay: nur echte Kalendertage in exakter Form', () => {
  assert.equal(isValidIsoDay('2028-02-29'), true);
  assert.equal(isValidIsoDay('2027-02-29'), false);   // kein Schaltjahr
  assert.equal(isValidIsoDay('2027-13-01'), false);
  assert.equal(isValidIsoDay('2027-03-01T00:00:00Z'), false);
  assert.equal(isValidIsoDay(20270301), false);
  assert.deepEqual(parseOptionalIsoDay(undefined), { value: undefined });
  assert.deepEqual(parseOptionalIsoDay(null), { value: null });
  assert.deepEqual(parseOptionalIsoDay(''), { value: null });
  assert.deepEqual(parseOptionalIsoDay('x'), { error: true });
});

test('Schema: CHECK lässt nur die Tagesform durch', () => {
  seed();
  const id = mk();
  assert.throws(() => db.prepare('UPDATE ideen SET due_date = ? WHERE id = ?').run('1.3.2027', id), /CHECK constraint failed/);
});

test('Anlegen: ohne Termin null, mit Termin gespeichert', () => {
  seed();
  assert.equal(ideenDb.getIdee(mk()).due_date, null);
  assert.equal(ideenDb.getIdee(mk({ dueDate: '2027-03-01' })).due_date, '2027-03-01');
});

test('Ändern: setzen und entfernen, Rang und Stufen-Zeitpunkt bleiben', () => {
  seed();
  const id = mk();
  db.prepare('UPDATE ideen SET sort_order = 3 WHERE id = ?').run(id);
  ideenDb.updateIdee(id, A, { due_date: '2027-03-01' });
  let row = ideenDb.getIdee(id);
  assert.equal(row.due_date, '2027-03-01');
  assert.equal(row.sort_order, 3, 'eine Fälligkeit ist kein Zellwechsel');
  assert.equal(row.status_at, null);
  ideenDb.updateIdee(id, A, { due_date: null });
  row = ideenDb.getIdee(id);
  assert.equal(row.due_date, null);
});

test('Zusammenführen: Ziel ohne Termin übernimmt den frühesten der Quellen, eigener bleibt', () => {
  seed();
  const target = mk();
  const s1 = mk({ dueDate: '2027-05-01' });
  const s2 = mk({ dueDate: '2027-04-01' });
  assert.deepEqual(ideenDb.mergeIdeen(target, [s1, s2], A, null), { ok: true });
  assert.equal(ideenDb.getIdee(target).due_date, '2027-04-01');

  const own = mk({ dueDate: '2027-06-01' });
  const s3 = mk({ dueDate: '2027-01-01' });
  ideenDb.mergeIdeen(own, [s3], A, null);
  assert.equal(ideenDb.getIdee(own).due_date, '2027-06-01', 'eigener Termin des Ziels bleibt');
});

// ── Frontend (pur) ───────────────────────────────────────────────────────────

test('ideeDueState: überfällig/heute nur offen, abgeschlossen nie überfällig', async () => {
  const { ideeDueState, isIdeeOverdue } = await esm('public/js/book/ideen-shared.js');
  const today = '2027-03-10';
  assert.equal(ideeDueState({ status: 'offen' }, today), '');
  assert.equal(ideeDueState({ status: 'offen', due_date: '2027-03-09' }, today), 'overdue');
  assert.equal(ideeDueState({ status: 'in_arbeit', due_date: '2027-03-10' }, today), 'today');
  assert.equal(ideeDueState({ status: 'offen', due_date: '2027-03-11' }, today), 'due');
  assert.equal(ideeDueState({ status: 'erledigt', due_date: '2027-03-01' }, today), 'due');
  assert.equal(isIdeeOverdue({ status: 'verworfen', due_date: '2027-03-01' }, today), false);
});

test('Sortierung «Fällig»: früheste zuerst, ohne Termin in beiden Richtungen hinten', async () => {
  const { compareIdeen, IDEE_SORT_KEYS } = await esm('public/js/book/ideen-board/model.js');
  const { nextColumnSort, columnSortOf } = await esm('public/js/cards/board-column-sort.js');
  assert.ok(IDEE_SORT_KEYS.includes('due'));
  const list = [
    { id: 1, due_date: null }, { id: 2, due_date: '2027-05-01' }, { id: 3, due_date: '2027-04-01' }, { id: 4 },
  ];
  assert.deepEqual([...list].sort(compareIdeen('due', 'asc')).map(i => i.id), [3, 2, 1, 4]);
  assert.deepEqual([...list].sort(compareIdeen('due', 'desc')).map(i => i.id), [2, 3, 1, 4]);
  // Spalten-Map kennt das Kriterium (sonst fiele ein Klick auf «manual» zurück).
  assert.deepEqual(columnSortOf(nextColumnSort({}, 'offen', 'due', IDEE_SORT_KEYS), 'offen', IDEE_SORT_KEYS), { by: 'due', dir: 'asc' });
});

test('Filter «Überfällig»: nur offene mit verstrichener Frist; reveal nimmt ihn zurück', async () => {
  const { makeIdeeFilter, ideeRevealPatch } = await esm('public/js/book/ideen-board/model.js');
  const today = '2027-03-10';
  const keep = makeIdeeFilter({ laneOrder: [], onlyOverdue: true, today });
  assert.equal(keep({ id: 1, status: 'offen', due_date: '2027-03-01', links: [] }), true);
  assert.equal(keep({ id: 2, status: 'offen', due_date: '2027-03-10', links: [] }), false);
  assert.equal(keep({ id: 3, status: 'erledigt', due_date: '2027-03-01', links: [] }), false);
  assert.equal(keep({ id: 4, status: 'offen', links: [] }), false);
  const patch = ideeRevealPatch({ id: 4, status: 'offen', links: [] }, { laneOrder: [], onlyOverdue: true, today });
  assert.equal(patch.onlyOverdue, false);
});

test('Undo-Snapshot: due_date reist im Feld-Record und im PATCH-Body mit', async () => {
  const { ideeFieldSnap, ideePatchBody } = await esm('public/js/book/ideen-board/history.js');
  assert.deepEqual(ideeFieldSnap({ due_date: '2027-03-01' }, ['due_date']), { due_date: '2027-03-01' });
  assert.deepEqual(ideePatchBody({ due_date: null }), { due_date: null });
  assert.deepEqual(ideePatchBody({ due_date: '2027-03-01' }), { due_date: '2027-03-01' });
});
