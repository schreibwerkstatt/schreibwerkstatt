// review-readonly-guard.js: Prüf-Agenten lesen nur. Geprüft werden die Sperre, die
// erlaubte Arbeit (Suchen, Nachstellen im Wegwerf-Ordner) und die Verdrahtung für
// jeden Prüf-Agenten — fehlt sie, ist «nur lesen» bloss eine Bitte im Prompt.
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
const { decide } = require('../../scripts/hooks/review-readonly-guard.js');
const AGENTS = path.join(ROOT, '.claude/agents');

const blocked = (cmds) => { for (const c of cmds) assert.ok(decide(c, ROOT), `nicht blockiert: ${c}`); };
const free = (cmds) => { for (const c of cmds) assert.equal(decide(c, ROOT), null, `blockiert: ${c}`); };

test('andere Rechner, fremde Prozesse, Testsuiten', () => {
  blocked(['ssh github-runner@host ls', 'cd /tmp && timeout 10 ssh h x', 'scp h:a /tmp/', 'pkill node', 'killall node',
    'npm test', 'npm run test:unit', 'npm run glitchtip', 'npx playwright test', 'node --test',
    'node --test "tests/unit/*.test.mjs"', 'bash -c "npm test"', 'X=$(ssh h cat f)', 'if true; then ssh h; fi']);
  free(['kill 1234', 'kill $PID', 'npm ls', 'node --test tests/unit/loc-limits.test.mjs', 'command grep -rn "ssh " docs',
    'echo "npm test; ssh x"', 'node server.js &']);
});

test('git nur lesend, ein Wegwerf-Repo ist frei', () => {
  blocked(['git add -A', 'git commit -m x', 'git checkout -- a', 'git restore a', 'git reset', 'git stash',
    'git stash pop', 'git push', 'git tag v1', 'git branch -D x', 'git status && git clean -fd', `git -C ${ROOT} fetch`,
    'git config user.name x', 'git apply x.patch']);
  free(['git diff v1 -- lib/a.js', 'git log --oneline | head', 'git show HEAD:lib/a.js > /tmp/a.js', 'git stash list',
    'git tag --list', 'git tag', 'git branch -a', 'git -c core.pager=cat diff', 'git config --get user.name',
    'D=$(mktemp -d); cd $D && git init && git commit -m x', 'cd /tmp && git init']);
});

test('Schreiben in den Checkout ist zu, Lesen und Wegwerf-Pfade sind frei', () => {
  blocked(['echo x > lib/a.js', 'echo x >> ./a', 'cat <<EOF > lib/a.js\nx\nEOF', `echo x > ${ROOT}/a`, 'sed -i s/a/b/ lib/a.js',
    'sed -Ei s/a/b/ lib/a.js', 'echo x | tee a.txt', 'rm -rf lib', 'mv lib/a.js /tmp/', 'cp /tmp/a lib/a.js', 'touch x',
    "sed -i -e s/a/b/ lib/a.js", "perl -pi -e s/a/b/ lib/a.js",
    'command grep -rl x lib | xargs sed -i s/a/b/ lib/a.js', 'find . -name x -delete', 'find lib -exec rm {} ;',
    'sqlite3 schreibwerkstatt.db "select 1"', 'node x.js &> out.log', 'cat $(git ls-files) > out.txt']);
  free(['sed -n 1,20p lib/a.js', 'sed -n "s/i/x/p" lib/a.js', 'cp lib/a.js /tmp/x', 'node x.js 2>&1 | head', 'ls 2>/dev/null',
    'D=$(mktemp -d); cat > $D/t.mjs <<\'E\'\nconst f = (a) => a > lib;\nrm -rf lib\nE\nnode $D/t.mjs',
    'node -e "if (a > b) x()"', "awk '$1 > 5' lib/a.js", 'cd /tmp && echo x > a && rm a', 'cd "$(mktemp -d)" && echo x > a',
    'sqlite3 -readonly schreibwerkstatt.db "select 1"', 'find . -name x -exec grep y {} +', 'ls # x > a', 'rm -rf "$D"',
    'sed -i s/a/b/ $D/t.mjs', 'sed -i -e s/a/b/ /tmp/t.mjs']);
});

test('Ersatz, Unterschale, Vergleich und Hüllen werden mitgelesen', () => {
  blocked(['echo "$(ssh h cat f)"', 'echo "x `git push` y"', 'X=`npm test`', '(cd /tmp && ls); rm lib/a.js',
    'echo $(cd /tmp && ls) > lib/a.js', 'rm $(ls x) lib/a.js', 'npm --silent run test:unit', 'npm --prefix . test',
    'ls lib | xargs rm', 'ls lib | xargs -n 1 rm -f', 'sort -o lib/a.js lib/a.js', 'sort -olib/a.js x', 'unlink lib/a.js',
    'dd if=/dev/zero of=lib/a.js', 'cp -t lib /tmp/a', 'cp --target-directory=lib /tmp/a', 'curl -o lib/a.js http://x',
    'curl -sSo lib/a.js http://x', 'curl -O http://x/a', 'git diff --output=lib/a.js', 'git diff --output lib/a.js', 'git archive -o a.zip HEAD',
    'eval "git push"', 'env -u HOME ssh h', 'sudo -u bd rm lib/a.js', 'if [[ 2 > 1 ]]; then rm lib/a.js; fi',
    'echo $(echo ")"; ssh h x)', 'cd /tmp; cd - ; rm lib/a.js', 'pushd /tmp; popd; rm lib/a.js', 'rm lib/$f',
    'awk -i inplace 1 lib/a.js', 'tar -xf /tmp/a.tar', 'tar xf /tmp/a.tar', 'tar -xf /tmp/a.tar -C lib', 'tar -cf a.tar lib', 'wget -O lib/a.js http://x', 'wget http://x/a']);
  free(['echo "$(git rev-parse HEAD)"', "echo '$(ssh h)'", '(cd /tmp && rm a)', '[[ 2 > 1 ]] && echo ja', 'if [[ a > b && c < d ]]; then ls; fi',
    '(( a > 1 )) && ls', 'echo $(( 3 > 2 ))', 'npm --silent ls', 'sort lib/a.js', 'curl -s http://localhost:3737/x', 'curl -o /tmp/a http://x',
    'cp -t /tmp lib/a.js', 'dd if=lib/a.js of=/tmp/a', 'command -v ssh', 'git diff --output=/tmp/x', 'ls lib | xargs grep x', 'ls lib | xargs -I{} cp {} /tmp/x',
    'pushd /tmp; echo x > a', 'awk 1 lib/a.js', 'tar -tf a.tar', 'tar -xf a.tar -C /tmp/x', 'wget -qO- http://x', 'rm "$D/a"', 'echo "a ) b"']);
});

test('verdrahtet: gilt für jeden Prüf-Agenten, nicht für die Sitzung', () => {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8'));
  const command = settings.hooks.PreToolUse.filter((e) => e.matcher === 'Bash').flatMap((e) => e.hooks)
    .map((h) => h.command).find((c) => c.includes('review-readonly-guard'));
  assert.ok(command, 'Hook fehlt in .claude/settings.json');
  const run = (agentType, toolInput) => spawnSync('sh', ['-c', command], {
    cwd: makeTmpDir('review-guard-'), env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT }, encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'Bash', cwd: ROOT, agent_type: agentType, tool_input: toolInput }),
  }).status;
  const push = { command: 'git push' };

  const files = fs.readdirSync(AGENTS).filter((f) => f.endsWith('-review.md'));
  assert.ok(files.length >= 2);
  for (const f of files) {
    const head = fs.readFileSync(path.join(AGENTS, f), 'utf8').split(/^---$/m)[1];
    assert.match(head, /^tools: Read, Bash$/m, f);
    const name = head.match(/^name: (\S+)$/m)[1]; // kommt als agent_type beim Hook an
    assert.equal(run(name, push), 2, f);
    assert.equal(run(name, { command: 'git diff' }), 0, f);
    assert.equal(run(name, {}), 2, `${f}: im Zweifel zu`);
  }
  assert.equal(run(undefined, push), 0, 'aufrufende Sitzung');
  assert.equal(run('general-purpose', push), 0, 'anderer Agent');
});
