'use strict';
// Abschnitte zusammenführen (B → A): Fundstellen-Indizes ohne Unique-Index
// (Motiv, Plot-Beat, Werkstatt-Figur) dürfen danach nicht doppelt an A stehen —
// der Scan garantiert «ein Ort zählt einmal», das Kapitelband zählte sonst 2.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');

useTmpDb('merge-occ-dedup');
const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const motifsDb = require('../../db/motifs');
const draftFigures = require('../../db/draft-figures');
const { applyMergeSideEffects } = require('../../lib/content-store/backends/localdb-merge-anchors');

const USER = 'merge@x.test';
require('../../db/app-users').createUser({ email: USER, displayName: 'Merge' });
const now = new Date().toISOString();
const bookId = db.prepare(`INSERT INTO books (name, slug, owner_email, created_at, updated_at) VALUES ('B', 'b', ?, ?, ?)`)
  .run(USER, now, now).lastInsertRowid;
const page = (name) => db.prepare(`INSERT INTO pages (book_id, page_name, body_html, updated_at) VALUES (?, ?, '<p>x</p>', ?)`)
  .run(bookId, name, now).lastInsertRowid;

test('Merge: gleiche Fundstelle an A und B steht danach einmal an A', () => {
  const a = page('A');
  const b = page('B');
  const m1 = motifsDb.createMotif(bookId, USER, { name: 'Wasser' });
  const m2 = motifsDb.createMotif(bookId, USER, { name: 'Spiegel' });
  const occ = (pageId) => ({ kind: 'page', pageId, score: null, snippet: 's', source: 'trigger' });
  motifsDb.replaceOccurrences(m1.id, bookId, [occ(a), occ(b)]); // an beiden → Dublette
  motifsDb.replaceOccurrences(m2.id, bookId, [occ(b)]);         // nur an B → umhängen

  const d = draftFigures.createDraftFigure(bookId, USER, { name: 'Lena', mindmap: {} });
  const ins = db.prepare(`INSERT INTO draft_figure_occurrences (draft_id, book_id, kern, kind, page_id, source, created_at) VALUES (?, ?, ?, 'page', ?, 'trigger', ?)`);
  ins.run(d.id, bookId, 'want', a, now);
  ins.run(d.id, bookId, 'want', b, now);   // gleicher Kern → Dublette
  ins.run(d.id, bookId, 'wound', b, now);  // anderer Kern → bleibt

  db.transaction(() => applyMergeSideEffects({
    a: { page_id: a, book_id: bookId, updated_at: now },
    b: { page_id: b, book_id: bookId, updated_at: now },
    now,
  }))();

  const motifRows = db.prepare('SELECT motif_id, page_id FROM motif_occurrences ORDER BY motif_id').all();
  assert.deepEqual(motifRows.map(r => [r.motif_id, r.page_id]), [[m1.id, a], [m2.id, a]]);
  const draftRows = db.prepare('SELECT kern, page_id FROM draft_figure_occurrences ORDER BY kern').all();
  assert.deepEqual(draftRows.map(r => [r.kern, r.page_id]), [['want', a], ['wound', a]]);
});

test('Merge: die Welt-Fakten von B sind danach an A belegt', () => {
  const a = page('A2');
  const b = page('B2');
  const fact = (f, ...pages) => {
    const id = db.prepare(`INSERT INTO world_facts (book_id, kategorie, fakt, user_email, updated_at) VALUES (?, 'ort', ?, ?, ?)`)
      .run(bookId, f, USER, now).lastInsertRowid;
    for (const p of pages) db.prepare('INSERT INTO world_fact_pages (fact_id, page_id) VALUES (?, ?)').run(id, p);
    return id;
  };
  const beide = fact('an beiden', a, b), nurB = fact('nur an B', b);
  db.transaction(() => {
    applyMergeSideEffects({ a: { page_id: a, book_id: bookId, updated_at: now }, b: { page_id: b, book_id: bookId, updated_at: now }, now });
    db.prepare('DELETE FROM pages WHERE page_id = ?').run(b);
  })();
  assert.deepEqual(db.prepare('SELECT fact_id, page_id FROM world_fact_pages ORDER BY fact_id').all().map(r => [r.fact_id, r.page_id]), [[beide, a], [nurB, a]]);
});
