'use strict';
// Integration: Ideen-Chat-Routen.
//  - POST /chat/session/ideen + GET /chat/sessions/ideen/:book_id (editor+)
//  - POST /jobs/ideen-chat: Lektor → 403, Session anderer Art → 404 (beides vor
//    dem Speichern der Frage). Der Erfolgsfall startet einen echten KI-Job und
//    wird hier bewusst nicht gefahren (Handler: tests/unit/ideen-chat-tools.test.mjs).
//  - PATCH /ideen/chat-proposal: Status übernommen/verworfen/wieder offen,
//    Besitz über die Session, nur kind='ideen' sowie die Ideen-Vorschläge aus
//    Abschnitts- (kind='page') und Buch-Chat (kind='book') — ein Plot-Vorschlag
//    ist über diese Route nicht erreichbar (geteilte Fabrik routes/chat-proposal-status.js).
//  - POST /ideen/chat-proposal/beleg-check: Ideen- und Abschnitts-Chat (idee_update mit Beleg).
//  - PATCH /ideen/:id greift nicht für /chat-proposal (Mount-Reihenfolge).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'autor@test.dev';
const LEKTOR = 'lektor@test.dev';
const OTHER = 'fremd@test.dev';
const BOOK = 9512;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx; let db; let srv; let appSettings;
let mkSessionOf;
let ideenSessionId; let plotSessionId; let msgId; let plotMsgId; let pageMsgId; let bookMsgId;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  appSettings = require('../../lib/app-settings');
  const appUsers = require('../../db/app-users');
  for (const email of [OWNER, LEKTOR, OTHER]) {
    if (!db.prepare('SELECT 1 FROM app_users WHERE email = ?').get(email)) appUsers.createUser({ email, displayName: email });
  }
  seedBook({ id: BOOK, user: OWNER, now: NOW });
  const access = require('../../db/book-access');
  access.grantAccess(BOOK, LEKTOR, 'lektor', OWNER);
  access.grantAccess(BOOK, OTHER, 'editor', OWNER);
  mkSessionOf = (kind) => db.prepare(
    'INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, ?, ?, ?)'
  ).run(BOOK, kind, OWNER, NOW, NOW).lastInsertRowid;
  const mkSession = (kind) => db.prepare(
    'INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, ?, ?, ?)'
  ).run(BOOK, kind, OWNER, NOW, NOW).lastInsertRowid;
  ideenSessionId = mkSession('ideen');
  plotSessionId = mkSession('plot');
  const proposals = [
    { type: 'idee_create', ref: 1, fields: { content: 'A' } },
    { type: 'idee_update', ref: 2, idee_id: 1, fields: { status: 'erledigt' }, before: { status: 'offen' } },
  ];
  const mkMsg = (sid) => db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(sid, JSON.stringify({ mode: 'ideen', proposals }), NOW).lastInsertRowid;
  msgId = mkMsg(ideenSessionId);
  plotMsgId = mkMsg(plotSessionId);
  // Abschnitts- und Buch-Chat schlagen Ideen am Abschnitt vor (lib/chat-idee-proposals.js).
  const PAGE = 951201;
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, ?, 'Abschnitt', ?)").run(PAGE, BOOK, NOW);
  const pageSessionId = db.prepare(
    "INSERT INTO chat_sessions (book_id, page_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, 'page', ?, ?, ?)"
  ).run(BOOK, PAGE, OWNER, NOW, NOW).lastInsertRowid;
  pageMsgId = mkMsg(pageSessionId);
  bookMsgId = mkMsg(mkSession('book'));

  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/jobs', require('../../routes/jobs/chat').chatRouter);
    app.use('/chat', require('../../routes/chat'));
    app.use('/ideen', require('../../routes/ideen'));
    app.use('/research', require('../../routes/research'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

const call = (method, path, body, user = OWNER) => srv.api(method, path, body, { as: user });
const userMsgCount = (sid) => db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ? AND role = 'user'").get(sid).n;
const proposalsOf = (id) => JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(id).context_info).proposals;

test('Session anlegen + auflisten (kind=ideen), Lektor darf nicht', async () => {
  const created = await call('POST', '/chat/session/ideen', { book_id: BOOK });
  assert.equal(created.status, 200);
  assert.equal(db.prepare('SELECT kind FROM chat_sessions WHERE id = ?').get(created.json.id).kind, 'ideen');
  const list = await call('GET', `/chat/sessions/ideen/${BOOK}`);
  assert.equal(list.status, 200);
  assert.ok(list.json.some(s => s.id === ideenSessionId), 'Session mit Nachrichten erscheint');
  assert.ok(!list.json.some(s => s.id === plotSessionId), 'keine Session anderer Art');
  const denied = await call('POST', '/chat/session/ideen', { book_id: BOOK }, LEKTOR);
  assert.equal(denied.status, 403);
});

test('POST /jobs/ideen-chat: Lektor → 403, keine verwaiste Frage', async () => {
  const sid = db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'ideen', ?, ?, ?)"
  ).run(BOOK, LEKTOR, NOW, NOW).lastInsertRowid;
  const r = await call('POST', '/jobs/ideen-chat', { session_id: sid, message: 'Was ist erledigt?' }, LEKTOR);
  assert.equal(r.status, 403);
  assert.equal(userMsgCount(sid), 0);
});

test('POST /jobs/ideen-chat: Session anderer Art → 404', async () => {
  const r = await call('POST', '/jobs/ideen-chat', { session_id: plotSessionId, message: 'x' });
  assert.equal(r.status, 404);
  assert.equal(userMsgCount(plotSessionId), 0);
});

test('PATCH /ideen/chat-proposal: übernommen → applied_at + applied_id', async () => {
  const r = await call('PATCH', '/ideen/chat-proposal', { message_id: msgId, index: 0, action: 'applied', applied_id: 42 });
  assert.equal(r.status, 200);
  assert.equal(r.json.proposal.applied_id, 42);
  const p = proposalsOf(msgId)[0];
  assert.ok(p.applied_at);
  assert.equal(p.fields.content, 'A', 'Vorschlags-Inhalt bleibt erhalten');
  const d = await call('PATCH', '/ideen/chat-proposal', { message_id: msgId, index: 0, action: 'discarded' });
  assert.equal(d.status, 409);
  assert.equal(d.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
});

test('PATCH /ideen/chat-proposal: verwerfen + wieder öffnen, anderer Index unberührt', async () => {
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: msgId, index: 1, action: 'discarded' })).status, 200);
  assert.equal(proposalsOf(msgId)[1].status, 'discarded');
  assert.ok(proposalsOf(msgId)[0].applied_at, 'Index 0 bleibt übernommen');
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: msgId, index: 1, action: 'reopen' })).status, 200);
  assert.equal(proposalsOf(msgId)[1].status, undefined);
});

test('PATCH /ideen/chat-proposal: Ideen-Vorschläge aus Abschnitts- und Buch-Chat', async () => {
  for (const id of [pageMsgId, bookMsgId]) {
    const r = await call('PATCH', '/ideen/chat-proposal', { message_id: id, index: 0, action: 'applied', applied_id: 7 });
    assert.equal(r.status, 200);
    assert.equal(proposalsOf(id)[0].applied_id, 7);
    assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: id, index: 0, action: 'applied' }, LEKTOR)).status, 404);
  }
});

test('PATCH /ideen/chat-proposal: Recherche-Chat nur für idee_create, Fundstück-Route nicht für Ideen', async () => {
  // Fundstücke vorn, Ideen dahinter (routes/jobs/research-chat.js#buildContextInfo).
  const m = mkMsgWith(mkSessionOf('research'), [
    { kind: 'fact', title: 'Fundstück', body: 'b', urls: [] },
    { type: 'idee_create', fields: { content: 'Datum prüfen', page_id: 951201 } },
  ]);
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 0, action: 'discarded' })).status, 404);
  assert.equal(proposalsOf(m)[0].status, undefined, 'Fundstück unberührt');
  const r = await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 1, action: 'applied', applied_id: 5 });
  assert.equal(r.status, 200);
  assert.equal(proposalsOf(m)[1].applied_id, 5);
  const save = await call('POST', '/research/chat-proposal', { message_id: m, index: 1 });
  assert.equal(save.status, 404);
  assert.equal(save.json.error_code, 'PROPOSAL_NOT_FOUND');
});

test('PATCH /ideen/chat-proposal: fremde Session, Plot-Nachricht, Unsinn → 404/400', async () => {
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: msgId, index: 1, action: 'discarded' }, OTHER)).status, 404);
  // Plot-Chat: nur seine neuen Ideen (idee_create) laufen über diese Route.
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: plotMsgId, index: 1, action: 'applied' })).status, 404);
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: msgId, index: 9, action: 'applied' })).status, 404);
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: msgId, index: 0, action: 'kaputt' })).status, 400);
});

function mkMsgWith(sid, proposals) {
  return db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)"
  ).run(sid, JSON.stringify({ mode: 'ideen', proposals }), NOW).lastInsertRowid;
}

test('PATCH /ideen/chat-proposal: zweites «applied» → 409 mit gespeichertem Stand; nach Löschen erneut übernehmbar', async () => {
  const ideenDb = require('../../db/ideen');
  const id = ideenDb.createIdee({ bookId: BOOK, userEmail: OWNER, content: 'Angelegt' });
  const m = mkMsgWith(ideenSessionId, [
    { type: 'idee_create', ref: 1, fields: { content: 'Angelegt' } },
    { type: 'idee_update', ref: 2, idee_id: id, fields: { status: 'in_arbeit' }, before: { status: 'offen' } },
  ]);
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: id })).status, 200);
  const again = await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: id + 1000 });
  assert.equal(again.status, 409);
  assert.equal(again.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
  assert.equal(again.json.proposal.applied_id, id, 'Antwort trägt den gespeicherten Stand');
  assert.equal(proposalsOf(m)[0].applied_id, id, 'applied_id nicht überschrieben');
  // Undo/Löschen der angelegten Idee → erneutes Übernehmen erlaubt (neue id).
  ideenDb.deleteIdee(id, OWNER);
  const re = await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: 77 });
  assert.equal(re.status, 200);
  assert.equal(proposalsOf(m)[0].applied_id, 77);
  // Änderungs-Vorschläge legen nichts an: zweites «applied» immer 409.
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 1, action: 'applied', applied_id: id })).status, 200);
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 1, action: 'applied', applied_id: id })).status, 409);
});

test('PATCH /ideen/chat-proposal: Abschnitts-/Buch-Chat-Idee, zweites «applied» bei bestehender Idee → 409', async () => {
  const ideenDb = require('../../db/ideen');
  const id = ideenDb.createIdee({ bookId: BOOK, userEmail: OWNER, content: 'Aus dem Buch-Chat' });
  const bookSid = db.prepare("SELECT session_id FROM chat_messages WHERE id = ?").get(bookMsgId).session_id;
  const m = mkMsgWith(bookSid, [{ type: 'idee_create', fields: { content: 'Aus dem Buch-Chat', chapter_id: 1 } }]);
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: id })).status, 200);
  assert.equal((await call('PATCH', '/ideen/chat-proposal', { message_id: m, index: 0, action: 'applied', applied_id: id })).status, 409);
});

test('POST /ideen/chat-proposal/beleg-check: Beleg gegen den aktuellen Abschnittstext', async () => {
  const PAGE_B = 951202;
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, 'Beleg', ?, ?)")
    .run(PAGE_B, BOOK, '<p>Sie las <em>Der Prozess</em>, dann schlief sie.</p>', NOW);
  const m = mkMsgWith(ideenSessionId, [
    { type: 'idee_update', idee_id: 1, fields: { status: 'erledigt' }, beleg: { text: 'Der Prozess, dann schlief sie', page_id: PAGE_B } },
    { type: 'idee_create', fields: { content: 'ohne Beleg' } },
  ]);
  const ok = await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: m, index: 0 });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { checked: true, found: true });
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run('<p>Ganz anderer Text.</p>', PAGE_B);
  assert.deepEqual((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: m, index: 0 })).json, { checked: true, found: false });
  assert.deepEqual((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: m, index: 1 })).json, { checked: false, found: null });
  assert.equal((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: m, index: 0 }, OTHER)).status, 404);
  assert.equal((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: plotMsgId, index: 0 })).status, 404);
  assert.equal((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: m, index: 5 })).status, 404);
  assert.equal((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: m })).status, 400);
  // Abschnitts-Chat trägt idee_update mit Beleg ebenso (lib/chat-idee-proposals.js#normalizeChatIdeeUpdates);
  // Buch-Chat schlägt keine Änderungen vor.
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run('<p>Sie las <em>Der Prozess</em>, dann schlief sie.</p>', PAGE_B);
  const upd = [{ type: 'idee_update', idee_id: 1, fields: { status: 'erledigt' }, beleg: { text: 'Der Prozess, dann schlief sie', page_id: PAGE_B } }];
  const pageSid = db.prepare(
    "INSERT INTO chat_sessions (book_id, page_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, 'page', ?, ?, ?)"
  ).run(BOOK, PAGE_B, OWNER, NOW, NOW).lastInsertRowid;
  const pm = mkMsgWith(pageSid, upd);
  assert.deepEqual((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: pm, index: 0 })).json, { checked: true, found: true });
  const bm = mkMsgWith(mkSessionOf('book'), upd);
  assert.equal((await call('POST', '/ideen/chat-proposal/beleg-check', { message_id: bm, index: 0 })).status, 404);
});

test('PATCH /ideen/:id: Anker lösen (page_id = chapter_id = null) macht die Idee zur Buch-Idee', async () => {
  const ideenDb = require('../../db/ideen');
  const id = ideenDb.createIdee({ bookId: BOOK, pageId: 951201, userEmail: OWNER, content: 'Am Abschnitt' });
  const r = await call('PATCH', `/ideen/${id}`, { page_id: null, chapter_id: null });
  assert.equal(r.status, 200);
  assert.equal(r.json.page_id, null);
  assert.equal(r.json.chapter_id, null);
});

test('GET /ideen/chat-proposals/open: offene neue Ideen aller Chats, ohne Erledigtes, Wiederholtes und Fremdes', async () => {
  const B = 9513;
  seedBook({ id: B, user: OWNER, now: NOW });
  require('../../db/book-access').grantAccess(B, OTHER, 'editor', OWNER);
  require('../../db/book-access').grantAccess(B, LEKTOR, 'lektor', OWNER);
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (951301, ?, 'Abschnitt', ?)").run(B, NOW);
  const answer = (kind, proposals, { user = OWNER, at = new Date().toISOString() } = {}) => {
    const sid = db.prepare(
      'INSERT INTO chat_sessions (book_id, page_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(B, kind === 'page' ? 951301 : null, kind, user, at, at).lastInsertRowid;
    return db.prepare("INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'x', ?, ?)")
      .run(sid, JSON.stringify({ proposals }), at).lastInsertRowid;
  };
  const idee = (content, extra = {}, anchor = {}) => ({ type: 'idee_create', fields: { content, ...anchor }, ...extra });
  const empty = await call('GET', `/ideen/chat-proposals/open?book_id=${B}`);
  assert.deepEqual(empty.json.items, []);

  const old = answer('page', [idee('Kinderkrippe Schürmatt: Existenz und Namen prüfen', {}, { page_id: 951301 })], { at: '2020-01-01T00:00:00.000Z' });
  answer('book', [idee('Adrians Semesterrechnung korrigieren: 14 Semester')]);
  const m = answer('book', [
    idee('Adrians Semesterrechnung im Kapitel korrigieren: 14 Semester, noch neun'),
    idee('Adrians Semesterrechnung im Kapitel korrigieren: 15 Semester, noch neun'),
    idee('Schon festgehalten', { applied_at: 'T', applied_id: 1 }),
    idee('Schon verworfen', { status: 'discarded' }),
    idee('Widerspruch der Logik-Prüfung', { aus_befund: true, befund: 1 }),
    { type: 'idee_update', idee_id: 1, fields: { status: 'erledigt' } },
  ]);
  const gone = answer('plot', [{ type: 'beat_create', fields: { titel: 'x' } }, idee('Freikirchen im Oberbaselbiet recherchieren', {}, { page_id: 999999 })]);
  answer('research', [idee('Pub in Aarau zeitlich einordnen')]);
  answer('book', [idee('Fremder Vorschlag')], { user: OTHER });
  await call('POST', '/ideen', { book_id: B, content: 'Pub in Aarau zeitlich einordnen (1986 oder 1987)' });

  const r = await call('GET', `/ideen/chat-proposals/open?book_id=${B}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.items.map(i => [i.message_id, i.index, i.recent]), [
    [gone, 1, true], [m, 1, true], [m, 0, true], [old, 0, false],
  ]);
  assert.equal(r.json.items[0].page_id, null, 'gelöschter Abschnitt → am Buch');
  assert.equal(r.json.items[3].page_id, 951301);
  assert.equal(r.json.items[3].kind, 'page');
  assert.equal((await call('GET', `/ideen/chat-proposals/open?book_id=${B}`, null, LEKTOR)).status, 403);
  assert.equal((await call('GET', '/ideen/chat-proposals/open')).status, 400);

  await call('PATCH', '/ideen/chat-proposal', { message_id: gone, index: 1, action: 'discarded' });
  const after = await call('GET', `/ideen/chat-proposals/open?book_id=${B}`);
  assert.ok(!after.json.items.some(i => i.message_id === gone));
});
