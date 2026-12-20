'use strict';
// POST /content/pages/:id/merge-next — Folgeabschnitt in A aufgehen lassen
// (Kapitelbaum). Verifiziert an den echten Routern unter Express:
//   - A traegt A + B, B ist geloescht und liegt im Papierkorb (wiederherstellbar),
//     die Reihenfolge im Kapitel schliesst die Luecke,
//   - Block-IDs bleiben (Kommentar-Anker), ein Duplikat bekommt B neu,
//   - was an B haengt, zieht zu A: Bilder, Ideen, Seiten-Chats, Share-Link samt
//     Leser-Kommentar, Recherche-Verknuepfung (Dublette faellt), Szene, erste
//     Erwaehnung, Schreibzeit (addiert),
//   - Bearbeitungsstand: schwaechere Stufe, Notizen aneinander,
//   - Revisionen: `before merge` + `merge from #B` auf A,
//   - 409 MERGE_NOT_ADJACENT (nicht direkt folgend / anderes Kapitel),
//     409 PAGE_CONFLICT bei veraltetem Stempel (nichts geschrieben),
//     409 MERGE_BLOG_LINKED, 423 bei fremder Sperre auf B, 403 ohne editor-Recht.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;

const ME = 'autorin@test.dev';
const VIEWER = 'leser@test.dev';
const OTHER = 'fremd@test.dev';
const BOOK = 9401;
const CHAPTER = 9411;
const CHAPTER2 = 9412;
const PAGE_A = 94011;
const PAGE_B = 94012;
const PAGE_C = 94013;
const PAGE_D = 94014;
const NOW = '2026-01-01T00:00:00.000Z';
const LATER = '2026-01-02T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/content', require('../../routes/content'));
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

const HTML_A = '<p data-bid="bbbb0001">Anfang von A.</p><p data-bid="bbbb0002">Ende von A.</p>';
const HTML_B = '<p data-bid="bbbb0002">Doppelte ID in B.</p><p data-bid="bbbb0003">Zweiter Absatz von B.</p>';

test.beforeEach(() => {
  for (const t of ['share_comments', 'share_links', 'page_revisions', 'page_images', 'page_deletions',
    'ideen', 'chat_sessions', 'research_item_links', 'research_items', 'figure_scenes', 'lektorat_time',
    'page_editorial_status', 'page_editorial_status_events', 'blog_page_links', 'blog_connections', 'page_locks',
    'figures', 'book_access', 'book_order']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  db.prepare('DELETE FROM pages').run();
  db.prepare('DELETE FROM chapters').run();
  db.prepare('DELETE FROM books').run();
  const insUser = db.prepare('INSERT OR IGNORE INTO app_users (email, created_at) VALUES (?, ?)');
  for (const e of [ME, VIEWER, OTHER]) insUser.run(e, NOW);
  seedBook({ id: BOOK, name: 'Roman', user: ME, role: 'editor', now: NOW });
  const insChap = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)');
  insChap.run(CHAPTER, BOOK, 'Kapitel 1', 0, NOW);
  insChap.run(CHAPTER2, BOOK, 'Kapitel 2', 1, NOW);
  const insPage = db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
                              VALUES (?, ?, ?, ?, ?, ?, ?)`);
  insPage.run(PAGE_A, BOOK, 'Erster', CHAPTER, 0, NOW, HTML_A);
  insPage.run(PAGE_B, BOOK, 'Zweiter', CHAPTER, 1, NOW, HTML_B);
  insPage.run(PAGE_C, BOOK, 'Dritter', CHAPTER, 2, NOW, '<p>Dritter.</p>');
  insPage.run(PAGE_D, BOOK, 'Anderes Kapitel', CHAPTER2, 0, NOW, '<p>Kapitel zwei.</p>');
  require('../../db/book-access').grantAccess(BOOK, VIEWER, 'viewer', ME);
});

function chapterOrder() {
  const tree = require('../../db/book-order').ensureTree(BOOK).tree;
  const ch = tree.find(n => n.type === 'chapter' && n.id === CHAPTER);
  return ch.children.filter(n => n.type === 'page').map(n => n.id);
}

const merge = (a, b, extra = {}) => srv.api('POST', `/content/pages/${a}/merge-next`, { next_page_id: b, ...extra });

test('Merge: A traegt A + B, B liegt im Papierkorb, Reihenfolge schliesst die Luecke', async () => {
  const r = await merge(PAGE_A, PAGE_B, { expected_updated_at: NOW, next_expected_updated_at: NOW });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.page.id, PAGE_A);
  assert.deepEqual(r.json.merged, { id: PAGE_B, name: 'Zweiter' });

  const html = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(PAGE_A).body_html;
  assert.match(html, /Anfang von A\..*Ende von A\..*Doppelte ID in B\..*Zweiter Absatz von B\./s);
  // A behaelt seine IDs, B seine eindeutigen; die doppelte ID bekommt B neu.
  const bids = [...html.matchAll(/data-bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(bids.length, 4);
  assert.equal(new Set(bids).size, 4);
  assert.deepEqual([bids[0], bids[1], bids[3]], ['bbbb0001', 'bbbb0002', 'bbbb0003']);

  assert.equal(db.prepare('SELECT 1 FROM pages WHERE page_id = ?').get(PAGE_B), undefined);
  const trash = db.prepare('SELECT page_name, body_html, chapter_id, deleted_by_email FROM page_deletions WHERE page_id = ?').get(PAGE_B);
  assert.equal(trash.page_name, 'Zweiter');
  assert.equal(trash.body_html, HTML_B);
  assert.equal(trash.chapter_id, CHAPTER);
  assert.equal(trash.deleted_by_email, ME);
  assert.deepEqual(chapterOrder(), [PAGE_A, PAGE_C]);

  const revs = db.prepare('SELECT source, summary FROM page_revisions WHERE page_id = ? ORDER BY id').all(PAGE_A);
  assert.deepEqual(revs.map(r => [r.source, r.summary]), [['main', 'before merge'], ['merge', `merge from #${PAGE_B}`]]);
});

test('Merge: was an B haengt, zieht zu A', async () => {
  const { insertPageImage } = require('../../db/page-images');
  const img = insertPageImage({ pageId: PAGE_B, mime: 'image/jpeg', image: Buffer.from('b') });
  db.prepare(`UPDATE pages SET body_html = body_html || ? WHERE page_id = ?`)
    .run(`<figure><img src="/content/page-image/${img}" alt=""></figure>`, PAGE_B);
  db.prepare(`INSERT INTO ideen (book_id, user_email, page_id, content, created_at, updated_at) VALUES (?, ?, ?, 'Idee an B', ?, ?)`)
    .run(BOOK, ME, PAGE_B, NOW, NOW);
  db.prepare(`INSERT INTO chat_sessions (book_id, kind, page_id, user_email, created_at, last_message_at) VALUES (?, 'page', ?, ?, ?, ?)`)
    .run(BOOK, PAGE_B, ME, NOW, NOW);
  db.prepare(`INSERT INTO share_links (token, kind, page_id, book_id, owner_email, created_at) VALUES ('tok-b', 'page', ?, ?, ?, ?)`)
    .run(PAGE_B, BOOK, ME, NOW);
  db.prepare(`INSERT INTO share_comments (share_token, reader_name, body, anchor_bid, anchor_quote, created_at)
              VALUES ('tok-b', 'Leserin', 'Schoen!', 'bbbb0003', 'Zweiter Absatz', ?)`).run(NOW);
  db.prepare(`INSERT INTO figure_scenes (book_id, user_email, titel, page_id, updated_at) VALUES (?, ?, 'Szene', ?, ?)`)
    .run(BOOK, ME, PAGE_B, NOW);
  db.prepare(`INSERT INTO figures (id, book_id, fig_id, name, user_email, erste_erwaehnung_page_id, updated_at)
              VALUES (941, ?, 'f1', 'Mara', ?, ?, ?)`).run(BOOK, ME, PAGE_B, NOW);
  const insTime = db.prepare('INSERT INTO lektorat_time (user_email, book_id, page_id, date, seconds) VALUES (?, ?, ?, ?, ?)');
  insTime.run(ME, BOOK, PAGE_A, '2026-01-01', 60);
  insTime.run(ME, BOOK, PAGE_B, '2026-01-01', 30);
  insTime.run(ME, BOOK, PAGE_B, '2026-01-02', 10);

  const r = await merge(PAGE_A, PAGE_B);
  assert.equal(r.status, 200, JSON.stringify(r.json));

  assert.equal(db.prepare('SELECT page_id FROM page_images WHERE id = ?').get(img).page_id, PAGE_A);
  assert.equal(db.prepare(`SELECT page_id FROM ideen WHERE content = 'Idee an B'`).get().page_id, PAGE_A);
  assert.equal(db.prepare('SELECT page_id FROM chat_sessions').get().page_id, PAGE_A);
  assert.equal(db.prepare(`SELECT page_id FROM share_links WHERE token = 'tok-b'`).get().page_id, PAGE_A);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM share_comments WHERE share_token = 'tok-b'`).get().n, 1);
  assert.equal(db.prepare('SELECT page_id FROM figure_scenes').get().page_id, PAGE_A);
  assert.equal(db.prepare('SELECT erste_erwaehnung_page_id AS p FROM figures WHERE id = 941').get().p, PAGE_A);
  const times = db.prepare('SELECT page_id, date, seconds FROM lektorat_time ORDER BY date').all();
  assert.deepEqual(times.map(t => [t.page_id, t.date, t.seconds]), [[PAGE_A, '2026-01-01', 90], [PAGE_A, '2026-01-02', 10]]);
});

test('Merge: Ereignis an A und B haengt danach einmal an A', async () => {
  const ev = db.prepare(`INSERT INTO zeitstrahl_events (book_id, user_email, datum, ereignis) VALUES (?, ?, '1900', 'Taufe')`)
    .run(BOOK, ME).lastInsertRowid;
  const insZep = db.prepare('INSERT INTO zeitstrahl_event_pages (event_id, page_id, sort_order) VALUES (?, ?, ?)');
  insZep.run(ev, PAGE_A, 0);
  insZep.run(ev, PAGE_B, 1);
  const r = await merge(PAGE_A, PAGE_B);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const rows = db.prepare('SELECT page_id FROM zeitstrahl_event_pages WHERE event_id = ?').all(ev);
  assert.deepEqual(rows.map(x => x.page_id), [PAGE_A]);
  db.prepare('DELETE FROM zeitstrahl_events WHERE id = ?').run(ev);
});

test('Merge: meldet umgehaengte Bereiche auf dem Buch-Kanal (andere Tabs/Geraete)', async () => {
  db.prepare(`INSERT INTO ideen (book_id, user_email, page_id, content, created_at, updated_at) VALUES (?, ?, ?, 'Idee an B', ?, ?)`)
    .run(BOOK, ME, PAGE_B, NOW, NOW);
  const { bus } = require('../../lib/book-events');
  const kinds = [];
  const onMeta = (bookId, kind) => { if (bookId === BOOK) kinds.push(kind); };
  bus.on('meta', onMeta);
  try {
    const r = await merge(PAGE_A, PAGE_B);
    assert.equal(r.status, 200, JSON.stringify(r.json));
  } finally {
    bus.off('meta', onMeta);
  }
  assert.ok(kinds.includes('ideen'), `gemeldet: ${kinds.join(',')}`);
  assert.ok(kinds.includes('redaktion'), `gemeldet: ${kinds.join(',')}`);
  assert.ok(!kinds.includes('recherche'), 'nichts umgehaengt → keine Meldung');
});

test('Loeschen: meldet die angehaengten Bereiche ebenfalls auf dem Buch-Kanal', async () => {
  const { bus } = require('../../lib/book-events');
  const kinds = [];
  const onMeta = (bookId, kind) => { if (bookId === BOOK) kinds.push(kind); };
  bus.on('meta', onMeta);
  try {
    const r = await srv.api('DELETE', `/content/pages/${PAGE_C}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
  } finally {
    bus.off('meta', onMeta);
  }
  assert.ok(kinds.includes('ideen') && kinds.includes('redaktion'), `gemeldet: ${kinds.join(',')}`);
});

test('Merge: unbekanntes Geraet wird registriert statt 500', async () => {
  const dev = '11111111-2222-4333-8444-555555555555';
  const r = await merge(PAGE_A, PAGE_B, { device_id: dev });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(db.prepare('SELECT last_editor_device_id AS d FROM pages WHERE page_id = ?').get(PAGE_A).d, dev);
});

test('Merge: Bearbeitungsstand — schwaechere Stufe, Notizen aneinander', async () => {
  const ins = db.prepare(`INSERT INTO page_editorial_status (page_id, book_id, status, note, content_updated_at, updated_by, updated_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`);
  ins.run(PAGE_A, BOOK, 'final', 'A fertig', NOW, ME, NOW);
  ins.run(PAGE_B, BOOK, 'ueberarbeitet', 'B offen', NOW, ME, NOW);
  const r = await merge(PAGE_A, PAGE_B);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const st = db.prepare('SELECT status, note, content_updated_at FROM page_editorial_status WHERE page_id = ?').get(PAGE_A);
  assert.equal(st.status, 'ueberarbeitet');
  assert.equal(st.note, 'A fertig\n\nB offen');
  // Beide Staende waren aktuell → der neue Anker ist der neue Seitenstand.
  const upd = db.prepare('SELECT updated_at FROM pages WHERE page_id = ?').get(PAGE_A).updated_at;
  assert.equal(st.content_updated_at, upd);
  const ev = db.prepare('SELECT status FROM page_editorial_status_events WHERE page_id = ?').all(PAGE_A);
  assert.deepEqual(ev.map(e => e.status), ['ueberarbeitet']);
});

test('Merge: nur der direkt folgende Abschnitt im selben Kapitel', async () => {
  let r = await merge(PAGE_A, PAGE_C);
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'MERGE_NOT_ADJACENT');
  r = await merge(PAGE_C, PAGE_D);
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'MERGE_NOT_ADJACENT');
  assert.ok(db.prepare('SELECT 1 FROM pages WHERE page_id = ?').get(PAGE_C));
  assert.ok(db.prepare('SELECT 1 FROM pages WHERE page_id = ?').get(PAGE_D));
});

test('Merge: veralteter Stempel auf B → 409, nichts geschrieben', async () => {
  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = ?').run(LATER, PAGE_B);
  const r = await merge(PAGE_A, PAGE_B, { expected_updated_at: NOW, next_expected_updated_at: NOW });
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'PAGE_CONFLICT');
  assert.equal(r.json.page_id, PAGE_B);
  assert.equal(db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(PAGE_A).body_html, HTML_A);
  assert.ok(db.prepare('SELECT 1 FROM pages WHERE page_id = ?').get(PAGE_B));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM page_deletions').get().n, 0);
});

test('Merge: B mit Blog-Beitrag verknuepft → 409 MERGE_BLOG_LINKED', async () => {
  db.prepare(`INSERT INTO blog_connections (id, book_id, base_url, username, password_enc, created_at, updated_at)
              VALUES (941, ?, 'https://blog.example', 'u', 'x', ?, ?)`).run(BOOK, NOW, NOW);
  db.prepare('INSERT INTO blog_page_links (page_id, blog_id, wp_post_id, wp_modified_at, excerpt_from_app) VALUES (?, 941, 7, ?, 0)')
    .run(PAGE_B, NOW);
  const r = await merge(PAGE_A, PAGE_B);
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'MERGE_BLOG_LINKED');
  assert.ok(db.prepare('SELECT 1 FROM pages WHERE page_id = ?').get(PAGE_B));
});

test('Merge: fremde Sperre auf B → 423; viewer → 403', async () => {
  db.prepare(`INSERT INTO page_locks (page_id, book_id, locked_by_email, reason, acquired_at, expires_at, last_heartbeat_at)
              VALUES (?, ?, ?, 'lektorat', ?, '2099-01-01T00:00:00.000Z', ?)`).run(PAGE_B, BOOK, OTHER, NOW, NOW);
  let r = await merge(PAGE_A, PAGE_B);
  assert.equal(r.status, 423);
  assert.equal(r.json.page_id, PAGE_B);
  db.prepare('DELETE FROM page_locks').run();
  r = await srv.api('POST', `/content/pages/${PAGE_A}/merge-next`, { next_page_id: PAGE_B }, { as: VIEWER });
  assert.equal(r.status, 403);
  assert.ok(db.prepare('SELECT 1 FROM pages WHERE page_id = ?').get(PAGE_B));
});
