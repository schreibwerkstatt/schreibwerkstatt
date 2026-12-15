// page_revisions Retention via cache-cleanup-Policy `tiered`: Verdrahtung der Policy
// (Summary-Eintrag, Floor aus app.page_revision_limit, now-Durchreichung, Fehlerfall).
// Das Bucket-Schema (Tag/Woche/Monat/Jahr, pro Seite) prüft page-revisions.test.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { freshTmpDb } from './_helpers/tmp-db.js';

const require_ = createRequire(import.meta.url);

function _bootstrap() {
  const { db, teardown } = freshTmpDb('page-revisions-cleanup');
  return {
    db,
    appSettings: require_('../../lib/app-settings'),
    pageRevisions: require_('../../db/page-revisions'),
    cleanup: require_('../../lib/cache-cleanup'),
    teardown,
  };
}

function _seedBookAndPage(ctx) {
  const now = new Date().toISOString();
  const bookId = ctx.db.prepare(`
    INSERT INTO books (name, slug, owner_email, created_at, updated_at)
    VALUES ('Test', 'test', 'a@b', ?, ?)
  `).run(now, now).lastInsertRowid;
  const pageId = ctx.db.prepare(`
    INSERT INTO pages (book_id, page_name, body_html, updated_at, local_updated_at)
    VALUES (?, 'P', '<p>x</p>', ?, ?)
  `).run(bookId, now, now).lastInsertRowid;
  return { bookId, pageId };
}

function _seedRevisions(ctx, pageId, bookId, count) {
  for (let i = 0; i < count; i++) {
    ctx.pageRevisions.insert({
      pageId, bookId,
      bodyHtml: `<p>rev ${i}</p>`,
      source: 'main',
    });
  }
}

// Backdating fuer Tiered-Tests: schreibt created_at relativ zu einem Anker
// (Default = jetzt). Anker-Override macht UTC-Date-Bucketing deterministisch
// — sonst wandern Tag-Grenzen je nach CI-Uhrzeit zwischen Test-daysAgo-Werte.
function _seedBackdated(ctx, pageId, bookId, bodyHtml, daysAgo, anchorMs = Date.now()) {
  const created = new Date(anchorMs - daysAgo * 86400_000).toISOString();
  return ctx.db.prepare(`
    INSERT INTO page_revisions
      (page_id, book_id, body_html, chars, words, tok, source, created_at)
    VALUES (?, ?, ?, ?, 1, 1, 'main', ?)
  `).run(pageId, bookId, bodyHtml, bodyHtml.length, created).lastInsertRowid;
}

test('tiered policy: alle Revs <1 Tag → raw-Bucket, nichts geloescht', () => {
  const ctx = _bootstrap();
  try {
    const { bookId, pageId } = _seedBookAndPage(ctx);
    ctx.appSettings.set('app.page_revision_limit', 3, { updatedBy: 'test' });
    _seedRevisions(ctx, pageId, bookId, 10);
    assert.equal(ctx.pageRevisions.countForPage(pageId), 10);

    const summary = ctx.cleanup.runCacheCleanup();
    const entry = summary.tables.find(t => t.table === 'page_revisions');
    assert.ok(entry, 'page_revisions in summary');
    assert.equal(entry.kind, 'tiered');
    assert.equal(entry.setting, 'app.page_revision_limit');
    // raw-Bucket schuetzt alle juengsten 24h.
    assert.equal(entry.removed, 0);
    assert.equal(ctx.pageRevisions.countForPage(pageId), 10);
  } finally { ctx.teardown(); }
});

// Nur die Verdrahtung: Floor kommt aus app.page_revision_limit, `now` reicht durch.
// Die Bucket-Logik selbst (Tag/Woche/Monat/Jahr, pro Seite) prüft page-revisions.test.js
// direkt an pruneTiered.
test('tiered policy: Floor aus app.page_revision_limit, now reicht bis pruneTiered durch', () => {
  const ctx = _bootstrap();
  try {
    const { bookId, pageId } = _seedBookAndPage(ctx);
    ctx.appSettings.set('app.page_revision_limit', 3, { updatedBy: 'test' });
    // Ohne now-Durchreichung lägen die Revisionen relativ zur echten Uhr in einem
    // anderen Bucket; 5 Revisionen ~100 Tage vor dem Anker = ein Monats-Bucket.
    const anchor = '2026-05-25T12:00:00.000Z';
    const anchorMs = Date.parse(anchor);
    for (let i = 0; i < 5; i++) _seedBackdated(ctx, pageId, bookId, `<p>m${i}</p>`, 100 - i * 0.1, anchorMs);

    const summary = ctx.cleanup.runCacheCleanup({ now: anchor });
    // Monats-Bucket behält die älteste, Floor 3 die jüngsten drei → 4, eine fällt.
    assert.equal(ctx.pageRevisions.countForPage(pageId), 4);
    assert.equal(summary.tables.find(t => t.table === 'page_revisions').removed, 1);
  } finally { ctx.teardown(); }
});

test('tiered policy: kein Throw bei leerer Tabelle', () => {
  const ctx = _bootstrap();
  try {
    ctx.appSettings.set('app.page_revision_limit', 5, { updatedBy: 'test' });
    const summary = ctx.cleanup.runCacheCleanup();
    const entry = summary.tables.find(t => t.table === 'page_revisions');
    assert.equal(entry.removed, 0);
  } finally { ctx.teardown(); }
});

test('tiered policy: invalides Setting → error in summary, kein Crash', () => {
  // Simuliert korrupten DB-Zustand: -1 lebt in app_settings (z.B. aus Pre-Validator-
  // Zeit oder direktem DB-Tampering). Cleanup muss defensiv erren, nicht crashen.
  // Schreibt direkt via SQL, da appSettings.set() jetzt validiert.
  const ctx = _bootstrap();
  try {
    const { bookId, pageId } = _seedBookAndPage(ctx);
    _seedRevisions(ctx, pageId, bookId, 3);
    ctx.db.prepare(`
      INSERT INTO app_settings (key, value_json, encrypted, updated_at, updated_by)
      VALUES ('app.page_revision_limit', '-1', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'test-tamper')
      ON CONFLICT(key) DO UPDATE SET value_json = '-1'
    `).run();
    ctx.appSettings.clearCache();
    const summary = ctx.cleanup.runCacheCleanup();
    const entry = summary.tables.find(t => t.table === 'page_revisions');
    assert.ok(entry.error, 'error in summary entry');
    assert.equal(ctx.pageRevisions.countForPage(pageId), 3, 'nichts geloescht bei Fehler');
  } finally { ctx.teardown(); }
});
