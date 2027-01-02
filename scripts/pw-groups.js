'use strict';
// Mehrere Playwright-Prozesse gleichzeitig — ein Kern fuer scripts/test-ci.js,
// scripts/smoke-parallel.js und scripts/test-stable.js.
//
// Die App-Config (playwright.app.config.js) faehrt `workers: 1`, weil die Specs
// eines Laufs einen Seed-Stand teilen. Parallel wird es darum ueber Prozesse:
// jede Gruppe bekommt ihren eigenen `SMOKE_SHARD` (→ eigene Ports, eigene
// Wegwerf-DB, eigener outputDir). Die Ausgabe wird je Gruppe gepuffert und am
// Stueck geschrieben, damit die Reports nicht ineinanderlaufen.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MODULES, listModuleFiles } = require('./stable-modules');

const { collectTimes, timeReport } = require('./pw-times');

const ROOT = path.join(__dirname, '..');
const PW = path.join(ROOT, 'node_modules', '.bin', 'playwright');
// In GitHub Actions jede Gruppe einklappbar; die Zusammenfassung bleibt draussen.
const GH = !!process.env.GITHUB_ACTIONS;

/**
 * App-Specs einer Engine in `count` Gruppen; `firstShard` = erster SMOKE_SHARD.
 * Ohne `split` teilt Playwright (`--shard`, nach Testzahl); mit `split` faehrt Gruppe k
 * genau die Dateien `split[k]` (scripts/app-spec-times.js, nach gemessener Zeit).
 */
function appGroups({ label, engine, split = null, count = split?.length, firstShard, specs = [], args = [], env = {} }) {
  return Array.from({ length: count }, (_, k) => ({
    name: count > 1 ? `${label} ${k + 1}/${count}` : label,
    args: ['test', '--config=playwright.app.config.js', `--project=${engine}`, '--reporter=list',
      ...(count > 1 && !split ? [`--shard=${k + 1}/${count}`] : []), ...args, ...(split ? split[k] : specs)],
    env: { SMOKE_ENGINES: engine, SMOKE_SHARD: String(firstShard + k), ...env },
  }));
}

/** Die Specs aus `files`, die das Firefox-Projekt der App-Config ueberhaupt faehrt. */
function firefoxSpecs(files) {
  const { FIREFOX_MATCH } = require('./app-spec-sets');
  const res = FIREFOX_MATCH.map((g) => new RegExp(
    `^${g.replace(/^\*\*\//, '').replace(/[.]/g, '\\.').replace(/\*/g, '.*')}$`));
  return files.filter((f) => res.some((re) => re.test(path.posix.basename(f))));
}

/** App-Specs der stabilisierten Module, die ihre Sonderpruefung auch in Gecko faehrt. */
function stableFirefoxSpecs() {
  const out = new Set();
  for (const [name, mod] of Object.entries(MODULES)) {
    if (!mod.appEngines.split(',').includes('firefox')) continue;
    for (const f of firefoxSpecs(listModuleFiles(name).tests)) if (f.startsWith('tests/e2e-app/')) out.add(f);
  }
  return [...out].sort();
}

const summarize = (out) => out.split('\n')
  .filter((l) => /^\s+\d+ (passed|failed|flaky|skipped|did not run)/.test(l))
  .map((l) => l.trim()).join(', ');

function runGroup(g, secs) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(PW, g.args, {
      cwd: ROOT, env: { ...process.env, ...g.env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => { out += String(e); resolve({ name: g.name, code: 1, summary: String(e) }); });
    child.on('close', (code) => {
      const head = `${g.name} (exit ${code}, ${secs()}s)`;
      process.stdout.write(GH ? `::group::${head}\n${out}\n::endgroup::\n` : `\n===== ${head} =====\n${out}`);
      resolve({ name: g.name, code, summary: summarize(out) });
    });
  });
}

/** Haengt den Zeit-Reporter an jede Gruppe. */
const withTimes = (groups, dir) => groups.map((g) => ({
  ...g,
  args: g.args.map((a) => (a === '--reporter=list' ? `--reporter=list,${path.join(__dirname, 'pw-times.js')}` : a)),
  env: { ...g.env, PW_TIMES_DIR: dir },
}));

/**
 * Faehrt alle Gruppen gleichzeitig, schreibt die Zusammenfassung, liefert true bei Gruen.
 * Mit `budgetMin` dazu die Testzeit der App-Specs samt teuersten Dateien (scripts/pw-times.js).
 */
async function runGroups(groups, { t0 = Date.now(), budgetMin = 0 } = {}) {
  const secs = () => Math.round((Date.now() - t0) / 1000);
  // Ein Platz im maschinenweiten Playwright-Deckel fuer alle Gruppen zusammen
  // (scripts/pw-slot.js); die Kinder erben PW_SLOT_HELD und warten nicht erneut.
  await require('./pw-slot.js')();
  process.env.PW_SLOT_HELD = '1';
  const timesDir = budgetMin ? fs.mkdtempSync(path.join(os.tmpdir(), 'pw-times-')) : null;
  const results = await Promise.all((timesDir ? withTimes(groups, timesDir) : groups).map((g) => runGroup(g, secs)));
  process.stdout.write(`\n===== Zusammenfassung (${secs()}s) =====\n`);
  for (const r of results) {
    process.stdout.write(`${r.code === 0 ? 'ok  ' : 'ROT '} ${r.name}: ${r.summary || '—'}\n`);
    if (GH && r.code !== 0) process.stdout.write(`::error::${r.name} rot\n`);
  }
  if (timesDir) {
    // Reine Anzeige: ein Fehler hier darf den Lauf nicht rot machen.
    try {
      process.stdout.write(`\n${timeReport(collectTimes(timesDir), budgetMin, { gh: GH }).join('\n')}\n`);
    } catch (e) { process.stdout.write(`Testzeit nicht auswertbar: ${e.message}\n`); }
    fs.rmSync(timesDir, { recursive: true, force: true });
  }
  return results.every((r) => r.code === 0);
}

module.exports = { appGroups, firefoxSpecs, stableFirefoxSpecs, summarize, runGroups };
