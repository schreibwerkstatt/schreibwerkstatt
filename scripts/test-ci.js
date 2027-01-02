#!/usr/bin/env node
// `npm run test:ci`: der Test-Job aus .github/workflows/deploy.yml lokal, in
// derselben Aufteilung — schneller als `npm test`, weil die Playwright-Suiten
// gleichzeitig statt nacheinander laufen und Firefox wegfaellt (CI: nur Chromium).
//
// Ablauf (billig vor teuer, Abbruch beim ersten roten Gate):
//   1. Import-Gate, Prompt-Config, Boot-Smoke
//   2. Unit, Integration
//   3. gleichzeitig: E2E-Harness (Port E2E_PORT, Default 8765), App-Specs Chromium in
//      TEST_CI_SHARDS Shards (Default 10, wie auf der CI-VM: gleicher Zuschnitt, gleiche Vorgaenger;
//      SMOKE_SHARD ab TEST_CI_SHARD_BASE, lokal reserviert). Die
//      meisten Shards fahren gegen das Prod-Bündel (tests/.tmp/bundle, frisch gebaut),
//      der Rest gegen die Einzeldateien: welche Spec wohin, scripts/app-spec-sets.js.
//      Why: ein Test gegen das Bündel braucht die halbe CPU (3,8 statt 8,1 CPU-s,
//      gemessen auf der CI-VM), und Prod liefert genau diese Fassung aus.
//
// `--playwright-only` faehrt nur Schritt 3. So startet CI die Playwright-Phase:
// im Hintergrund, waehrend die Gates laufen (deploy.yml) — eine Aufteilung der
// Shards, ein Ort fuer lokal und CI.
//
// `--release` (`npm run test:release`): der lokale Teil eines Releases. Gates, Unit
// und Integration wie oben; im Browser nur (scripts/release-plan.js) die
// Firefox-Specs der stabilisierten Module, das Fixture-Harness, der Karten-Rundgang,
// die seit dem letzten Tag geaenderten Specs und jede Spec eines seit seinem Stempel
// geaenderten stabilisierten Moduls.
// Die volle Chromium-Suite faehrt CI nach dem Push; getaggt wird erst, wenn sie
// gruen ist (scripts/ci-wait.js, .claude/commands/release.md). Gestempelt wird nur
// ein Modul, dessen Specs dieser Lauf alle enthielt und dessen Dateien gleich blieben.
//
// Bewusst NICHT wie CI: kein `CI=true` — die Configs nehmen lokal mehr E2E-
// Worker und weniger Retries. Der Client-Kompatibilitaets-Check (Netz zu GitHub)
// bleibt bei `npm run check:clients`.

const { spawn } = require('child_process');
const path = require('path');
const { appGroups, runGroups, stableFirefoxSpecs } = require('./pw-groups');
const { fingerprints, stampUnchanged } = require('./stable-modules');
const { currentReleasePlan } = require('./release-plan');

const ROOT = path.join(__dirname, '..');
// Mindestens zwei: je einer fuer Bündel und Einzeldateien (scripts/app-spec-sets.js).
const SHARDS = Math.max(2, Number(process.env.TEST_CI_SHARDS) || 10);
// Nach gemessener Testzeit: der Einzeldatei-Satz braucht rund ein Achtel (CI, 01.01.2027:
// mit zwei von acht waren seine Shards nach 4–6 min fertig, die des Bündels nach 10).
const SINGLE_SHARDS = Math.max(1, Math.round(SHARDS / 8));
const BUNDLE_SHARDS = SHARDS - SINGLE_SHARDS;
// Erster SMOKE_SHARD minus eins. Lokal reserviert (test-ports.js), damit Laeufe
// mehrerer Sitzungen weder Port noch DB teilen; Umfang: App-Shards, zwei fuer
// Firefox (--release), je einer fuer Boot-Smoke und Fixture-Harness.
let BASE = Number(process.env.TEST_CI_SHARD_BASE) || 10;
function claimPorts() {
  if (process.env.CI || process.env.TEST_CI_SHARD_BASE) return;
  const { claimShards, portOf } = require('./test-ports');
  const first = claimShards(SHARDS + 4);
  BASE = first - 1;
  process.env.BOOT_SMOKE_PORT ||= String(portOf(first + SHARDS + 2));
  process.env.E2E_PORT ||= String(portOf(first + SHARDS + 3));
}
// Summe der App-Spec-Testzeit ueber alle Shards, ab der die volle Suite warnt (nie
// rot, scripts/pw-times.js). 55 min = Stand vor der geteilten App (_helpers/warm-app.js);
// sinkt die gemessene Zeit in CI, diesen Wert nachziehen.
const APP_TIME_BUDGET_MIN = 55;
// Ohne die Gates (Unit, Integration) ist ein Modul nicht geprueft: kein Stempel.
function parseFlags(argv) {
  const playwrightOnly = argv.includes('--playwright-only');
  const release = argv.includes('--release');
  return { playwrightOnly, release, stamp: release && !playwrightOnly };
}
const { playwrightOnly: PLAYWRIGHT_ONLY, release: RELEASE, stamp: STAMP } = parseFlags(process.argv);
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 1000);

function run(cmd, args, env = {}) {
  return new Promise((resolve) => {
    spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit' })
      .on('close', (code) => resolve(code));
  });
}

async function gate(name, cmd, args, env) {
  process.stdout.write(`\n===== ${name} (${secs()}s) =====\n`);
  const code = await run(cmd, args, env);
  if (code !== 0) {
    process.stdout.write(`\nROT: ${name} (exit ${code}) nach ${secs()}s\n`);
    process.exit(code || 1);
  }
}

const app = (label, set, count, offset, env = {}, extra = {}) => appGroups({
  label: `App-Specs ${label}`, engine: 'chromium', count, firstShard: BASE + offset + 1,
  env: { APP_SPEC_SET: set, ...env }, ...extra,
});

function fullGroups(bundleDir) {
  const plan = require('./app-spec-times').planShards(require('./app-spec-sets').appSpecSets(), SHARDS);
  const split = (bins) => ({ split: bins.map((b) => b.files.map((f) => `tests/e2e-app/${f}`)) });
  const bn = plan.buendel.length;
  return {
    text: `E2E + ${SHARDS} App-Shards (${bn} Bündel, ${SHARDS - bn} Einzeldateien)`,
    groups: [
      { name: 'E2E (Fixture-Harness)', args: ['test', '--reporter=list'] },
      ...app('Bündel', 'buendel', bn, 0, { BUNDLE_DIR: bundleDir }, split(plan.buendel)),
      ...app('Einzeldateien', 'einzel', SHARDS - bn, bn, {}, split(plan.einzel)),
    ],
  };
}

function releaseGroups(bundleDir) {
  const plan = currentReleasePlan();
  // Rund vier Specs je Gruppe; die Saetze filtern dieselbe Liste ueber testMatch.
  const shards = (n, max) => Math.max(1, Math.min(max, Math.ceil(n / 4)));
  const { buendel, einzel } = require('./app-spec-sets').appSpecSets();
  const inSet = (set) => plan.app.filter((f) => set.includes(path.posix.basename(f)));
  const b = inSet(buendel);
  const e = inSet(einzel);
  const bn = shards(b.length, BUNDLE_SHARDS);
  const en = shards(e.length, SINGLE_SHARDS);
  return {
    text: `Harness und ${plan.app.length} App-Specs (geaendert seit ${plan.tag}), Firefox (stabilisierte Module); volle Suite: CI`,
    modules: plan.modules,
    groups: [
      { name: 'E2E (Fixture-Harness)', args: ['test', '--reporter=list'] },
      ...app('Bündel', 'buendel', bn, 0, { BUNDLE_DIR: bundleDir }, { specs: b, args: ['--pass-with-no-tests'] }),
      ...app('Einzeldateien', 'einzel', en, bn, {}, { specs: e, args: ['--pass-with-no-tests'] }),
      ...appGroups({
        label: 'Firefox (stabilisierte Module)', engine: 'firefox', count: 2,
        firstShard: BASE + SHARDS + 1, specs: stableFirefoxSpecs(),
      }),
    ],
  };
}

async function main() {
  claimPorts();
  const before = STAMP ? fingerprints() : null;
  if (!PLAYWRIGHT_ONLY) {
    await gate('Import-Gate', 'npm', ['run', '--silent', 'test:imports']);
    await gate('Prompt-Config', 'node', ['scripts/validate-prompt-config.js']);
    await gate('Boot-Smoke', 'node', ['scripts/boot-smoke.js']);
    await gate('Unit', 'npm', ['run', '--silent', 'test:unit']);
    await gate('Integration', 'npm', ['run', '--silent', 'test:integration']);
  }

  const bundleDir = 'tests/.tmp/bundle';
  await gate('Bündel bauen', 'node', ['scripts/build-bundle.js', '--out', bundleDir]);

  const { groups, modules = [], text } = RELEASE ? releaseGroups(bundleDir) : fullGroups(bundleDir);
  process.stdout.write(`\n===== Playwright parallel: ${text} (${secs()}s) =====\n`);

  const ok = await runGroups(groups, { t0, budgetMin: RELEASE ? 0 : APP_TIME_BUDGET_MIN });
  if (ok && STAMP) stampUnchanged(before, modules);
  process.exit(ok ? 0 : 1);
}

if (require.main === module) main();

module.exports = { parseFlags };
