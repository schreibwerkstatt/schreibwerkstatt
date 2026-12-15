'use strict';
// PUT /content/pages/:id: nur ein Text-Write stellt den Ideen-Auto-Check
// (routes/jobs/ideen-auto-check.js#noteIdeenPageSave). Umbenennen/Verschieben
// ändert den Text nicht und darf keinen KI-Call auslösen.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

// Auslöser abfangen, BEVOR routes/content ihn destrukturiert.
const autoCheck = require('../../routes/jobs/ideen-auto-check');
const calls = [];
autoCheck.noteIdeenPageSave = (pageId) => { calls.push(pageId); };

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'autorin@test.dev';
const BOOK = 9411;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx, db, srv, pageId;

const put = async (body) => (await srv.api('PUT', `/content/pages/${pageId}`, body)).status;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: ME, mount: (app) => {
    app.use(express.json());
    app.use('/content', require('../../routes/content'));
  } });
  db.prepare('INSERT OR IGNORE INTO app_users (email, created_at) VALUES (?, ?)').run(ME, NOW);
  ({ pageId } = seedBook({ id: BOOK, name: 'Roman', user: ME, role: 'owner',
    page: '<p>alt</p>', pageName: 'Abschnitt', now: NOW }));
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test('Umbenennen stellt keinen Ideen-Auto-Check', async () => {
  calls.length = 0;
  assert.equal(await put({ name: 'Neuer Name' }), 200);
  assert.deepEqual(calls, []);
});

test('Text-Write stellt den Ideen-Auto-Check', async () => {
  calls.length = 0;
  assert.equal(await put({ html: '<p>neu</p>' }), 200);
  assert.deepEqual(calls, [pageId]);
});
