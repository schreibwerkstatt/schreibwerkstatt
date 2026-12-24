'use strict';
// Integration: Druckreife-Check (routes/druckreife.js + lib/druckreife.js).
//   - jedes Signal wird gefunden: offenes Todo (abgehaktes nicht), verwaister
//     Beleg, Querverweis ohne Ziel, leerer Abschnitt (Bildabschnitt nicht),
//     ISBN-Prüfziffer, Bearbeitungsstand, Buch nicht fertig, offene
//     Leser-Kommentare + Textvorschläge, offene Ideen, fehlende Publikationsdaten
//   - Export-Umfang: ausgeschlossene Kapitel tragen nichts bei
//   - Sichtbarkeit: Ideen nur die eigenen, Kommentare der Owner über alle Links,
//     andere nur über ihre eigenen; ACL ab viewer, Fremde 403
//   - Sammelhinweis, wenn kein einziger Bearbeitungsstand gesetzt ist — nur für
//     wer den Stand schon irgendwo gesetzt hat, und nicht bei fertigem Buch

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx, db, cs, srv;

const OWNER = 'autor@test.dev';
const VIEWER = 'leser@test.dev';
const STRANGER = 'fremd@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const reqCtx = () => ({ session: { user: { email: OWNER } } });

const TODO_HTML = '<ul class="todo">'
  + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Szene am Bahnhof umschreiben</span></li>'
  + '<li class="todo-item"><input type="checkbox" checked><span class="todo-text">Schon erledigt</span></li>'
  + '</ul>';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  cs = require('../../lib/content-store');
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/druckreife', require('../../routes/druckreife'));
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

let BOOK = 900;
async function seedFixture({ withStatus = true } = {}) {
  const { grantAccess } = require('../../db/book-access');
  for (const e of [OWNER, VIEWER, STRANGER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(e);
  const { bookId } = seedBook({ id: ++BOOK, name: 'Roman', user: OWNER, role: 'owner', now: NOW });
  grantAccess(bookId, VIEWER, 'viewer', OWNER);

  const chA = await cs.createChapter({ book_id: bookId, name: 'Teil A' }, reqCtx());
  const chB = await cs.createChapter({ book_id: bookId, name: 'Anhang' }, reqCtx());
  await cs.updateChapter(chB.id, { excluded: true }, reqCtx());

  const mk = (chapter_id, name, html) => cs.createPage({ book_id: bookId, chapter_id, name, html }, reqCtx());
  const a1 = await mk(chA.id, 'Bahnhof',
    `<p>Er wartete. Siehe <span class="xref" data-xref="chapter" data-xref-id="999999">Kapitel 9</span>.</p>`
    + TODO_HTML
    + `<p>Wie belegt <span class="cite" data-src="424242">(Müller, 2020)</span>.</p>`);
  const a2 = await mk(chA.id, 'Leer', '<p></p>');
  const a3 = await mk(chA.id, 'Bildtafel', '<figure><img src="/x.png" alt="Karte"></figure>');
  const b1 = await mk(chB.id, 'Notizen', TODO_HTML);

  if (withStatus) {
    const redaktion = require('../../db/redaktion');
    redaktion.setPageStatus(a1.id, bookId, { status: 'ueberarbeitet', userEmail: OWNER });
    redaktion.setPageStatus(a3.id, bookId, { status: 'final', userEmail: OWNER });
  }

  require('../../db/book-publication').upsertMeta(bookId, { author_name: 'Ada', isbn: '978-3-16-148410-1' });

  const ideen = require('../../db/ideen');
  ideen.createIdee({ bookId, pageId: a1.id, userEmail: OWNER, content: 'Motiv Uhr aufgreifen' });
  ideen.createIdee({ bookId, userEmail: OWNER, content: 'Titel überdenken' });
  ideen.createIdee({ bookId, pageId: b1.id, userEmail: OWNER, content: 'Im Anhang' });
  const done = ideen.createIdee({ bookId, pageId: a1.id, userEmail: OWNER, content: 'Erledigt' });
  ideen.updateIdee(done, OWNER, { status: 'erledigt' });
  ideen.createIdee({ bookId, pageId: a1.id, userEmail: VIEWER, content: 'Fremde Idee' });

  const sl = require('../../db/share-links');
  const own = sl.createShareLink({ kind: 'page', pageId: a1.id, bookId, ownerEmail: OWNER });
  const viewers = sl.createShareLink({ kind: 'book', bookId, ownerEmail: VIEWER });
  const ins = db.prepare(`INSERT INTO share_comments (share_token, body, anchor_quote, resolved_at, suggestion_text, suggestion_state)
                          VALUES (?, ?, ?, ?, ?, ?)`);
  ins.run(own.token, 'Zu lang?', 'Er wartete.', null, null, null);
  ins.run(own.token, 'Schon geklärt', null, NOW, null, null);
  ins.run(own.token, 'Besser so', 'Er wartete.', NOW, 'Er harrte.', 'open');
  ins.run(viewers.token, 'Allgemein', null, null, null, null);

  return { bookId, a1, a2, a3, b1, chA, chB };
}

const kinds = (items, kind) => items.filter(i => i.kind === kind);

test('Druckreife: findet jedes Signal im Export-Umfang', async () => {
  const f = await seedFixture();
  const res = await srv.api('GET', `/druckreife/${f.bookId}`);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const { items, counts, scope } = res.json;

  assert.deepEqual(scope, { pages: 3, excludedChapters: 1 });

  const todos = kinds(items, 'todo');
  assert.equal(todos.length, 1, 'nur das offene Todo, nicht das abgehakte und nicht das im Anhang');
  assert.equal(todos[0].pageId, f.a1.id);
  assert.equal(todos[0].snippet, 'Szene am Bahnhof umschreiben');
  assert.equal(todos[0].severity, 'block');

  const cites = kinds(items, 'cite');
  assert.equal(cites.length, 1);
  assert.equal(cites[0].sourceId, 424242);

  const xrefs = kinds(items, 'xref');
  assert.equal(xrefs.length, 1);
  assert.equal(xrefs[0].pageId, f.a1.id);
  assert.equal(xrefs[0].snippet, 'Kapitel 9');

  assert.deepEqual(kinds(items, 'emptyPage').map(i => i.pageId), [f.a2.id], 'Bildabschnitt zählt nicht als leer');
  assert.equal(kinds(items, 'isbnInvalid').length, 1);

  // Bearbeitungsstand: a1 überarbeitet, a2 ohne, a3 final (nicht gelistet).
  assert.deepEqual(kinds(items, 'editStatus').map(i => [i.pageId, i.status]),
    [[f.a1.id, 'ueberarbeitet'], [f.a2.id, null]]);
  assert.equal(kinds(items, 'editStatusUnset').length, 0);
  assert.equal(kinds(items, 'bookNotFinished').length, 1);

  // Owner sieht alle Links: zwei offene Leser-Threads (eigener + der des Mitarbeiters), ein Vorschlag.
  const comments = kinds(items, 'comment');
  assert.equal(comments.length, 2);
  assert.ok(comments.some(c => c.pageId === f.a1.id && c.quoted && c.snippet === 'Er wartete.'));
  assert.ok(comments.some(c => c.pageId === null && !c.quoted), 'Buch-Kommentar ohne Anker hat keinen Abschnitt');
  assert.equal(kinds(items, 'suggestion').length, 1, 'offener Vorschlag zählt auch im erledigten Thread');

  // Ideen: eigene offene, ohne die im ausgeschlossenen Kapitel und ohne fremde.
  const ideen = kinds(items, 'idee');
  assert.deepEqual(ideen.map(i => i.snippet).sort(), ['Motiv Uhr aufgreifen', 'Titel überdenken']);

  const missing = kinds(items, 'pubMissing').map(i => i.field);
  assert.deepEqual(missing, ['cover', 'description', 'keywords', 'author_bio']);

  assert.equal(counts.block, items.filter(i => i.severity === 'block').length);
  assert.equal(counts.hint, items.filter(i => i.severity === 'hint').length);
});

test('Druckreife: Betrachter sieht nur eigene Ideen und Kommentare seiner Links; Fremde 403', async () => {
  const f = await seedFixture();
  const res = await srv.api('GET', `/druckreife/${f.bookId}`, null, { as: VIEWER });
  assert.equal(res.status, 200);
  assert.deepEqual(kinds(res.json.items, 'idee').map(i => i.snippet), ['Fremde Idee']);
  assert.equal(kinds(res.json.items, 'comment').length, 1, 'nur der Kommentar unter dem eigenen Link');
  assert.equal(kinds(res.json.items, 'suggestion').length, 0);

  assert.equal((await srv.api('GET', `/druckreife/${f.bookId}`, null, { as: STRANGER })).status, 403);
});

test('Druckreife: ohne gesetzten Bearbeitungsstand ein Sammelhinweis statt Einzelzeilen', async () => {
  await seedFixture(); // OWNER hat den Stand in einem anderen Buch schon gesetzt
  const f = await seedFixture({ withStatus: false });
  const res = await srv.api('GET', `/druckreife/${f.bookId}`);
  assert.equal(res.status, 200);
  assert.equal(kinds(res.json.items, 'editStatus').length, 0);
  const unset = kinds(res.json.items, 'editStatusUnset');
  assert.equal(unset.length, 1);
  assert.equal(unset[0].count, 3);
});

test('Druckreife: kein Sammelhinweis für wer nie einen Stand gesetzt hat, und keiner bei fertigem Buch', async () => {
  await seedFixture(); // OWNER kennt den Bearbeitungsstand
  const f = await seedFixture({ withStatus: false });

  // VIEWER hat nie einen Stand gesetzt: das Feature ist ihm fremd, die Zeile Rauschen.
  const viewer = (await srv.api('GET', `/druckreife/${f.bookId}`, null, { as: VIEWER })).json.items;
  assert.equal(kinds(viewer, 'editStatusUnset').length, 0);

  // Fertig markiertes Buch: kein Sammelhinweis, auch nicht für OWNER.
  db.prepare(`INSERT INTO book_settings (book_id, updated_at, is_finished) VALUES (?, ?, 1)
              ON CONFLICT(book_id) DO UPDATE SET is_finished = 1`).run(f.bookId, NOW);
  const owner = (await srv.api('GET', `/druckreife/${f.bookId}`)).json.items;
  assert.equal(kinds(owner, 'bookNotFinished').length, 0);
  assert.equal(kinds(owner, 'editStatusUnset').length, 0);
});

test('Druckreife Ziel «Einreichung»: ohne Cover/ISBN/Schlagworte, dafür Kontakt, Exposé, Zielgruppe', async () => {
  const f = await seedFixture();
  const res = await srv.api('GET', `/druckreife/${f.bookId}?target=submission`);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const { items, target } = res.json;
  assert.equal(target, 'submission');
  assert.deepEqual(kinds(items, 'pubMissing').map(i => i.field), ['description', 'author_bio', 'zielgruppe', 'vergleichstitel']);
  assert.equal(kinds(items, 'isbnInvalid').length, 0, 'die ISBN vergibt der Verlag');
  assert.equal(kinds(items, 'contactMissing').length, 1);
  assert.equal(kinds(items, 'exposeMissing').length, 1);
  assert.equal(kinds(items, 'todo').length, 1, 'Textbefunde gelten für beide Ziele');

  // Exposé vorhanden, aber älter als ein Abschnitt; Kontaktdaten gepflegt.
  require('../../db/app-users').setContact(OWNER, { email: 'ada@example.org' });
  const exposeDb = require('../../db/expose');
  const { id } = exposeDb.insertExpose({ bookId: f.bookId, userEmail: OWNER, profil: 'narrativ', basis: 'single', sig: 's', result: { logline: 'L' }, warnungen: [], model: 'm' });
  db.prepare("UPDATE book_exposes SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(id);
  const later = (await srv.api('GET', `/druckreife/${f.bookId}?target=submission`)).json.items;
  assert.equal(kinds(later, 'contactMissing').length, 0);
  assert.equal(kinds(later, 'exposeMissing').length, 0);
  const stale = kinds(later, 'exposeStale');
  assert.equal(stale.length, 1);
  assert.equal(stale[0].count, 3, 'alle drei Abschnitte im Umfang sind jünger');
  db.prepare("UPDATE book_exposes SET created_at = '2999-01-01T00:00:00.000Z' WHERE id = ?").run(id);
  assert.equal(kinds((await srv.api('GET', `/druckreife/${f.bookId}?target=submission`)).json.items, 'exposeStale').length, 0);
  require('../../db/app-users').setContact(OWNER, null);

  // Export-Ziel bleibt unverändert und kennt die Einreichungs-Punkte nicht.
  const exp = (await srv.api('GET', `/druckreife/${f.bookId}`)).json;
  assert.equal(exp.target, 'export');
  assert.equal(kinds(exp.items, 'contactMissing').length + kinds(exp.items, 'exposeStale').length, 0);
  assert.equal((await srv.api('GET', `/druckreife/${f.bookId}?target=druck`)).status, 400);
});

test('Druckreife Exposé: unveränderte Eingabe frischt den Prüfstand auf, der Hinweis «veraltet» verschwindet', async () => {
  const f = await seedFixture();
  const exposeDb = require('../../db/expose');
  const args = { bookId: f.bookId, userEmail: OWNER, profil: 'narrativ', basis: 'single', sig: 'same', result: { logline: 'L' }, warnungen: [], model: 'm' };
  const { id } = exposeDb.insertExpose(args);
  db.prepare("UPDATE book_exposes SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(id);
  const before = (await srv.api('GET', `/druckreife/${f.bookId}?target=submission`)).json.items;
  assert.equal(kinds(before, 'exposeStale').length, 1);
  // Neuer Lauf mit derselben Eingabe-Signatur: keine zweite Zeile, aber geprüft.
  const again = exposeDb.insertExpose(args);
  assert.deepEqual(again, { id, unchanged: true });
  const after = (await srv.api('GET', `/druckreife/${f.bookId}?target=submission`)).json.items;
  assert.equal(kinds(after, 'exposeStale').length, 0, 'Exposé ist für den aktuellen Text bestätigt');
  assert.equal(exposeDb.latestExpose(f.bookId, OWNER).created_at, '2000-01-01T00:00:00.000Z', 'Erstellzeit bleibt');
});

test('Druckreife Kontakt: zählt der Briefkopf des Buch-Owners, nicht der des Betrachters', async () => {
  const f = await seedFixture();
  const users = require('../../db/app-users');
  users.setContact(VIEWER, { email: 'leser@example.org' });
  try {
    const viewerItems = (await srv.api('GET', `/druckreife/${f.bookId}?target=submission`, null, { as: VIEWER })).json.items;
    assert.equal(kinds(viewerItems, 'contactMissing').length, 1, 'Owner hat keinen Kontakt — die Unterlagen tragen keinen');
    assert.equal(kinds(viewerItems, 'contactMissing')[0].foreign, true, 'nicht im eigenen Profil nachzutragen');
    users.setContact(OWNER, { email: 'ada@example.org' });
    users.setContact(VIEWER, null);
    const later = (await srv.api('GET', `/druckreife/${f.bookId}?target=submission`, null, { as: VIEWER })).json.items;
    assert.equal(kinds(later, 'contactMissing').length, 0);
  } finally {
    users.setContact(VIEWER, null);
    users.setContact(OWNER, null);
  }
});

test('Druckreife-Cache: zweiter Aufruf liest kein Seiten-HTML; jede Inhaltsänderung verwirft den Stand', async () => {
  const f = await seedFixture();
  const orig = cs.loadPagesBatch;
  let loads = 0;
  cs.loadPagesBatch = (...a) => { loads++; return orig.apply(cs, a); };
  try {
    const get = async (q = '', as) => (await srv.api('GET', `/druckreife/${f.bookId}${q}`, null, as ? { as } : undefined)).json.items;
    const first = await get();
    assert.equal(loads, 1);
    assert.equal(kinds(first, 'todo').length, 1);
    // Gleicher Stand, anderes Ziel, anderer Betrachter: der Textscan ist geteilt.
    assert.deepEqual(kinds(await get(), 'todo'), kinds(first, 'todo'));
    await get('?target=submission');
    await get('', VIEWER);
    assert.equal(loads, 1, 'Seiten-HTML nur einmal gelesen');
    // Betrachterabhängiges bleibt live: eine neue Idee erscheint ohne Neu-Scan.
    require('../../db/ideen').createIdee({ bookId: f.bookId, userEmail: OWNER, content: 'Neu nach dem Scan' });
    assert.ok((await get()).some(i => i.kind === 'idee' && i.snippet === 'Neu nach dem Scan'));
    assert.equal(loads, 1);

    // Abschnitt bearbeitet → neu gescannt, das Todo ist weg.
    await new Promise(r => setTimeout(r, 5));
    await cs.savePage(f.a1.id, { html: '<p>Er wartete.</p>' }, reqCtx());
    const edited = await get();
    assert.equal(loads, 2);
    assert.equal(kinds(edited, 'todo').length, 0);
    assert.equal(kinds(edited, 'xref').length, 0);

    // Abschnitt gelöscht → neu gescannt, der leere Abschnitt fällt weg.
    assert.equal(kinds(edited, 'emptyPage').length, 1);
    await cs.deletePage(f.a2.id, reqCtx());
    assert.equal(kinds(await get(), 'emptyPage').length, 0);
    assert.equal(loads, 3);

    // Kapitel vom Export ausgeschlossen → neu gescannt.
    await cs.savePage(f.a1.id, { html: TODO_HTML }, reqCtx());
    assert.equal(kinds(await get(), 'todo').length, 1);
    await cs.updateChapter(f.chA.id, { excluded: true }, reqCtx());
    assert.equal(kinds(await get(), 'todo').length, 0);
    assert.equal(loads, 4, 'nach dem Ausschluss ist nichts mehr im Umfang — kein HTML zu lesen');
  } finally {
    cs.loadPagesBatch = orig;
  }
});

test('Druckreife-Cache: Quelle aus dem Buch entfernt → der Beleg ist verwaist', async () => {
  const f = await seedFixture();
  const { createSource, linkSource, unlinkSource } = require('../../db/sources');
  const src = createSource(OWNER, { csl_type: 'book', title: 'Quelle Q', authors: [{ literal: 'Q' }] });
  linkSource(f.bookId, src.id, OWNER);
  await cs.savePage(f.a3.id, { html: `<p>Beleg <span class="cite" data-src="${src.id}">(Q)</span>.</p>` }, reqCtx());
  const get = async () => (await srv.api('GET', `/druckreife/${f.bookId}`)).json.items;
  const citesFor = (items) => kinds(items, 'cite').filter(i => i.sourceId === src.id);
  assert.equal(citesFor(await get()).length, 0);
  unlinkSource(f.bookId, src.id);
  assert.equal(citesFor(await get()).length, 1, 'Quellen-IDs stecken im Schlüssel');
});

test('Druckreife: offene Punkte aus Word-Rückläufen zählen mit derselben Sichtbarkeit wie Share-Links', async () => {
  const f = await seedFixture();
  const imp = db.prepare('INSERT INTO review_imports (book_id, created_by, filename) VALUES (?, ?, ?)');
  const ownImport = imp.run(f.bookId, OWNER, 'lektorat.docx').lastInsertRowid;
  const viewerImport = imp.run(f.bookId, VIEWER, 'leser.docx').lastInsertRowid;
  const ins = db.prepare(`INSERT INTO share_comments (import_id, body, anchor_quote, resolved_at, suggestion_text, suggestion_state)
                          VALUES (?, ?, ?, ?, ?, ?)`);
  ins.run(ownImport, 'Word-Kommentar', null, null, null, null);
  ins.run(ownImport, 'Word-Änderung', 'Er wartete.', null, 'Er harrte aus.', 'open');
  ins.run(ownImport, 'Word erledigt', null, NOW, null, null);
  ins.run(viewerImport, 'Word des Mitarbeiters', null, null, null, null);

  const owner = (await srv.api('GET', `/druckreife/${f.bookId}`)).json.items;
  assert.equal(kinds(owner, 'comment').length, 4, 'zwei Share-Threads + zwei offene Word-Kommentare');
  assert.equal(kinds(owner, 'suggestion').length, 2, 'Share-Vorschlag + Word-Änderung');

  const viewer = (await srv.api('GET', `/druckreife/${f.bookId}`, null, { as: VIEWER })).json.items;
  assert.deepEqual(kinds(viewer, 'comment').map(c => c.snippet).sort(), ['Allgemein', 'Word des Mitarbeiters']);
  assert.equal(kinds(viewer, 'suggestion').length, 0);
});
