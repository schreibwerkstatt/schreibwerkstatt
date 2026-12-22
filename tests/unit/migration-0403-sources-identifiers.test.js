'use strict';
// Migration 0403: unbrauchbare ISBN/DOI/Werktitel der Quellen leeren — mit den
// Werten, die auf Prod vorkamen (Platzhalter-ISBNs, Website-Adresse als Werktitel).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const mig = require('../../db/migrations/0403-sources-identifier-cleanup');

test('0403 leert nur unbrauchbare Kennungen und stempelt updated_at', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE sources (id INTEGER PRIMARY KEY, csl_type TEXT NOT NULL DEFAULT 'book', isbn TEXT, doi TEXT,
           container_title TEXT, authors TEXT NOT NULL DEFAULT '[]', editors TEXT NOT NULL DEFAULT '[]',
           updated_at TEXT)`);
  const OLD = '2026-01-01T00:00:00.000Z';
  const ins = db.prepare('INSERT INTO sources (id, isbn, doi, container_title, updated_at) VALUES (?,?,?,?,?)');
  ins.run(1, '1641022922', null, 'extremeprogramming.org', OLD);          // Pruefziffer ok
  ins.run(2, '1020304050', null, 'dotag.ch', OLD);                          // Platzhalter
  ins.run(3, '2147483001', null, 'https://framework.scaledagile.com/#website', OLD);
  ins.run(4, '2345678910', '10.1147/sj.423.0462', 'en.wikipedia.org', OLD);
  ins.run(5, '978-3-518-28145-1', 'https://doi.org/10.1000/xyz', 'Zeitschrift', OLD);
  ins.run(6, null, 'keine-doi', null, OLD);
  // Webseiten haben keine ISBN — auch eine, die die Pruefziffer zufaellig besteht, faellt.
  db.prepare("UPDATE sources SET csl_type = 'website' WHERE id = 3").run();
  db.prepare("INSERT INTO sources (id, csl_type, isbn, updated_at) VALUES (7, 'book', '2147483001', ?)").run(OLD);
  const setAuthors = db.prepare('UPDATE sources SET authors = ? WHERE id = ?');
  setAuthors.run(JSON.stringify([{ family: 'projects', given: 'Contributors to Wikimedia' }]), 4);
  setAuthors.run(JSON.stringify([{ family: 'Staff', given: 'Mary' }, { literal: 'der Wikimedia-Projekte, Autoren' }]), 1);
  mig.up(db);
  const rows = Object.fromEntries(db.prepare('SELECT * FROM sources').all().map(r => [r.id, r]));
  assert.equal(rows[1].isbn, '1641022922');
  assert.equal(rows[1].updated_at, OLD);
  assert.equal(rows[2].isbn, null);
  assert.notEqual(rows[2].updated_at, OLD);
  assert.equal(rows[3].isbn, null);
  assert.equal(rows[7].isbn, '2147483001');
  assert.equal(rows[7].updated_at, OLD);
  assert.equal(rows[3].container_title, null);
  assert.equal(rows[4].isbn, null);
  assert.equal(rows[4].doi, '10.1147/sj.423.0462');
  assert.deepEqual([rows[5].isbn, rows[5].doi, rows[5].container_title, rows[5].updated_at],
    ['978-3-518-28145-1', 'https://doi.org/10.1000/xyz', 'Zeitschrift', OLD]);
  assert.equal(rows[6].doi, null);
  // Zerlegte Koerperschaft → literal; Zwei-Wort-Name und Literal bleiben.
  assert.deepEqual(JSON.parse(rows[4].authors), [{ literal: 'Contributors to Wikimedia projects' }]);
  assert.deepEqual(JSON.parse(rows[1].authors),
    [{ family: 'Staff', given: 'Mary' }, { literal: 'der Wikimedia-Projekte, Autoren' }]);
});
