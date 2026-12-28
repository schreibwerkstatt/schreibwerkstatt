// playwright.app.config.js: Specs dürfen Server-Module laden (word-review.spec.js
// baut seine Datei über den echten DOCX-Export) und öffnen damit im Testprozess
// eine DB. Jeder Playwright-Prozess braucht dafür seine eigene — gleichzeitig
// startende Shards auf einer frischen DB scheitern beim Umstellen auf WAL sofort
// mit «database is locked», ohne busy_timeout.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { makeTmpDir } = createRequire(import.meta.url)('./_helpers/tmp-dir.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Wie Playwright: erst die Config, dann eine Spec, die db/connection lädt.
function openedDb(env) {
  const script = `
    require('./playwright.app.config.js');
    const { db, DB_FILE } = require('./db/connection');
    db.exec('CREATE TABLE IF NOT EXISTS probe (x)');
    process.stdout.write('DB=' + require('path').resolve(DB_FILE));`;
  const childEnv = { ...process.env, ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  if (!('DB_PATH' in env)) delete childEnv.DB_PATH;
  const r = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env: childEnv, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.match(/DB=(.*)$/)[1];
}

test('Testprozess öffnet nie die von allen Shards geteilte DB_PATH', () => {
  const shared = path.join(makeTmpDir('sw-shared-db-'), 'shared.db');
  const a = openedDb({ DB_PATH: shared, SMOKE_SHARD: '1' });
  const b = openedDb({ DB_PATH: shared, SMOKE_SHARD: '2' });
  assert.notEqual(a, shared);
  assert.notEqual(b, shared);
  assert.notEqual(a, b);
  assert.equal(fs.existsSync(shared), false, 'geteilte DB wurde angelegt');
  for (const f of [a, b]) assert.equal(fs.existsSync(f), false, `${f} blieb liegen`);
});

test('ohne DB_PATH bleibt die Dev-DB unberührt', () => {
  const file = openedDb({});
  assert.notEqual(file, path.join(ROOT, 'schreibwerkstatt.db'));
  assert.ok(file.startsWith(path.join(ROOT, 'tests', '.tmp') + path.sep), file);
});
