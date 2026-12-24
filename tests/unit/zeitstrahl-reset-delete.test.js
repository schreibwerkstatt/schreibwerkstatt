'use strict';
// Vom Autor bearbeitete Zeitstrahl-Ereignisse lassen sich verwerfen (wieder
// KI-verwaltet) und löschen (db/zeitstrahl-patch.js); KI-Zeilen nicht. Dazu das
// Geburtsjahr je Figur für die Altersangaben (lib/figure-years.js#birthYearsForBook).

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('zeitstrahl-reset-delete');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveZeitstrahlEvents } = require('../../db/zeitstrahl');
const {
  validateEventPatch, patchZeitstrahlEvent, resetZeitstrahlEvent, deleteZeitstrahlEvent,
} = require('../../db/zeitstrahl-patch');
const { birthYearsForBook } = require('../../lib/figure-years');
const { eventModel } = require('../../lib/esm-bridge');

const BOOK = 5301;
const USER = 'autor@x.ch';
let groupKey;

test.before(async () => {
  ({ eventGroupKey: groupKey } = await eventModel());
  const now = new Date().toISOString();
  db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'Autor');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'Testbuch', now, now, USER);
});

const _rows = () => db.prepare('SELECT * FROM zeitstrahl_events WHERE book_id = ? ORDER BY id').all(BOOK);
const _lauf = (events) => saveZeitstrahlEvents(BOOK, USER, events, {}, null, { groupKey });
const KI = [
  { datum_label: '1985', ereignis: 'Anna zieht nach Bern', typ: 'persoenlich', subtyp: 'umzug' },
  { datum_label: '1990', ereignis: 'Hochzeit', typ: 'persoenlich', subtyp: 'hochzeit' },
];
const _edit = (id, fields) => patchZeitstrahlEvent(BOOK, USER, id, validateEventPatch({ fields }).fields, groupKey);

test('KI-Zeile: weder verwerfen noch löschen', () => {
  _lauf(KI);
  const id = _rows()[0].id;
  assert.equal(resetZeitstrahlEvent(BOOK, USER, id), 'not_manual');
  assert.equal(deleteZeitstrahlEvent(BOOK, USER, id), 'not_manual');
  assert.equal(_rows().length, 2);
});

test('Verwerfen: Zeile wieder KI-verwaltet, nächster Lauf ersetzt sie', () => {
  const anna = _rows().find(r => /Anna/.test(r.ereignis));
  _edit(anna.id, { ereignis: 'Anna zieht nach Basel' });
  assert.equal(resetZeitstrahlEvent(BOOK, USER, anna.id), 'ok');
  const after = _rows().find(r => r.id === anna.id);
  assert.equal(after.manually_edited, 0);
  assert.equal(after.ki_key, null);
  assert.equal(after.ereignis, 'Anna zieht nach Basel', 'bis zum nächsten Lauf bleibt der Text');
  _lauf(KI);
  const texts = _rows().map(r => r.ereignis).sort();
  assert.deepEqual(texts, ['Anna zieht nach Bern', 'Hochzeit']);
});

test('Löschen: gepflegte Zeile weg, der nächste Lauf legt den KI-Stand neu an', () => {
  const anna = _rows().find(r => /Anna/.test(r.ereignis));
  _edit(anna.id, { ereignis: 'Anna zieht nach Basel' });
  assert.equal(deleteZeitstrahlEvent(BOOK, USER, anna.id), 'ok');
  assert.equal(_rows().filter(r => /Anna/.test(r.ereignis)).length, 0);
  _lauf(KI);
  assert.equal(_rows().filter(r => r.ereignis === 'Anna zieht nach Bern').length, 1);
});

test('Fremder User / unbekannte ID → not_found', () => {
  const id = _rows()[0].id;
  assert.equal(resetZeitstrahlEvent(BOOK, 'fremd@x.ch', id), 'not_found');
  assert.equal(deleteZeitstrahlEvent(BOOK, USER, 999999), 'not_found');
});

test('birthYearsForBook: Steckbrief-Geburtstag zählt, ohne Angabe kein Eintrag', () => {
  const now = new Date().toISOString();
  const ins = db.prepare('INSERT INTO figures (book_id, user_email, fig_id, name, geburtstag, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const a = ins.run(BOOK, USER, 'fig_a', 'Sandra', '12.03.1986', now).lastInsertRowid;
  const b = ins.run(BOOK, USER, 'fig_b', 'Tom', null, now).lastInsertRowid;
  const m = birthYearsForBook(BOOK, USER);
  assert.equal(m.get(Number(a)), 1986);
  assert.equal(m.has(Number(b)), false);
});
