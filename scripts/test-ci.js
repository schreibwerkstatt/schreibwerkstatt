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
// Bewusst NICHT wie CI: kein `CI=true` — die Configs nehmen lokal mehr E2E-
// Worker und weniger Retries. Der Client-Kompatibilitaets-Check (Netz zu GitHub)
// bleibt bei `npm run check:clients`.

const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PW = path.join(ROOT, 'node_modules', '.bin', 'playwright');
// Mindestens zwei: je einer fuer Bündel und Einzeldateien (scripts/app-spec-sets.js).
const SHARDS = Math.max(2, Number(process.env.TEST_CI_SHARDS) || 8);
const SINGLE_SHARDS = Math.max(1, Math.round(SHARDS / 4));
const BUNDLE_SHARDS = SHARDS - SINGLE_SHARDS;
// Eigener SMOKE_SHARD-Bereich (Default 10 → Ports ab 8786), damit ein parallel
// laufendes `npm run test:smoke` (8768–8773) weder Port noch DB teilt.
const BASE = Number(process.env.TEST_CI_SHARD_BASE) || 10;
const PLAYWRIGHT_ONLY = process.argv.includes('--playwright-only');
// In GitHub Actions jede Gruppe einklappbar; die Zusammenfassung bleibt draussen.
const GH = !!process.env.GITHUB_ACTIONS;
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 1000);

function run(cmd, args, { env = {}, buffer = false } = {}) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: buffer ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    if (buffer) {
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
    }
    child.on('close', (code) => resolve({ code, out }));
  });
}

async function gate(name, cmd, args, env) {
  process.stdout.write(`\n===== ${name} (${secs()}s) =====\n`);
  const { code } = await run(cmd, args, { env });
  if (code !== 0) {
    process.stdout.write(`\nROT: ${name} (exit ${code}) nach ${secs()}s\n`);
    process.exit(code || 1);
  }
}

const summary = (out) => out.split('\n')
  .filter((l) => /^\s+\d+ (passed|failed|flaky|skipped|did not run)/.test(l))
  .map((l) => l.trim()).join(', ');

async function main() {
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

  const appGroups = (label, set, count, offset, env = {}) => Array.from({ length: count }, (_, k) => ({
    name: `App-Specs ${label} ${k + 1}/${count}`,
    args: ['test', '--config=playwright.app.config.js', '--project=chromium', '--reporter=list',
      ...(count > 1 ? [`--shard=${k + 1}/${count}`] : [])],
    env: { SMOKE_ENGINES: 'chromium', APP_SPEC_SET: set, SMOKE_SHARD: String(BASE + offset + k + 1), ...env },
  }));
  const groups = [
    { name: 'E2E (Fixture-Harness)', args: ['test', '--reporter=list'] },
    ...appGroups('Bündel', 'buendel', BUNDLE_SHARDS, 0, { BUNDLE_DIR: bundleDir }),
    ...appGroups('Einzeldateien', 'einzel', SINGLE_SHARDS, BUNDLE_SHARDS),
  ];

  // Ein Platz im maschinenweiten Playwright-Deckel fuer alle Gruppen zusammen
  // (scripts/pw-slot.js); die Kinder erben PW_SLOT_HELD und warten nicht erneut.
  await require('./pw-slot.js')();
  process.env.PW_SLOT_HELD = '1';

  const results = await Promise.all(groups.map(async (g) => {
    const r = await run(PW, g.args, { env: g.env, buffer: true });
    const head = `${g.name} (exit ${r.code}, ${secs()}s)`;
    process.stdout.write(GH ? `::group::${head}\n${r.out}\n::endgroup::\n` : `\n===== ${head} =====\n${r.out}`);
    return { name: g.name, code: r.code, summary: summary(r.out) };
  }));

  process.stdout.write(`\n===== Zusammenfassung (${secs()}s) =====\n`);
  for (const r of results) {
    process.stdout.write(`${r.code === 0 ? 'ok  ' : 'ROT '} ${r.name}: ${r.summary || '—'}\n`);
    if (GH && r.code !== 0) process.stdout.write(`::error::${r.name} rot\n`);
  }
  process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
}

main();
