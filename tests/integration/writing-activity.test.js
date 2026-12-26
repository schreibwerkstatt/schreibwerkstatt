'use strict';
// writing_activity (db/writing-activity.js, docs/my-stats.md «Neu und gestrichen,
// Schreibort»): jeder eigene Save schreibt seine Tageswerte, Umbauten nicht.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { bootstrap } = require('./_helpers/setup');

const ctx = bootstrap();
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const contentStore = require('../../lib/content-store');
const revisions = require('../../db/page-revisions');
const { wordDelta } = require('../../db/writing-activity');

const ME = 'activity-me@test.dev';
const OWNER = 'activity-owner@test.dev';
let server, baseUrl, book, page;
const rows = () => db.prepare('SELECT source, mobile, chars_added, chars_removed, saves, estimated FROM writing_activity WHERE book_id = ? ORDER BY source, mobile').all(book.id);
const rev = (html, o = {}) => revisions.insert({ pageId: page.id, bookId: book.id, bodyHtml: html, source: 'main', userEmail: ME, ...o });

test.before(async () => {
  appUsers.createUser({ email: ME, displayName: 'Mit' });
  appUsers.createUser({ email: OWNER, displayName: 'Owner' });
  book = await contentStore.createBook({ name: 'Fremdes Buch', owner_email: OWNER }, null);
  bookAccess.grantAccess(book.id, OWNER, 'owner', OWNER);
  bookAccess.grantAccess(book.id, ME, 'editor', OWNER);
  page = await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'A', html: '' }, null);
  await new Promise((resolve) => {
    const app = express();
    app.use((req, _res, next) => { req.session = { user: { email: ME } }; next(); });
    app.use('/me', require('../../routes/usersettings'));
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});
test.after(() => { if (server) server.close(); ctx.cleanup?.(); });

test('wordDelta: ersetztes Wort zählt beidseitig, Umstellen nicht', () => {
  assert.deepEqual(wordDelta('der alte Hund', 'der junge Hund'), { added: 5, removed: 4 });
  assert.deepEqual(wordDelta('eins zwei', 'zwei eins'), { added: 0, removed: 0 });
});

test('wordDelta: ein weitergeschriebenes oder gekürztes Wort zählt nur den Unterschied', () => {
  assert.deepEqual(wordDelta('Das ist ein Hau', 'Das ist ein Haus.'), { added: 2, removed: 0 });
  assert.deepEqual(wordDelta('Das ist ein Hau', 'Das ist ein Haus. Dort wohnt'), { added: 11, removed: 0 });
  assert.deepEqual(wordDelta('vorn Hau hinten', 'vorn Haus hinten'), { added: 1, removed: 0 }, 'mitten im Text');
  assert.deepEqual(wordDelta('ein Haus.', 'ein Hau'), { added: 0, removed: 2 });
  assert.deepEqual(wordDelta('er kam', 'sie kam erst'), { added: 7, removed: 2 }, 'nur an der Schreibstelle');
});

test('eigene Saves summieren je Tag, Quelle und Gerät; Umbau, Import und fremde Stände nicht', () => {
  rev('<p>eins zwei</p>');
  rev('<p>eins drei</p>');
  rev('<p>eins drei vier</p>', { source: 'focus', client: 'Chrome (Android)' });
  rev('<p>eins</p>', { summary: 'before split' });
  rev('<p>importiert</p>', { source: 'import' });
  rev('<p>ohne Konto</p>', { userEmail: null });
  assert.deepEqual(rows(), [
    { source: 'focus', mobile: 1, chars_added: 4, chars_removed: 0, saves: 1, estimated: 0 },
    { source: 'main', mobile: 0, chars_added: 12, chars_removed: 4, saves: 2, estimated: 0 },
  ]);
});

test('Offline-Zwischenstände zählen nicht doppelt: der Save danach trägt den ganzen Zuwachs', () => {
  const before = rows().find(r => r.source === 'main').chars_added;
  revisions.insertOffline({ pageId: page.id, bookId: book.id, bodyHtml: '<p>ohne Konto neu</p>', userEmail: ME, createdAt: new Date(Date.now() + 1000).toISOString() });
  rev('<p>ohne Konto neu fertig</p>');
  assert.equal(rows().find(r => r.source === 'main').chars_added - before, 'neufertig'.length);
  assert.ok(!rows().some(r => r.source === 'offline'));
});

test('Android-App ist ein eigener Ort, der Browser am Handy bleibt Notebook-Editor', () => {
  rev('<p>ohne Konto neu fertig app</p>', { client: 'Pixel 10 Pro (Android)' });
  rev('<p>ohne Konto neu fertig app web</p>', { client: 'Chrome (Android)' });
  const mob = rows().filter(r => r.mobile && r.source !== 'focus').map(r => [r.source, r.chars_added]);
  assert.deepEqual(mob, [['androidapp', 3], ['main', 3]]);
});

test('/me/profile-stats-history liefert die eigene Aktivität auch in fremden Büchern', async () => {
  const j = await (await fetch(`${baseUrl}/me/profile-stats-history`)).json();
  assert.deepEqual(j.history, []);
  assert.deepEqual(j.activity.map(r => [r.source, r.mobile]).sort(), [['androidapp', 1], ['focus', 1], ['main', 0], ['main', 1]]);
  assert.equal(j.activity_since, null, 'ohne geschätzten Altbestand kein Hinweis');
});
