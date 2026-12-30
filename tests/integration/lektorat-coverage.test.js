'use strict';
// Lektorat-Abdeckung (db/page-checks.js#lektoratCoverage): leere Abschnitte
// zählen nicht — das Lektorat überspringt sie, ein Buch mit einem leeren
// Abschnitt käme sonst nie auf 100 %.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => ctx.cleanup());

test('leere Abschnitte zählen weder als offen noch als geprüft', async () => {
  const contentStore = require('../../lib/content-store');
  const { db } = require('../../db/connection');
  const { syncBook } = require('../../routes/sync');
  const { lektoratCoverage } = require('../../db/page-checks');
  const email = 'tester@test.dev';
  const book = await contentStore.createBook({ name: 'Abdeckung', owner_email: email }, null);
  const mk = (name, html) => contentStore.createPage({ book_id: book.id, chapter_id: null, name, html }, null);
  const a = await mk('A', '<p>Ein Satz.</p>');
  await mk('B', '<p>Noch ein Satz.</p>');
  const leer = await mk('Leer', '<p></p>');
  await mk('Auch leer', '<p></p>');
  await syncBook(book.id, null);
  const check = db.prepare('INSERT INTO page_checks (page_id, book_id, checked_at, user_email, error_count) VALUES (?, ?, ?, ?, 0)');
  for (const p of [a, leer]) check.run(p.id, book.id, new Date().toISOString(), email);
  assert.deepEqual(lektoratCoverage(book.id), { checked_pages: 1, total_pages: 2, pct: 50 });
});
