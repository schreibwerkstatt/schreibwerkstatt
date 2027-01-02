'use strict';
// Integration test: Bearbeitungsstand an der HTTP-Schicht (docs/bearbeitungsstand.md).
//
// Was hier haengt und im Unit-Test (tests/unit/redaktion-status.test.mjs) nicht:
//   - die Kette kommt aus dem Buchtyp: ein Roman bekommt die Manuskript-Kette,
//     eine redaktionelle Stufe wird dort mit 400 abgewiesen (und umgekehrt);
//   - das Kapitel-Setzen erreicht alle Abschnitte inkl. Unterkapitel, und das
//     Buch kommt aus dem Kapitel, nicht vom Client;
//   - der Verlauf liefert die Verteilung je Tag.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;

const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: 'autor@test.dev', mount: (app) => {
    app.use('/redaktion', require('../../routes/redaktion'));
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = 'autor@test.dev';
  for (const t of ['page_editorial_status_events', 'page_editorial_status', 'book_order',
    'pages', 'chapters', 'book_settings', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

function ensureUser(email) {
  db.prepare(`INSERT INTO app_users (email, global_role, created_at)
              VALUES (?, 'user', ?) ON CONFLICT(email) DO NOTHING`)
    .run(email, NOW);
}

/** Buch mit Kapitel A (zwei Abschnitte) + Unterkapitel A.1 (ein Abschnitt) und
 *  Kapitel B (ein Abschnitt). */
function seed(bookId, buchtyp, user = 'autor@test.dev') {
  ensureUser(user);
  seedBook({ id: bookId, name: `Buch ${bookId}`, user, buchtyp, now: NOW });
  const insChap = db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, position, parent_chapter_id, updated_at)
                              VALUES (?, ?, ?, ?, ?, ?)`);
  const chA = bookId * 10 + 1, chA1 = bookId * 10 + 2, chB = bookId * 10 + 3;
  insChap.run(chA, bookId, 'A', 1, null, NOW);
  insChap.run(chA1, bookId, 'A.1', 1, chA, NOW);
  insChap.run(chB, bookId, 'B', 2, null, NOW);
  const insPage = db.prepare(`INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, position, updated_at)
                              VALUES (?, ?, ?, ?, '<p>Text</p>', ?, ?)`);
  const p = (n) => bookId * 100 + n;
  insPage.run(p(1), bookId, chA, 'A-1', 1, NOW);
  insPage.run(p(2), bookId, chA, 'A-2', 2, NOW);
  insPage.run(p(3), bookId, chA1, 'A.1-1', 1, NOW);
  insPage.run(p(4), bookId, chB, 'B-1', 1, NOW);
  return { bookId, chA, chA1, chB, pages: [p(1), p(2), p(3), p(4)] };
}

test('Roman: Manuskript-Kette, Stand gilt auch ohne publizistischen Buchtyp', async () => {
  const { bookId } = seed(7701, 'roman');
  const r = await srv.api('GET', `/redaktion/${bookId}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.enabled, true);
  assert.equal(r.json.journalistic, false);
  assert.deepEqual(r.json.stufen, ['rohfassung', 'ueberarbeitet', 'redigiert', 'final']);
  assert.equal(r.json.counts.ohne, 4);
});

test('die Kette haengt am Buchtyp: fremde Stufe → 400, eigene → 200', async () => {
  const roman = seed(7702, 'roman');
  let r = await srv.api('PUT', `/redaktion/page/${roman.pages[0]}`, { status: 'freigegeben' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_VALUE');
  r = await srv.api('PUT', `/redaktion/page/${roman.pages[0]}`, { status: 'redigiert' });
  assert.equal(r.status, 200);
  assert.equal(r.json.entry.status, 'redigiert');
  assert.equal(r.json.counts.redigiert, 1);

  const beitrag = seed(7703, 'journalismus');
  r = await srv.api('PUT', `/redaktion/page/${beitrag.pages[0]}`, { status: 'final' });
  assert.equal(r.status, 400);
  r = await srv.api('PUT', `/redaktion/page/${beitrag.pages[0]}`, { status: 'freigegeben' });
  assert.equal(r.status, 200);
});

test('Kapitel setzen erreicht alle Abschnitte inkl. Unterkapitel, nicht das Nachbarkapitel', async () => {
  const s = seed(7704, 'roman');
  const r = await srv.api('PUT', `/redaktion/chapter/${s.chA}`, { status: 'ueberarbeitet' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(Object.keys(r.json.entries).sort(), s.pages.slice(0, 3).map(String).sort());
  const g = await srv.api('GET', `/redaktion/${s.bookId}`);
  for (const id of s.pages.slice(0, 3)) assert.equal(g.json.pages[String(id)]?.status, 'ueberarbeitet');
  assert.equal(g.json.pages[String(s.pages[3])], undefined, 'Kapitel B bleibt unberuehrt');

  // Entfernen geht ueber denselben Weg.
  const c = await srv.api('PUT', `/redaktion/chapter/${s.chA1}`, { status: null });
  assert.equal(c.status, 200);
  assert.equal(c.json.entries[String(s.pages[2])], null);
});

test('Umbenennen laesst den Stand aktuell, geaenderter Text nicht', async () => {
  const s = seed(7714, 'roman');
  const store = require('../../lib/content-store');
  const pid = s.pages[0];
  const stale = async () => (await srv.api('GET', `/redaktion/${s.bookId}`)).json.pages[String(pid)].stale;
  const { html } = await store.savePage(pid, { html: '<p>Text eins</p>' });
  await srv.api('PUT', `/redaktion/page/${pid}`, { status: 'final' });
  await store.savePage(pid, { name: 'Neuer Name' });
  assert.equal(await stale(), false, 'nur der Name');
  await store.savePage(pid, { name: 'Noch einer', html });
  assert.equal(await stale(), false, 'Name + unveraenderter Text');
  await store.savePage(pid, { html: '<p>Text zwei</p>' });
  assert.equal(await stale(), true);
  await store.savePage(pid, { name: 'Dritter' });
  assert.equal(await stale(), true, 'Umbenennen macht einen ueberholten Stand nicht gueltig');
});

test('Kapitel eines fremden Buchs: 403', async () => {
  const fremd = seed(7705, 'roman', 'fremd@test.dev');
  const r = await srv.api('PUT', `/redaktion/chapter/${fremd.chA}`, { status: 'final' });
  assert.equal(r.status, 403);
});

test('Verlauf: je Tag die Verteilung nach dem letzten Wechsel', async () => {
  const s = seed(7706, 'roman');
  await srv.api('PUT', `/redaktion/page/${s.pages[0]}`, { status: 'rohfassung' });
  await srv.api('PUT', `/redaktion/page/${s.pages[0]}`, { status: 'final' });
  await srv.api('PUT', `/redaktion/page/${s.pages[1]}`, { status: 'redigiert' });
  // Dieselbe Stufe erneut: Anker frisch, aber kein Ereignis.
  await srv.api('PUT', `/redaktion/page/${s.pages[1]}`, { status: 'redigiert' });
  const n = db.prepare('SELECT COUNT(*) AS n FROM page_editorial_status_events').get().n;
  assert.equal(n, 3);

  const h = await srv.api('GET', `/redaktion/${s.bookId}/history`);
  assert.equal(h.status, 200);
  assert.equal(h.json.daily.length, 1, 'alle Wechsel am selben Tag');
  const day = h.json.daily[0];
  assert.equal(day.final, 1);
  assert.equal(day.redigiert, 1);
  assert.equal(day.rohfassung, 0, 'der Zwischenstand des Tages zaehlt nicht');
});

// ── Freigabe-Bedenken (lib/freigabe-bedenken.js) ─────────────────────────────

function seedBedenken(bookId) {
  const s = seed(bookId, 'journalismus');
  const { createSource, linkSource } = require('../../db/sources');
  const offen = createSource('autor@test.dev', { csl_type: 'interview', title: 'Gespraech Keller', authors: [{ literal: 'Keller' }], oton_auth: 'ausstehend' });
  const frei  = createSource('autor@test.dev', { csl_type: 'interview', title: 'Gespraech Frei', authors: [{ literal: 'Frei' }], oton_auth: 'freigegeben' });
  linkSource(bookId, offen.id, 'autor@test.dev');
  linkSource(bookId, frei.id, 'autor@test.dev');
  const cite = db.prepare('INSERT INTO source_citations (source_id, page_id, count, first_offset) VALUES (?, ?, 1, 0)');
  cite.run(offen.id, s.pages[0]);
  cite.run(frei.id, s.pages[1]);
  const { saveStructureCheck, setPageTextsorte } = require('../../db/textsorte');
  db.prepare("UPDATE book_settings SET textsorte = 'bericht' WHERE book_id = ?").run(bookId);
  saveStructureCheck(s.pages[1], bookId, { textsorte: 'bericht', gesamturteil: 'verfehlt', result: {} });
  saveStructureCheck(s.pages[3], bookId, { textsorte: 'bericht', gesamturteil: 'traegt', result: {} });
  // Befund gegen eine inzwischen geaenderte Textsorte: zaehlt nicht mehr.
  saveStructureCheck(s.pages[2], bookId, { textsorte: 'bericht', gesamturteil: 'verfehlt', result: {} });
  setPageTextsorte(s.pages[2], bookId, 'kommentar');
  return { ...s, offen, frei };
}

test('Freigeben liefert Bedenken mit: unautorisierter O-Ton bzw. verfehlte Form', async () => {
  for (const t of ['source_citations', 'book_source_links', 'sources', 'page_structure_checks', 'page_textsorte']) db.prepare(`DELETE FROM ${t}`).run();
  const s = seedBedenken(7790);

  let r = await srv.api('PUT', `/redaktion/page/${s.pages[0]}`, { status: 'freigegeben' });
  assert.equal(r.status, 200);
  assert.equal(r.json.entry.status, 'freigegeben', 'Hinweis, kein Gate: die Stufe ist gesetzt');
  assert.equal(r.json.bedenken.struktur, null);
  assert.deepEqual(r.json.bedenken.otone.map(o => [o.source_id, o.oton_auth]), [[s.offen.id, 'ausstehend']]);

  r = await srv.api('PUT', `/redaktion/page/${s.pages[1]}`, { status: 'freigegeben' });
  assert.equal(r.json.bedenken.struktur.urteil, 'verfehlt');
  assert.deepEqual(r.json.bedenken.otone, [], 'autorisierter O-Ton ist kein Bedenken');

  r = await srv.api('PUT', `/redaktion/page/${s.pages[3]}`, { status: 'freigegeben' });
  assert.equal(r.json.bedenken, null, 'tragende Form ohne O-Ton: nichts zu melden');

  r = await srv.api('PUT', `/redaktion/page/${s.pages[0]}`, { status: 'gegengelesen' });
  assert.equal(r.json.bedenken, null, 'nur die Freigabe fragt');

  r = await srv.api('PUT', `/redaktion/chapter/${s.chA}`, { status: 'freigegeben' });
  assert.deepEqual(Object.keys(r.json.bedenken).sort(), [String(s.pages[0]), String(s.pages[1])].sort(),
    'A.1-1 (pages[2]) traegt einen Befund gegen die alte Textsorte und zaehlt nicht');

  r = await srv.api('GET', `/redaktion/${s.bookId}/bedenken`);
  assert.equal(r.json.enabled, true);
  assert.deepEqual(Object.keys(r.json.pages).sort(), [String(s.pages[0]), String(s.pages[1])].sort());
  assert.equal(r.json.pages[s.pages[0]].otone[0].title, 'Gespraech Keller');
});

test('Freigabe-Bedenken: Roman → enabled:false', async () => {
  const s = seed(7791, 'roman');
  const r = await srv.api('GET', `/redaktion/${s.bookId}/bedenken`);
  assert.deepEqual(r.json, { enabled: false, pages: {} });
});
