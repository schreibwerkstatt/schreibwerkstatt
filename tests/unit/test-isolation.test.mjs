// Testlaeufe mehrerer Sitzungen auf einem Checkout: Kopie des Arbeitsbaums
// (scripts/tree-snapshot.js), Port-Vergabe (scripts/test-ports.js), `npm run test:spec`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '../..');
const { makeSnapshot, makeOverlay, changedBetween } = require('../../scripts/tree-snapshot.js');
const { claimShards, portOf, release } = require('../../scripts/test-ports.js');
const { parseArgs, resolveSpecs, groupsFor } = require('../../scripts/test-spec.js');

function repo() {
  const root = path.join(makeTmpDir('snap-'), 'repo');
  const write = (rel, s) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), s); };
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' });
  write('.gitignore', '.env\nnode_modules/\n');
  write('a.js', '1'); write('weg.js', '1'); write('lauf.sh', '#!/bin/sh\n');
  fs.chmodSync(path.join(root, 'lauf.sh'), 0o755);
  git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'x'); git(root, 'tag', 'v1');
  write('a.js', '2'); write('neu ä.js', '1'); write('.env', 'GEHEIM'); write('node_modules/p/index.js', '');
  fs.rmSync(path.join(root, 'weg.js'));
  return { root, write, git };
}

test('Kopie: gleicher Stand samt git, ohne Ignoriertes, und Git-Schreiben trifft das Original nicht', () => {
  const { root, git } = repo();
  const dir = path.join(path.dirname(root), 'kopie');
  const { files } = makeSnapshot(root, dir);
  assert.deepEqual(Object.keys(files).sort(), ['.gitignore', 'a.js', 'lauf.sh', 'neu ä.js']);
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), '2');
  assert.ok(fs.statSync(path.join(dir, 'lauf.sh')).mode & 0o100, 'ausfuehrbar');
  assert.ok(!fs.existsSync(path.join(dir, '.env')));
  assert.ok(fs.existsSync(path.join(dir, 'node_modules/p/index.js')));
  const status = git(root, 'status', '--porcelain');
  assert.equal(git(dir, 'status', '--porcelain'), status);
  assert.equal(git(dir, 'describe', '--tags').trim(), 'v1');
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'nur in der Kopie'); git(dir, 'tag', 'v2');
  assert.equal(git(root, 'status', '--porcelain'), status);
  assert.equal(git(root, 'tag').trim(), 'v1');
  assert.equal(git(root, 'rev-list', '--count', 'HEAD').trim(), '1');
});

test('Overlay: nur die genannten Dateien kommen auf den neuen Stand, auch geloeschte', () => {
  const { root, write } = repo();
  const at = (n) => path.join(path.dirname(root), n);
  const alt = makeSnapshot(root, at('alt'));
  write('a.js', '3'); write('b.js', '3'); fs.rmSync(path.join(root, 'neu ä.js'));
  const neu = makeSnapshot(root, at('neu'));
  assert.deepEqual(changedBetween(alt.files, neu.files), ['a.js', 'b.js', 'neu ä.js']);
  const dir = makeOverlay(alt.dir, neu.dir, ['b.js', 'neu ä.js'], at('overlay'));
  assert.equal(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), '2');
  assert.equal(fs.readFileSync(path.join(dir, 'b.js'), 'utf8'), '3');
  assert.ok(!fs.existsSync(path.join(dir, 'neu ä.js')));
});

test('Ports: gleichzeitige Prozesse bekommen getrennte Bloecke, ein toter gibt seinen frei', async (t) => {
  t.after(release);
  const dir = makeTmpDir('ports-');
  const script = `const c=require(${JSON.stringify(path.join(ROOT, 'scripts/test-ports.js'))});console.log(c.claimShards(3,{dir:${JSON.stringify(dir)}}));process.stdin.resume()`;
  const kids = Array.from({ length: 8 }, () => spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'inherit'] }));
  const firsts = await Promise.all(kids.map(async (k) => Number(String((await once(k.stdout, 'data'))[0]))));
  const all = firsts.flatMap((f) => [f, f + 1, f + 2]);
  assert.equal(new Set(all).size, 24, all.join(' '));
  const gone = kids.map((k) => once(k, 'exit'));
  kids.forEach((k) => k.kill('SIGKILL')); // ohne Aufraeumen
  await Promise.all(gone);
  assert.equal(fs.readdirSync(dir).length, 24);
  const dead = String(kids[0].pid);
  for (let n = 200; n < 600; n++) fs.writeFileSync(path.join(dir, String(n)), dead);
  assert.ok(claimShards(3, { dir }) >= 200);
});

test('Ports: ein belegter Port wird uebersprungen', { skip: process.platform !== 'linux' }, async (t) => {
  t.after(release);
  const dir = makeTmpDir('ports-');
  const first = claimShards(1, { dir });
  release();
  const srv = net.createServer().listen(portOf(first) + 1);
  await once(srv, 'listening');
  t.after(() => srv.close());
  assert.notEqual(claimShards(1, { dir }), first);
});

test('test:spec: Name → Datei, Schalter mit Wert, eigener Port je Gruppe', () => {
  const all = ['tests/e2e/lektorat.spec.js', 'tests/e2e-app/aside-pair.spec.js', 'tests/e2e-app/aside-split.spec.js', 'tests/e2e-app/notebook-undo.spec.js', 'tests/e2e-app/undo.spec.js'];
  assert.deepEqual(parseArgs(['aside-pair', '--trace', 'off', '-g', 'Titel x', '--firefox', '--repeat-each=3']),
    { names: ['aside-pair'], flags: ['--trace', 'off', '-g', 'Titel x', '--repeat-each=3'], firefox: true });
  assert.deepEqual(resolveSpecs(['aside'], all), all.slice(1, 3));
  assert.deepEqual(resolveSpecs(['undo'], all), ['tests/e2e-app/undo.spec.js'], 'exakter Name schlaegt Namensteil');
  assert.deepEqual(resolveSpecs([`${ROOT}/tests/e2e-app/undo.spec.js:12`], all), ['tests/e2e-app/undo.spec.js:12']);
  assert.throws(() => resolveSpecs(['gibtsnicht'], all), /gibtsnicht/);
  const groups = groupsFor({ names: ['lektorat', 'notebook-undo', 'undo'], flags: [], firefox: true }, all, 300);
  assert.deepEqual(groups.map((g) => [g.name, g.env.E2E_PORT || g.env.SMOKE_SHARD, g.args.at(-1)]), [
    ['Harness', String(portOf(300)), 'tests/e2e/lektorat.spec.js'],
    ['App Chromium', '301', 'tests/e2e-app/undo.spec.js'],
    ['App Firefox', '302', 'tests/e2e-app/notebook-undo.spec.js'],
  ]);
});
