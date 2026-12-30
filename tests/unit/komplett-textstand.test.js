'use strict';
// Unit: Erkennung geänderter Abschnitte (lib/komplett-textstand.js) und ihre Datenbasis
// (db/komplett-page-state.js). Durchlauf mit echtem Job: integration/komplett-textstand.
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-textstand');
const { db } = require('../../db/connection');
require('../../db/migrations');
const { textHash, classifyTextState } = require('../../lib/komplett-textstand');
const { loadPageStates, savePageStates, stateBaselineRun } = require('../../db/komplett-page-state');

const BOOK = 6301, USER = 'stand@x.ch';
const page = (id, text, updated_at = '2026-01-01T00:00:00.000Z') => ({ id, text, updated_at });

db.prepare('INSERT INTO app_users (email) VALUES (?)').run(USER);
db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Buch', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')").run(BOOK);
for (const id of [1, 2, 3, 4]) {
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z')").run(id, BOOK, `S${id}`);
}

test('textHash: Leerraum zählt nicht, Wortlaut schon', () => {
  assert.equal(textHash('Anna  ging.\n\nDann kam Bert.'), textHash(' Anna ging. Dann kam Bert. '));
  assert.notEqual(textHash('Anna ging.'), textHash('Anna geht.'));
  assert.notEqual(textHash(''), '', 'ein leerer Text ist nicht der Marker «nie sauber gelesen»');
});

test('mit Stand: geändert = anderer Hash, neu = ohne Zeile, entfallen = Zeile ohne Text', () => {
  const states = new Map([[1, textHash('a')], [2, textHash('b')], [4, textHash('d')], [5, '']]);
  const r = classifyTextState([page(1, 'a'), page(2, 'B'), page(3, 'c'), page(5, 'e')], { states });
  assert.equal(r.basis, 'stand');
  assert.deepEqual(r.changed.map(p => [p.id, p.neu]), [[2, false], [3, true], [5, false]]);
  assert.deepEqual(r.unchanged.map(p => p.id), [1]);
  assert.deepEqual(r.removedIds, [4]);
});

test('ohne Stand: Speicherzeit gegen den Start des letzten Laufs', () => {
  const r = classifyTextState([page(1, 'a', '2026-01-01T00:00:00Z'), page(2, 'b', '2026-03-01 00:00:00'), page(3, 'c', '')],
    { states: new Map(), since: '2026-02-01T00:00:00.000Z' });
  assert.equal(r.basis, 'zeit');
  // Ohne lesbaren Stempel ist der Stand unbekannt → lesen.
  assert.deepEqual(r.changed.map(p => p.id), [2, 3]);
});

test('nie analysiert: basis none', () => {
  const r = classifyTextState([page(1, 'a')], { states: new Map(), since: null });
  assert.equal(r.basis, 'none');
  assert.deepEqual(r.changed.map(p => p.id), [1]);
});

test('savePageStates: unsaubere Abschnitte behalten ihren alten Stand, ohne Vorstand Marker', () => {
  savePageStates(USER, { clean: [{ pageId: 1, hash: 'h1' }, { pageId: 2, hash: 'h2' }], unclean: [] });
  savePageStates(USER, { clean: [{ pageId: 1, hash: 'h1b' }], unclean: [2, 3] });
  assert.deepEqual([...loadPageStates(BOOK, USER)], [[1, 'h1b'], [2, 'h2'], [3, '']]);
  assert.equal(loadPageStates(BOOK, 'andere@x.ch').size, 0);
  // Ein während des Laufs gelöschter Abschnitt reisst den Rest nicht mit.
  savePageStates(USER, { clean: [{ pageId: 999, hash: 'x' }, { pageId: 4, hash: 'h4' }], unclean: [998] });
  assert.equal(loadPageStates(BOOK, USER).get(4), 'h4');
});

test('stateBaselineRun: ein späterer Teil-Lauf ist nicht die Basis', () => {
  const ins = db.prepare(`INSERT INTO job_runs (job_id, type, book_id, user_email, status, queued_at, started_at, ended_at)
    VALUES (?, 'komplett-analyse', ?, ?, 'done', ?, ?, ?)`);
  ins.run('voll', BOOK, USER, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z', '2026-02-01T11:00:00.000Z');
  ins.run('teil', BOOK, USER, '2026-02-05T10:00:00.000Z', '2026-02-05T10:00:00.000Z', '2026-02-05T11:00:00.000Z');
  // Ohne Marker ist der Umfang des letzten Laufs unbekannt.
  assert.deepEqual(stateBaselineRun(BOOK, USER), { since: '2026-02-05T10:00:00.000Z', sicher: false });
  db.prepare(`INSERT INTO job_checkpoints (job_type, book_id, user_email, data, updated_at)
    VALUES ('komplett-consolidation', ?, ?, '{}', '2026-02-01T10:59:00.000Z')`).run(BOOK, USER);
  assert.deepEqual(stateBaselineRun(BOOK, USER), { since: '2026-02-01T10:00:00.000Z', sicher: true });
  assert.equal(stateBaselineRun(BOOK, 'andere@x.ch'), null);
  // Ein Teil-Lauf, der offene Schritte vermerkt, ist auch dann keine sichere Basis.
  db.prepare(`UPDATE job_checkpoints SET data = ?, updated_at = '2026-02-05T10:59:00.000Z'
    WHERE job_type = 'komplett-consolidation' AND book_id = ?`).run(JSON.stringify({ sig: null, offen: ['job.warn.songsKollaps'], teil: true }), BOOK);
  assert.deepEqual(stateBaselineRun(BOOK, USER), { since: '2026-02-05T10:00:00.000Z', sicher: false });
});
