'use strict';
// Jede Struktur-Änderung über die echten Content-Router hinterlässt eine
// info-Logzeile: Abschnitt/Kapitel anlegen, umbenennen, verschieben, löschen,
// Reihenfolge (mit Diff), Buch umbenennen/löschen, Revision wiederherstellen/
// anheften und jedes Speichern (PAGE_SAVE, auch Routine-Autosave).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

const ME = 'logspur@test.dev';
let ctx, srv, logger, contentStore;
const lines = [];

// Logzeilen seit dem letzten Aufruf.
function take() { return lines.splice(0); }
function hasLine(got, re) {
  assert.ok(got.some(l => re.test(l)), `erwartet ${re}, bekommen:\n${got.join('\n')}`);
}

test.before(async () => {
  ctx = bootstrap();
  const { db } = require('../../db/schema');
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(ME);
  logger = require('../../logger');
  contentStore = require('../../lib/content-store');
  for (const lvl of ['info', 'warn']) {
    const orig = logger[lvl].bind(logger);
    logger[lvl] = (msg, ...a) => { lines.push(`${lvl}: ${msg}`); return orig(msg, ...a); };
  }
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/content', require('../../routes/content'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

test('Content-Mutationen: je eine Logzeile mit Ids, Namen und Änderung', async () => {
  const book = await contentStore.createBook({ name: 'Logbuch' }, { session: { user: { email: ME } } });
  const B = book.id;
  require('../../db/book-access').grantAccess(B, ME, 'owner', ME);
  take();

  const c1 = (await srv.api('POST', '/content/chapters', { book_id: B, name: 'Eins' })).json;
  hasLine(take(), new RegExp(`^info: Kapitel angelegt: Kapitel ${c1.id} «Eins» \\(oberste Ebene\\)\\.$`));
  const c2 = (await srv.api('POST', '/content/chapters', { book_id: B, name: 'Zwei' })).json;
  take();

  const r = await srv.api('PUT', `/content/chapters/${c1.id}`, { name: 'Erstes' });
  assert.equal(r.status, 200);
  hasLine(take(), new RegExp(`^info: Kapitel geändert: Kapitel ${c1.id}: Name «Eins»→«Erstes»\\.$`));

  const p = (await srv.api('POST', '/content/pages', { book_id: B, chapter_id: c1.id, name: 'Szene', html: '<p>Hallo</p>' })).json;
  hasLine(take(), new RegExp(`^info: Abschnitt angelegt: Seite ${p.id} «Szene» in Kapitel ${c1.id} \\(\\d+ Zeichen HTML\\)\\.$`));

  // Routine-Autosave steht auf info.
  const s = await srv.api('PUT', `/content/pages/${p.id}`, { html: '<p>Hallo Welt</p>', save_reason: 'autosave' });
  assert.equal(s.status, 200);
  hasLine(take(), new RegExp(`^info: PAGE_SAVE Seite ${p.id}: .* Weg autosave `));

  // Reihenfolge: Abschnitt von Kapitel 1 nach Kapitel 2.
  const o = await srv.api('PUT', `/content/books/${B}/order`, {
    order_json: [{ type: 'chapter', id: c1.id, children: [] },
      { type: 'chapter', id: c2.id, children: [{ type: 'page', id: p.id }] }],
  });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  hasLine(take(), new RegExp(`^info: Reihenfolge gespeichert: 2 Kapitel, 1 Abschnitte; umgehängt: Abschnitt ${p.id} \\(Kapitel ${c1.id}→Kapitel ${c2.id}\\)\\.$`));

  // Revision anheften + wiederherstellen.
  const { db } = require('../../db/schema');
  const rev = db.prepare('SELECT id FROM page_revisions WHERE page_id = ? ORDER BY id LIMIT 1').get(p.id);
  assert.ok(rev, 'Revision vorhanden');
  assert.equal((await srv.api('PATCH', `/content/pages/${p.id}/revisions/${rev.id}`, { pinned: true, label: 'Erstfassung' })).status, 200);
  hasLine(take(), new RegExp(`^info: Revision angeheftet: Seite ${p.id} Revision #${rev.id} «Erstfassung»\\.$`));
  assert.equal((await srv.api('POST', `/content/pages/${p.id}/revisions/${rev.id}/restore`, {})).status, 200);
  hasLine(take(), new RegExp(`^info: Revision wiederhergestellt: Seite ${p.id} aus Revision #${rev.id} vom .+, neu .+\\.$`));

  assert.equal((await srv.api('DELETE', `/content/pages/${p.id}`)).status, 200);
  hasLine(take(), new RegExp(`^info: Abschnitt gelöscht: Seite ${p.id} «Szene» → Papierkorb \\(Geraet -\\)\\.$`));

  assert.equal((await srv.api('DELETE', `/content/chapters/${c2.id}`)).status, 200);
  hasLine(take(), new RegExp(`^info: Kapitel gelöscht: Kapitel ${c2.id} «Zwei» `));

  assert.equal((await srv.api('PUT', `/content/books/${B}`, { name: 'Logbuch 2' })).status, 200);
  hasLine(take(), /^info: Buch geändert: Name «Logbuch»→«Logbuch 2»\.$/);

  assert.equal((await srv.api('DELETE', `/content/books/${B}`)).status, 200);
  hasLine(take(), new RegExp(`^warn: Buch gelöscht: Buch ${B} «Logbuch 2» durch ${ME}\\.$`));
});

// Body-Write ohne Stempel überschreibt jeden fremden Stand ohne 409 — erlaubt
// (Vertrag), aber als warn sichtbar, mit Gerät und Client. Mit Stempel und
// beim reinen Umbenennen keine solche Zeile.
test('PAGE_SAVE_UNGUARDED: Body ohne expected_updated_at → warn mit Gerät und Client', async () => {
  const book = await contentStore.createBook({ name: 'Stempellos' }, { session: { user: { email: ME } } });
  require('../../db/book-access').grantAccess(book.id, ME, 'owner', ME);
  const p = (await srv.api('POST', '/content/pages', { book_id: book.id, name: 'S', html: '<p>A</p>' })).json;
  take();
  const dev = '0b5c3a1e-6a2f-4c1d-9e1a-5d2c7b9f0a99';
  const r = await srv.api('PUT', `/content/pages/${p.id}`, { html: '<p>B</p>', device_id: dev, save_reason: 'outbox' });
  assert.equal(r.status, 200);
  hasLine(take(), new RegExp(`^warn: PAGE_SAVE_UNGUARDED Seite ${p.id}: Body ohne expected_updated_at, Geraet ${dev} Client session Weg outbox `));

  const g = await srv.api('PUT', `/content/pages/${p.id}`, { html: '<p>C</p>', expected_updated_at: r.json.updated_at });
  assert.equal(g.status, 200);
  const rn = await srv.api('PUT', `/content/pages/${p.id}`, { name: 'Neu' });
  assert.equal(rn.status, 200);
  const got = take();
  assert.ok(!got.some(l => /PAGE_SAVE_UNGUARDED/.test(l)), got.join('\n'));
});
