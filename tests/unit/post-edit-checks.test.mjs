// Claude-Code-Hooks fuer geschriebene Dateien (scripts/hooks/post-edit-checks.js)
// und das Stop-Gate. Geprueft wird vor allem, was still versagt: Aenderungen per
// Bash muessen erfasst sein, und die Meldung muss beim Agenten ankommen
// (additionalContext — blosses stdout sieht er bei PostToolUse nicht).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeTmpDir } from './_helpers/tmp-dir.js';
import { installHooks, runStopHook } from './_helpers/hook-repo.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const { touchedFiles } = require('../../scripts/hooks/_touched.js');
const { mayWriteRepo } = require('../../scripts/hooks/_bash-writes.js');
const { collect, unseen } = require('../../scripts/hooks/post-edit-checks.js');
const { failedFiles } = require('../../scripts/hooks/stop-run-unit-tests.js');
const { affectedTests } = require('../../scripts/affected-tests.js');

function repo(files) {
  const dir = makeTmpDir('post-edit-');
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  write(dir, files);
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  return dir;
}

function write(dir, files) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
}

test('Bash: nur Dateien, die waehrend des Aufrufs geschrieben wurden', () => {
  const root = repo({ 'lib/a.js': '1;\n', 'lib/b.js': '1;\n', 'lib/weg.js': '1;\n' });
  write(root, { 'lib/a.js': '2;\n', 'lib/b.js': '2;\n', 'lib/neu ä.js': '1;\n' });
  fs.rmSync(path.join(root, 'lib/weg.js'));
  const alt = Date.now() / 1000 - 600;
  fs.utimesSync(path.join(root, 'lib/b.js'), alt, alt);
  const bash = { tool_name: 'Bash', tool_input: { command: 'x' }, duration_ms: 50 };
  assert.deepEqual(touchedFiles(bash, { root }).sort(), ['lib/a.js', 'lib/neu ä.js']);
  assert.deepEqual(touchedFiles({ ...bash, duration_ms: 700_000 }, { root }).length, 3);
});

test('mayWriteRepo: lesende Aufrufe und Testlaeufe nein, im Zweifel ja', () => {
  const reads = ['grep -rn x public | head', `cd ${ROOT} && sed -n 1,5p a.js; git diff --stat`, 'npm run test:spec -- x 2>&1 | tail',
    'node --test tests/unit/a.test.mjs', 'echo x > /tmp/a', 'S=/tmp/q; echo x > $S/a; cat $S/a', 'for f in a b; do wc -l $f; done',
    "python3 - <<'E'\nprint(open('a').read())\nE", 'timeout 5 grep x y 2>/dev/null', "awk '$1 > 5 {n++} END{print n}' f", "bash -c 'ls lib'"];
  const writes = ['sed -i s/a/b/ lib/a.js', 'echo x > lib/a.js', 'echo x > $Z/a', 'cat a | tee lib/b.js', 'cp a.js lib/', 'ls | xargs rm',
    "python3 - <<'E'\nopen('a.js','w').write('')\nE", 'node scripts/x.js', 'npm run squash:regen', 'git checkout -- a.js',
    "node -e 'require(\"fs\").writeFileSync(\"a\",1)'", "awk '{print > \"a\"}' f", "bash -c 'rm lib/a.js'", 'bash umbau.sh', 'unbekannt x'];
  assert.deepEqual(reads.filter((c) => mayWriteRepo(c, ROOT, ROOT)), []);
  assert.deepEqual(writes.filter((c) => !mayWriteRepo(c, ROOT, ROOT)), []);
});

test('Edit: Zieldatei repo-relativ, Dateien ausserhalb zaehlen nicht', () => {
  const edit = (file_path) => touchedFiles({ tool_name: 'Edit', tool_input: { file_path } });
  assert.deepEqual(edit(path.join(ROOT, 'lib/acl.js')), ['lib/acl.js']);
  assert.deepEqual(edit('/tmp/db/migrations.js'), []);
});

test('collect: Syntax, JSON, LOC, Style-Regeln, neue Test- und Doku-Dateien', () => {
  const root = repo({ 'tests/unit/alt.test.mjs': '1;\n', 'docs/alt.md': 'a\n', 'public/partials/a.html': '<p style="x">alt</p>\n' });
  write(root, {
    'public/partials/a.html': '<p style="x">alt</p>\n<input type="number">\n',
    'public/js/k.js': "import x from './y.js';\nconst a = {;\n",
    'public/js/ok.js': "import x from './y.js';\nexport default x;\n",
    'contract/v.json': '{"a": }',
    'tests/unit/neu.test.mjs': '1;\n',
    'docs/neu.md': 'a\n',
    'routes/gross.js': 'x();\n'.repeat(601),
    'routes/sql.js': "db.prepare('DELETE FROM pages WHERE id = ?');\n",
  });
  const { urgent, hints } = collect([
    'public/partials/a.html', 'public/js/k.js', 'public/js/ok.js', 'contract/v.json', 'routes/gross.js', 'routes/sql.js',
    'tests/unit/alt.test.mjs', 'tests/unit/neu.test.mjs', 'docs/alt.md', 'docs/neu.md',
  ], { viaBash: true, root });
  assert.equal(urgent.length, 2, urgent.join('\n')); // Inline-Style im Bestand zaehlt nicht
  assert.match(urgent.join('\n'), /k\.js: Syntaxfehler[\s\S]*v\.json: kein gueltiges JSON/);
  const h = hints.join('\n');
  assert.match(h, /numInput/);
  assert.match(h, /gross\.js: 601 LOC > 600/);
  assert.match(h, /sql\.js: Roh-SQL-Write/);
  assert.deepEqual(h.match(/Neue(?:s Doc| Testdatei) \S+/g), ['Neue Testdatei tests/unit/neu.test.mjs', 'Neues Doc docs/neu.md']);
});

test('Hinweise erscheinen je Sitzung einmal', () => {
  const dir = makeTmpDir('hook-seen-');
  assert.deepEqual(unseen(['a', 'b'], 's1', dir), ['a', 'b']);
  assert.deepEqual(unseen(['a', 'c'], 's1', dir), ['c']);
  assert.deepEqual(unseen(['a'], 's2', dir), ['a']);
});

test('Hook-Prozess meldet als additionalContext mit dem Ereignisnamen', () => {
  const payload = {
    session_id: '', hook_event_name: 'PostToolUse', tool_name: 'Edit',
    tool_input: { file_path: path.join(ROOT, 'db/migrations.js') },
  };
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/hooks/post-edit-checks.js')], {
    input: JSON.stringify(payload), encoding: 'utf8',
  });
  const out = JSON.parse(res.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PostToolUse');
  assert.match(out.additionalContext, /squash:regen/);
});

test('settings.json: Bash ist erfasst, auch wenn der Aufruf fehlschlaegt', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8'));
  for (const event of ['PostToolUse', 'PostToolUseFailure']) {
    const entry = hooks[event].find((h) => h.hooks.some((x) => x.command.includes('post-edit-checks.js')));
    assert.ok(entry && new RegExp(`^(?:${entry.matcher})$`).test('Bash'), event);
  }
});

// Hook in ein Wegwerf-Repo kopiert (ROOT = Ordner ueber scripts/hooks), mit
// Attrappen statt der echten Suiten.
async function stopHook({ unit, imports, payload = {}, change = { 'lib/a.js': '2;\n' } }) {
  const root = repo({
    'lib/a.js': '1;\n',
    'package.json': JSON.stringify({ scripts: { 'test:unit': unit, 'test:imports': imports } }),
  });
  installHooks(root);
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'hooks'], { cwd: root });
  write(root, change);
  return runStopHook(root, payload);
}

test('Stop-Gate: rot blockt mit Grund, gruen/Fortsetzung/sauber nicht', async () => {
  const rot = await stopHook({ unit: "echo 'test at tests/unit/x.test.js:1:1'; exit 1", imports: 'echo KEIN_IMPORT; exit 1' });
  assert.equal(rot.decision, 'block');
  assert.match(rot.reason, /KEIN_IMPORT[\s\S]*node --test tests\/unit\/x\.test\.js/);
  assert.equal(await stopHook({ unit: 'exit 0', imports: 'exit 0' }), null);
  assert.equal(await stopHook({ unit: 'exit 1', imports: 'exit 1', payload: { stop_hook_active: true } }), null);
  assert.equal(await stopHook({ unit: 'exit 1', imports: 'exit 1', change: {} }), null);
  assert.equal(await stopHook({ unit: 'exit 0', imports: 'exit 1', change: { 'README.md': 'x' } }), null); // kein JS
});

test('Stop-Gate trennt rote von nicht gelaufenen Test-Dateien', () => {
  const out = '✖ failing tests:\n\ntest at tests/unit/a.test.mjs:3:1\n✖ x\n\ntest at tests/unit/a.test.mjs:9:1\n✖ y\n\ntest at tests/unit/b.test.js:1:1\n✖ z\n\n'
    + "test at tests/unit/c.test.mjs:1:1\n✖ tests/unit/c.test.mjs\n  'Promise resolution is still pending but the event loop has already resolved'\n";
  assert.deepEqual(failedFiles(out), {
    red: ['tests/unit/a.test.mjs', 'tests/unit/b.test.js'], pending: ['tests/unit/c.test.mjs'],
  });
});

test('affectedTests: ueber Facade, dynamischen Import und Pfad-Nennung', () => {
  const root = makeTmpDir('affected-');
  write(root, {
    'lib/x/kern.js': '', 'lib/x.js': "module.exports = require('./x/kern');",
    'tests/unit/facade.test.js': "require('../../lib/x')",
    'tests/unit/direkt.test.mjs': "await import('../../lib/x/kern.js')",
    'tests/unit/text.test.mjs': "readFileSync('lib/x/kern.js')",
    'tests/unit/fremd.test.mjs': "import '../../lib/y.js'",
    'tests/e2e/s.spec.js': "require('../../lib/x/kern')",
  });
  const { run, browser } = affectedTests(['lib/x/kern.js'], root);
  assert.deepEqual(run, ['tests/unit/direkt.test.mjs', 'tests/unit/text.test.mjs', 'tests/unit/facade.test.js']);
  assert.deepEqual(browser, ['tests/e2e/s.spec.js']);
});
