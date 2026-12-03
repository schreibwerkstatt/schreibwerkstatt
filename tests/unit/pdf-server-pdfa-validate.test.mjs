// lib/pdfa-validate.js — veraPDF-Lauf unterscheidet:
//  - Binary fehlt                    → { available: false, reason: 'binary-missing' }
//  - Lauf kaputt (Timeout, Absturz, kein JSON, Bericht ohne Ergebnis)
//                                    → { available: true, checkFailed: true, reason }
//  - echter Bericht                  → { available: true, passed }
// Ein Fake-verapdf (Shell-Skript) spielt je nach MODE-Datei die Faelle durch;
// VERAPDF_BIN wird beim require gelesen, darum zeigt es auf den Wrapper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';
import { makeTmpDir } from './_helpers/tmp-dir.js';

useTmpDb('pdf-server-pdfa-validate');
const dir = makeTmpDir('verapdf-fake-');
const modeFile = path.join(dir, 'mode');
const seenFile = path.join(dir, 'seen');
const bin = path.join(dir, 'verapdf');
fs.writeFileSync(bin, `#!/bin/sh
for a in "$@"; do f="$a"; done
stat -c '%a %n' "$(dirname "$f")" > '${seenFile}'
case "$(cat '${modeFile}')" in
  pass)   echo '{"report":{"jobs":[{"validationResult":[{"compliant":true}]}]}}' ;;
  fail)   echo '{"report":{"jobs":[{"validationResult":[{"compliant":false}]}]}}'; exit 1 ;;
  nojobs) echo '{"report":{"jobs":[]}}'; exit 7 ;;
  garbage) echo 'Exception in thread main'; exit 1 ;;
  crash)  kill -SEGV $$ ;;
  hang)   exec sleep 5 ;;
esac
`);
fs.chmodSync(bin, 0o755);
process.env.VERAPDF_BIN = bin;
delete process.env.VERAPDF_DISABLED;

const require = createRequire(import.meta.url);
require('../../db/migrations');
const { validatePdfa } = require('../../lib/pdfa-validate');
const PDF = Buffer.from('%PDF-1.4\n%x\n');
const mode = (m) => fs.writeFileSync(modeFile, m);

test('konformer Bericht → passed:true', async () => {
  mode('pass');
  const r = await validatePdfa(PDF);
  assert.equal(r.available, true);
  assert.equal(r.passed, true);
  assert.ok(!r.checkFailed);
});

test('nicht konform (Exit 1 mit Ergebnis) → passed:false, kein checkFailed', async () => {
  mode('fail');
  const r = await validatePdfa(PDF);
  assert.equal(r.available, true);
  assert.equal(r.passed, false);
  assert.ok(!r.checkFailed);
});

test('Exit != 0 mit JSON ohne jobs → checkFailed, nicht «nicht konform»', async () => {
  mode('nojobs');
  const r = await validatePdfa(PDF);
  assert.deepEqual({ available: r.available, checkFailed: r.checkFailed, passed: r.passed }, { available: true, checkFailed: true, passed: undefined });
  assert.equal(r.reason, 'no-result');
});

test('kein JSON → checkFailed (unparseable-output), Validator gilt als vorhanden', async () => {
  mode('garbage');
  const r = await validatePdfa(PDF);
  assert.equal(r.available, true);
  assert.equal(r.checkFailed, true);
  assert.equal(r.reason, 'unparseable-output');
});

test('Absturz per Signal → checkFailed (crashed)', async () => {
  mode('crash');
  const r = await validatePdfa(PDF);
  assert.equal(r.available, true);
  assert.equal(r.checkFailed, true);
  assert.equal(r.reason, 'crashed');
});

test('Timeout → checkFailed (timeout)', async () => {
  mode('hang');
  const r = await validatePdfa(PDF, { timeoutMs: 200 });
  assert.equal(r.available, true);
  assert.equal(r.checkFailed, true);
  assert.equal(r.reason, 'timeout');
});

test('Tempdatei in eigenem 0700-Verzeichnis, danach entfernt', async () => {
  mode('pass');
  await validatePdfa(PDF);
  const [perm, d] = fs.readFileSync(seenFile, 'utf8').trim().split(' ');
  assert.equal(perm, '700');
  assert.equal(fs.existsSync(d), false);
});
