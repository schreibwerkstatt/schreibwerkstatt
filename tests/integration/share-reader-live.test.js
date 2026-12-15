'use strict';
// Share-Reader liefert LIVE-Content: editiert der Autor eine Seite, die in einem
// Share-Link (Seite ODER Buch) enthalten ist, MUSS ein erneuter GET /share/:token
// den neuen Text zeigen — es gibt keinen eingefrorenen Snapshot (docs/share-link.md,
// "Cache-Headers": no-store, Content live).
//
// Diagnose-Wert: schlaegt dieser Test fehl, liest der Server stale (Content-Store-
// /Prozess-Cache). Ist er gruen, kommt ein im Browser beobachtetes "Reload zeigt
// die Aenderung nicht" NICHT vom Server — dann ist die Edit nicht in der DB
// gelandet (Save nie ausgeloest / falsche Seite) oder ein Browser-Layer haelt fest.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const tmp = path.join('/tmp', `share-reader-live-${process.pid}-${Date.now()}.db`);
process.env.DB_PATH = tmp;
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const sl = require('../../db/share-links');
const contentStore = require('../../lib/content-store');

const shareRouter = require('../../routes/share');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'autor@live.test';
const BOOK_ID = 7001;
const CHAPTER_ID = 7101;
const PAGE_A = 7201;
const PAGE_B = 7202;

function seed() {
  const now = new Date().toISOString();
  if (!appUsers.getUser(OWNER)) appUsers.createUser({ email: OWNER, displayName: 'Autor Anna' });
  // Share-Links leben nur, solange ihr Ersteller die Buchrolle hat (isExpired).
  seedBook({ id: BOOK_ID, name: 'Live-Buch', user: OWNER, role: 'owner', now });
  db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at)
              VALUES (?, ?, ?, 0, ?)`).run(CHAPTER_ID, BOOK_ID, 'Kapitel Eins', now);
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
              VALUES (?, ?, ?, ?, 0, ?, ?)`)
    .run(PAGE_A, BOOK_ID, 'Seite A', CHAPTER_ID, now, '<p>URSPRUNG_ALPHA</p>');
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
              VALUES (?, ?, ?, ?, 1, ?, ?)`)
    .run(PAGE_B, BOOK_ID, 'Seite B', CHAPTER_ID, now, '<p>URSPRUNG_BETA</p>');
}

let srv;
test.before(async () => {
  seed();
  srv = await startApp({ mount: (app) => { app.use('/share', shareRouter); } });
});
test.after(() => srv.close());

test('Page-Share: Edit der Seite ist nach erneutem GET sofort sichtbar', async () => {
  const link = sl.createShareLink({ kind: 'page', pageId: PAGE_A, bookId: BOOK_ID, ownerEmail: OWNER });

  const before = await srv.api('GET', `/share/${link.token}`);
  assert.equal(before.status, 200);
  assert.match(before.text, /URSPRUNG_ALPHA/, 'Ausgangstext muss im ersten Render stehen');
  assert.equal(before.headers.get('cache-control'), 'no-store', 'Reader-Response muss no-store sein');

  // Autor editiert die Seite (kanonischer Schreibpfad ueber die Content-Store-Facade).
  await contentStore.savePage(PAGE_A, { html: '<p>EDITIERT_ALPHA</p>' }, { session: { user: { email: OWNER } } });

  const after = await srv.api('GET', `/share/${link.token}`);
  assert.equal(after.status, 200);
  assert.match(after.text, /EDITIERT_ALPHA/, 'Reload MUSS den editierten Text zeigen (live, kein Snapshot)');
  assert.doesNotMatch(after.text, /URSPRUNG_ALPHA/, 'Alter Text darf nicht mehr erscheinen');
});

test('Buch-Share: Edit einer enthaltenen Seite ist nach erneutem GET sichtbar', async () => {
  const link = sl.createShareLink({ kind: 'book', bookId: BOOK_ID, ownerEmail: OWNER, showToc: true });

  const before = await srv.api('GET', `/share/${link.token}`);
  assert.equal(before.status, 200);
  assert.match(before.text, /URSPRUNG_BETA/, 'Ausgangstext der Seite B muss im Buch-Stream stehen');

  await contentStore.savePage(PAGE_B, { html: '<p>EDITIERT_BETA</p>' }, { session: { user: { email: OWNER } } });

  const after = await srv.api('GET', `/share/${link.token}`);
  assert.equal(after.status, 200);
  assert.match(after.text, /EDITIERT_BETA/, 'Reload des Buch-Shares MUSS die Seiten-Edit zeigen');
  assert.doesNotMatch(after.text, /URSPRUNG_BETA/, 'Alter Seitentext darf nicht mehr erscheinen');
});

// ── Aktive Inhalte erreichen die oeffentliche View nicht ─────────────────────
// Der Schreibweg raeumt `<script>`/`on*`/`javascript:` bereits weg
// (lib/html-clean.js#stripActiveContent, harte Regel „Aktive Inhalte fallen im
// Sanitizer"). Dieser Test deckt den Fall ab, den der Schreibweg NICHT sieht:
// eine Zeile, die schon vorher in der DB lag (Alt-Bestand, Import, Restore) und
// nie erneut gespeichert wurde. Ausgeliefert wird sie hier ohne Login an Fremde.
const PAGE_LEGACY = 7203;

test('Share-Reader: Alt-Bestand mit aktivem Markup wird beim Ausliefern entschaerft', async () => {
  const now = new Date().toISOString();
  // Direkt per SQL, also bewusst UM den Sanitizer herum — genau der Alt-Zustand.
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
              VALUES (?, ?, ?, ?, 2, ?, ?)`)
    .run(PAGE_LEGACY, BOOK_ID, 'Seite Alt', CHAPTER_ID, now,
      '<p>SICHTBARER_TEXT</p><script>window.__pwn=1</script>'
      + '<p onclick="window.__pwn=2">Klick</p>'
      + '<p><a href="javascript:window.__pwn=3">Link</a></p>');

  const link = sl.createShareLink({ kind: 'page', pageId: PAGE_LEGACY, bookId: BOOK_ID, ownerEmail: OWNER });
  const r = await srv.api('GET', `/share/${link.token}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /SICHTBARER_TEXT/, 'der Text selbst muss erhalten bleiben');
  assert.match(r.text, /Klick/, 'Absatz bleibt, nur der Handler faellt');
  assert.doesNotMatch(r.text, /window\.__pwn/, 'kein ausfuehrbares Fragment in der Antwort');
  assert.doesNotMatch(r.text, /onclick/, 'kein Event-Handler-Attribut in der Antwort');
  assert.doesNotMatch(r.text, /javascript:/, 'keine Script-URL in der Antwort');
});

// ── Kapitel-Share = ganzer Teilbaum ──────────────────────────────────────────
// Ein «Teil» ohne eigenen Abschnitt, dessen Text in Unterkapiteln steht, ist
// kein leeres Kapitel: der Share zeigt die Unterkapitel mit Ueberschrift.
test('Kapitel-Share: Teil ohne eigenen Abschnitt zeigt Unterkapitel samt Text', async () => {
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at)
              VALUES (7102, ?, 'Teil Zwei', 1, ?)`).run(BOOK_ID, now);
  db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, position, parent_chapter_id, updated_at)
              VALUES (7103, ?, 'Unterkapitel Drei', 2, 7102, ?)`).run(BOOK_ID, now);
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
              VALUES (7204, ?, 'Tiefe Seite', 7103, 0, ?, '<p>TEXT_IM_UNTERKAPITEL</p>')`).run(BOOK_ID, now);
  const link = sl.createShareLink({ kind: 'chapter', chapterId: 7102, bookId: BOOK_ID, ownerEmail: OWNER, showToc: true });
  const res = await srv.api('GET', `/share/${link.token}`);
  assert.equal(res.status, 200);
  assert.match(res.text, /TEXT_IM_UNTERKAPITEL/, 'Text des Unterkapitels gehoert zum Kapitel-Share');
  assert.match(res.text, /class="ms-chapter">Unterkapitel Drei</, 'Unterkapitel traegt seine Ueberschrift (oberste Ebene des Shares)');
  assert.doesNotMatch(res.text, /URSPRUNG_ALPHA|EDITIERT_ALPHA/, 'fremdes Kapitel bleibt draussen');
});
