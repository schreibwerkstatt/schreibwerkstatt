'use strict';
// Leser-Kommentare am öffentlichen Link (routes/share/reader-comments.js):
// Drossel je Leser statt je Anschluss, «Stelle streichen», Hinweisseiten.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('../unit/_helpers/tmp-db');

useTmpDb('share-reader-comments');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const appSettings = require('../../lib/app-settings');
const rateLimit = require('../../lib/share-ratelimit');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'owner@rc.test';
const BID = 'bbbb0001bbbb0001';
const NOW = '2026-01-01T00:00:00.000Z';
let srv;
let nextBook = 9300;

test.before(async () => {
  appUsers.createUser({ email: OWNER, displayName: 'Olga' });
  srv = await startApp({ user: OWNER, mount: (app) => { app.use('/share', require('../../routes/share')); } });
});
test.after(() => srv.close());
test.beforeEach(() => { rateLimit._resetAll(); appSettings.set('share.comment.rate_limit_max', 3); });

async function link(mode = 'review') {
  const id = nextBook++;
  seedBook({ id, name: 'B' + id, user: OWNER, role: 'owner', now: NOW });
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html) VALUES (?, ?, 'Szene', 0, ?, ?)`)
    .run(id * 10, id, NOW, `<p data-bid="${BID}">Der Hund bellt laut.</p>`);
  const r = await srv.api('POST', '/share/api/links', { kind: 'page', page_id: id * 10, mode, intro: 'Hallo' });
  assert.equal(r.status, 200, r.text);
  return r.json;
}
const reader = (n) => `rReader${String(n).padStart(6, '0')}`;
const post = (token, body) => srv.api('POST', `/share/${token}/comment`, body, { as: null });
const anchor = { anchor_bid: BID, anchor_quote: 'bellt ', anchor_start: 9, anchor_end: 15 };

test('Drossel: ein Leser sperrt den zweiten am selben Anschluss nicht aus', async () => {
  const { token } = await link('comment');
  for (let i = 0; i < 3; i++) assert.equal((await post(token, { body: 'x', reader_token: reader(1) })).status, 200);
  const blocked = await post(token, { body: 'x', reader_token: reader(1) });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.json.retry_after > 0);
  assert.equal((await post(token, { body: 'x', reader_token: reader(2) })).status, 200);
});

test('Drossel: frei gewählte Leser-Tokens umgehen den Deckel des Anschlusses nicht', async () => {
  const { token } = await link('comment');
  const codes = [];
  for (let i = 0; i < 13; i++) codes.push((await post(token, { body: 'x', reader_token: reader(i) })).status);
  assert.deepEqual(codes, [...Array(12).fill(200), 429]);
});

test('Drossel: auf einem Review-Link ist Platz fürs Gegenlesen, Namenswahl zählt nicht mit', async () => {
  const { token } = await link('review');
  for (let i = 0; i < 15; i++) assert.equal((await post(token, { body: 'x', reader_token: reader(1) })).status, 200, String(i));
  assert.equal((await post(token, { body: 'x', reader_token: reader(1) })).status, 429);
  const claim = await srv.api('POST', `/share/${token}/review/claim`, { reader_token: reader(1), name: 'Anna' }, { as: null });
  assert.equal(claim.status, 200);
});

test('Stelle streichen: ausdrücklich ja, leeres Feld nein', async () => {
  const { token } = await link('review');
  assert.equal((await post(token, { ...anchor, suggestion: '  ', reader_token: reader(1) })).json.error_code, 'BODY_REQUIRED');
  const r = await post(token, { ...anchor, suggestion_delete: true, reader_token: reader(1) });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.comment.suggestion, { text: '', state: 'open' });

  const id = r.json.comment.id;
  const edit = (b) => srv.api('PATCH', `/share/${token}/comment/${id}`, { reader_token: reader(1), ...b }, { as: null });
  assert.equal((await edit({ suggestion: 'knurrt' })).json.comment.suggestion.text, 'knurrt');
  assert.equal((await edit({ suggestion: '' })).json.error_code, 'BODY_REQUIRED');
  assert.equal((await edit({ suggestion_delete: true })).json.comment.suggestion.text, '');

  const acc = await srv.api('PATCH', `/share/api/comments/${id}/suggestion`, { state: 'accepted', expected_text: '' });
  assert.equal(acc.status, 200, acc.text);
  assert.equal(acc.json.comment.suggestion_state, 'accepted');
});

test('Stelle streichen: nur am Review-Link und nur mit Stelle', async () => {
  const c = await link('comment');
  assert.equal((await post(c.token, { ...anchor, suggestion_delete: true, reader_token: reader(1) })).json.error_code, 'BODY_REQUIRED');
  const r = await link('review');
  assert.equal((await post(r.token, { suggestion_delete: true, reader_token: reader(1) })).json.error_code, 'SUGGESTION_NEEDS_ANCHOR');
});

test('Zeilenumbrüche werden vereinheitlicht gespeichert', async () => {
  const { token } = await link('comment');
  const r = await post(token, { body: 'eins\r\nzwei', reader_token: reader(1) });
  assert.equal(r.json.comment.body, 'eins\nzwei');
});

test('Unbekannter Link und zu viele Aufrufe: Hinweisseite statt nacktem Text', async () => {
  const miss = await srv.api('GET', `/share/${'x'.repeat(32)}`, null, { as: null });
  assert.equal(miss.status, 404);
  assert.match(miss.text, /<h1/);
  const { token } = await link('comment');
  let last;
  for (let i = 0; i <= rateLimit.VIEW_MAX_PER_WINDOW; i++) last = await srv.api('GET', `/share/${token}`, null, { as: null });
  assert.equal(last.status, 429);
  assert.match(last.text, /<h1/);
});

test('Leseansicht: Sprache des Buchs am Inhalt und an der Einleitung, kein offener Platzhalter', async () => {
  const { token } = await link('comment');
  const { text } = await srv.api('GET', `/share/${token}`, null, { as: null });
  assert.ok(!text.includes('{{'), text.match(/\{\{\w+/)?.[0]);
  assert.match(text, /share-intro__body" lang="[a-z]{2}/);
  assert.match(text, /id="share-article" lang="[a-z]{2}/);
});

test('Fazit: Fehlercodes wie bei den Kommentaren, langer Text passt durch', async () => {
  const { token } = await link('comment');
  const fb = (b) => srv.api('POST', `/share/${token}/feedback`, b, { as: null });
  assert.equal((await fb({ rating: 4 })).json.error_code, 'INVALID_TOKEN');
  const max = require('../../lib/share-helpers').BODY_MAX;
  assert.equal((await fb({ rating: 4, reader_token: reader(1), body: 'x'.repeat(max + 1) })).json.error_code, 'BODY_TOO_LONG');
  assert.equal((await fb({ rating: 4, reader_token: reader(1), body: '„'.repeat(max) })).status, 200);
});
