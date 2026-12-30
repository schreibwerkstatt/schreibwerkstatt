// Unit-Tests für die deterministische Buch-Befund-Engine (lib/narrative-report.js).
// Pure Funktion über Katalog-Zeilen — kein DB, kein KI. Deckt die Befunde ab:
// Pacing-Sag/-Flags, POV-Konfidenz-Läufe, Ereignis-Wüsten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { computeNarrativeReport, compareErzaehlform, NARRATIVE_REPORT_THRESHOLDS } = require('../../lib/narrative-report.js');

// Helfer: baut eine Kapitel-Achse mit chapter_id = 1..n.
function chapters(n) {
  return Array.from({ length: n }, (_, i) => ({ chapter_id: i + 1, kapitel: `Kap ${i + 1}`, sort_order: i }));
}

test('leere Eingabe → leerer Befund', () => {
  const r = computeNarrativeReport({});
  assert.equal(r.chapterCount, 0);
  assert.deepEqual(r.eventDeserts, []);
  assert.deepEqual(r.pacing.curve, []);
});

test('Pacing: Sag-Lauf + no_peak + flat Flags', () => {
  const n = 6;
  // Alle Kapitel Intensität 2 → Sag über alle, kein Peak, flach.
  const narrative = chapters(n).map(c => ({ chapter_id: c.chapter_id, intensitaet: 2, pov_konfidenz: 0.9 }));
  const r = computeNarrativeReport({ chapters: chapters(n), narrative });
  assert.equal(r.pacing.sags.length, 1);
  assert.equal(r.pacing.sags[0].len, 6);
  assert.ok(r.pacing.flags.includes('no_peak'));
  assert.ok(r.pacing.flags.includes('flat'));
  assert.equal(r.pacing.peakIntensitaet, 2);
});

test('Pacing: Peak in zweiter Hälfte → monotone_first_half', () => {
  const n = 8;
  const vals = [2, 2, 3, 3, 4, 5, 4, 3];
  const narrative = vals.map((v, i) => ({ chapter_id: i + 1, intensitaet: v, pov_konfidenz: 0.9 }));
  const r = computeNarrativeReport({ chapters: chapters(n), narrative });
  assert.ok(r.pacing.flags.includes('monotone_first_half'));
  assert.equal(r.pacing.peakIntensitaet, 5);
  assert.ok(!r.pacing.flags.includes('no_peak'));
});

test('computed: «nicht berechnet» ist von «leer» unterscheidbar', () => {
  const ohne = computeNarrativeReport({ chapters: chapters(12) });
  assert.deepEqual(ohne.computed, { eventDeserts: false }, 'ohne datierte Ereignisse');
  const mit = computeNarrativeReport({ chapters: chapters(6), events: [1, 2, 3, 4, 5, 6].map(ch => ({ chapter_id: ch })) });
  assert.deepEqual(mit.computed, { eventDeserts: true });
  assert.deepEqual(mit.eventDeserts, []);
});

test('POV: Konfidenz-Lauf unter Schwelle', () => {
  const n = 5;
  const conf = [0.9, 0.4, 0.3, 0.5, 0.9];
  const narrative = conf.map((c, i) => ({ chapter_id: i + 1, pov_konfidenz: c }));
  const r = computeNarrativeReport({ chapters: chapters(n), narrative });
  assert.equal(r.pov.lowConfidenceRuns.length, 1);
  assert.equal(r.pov.lowConfidenceRuns[0].len, 3);
});

test('Ereignis-Wüste: ≥5 Kapitel ohne Ereignis (aber Buch hat Ereignisse)', () => {
  const n = 10;
  const events = [{ figure_id: 1, chapter_id: 1 }, { figure_id: 1, chapter_id: 10 }];
  const r = computeNarrativeReport({ chapters: chapters(n), events });
  assert.equal(r.eventDeserts.length, 1);
  assert.equal(r.eventDeserts[0].len, 8); // Kap 2–9
});

test('Ereignis-Wüste: ohne jegliche Ereignisse keine Meldung', () => {
  const r = computeNarrativeReport({ chapters: chapters(10), events: [] });
  assert.deepEqual(r.eventDeserts, []);
});

test('Schwellen sind exportiert und plausibel', () => {
  assert.equal(NARRATIVE_REPORT_THRESHOLDS.MIN_CHAPTERS_FOR_REPORT, 6);
  assert.ok(NARRATIVE_REPORT_THRESHOLDS.PACING_SAG_MIN_RUN >= 2);
});

test('Figuren, Motive und Schauplätze gehören nicht zum Befund (eigene Karten)', () => {
  for (const r of [computeNarrativeReport({}), computeNarrativeReport({ chapters: chapters(12) })]) {
    for (const k of ['droppedMotifs', 'locations', 'presenceBand', 'arcs', 'encounters']) assert.ok(!(k in r), k);
  }
});

test('Erzählform: «gemischt» ist ein Hinweis, keine Abweichung', () => {
  assert.equal(compareErzaehlform('praesens', 'gemischt'), 'gemischt');
  assert.equal(compareErzaehlform('praesens', 'praeteritum'), 'abweichung');
  assert.equal(compareErzaehlform('praesens', 'praesens'), null);
  assert.equal(compareErzaehlform('gemischt', 'praeteritum'), null);
  assert.equal(compareErzaehlform(null, 'gemischt'), null);
  assert.equal(compareErzaehlform('ich', null), null);
});
