'use strict';
// Revisions-Routen + Schreibhook: Ausgangsstand vor dem ersten Save, Restore
// mit eigener Quelle, Anheften (Rechte, Validierung, Retention), Vorgaengerin
// und Ausliefer-Haertung im Detail, `older`/`pinned` in der Liste.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'autorin@test.dev';
const VIEWER = 'leser@test.dev';
const BOOK = 9501;
const OLD = '2025-03-01T08:00:00.000Z';
const NOW = '2026-01-01T00:00:00.000Z';

let ctx, db, srv, pageId;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/content', require('../../routes/content'));
  } });
  for (const e of [OWNER, VIEWER]) db.prepare('INSERT OR IGNORE INTO app_users (email, created_at) VALUES (?, ?)').run(e, NOW);
  // Alt-Bestand: Inhalt ohne jede Revision, Stand OLD.
  ({ pageId } = seedBook({ id: BOOK, name: 'Roman', user: OWNER, role: 'owner',
    page: '<p>Ursprungstext</p>', pageName: 'Abschnitt', now: OLD }));
  require('../../db/book-access').grantAccess(BOOK, VIEWER, 'viewer', OWNER);
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

const revRows = () => db.prepare(
  'SELECT id, body_html, source, summary, created_at, pinned, label FROM page_revisions WHERE page_id = ? ORDER BY created_at, id',
).all(pageId);

// Nutzungs-Events (docs/usage-events.md) der Revisions-Routen, aelteste zuerst.
const usage = (event) => db.prepare(
  'SELECT meta_json FROM usage_events WHERE event = ? AND user_email = ? ORDER BY rowid',
).all(event, OWNER).map(r => JSON.parse(r.meta_json || '{}'));

test('erster Save sichert den Ausgangsstand, datiert auf dessen updated_at', async () => {
  assert.equal(revRows().length, 0);
  const r = await srv.api('PUT', `/content/pages/${pageId}`, { html: '<p>Neuer Text</p>', expected_updated_at: OLD });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const rows = revRows();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].summary, 'baseline');
  assert.equal(rows[0].created_at, OLD);
  assert.match(rows[0].body_html, /Ursprungstext/);
  assert.match(rows[1].body_html, /Neuer Text/);

  // Zweiter Save: kein weiterer Ausgangsstand.
  const cur = db.prepare('SELECT updated_at FROM pages WHERE page_id = ?').get(pageId).updated_at;
  await srv.api('PUT', `/content/pages/${pageId}`, { html: '<p>Neuer <strong>Text</strong></p>', expected_updated_at: cur });
  const after = revRows();
  assert.equal(after.length, 3, 'Formatierungs-Aenderung braucht eine Revision');
  assert.equal(after.filter(x => x.summary === 'baseline').length, 1);
});

test('Restore schreibt Quelle restore + Summary mit Ursprung', async () => {
  const base = revRows()[0];
  const r = await srv.api('POST', `/content/pages/${pageId}/revisions/${base.id}/restore`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const last = revRows().at(-1);
  assert.equal(last.source, 'restore');
  assert.equal(last.summary, `restored from #${base.id}`);
  // Nutzungs-Event mit dem Alter der Ziel-Revision (Ausgangsstand von 2025).
  assert.deepEqual(usage('revision.restore'), [{ ageBucket: 'older' }]);
});

test('Restore auf den aktuellen Stand: unchanged, kein Write, kein Event', async () => {
  const before = revRows();
  const pageBefore = db.prepare('SELECT updated_at, body_html FROM pages WHERE page_id = ?').get(pageId);
  const newest = before.at(-1);
  const events = usage('revision.restore').length;
  const r = await srv.api('POST', `/content/pages/${pageId}/revisions/${newest.id}/restore`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.unchanged, true);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.restored_from, newest.id);
  assert.equal(r.json.page.id, pageId);
  assert.equal(revRows().length, before.length, 'keine neue Revision');
  assert.deepEqual(db.prepare('SELECT updated_at, body_html FROM pages WHERE page_id = ?').get(pageId), pageBefore, 'Abschnitt unberuehrt');
  assert.equal(usage('revision.restore').length, events, 'kein Nutzungs-Event');

  // Gleich nur bis auf Block-IDs: ebenfalls kein Write (alte IDs zurueckzuholen
  // aendert nichts Sichtbares und braeche Anker an den aktuellen Bloecken).
  const sameText = db.prepare('INSERT INTO page_revisions (page_id, book_id, body_html, source, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .get(pageId, BOOK, pageBefore.body_html.replace(/ data-bid="[^"]*"/g, ''), 'main', '2025-06-01T00:00:00.000Z').id;
  const r2 = await srv.api('POST', `/content/pages/${pageId}/revisions/${sameText}/restore`, {});
  assert.equal(r2.json.unchanged, true);
  assert.equal(db.prepare('SELECT updated_at FROM pages WHERE page_id = ?').get(pageId).updated_at, pageBefore.updated_at);
  db.prepare('DELETE FROM page_revisions WHERE id = ?').run(sameText);
});

test('PATCH anheften: editor-Recht, Validierung, Name', async () => {
  const target = revRows()[1];
  const denied = await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true }, { as: VIEWER });
  assert.equal(denied.status, 403);

  assert.equal((await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, {})).json.error_code, 'PINNED_REQUIRED');
  assert.equal((await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true, label: 5 })).json.error_code, 'INVALID_LABEL');
  assert.equal((await srv.api('PATCH', `/content/pages/${pageId}/revisions/999999`, { pinned: true })).status, 404);

  const ok = await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true, label: 'Meilenstein' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.revision.pinned, 1);
  assert.equal(ok.json.revision.label, 'Meilenstein');
  assert.equal(ok.json.revision.body_html, undefined);

  // Nutzungs-Events: abgelehnte/ungueltige Anfragen zaehlen nicht; Umbenennen
  // einer angehefteten Revision ist `rename`, nicht ein zweites Anheften.
  await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true, label: 'Neu' });
  await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: false });
  await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true, label: 'Meilenstein' });
  assert.deepEqual(usage('revision.pin'), [
    { action: 'pin', named: 'yes' },
    { action: 'rename', named: 'yes' },
    { action: 'unpin', named: 'no' },
    { action: 'pin', named: 'yes' },
  ]);
});

test('Liste: pinned nur ohne Cursor, older am Fensterrand', async () => {
  const first = await srv.api('GET', `/content/pages/${pageId}/revisions?limit=1`);
  assert.equal(first.status, 200);
  assert.equal(first.json.has_more, true);
  assert.ok(first.json.older, 'older fehlt bei has_more');
  assert.deepEqual(first.json.pinned.map(r => r.label), ['Meilenstein']);

  const last = first.json.revisions[0];
  const next = await srv.api('GET', `/content/pages/${pageId}/revisions?before=${encodeURIComponent(last.created_at)}&before_id=${last.id}`);
  assert.equal(next.json.pinned, undefined);
  assert.equal(next.json.revisions[0].id, first.json.older.id, 'older = erste Zeile der Folgeseite');
});

test('Detail: prev + aktive Inhalte entfernt', async () => {
  const id = db.prepare(`INSERT INTO page_revisions (page_id, book_id, body_html, source, created_at)
                         VALUES (?, ?, ?, 'main', ?)`).run(pageId, BOOK, '<p onclick="alert(1)">Alt<script>x()</script></p>', '2026-06-01T00:00:00.000Z').lastInsertRowid;
  const r = await srv.api('GET', `/content/pages/${pageId}/revisions/${id}`);
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.json.revision.body_html, /onclick|<script/);
  assert.match(r.json.revision.body_html, /Alt/);
  assert.ok(r.json.prev?.id, 'prev fehlt');
  assert.equal(r.json.prev.body_html, undefined);

  const oldest = revRows()[0];
  const o = await srv.api('GET', `/content/pages/${pageId}/revisions/${oldest.id}`);
  assert.equal(o.json.prev, null);
});

test('Retention: angeheftete Revision ueberlebt pruneTiered', () => {
  const pinned = revRows().find(r => r.pinned);
  db.prepare('UPDATE page_revisions SET created_at = ? WHERE id = ?').run('2024-01-02T00:00:00.000Z', pinned.id);
  require('../../db/page-revisions').pruneTiered({ floor: 1 });
  assert.ok(revRows().some(r => r.id === pinned.id));
});

// Restore einer Revision von vor dem Teilen: der hintere Teil liegt mit seinen
// Block-IDs laengst im neuen Abschnitt. Kaeme die alte Revision mit denselben
// IDs zurueck, stuenden zwei Abschnitte unter einer ID — findPagesByBlockIds
// und die Kommentar-Anker naehmen den ersten. Der Restore laesst darum jede ID
// fallen, die ein anderer Abschnitt des Buchs traegt; die eigenen bleiben.
test('Restore: Block-IDs eines anderen Abschnitts kommen nicht zurueck', async () => {
  const other = db.prepare(
    'INSERT INTO pages (book_id, page_name, position, updated_at, body_html) VALUES (?, ?, 1, ?, ?)',
  ).run(BOOK, 'Schwanz', NOW, '<p data-bid="tail0001">Zweite Hälfte</p>').lastInsertRowid;
  const own = (db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(pageId).body_html.match(/data-bid="([^"]+)"/) || [])[1];
  assert.ok(own, 'Abschnitt hat keine Block-ID');
  const rev = db.prepare('INSERT INTO page_revisions (page_id, book_id, body_html, source, summary, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .get(pageId, BOOK, `<p data-bid="${own}">Vorne</p><p data-bid="tail0001">Zweite Hälfte</p>`, 'main', 'before split', '2025-07-01T00:00:00.000Z').id;
  const r = await srv.api('POST', `/content/pages/${pageId}/revisions/${rev}/restore`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const body = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(pageId).body_html;
  assert.match(body, /Zweite Hälfte/);
  assert.doesNotMatch(body, /data-bid="tail0001"/, 'fremde Block-ID zurueckgeholt');
  assert.match(body, new RegExp(`data-bid="${own}"[^>]*>Vorne`), 'eigene Block-ID verloren');
  assert.equal((body.match(/data-bid=/g) || []).length, 2, 'Block ohne neue ID');
  db.prepare('DELETE FROM pages WHERE page_id = ?').run(other);
});

test('PATCH ohne label behaelt den Namen, label: null loescht ihn', async () => {
  const target = revRows()[1];
  await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true, label: 'Fassung A' });
  const keep = await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true });
  assert.equal(keep.json.revision.label, 'Fassung A');
  const clear = await srv.api('PATCH', `/content/pages/${pageId}/revisions/${target.id}`, { pinned: true, label: null });
  assert.equal(clear.json.revision.label, null);
});

// Restore mit dem Stempel, den der User vor sich hatte: speichert inzwischen
// ein anderes Gerät, landet der Restore nicht still darüber (409 wie PUT);
// ohne Stempel (bewusst erzwungen) wird überschrieben.
test('Restore mit veraltetem expected_updated_at → 409 PAGE_CONFLICT, nichts geschrieben; ohne Stempel erzwungen', async () => {
  const seen = db.prepare('SELECT updated_at FROM pages WHERE page_id = ?').get(pageId).updated_at;
  const target = revRows()[0];
  // Fremder Save dazwischen.
  const foreign = await srv.api('PUT', `/content/pages/${pageId}`, { html: '<p>Fremder Stand dazwischen</p>', expected_updated_at: seen });
  assert.equal(foreign.status, 200, JSON.stringify(foreign.json));
  const revsBefore = revRows().length;

  const r = await srv.api('POST', `/content/pages/${pageId}/revisions/${target.id}/restore`, { expected_updated_at: seen });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(r.json.error_code, 'PAGE_CONFLICT');
  assert.equal(r.json.server_updated_at, foreign.json.updated_at);
  assert.equal(r.json.server_editor_email, OWNER);
  assert.equal(r.json.server_is_self, true);
  assert.ok('server_editor_name' in r.json && 'server_editor_device' in r.json);
  assert.match(db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(pageId).body_html, /Fremder Stand dazwischen/);
  assert.equal(revRows().length, revsBefore, 'keine Revision geschrieben');

  // Mit aktuellem Stempel geht es durch.
  const ok = await srv.api('POST', `/content/pages/${pageId}/revisions/${target.id}/restore`, { expected_updated_at: foreign.json.updated_at });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.restored_from, target.id);

  // Erzwingen = ohne Stempel, auch gegen einen neueren Stand.
  await srv.api('PUT', `/content/pages/${pageId}`, { html: '<p>Noch ein fremder Stand</p>', expected_updated_at: ok.json.page.updated_at });
  const forced = await srv.api('POST', `/content/pages/${pageId}/revisions/${revRows()[1].id}/restore`, {});
  assert.equal(forced.status, 200, JSON.stringify(forced.json));
  assert.doesNotMatch(db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(pageId).body_html, /Noch ein fremder Stand/);

  const bad = await srv.api('POST', `/content/pages/${pageId}/revisions/${target.id}/restore`, { expected_updated_at: 42 });
  assert.equal(bad.status, 400);
});
