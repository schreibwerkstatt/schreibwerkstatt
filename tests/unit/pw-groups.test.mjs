// Gruppen-Aufteilung der App-Specs (scripts/pw-groups.js) fuer die
// Sonderpruefungen und den Release-Lauf: jede Spec laeuft in jeder Engine ihres
// Moduls genau in einer Gruppe, und keine zwei Gruppen teilen Port oder DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { appGroups, firefoxSpecs, stableFirefoxSpecs, summarize } = require('../../scripts/pw-groups.js');
const { MODULES, listModuleFiles } = require('../../scripts/stable-modules.js');

const appTests = (name) => listModuleFiles(name).tests.filter((f) => f.startsWith('tests/e2e-app/'));

test('Gruppen: eigener SMOKE_SHARD je Gruppe, Shards vollständig, nur die eigene Engine', () => {
  const groups = [
    ...appGroups({ label: 'c', engine: 'chromium', count: 3, firstShard: 50, specs: ['a.spec.js'] }),
    ...appGroups({ label: 'f', engine: 'firefox', count: 2, firstShard: 53, specs: ['a.spec.js'] }),
  ];
  assert.deepEqual(groups.map((g) => g.env.SMOKE_SHARD), ['50', '51', '52', '53', '54']);
  assert.deepEqual(groups.map((g) => g.args.find((a) => a.startsWith('--shard='))),
    ['--shard=1/3', '--shard=2/3', '--shard=3/3', '--shard=1/2', '--shard=2/2']);
  for (const g of groups) {
    assert.ok(g.args.includes(`--project=${g.env.SMOKE_ENGINES}`));
    assert.equal(g.args.at(-1), 'a.spec.js');
  }
});

test('eine einzelne Gruppe läuft ungeteilt', () => {
  const [g] = appGroups({ label: 'x', engine: 'chromium', count: 1, firstShard: 1 });
  assert.ok(!g.args.some((a) => a.startsWith('--shard')));
});

test('firefoxSpecs folgt dem testMatch der Playwright-Config', () => {
  assert.deepEqual(
    firefoxSpecs(['tests/e2e-app/focus-editor-app.spec.js', 'tests/e2e-app/notebook-undo.spec.js', 'tests/e2e-app/motiv.spec.js']),
    ['tests/e2e-app/focus-editor-app.spec.js', 'tests/e2e-app/notebook-undo.spec.js'],
  );
});

test('Release-Lauf deckt jede Firefox-Spec der stabilisierten Module', () => {
  const got = stableFirefoxSpecs();
  assert.ok(got.length > 0);
  assert.equal(new Set(got).size, got.length);
  for (const [name, mod] of Object.entries(MODULES)) {
    if (!mod.appEngines.includes('firefox')) continue;
    for (const f of firefoxSpecs(appTests(name))) assert.ok(got.includes(f), `${name}: ${path.basename(f)}`);
  }
});

test('Zusammenfassung zieht nur die Ergebniszeilen', () => {
  assert.equal(summarize('foo\n  1 flaky\n    x.spec.js\n  12 passed (3.0m)\n'), '1 flaky, 12 passed (3.0m)');
});
