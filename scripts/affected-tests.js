#!/usr/bin/env node
'use strict';
// Betroffene Tests finden und fahren:
//   npm run test:affected                    geaenderte Dateien laut git
//   npm run test:affected -- <datei> …       nur diese Dateien
//   npm run test:affected -- --list [datei]  nur auflisten
// Folgt den statischen Importen rueckwaerts (bis MAX_DEPTH Ebenen) und nimmt
// Tests dazu, die eine Datei per Pfad nennen (Harness, Quelltext-Gates). Unit und
// Integration laufen, Browser-Specs werden nur genannt (npm run test:spec). Schnelle Rueckmeldung waehrend der Arbeit, KEIN Ersatz fuer die volle
// Suite: Gates, die ganze Ordner scannen, nennen ihre Dateien nicht.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, toRel, dirtyFiles } = require('./hooks/_touched');

// Tiefer haengt ueber db/connection & Co. fast jeder Test an jeder Datei.
const MAX_DEPTH = 2;
const MAX_RUN = 60;
const SOURCE_DIRS = ['lib', 'db', 'routes', 'public/js', 'scripts', 'tests'];
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire(?:\.resolve)?\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

const isUnit = (f) => /^tests\/(?:unit|integration)\/.+\.test\.m?js$/.test(f);
const isBrowser = (f) => /^tests\/e2e(?:-app)?\/.+\.spec\.js$/.test(f);

function walk(dir, root, out) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'vendor' || e.name.startsWith('.')) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, root, out);
    else if (/\.(?:js|mjs|cjs)$/.test(e.name)) out.push(rel);
  }
  return out;
}

function resolveImport(from, spec, known) {
  const base = path.posix.join(path.posix.dirname(from), spec.replace(/[?#].*$/, ''));
  return [base, `${base}.js`, `${base}.mjs`, `${base}/index.js`].find((c) => known.has(c)) || null;
}

/** Test-Dateien, sortiert nach Naehe zu den geaenderten Dateien. */
function affectedTests(changed, root = ROOT) {
  const files = SOURCE_DIRS.filter((d) => fs.existsSync(path.join(root, d))).flatMap((d) => walk(d, root, []));
  for (const f of ['server.js', 'logger.js']) if (fs.existsSync(path.join(root, f))) files.push(f);
  const known = new Set(files);
  const importers = new Map();
  const text = new Map();
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    if (isUnit(f) || isBrowser(f)) text.set(f, src);
    for (const m of src.matchAll(IMPORT_RE)) {
      const target = resolveImport(f, m[1], known);
      if (!target) continue;
      if (!importers.has(target)) importers.set(target, new Set());
      importers.get(target).add(f);
    }
  }
  const depth = new Map(changed.map((f) => [f, 0]));
  let level = changed;
  for (let d = 1; d <= MAX_DEPTH; d++) {
    const next = [];
    for (const f of level) for (const i of importers.get(f) || []) if (!depth.has(i)) { depth.set(i, d); next.push(i); }
    level = next;
  }
  // Nennung per Pfad: die letzten zwei Segmente, damit `index.js` nicht alles trifft.
  const tails = changed.map((f) => f.split('/').slice(-2).join('/'));
  for (const [t, src] of text) {
    if ((depth.get(t) ?? 9) > 1 && tails.some((s) => src.includes(s))) depth.set(t, 1);
  }
  const hits = [...depth.keys()].filter((f) => known.has(f)).sort((a, b) => depth.get(a) - depth.get(b) || a.localeCompare(b));
  return { run: hits.filter(isUnit), browser: hits.filter(isBrowser) };
}

module.exports = { affectedTests };

if (require.main === module) {
  const args = process.argv.slice(2);
  const listOnly = args.includes('--list');
  const named = args.filter((a) => !a.startsWith('--')).map((a) => toRel(a)).filter(Boolean);
  const changed = named.length ? named : dirtyFiles();
  if (!changed.length) { console.log('[affected] keine geaenderten Dateien.'); process.exit(0); }

  const { run, browser } = affectedTests(changed);
  const picked = run.slice(0, MAX_RUN);
  console.log(`[affected] ${changed.length} Datei(en) → ${run.length} Unit-/Integrationstest(s), ${browser.length} Browser-Spec(s).`);
  if (run.length > picked.length) {
    console.log(`[affected] Es laufen nur die ${MAX_RUN} naechstliegenden — ${run.length - MAX_RUN} NICHT gefahren (Dateien einzeln angeben oder volle Suite).`);
  }
  if (browser.length) console.log('[affected] Browser-Specs (nicht gefahren, `npm run test:spec -- <spec> …`):\n  ' + browser.join('\n  '));
  if (listOnly) { console.log(run.join('\n')); process.exit(0); }
  if (!picked.length) process.exit(0);
  const res = spawnSync(process.execPath, ['--test', '--test-concurrency=4', '--test-reporter=dot', ...picked], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, DB_FSYNC: 'off' },
  });
  process.exit(res.status ?? 1);
}
