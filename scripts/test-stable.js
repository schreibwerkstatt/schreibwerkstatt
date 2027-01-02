#!/usr/bin/env node
'use strict';
// Sonderpruefung eines stabilisierten Moduls:
//   node scripts/test-stable.js <lektorat|focus|komplett|offline>   (npm run test:<modul>)
//   node scripts/test-stable.js --status                    (npm run stable:status)
// Faehrt jede Schicht, die das Modul pinnt — Unit, Integration, Harness-E2E
// (Chromium, dazu WebKit fuer `*.webkit.spec.js`) und die App-Suite mit vollem
// CSS — und stempelt nach gruenem Lauf den Fingerabdruck des Modul-Stands.
// Umfang: scripts/stable-modules.js. Regel: docs/stabilisiert.md.
//
// Bricht bei der ersten roten Stufe ab. Hat sich der Modul-Stand waehrend des
// Laufs geaendert, wird nicht gestempelt. Ueber `npm run test:<modul>` laeuft sie auf
// einer Kopie (in-snapshot.js), die sich nicht aendert; der Stempel gilt deren Stand.

const { spawnSync } = require('node:child_process');
const { ROOT, MODULES, listModuleFiles, fingerprint, readStamp, writeStamp } = require('./stable-modules');
const { appGroups, firefoxSpecs, runGroups } = require('./pw-groups');
const { claimShards, portOf } = require('./test-ports');

// Billig vor teuer: Unit und Integration als Gate, danach alles, was einen
// Browser braucht, gleichzeitig (scripts/pw-groups.js).
function gates(tests) {
  const env = { ...process.env, DB_FSYNC: 'off' };
  return [['Unit', /^tests\/unit\//], ['Integration', /^tests\/integration\//]]
    .map(([name, re]) => ({ name, env, files: tests.filter((f) => re.test(f)) }))
    .filter((g) => g.files.length > 0);
}

/** Zahl der App-Gruppen je Engine: rund drei Specs je Gruppe, mehr bringt die laengste Spec nicht unter. */
function appPlan(name, tests) {
  const app = tests.filter((f) => f.startsWith('tests/e2e-app/'));
  const byEngine = { chromium: app, firefox: firefoxSpecs(app) };
  return MODULES[name].appEngines.split(',')
    .map((engine) => ({ engine, specs: byEngine[engine], count: Math.min(4, Math.ceil(byEngine[engine].length / 3)) }))
    .filter((e) => e.count > 0);
}

function browserGroups(tests, plan, { e2ePort, firstShard }) {
  const harness = tests.filter((f) => f.startsWith('tests/e2e/'));
  const groups = harness.length
    ? [{ name: 'E2E-Harness', args: ['test', '--reporter=list', ...harness], env: { E2E_PORT: String(e2ePort) } }]
    : [];
  let shard = firstShard;
  for (const { engine, specs, count } of plan) {
    groups.push(...appGroups({ label: `E2E-App ${engine}`, engine, count, firstShard: shard, specs, args: ['--pass-with-no-tests'] }));
    shard += count;
  }
  return groups;
}

async function run(name) {
  const tag = `[test:${name}]`;
  const before = fingerprint(name);
  const { code, tests } = listModuleFiles(name);
  const t0 = Date.now();
  console.log(`${tag} ${MODULES[name].title}: ${code.length} Code-Datei(en), ${tests.length} Test-Datei(en).`);
  const rot = (stage) => {
    console.error(`\n${tag} ROT in Stufe «${stage}». Ursache klaeren, nicht den Test anpassen (docs/stabilisiert.md).`);
    process.exit(1);
  };

  for (const g of gates(tests)) {
    console.log(`\n${tag} ${g.name} — ${g.files.length} Datei(en)`);
    const res = spawnSync('node', ['--test', '--test-concurrency=4', ...g.files], { cwd: ROOT, stdio: 'inherit', env: g.env });
    if (res.status !== 0) rot(g.name);
  }

  const plan = appPlan(name, tests);
  // Freie Nummern (test-ports.js): eine fuer den Harness, dann eine je App-Gruppe.
  const first = claimShards(1 + plan.reduce((n, e) => n + e.count, 0));
  const ports = { e2ePort: portOf(first), firstShard: first + 1 };
  const groups = browserGroups(tests, plan, ports);
  console.log(`\n${tag} Browser gleichzeitig: ${groups.map((g) => g.name).join(', ')} (E2E_PORT=${ports.e2ePort}, SMOKE_SHARD ab ${ports.firstShard})`);
  if (!await runGroups(groups, { t0 })) rot('Browser');

  const after = fingerprint(name);
  const secs = Math.round((Date.now() - t0) / 1000);
  if (after !== before) {
    console.error(`\n${tag} gruen nach ${secs} s, aber Modul-Dateien haben sich waehrend des Laufs geaendert — kein Stempel. Erneut laufen lassen.`);
    process.exit(1);
  }
  writeStamp(name, after);
  console.log(`\n${tag} gruen nach ${secs} s — Stand gestempelt.`);
  // Der Playwright-Platz (pw-slot) haelt sonst den Prozess offen.
  process.exit(0);
}

function status() {
  let dirty = 0;
  for (const name of Object.keys(MODULES)) {
    const stamp = readStamp(name);
    const fp = fingerprint(name);
    let line;
    if (!stamp) { line = 'nie gestempelt'; dirty++; }
    else if (stamp.fingerprint === fp) line = `unveraendert seit gruener Sonderpruefung (${stamp.at})`;
    else { line = `GEAENDERT seit letzter gruener Sonderpruefung (${stamp.at}) — npm run test:${name}`; dirty++; }
    console.log(`${MODULES[name].title.padEnd(16)} ${line}`);
  }
  process.exit(dirty ? 1 : 0);
}

const arg = process.argv[2];
if (arg === '--status') status();
else if (arg === '--list') {
  const name = process.argv[3];
  const { code, tests } = listModuleFiles(name);
  console.log(['# Code', ...code, '', '# Tests', ...tests].join('\n'));
} else if (MODULES[arg]) run(arg).catch((e) => { console.error(`[test:${arg}] ` + (e && e.message)); process.exit(1); });
else {
  console.error(`Aufruf: node scripts/test-stable.js <${Object.keys(MODULES).join('|')}> | --status | --list <modul>`);
  process.exit(2);
}
