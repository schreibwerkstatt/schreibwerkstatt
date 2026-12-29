'use strict';
// Unit: Phase-5-Remap der Komplettanalyse – mappt Phase-1-Klarnamen (Figuren/Orte)
// auf konsolidierte IDs. Nicht auflösbare Namen werden gedroppt; KI-Halluzinationen
// (Markdown-Präfix, Kapitelname als Seitentitel) werden geglättet; Events dedupliziert.

const test = require('node:test');
const assert = require('node:assert/strict');
const { karte } = require('./_helpers/namens-karte');
const { remapSzenen, remapAssignments } = require('../../routes/jobs/komplett/remap');

const noopLog = { info() {}, warn() {} };

// ── remapSzenen ───────────────────────────────────────────────────────────────
const FIG = karte({ Anna: 'fig_1', Bert: 'fig_2' });
const NAMEN = { figNamen: FIG, ortNamen: karte({ Wald: 'ort_1' }) };
const ID_MAPS = { chNameToId: { 'Kapitel Eins': 1100 } };

test('remapSzenen: Namen → IDs, unbekannte werden gedroppt', () => {
  const out = remapSzenen([
    { kapitel: 'Kapitel Eins', szenen: [{
      titel: 'Szene', kapitel: 'Kapitel Eins', seite: 'Seite Eins',
      figuren_namen: ['Anna', 'Geist'], orte_namen: ['Wald', 'Nirgendwo'],
    }] },
  ], NAMEN, ID_MAPS, noopLog);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].fig_ids, ['fig_1']);
  assert.deepEqual(out[0].ort_ids, ['ort_1']);
  assert.equal(out[0].sort_order, 0);
});

test('remapSzenen: Case-insensitiver Fallback', () => {
  const out = remapSzenen([
    { kapitel: 'Kapitel Eins', szenen: [{ titel: 'S', figuren_namen: ['anna'], orte_namen: ['WALD'] }] },
  ], NAMEN, ID_MAPS, noopLog);
  assert.deepEqual(out[0].fig_ids, ['fig_1']);
  assert.deepEqual(out[0].ort_ids, ['ort_1']);
});

test('remapSzenen: Markdown-Präfix gestrippt, Kapitelname-als-Seite → null', () => {
  const out = remapSzenen([
    { kapitel: 'Kapitel Eins', szenen: [
      { titel: 'A', seite: '### Seite Eins', figuren_namen: [], orte_namen: [] },
      { titel: 'B', seite: 'Kapitel Eins', figuren_namen: [], orte_namen: [] },        // == Kapitel → null
      { titel: 'C', seite: 'Sonstige Abschnitte', figuren_namen: [], orte_namen: [] },  // Fallback-Marker → null
      { titel: 'D', seite: 'Sonstige Seiten', figuren_namen: [], orte_namen: [] },      // früherer Marker → null
    ] },
  ], NAMEN, ID_MAPS, noopLog);
  assert.equal(out[0].seite, 'Seite Eins');
  assert.equal(out[1].seite, null);
  assert.equal(out[2].seite, null);
  assert.equal(out[3].seite, null);
});

test('remapSzenen: Objekt-Refs werden auf Namen reduziert', () => {
  const out = remapSzenen([
    { kapitel: 'Kapitel Eins', szenen: [{ titel: 'S', figuren_namen: [{ name: 'Anna' }], orte_namen: [{ name: 'Wald' }] }] },
  ], NAMEN, ID_MAPS, noopLog);
  assert.deepEqual(out[0].fig_ids, ['fig_1']);
  assert.deepEqual(out[0].ort_ids, ['ort_1']);
});

test('remapSzenen: unbekanntes s.kapitel fällt auf das äussere Kapitel zurück', () => {
  const out = remapSzenen([
    { kapitel: 'Kapitel Eins', szenen: [{ titel: 'S', kapitel: 'Nicht existent', figuren_namen: [], orte_namen: [] }] },
  ], NAMEN, ID_MAPS, noopLog);
  assert.equal(out[0].kapitel, 'Kapitel Eins');
});

// ── remapAssignments ──────────────────────────────────────────────────────────
test('remapAssignments: Events pro Figur gesammelt + dedupliziert', () => {
  const out = remapAssignments([
    { kapitel: 'Kapitel Eins', assignments: [{ figur_name: 'Anna', lebensereignisse: [
      { datum_year: 1990, datum_month: 1, datum_day: 1, ereignis: 'Geboren' },
      { datum_year: 1990, datum_month: 1, datum_day: 1, ereignis: 'geboren' }, // Duplikat (case-insensitiv)
      { datum_year: 2010, ereignis: 'Umzug' },
    ] }] },
  ], FIG, ID_MAPS, noopLog);
  assert.equal(out.length, 1);
  assert.equal(out[0].fig_id, 'fig_1');
  assert.equal(out[0].lebensereignisse.length, 2);
});

test('remapAssignments: Assignment ohne auflösbare Figuren-ID wird gedroppt', () => {
  let warned = 0;
  const log = { info() {}, warn() { warned++; } };
  const out = remapAssignments([
    { kapitel: 'Kapitel Eins', assignments: [
      { figur_name: 'Anna', lebensereignisse: [{ datum_year: 2000, ereignis: 'X' }] },
      { figur_name: 'Phantom', lebensereignisse: [{ datum_year: 2000, ereignis: 'Y' }] },
    ] },
  ], FIG, ID_MAPS, log);
  assert.equal(out.length, 1);
  assert.equal(out[0].fig_id, 'fig_1');
  assert.ok(warned >= 1, 'Drop sollte geloggt werden');
});

test('remapAssignments: Event-Kapitel-Präfix gestrippt, unbekanntes Kapitel → Fallback', () => {
  const out = remapAssignments([
    { kapitel: 'Kapitel Eins', assignments: [{ figur_name: 'Anna', lebensereignisse: [
      { datum_year: 2000, ereignis: 'A', kapitel: '### Kapitel Eins', seite: '## Seite Eins' },
      { datum_year: 2001, ereignis: 'B', kapitel: 'Unbekannt' },
    ] }] },
  ], FIG, ID_MAPS, noopLog);
  const evs = out[0].lebensereignisse;
  assert.equal(evs[0].kapitel, 'Kapitel Eins');
  assert.equal(evs[0].seite, 'Seite Eins');
  assert.equal(evs[1].kapitel, 'Kapitel Eins'); // Fallback auf äusseres Kapitel
});

// ── remapAssignments: figur_name als Objekt (KI-Drift) darf nicht crashen ──────
test('remapAssignments: figur_name als Objekt wird via _refToString aufgelöst (kein Crash)', () => {
  const out = remapAssignments([
    { kapitel: 'Kapitel Eins', assignments: [
      { figur_name: { name: 'Anna' }, lebensereignisse: [{ datum_year: 2000, ereignis: 'X' }] },
      { figur_name: { id: 'fig_99' }, lebensereignisse: [{ datum_year: 2001, ereignis: 'Y' }] }, // nicht auflösbar → gedroppt
    ] },
  ], FIG, ID_MAPS, noopLog);
  assert.equal(out.length, 1, 'Objekt {name:"Anna"} → fig_1, der unauflösbare wird gedroppt');
  assert.equal(out[0].fig_id, 'fig_1');
});

