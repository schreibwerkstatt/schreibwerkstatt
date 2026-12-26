// Der Deploy synchronisiert mit `rsync --delete`: was auf dem Server liegt, aber
// nicht im Repo steht, verschwindet ohne Exclude. Das Output-Intent-ICC für
// PDF/X-3 ist so eine Datei (assets/icc/README.md) — fehlt es, liefert der
// Export still ein unkonvertiertes PDF.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const DEPLOY = new URL('../../deploy/deploy.sh', import.meta.url).pathname;
const src = fs.readFileSync(DEPLOY, 'utf8');
const ICC = 'assets/icc/PSOuncoated_v3_FOGRA52.icc';
const hasRsync = spawnSync('rsync', ['--version']).status === 0;

test('rsync --delete lässt das ICC-Profil stehen und räumt sonst weiter auf', { skip: !hasRsync && 'rsync fehlt' }, () => {
  const block = src.match(/^RSYNC_EXCLUDES=\([\s\S]*?^\)/m)?.[0];
  assert.ok(block, 'RSYNC_EXCLUDES in deploy.sh nicht gefunden');

  const dir = makeTmpDir('deploy-icc-');
  const put = (p) => {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), 'x');
  };
  put('repo/assets/icc/README.md');
  put(`ziel/${ICC}`);
  put('ziel/assets/icc/veraltet.txt');

  execFileSync('bash', ['-euo', 'pipefail', '-c',
    `${block}\nrsync -a --delete "\${RSYNC_EXCLUDES[@]}" "$1/repo/" "$1/ziel/"`, '_', dir]);

  assert.ok(fs.existsSync(path.join(dir, 'ziel', ICC)), 'ICC-Profil wurde vom Deploy gelöscht');
  assert.ok(!fs.existsSync(path.join(dir, 'ziel/assets/icc/veraltet.txt')), '--delete greift nicht mehr');
});

test('jeder Deploy prüft das ICC-Profil nach dem rsync, ein Fehlschlag bricht ihn nicht ab', () => {
  const call = src.search(/^\s*if ! bash "\$INSTALL_DIR\/deploy\/migrations\/003-install-fogra-icc\.sh" "\$INSTALL_DIR"; then/m);
  assert.ok(call > 0, 'Aufruf von 003-install-fogra-icc.sh fehlt oder ist fatal');
  assert.ok(call > src.search(/^rsync -a --delete/m), 'Aufruf steht vor dem rsync');
});

test('ICC-Download hat eine Zeitgrenze: ein hängender Server hält den Deploy nicht auf', () => {
  const script = fs.readFileSync(new URL('../../deploy/migrations/003-install-fogra-icc.sh', import.meta.url), 'utf8');
  const call = script.split('\n').find((l) => /\bcurl\s+-/.test(l));
  assert.match(call, /--connect-timeout \d+/);
  assert.match(call, /--max-time \d+/);
});
