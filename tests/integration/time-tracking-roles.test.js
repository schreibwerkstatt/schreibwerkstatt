'use strict';
// Zeit-Heartbeats (routes/history/time-tracking.js): gebucht wird nur, was die
// Rolle auch tun darf — Schreibzeit und Diktat ab `editor`, Lektoratszeit ab
// `lektor`. Wer nur liest, bekommt 200 mit 0 statt 403: die Mac-App puffert
// abgelehnte Pings und sendet sie sonst endlos erneut.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

const ctx = bootstrap();
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const contentStore = require('../../lib/content-store');

const OWNER = 'zeit-owner@test.dev';
const mail = (role) => `zeit-${role}@test.dev`;
let server, baseUrl, bookId, pageId, me;

test.before(async () => {
  appUsers.createUser({ email: OWNER, displayName: 'O' });
  const b = await contentStore.createBook({ name: 'Zeit', owner_email: OWNER }, null);
  bookId = b.id;
  bookAccess.grantAccess(bookId, OWNER, 'owner', OWNER);
  for (const role of ['viewer', 'lektor', 'editor']) {
    appUsers.createUser({ email: mail(role), displayName: role });
    bookAccess.grantAccess(bookId, mail(role), role, OWNER);
  }
  pageId = (await contentStore.createPage({ book_id: bookId, chapter_id: null, name: 'A', html: '<p>x</p>' }, null)).id;
  await new Promise((resolve) => {
    const app = express();
    app.use((req, _res, next) => { req.session = { user: { email: me } }; next(); });
    app.use('/history', require('../../routes/history'));
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});
test.after(() => { if (server) server.close(); ctx.cleanup?.(); });

const ping = async (role, path, extra = {}) => {
  me = mail(role);
  const r = await fetch(`${baseUrl}/history/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ book_id: bookId, seconds: 15, ...extra }) });
  return { status: r.status, body: await r.json() };
};
const booked = (table, role) => db.prepare(`SELECT COALESCE(SUM(seconds), 0) AS s FROM ${table} WHERE user_email = ?`).get(mail(role)).s;

test('Schreibzeit zählt erst ab Rolle editor', async () => {
  for (const [role, want] of [['viewer', 0], ['lektor', 0], ['editor', 15]]) {
    assert.deepEqual(await ping(role, 'writing-time'), { status: 200, body: { ok: true, added: want } }, role);
    assert.equal(booked('writing_time', role), want, role);
  }
});

test('Lektoratszeit zählt ab Rolle lektor', async () => {
  for (const [role, want] of [['viewer', 0], ['lektor', 15]]) {
    assert.deepEqual(await ping(role, 'lektorat-time', { page_id: pageId }), { status: 200, body: { ok: true, added: want } }, role);
    assert.equal(booked('lektorat_time', role), want, role);
  }
});

test('Diktat ohne Schreibrecht bucht weder Zeit noch Zeichen', async () => {
  assert.deepEqual(await ping('viewer', 'stt-time', { chars: 50 }), { status: 200, body: { ok: true, added_seconds: 0, added_chars: 0 } });
});
