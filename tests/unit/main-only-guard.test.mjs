// main-only-guard.js: kein Branch, kein Worktree, kein Stash des ganzen Trees —
// aber nur in diesem Repo. Dazu die Verdrahtung: ein relativer Hook-Pfad in
// .claude/settings.json findet sein Skript nach einem `cd` nicht mehr, und
// Claude Code wertet das als «nicht blockierend» — die Sperre fehlt dann still.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { decide } = require('../../scripts/hooks/main-only-guard.js');

const bash = (command, cwd = ROOT) => decide({ tool_name: 'Bash', cwd, tool_input: { command } });

const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8'));
const hookCommands = Object.values(settings.hooks).flat().flatMap((e) => e.hooks).map((h) => h.command);

test('jeder Hook ist über $CLAUDE_PROJECT_DIR verdrahtet und existiert', () => {
  assert.ok(hookCommands.length > 0);
  for (const command of hookCommands) {
    const m = command.match(/^node "\$CLAUDE_PROJECT_DIR\/(scripts\/hooks\/[\w-]+\.js)"$/);
    assert.ok(m, `relativer oder unerwarteter Hook-Pfad: ${command}`);
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), `${m[1]} fehlt`);
  }
});

test('der verdrahtete Guard blockt auch aus einem fremden Verzeichnis', () => {
  const command = hookCommands.find((c) => c.includes('main-only-guard'));
  const res = spawnSync('sh', ['-c', command], {
    cwd: makeTmpDir('hook-cwd-'),
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
    input: JSON.stringify({ tool_name: 'EnterWorktree', tool_input: {} }),
    encoding: 'utf8',
  });
  assert.equal(res.status, 2, res.stderr);
});

test('Branch und Worktree sind blockiert', () => {
  assert.ok(decide({ tool_name: 'Agent', tool_input: { isolation: 'worktree' } }));
  assert.ok(decide({ tool_name: 'EnterWorktree', tool_input: {} }));
  for (const cmd of ['git checkout -b x', 'git checkout -q -B x', 'git switch -c x', 'git switch --create x',
    'git worktree add ../x', 'git branch x', 'git status && git branch x', `git -C ${ROOT} branch x`]) {
    assert.ok(bash(cmd), cmd);
  }
  assert.ok(bash('git branch x', path.join(ROOT, 'public')), 'Unterverzeichnis');
});

test('Lesendes, Aufräumen und blosse Erwähnung bleiben frei', () => {
  assert.equal(decide({ tool_name: 'Agent', tool_input: {} }), null);
  for (const cmd of ['git branch', 'git branch 2>&1', 'git branch > liste.txt', 'git branch -d x', 'git branch --list',
    'git worktree list', 'git checkout -- a.js', 'git commit -m "fix; git branch foo"', 'echo git stash',
    "cat > doc.md <<'EOF'\ngit branch foo\ngit stash\nEOF"]) {
    assert.equal(bash(cmd), null, cmd);
  }
});

test('Heredoc: nur der Text ist ausgenommen, nicht der Befehl danach oder eine Shell', () => {
  assert.ok(bash("cat > doc.md <<'EOF'\nText\nEOF\ngit branch x"));
  assert.ok(bash("cat > doc.md <<'EOF' && git branch x\nText\nEOF"));
  assert.ok(bash("bash <<'EOF'\ngit branch x\nEOF"));
});

test('andere Repos sind nicht gemeint', () => {
  const other = makeTmpDir('main-only-other-');
  assert.equal(bash('git checkout -b x', other), null);
  assert.equal(bash(`cd ${other} && git stash`), null);
  assert.equal(bash(`git -C ${other} worktree add ../x`), null);
});

test('git stash nur mit Pfadangabe', () => {
  for (const cmd of ['git stash', 'git stash -u', 'git stash push', 'git stash push -q 2>/dev/null', 'git stash push -m "a b"',
    'git stash save wip', 'git stash push -- .', 'git stash push --', 'git stash && npm test']) {
    assert.ok(bash(cmd), cmd);
  }
  for (const cmd of ['git stash push -q -- a.js b.js', 'git stash push -m "a b" a.js', 'git stash -- a.js',
    'git stash list', 'git stash show -p', 'git stash pop', 'git stash apply', 'git stash drop -q stash@{0}']) {
    assert.equal(bash(cmd), null, cmd);
  }
});
