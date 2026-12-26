// Stop-Hook: Ist der Arbeitsbaum seit dem letzten gruenen Lauf unveraendert, laeuft
// die Suite nicht erneut — nach jeder Aenderung, nach Rot und bei belegter Sperre
// aber schon. Der echte Hook laeuft hier in einem Wegwerf-Repo mit Attrappen fuer
// test:unit/test:imports; gezaehlt wird, wie oft test:unit gestartet ist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const HOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/hooks');

function setup() {
  const base = makeTmpDir('stop-gate-');
  const root = path.join(base, 'repo');
  const runs = path.join(base, 'runs');
  const mode = path.join(base, 'mode.sh'); // was test:unit tut, ausserhalb des Repos
  const write = (rel, s) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), s);
  };
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.cpSync(HOOKS, path.join(root, 'scripts/hooks'), { recursive: true });
  write('.gitignore', 'tests/.tmp/\nnode_modules/\n');
  write('package.json', JSON.stringify({ scripts: { 'test:unit': `echo x >> ${runs}; . ${mode}`, 'test:imports': 'true' } }));
  write('a.js', '1;\n');
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const setMode = (s) => fs.writeFileSync(mode, s + '\n');
  setMode('exit 0');
  const hook = () => {
    const before = fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').length : 0;
    const r = spawnSync(process.execPath, [path.join(root, 'scripts/hooks/stop-run-unit-tests.js')], { cwd: root, input: '{}', encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const after = fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').length : 0;
    return { ran: after > before, blocked: r.stdout.includes('"block"') };
  };
  return { root, write, git, setMode, hook };
}

test('unveraenderter Tree nach Gruen: kein zweiter Lauf', () => {
  const { write, hook } = setup();
  write('a.js', '2;\n');
  assert.deepEqual(hook(), { ran: true, blocked: false });
  assert.deepEqual(hook(), { ran: false, blocked: false });
});

test('jede Aenderung loest wieder einen Lauf aus', () => {
  const { root, write, git, hook } = setup();
  write('a.js', '2;\n');
  hook();
  write('a.js', '3;\n');
  assert.equal(hook().ran, true, 'Inhalt einer schon geaenderten Datei');
  write('neu/b.js', '1;\n');
  assert.equal(hook().ran, true, 'neue Datei');
  write('neu/b.js', '2;\n');
  assert.equal(hook().ran, true, 'Inhalt einer unversionierten Datei');
  fs.rmSync(path.join(root, 'a.js'));
  assert.equal(hook().ran, true, 'geloeschte Datei');
  write('node_modules/.package-lock.json', '{}');
  assert.equal(hook().ran, true, 'installierte Pakete');
  git('commit', '-qam', 'weiter');
  assert.equal(hook().ran, true, 'neuer HEAD');
  assert.equal(hook().ran, false);
});

test('Rot und belegte Sperre gelten nicht als gruen', () => {
  const { write, setMode, hook } = setup();
  write('a.js', '2;\n');
  setMode('exit 1');
  assert.deepEqual(hook(), { ran: true, blocked: true });
  assert.deepEqual(hook(), { ran: true, blocked: true });
  setMode('exit 75');
  assert.deepEqual(hook(), { ran: true, blocked: false });
  assert.deepEqual(hook(), { ran: true, blocked: false });
});

test('Aenderung waehrend des Laufs: der neue Stand gilt nicht als geprueft', () => {
  const { write, setMode, hook } = setup();
  write('a.js', '2;\n');
  setMode('echo "3;" > a.js; exit 0');
  assert.equal(hook().ran, true);
  setMode('exit 0');
  assert.equal(hook().ran, true);
  assert.equal(hook().ran, false);
});
