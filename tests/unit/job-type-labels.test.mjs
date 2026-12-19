// Drift guard fuer die Job-Typ-Labels (public/js/job-type-labels.js).
//
// Eine Tabelle beschriftet jeden Job-Typ ueberall: Job-Statistik («Meine
// Statistik», Server liefert `typeLabel`), Admin-Nutzung und den Kostenblock
// «Eigener KI-Zugang». Alle uebersetzen OHNE Parameter-Map. Daraus folgen
// Invarianten, die nur in der UI sichtbar brechen:
//   1. Fehlt der Key in de.json/en.json, rendert `tRaw` den Key selbst
//      ("job.label.lexiconScan") statt eines Labels.
//   2. Enthaelt der Key einen Platzhalter ("Word-Export ({profile})"), steht der
//      Platzhalter woertlich in der Tabelle — parametrisierte Job-Labels
//      brauchen hier einen eigenen platzhalterfreien Typ-Key.
//   3. Keine zweite Label-Familie daneben: eine parallele Key-Liste fuer die
//      Admin-Auswertung kannte zuletzt 40 Typen nicht (Exposé, Rückblick,
//      Inhaltsangaben … erschienen mit roher Typ-ID).
//
// Ausserdem: jeder Job-Typ, der in `job_runs` landet, braucht einen Eintrag in
// JOB_TYPE_LABELS oder in STATS_EXCLUDED_TYPES — sonst zeigt die Tabelle die
// rohe Typ-ID (siehe routes/jobs/CLAUDE.md "Neuen KI-Job anlegen" → Stats-Label).

import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const require = createRequire(import.meta.url);

const { JOB_TYPE_LABELS, STATS_EXCLUDED_TYPES } = require(join(ROOT, 'routes/jobs/shared/jobs.js'));
const { CHAT_JOB_KIND } = require(join(ROOT, 'lib/usage-sources.js'));
const { CHAT_KIND_LABELS, usageTypeLabelKey } = await import(join(ROOT, 'public/js/job-type-labels.js'));
const ALL_LABELS = { ...JOB_TYPE_LABELS, ...CHAT_KIND_LABELS };
const de = JSON.parse(readFileSync(join(ROOT, 'public/js/i18n/de.json'), 'utf8'));
const en = JSON.parse(readFileSync(join(ROOT, 'public/js/i18n/en.json'), 'utf8'));

test('every JOB_TYPE_LABELS/CHAT_KIND_LABELS key is defined in de.json and en.json', () => {
  const missing = [];
  for (const [type, key] of Object.entries(ALL_LABELS)) {
    if (de[key] === undefined) missing.push(`${type} → ${key} (de.json)`);
    if (en[key] === undefined) missing.push(`${type} → ${key} (en.json)`);
  }
  assert.deepEqual(missing, [], `Job-Statistik zeigt sonst den rohen Key:\n  ${missing.join('\n  ')}`);
});

test('JOB_TYPE_LABELS keys are placeholder-free', () => {
  const withParams = [];
  for (const [type, key] of Object.entries(ALL_LABELS)) {
    for (const [loc, msgs] of [['de', de], ['en', en]]) {
      if (/\{\w+\}/.test(msgs[key] || '')) withParams.push(`${type} → ${key} (${loc}): ${msgs[key]}`);
    }
  }
  assert.deepEqual(withParams, [], `t() wird ohne Parameter-Map aufgerufen — eigenen Typ-Key anlegen:\n  ${withParams.join('\n  ')}`);
});

// Alle Job-Typen aus createJob('<typ>', …)-Aufrufen einsammeln. Dynamische Typen
// (Variable statt Literal, z.B. der Chat-Router) sind statisch nicht aufloesbar
// und werden uebersprungen — dieselbe Einschraenkung wie in i18n-keys-defined.
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

test('every literal createJob type has a stats label or is explicitly excluded', () => {
  const known = new Set([...Object.keys(JOB_TYPE_LABELS), ...STATS_EXCLUDED_TYPES]);
  const unknown = [];
  for (const file of walk(join(ROOT, 'routes'))) {
    if (file.endsWith(join('shared', 'jobs.js'))) continue;
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/createJob\(\s*'([a-z0-9-]+)'/g)) {
      if (!known.has(m[1])) unknown.push(`${m[1]} (${relative(ROOT, file)})`);
    }
  }
  assert.deepEqual([...new Set(unknown)], [],
    `Job-Typ ohne JOB_TYPE_LABELS-Eintrag → Statistik zeigt die rohe Typ-ID:\n  ${unknown.join('\n  ')}`);
});

// Chat-Verbrauch steht im Kosten-Ledger unter der Chat-Art; jede Chat-Art, die
// ein Chat-Job erzeugt, braucht ein Label, sonst zeigt die Admin-Kostenzeile «ideen».
test('every chat kind of a chat job has a label', () => {
  const missing = Object.values(CHAT_JOB_KIND).filter(kind => !usageTypeLabelKey(kind));
  assert.deepEqual(missing, [], `Chat-Art ohne CHAT_KIND_LABELS-Eintrag: ${missing.join(', ')}`);
});

test('no second job-type label family (admin.usage.jobType.*)', () => {
  const keys = [...Object.keys(de), ...Object.keys(en)].filter(k => k.startsWith('admin.usage.jobType.'));
  const refs = walk(join(ROOT, 'public/js'))
    .filter(f => readFileSync(f, 'utf8').includes('admin.usage.jobType'))
    .map(f => relative(ROOT, f));
  assert.deepEqual([...new Set(keys), ...refs], [],
    'Job-Typen beschriftet nur public/js/job-type-labels.js (usageTypeLabelKey) — keine eigene Key-Liste daneben');
});
