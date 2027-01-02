#!/usr/bin/env node
// `npm run test:smoke`: die App-Suite (playwright.app.config.js) in parallelen
// Gruppen statt in einem Prozess. Die Config faehrt `workers: 1`, weil die Specs
// einer Gruppe einen Seed-Stand teilen — in einem Prozess liefen darum auch die
// Engines nacheinander, obwohl jede ihren eigenen Server samt DB hat.
//
// Jede Gruppe ist ein eigener Playwright-Prozess mit eigenem `SMOKE_SHARD`
// (→ eigene Ports, eigene Wegwerf-DB, eigener outputDir, siehe Config):
//   - Chromium in SMOKE_CHROMIUM_SHARDS Shards (Default 2, wie CI),
//   - Firefox als eine weitere Gruppe (traegt nur Smoke + Editor-Specs).
// Mit Spec-/Filter-Argumenten (`npm run test:smoke -- tests/e2e-app/x.spec.js`)
// laeuft Chromium ungeteilt — eine Handvoll Specs aufzuteilen spart nichts.
//
// Prozesse, Ausgabe und Zusammenfassung: scripts/pw-groups.js.

const { appGroups, runGroups } = require('./pw-groups');
const { claimShards } = require('./test-ports');

const extra = process.argv.slice(2);
const engines = (process.env.SMOKE_ENGINES || 'chromium,firefox').split(',');
const shards = extra.length ? 1 : Math.max(1, Number(process.env.SMOKE_CHROMIUM_SHARDS) || 2);
const args = ['--pass-with-no-tests'];

const first = claimShards(shards + 1);
const groups = [];
if (engines.includes('chromium')) {
  groups.push(...appGroups({ label: 'chromium', engine: 'chromium', count: shards, firstShard: first, args, specs: extra }));
}
if (engines.includes('firefox')) {
  groups.push(...appGroups({ label: 'firefox', engine: 'firefox', count: 1, firstShard: first + shards, args, specs: extra }));
}

runGroups(groups).then((ok) => process.exit(ok ? 0 : 1));
