'use strict';
// Motiv-Scan, wörtlicher Teil (trigger_terms) gegen eine echte FTS-DB:
//   - ein Teilwort im Abschnittstitel ist kein Beleg (kein Titel-Trigram-Fallback),
//   - ein Suchfehler wirft (Motiv übersprungen, alte Fundstellen bleiben) statt
//     als «keine Treffer» die Fundstellen still abzuräumen,
//   - ein Schreibfehler kostet nur sein Motiv, nicht den ganzen Lauf.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bootstrapSearchDb } = require('./_helpers/search-db');

const { db, search } = bootstrapSearchDb('motif-scan-strict-');
const motifsDb = require('../../db/motifs');
const { _scanMotif, runMotifScanJob } = require('../../routes/jobs/motif-scan');

const USER = 'scan@x.test';
const now = new Date().toISOString();
const bookId = db.prepare(`INSERT INTO books (name, slug, owner_email, created_at, updated_at) VALUES ('B', 'b', ?, ?, ?)`)
  .run(USER, now, now).lastInsertRowid;
function seedPage(name, html) {
  const id = db.prepare(`INSERT INTO pages (book_id, page_name, body_html, updated_at, local_updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(bookId, name, html, now, now).lastInsertRowid;
  search.upsertPage(id);
  return id;
}

const titlePage = seedPage('Seelenfrieden', '<p>Nichts davon hier.</p>');
const textPage = seedPage('Ufer', '<p>Sie stand am Wasser und sah hinaus.</p>');

test('Trigger trifft kein Teilwort im Titel (kein Trigram-Fallback)', async () => {
  const motif = { id: 1, name: 'See', beschreibung: '', trigger_terms: ['See'] };
  const rows = await _scanMotif(bookId, motif, false, () => null, 40, USER);
  assert.deepEqual(rows.map(r => r.pageId), [], `Titel «Seelenfrieden» (Seite ${titlePage}) darf nicht als Fundstelle zählen`);
});

test('Trigger trifft weiterhin den Text', async () => {
  const motif = { id: 2, name: 'Wasser', beschreibung: '', trigger_terms: ['Wasser'] };
  const rows = await _scanMotif(bookId, motif, false, () => null, 40, USER);
  assert.deepEqual(rows.map(r => [r.pageId, r.source]), [[textPage, 'trigger']]);
});

test('Lauf: Schreibfehler eines Motivs überspringt nur dieses Motiv', async () => {
  const a = motifsDb.createMotif(bookId, USER, { name: 'A', triggerTerms: ['Wasser'] });
  const b = motifsDb.createMotif(bookId, USER, { name: 'B', triggerTerms: ['Wasser'] });
  const orig = motifsDb.replaceOccurrences;
  motifsDb.replaceOccurrences = (id, ...rest) => {
    if (id === a.id) throw new Error('FOREIGN KEY constraint failed');
    return orig(id, ...rest);
  };
  try {
    await runMotifScanJob('test-job', bookId, USER);
  } finally { motifsDb.replaceOccurrences = orig; }
  const n = db.prepare('SELECT COUNT(*) AS n FROM motif_occurrences WHERE motif_id = ?').get(b.id).n;
  assert.equal(n, 1, 'Motiv B muss trotz Fehler bei A geschrieben sein');
});

test('Suchfehler wirft statt «keine Treffer» (alte Fundstellen bleiben)', async () => {
  db.exec('DROP TABLE search_index');
  const motif = { id: 3, name: 'Wasser', beschreibung: '', trigger_terms: ['Wasser'] };
  await assert.rejects(() => _scanMotif(bookId, motif, false, () => null, 40, USER));
});
