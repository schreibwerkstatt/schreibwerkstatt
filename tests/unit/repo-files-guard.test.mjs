// Datenleck-Sperre: keine DB-Kopien, Secrets oder Grossdateien im (öffentlichen)
// Repo. Derselbe Check läuft als pre-commit-Hook (.githooks/pre-commit); dieser
// Test fängt, was am Hook vorbeikommt (--no-verify, Rechner ohne Hook).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { checkFile, scan, trackedEntries, MAX_BYTES } = require('../../scripts/check-repo-files.js');
const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const SQLITE = Buffer.from('SQLite format 3\0', 'latin1');

test('keine getrackte Datei verletzt die Datenleck-Sperre', () => {
  const findings = scan(trackedEntries(REPO_ROOT));
  assert.deepEqual(findings, [], findings.map((f) => `${f.path}: ${f.reasons.join('; ')}`).join('\n'));
});

test('DB-Kopien fallen über den Namen — auch der Name, der einmal durchrutschte', () => {
  for (const p of ['schreibwerkstatt.db', 'schreibwerkstatt.db.bak-alias-20261031', 'x.db-wal',
    'data/books.sqlite3', 'a.sqlite-journal', 'backup/2026-12-01.tar']) {
    assert.ok(checkFile({ path: p }).length, p);
  }
});

test('SQLite fällt über den Inhalt, egal wie sie heisst', () => {
  assert.ok(checkFile({ path: 'notes.txt', size: 4096, head: SQLITE }).length);
  assert.deepEqual(checkFile({ path: 'notes.txt', size: 4096, head: Buffer.from('hello world 1234') }), []);
});

test('Secrets und Nutzerdaten fallen über den Namen, Vorlagen bleiben erlaubt', () => {
  for (const p of ['.env', '.env.production', 'deploy/.env.local', 'cert.pem', 'id_rsa', 'x.swbook', 'lektorat1.log']) {
    assert.ok(checkFile({ path: p }).length, p);
  }
  for (const p of ['.env.example', '.env.demo.example', 'assets/demo/beispiel-verwandlung.swbook',
    'db/migrations.js', 'docs/backup.md', 'lib/dbx.js']) {
    assert.deepEqual(checkFile({ path: p }), [], p);
  }
});

test('Grösse: über der Grenze fällt, ausser gebündelte Libs', () => {
  assert.ok(checkFile({ path: 'assets/big.png', size: MAX_BYTES + 1 }).length);
  assert.deepEqual(checkFile({ path: 'public/vendor/mermaid.min.js', size: MAX_BYTES + 1 }), []);
  assert.deepEqual(checkFile({ path: 'assets/ok.png', size: MAX_BYTES }), []);
});
