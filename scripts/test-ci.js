#!/usr/bin/env node
// `npm run test:ci`: der Test-Job aus .github/workflows/deploy.yml lokal, in
// derselben Aufteilung — schneller als `npm test`, weil die Playwright-Suiten
// gleichzeitig statt nacheinander laufen und Firefox wegfaellt (CI: nur Chromium).
//
// Ablauf (billig vor teuer, Abbruch beim ersten roten Gate):
//   1. Import-Gate, Prompt-Config, Boot-Smoke
//   2. Unit, Integration
//   3. gleichzeitig: E2E-Harness (Port E2E_PORT, Default 8765), App-Specs Chromium in
//      TEST_CI_SHARDS Shards (Default 8, wie auf der CI-VM: gleicher Zuschnitt, gleiche Vorgaenger;
//      SMOKE_SHARD ab TEST_CI_SHARD_BASE → Ports 8788/8790/…). Rund drei Viertel
//      der Shards fahren gegen das Prod-Bündel (tests/.tmp/bundle, frisch gebaut),
//      der Rest gegen die Einzeldateien: welche Spec wohin, scripts/app-spec-sets.js.
//      Why: ein Test gegen das Bündel braucht die halbe CPU (3,8 statt 8,1 CPU-s,
//      gemessen auf der CI-VM), und Prod liefert genau diese Fassung aus.
//
// `--playwright-only` faehrt nur Schritt 3. So startet CI die Playwright-Phase:
// im Hintergrund, waehrend die Gates laufen (deploy.yml) — eine Aufteilung der
// Shards, ein Ort fuer lokal und CI.
//
// `--stable` (`npm run test:release`): zusaetzlich die Firefox-Specs der
// stabilisierten Module, gleichzeitig mit dem Rest. Damit deckt ein gruener Lauf
// alles, was `test:focus`/`test:lektorat`/`test:komplett`/`test:offline` einzeln
// fahren, und stempelt jedes Modul, dessen Dateien sich waehrenddessen nicht
// geaendert haben (npm run stable:status).
//
// Bewusst NICHT wie CI: kein `CI=true` — die Configs nehmen lokal mehr E2E-
// Worker und weniger Retries. Der Client-Kompatibilitaets-Check (Netz zu GitHub)
// bleibt bei `npm run check:clients`.

const { spawn } = require('child_process');
const path = require('path');
const { appGroups, runGroups, stableFirefoxSpecs } = require('./pw-groups');
const { fingerprints, stampUnchanged } = require('./stable-modules');

const ROOT = path.join(__dirname, '..');
// Mindestens zwei: je einer fuer Bündel und Einzeldateien (scripts/app-spec-sets.js).
const SHARDS = Math.max(2, Number(process.env.TEST_CI_SHARDS) || 8);
const SINGLE_SHARDS = Math.max(1, Math.round(SHARDS / 4));
const BUNDLE_SHARDS = SHARDS - SINGLE_SHARDS;
// Eigener SMOKE_SHARD-Bereich (Default 10 → Ports ab 8786), damit ein parallel
// laufendes `npm run test:smoke` (8768–8773) weder Port noch DB teilt.
const BASE = Number(process.env.TEST_CI_SHARD_BASE) || 10;
// Ohne die Gates (Unit, Integration) ist ein Modul nicht geprueft: kein Stempel.
function parseFlags(argv) {
  const playwrightOnly = argv.includes('--playwright-only');
  const stable = argv.includes('--stable');
  return { playwrightOnly, stable, stamp: stable && !playwrightOnly };
}
const { playwrightOnly: PLAYWRIGHT_ONLY, stable: STABLE, stamp: STAMP } = parseFlags(process.argv);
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

async function main() {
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

  process.stdout.write(`\n===== Playwright parallel: E2E + ${SHARDS} App-Shards (${BUNDLE_SHARDS} Bündel, ${SINGLE_SHARDS} Einzeldateien) (${secs()}s) =====\n`);

  const app = (label, set, count, offset, env = {}) => appGroups({
    label: `App-Specs ${label}`, engine: 'chromium', count, firstShard: BASE + offset + 1,
    env: { APP_SPEC_SET: set, ...env },
  });
  const groups = [
    { name: 'E2E (Fixture-Harness)', args: ['test', '--reporter=list'] },
    ...app('Bündel', 'buendel', BUNDLE_SHARDS, 0, { BUNDLE_DIR: bundleDir }),
    ...app('Einzeldateien', 'einzel', SINGLE_SHARDS, BUNDLE_SHARDS),
    ...(STABLE ? appGroups({
      label: 'Firefox (stabilisierte Module)', engine: 'firefox', count: 2,
      firstShard: BASE + SHARDS + 1, specs: stableFirefoxSpecs(),
    }) : []),
  ];

  const ok = await runGroups(groups, { t0 });
  if (ok && STAMP) stampUnchanged(before);
  process.exit(ok ? 0 : 1);
}

if (require.main === module) main();

module.exports = { parseFlags };
