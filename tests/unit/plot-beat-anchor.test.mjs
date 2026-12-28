// Plot-Werkstatt: Drift-Klassifikation der Beat-Verankerung (Soll status vs. Ist-
// Fundstellen). Reine Funktion — hier ohne Alpine/DOM getestet.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { classifyBeatAnchor, beatAnchorKnown } from '../../public/js/book/plot/constants.js';

test('im_buch + Fundstellen → confirmed', () => {
  assert.equal(classifyBeatAnchor('im_buch', 3, 0), 'confirmed');
  assert.equal(classifyBeatAnchor('im_buch', 1, 0), 'confirmed');
});

test('im_buch + 0 Fundstellen → drift (als eingearbeitet markiert, aber nicht im Text)', () => {
  assert.equal(classifyBeatAnchor('im_buch', 0, 0), 'drift');
  assert.equal(classifyBeatAnchor('im_buch', null, 0), 'drift');
  assert.equal(classifyBeatAnchor('im_buch', undefined, 0), 'drift');
});

test('geplant + Fundstellen → promote (offenbar schon geschrieben — Vorschlag „im Buch")', () => {
  assert.equal(classifyBeatAnchor('geplant', 2, 0), 'promote');
  assert.equal(classifyBeatAnchor('geplant', 1, 0), 'promote');
});

test('geplant ohne Fundstellen → kein Badge (keine Promotion, keine Drift)', () => {
  assert.equal(classifyBeatAnchor('geplant', 0, 0), 'none');
  assert.equal(classifyBeatAnchor('geplant', null, 0), 'none');
  assert.equal(classifyBeatAnchor('geplant', undefined, 0), 'none');
});

test('verworfene Beats werden nie klassifiziert (kein Badge), unabhängig von Status/Fund', () => {
  assert.equal(classifyBeatAnchor('im_buch', 5, 1), 'none');   // sonst confirmed
  assert.equal(classifyBeatAnchor('im_buch', 0, 1), 'none');   // sonst drift
  assert.equal(classifyBeatAnchor('geplant', 3, 1), 'none');   // sonst promote
});

test('unbekannter/leerer Status trägt nie ein Badge', () => {
  assert.equal(classifyBeatAnchor('', 0, 0), 'none');
  assert.equal(classifyBeatAnchor(undefined, 4, 0), 'none');
  assert.equal(classifyBeatAnchor(null, 0, 0), 'none');
});

// Nie verankert: „0 Fundstellen" heisst „nie gesucht", nicht „nicht im Text" —
// kein rotes drift. Die übrigen Zustände bleiben gleich (eine Fundstelle beweist
// ohnehin einen Lauf).
test('anchored=false: im_buch ohne Fundstelle → kein Badge statt drift', () => {
  assert.equal(classifyBeatAnchor('im_buch', 0, 0, false), 'none');
  assert.equal(classifyBeatAnchor('im_buch', 2, 0, false), 'confirmed');
  assert.equal(classifyBeatAnchor('geplant', 1, 0, false), 'promote');
  assert.equal(classifyBeatAnchor('im_buch', 0, 0, true), 'drift');
});

test('beatAnchorKnown: ranAt im Payload gewinnt, sonst Fundstellen-Heuristik', () => {
  const none = [{ occ_count: 0 }, { occ_count: 0 }];
  const some = [{ occ_count: 0 }, { occ_count: 3 }];
  assert.equal(beatAnchorKnown({ stale: true, ranAt: '2026-01-01T00:00:00Z' }, none), true);
  assert.equal(beatAnchorKnown({ stale: true, ranAt: null }, some), false);
  assert.equal(beatAnchorKnown({ stale: false }, none), false);
  assert.equal(beatAnchorKnown({ stale: false }, some), true);
  assert.equal(beatAnchorKnown(null, []), false);
  assert.equal(beatAnchorKnown(undefined, undefined), false);
});

// Abgestufte Bestätigung (plot.anchor.confirm_min_rerank): bester Rerank-Wert
// unter der Schwelle → 'weak' (amber, prüfen) statt grün. KEIN drift — echte
// Prosa-Belege können tiefen Rerank haben; die Trefferliste bleibt voll.
test('im_buch + Fundstellen + bester Rerank unter Schwelle → weak', () => {
  assert.equal(classifyBeatAnchor('im_buch', 3, 0, true, 0.05, 0.2), 'weak');
  assert.equal(classifyBeatAnchor('im_buch', 1, 0, true, 0.199, 0.2), 'weak');
});

test('im_buch + bester Rerank ≥ Schwelle → confirmed (Grenze eingeschlossen)', () => {
  assert.equal(classifyBeatAnchor('im_buch', 3, 0, true, 0.2, 0.2), 'confirmed');
  assert.equal(classifyBeatAnchor('im_buch', 3, 0, true, 0.9, 0.2), 'confirmed');
});

test('Rerank-Schwelle 0 (aus) → jeder Cosinus-Treffer bestätigt wie bisher', () => {
  assert.equal(classifyBeatAnchor('im_buch', 3, 0, true, 0.01, 0), 'confirmed');
  assert.equal(classifyBeatAnchor('im_buch', 3, 0, true, null, 0), 'confirmed');
});

test('kein Rerank-Wert (null, Reranker aus beim Lauf) → Cosinus-Bestätigung', () => {
  assert.equal(classifyBeatAnchor('im_buch', 3, 0, true, null, 0.2), 'confirmed');
  assert.equal(classifyBeatAnchor('im_buch', 3, 0), 'confirmed');
});

test('weak gilt nur für im_buch — geplant/verworfen/ohne Fund bleiben wie gehabt', () => {
  assert.equal(classifyBeatAnchor('geplant', 3, 0, true, 0.01, 0.2), 'promote');
  assert.equal(classifyBeatAnchor('im_buch', 0, 0, true, null, 0.2), 'drift');
  assert.equal(classifyBeatAnchor('im_buch', 0, 0, false, null, 0.2), 'none');
  assert.equal(classifyBeatAnchor('im_buch', 3, 1, true, 0.01, 0.2), 'none');
});

test('Prüfung am Volltext geht Ähnlichkeit und Schwellen vor', () => {
  const c = (count, geprueft, rerank = null) => classifyBeatAnchor('im_buch', count, 0, true, rerank, 0.2, geprueft);
  assert.equal(c(1, 'passt', 0.01), 'confirmed');
  assert.equal(c(1, 'abweichung', 0.01), 'confirmed', 'anders erzählt ist trotzdem erzählt');
  assert.equal(c(3, 'angedeutet', 0.9), 'weak');
  assert.equal(c(3, 'nicht_gefunden', 0.9), 'weak');
  assert.equal(c(0, 'nicht_gefunden'), 'drift');
  assert.equal(c(0, 'passt'), 'confirmed', 'als gewollt abgenickt: keine Warnung');
  assert.equal(classifyBeatAnchor('im_buch', 0, 0, false, null, 0, 'nicht_gefunden'), 'drift', 'auch ohne Verankerungs-Lauf');
  assert.equal(classifyBeatAnchor('im_buch', 1, 1, true, null, 0, 'passt'), 'none', 'verworfen');
});

test('geplanter Beat: die Prüfung am Volltext geht der Ähnlichkeit vor', () => {
  const c = (count, geprueft) => classifyBeatAnchor('geplant', count, 0, true, null, 0, geprueft);
  assert.equal(c(1, 'passt'), 'promote');
  assert.equal(c(1, 'abweichung'), 'promote');
  assert.equal(c(3, 'nicht_gefunden'), 'none', 'nur ähnlich, nicht erzählt');
  assert.equal(c(3, 'angedeutet'), 'none');
});
