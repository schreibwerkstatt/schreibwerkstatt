'use strict';
// Herkunft einer Idee im .swbook (db/book-migration-data.js, Analyse-Block
// `ideaSources`): Art und Zeitpunkt reisen mit — bei einer zusammengeführten
// Idee jeder Eintrag —, der Befund-Schlüssel `ref` nicht: er zeigt auf
// Issue-IDs, Abschnittspaare und Chat-Nachrichten der Quellinstanz und sperrte
// auf der Zielinstanz sonst einen fremden Befund. Eine unbekannte Art (Bundle
// einer neueren Version) fällt weg, die Idee kommt trotzdem an.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('ideen-source-bundle');

require('../../db/migrations');
const { db } = require('../../db/connection');
const ideenDb = require('../../db/ideen');
const { collectAnalysis, restoreExtras } = require('../../db/book-migration-data');

const A = 'a@x.de';

test('swbook: Herkunft reist mit, Befund-Schlüssel nicht, Unbekanntes fällt weg', () => {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO app_users (email, display_name, created_at) VALUES (?,?,?)').run(A, A, now);
  for (const id of [1, 2]) {
    db.prepare('INSERT INTO books (book_id, name, owner_email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, `Buch ${id}`, A, now, now);
  }
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, position) VALUES (10, 1, ?, 0)').run('Quelle');
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, position) VALUES (20, 2, ?, 0)').run('Ziel');
  const befund = ideenDb.createIdee({ bookId: 1, pageId: 10, userEmail: A, content: 'Befund', passage: { quote: 'am Hafen', bid: 'a1', start: 4 }, sources: [
    { kind: 'continuity', ref: 'issue:7', createdAt: '2026-01-01T00:00:00.000Z' },
    { kind: 'chat_book', ref: 'msg:3:0', createdAt: '2026-01-02T00:00:00.000Z' },
  ] });
  ideenDb.createIdee({ bookId: 1, userEmail: A, content: 'Von Hand' });

  const data = collectAnalysis(1, A);
  assert.equal(data.ideaSources.length, 2);
  assert.equal(data.ideaSources.some(s => 'ref' in s), false, 'ref darf nicht ins Bundle');
  data.ideaSources.push({ idea_id: befund, kind: 'kommt_noch', created_at: now });

  restoreExtras(2, { analysis: data }, { pageIdMap: new Map([[10, 20]]) }, A);
  const rows = db.prepare('SELECT id, content, page_id FROM ideen WHERE book_id = 2 ORDER BY content').all();
  assert.deepEqual(rows.map(r => [r.content, r.page_id]), [['Befund', 20], ['Von Hand', null]]);
  assert.deepEqual(ideenDb.getIdee(rows[0].id).passage, { quote: 'am Hafen', bid: 'a1', start: 4 }, 'die Textstelle reist mit');
  const sources = (id) => db.prepare('SELECT kind, ref, created_at FROM idea_sources WHERE idea_id = ? ORDER BY id').all(id).map(r => ({ ...r }));
  assert.deepEqual(sources(rows[0].id), [
    { kind: 'continuity', ref: null, created_at: '2026-01-01T00:00:00.000Z' },
    { kind: 'chat_book', ref: null, created_at: '2026-01-02T00:00:00.000Z' },
  ]);
  assert.deepEqual(sources(rows[1].id), []);
});
