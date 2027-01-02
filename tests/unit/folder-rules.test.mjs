// Ordner-Regeln bei Bash-Zugriffen (scripts/hooks/folder-rules.js). Claude Code laedt
// verschachtelte CLAUDE.md nur bei Read/Edit und kappt Hook-Meldungen bei 10 000 Zeichen;
// beides versagt still, darum laeuft hier auch der echte Hook-Prozess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts/hooks/folder-rules.js');
const { namedFiles, rulesFor, build, MAX } = createRequire(import.meta.url)(HOOK);

test('Befehl → Dateien → Regeldateien, tiefste zuerst', () => {
  const rules = (cmd, cwd = ROOT) => rulesFor(namedFiles(cmd, cwd));
  const cards = ['public/js/cards/CLAUDE.md', 'public/CLAUDE.md'];
  assert.deepEqual(rules('sed -n 1,9p public/js/cards/plot-card.js'), cards);
  assert.deepEqual(rules(`cd ${ROOT}/public && cat js/cards/plot-card.js`, '/tmp'), cards);
  assert.deepEqual(rules(`python3 - <<'E'\np='${ROOT}/public/js/cards/plot-card.js'\nE`, '/tmp'), cards);
  assert.deepEqual(rules('cat > public/js/cards/gibt-es-noch-nicht.js'), cards);
  assert.deepEqual(rules('cat server.js package.json'), []);
  assert.deepEqual(rules('cd /tmp && cat public/js/cards/plot-card.js'), [], 'anderer Ordner');
});

test('jede Regeldatei passt in eine Meldung, zu grosse als Uebersicht; der Rest folgt spaeter', () => {
  const root = makeTmpDir('folder-rules-');
  const put = (dir, text) => { fs.mkdirSync(path.join(root, dir), { recursive: true }); fs.writeFileSync(path.join(root, dir, 'CLAUDE.md'), text); return path.join(dir, 'CLAUDE.md'); };
  const klein = put('klein', '# K\n\n- **Regel** — Text.\n');
  const mittel = put('mittel', `# M\n\n${'x'.repeat(9000)}\n`);
  const gross = put('gross', `# G\n\n## Teil\n\n- **Fette Regel** — ${'y'.repeat(12000)}\n`);
  const one = build([gross], root);
  assert.match(one.text, /nur Übersicht[\s\S]*## Teil\n- Fette Regel — y+…$/);
  assert.deepEqual(build([klein, gross], root).delivered, [klein, gross]);
  assert.deepEqual(build([mittel, mittel], root).delivered, [mittel]);
  for (const rel of ['public', 'public/css', 'public/js/cards', 'public/js/editor', 'public/js/prompts', 'db', 'routes', 'routes/jobs', 'lib', 'lib/ai', 'lib/pdf-render']) {
    const { text, delivered } = build([`${rel}/CLAUDE.md`]);
    assert.ok(delivered.length === 1 && text.length > 300 && text.length <= MAX, `${rel}: ${text.length}`);
  }
});

test('Hook-Prozess: einmal je Sitzung und Subagent, nach einer Kompaktierung erneut', () => {
  const tmp = makeTmpDir('folder-rules-');
  const run = (extra) => {
    const r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp }, input: JSON.stringify({
      hook_event_name: 'PreToolUse', session_id: 's', cwd: ROOT, tool_name: 'Bash', tool_input: { command: 'cat routes/usage.js' }, ...extra }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  const first = run();
  assert.equal(first.hookEventName, 'PreToolUse');
  assert.match(first.additionalContext, /^\[Ordner-Regeln\] routes\/CLAUDE\.md/);
  assert.equal(run(), null);
  assert.ok(run({ agent_id: 'a1' }), 'ein Subagent hat seinen eigenen Kontext');
  run({ hook_event_name: 'SessionStart', source: 'compact', tool_input: undefined });
  assert.ok(run());
});

test('settings.json: Hook haengt an Bash und an der Kompaktierung', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8'));
  const has = (event, matcher) => hooks[event].some((g) => g.matcher === matcher && g.hooks.some((h) => h.command.includes('folder-rules.js')));
  assert.ok(has('PreToolUse', 'Bash'));
  assert.ok(has('SessionStart', 'compact'));
});
