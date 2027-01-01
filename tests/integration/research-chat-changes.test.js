'use strict';
// Integration: Änderungsvorschläge des Recherche-Chats übernehmen
// (routes/research-chat-changes.js über routes/research.js):
//   POST /research/chat-proposal/apply — ergänzen, Status mit Beleg, archivieren,
//   zusammenführen; Stale-/Beleg-/Doppelklick-Schutz; Besitz + ACL
//   PATCH /research/chat-proposal — verwerfen/wieder öffnen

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
    app.use('/research', require('../../routes/research'));
  } });
});
test.after(async () => {
  if (srv) await srv.close();
  ctx.cleanup();
});
test.beforeEach(() => {
  srv.user = 'autor@test.dev';
  for (const t of ['chat_messages', 'chat_sessions', 'idea_links', 'ideen', 'research_item_findings', 'research_item_links',
    'research_item_tags', 'research_item_urls', 'research_items', 'pages', 'chapters', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

// Buch mit einem Abschnitt, gegen dessen Text die Belege geprüft werden; liefert die page_id.
const seedBookPage = (bookId) => seedBook({
  id: bookId, page: '<p>Der Zug fuhr um 7 Uhr in Olten ein.</p>', pageName: 'Ankunft', now: NOW,
}).pageId;

async function item(bookId, fields) {
  const { status, json } = await srv.api('POST', '/research', { book_id: bookId, title: 'Notiz', ...fields });
  assert.equal(status, 200, JSON.stringify(json));
  return json;
}

function message(bookId, proposals, user = 'autor@test.dev') {
  const sid = db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'research', ?, ?, ?)"
  ).run(bookId, user, NOW, NOW).lastInsertRowid;
  return db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'A', ?, ?)"
  ).run(sid, JSON.stringify({ mode: 'research', proposals }), NOW).lastInsertRowid;
}
const stored = (mid) => JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(mid).context_info).proposals;
const apply = (mid, index, extra = {}) => srv.api('POST', '/research/chat-proposal/apply', { message_id: mid, index, ...extra });

test('ergänzen: Text angehängt, nur neue URLs/Tags, Status festgehalten; zweiter Klick → 409', async () => {
  const BOOK = 9101;
  seedBookPage(BOOK);
  const it = await item(BOOK, { body: 'Erster Zug 7 Uhr', urls: ['https://example.org/a'], tags: ['Bahn'] });
  const mid = message(BOOK, [
    { kind: 'note', title: 'neues Fundstück davor' },
    {
      type: 'research_update', item_id: it.id,
      fields: { append: 'Ab 1902 elektrisch.', tags: ['Olten'] },
      urls: [{ url: 'https://example.org/b', label: 'B', verified: true }, { url: 'https://example.org/c', verified: false }],
      before: { title: 'Notiz', body: 'Erster Zug 7 Uhr', source: '', status: 'offen' },
    },
  ]);
  const r = await apply(mid, 1, { edits: { urls: ['https://example.org/b'] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.item.body, 'Erster Zug 7 Uhr\n\nAb 1902 elektrisch.');
  assert.deepEqual(r.json.item.urls.map(u => u.url), ['https://example.org/a', 'https://example.org/b'], 'weggelassene URL bleibt draussen');
  assert.deepEqual(r.json.item.tags.sort(), ['Bahn', 'Olten']);
  assert.equal(stored(mid)[1].applied_id, it.id);
  assert.ok(stored(mid)[1].applied_at);
  const again = await apply(mid, 1);
  assert.equal(again.status, 409);
  assert.equal(again.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
  // Das neue Fundstück am Index 0 läuft nicht über diese Route.
  assert.equal((await apply(mid, 0)).status, 404);
});

test('umschreiben: bearbeiteter Eintrag → 409 PROPOSAL_STALE, nichts geschrieben', async () => {
  const BOOK = 9102;
  seedBookPage(BOOK);
  const it = await item(BOOK, { body: 'alt' });
  const mid = message(BOOK, [{ type: 'research_update', item_id: it.id, fields: { body: 'neu' }, before: { title: 'Notiz', body: 'alt' } }]);
  await srv.api('PATCH', `/research/${it.id}`, { body: 'vom User geändert' });
  const r = await apply(mid, 0);
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'PROPOSAL_STALE');
  assert.equal(db.prepare('SELECT body FROM research_items WHERE id = ?').get(it.id).body, 'vom User geändert');
  assert.equal(stored(mid)[0].applied_at, undefined);
});

test('eingearbeitet: Beleg neu geprüft, Stelle wird verknüpft; fehlender Beleg nur mit ignore_beleg', async () => {
  const BOOK = 9103;
  const pageId = seedBookPage(BOOK);
  const it = await item(BOOK, { body: 'Zug' });
  const proposal = {
    type: 'research_update', item_id: it.id, fields: { status: 'eingearbeitet' },
    beleg: { text: 'um 7 Uhr in Olten', page_id: pageId }, before: { title: 'Notiz', body: 'Zug', status: 'offen' },
  };
  const mid = message(BOOK, [proposal, { ...proposal }]);
  const ok = await apply(mid, 0);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.item.status, 'eingearbeitet');
  assert.deepEqual(ok.json.item.links.map(l => [l.target_kind, l.target_id]), [['page', pageId]]);

  db.prepare('UPDATE research_items SET status = ? WHERE id = ?').run('offen', it.id);
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run('<p>Ganz anders.</p>', pageId);
  const missing = await apply(mid, 1);
  assert.equal(missing.status, 409);
  assert.equal(missing.json.error_code, 'BELEG_MISSING');
  const forced = await apply(mid, 1, { ignore_beleg: true });
  assert.equal(forced.status, 200);
  assert.equal(forced.json.item.status, 'eingearbeitet');
});

test('archivieren', async () => {
  const BOOK = 9104;
  seedBookPage(BOOK);
  const it = await item(BOOK, {});
  const mid = message(BOOK, [{ type: 'research_archive', item_id: it.id }]);
  const r = await apply(mid, 0);
  assert.equal(r.status, 200);
  assert.equal(r.json.item.archived, 1);
});

test('zusammenführen: URLs/Tags/Verknüpfungen/Ideen ziehen um, B ist gelöscht', async () => {
  const BOOK = 9105;
  const pageId = seedBookPage(BOOK);
  const a = await item(BOOK, { title: 'A', body: 'Text A', urls: ['https://example.org/a'], tags: ['x'] });
  const b = await item(BOOK, { allow_duplicate: true, title: 'B', body: 'Text B', source: 'Archiv', urls: ['https://www.example.org/a', 'https://example.org/b'], tags: ['X', 'y'] });
  await srv.api('POST', `/research/${b.id}/links`, { target_kind: 'page', target_id: pageId });
  const ideaId = db.prepare("INSERT INTO ideen (book_id, user_email, content, created_at, updated_at) VALUES (?, 'autor@test.dev', 'I', ?, ?)")
    .run(BOOK, NOW, NOW).lastInsertRowid;
  db.prepare("INSERT INTO idea_links (idea_id, target_kind, research_id, created_at) VALUES (?, 'research', ?, ?)").run(ideaId, b.id, NOW);
  const mid = message(BOOK, [{ type: 'research_merge', item_id: a.id, merge_item_id: b.id, fields: {}, before: { title: 'A', body: 'Text A' } }]);
  const r = await apply(mid, 0);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.merged_id, b.id);
  assert.equal(r.json.item.body, 'Text A\n\nText B');
  assert.equal(r.json.item.source, 'Archiv');
  assert.deepEqual(r.json.item.urls.map(u => u.url), ['https://example.org/a', 'https://example.org/b'], 'normalisiert gleiche URL einmal');
  assert.deepEqual(r.json.item.tags.sort(), ['x', 'y']);
  assert.deepEqual(r.json.item.links.map(l => l.target_id), [pageId]);
  assert.equal(db.prepare('SELECT research_id FROM idea_links WHERE idea_id = ?').get(ideaId).research_id, a.id);
  assert.equal(db.prepare('SELECT 1 FROM research_items WHERE id = ?').get(b.id), undefined);
});

test('zusammenführen: Medien-Eintrag als B abgelehnt, fehlendes B → 404', async () => {
  const BOOK = 9106;
  seedBookPage(BOOK);
  const a = await item(BOOK, {});
  const img = db.prepare("INSERT INTO research_items (book_id, user_email, kind, title, created_at, updated_at) VALUES (?, 'autor@test.dev', 'image', 'Bild', ?, ?)")
    .run(BOOK, NOW, NOW).lastInsertRowid;
  const mid = message(BOOK, [
    { type: 'research_merge', item_id: a.id, merge_item_id: img, fields: {}, before: {} },
    { type: 'research_merge', item_id: a.id, merge_item_id: 999999, fields: {}, before: {} },
  ]);
  const media = await apply(mid, 0);
  assert.equal(media.status, 400);
  assert.equal(media.json.error_code, 'MERGE_MEDIA');
  assert.equal((await apply(mid, 1)).status, 404);
});

test('verwerfen + wieder öffnen über PATCH /research/chat-proposal; verworfen nicht übernehmbar', async () => {
  const BOOK = 9107;
  seedBookPage(BOOK);
  const it = await item(BOOK, {});
  const mid = message(BOOK, [{ type: 'research_archive', item_id: it.id }, { kind: 'note', title: 'neu' }]);
  const d = await srv.api('PATCH', '/research/chat-proposal', { message_id: mid, index: 0, action: 'discarded' });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(stored(mid)[0].status, 'discarded');
  assert.equal((await apply(mid, 0)).json.error_code, 'PROPOSAL_DISCARDED');
  await srv.api('PATCH', '/research/chat-proposal', { message_id: mid, index: 0, action: 'reopen' });
  assert.equal((await apply(mid, 0)).status, 200);
});

test('neues Fundstück: verwerfen, verworfen nicht speicherbar, wieder öffnen, gespeichert nicht verwerfbar', async () => {
  const BOOK = 9121;
  seedBookPage(BOOK);
  const mid = message(BOOK, [{ kind: 'note', title: 'neu' }, { type: 'idee_create', fields: { content: 'x' } }]);
  const patch = (index, action) => srv.api('PATCH', '/research/chat-proposal', { message_id: mid, index, action });
  const save = () => srv.api('POST', '/research/chat-proposal', { message_id: mid, index: 0 });
  assert.equal((await patch(0, 'discarded')).status, 200);
  assert.equal(stored(mid)[0].status, 'discarded');
  const blocked = await save();
  assert.equal(blocked.status, 409, JSON.stringify(blocked.json));
  assert.equal(blocked.json.error_code, 'PROPOSAL_DISCARDED');
  assert.equal((await patch(0, 'reopen')).status, 200);
  assert.equal((await save()).status, 200);
  const late = await patch(0, 'discarded');
  assert.equal(late.status, 409);
  assert.equal(late.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
  assert.ok(stored(mid)[0].saved_item_id);
  assert.equal(stored(mid)[0].status, undefined);
  assert.equal((await patch(1, 'discarded')).status, 404, 'Ideen laufen über PATCH /ideen/chat-proposal');
});

test('PATCH /research/chat-proposal kennt nur Verwerfen/Wieder öffnen', async () => {
  const BOOK = 9109;
  seedBookPage(BOOK);
  const it = await item(BOOK, {});
  const mid = message(BOOK, [{ type: 'research_archive', item_id: it.id }]);
  for (const action of ['applied', 'claim']) {
    const r = await srv.api('PATCH', '/research/chat-proposal', { message_id: mid, index: 0, action, applied_id: it.id });
    assert.equal(r.status, 400, action);
    assert.equal(r.json.error_code, 'INVALID_ACTION');
  }
  assert.equal(stored(mid)[0].applied_at, undefined);
});

test('fremde Session → 404, ohne Schreibrecht → 403', async () => {
  const BOOK = 9108;
  seedBookPage(BOOK);
  db.prepare("INSERT OR IGNORE INTO app_users (email) VALUES ('leser@test.dev')").run();
  require('../../db/book-access').grantAccess(BOOK, 'leser@test.dev', 'viewer', 'autor@test.dev');
  const it = await item(BOOK, {});
  const mid = message(BOOK, [{ type: 'research_archive', item_id: it.id }]);
  srv.user = 'fremd@test.dev';
  assert.equal((await apply(mid, 0)).status, 404);
  srv.user = 'leser@test.dev';
  const own = message(BOOK, [{ type: 'research_archive', item_id: it.id }], 'leser@test.dev');
  assert.equal((await apply(own, 0)).status, 403);
});

test('POST /research/chat-proposal (neu anlegen) weist Änderungsvorschläge ab — keine Dubletten-Notiz', async () => {
  const BOOK = 9120;
  seedBookPage(BOOK);
  const it = await item(BOOK, {});
  const mid = message(BOOK, [
    { type: 'research_update', item_id: it.id, urls: [{ url: 'https://neu.example/a', label: '' }], fields: { body: 'mehr' }, before: {} },
  ]);
  const before = db.prepare('SELECT COUNT(*) AS n FROM research_items WHERE book_id = ?').get(BOOK).n;
  const r = await srv.api('POST', '/research/chat-proposal', { message_id: mid, index: 0 });
  assert.equal(r.status, 404, JSON.stringify(r.json));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM research_items WHERE book_id = ?').get(BOOK).n, before);
  assert.equal(stored(mid)[0].saved_item_id, undefined);
});

test('geleertes Feld fällt weg: kein Anhang, Rest wird übernommen; alles geleert → 400 NOTHING_TO_APPLY', async () => {
  const BOOK = 9110;
  seedBookPage(BOOK);
  const it = await item(BOOK, { body: 'Erster Zug 7 Uhr' });
  const before = { title: 'Notiz', body: 'Erster Zug 7 Uhr', source: '', status: 'offen' };
  const mid = message(BOOK, [
    { type: 'research_update', item_id: it.id, fields: { append: 'Vom Modell.', tags: ['Olten'] }, before },
    { type: 'research_update', item_id: it.id, fields: { append: 'Nur Anhang.' }, before },
  ]);
  const r = await apply(mid, 0, { edits: { append: '   ' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.item.body, 'Erster Zug 7 Uhr', 'geleerter Anhang wird nicht angehängt');
  assert.deepEqual(r.json.item.tags, ['Olten']);
  const leer = await apply(mid, 1, { edits: { append: '' } });
  assert.equal(leer.status, 400);
  assert.equal(leer.json.error_code, 'NOTHING_TO_APPLY');
  assert.equal(stored(mid)[1].applied_at, undefined, 'nicht als übernommen markiert');
});

// ── Verknüpfungen (links) ────────────────────────────────────────────────────
function seedFigures(bookId) {
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run('autor@test.dev');
  const ins = db.prepare('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)');
  return ['Stefan', 'Renate'].map((n, i) => ins.run(bookId, `fig_${i + 1}`, n, 'autor@test.dev', NOW).lastInsertRowid);
}
const linkOf = (id, label) => ({ target_kind: 'figure', target_id: id, label });

test('neues Fundstück: Verknüpfungen werden gespeichert, weggelassene nicht, fremde nie', async () => {
  const BOOK = 9120;
  const pageId = seedBookPage(BOOK);
  const [a, b] = seedFigures(BOOK);
  const mid = message(BOOK, [
    { kind: 'note', title: 'Eins', body: 'x', links: [linkOf(a, 'Stefan'), linkOf(b, 'Renate')] },
    { kind: 'note', title: 'Zwei', body: 'x', links: [linkOf(a, 'Stefan'), linkOf(b, 'Renate')] },
    { kind: 'note', title: 'Drei', body: 'x', links: [linkOf(a, 'Stefan'), linkOf(999999, 'Weg')] },
  ]);
  const save = (index, extra = {}) => srv.api('POST', '/research/chat-proposal', { message_id: mid, index, ...extra });
  const one = await save(0, { link: { target_kind: 'page', target_id: pageId } });
  assert.equal(one.status, 200, JSON.stringify(one.json));
  assert.deepEqual(one.json.item.links.map(l => l.label).sort(), ['Ankunft', 'Renate', 'Stefan']);
  const two = await save(1, { edits: { links: [`figure:${b}`, `page:${pageId}`] } });
  assert.deepEqual(two.json.item.links.map(l => l.label), ['Renate']);
  const three = await save(2);
  assert.equal(three.status, 200);
  assert.ok(three.json.link_error);
  assert.deepEqual(three.json.item.links.map(l => l.label), ['Stefan'], 'das gültige Ziel bleibt');
});

test('Änderung nur mit Verknüpfung: übernommen; alles weggelassen → 400', async () => {
  const BOOK = 9121;
  seedBookPage(BOOK);
  const [a] = seedFigures(BOOK);
  const it = await item(BOOK, { body: 'x' });
  const p = { type: 'research_update', item_id: it.id, fields: {}, links: [linkOf(a, 'Stefan')], before: {} };
  const mid = message(BOOK, [p, { ...p }]);
  assert.equal((await apply(mid, 1, { edits: { links: [] } })).json.error_code, 'NOTHING_TO_APPLY');
  const r = await apply(mid, 0);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.item.links.map(l => l.label), ['Stefan']);
});
