// Plot-Werkstatt: die Consistency-Prüfung erdet ihre Befunde an echten Textbelegen
// (persistierter Verankerungs-Index plot_beat_occurrences). Der Prompt-Builder muss
// die Marker pro Beat-Status korrekt einbetten — und ohne Index unverändert bleiben.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildPlotConsistencyPrompt } from '../../public/js/prompts/plot.js';

const ACTS = [{ id: 1, name: 'Akt 1' }];
const BEATS = [
  { id: 10, act_id: 1, titel: 'Aufbruch', status: 'im_buch', verworfen: 0 },
  { id: 11, act_id: 1, titel: 'Verrat', status: 'im_buch', verworfen: 0 },
  { id: 12, act_id: 1, titel: 'Finale', status: 'geplant', verworfen: 0 },
  { id: 13, act_id: 1, titel: 'Rest', status: 'geplant', verworfen: 0 },
  { id: 14, act_id: 1, titel: 'Ausgemustert', status: 'im_buch', verworfen: 1 },
];
const ANCHOR = {
  10: { count: 2, top: [{ page_name: 'S. 12', snippet: 'Er schnürte sein Bündel' }] },
  12: { count: 1, top: [{ page_name: 'S. 40' }] }, // geplant → nur „im Buch"-Beats werden verankert, kein Marker
  14: { count: 3, top: [{ page_name: 'S. 5' }] }, // verworfen → darf NICHT als Beleg erscheinen
};

// Board-Zeile eines Beats. Format: „  - [#<id>] «<Titel>» [<status>]…" (der
// [#id]-Marker speist das stabile Beat-ID-Matching des Consistency-Checks).
function line(prompt, titel) {
  return prompt.split('\n').find(l => l.includes(`] «${titel}» [`)) || '';
}

// Marker je Beat-Zeile. Die Drift-Klassifikation der Karte (classifyBeatAnchor)
// prüft plot-beat-anchor.test.mjs; hier nur, was im Prompt landet — und der
// Prompt verankert bewusst nur „im Buch"-Beats (geplant mit Fund: kein promote-Marker).
test('Beleg-Marker je Beat-Zeile: Beleg mit Seite + Ausschnitt, Drift-Marker, sonst keiner', () => {
  const p = buildPlotConsistencyPrompt(ACTS, BEATS, [], [], [], '', [], [], [], [], [], [], ANCHOR, {});
  const rows = [
    ['Aufbruch', 'im_buch + Textbeleg', [/Textbeleg «S\. 12»/, /: «Er schnürte sein Bündel»/], []],
    ['Verrat', 'im_buch ohne Textbeleg', [/KEIN Textbeleg/], []],
    ['Finale', 'geplant mit Fundstelle', [], [/⟨/]],
    ['Rest', 'geplant ohne Fundstelle', [], [/⟨/]],
    ['Ausgemustert', 'verworfen mit Fundstellen', [], [/⟨/]],
  ];
  for (const [titel, fall, must, mustNot] of rows) {
    const l = line(p, titel);
    assert.ok(l, `${fall}: Zeile fehlt`);
    for (const re of must) assert.match(l, re, fall);
    for (const re of mustNot) assert.doesNotMatch(l, re, fall);
  }
});

test('schwacher Textbeleg trägt SCHWACH-Marker und Prüfregel', () => {
  const weak = { ...ANCHOR, 10: { ...ANCHOR[10], weak: true } };
  const p = buildPlotConsistencyPrompt(ACTS, BEATS, [], [], [], '', [], [], [], [], [], [], weak, {});
  assert.match(line(p, 'Aufbruch'), /Textbeleg \(SCHWACH/);
  assert.match(p, /Textbeleg \(SCHWACH/);
});

test('mit Index: Textbeleg-Regelblock erscheint; stale-Hinweis nur bei stale', () => {
  const withStale = buildPlotConsistencyPrompt(ACTS, BEATS, [], [], [], '', [], [], [], [], [], [], ANCHOR, { stale: true });
  assert.match(withStale, /TEXTBELEGE \(semantische Suche/);
  assert.match(withStale, /Beleg-Index ist evtl\. veraltet/);
  const fresh = buildPlotConsistencyPrompt(ACTS, BEATS, [], [], [], '', [], [], [], [], [], [], ANCHOR, { stale: false });
  assert.doesNotMatch(fresh, /Beleg-Index ist evtl\. veraltet/);
});

test('ohne Index (anchorMap=null): keine Marker, kein Regelblock (Rückwärtskompat)', () => {
  const p = buildPlotConsistencyPrompt(ACTS, BEATS);
  assert.doesNotMatch(p, /⟨/);
  assert.doesNotMatch(p, /TEXTBELEGE \(semantische Suche/);
});

test('Prüfung am Volltext ersetzt den Ähnlichkeits-Marker; Ungeprüftes ohne Index bleibt stumm', () => {
  const g = (ergebnis, extra = {}) => ({ count: 1, top: [], geprueft: extra.gewollt ? 'passt' : ergebnis, abgleich: { ergebnis, page_name: 'S. 12', ...extra } });
  const row = (a) => line(buildPlotConsistencyPrompt(ACTS, BEATS, [], [], [], '', [], [], [], [], [], [], { 10: a }, {}), 'Aufbruch');
  assert.match(row(g('abweichung', { satz: 'Geplant war Flucht, erzählt wird Abschied.' })), /GEPRÜFT: erzählt, aber anders als geplant «S\. 12» — «Geplant war Flucht/);
  assert.match(row(g('angedeutet')), /nur angedeutet/);
  assert.match(row(g('nicht_gefunden', { page_name: null })), /in keinem Abschnitt gefunden/);
  assert.match(row(g('abweichung', { gewollt: true, satz: 'x' })), /so gewollt/);
  assert.doesNotMatch(row({ count: 0, top: [], unbekannt: true }), /⟨/);
});
