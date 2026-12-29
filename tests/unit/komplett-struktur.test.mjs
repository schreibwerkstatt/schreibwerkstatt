// Import-Grenzen der Komplettanalyse (docs/komplett.md «Aufbau im Code»): Delta-Lauf
// (`delta/`), Prüfungen (`pruefung/`) und Volllauf importieren nicht voneinander. Gemeinsames
// liegt im Hauptordner. Nur Einstieg und Einreihung kennen alle drei.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../routes/jobs/komplett');

// Module, die nur der Volllauf nutzt. `figuren-merge` und phases/orte/songs-merge gehören
// nicht dazu: ihre Filter gelten auch im Delta-Lauf.
const VOLLLAUF = /^(job-komplett|checkpoint|extract-plan|remap|szenen-save|namen-rescue|entity-reconcile|world-facts-save|phases|phases\/(extraktion|figuren|figuren-konsol|orte|coverage)|phases\/(extraktion|figuren)\/.+)\.js$/;
const EINSTIEG = new Set(['index.js', 'job.js', 'pruef-jobs.js']);

const AUSNAHMEN = new Set([
  // Die Indikation sagt voraus, was ein Volllauf neu läse, mit dessen eigenem Plan.
  'indikation.js → extract-plan.js',
]);

const bereich = (rel) => {
  if (EINSTIEG.has(rel)) return 'einstieg';
  if (rel.startsWith('delta/')) return 'delta';
  if (rel.startsWith('pruefung/')) return 'pruefung';
  return VOLLLAUF.test(rel) ? 'volllauf' : 'gemeinsam';
};

function jsFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const f = join(dir, e.name);
    return e.isDirectory() ? jsFiles(f) : (e.name.endsWith('.js') ? [f] : []);
  });
}

const kanten = jsFiles(ROOT).flatMap((f) => {
  const von = relative(ROOT, f);
  return [...readFileSync(f, 'utf8').matchAll(/require\('(\.[^']+)'\)/g)].map((m) => {
    const basis = resolve(dirname(f), m[1]);
    const ziel = [basis, `${basis}.js`, join(basis, 'index.js')].find((x) => existsSync(x) && statSync(x).isFile());
    return ziel?.startsWith(`${ROOT}/`) ? { von, nach: relative(ROOT, ziel) } : null;
  }).filter(Boolean);
});

test('der Scan findet alle drei Bereiche', () => {
  const da = new Set(kanten.map((k) => bereich(k.von)));
  for (const b of ['einstieg', 'delta', 'pruefung', 'volllauf', 'gemeinsam']) assert.ok(da.has(b), b);
});

test('Delta-Lauf, Prüfungen und Volllauf importieren nicht voneinander', () => {
  const eigene = new Set(['delta', 'pruefung', 'volllauf']);
  const falsch = kanten.filter(({ von, nach }) => {
    const a = bereich(von), b = bereich(nach);
    // Gemeinsames kennt keinen der Bereiche, sonst zöge es ihn in die anderen hinein.
    return a !== 'einstieg' && eigene.has(b) && a !== b;
  }).filter((k) => !AUSNAHMEN.has(`${k.von} → ${k.nach}`));
  assert.deepEqual(falsch.map((k) => `${k.von} → ${k.nach}`), [],
    'Gemeinsames in den Hauptordner von routes/jobs/komplett ziehen statt quer zu importieren');
});

test('eine Prüfung schliesst nie wie ein Katalog-Lauf ab', () => {
  // finishLauf reiht die Prüfungen ein: aus einer Prüfung gerufen, startete sie sich selbst neu.
  const falsch = kanten.filter((k) => bereich(k.von) === 'pruefung' && k.nach === 'lauf-abschluss.js');
  assert.deepEqual(falsch.map((k) => k.von), []);
  assert.ok(kanten.some((k) => k.nach === 'lauf-abschluss.js'), 'lauf-abschluss.js wird vom Volllauf genutzt');
});

test('jede Ausnahme wird noch gebraucht', () => {
  const da = new Set(kanten.map((k) => `${k.von} → ${k.nach}`));
  assert.deepEqual([...AUSNAHMEN].filter((a) => !da.has(a)), []);
});
