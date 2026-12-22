// Zaehlregel der Lektorat-Befunde (lib/lektorat-findings.js): offen/angenommen/
// gemeldet pro Seite und die Ordnung „juengster Check". Gemeinsamer Kern von
// Fehler-Heatmap und Fehlerdichte-Trend — eine Abweichung hier verrechnet beide.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { pageFindings, compareChecks, latestCheck } = require('../../lib/lektorat-findings.js');

const F = (typ, original) => ({ typ, original });
const js = (...f) => JSON.stringify(f);

test('applied zaehlt innerhalb eines Laufs jedes angenommene Vorkommen', () => {
  // Zwei „ploetzlich" gemeldet, beide uebernommen: offen 0, angenommen 2 —
  // offen + angenommen = gemeldet.
  const latest = { id: 1, checked_at: '2026-01-01T00:00:00.000Z',
    errors_json: js(F('fuellwort', 'ploetzlich'), F('fuellwort', 'ploetzlich')),
    applied_errors_json: js(F('fuellwort', 'ploetzlich'), F('fuellwort', 'ploetzlich')) };
  const r = pageFindings(latest, [latest]);
  assert.equal(r.open.length, 0);
  assert.equal(r.applied.length, 2);
  assert.equal(r.all.length, 2);
});

test('applied ueber Laeufe: dieselbe Annahme zaehlt nicht doppelt, der groesste Lauf gewinnt', () => {
  const rows = [
    { id: 1, checked_at: '2026-01-01T00:00:00.000Z', applied_errors_json: js(F('stil', 'A')) },
    { id: 2, checked_at: '2026-01-02T00:00:00.000Z', applied_errors_json: js(F('grammatik', 'A'), F('grammatik', 'A')) },
  ];
  const latest = { id: 3, checked_at: '2026-01-03T00:00:00.000Z', errors_json: js() };
  const r = pageFindings(latest, rows);
  assert.equal(r.applied.length, 2, 'max(1, 2), nicht 1 + 2');
  assert.equal(r.applied[0].typ, 'stil', 'erster Eintrag bleibt der aeltere Lauf (stabiler typ)');
});

test('compareChecks: Zeit, bei Gleichstand id', () => {
  const a = { id: 1, checked_at: '2026-01-01T00:00:00.000Z' };
  const b = { id: 2, checked_at: '2026-01-01T00:00:00.000Z' };
  const c = { id: 0, checked_at: '2026-01-02T00:00:00.000Z' };
  assert.ok(compareChecks(a, b) < 0);
  assert.ok(compareChecks(c, b) > 0);
  assert.equal(latestCheck([a, c, b]), c);
  assert.equal(latestCheck([b, a]), b, 'gleiche Zeit → groessere id');
  assert.equal(latestCheck([]), null);
});

test('Annahme-Zeitpunkt je Eintrag (at) schlägt saved_at des Laufs', () => {
  // Alter Lauf R1: A am 02.01. übernommen, saved_at später neu gestempelt (05.01.,
  // z.B. Gespeichert-Schalter). Jüngster Lauf R2 (03.01.) meldet A erneut: das ist
  // ein weiteres Vorkommen — die Annahme von R1 steckte schon im Text, den R2 sah.
  const r1 = { id: 1, checked_at: '2026-01-01T00:00:00.000Z', saved_at: '2026-01-05T00:00:00.000Z',
    applied_errors_json: js({ ...F('stil', 'A'), at: '2026-01-02T00:00:00.000Z' }) };
  const latest = { id: 2, checked_at: '2026-01-03T00:00:00.000Z', errors_json: js(F('stil', 'A')) };
  assert.equal(pageFindings(latest, [r1]).open.length, 1, 'at vor dem jüngsten Lauf → bleibt offen');

  // Eine nach R2 gebuchte Annahme (at nach checked_at) deckt den Befund.
  const r1b = { ...r1, saved_at: '2026-01-02T00:00:00.000Z',
    applied_errors_json: js({ ...F('stil', 'A'), at: '2026-01-04T00:00:00.000Z' }) };
  assert.equal(pageFindings(latest, [r1b]).open.length, 0, 'at nach dem jüngsten Lauf → gedeckt');

  // Alte Einträge ohne at fallen auf saved_at zurück (bisheriges Verhalten).
  const legacy = { ...r1, applied_errors_json: js(F('stil', 'A')) };
  assert.equal(pageFindings(latest, [legacy]).open.length, 0);
});
