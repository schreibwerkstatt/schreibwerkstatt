'use strict';
// «verstorben» und Todesdatum einer Figur reisen im .swbook mit; ein Bundle oder eine
// Fassung aus der Zeit davor (Felder fehlen) legt eine lebende Figur an.
const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figur-tod-bundle');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { collectAnalysis, restoreExtras } = require('../../db/book-migration-data');

const A = 'a@x.de';

test('swbook: verstorben + todestag reisen mit, fehlende Felder heissen lebend', () => {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO app_users (email, display_name, created_at) VALUES (?,?,?)').run(A, A, now);
  for (const id of [1, 2]) {
    db.prepare('INSERT INTO books (book_id, name, owner_email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, `Buch ${id}`, A, now, now);
  }
  const ins = db.prepare('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at, verstorben, todestag) VALUES (1, ?, ?, ?, ?, ?, ?)');
  ins.run('fig_1', 'Anna', A, now, 1, 'Mai 1972');
  ins.run('fig_2', 'Bert', A, now, 1, null);
  const data = collectAnalysis(1, A);
  const bert = data.figures.find(f => f.name === 'Bert');
  delete bert.verstorben; delete bert.todestag;
  restoreExtras(2, { analysis: data }, { pageIdMap: new Map() }, A);
  const rows = db.prepare('SELECT name, verstorben, todestag FROM figures WHERE book_id = 2 ORDER BY name').all();
  assert.deepEqual(rows.map(r => [r.name, r.verstorben, r.todestag]), [['Anna', 1, 'Mai 1972'], ['Bert', 0, null]]);
});
