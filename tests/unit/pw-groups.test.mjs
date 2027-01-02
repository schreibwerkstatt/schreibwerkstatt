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
const { planShards, balance, parseLog } = require('../../scripts/app-spec-times.js');
const { appSpecSets } = require('../../scripts/app-spec-sets.js');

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

test('volle Suite: jede App-Spec läuft je Satz in genau einem Shard', () => {
  const sets = appSpecSets();
  for (const shards of [2, 8, 12]) {
    const plan = planShards(sets, shards);
    assert.equal(plan.buendel.length + plan.einzel.length, shards);
    for (const set of ['buendel', 'einzel']) {
      assert.deepEqual(plan[set].flatMap((b) => b.files).sort(), sets[set], `${set} bei ${shards} Shards`);
      // Ein leerer Shard fuehre ohne Dateifilter den ganzen Satz.
      for (const b of plan[set]) assert.ok(b.files.length > 0);
    }
  }
});

test('Shards nach Zeit: lange Dateien verteilt, unbekannte mit dem Median, gleicher Zuschnitt je Lauf', () => {
  const times = { a: 60, b: 50, c: 10, d: 5, e: 5 };
  const bins = balance(['a', 'b', 'c', 'd', 'e'], times, 2);
  assert.deepEqual(bins.map((b) => b.s), [65, 65]);
  assert.deepEqual(balance(['e', 'd', 'c', 'b', 'a'], times, 2), bins);
  assert.equal(balance(['neu'], times, 1)[0].s, 10);
});

test('mit split fährt jede Gruppe ihre eigenen Dateien, ohne --shard', () => {
  const groups = appGroups({ label: 'x', engine: 'chromium', split: [['a.spec.js'], ['b.spec.js', 'c.spec.js']], firstShard: 1 });
  assert.equal(groups.length, 2);
  assert.ok(!groups.some((g) => g.args.some((a) => a.startsWith('--shard'))));
  assert.deepEqual(groups[1].args.slice(-2), ['b.spec.js', 'c.spec.js']);
});

test('Zeiten aus dem CI-Log: Summe je Datei, über beide Sätze gemittelt, ohne Wiederholungen', () => {
  const line = (f, t, retry = '') => `Tests\tStep\t2027-01-02T08:27:22.4Z   ✓  1 [chromium] › tests/e2e-app/${f}:19:1 › Titel (mit Klammer) ${retry}(${t})`;
  assert.deepEqual(parseLog(['Running 3 tests using 1 worker', line('smoke.spec.js', '1.0m'), line('a.spec.js', '500ms'),
    line('a.spec.js', '9.0s', '(retry #1) '), line('a.spec.js', '1.5s'),
    'Running 1 test using 1 worker', line('smoke.spec.js', '20.0s')].join('\n')),
  { 'a.spec.js': 2, 'smoke.spec.js': 40 });
});
