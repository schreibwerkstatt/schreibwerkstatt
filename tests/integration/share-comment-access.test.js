'use strict';
// Kommentare + Review über den Share-Link, Owner-Seite (docs/share-link.md):
//   - Vorschlag auf einer langen Stelle: Zitat ungekürzt (bis BODY_MAX), darüber 400
//   - Übernehmen mit expected_text: hat der Leser den Vorschlag geändert → 409
//   - Zurücknehmen/Ablehnen nach «übernommen» öffnet den Thread wieder;
//     Erledigen eines Threads lehnt einen offenen Vorschlag ab
//   - «gegengelesen» (complete) zählt nur beanspruchte Reviewer
//   - Buch-Owner sieht und beantwortet Kommentare auf Links seiner Mitarbeiter;
//     ein anderer Mitarbeiter nicht
//
// Fährt die echten Share-Router unter Express hoch; die Fake-Session liefert den User.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('../unit/_helpers/tmp-db');

useTmpDb('share-comment-access');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const rateLimit = require('../../lib/share-ratelimit');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'owner@access.test';
const COLLAB = 'collab@access.test';
const COLLAB2 = 'collab2@access.test';
const BOOK = 8911;
const PAGE = 89111;
const BID = 'bb11bb11bb11bb11';
const NOW = '2026-01-01T00:00:00.000Z';
const RT_ANNA = 'rAnnaToken0101';
const RT_MARCO = 'rMarcoToken102';
const LONG = 'Wort '.repeat(180).trim(); // ~900 Zeichen

let srv;

test.before(async () => {
  for (const [email, name] of [[OWNER, 'Olga'], [COLLAB, 'Cleo'], [COLLAB2, 'Cara']]) {
    if (!appUsers.getUser(email)) appUsers.createUser({ email, displayName: name });
  }
  seedBook({ id: BOOK, name: 'Roman', user: OWNER, role: 'owner', now: NOW });
  bookAccess.grantAccess(BOOK, COLLAB, 'editor', OWNER);
  bookAccess.grantAccess(BOOK, COLLAB2, 'editor', OWNER);
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html)
              VALUES (?, ?, ?, 0, ?, ?)`).run(PAGE, BOOK, 'Kapitelanfang', NOW, `<p data-bid="${BID}">Der Hund bellt laut. ${LONG}</p>`);
  srv = await startApp({ user: OWNER, mount: (app) => { app.use('/share', require('../../routes/share')); } });
});
test.after(() => srv.close());

test.beforeEach(() => {
  rateLimit._resetAll();
  for (const t of ['share_link_reviewers', 'share_feedback', 'share_comments', 'share_views', 'share_links']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

async function link({ as = OWNER, mode = 'review', reviewers = [] } = {}) {
  const r = await srv.api('POST', '/share/api/links', { kind: 'page', page_id: PAGE, mode, reviewers }, { as });
  assert.equal(r.status, 200, r.text);
  return r.json;
}
const anchored = (quote, extra = {}) => ({ anchor_bid: BID, anchor_quote: quote, anchor_start: 0, anchor_end: quote.length, ...extra });
async function suggest(token, quote, suggestion) {
  const r = await srv.api('POST', `/share/${token}/comment`, { body: '', suggestion, reader_token: RT_ANNA, ...anchored(quote) }, { as: null });
  assert.equal(r.status, 200, r.text);
  return r.json.comment.id;
}

test('Vorschlag auf langer Stelle: Zitat bleibt ungekürzt; über BODY_MAX abgelehnt', async () => {
  const { token } = await link();
  const id = await suggest(token, LONG, LONG.replace('Wort', 'Satz'));
  assert.equal(db.prepare('SELECT anchor_quote FROM share_comments WHERE id = ?').get(id).anchor_quote, LONG);
  // Gewöhnlicher Kommentar: Zitat weiter auf 600 gekappt.
  const c = await srv.api('POST', `/share/${token}/comment`, { body: 'Lang', reader_token: RT_ANNA, ...anchored(LONG) }, { as: null });
  assert.equal(db.prepare('SELECT anchor_quote FROM share_comments WHERE id = ?').get(c.json.comment.id).anchor_quote.length, 600);
  const huge = 'x'.repeat(4001);
  const r = await srv.api('POST', `/share/${token}/comment`, { body: '', suggestion: 'y', reader_token: RT_ANNA, ...anchored(huge) }, { as: null });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'SUGGESTION_ANCHOR_TOO_LONG');
});

test('Übernehmen: geänderter Vorschlag → 409, passender Text → übernommen', async () => {
  const { token } = await link();
  const id = await suggest(token, 'bellt laut', 'kläfft');
  const e = await srv.api('PATCH', `/share/${token}/comment/${id}`, { body: '', suggestion: 'jault', reader_token: RT_ANNA }, { as: null });
  assert.equal(e.status, 200, e.text);
  let r = await srv.api('PATCH', `/share/api/comments/${id}/suggestion`, { state: 'accepted', expected_text: 'kläfft' });
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'SUGGESTION_CHANGED');
  r = await srv.api('PATCH', `/share/api/comments/${id}/suggestion`, { state: 'accepted', expected_text: 'jault' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.comment.suggestion_state, 'accepted');
  assert.ok(r.json.comment.resolved_at);
});

test('Zurücknehmen nach «übernommen» öffnet den Thread; Erledigen lehnt offenen Vorschlag ab', async () => {
  const { token } = await link();
  const id = await suggest(token, 'bellt laut', 'kläfft');
  await srv.api('PATCH', `/share/api/comments/${id}/suggestion`, { state: 'accepted' });
  let r = await srv.api('PATCH', `/share/api/comments/${id}/suggestion`, { state: 'open' });
  assert.equal(r.json.comment.suggestion_state, 'open');
  assert.equal(r.json.comment.resolved_at, null, 'Thread wieder offen');

  r = await srv.api('PATCH', `/share/api/comments/${id}/resolve`, { resolved: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.comment.suggestion_state, 'rejected');
  const st = await srv.api('GET', `/share/api/links/${token}/review`);
  assert.equal(st.json.openSuggestions, 0);
});

test('complete: nie beanspruchte Reviewer blockieren nicht', async () => {
  const l = await link({ reviewers: ['Anna', 'Niemand'] });
  const t = l.token;
  // Selbst eingetragen mit Tippfehler, dann korrigiert: «Ana» bleibt unbeansprucht.
  await srv.api('POST', `/share/${t}/review/claim`, { reader_token: RT_MARCO, name: 'Ana' }, { as: null });
  await srv.api('POST', `/share/${t}/review/claim`, { reader_token: RT_MARCO, name: 'Marco' }, { as: null });
  const anna = l.review.reviewers.find(r => r.name === 'Anna');
  await srv.api('POST', `/share/${t}/review/claim`, { reader_token: RT_ANNA, reviewer_id: anna.id }, { as: null });
  await srv.api('POST', `/share/${t}/review/done`, { reader_token: RT_ANNA, done: true }, { as: null });
  let st = await srv.api('GET', `/share/api/links/${t}/review`);
  assert.equal(st.json.complete, false, 'Marco ist noch nicht fertig');
  await srv.api('POST', `/share/${t}/review/done`, { reader_token: RT_MARCO, done: true }, { as: null });
  st = await srv.api('GET', `/share/api/links/${t}/review`);
  assert.equal(st.json.total, 4);
  assert.equal(st.json.active, 2);
  assert.equal(st.json.complete, true);
});

test('Buch-Owner sieht und beantwortet Kommentare auf dem Link eines Mitarbeiters', async () => {
  const l = await link({ as: COLLAB, mode: 'leser' });
  const c = await srv.api('POST', `/share/${l.token}/comment`, { body: 'Frage', reader_token: RT_ANNA, ...anchored('bellt laut') }, { as: null });
  const id = c.json.comment.id;

  // Buch-Owner: Kommentar in der Leiste, mit Fremd-Markierung.
  let rows = await srv.api('GET', `/share/api/book-comments/${BOOK}`);
  assert.equal(rows.status, 200, rows.text);
  assert.equal(rows.json.length, 1);
  assert.equal(rows.json[0].link_mine, 0);
  const counts = await srv.api('GET', `/share/api/page-comment-counts?book_id=${BOOK}`);
  assert.equal(counts.json[PAGE], 1);
  let r = await srv.api('POST', `/share/api/links/${l.token}/comments`, { parent_id: id, body: 'Antwort der Autorin' });
  assert.equal(r.status, 200, r.text);
  r = await srv.api('PATCH', `/share/api/comments/${id}/resolve`, { resolved: true });
  assert.equal(r.status, 200, r.text);

  // Ersteller sieht die Antwort des Buch-Owners.
  rows = await srv.api('GET', `/share/api/book-comments/${BOOK}`, null, { as: COLLAB });
  assert.equal(rows.json.length, 2);
  assert.ok(rows.json.some(x => x.author_email === OWNER));

  // Anderer Mitarbeiter: sieht nichts, darf nichts.
  rows = await srv.api('GET', `/share/api/book-comments/${BOOK}`, null, { as: COLLAB2 });
  assert.equal(rows.json.length, 0);
  r = await srv.api('POST', `/share/api/links/${l.token}/comments`, { parent_id: id, body: 'x' }, { as: COLLAB2 });
  assert.equal(r.status, 404);
  r = await srv.api('DELETE', `/share/api/comments/${id}`, null, { as: COLLAB2 });
  assert.equal(r.status, 404);
  // Link-Einstellungen bleiben beim Ersteller.
  r = await srv.api('PATCH', `/share/api/links/${l.token}`, { intro: 'Hallo' });
  assert.equal(r.status, 404);
});

// ── Benachrichtigungen ──────────────────────────────────────────────────────
function captureMails() {
  const notify = require('../../lib/notify');
  const mailer = require('../../lib/mailer');
  notify._resetThrottleForTests();
  const sent = [];
  const orig = mailer.send;
  mailer.send = async (opts) => { sent.push(opts); };
  return { sent, restore: () => { mailer.send = orig; } };
}
const settle = () => new Promise(r => setImmediate(r));

test('Owner-Antwort: Mail an alle Leser im Thread; widerrufener Link → keine Mail', async () => {
  const m = captureMails();
  try {
    const l = await link({ mode: 'leser' });
    const root = await srv.api('POST', `/share/${l.token}/comment`, { body: 'Frage', reader_token: RT_ANNA, reader_email: 'anna@leser.test' }, { as: null });
    const id = root.json.comment.id;
    await srv.api('POST', `/share/${l.token}/comment`, { body: 'Ich auch', parent_id: id, reader_token: RT_MARCO, reader_email: 'marco@leser.test' }, { as: null });
    await settle();
    m.sent.length = 0; // Owner-Mails zu den Leser-Kommentaren
    await srv.api('POST', `/share/api/links/${l.token}/comments`, { parent_id: id, body: 'Antwort' });
    await settle();
    const to = m.sent.filter(x => x.template === 'share-reply-reader').map(x => x.to).sort();
    assert.deepEqual(to, ['anna@leser.test', 'marco@leser.test']);
    assert.equal(m.sent.find(x => x.to === 'marco@leser.test').ctx.isParticipant, true);

    // Widerrufen: Antwort steht, aber keine Mail.
    await srv.api('DELETE', `/share/api/links/${l.token}`);
    require('../../lib/notify')._resetThrottleForTests();
    m.sent.length = 0;
    const r = await srv.api('POST', `/share/api/links/${l.token}/comments`, { parent_id: id, body: 'Nachtrag' });
    assert.equal(r.status, 200, r.text);
    await settle();
    assert.equal(m.sent.length, 0);
  } finally { m.restore(); }
});

test('Review abschliessen: Mail mit Schlussnotiz und Direktlink an den Ersteller', async () => {
  const m = captureMails();
  try {
    const l = await link({ reviewers: ['Anna'] });
    await srv.api('POST', `/share/${l.token}/review/claim`, { reader_token: RT_ANNA, reviewer_id: l.review.reviewers[0].id }, { as: null });
    await srv.api('POST', `/share/${l.token}/review/done`, { reader_token: RT_ANNA, done: true, note: 'Alles gelesen.' }, { as: null });
    await settle();
    const mail = m.sent.find(x => x.template === 'share-review-done-owner');
    assert.ok(mail, JSON.stringify(m.sent.map(x => x.template)));
    assert.equal(mail.to, OWNER);
    assert.equal(mail.ctx.readerName, 'Anna');
    assert.equal(mail.ctx.note, 'Alles gelesen.');
    // Zweites «abschliessen» ohne Wiederöffnen: keine zweite Mail.
    await srv.api('POST', `/share/${l.token}/review/done`, { reader_token: RT_ANNA, done: true }, { as: null });
    await settle();
    assert.equal(m.sent.filter(x => x.template === 'share-review-done-owner').length, 1);
  } finally { m.restore(); }
});

test('Mail-Direktlink zeigt auf die Kommentare des Links', () => {
  const { shareCommentsUrl } = require('../../lib/notify');
  const url = shareCommentsUrl({ book_id: 5, token: 'abc' });
  if (url) assert.match(url, /#book\/5\/kommentare\/abc$/);
});
