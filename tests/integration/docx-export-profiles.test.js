'use strict';
// Integration test: Word-Export-Profile — HTTP-Layer von routes/docx-export.js.
//   - Profil-Besitz: fremdes Profil → 404 PROFILE_NOT_FOUND (wie fehlend), auf
//     jedem Weg (GET/PUT/DELETE/default, Klon) — ein 403 daneben verriete, dass
//     es die ID gibt (Existenz-Orakel über fortlaufende Profil-IDs). Gleiche
//     Regel wie beim PDF-Export (pdf-export.test.js).
// Fährt den echten Router unter Express hoch (Fake-Session liefert den User).

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

let ctx;
let db;
let srv;

const OWNER = 'autor@test.dev';
const STRANGER = 'eindringling@test.dev';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/docx-export', require('../../routes/docx-export'));
  } });
});
test.after(async () => {
  await srv.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = OWNER;
  db.prepare('DELETE FROM docx_export_profile').run();
});

async function createProfile(name = 'Satz') {
  const { status, json } = await srv.api('POST', '/docx-export/profiles', { name });
  assert.equal(status, 201, JSON.stringify(json));
  return json;
}

test('Profil eines anderen Users: GET/PUT/DELETE/default → 404 wie ein fehlendes', async () => {
  const p = await createProfile('Meins');
  srv.user = STRANGER;
  const missing = await srv.api('GET', '/docx-export/profiles/987654');
  assert.equal(missing.status, 404);
  for (const r of [
    await srv.api('GET', `/docx-export/profiles/${p.id}`),
    await srv.api('PUT', `/docx-export/profiles/${p.id}`, { name: 'X' }),
    await srv.api('DELETE', `/docx-export/profiles/${p.id}`),
    await srv.api('POST', `/docx-export/profiles/${p.id}/default`),
  ]) {
    assert.equal(r.status, 404);
    assert.equal(r.json.error_code, 'PROFILE_NOT_FOUND');
  }
  const clone = await srv.api('POST', '/docx-export/profiles', { name: 'Klon', clone_from: p.id });
  assert.equal(clone.status, 404);
  assert.equal(clone.json.error_code, 'CLONE_SOURCE_NOT_FOUND');

  // Das Profil ist unangetastet.
  srv.user = OWNER;
  const own = await srv.api('GET', `/docx-export/profiles/${p.id}`);
  assert.equal(own.status, 200);
  assert.equal(own.json.name, 'Meins');
});

test('config, das kein Objekt ist → 400 INVALID_CONFIG, Profil bleibt (wie beim PDF-Export)', async () => {
  const p = await createProfile('Satz');
  const before = (await srv.api('GET', `/docx-export/profiles/${p.id}`)).json.config;
  for (const config of [[], 'x', 7]) {
    const put = await srv.api('PUT', `/docx-export/profiles/${p.id}`, { config });
    assert.equal(put.status, 400, JSON.stringify(config));
    assert.equal(put.json.error_code, 'INVALID_CONFIG');
    const post = await srv.api('POST', '/docx-export/profiles', { name: 'Neu', config });
    assert.equal(post.status, 400, JSON.stringify(config));
    assert.equal(post.json.error_code, 'INVALID_CONFIG');
  }
  assert.deepEqual((await srv.api('GET', `/docx-export/profiles/${p.id}`)).json.config, before);
  // Fehlendes config bleibt erlaubt: nur der Name ändert sich.
  const rename = await srv.api('PUT', `/docx-export/profiles/${p.id}`, { name: 'Satz 2' });
  assert.equal(rename.status, 200);
  assert.deepEqual(rename.json.config, before);
});
