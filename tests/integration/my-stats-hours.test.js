'use strict';
// «Meine Statistik», Tageszeit-Muster (routes/usersettings/profile-stats.js,
// docs/my-stats.md «Schreibrhythmus»): `hours` liefert Sekunden je (App-Tag,
// Stunde) über die eigenen Bücher summiert; Zeilen ohne Tag (vor Migration 415)
// stehen nur im Gesamtbild `by_hour`.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

const ctx = bootstrap();
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const contentStore = require('../../lib/content-store');

const ME = 'hours@test.dev';
const OTHER = 'hours-other@test.dev';
let server, baseUrl;

test.before(async () => {
  appUsers.createUser({ email: ME, displayName: 'Stunden' });
  appUsers.createUser({ email: OTHER, displayName: 'Fremd' });
  const b1 = await contentStore.createBook({ name: 'Eins', owner_email: ME }, null);
  const b2 = await contentStore.createBook({ name: 'Zwei', owner_email: ME }, null);
  bookAccess.grantAccess(b1.id, ME, 'owner', ME);
  bookAccess.grantAccess(b2.id, ME, 'owner', ME);
  const ins = db.prepare('INSERT INTO writing_hour (user_email, book_id, date, hour, seconds) VALUES (?, ?, ?, ?, ?)');
  ins.run(ME, b1.id, null, 9, 3000);            // Altzeile ohne Tag
  ins.run(ME, b1.id, '2026-06-01', 9, 600);
  ins.run(ME, b2.id, '2026-06-01', 9, 300);     // gleicher Tag + Stunde, anderes Buch → summiert
  ins.run(ME, b2.id, '2026-06-02', 21, 120);
  ins.run(OTHER, b1.id, '2026-06-01', 9, 999);  // fremdes Konto zählt nicht

  await new Promise((resolve) => {
    const app = express();
    app.use((req, _res, next) => { req.session = { user: { email: ME } }; next(); });
    app.use('/me', require('../../routes/usersettings'));
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});

test.after(() => { if (server) server.close(); ctx.cleanup?.(); });

test('hours: je Tag und Stunde über Bücher summiert, ohne Altzeilen und fremde Konten', async () => {
  const res = await fetch(`${baseUrl}/me/profile-stats-history`);
  assert.equal(res.status, 200);
  const { hours } = await res.json();
  assert.deepEqual(hours, [
    { date: '2026-06-01', hour: 9, seconds: 900 },
    { date: '2026-06-02', hour: 21, seconds: 120 },
  ]);
  const stats = await (await fetch(`${baseUrl}/me/profile-stats`)).json();
  assert.deepEqual(stats.by_hour, [{ hour: 9, seconds: 3900 }, { hour: 21, seconds: 120 }], 'Gesamtbild inkl. Altzeile');
});
