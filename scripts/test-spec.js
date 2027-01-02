#!/usr/bin/env node
'use strict';
// Einzelne Browser-Specs fahren, ohne an Config, Ports oder parallele Sitzungen zu denken:
//   npm run test:spec -- <spec> …                  Chromium
//   npm run test:spec -- --firefox <spec> …        dazu Firefox (App-Specs mit Gecko-Satz)
//   npm run test:spec -- <spec> -g "Titel" --repeat-each=5
// <spec>: Pfad oder Namensteil (`aside-pair`, `tests/e2e-app/motiv.spec.js`). Ob Harness
// (tests/e2e/) oder echte App (tests/e2e-app/), entscheidet der Fundort. Alles ab dem
// ersten `-` je Schalter geht an Playwright. Laeuft ueber in-snapshot.js auf einer Kopie.

const fs = require('node:fs');
const path = require('node:path');
const { appGroups, firefoxSpecs, runGroups } = require('./pw-groups');
const { claimShards, portOf } = require('./test-ports');

const ROOT = path.resolve(__dirname, '..');
// Playwright-Schalter, deren Wert als eigenes Argument folgt.
const WITH_VALUE = new Set(['-g', '--grep', '--grep-invert', '-gv', '--trace', '--repeat-each', '--retries', '--workers', '-j', '--timeout', '--max-failures', '--global-timeout']);

function parseArgs(argv) {
  const out = { names: [], flags: [], firefox: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--firefox') out.firefox = true;
    else if (WITH_VALUE.has(a)) out.flags.push(a, argv[++i]);
    else if (a.startsWith('-')) out.flags.push(a);
    else out.names.push(a);
  }
  return out;
}

const allSpecs = (root = ROOT) => ['tests/e2e', 'tests/e2e-app'].flatMap((d) => fs.readdirSync(path.join(root, d))
  .filter((f) => f.endsWith('.spec.js')).map((f) => `${d}/${f}`));

/** Specs je Name; ein exakter Dateiname schlaegt Namensteile. Wirft bei einem Namen ohne Treffer. */
function resolveSpecs(names, all) {
  const out = new Set();
  for (const n of names) {
    const want = n.replace(/^.*?(?=tests\/e2e)/, '').replace(/:\d+(:\d+)?$/, '');
    const exact = all.filter((f) => f === want || path.posix.basename(f) === want || path.posix.basename(f, '.spec.js') === want);
    const hits = exact.length ? exact : all.filter((f) => f.includes(want));
    if (!hits.length) throw new Error(`keine Spec passt auf «${n}»`);
    const line = n.match(/:\d+(:\d+)?$/)?.[0] || '';
    hits.forEach((f) => out.add(f + line));
  }
  return [...out];
}

function groupsFor({ names, flags, firefox }, all, first) {
  const specs = resolveSpecs(names, all);
  const harness = specs.filter((f) => f.startsWith('tests/e2e/'));
  const app = specs.filter((f) => f.startsWith('tests/e2e-app/'));
  const args = ['--pass-with-no-tests', ...flags];
  const groups = [];
  if (harness.length) groups.push({ name: 'Harness', args: ['test', '--reporter=list', ...args, ...harness], env: { E2E_PORT: String(portOf(first)) } });
  if (app.length) groups.push(...appGroups({ label: 'App Chromium', engine: 'chromium', count: 1, firstShard: first + 1, args, specs: app }));
  const gecko = firefox ? firefoxSpecs(app.map((f) => f.replace(/:\d+(:\d+)?$/, ''))) : [];
  if (gecko.length) groups.push(...appGroups({ label: 'App Firefox', engine: 'firefox', count: 1, firstShard: first + 2, args, specs: gecko }));
  return groups;
}

module.exports = { parseArgs, resolveSpecs, groupsFor };

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.names.length) { console.error('Aufruf: npm run test:spec -- [--firefox] <spec> … [Playwright-Schalter]'); process.exit(2); }
  let groups;
  try { groups = groupsFor(opts, allSpecs(), claimShards(3)); } catch (e) { console.error(`[test:spec] ${e.message}`); process.exit(2); }
  runGroups(groups).then((ok) => process.exit(ok ? 0 : 1));
}
