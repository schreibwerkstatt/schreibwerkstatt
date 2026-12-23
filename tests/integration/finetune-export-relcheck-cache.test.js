'use strict';
// Beziehungsprüfung der Finetune-Karte (GET /jobs/finetune-export/relation-check):
// das Ergebnis bleibt je Buch + User gemerkt, solange Abschnitte und Analyse
// unverändert sind — wiederholtes Öffnen der Karte liest den Buchtext nicht neu.
// Dazu: der ZIP-Download geht als Stream raus (ohne Content-Length).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { useTmpDb } = require('../unit/_helpers/tmp-db');

useTmpDb('finetune-relcheck-cache');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');
const JSZip = require('jszip');
const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const { saveFinetuneExport } = require('../../db/finetune-exports');

// Zähler um den Text-Loader, bevor der Router ihn importiert.
const shared = require('../../routes/jobs/shared');
let textLoads = 0;
const realLoad = shared.loadPageContents;
shared.loadPageContents = (...args) => { textLoads++; return realLoad(...args); };

const OWNER = 'owner@relcache.test';
const OTHER = 'other@relcache.test';
const BOOK = 8911;
const NOW = '2026-01-01T00:00:00.000Z';
let srv;

const get = (p, opts) => srv.api('GET', p, null, opts);

test.before(async () => {
  appUsers.createUser({ email: OWNER, displayName: 'Olga' });
  appUsers.createUser({ email: OTHER, displayName: 'Otto' });
  seedBook({ id: BOOK, name: 'Buch', user: OWNER, role: 'owner', now: NOW });
  require('../../db/book-access').grantAccess(BOOK, OTHER, 'editor', OWNER);
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html)
              VALUES (?, ?, ?, 0, ?, ?)`).run(89111, BOOK, 'Abschnitt', NOW, '<p>Anna trifft Bert am Bahnhof.</p>');
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/jobs', require('../../routes/jobs/finetune-export').finetuneExportRouter);
  } });
});
test.after(async () => {
  shared.loadPageContents = realLoad;
  await srv?.close();
  for (const ext of ['', '-wal', '-shm']) fs.rmSync(process.env.DB_PATH + ext, { force: true });
});

test('Beziehungsprüfung: gemerkt bis Abschnitt oder Analyse sich ändern', async () => {
  const url = `/jobs/finetune-export/relation-check?book_id=${BOOK}`;
  let r = await get(url);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { conflicts: [], mainCount: 0 });
  assert.equal(textLoads, 1);

  r = await get(url);
  assert.deepEqual(r.json, { conflicts: [], mainCount: 0 });
  assert.equal(textLoads, 1, 'zweites Öffnen ohne Änderung liest den Text nicht neu');

  r = await get(url, { as: OTHER });
  assert.equal(r.status, 200);
  assert.equal(textLoads, 2, 'anderer User: eigener Eintrag');

  db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, 'f1', 'Anna', ?, ?)`).run(BOOK, NOW, OWNER);
  await get(url);
  assert.equal(textLoads, 3, 'neue Analyse → neu geprüft');

  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = ?').run('2026-02-01T00:00:00.000Z', 89111);
  await get(url);
  assert.equal(textLoads, 4, 'Abschnitt geändert → neu geprüft');

  await get(url);
  assert.equal(textLoads, 4);
});

test('ZIP geht als Stream raus', async () => {
  const id = await saveFinetuneExport(BOOK, OWNER, {
    createdAt: '2026-10-02T10:00:00.000Z', fingerprint: 'x',
    stats: { total: 1, train: 1, val: 0, fileStem: 'buch-p-1', systemPrompt: 'Du bist das Buch.' },
    files: { train: '{"t":1}\n', all: '{"t":1}\n' },
  });
  const r = await get(`/jobs/finetune-export/export.zip?book_id=${BOOK}&id=${id}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  assert.equal(r.headers.get('content-length'), null, 'gestreamt, nicht im Speicher gebaut');
  const zip = await JSZip.loadAsync(r.buf);
  assert.equal(await zip.file('finetune-train-buch-p-1.jsonl').async('string'), '{"t":1}\n');
  assert.equal(await zip.file('finetune-all-buch-p-1.jsonl').async('string'), '{"t":1}\n');
});
