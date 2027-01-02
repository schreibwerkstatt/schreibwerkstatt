// Stop-Hook bei mehreren Sitzungen auf einem Checkout. Der echte Hook laeuft in einem
// Wegwerf-Repo: einmal mit Attrappen fuer test:unit (wann laeuft die Suite ueberhaupt?),
// einmal mit echten kleinen Tests (wem wird ein Rot zugeordnet?).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeTmpDir } from './_helpers/tmp-dir.js';
import { installHooks, runStopHook } from './_helpers/hook-repo.js';

const { record, noteCall, splitByOwner } = createRequire(import.meta.url)('../../scripts/hooks/_session-ledger.js');

function makeRepo(files, scripts) {
  const base = makeTmpDir('stop-gate-');
  const root = path.join(base, `repo-${path.basename(base)}`); // eindeutig: die Sperre heisst nach dem Ordner
  const write = (rel, s) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), s);
  };
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  fs.mkdirSync(root, { recursive: true });
  installHooks(root);
  write('.gitignore', 'tests/.tmp/\nnode_modules/\n');
  write('package.json', JSON.stringify({ scripts: { 'test:imports': 'true', ...scripts(base) } }));
  for (const [f, s] of Object.entries(files)) write(f, s);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  return { base, root, write, git };
}

// ── Wann laeuft die Suite? ───────────────────────────────────────────────
function setup() {
  const r = makeRepo({ 'a.js': '1;\n' }, (base) => ({ 'test:unit': `echo x >> ${base}/runs; . ${base}/mode.sh` }));
  const runs = path.join(r.base, 'runs');
  const count = () => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').length : 0);
  const setMode = (s) => fs.writeFileSync(path.join(r.base, 'mode.sh'), s + '\n');
  setMode('exit 0');
  const hook = async (payload) => {
    const before = count();
    const out = await runStopHook(r.root, payload);
    return { ran: count() > before, blocked: out?.decision === 'block' };
  };
  return { ...r, setMode, hook };
}

test('unveraenderter Tree nach Gruen: kein zweiter Lauf; jede Aenderung loest einen aus', async () => {
  const { root, write, git, hook } = setup();
  write('a.js', '2;\n');
  assert.deepEqual(await hook(), { ran: true, blocked: false });
  assert.deepEqual(await hook(), { ran: false, blocked: false });
  write('a.js', '3;\n');
  assert.equal((await hook()).ran, true, 'Inhalt einer schon geaenderten Datei');
  write('neu/b.js', '1;\n');
  assert.equal((await hook()).ran, true, 'neue Datei');
  write('neu/b.js', '2;\n');
  assert.equal((await hook()).ran, true, 'Inhalt einer unversionierten Datei');
  fs.rmSync(path.join(root, 'a.js'));
  assert.equal((await hook()).ran, true, 'geloeschte Datei');
  write('node_modules/.package-lock.json', '{}');
  assert.equal((await hook()).ran, true, 'installierte Pakete');
  git('commit', '-qam', 'weiter');
  assert.equal((await hook()).ran, true, 'neuer HEAD');
  assert.equal((await hook()).ran, false);
});

test('Rot gilt nicht als gruen', async () => {
  const { write, setMode, hook } = setup();
  write('a.js', '2;\n');
  setMode('exit 1');
  assert.deepEqual(await hook(), { ran: true, blocked: true });
  assert.deepEqual(await hook(), { ran: true, blocked: true });
});

test('Aenderung waehrend des Laufs: der Lauf sieht sie nicht, der neue Stand gilt nicht als geprueft', async () => {
  const { root, base, write, setMode, hook } = setup();
  write('a.js', '2;\n');
  setMode(`echo "3;" > ${root}/a.js; cat a.js > ${base}/gesehen; exit 0`);
  assert.equal((await hook()).ran, true);
  assert.equal(fs.readFileSync(path.join(base, 'gesehen'), 'utf8'), '2;\n');
  setMode('exit 0');
  assert.equal((await hook()).ran, true);
  assert.equal((await hook()).ran, false);
});

test('seit dem letzten Lauf nur fremde Aenderungen: kein Lauf; unbekannte Herkunft zaehlt als eigen', async () => {
  const { root, write, hook } = setup();
  write('a.js', '2;\n');
  await hook({ session_id: 'ich' });
  write('a.js', '3;\n');
  record(root, 'andere', ['a.js']);
  assert.equal((await hook({ session_id: 'ich' })).ran, false);
  assert.equal((await hook({ session_id: 'andere' })).ran, true, 'die Urheberin prueft');
  write('b.js', '1;\n');
  assert.equal((await hook({ session_id: 'ich' })).ran, true, 'niemand hat b.js gemeldet');
});

test('nur gelesen: kein Lauf, auch wenn eine Nachbarin ihre Datei noch nicht gemeldet hat', async () => {
  const { root, write, hook } = setup();
  noteCall(root, 'leserin', 'read');
  write('a.js', '2;\n');
  assert.equal((await hook({ session_id: 'leserin' })).ran, false);
  noteCall(root, 'leserin', 'ran');
  noteCall(root, 'leserin', 'read');
  assert.equal((await hook({ session_id: 'leserin' })).ran, true, 'ein Aufruf, der schreiben konnte, hebt es auf');
});

// ── Wem gehoert ein Rot? ─────────────────────────────────────────────────
const check = (file, want) => `require('node:test')('x', () => require('node:assert').equal(require('../../lib/${file}'), ${want}));\n`;

async function shared() {
  const r = makeRepo({
    'lib/a.js': 'module.exports = 1;\n', 'lib/b.js': 'module.exports = 1;\n',
    'tests/unit/a.test.js': check('a.js', 1), 'tests/unit/b.test.js': check('b.js', 1),
    'tests/unit/ab.test.js': "require('node:test')('x', () => require('node:assert').ok(require('../../lib/a.js') + require('../../lib/b.js') < 4));\n",
  }, () => ({ 'test:unit': 'node --test "tests/unit/*.test.js"' }));
  const as = (who, rel, s) => { r.write(rel, s); record(r.root, who, [rel]); };
  r.write('start.txt', 'x');
  assert.equal(await runStopHook(r.root, { session_id: 'ich' }), null, 'Ausgangsstand gruen');
  return { ...r, as, stop: () => runStopHook(r.root, { session_id: 'ich' }) };
}

test('fremdes Rot wird einmal gemeldet und blockt die Urheberin, auch wenn sie nichts mehr schreibt', async () => {
  const { root, as, stop } = await shared();
  as('ich', 'lib/a.js', 'module.exports = 1; // ich\n');
  as('andere', 'lib/b.js', 'module.exports = 0;\n');
  as('dritte', 'start.txt', 'y');
  const foreign = await stop();
  assert.equal(foreign.decision, undefined);
  assert.match(foreign.systemMessage, /andere Sitzung: tests\/unit\/b\.test\.js/);
  assert.equal(await stop(), null, 'bekanntes fremdes Rot schweigt');
  as('ich', 'lib/a.js', 'module.exports = 1; // ich 2\n');
  assert.equal(await stop(), null, 'auch nach einem neuen Lauf');
  assert.equal(await runStopHook(root, { session_id: 'dritte' }), null);
  assert.match((await runStopHook(root, { session_id: 'andere' })).reason, /DEINEN Aenderungen allein \(beheben\): tests\/unit\/b\.test\.js\n/);

  as('ich', 'lib/a.js', 'module.exports = 0;\n');
  const own = await stop();
  assert.equal(own.decision, 'block');
  assert.match(own.reason, /DEINEN Aenderungen allein \(beheben\): tests\/unit\/a\.test\.js\n/);
  assert.match(own.reason, /Nicht von dir, nicht anfassen: tests\/unit\/b\.test\.js\n/);
  assert.equal((await stop()).decision, 'block', 'eigenes Rot blockt bis zur Behebung');
  as('ich', 'lib/a.js', 'module.exports = 1;\n');
  assert.equal(await stop(), null);
});

test('ohne Vorgeschichte blockt Rot; danach zaehlt nur, was seither neu rot ist', async () => {
  const r = makeRepo({ 'lib/a.js': 'module.exports = 1;\n', 'tests/unit/a.test.js': check('a.js', 1), 'tests/unit/alt.test.js': check('a.js', 7) },
    () => ({ 'test:unit': 'node --test "tests/unit/*.test.js"' }));
  r.write('x.txt', '1');
  assert.match((await runStopHook(r.root, { session_id: 'ich' })).reason, /Fremd-Drift[\s\S]*alt\.test\.js/);
  r.write('x.txt', '2');
  assert.equal(await runStopHook(r.root, { session_id: 'ich' }), null);
});

test('bricht erst das Zusammenspiel, blockt der Hook und sagt es', async () => {
  const { as, stop } = await shared();
  as('ich', 'tests/unit/a.test.js', check('a.js', 2));
  as('ich', 'lib/a.js', 'module.exports = 2;\n');
  as('andere', 'lib/b.js', 'module.exports = 2;\n');
  as('andere', 'tests/unit/b.test.js', check('b.js', 2));
  const out = await stop();
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /ZUSAMMENSPIEL[^\n]*: tests\/unit\/ab\.test\.js\n/);
  assert.doesNotMatch(out.reason, /DEINEN/);
});

test('Suite laeuft schon: nur die eigenen betroffenen Tests, und der Stand gilt nicht als gruen', { skip: process.platform !== 'linux' }, async () => {
  const { root, as, stop } = await shared();
  const holder = spawn('flock', [`/tmp/${path.basename(root)}-unit-tests.lock`, 'sh', '-c', 'echo da; exec cat'], { stdio: ['pipe', 'pipe', 'ignore'] });
  await once(holder.stdout, 'data');
  try {
    as('andere', 'lib/b.js', 'module.exports = 0;\n');
    as('ich', 'lib/a.js', 'module.exports = 1; // ich\n');
    assert.equal(await stop(), null, 'b.test.js haengt nicht an meiner Datei');
    as('ich', 'lib/a.js', 'module.exports = 0;\n');
    assert.equal((await stop()).decision, 'block', 'eigenes Rot faellt auch ohne volle Suite auf');
    as('ich', 'lib/a.js', 'module.exports = 1; // ich\n');
    assert.equal(await stop(), null);
  } finally { holder.stdin.end(); await once(holder, 'close'); }
  as('ich', 'lib/a.js', 'module.exports = 1; // ich 2\n');
  assert.match((await stop()).systemMessage, /b\.test\.js/, 'danach laeuft die volle Suite');
  fs.rmSync(`/tmp/${path.basename(root)}-unit-tests.lock`, { force: true });
});

test('Protokoll: ein langer Bash-Aufruf beansprucht nicht, was Nachbarn derweil schreiben', () => {
  const { root, write } = makeRepo({}, () => ({}));
  const files = ['edit.js', 'genannt.js', 'kurz.js', 'unklar.js', 'nur-ich.js', 'niemand.js'];
  const t = Date.now();
  files.forEach((f) => write(f, '1'));
  // Ich: fuenf Minuten Testlauf. Die andere schreibt waehrenddessen.
  record(root, 'ich', files.slice(0, 5), { command: 'npm run test:spec -- x', ms: 300_000 });
  record(root, 'andere', ['edit.js']);
  record(root, 'andere', ['genannt.js'], { command: 'sed -i s/1/2/ genannt.js', ms: 200_000 });
  record(root, 'andere', ['kurz.js'], { command: 'python3 umbau.py', ms: 400 });
  record(root, 'andere', ['unklar.js'], { command: 'python3 umbau.py', ms: 200_000 });
  const split = (who, since = t - 1000) => splitByOwner(root, who, files, since);
  assert.deepEqual(split('ich').mine, ['unklar.js', 'nur-ich.js', 'niemand.js']);
  assert.deepEqual(split('andere').mine, ['edit.js', 'genannt.js', 'kurz.js', 'unklar.js', 'niemand.js']);
  // Vor der Basis geschriebene Fassungen zaehlen nicht, auch wenn sie spaeter gemeldet werden.
  assert.equal(split('ich', t + 60_000).others.size, 0);
});
