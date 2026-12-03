'use strict';
// localdb-Backend der Content-Store-Facade. Verifiziert, dass
//   - der Vertrag (loadBook/listBooks/loadPage/savePage/createPage/bookTree/…)
//     gegen lokale SQLite-Tabellen funktioniert.
//   - Domain-Shape (id/name/html/position/chapter_id/book_id) stabil bleibt.

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'integration-test-secret';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');

// Page-Writes bekommen am Chokepoint stabile data-bid (Block-Level-Merge).
// Für Exact-HTML-Assertions die IDs strippen — sie sind random pro Write.
const noBid = (h) => String(h ?? '').replace(/ data-bid="[^"]*"/g, '');

let ctx;
test.before(() => {
  ctx = bootstrap();
  ctx.contentStore = require('../../lib/content-store');
  ctx.connection = require('../../db/connection');
});
test.after(() => { ctx.cleanup(); });

// Die Buchbeschreibung (= Klappentext) lebt in book_publication.description.
function _seedBook({ name = 'Test-Buch', description = 'Beschreibung' } = {}) {
  const now = new Date().toISOString();
  const r = ctx.connection.db.prepare(`
    INSERT INTO books (name, created_at, updated_at, owner_email)
    VALUES (?, ?, ?, NULL)
  `).run(name, now, now);
  if (description) {
    ctx.connection.db.prepare(`
      INSERT INTO book_publication (book_id, description, created_at, updated_at) VALUES (?, ?, ?, ?)
    `).run(r.lastInsertRowid, description, now, now);
  }
  return r.lastInsertRowid;
}

function _seedChapter(bookId, { name = 'Kapitel 1', position = 0 } = {}) {
  const now = new Date().toISOString();
  const r = ctx.connection.db.prepare(`
    INSERT INTO chapters (book_id, chapter_name, position, updated_at)
    VALUES (?, ?, ?, ?)
  `).run(bookId, name, position, now);
  return r.lastInsertRowid;
}

function _seedPage(bookId, chapterId, { name = 'Seite 1', html = '<p>Inhalt</p>', position = 0 } = {}) {
  const now = new Date().toISOString();
  const r = ctx.connection.db.prepare(`
    INSERT INTO pages (book_id, chapter_id, page_name, body_html, position, updated_at, local_updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(bookId, chapterId, name, html, position, now, now);
  return r.lastInsertRowid;
}

test('localdb: listBooks + loadBook (Domain-Shape)', async () => {
  const bookId = _seedBook({ name: 'Lib-Test-Buch' });
  const books = await ctx.contentStore.listBooks();
  const found = books.find(b => b.id === bookId);
  assert.ok(found, 'Buch in listBooks');
  assert.equal(found.name, 'Lib-Test-Buch');
  assert.equal(found.description, 'Beschreibung');
  assert.ok(found.created_at);

  const book = await ctx.contentStore.loadBook(bookId);
  assert.equal(book.id, bookId);
  assert.equal(book.name, 'Lib-Test-Buch');
});

test('localdb: description ist ein Durchgriff auf book_publication (createBook/updateBook)', async () => {
  const db = ctx.connection.db;
  const created = await ctx.contentStore.createBook({ name: 'Klappentext-Buch', description: 'Erster' });
  assert.equal(created.description, 'Erster');
  const pub = () => db.prepare('SELECT description FROM book_publication WHERE book_id = ?').get(created.id)?.description;
  assert.equal(pub(), 'Erster');

  const upd = await ctx.contentStore.updateBook(created.id, { description: 'Zweiter' });
  assert.equal(upd.description, 'Zweiter');
  assert.equal(upd.name, 'Klappentext-Buch');
  assert.equal(pub(), 'Zweiter');

  // Rename lässt den Klappentext stehen; ohne Publikationszeile ist er ''.
  const ren = await ctx.contentStore.updateBook(created.id, { name: 'Neu' });
  assert.equal(ren.description, 'Zweiter');
  const bare = await ctx.contentStore.createBook({ name: 'Ohne' });
  assert.equal(bare.description, '');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM book_publication WHERE book_id = ?').get(bare.id).n, 0);
});

test('localdb: loadPage liefert html + chapter_id + position', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  const pageId = _seedPage(bookId, chapterId, { name: 'P', html: '<p>X</p>', position: 7 });

  const p = await ctx.contentStore.loadPage(pageId);
  assert.equal(p.id, pageId);
  assert.equal(p.book_id, bookId);
  assert.equal(p.chapter_id, chapterId);
  assert.equal(p.name, 'P');
  assert.equal(p.html, '<p>X</p>');
  assert.equal(p.position, 7);
});

test('localdb: savePage updated body_html + local_updated_at', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  const pageId = _seedPage(bookId, chapterId);

  const before = await ctx.contentStore.loadPage(pageId);
  await new Promise(r => setTimeout(r, 5)); // updated_at-Unterschied
  await ctx.contentStore.savePage(pageId, { html: '<p>Neu</p>' });
  const after = await ctx.contentStore.loadPage(pageId);

  assert.equal(noBid(after.html), '<p>Neu</p>');
  assert.notEqual(after.updated_at, before.updated_at);
});

test('localdb: createPage vergibt ID >= 1_000_001 (Phase-0-Wasserzeichen)', async () => {
  const bookId = _seedBook();
  const created = await ctx.contentStore.createPage({ book_id: bookId, name: 'Neue Seite', html: '<p>x</p>' });
  assert.ok(created.id >= 1_000_001, `id ${created.id} muss >= 1_000_001 sein`);
  assert.equal(created.book_id, bookId);
  assert.equal(noBid(created.html), '<p>x</p>');
});

test('localdb: bookTree gruppiert nach Kapitel + Top-Level', async () => {
  const bookId = _seedBook();
  const c1 = _seedChapter(bookId, { name: 'Kap A', position: 0 });
  const c2 = _seedChapter(bookId, { name: 'Kap B', position: 1 });
  _seedPage(bookId, c1, { name: 'A1', position: 0 });
  _seedPage(bookId, c2, { name: 'B1', position: 0 });
  _seedPage(bookId, null, { name: 'Top', position: 0 });

  const tree = await ctx.contentStore.bookTree(bookId);
  assert.equal(tree.chapters.length, 2);
  assert.equal(tree.chapters[0].name, 'Kap A');
  assert.equal(tree.chapters[0].pages.length, 1);
  assert.equal(tree.chapters[0].pages[0].name, 'A1');
  assert.equal(tree.chapters[1].pages.length, 1);
  assert.equal(tree.topPages.length, 1);
  assert.equal(tree.topPages[0].name, 'Top');
});

// Inkonsistente Daten (Seite, deren Kapitel in einem anderen Buch liegt) lassen
// ensureTree an der Validierung scheitern. bookTree ist eine Lese-Sicht wie
// bookOutline: der Baum faellt auf die Positionen zurueck statt zu werfen.
test('localdb: bookTree faellt bei ungueltigem Order-Tree auf die Positionen zurueck', async () => {
  const bookId = _seedBook();
  const other = _seedBook({ name: 'Fremd' });
  const own = _seedChapter(bookId, { name: 'Eigen', position: 0 });
  const foreign = _seedChapter(other, { name: 'Fremdkapitel', position: 0 });
  _seedPage(bookId, own, { name: 'E1', position: 0 });
  _seedPage(bookId, foreign, { name: 'Verirrt', position: 1 });
  assert.throws(() => require('../../db/book-order').ensureTree(bookId), 'Voraussetzung: ensureTree wirft');

  const tree = await ctx.contentStore.bookTree(bookId);
  assert.equal(tree.chapters.length, 1);
  assert.equal(tree.chapters[0].name, 'Eigen');
  assert.deepEqual(tree.chapters[0].pages.map(p => p.name), ['E1']);
  assert.deepEqual(tree.topPages.map(p => p.name), ['Verirrt']);
});

test('localdb: searchPages (LIKE-Fallback)', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  _seedPage(bookId, chapterId, { name: 'Aldous Huxley', html: '<p>Schöne neue Welt</p>' });
  _seedPage(bookId, chapterId, { name: 'Orwell', html: '<p>1984</p>' });

  const hits = await ctx.contentStore.searchPages('Huxley', { bookId });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, 'Aldous Huxley');

  const bodyHits = await ctx.contentStore.searchPages('1984', { bookId });
  assert.equal(bodyHits.length, 1);
  assert.equal(bodyHits[0].name, 'Orwell');
});

test('localdb: deletePage entfernt Row + schreibt page_deletions + wirft NOT_FOUND auf Re-Delete', async () => {
  const bookId = _seedBook();
  const pageId = _seedPage(bookId, null, { name: 'Seite zum Loeschen' });
  await ctx.contentStore.deletePage(pageId, null, { deletedBy: 'alice@example.com', deviceId: 'dev-123' });
  await assert.rejects(() => ctx.contentStore.loadPage(pageId), { code: 'NOT_FOUND' });
  await assert.rejects(() => ctx.contentStore.deletePage(pageId), { code: 'NOT_FOUND' });

  const del = ctx.connection.db.prepare('SELECT * FROM page_deletions WHERE page_id = ?').get(pageId);
  assert.ok(del, 'page_deletions-Eintrag fehlt');
  assert.equal(del.book_id, bookId);
  assert.equal(del.page_name, 'Seite zum Loeschen');
  assert.equal(del.deleted_by_email, 'alice@example.com');
  assert.equal(del.device_id, 'dev-123');
  assert.ok(del.deleted_at);
});

// Regression: `ideen` ankert per XOR-CHECK an genau EINER Seite ODER genau einem
// Kapitel. Stand die FK-Aktion auf SET NULL, nullte das Loeschen den einzigen
// Anker und verletzte damit denselben CHECK — die ganze Transaktion brach ab und
// KEIN Seiten-, Kapitel- oder Buch-Loeschen mit angehaengter Idee ging mehr durch.
// Seit Migration 274 CASCADE: die Idee faellt mit ihrem Anker.
function _seedIdee(bookId, { pageId = null, chapterId = null } = {}) {
  const now = new Date().toISOString();
  const r = ctx.connection.db.prepare(`
    INSERT INTO ideen (book_id, page_id, chapter_id, user_email, content, created_at, updated_at)
    VALUES (?, ?, ?, 'alice@example.com', 'Notiz', ?, ?)
  `).run(bookId, pageId, chapterId, now, now);
  return r.lastInsertRowid;
}
const _ideeExists = (id) =>
  !!ctx.connection.db.prepare('SELECT 1 FROM ideen WHERE id = ?').get(id);

const _ideeAnchor = (id) =>
  ctx.connection.db.prepare('SELECT page_id, chapter_id FROM ideen WHERE id = ?').get(id);

test('localdb: deletePage macht die angehaengte Seiten-Idee zur Buch-Idee', async () => {
  const bookId = _seedBook();
  const pageId = _seedPage(bookId, null, { name: 'Seite mit Idee' });
  const ideeId = _seedIdee(bookId, { pageId });

  await ctx.contentStore.deletePage(pageId, null, { deletedBy: 'alice@example.com' });

  await assert.rejects(() => ctx.contentStore.loadPage(pageId), { code: 'NOT_FOUND' });
  assert.equal(_ideeExists(ideeId), true, 'Idee bleibt als Buch-Idee erhalten');
  assert.deepEqual({ ..._ideeAnchor(ideeId) }, { page_id: null, chapter_id: null });
});

test('localdb: deleteChapter macht die angehaengte Kapitel-Idee zur Buch-Idee', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  const ideeId = _seedIdee(bookId, { chapterId });

  await ctx.contentStore.deleteChapter(chapterId, null);

  assert.equal(_ideeExists(ideeId), true, 'Idee bleibt als Buch-Idee erhalten');
  assert.deepEqual({ ..._ideeAnchor(ideeId) }, { page_id: null, chapter_id: null });
});

test('localdb: deleteBook raeumt Seiten- UND Kapitel-Ideen des Buchs', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  const pageId = _seedPage(bookId, chapterId);
  const pageIdee = _seedIdee(bookId, { pageId });
  const chapterIdee = _seedIdee(bookId, { chapterId });

  await ctx.contentStore.deleteBook(bookId, null);

  assert.equal(_ideeExists(pageIdee), false);
  assert.equal(_ideeExists(chapterIdee), false);
});

test('localdb: savePage mit expected_updated_at = aktueller Stand → ok, setzt last_editor_email', async () => {
  const bookId = _seedBook();
  const pageId = _seedPage(bookId, null);
  const before = await ctx.contentStore.loadPage(pageId);
  await new Promise(r => setTimeout(r, 5));

  const ctxReq = { session: { user: { email: 'alice@example.com' } } };
  const saved = await ctx.contentStore.savePage(
    pageId,
    { html: '<p>Update durch Alice</p>', expected_updated_at: before.updated_at },
    ctxReq,
  );
  assert.equal(noBid(saved.html), '<p>Update durch Alice</p>');
  assert.equal(saved.last_editor_email, 'alice@example.com');
  assert.notEqual(saved.updated_at, before.updated_at);
});

test('localdb: savePage mit stale expected_updated_at → PAGE_CONFLICT', async () => {
  const bookId = _seedBook();
  const pageId = _seedPage(bookId, null);
  const v0 = await ctx.contentStore.loadPage(pageId);
  await new Promise(r => setTimeout(r, 5));

  // Erster Save durch Bob — Stamp veraltet.
  await ctx.contentStore.savePage(
    pageId,
    { html: '<p>Bob writes first</p>', expected_updated_at: v0.updated_at },
    { session: { user: { email: 'bob@example.com' } } },
  );

  // Alice schreibt mit dem (jetzt staleen) Stamp aus v0 → 409.
  await assert.rejects(
    () => ctx.contentStore.savePage(
      pageId,
      { html: '<p>Alice late</p>', expected_updated_at: v0.updated_at },
      { session: { user: { email: 'alice@example.com' } } },
    ),
    (err) => {
      assert.equal(err.code, 'PAGE_CONFLICT');
      assert.equal(err.status, 409);
      assert.equal(err.serverEditorEmail, 'bob@example.com');
      assert.ok(err.serverUpdatedAt);
      return true;
    },
  );

  // Bobs Inhalt steht weiterhin in der DB — kein Overwrite durch Alice.
  const final = await ctx.contentStore.loadPage(pageId);
  assert.equal(noBid(final.html), '<p>Bob writes first</p>');
  assert.equal(final.last_editor_email, 'bob@example.com');
});

test('localdb: savePage ohne expected_updated_at → kein Conflict-Check (Legacy-Pfad)', async () => {
  const bookId = _seedBook();
  const pageId = _seedPage(bookId, null);
  await new Promise(r => setTimeout(r, 5));
  // Server-Job ohne Editor-Snapshot soll weiterhin schreiben koennen.
  const saved = await ctx.contentStore.savePage(
    pageId,
    { html: '<p>Cron</p>' },
    null,
  );
  assert.equal(noBid(saved.html), '<p>Cron</p>');
  assert.equal(saved.last_editor_email, null);
});

test('localdb: Rename ohne html ueberschreibt last_editor_email nicht', async () => {
  const bookId = _seedBook();
  const pageId = _seedPage(bookId, null);
  await ctx.contentStore.savePage(
    pageId,
    { html: '<p>Initial</p>' },
    { session: { user: { email: 'alice@example.com' } } },
  );
  // Reine Rename-Operation (kein html-Field) durch Bob.
  await ctx.contentStore.savePage(
    pageId,
    { name: 'Renamed by Bob' },
    { session: { user: { email: 'bob@example.com' } } },
  );
  const p = await ctx.contentStore.loadPage(pageId);
  assert.equal(p.name, 'Renamed by Bob');
  assert.equal(p.last_editor_email, 'alice@example.com', 'Body-Autor bleibt Alice');
});

test('localdb: loadPagesBatch laeuft sequentiell ohne Token', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  const p1 = _seedPage(bookId, chapterId, { name: 'P1' });
  const p2 = _seedPage(bookId, chapterId, { name: 'P2' });
  const out = await ctx.contentStore.loadPagesBatch([{ id: p1 }, { id: p2 }]);
  assert.equal(out.length, 2);
  assert.equal(out[0].name, 'P1');
  assert.equal(out[1].name, 'P2');
});

test('localdb: loadPagesBatch liefert in Meta-Reihenfolge, fehlende Seite via onError', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  const p1 = _seedPage(bookId, chapterId, { name: 'A' });
  const p2 = _seedPage(bookId, chapterId, { name: 'B' });
  const out = await ctx.contentStore.loadPagesBatch([{ id: p2 }, { id: 999999 }, { id: p1 }], null, {
    onError: (meta) => ({ id: meta.id, missing: true }),
  });
  assert.deepEqual(out.map(p => p.name || (p.missing && 'missing')), ['B', 'missing', 'A']);
  await assert.rejects(ctx.contentStore.loadPagesBatch([{ id: 999999 }]), (e) => e.code === 'NOT_FOUND');
  assert.deepEqual(await ctx.contentStore.loadPagesBatch([]), []);
});

test('localdb: findPagesByBlockIds findet die Seite per data-bid, unbekannt → null', async () => {
  const bookId = _seedBook();
  const chapterId = _seedChapter(bookId);
  const p1 = _seedPage(bookId, chapterId, { name: 'X', html: '<p data-bid="b-111">eins</p>', position: 0 });
  const p2 = _seedPage(bookId, chapterId, { name: 'Y', html: '<p data-bid="b-222">zwei</p>', position: 1 });
  const map = ctx.contentStore.findPagesByBlockIds(bookId, ['b-222', 'b-111', 'b-nope']);
  assert.deepEqual(map, { 'b-222': p2, 'b-111': p1, 'b-nope': null });
});

test('createChapter after_chapter_id: Geschwister direkt hinter dem Anker, auch nach Reload', async () => {
  const bookId = _seedBook({ name: 'Einfuege-Buch' });
  const a = _seedChapter(bookId, { name: 'Zeta A', position: 1 });
  const b = _seedChapter(bookId, { name: 'Alpha B', position: 2 });
  const sub1 = await ctx.contentStore.createChapter({ book_id: bookId, name: 'Sub 1', parent_chapter_id: a });
  const sub2 = await ctx.contentStore.createChapter({ book_id: bookId, name: 'Sub 2', parent_chapter_id: a });
  // book_order existiert ab hier (bookTree legt sie an) — genau der Fall, in dem
  // reconcile ein neues Kapitel sonst ans Ende seines Parents haengt.
  await ctx.contentStore.bookTree(bookId);

  const top = await ctx.contentStore.createChapter({ book_id: bookId, name: 'Neu Top', after_chapter_id: a });
  assert.equal(top.parent_chapter_id, null);
  const mid = await ctx.contentStore.createChapter({ book_id: bookId, name: 'Sub Mitte', after_chapter_id: sub1.id });
  assert.equal(mid.parent_chapter_id, a);

  const tree = await ctx.contentStore.bookTree(bookId);
  assert.deepEqual(tree.chapters.map(c => c.id), [a, top.id, b]);
  assert.deepEqual(tree.chapters[0].subchapters.map(c => c.id), [sub1.id, mid.id, sub2.id]);
  // Positionen materialisiert: depth-first lueckenlos (Invariante docs/chapter-hierarchy.md).
  const positions = [a, sub1.id, mid.id, sub2.id, top.id, b];
  for (let i = 0; i < positions.length; i++) {
    assert.equal((await ctx.contentStore.loadChapter(positions[i])).position, i);
  }

  // Fremder Anker → nicht gefunden, nichts angelegt.
  const other = _seedBook({ name: 'Fremd' });
  await assert.rejects(() => ctx.contentStore.createChapter({ book_id: other, name: 'X', after_chapter_id: a }));
  assert.equal((await ctx.contentStore.listChapters(other)).length, 0);
});

// Save-Kennung (Migration 331): Eigen-Save-Erkennung bei verlorener Antwort.
const SID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const _sleep = () => new Promise(r => setTimeout(r, 5));

test('localdb: Save mit veraltetem Stempel läuft durch, wenn der Server-Stand ein eigener Vorgänger-Save ist', async () => {
  const pageId = _seedPage(_seedBook(), null);
  const v0 = await ctx.contentStore.loadPage(pageId);
  await _sleep();
  // Save A landet, die Antwort geht verloren → Client kennt nur v0.
  const a = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>', expected_updated_at: v0.updated_at, save_id: SID(1) });
  assert.equal(a.last_save_id, SID(1));
  await _sleep();
  const b = await ctx.contentStore.savePage(pageId, {
    html: '<p>A und weiter</p>', expected_updated_at: v0.updated_at, save_id: SID(2), own_save_ids: [SID(1)],
  });
  assert.equal(b.save_match, 'own');
  assert.equal(noBid(b.html), '<p>A und weiter</p>');
  assert.equal(b.last_save_id, SID(2));
});

test('localdb: fremder Write dazwischen → eigene Kennungen helfen nicht, PAGE_CONFLICT', async () => {
  const pageId = _seedPage(_seedBook(), null);
  const v0 = await ctx.contentStore.loadPage(pageId);
  await _sleep();
  const a = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>', expected_updated_at: v0.updated_at, save_id: SID(3) });
  await _sleep();
  // Fremder Schreiber (Job, anderes Gerät ohne Kennung) setzt last_save_id auf NULL.
  const f = await ctx.contentStore.savePage(pageId, { html: '<p>Fremd</p>', expected_updated_at: a.updated_at });
  assert.equal(f.last_save_id, null);
  await _sleep();
  await assert.rejects(
    () => ctx.contentStore.savePage(pageId, {
      html: '<p>A und weiter</p>', expected_updated_at: v0.updated_at, save_id: SID(4), own_save_ids: [SID(3)],
    }),
    (err) => err.code === 'PAGE_CONFLICT',
  );
  assert.equal(noBid((await ctx.contentStore.loadPage(pageId)).html), '<p>Fremd</p>');
});

test('localdb: Wiederholung desselben Saves (gleiche save_id) schreibt nicht erneut', async () => {
  const pageId = _seedPage(_seedBook(), null);
  const v0 = await ctx.contentStore.loadPage(pageId);
  await _sleep();
  const a = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>', expected_updated_at: v0.updated_at, save_id: SID(5) });
  await _sleep();
  const again = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>', expected_updated_at: v0.updated_at, save_id: SID(5) });
  assert.equal(again.save_match, 'replay');
  assert.equal(again.updated_at, a.updated_at);
});

// No-op-Save: der Client schickt exakt den Stand, der schon gespeichert ist
// (typisch: Editor ohne Aenderung, Autosave, Outbox-Wiederholung). Dann gibt
// es nichts zu schreiben — kein Zeitstempel-Sprung, keine Revision, kein
// Reindex, kein Change-Event.
test('localdb: identischer Body → No-op-Save (kein Schreibvorgang, keine Revision)', async () => {
  const bookId = _seedBook();
  const created = await ctx.contentStore.createPage({ book_id: bookId, name: 'No-op', html: '<p>Inhalt</p>' });
  const pageId = created.id;
  const revCount = () => ctx.connection.db
    .prepare('SELECT COUNT(*) AS c FROM page_revisions WHERE page_id = ?').get(pageId).c;

  const a = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>' });
  await _sleep();
  const revsBefore = revCount();

  // Exakt der gespeicherte Stand (inkl. der vergebenen Block-IDs) → No-op.
  const again = await ctx.contentStore.savePage(pageId, { html: a.html });
  assert.equal(again.no_change, true, 'No-op-Save ist als solcher erkennbar');
  assert.equal(again.updated_at, a.updated_at, 'Zeitstempel springt nicht');
  assert.equal(noBid(again.html), noBid(a.html));
  assert.equal(revCount(), revsBefore, 'keine neue Revision');
  assert.equal((await ctx.contentStore.loadPage(pageId)).updated_at, a.updated_at);
});

test('localdb: No-op-Save setzt die Save-Kennung (Wiederholung bleibt erkennbar)', async () => {
  const bookId = _seedBook();
  const created = await ctx.contentStore.createPage({ book_id: bookId, name: 'No-op-Id', html: '<p>Inhalt</p>' });
  const pageId = created.id;
  const a = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>' });
  await _sleep();

  const noop = await ctx.contentStore.savePage(pageId, { html: a.html, save_id: SID(7) });
  assert.equal(noop.no_change, true);
  assert.equal(noop.last_save_id, SID(7), 'Save-Kennung wird auch ohne Schreibvorgang gesetzt');
  await _sleep();
  const replay = await ctx.contentStore.savePage(pageId, { html: a.html, save_id: SID(7) });
  assert.equal(replay.save_match, 'replay');
});

test('localdb: identischer Body + neuer Name schreibt den Namen (kein No-op)', async () => {
  const bookId = _seedBook();
  const created = await ctx.contentStore.createPage({ book_id: bookId, name: 'Alt', html: '<p>Inhalt</p>' });
  const pageId = created.id;
  const a = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>' });
  await _sleep();

  // Blog-Pull/HubSpot/Bundle-Import schicken Body und Titel zusammen.
  const renamed = await ctx.contentStore.savePage(pageId, { html: a.html, name: 'Neu' });
  assert.notEqual(renamed.no_change, true);
  assert.equal((await ctx.contentStore.loadPage(pageId)).name, 'Neu');
});

test('localdb: geänderter Body schreibt normal (No-op-Erkennung greift nicht)', async () => {
  const bookId = _seedBook();
  const created = await ctx.contentStore.createPage({ book_id: bookId, name: 'Aenderung', html: '<p>Inhalt</p>' });
  const pageId = created.id;
  const before = await ctx.contentStore.loadPage(pageId);
  await _sleep();
  const a = await ctx.contentStore.savePage(pageId, { html: '<p>A</p>' });
  assert.notEqual(a.no_change, true);
  assert.notEqual(a.updated_at, before.updated_at);
  assert.equal(noBid(a.html), '<p>A</p>');
});
