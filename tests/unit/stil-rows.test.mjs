// Render-fertige Zeilen der Stil-Heatmap: public/js/book/stil-heatmap.js#buildStilRows.
//
// Der Test haelt fest, was der Grund fuer diese Funktion ist: die Farbskala einer
// Spalte ist eine Eigenschaft ALLER Kapitel (Min/Max), wird aber pro Zelle
// gebraucht. Frueher rechnete das Template sie in jeder Zelle neu — bei
// Kapiteln x 9 Metriken x 2 Bindings war das O(Kapitel^2) pro Render.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildStilRows } from '../../public/js/book/stil-heatmap.js';

function chapter(over = {}) {
  return {
    key: '1', name: 'K1', pageCount: 2, words: 1000,
    filler_per1k: 5, passive_per1k: 2, adverb_per1k: 9,
    avg_sentence_len: 14, sentence_len_p90: 30, dialog_ratio: 12,
    repetition_score: 3, lix: 40, flesch_de: 60,
    ...over,
  };
}

test('buildStilRows: leere Eingabe liefert keine Zeilen', () => {
  assert.deepEqual(buildStilRows([], 'de'), []);
  assert.deepEqual(buildStilRows(null, 'de'), []);
});

test('buildStilRows: jede Zeile traegt eine fertige Zelle je Metrik', () => {
  const [r] = buildStilRows([chapter()], 'de');
  const keys = Object.keys(r.cells);
  assert.equal(keys.length, 10);
  for (const k of keys) {
    const c = r.cells[k];
    assert.equal(typeof c.text, 'string');
    assert.equal(typeof c.cls, 'string');
    assert.equal(typeof c.clickable, 'boolean');
    assert.equal(c.detailKey, `1:${k}`);
  }
});

test('buildStilRows: bei einem einzigen Kapitel gibt es keine Skala, also kein Tint', () => {
  const [r] = buildStilRows([chapter()], 'de');
  // min === max fuer jede Metrik → neutral, keine CSS-Variablen.
  assert.ok(r.cells.filler_per1k.cls.startsWith('heatmap-cell--neutral'));
  assert.deepEqual(r.cells.filler_per1k.vars, {});
});

test('buildStilRows: die Skala spannt ueber alle Kapitel, nicht ueber die Zeile', () => {
  const rows = buildStilRows([
    chapter({ key: '1', filler_per1k: 0 }),
    chapter({ key: '2', filler_per1k: 10 }),
    chapter({ key: '3', filler_per1k: 5 }),
  ], 'de');
  assert.equal(rows[0].cells.filler_per1k.vars['--heatmap-t'], '0%');
  assert.equal(rows[1].cells.filler_per1k.vars['--heatmap-t'], '100%');
  assert.equal(rows[2].cells.filler_per1k.vars['--heatmap-t'], '50%');
});

test('buildStilRows: Flesch ist umgekehrt gepolt — hoch ist gut, also gruen', () => {
  const rows = buildStilRows([
    chapter({ key: '1', flesch_de: 20 }),
    chapter({ key: '2', flesch_de: 80 }),
  ], 'de');
  // t=1 heisst rot. Der schlechtere (niedrigere) Flesch-Wert muss ihn bekommen.
  assert.equal(rows[0].cells.flesch_de.vars['--heatmap-t'], '100%');
  assert.equal(rows[1].cells.flesch_de.vars['--heatmap-t'], '0%');
});

test('buildStilRows: richtungslose Metriken bekommen die Primary-Skala, nicht gruen/rot', () => {
  const rows = buildStilRows([
    chapter({ key: '1', avg_sentence_len: 8 }),
    chapter({ key: '2', avg_sentence_len: 24 }),
  ], 'de');
  for (const r of rows) assert.ok(r.cells.avg_sentence_len.cls.startsWith('heatmap-cell--primary'));
  // Primary-Skala ist eine Deckkraft, kein Farbverlauf → keine --heatmap-opacity.
  assert.equal(rows[1].cells.avg_sentence_len.vars['--heatmap-opacity'], undefined);
});

test('buildStilRows: klickbar ist nur, was Beispiele hat UND vorkommt', () => {
  const [r] = buildStilRows([chapter({ filler_per1k: 5, repetition_score: 0 })], 'de');
  assert.equal(r.cells.filler_per1k.clickable, true, 'Fuellwoerter haben Beispiele');
  assert.ok(r.cells.filler_per1k.cls.includes('heatmap-cell--clickable'));
  assert.equal(r.cells.repetition_score.clickable, false, 'Wert 0 → nichts aufzuklappen');
  assert.equal(r.cells.lix.clickable, false, 'LIX hat keinen Beispiel-Eimer');
  assert.ok(!r.cells.lix.cls.includes('clickable'));
});

test('buildStilRows: fehlender Wert bleibt neutral statt als 0 gefaerbt', () => {
  const rows = buildStilRows([
    chapter({ key: '1', lix: null }),
    chapter({ key: '2', lix: 50 }),
  ], 'de');
  assert.ok(rows[0].cells.lix.cls.startsWith('heatmap-cell--neutral'));
  assert.deepEqual(rows[0].cells.lix.vars, {});
});

test('buildStilRows: Kapitel-Felder bleiben erhalten, Woerter sind vorformatiert', () => {
  const [r] = buildStilRows([chapter({ words: 12345 })], 'de');
  assert.equal(r.key, '1');
  assert.equal(r.pageCount, 2);
  assert.equal(typeof r.wordsLabel, 'string');
  assert.ok(/12.?345/.test(r.wordsLabel), `unerwartete Formatierung: ${r.wordsLabel}`);
});

test('buildStilRows: geschaetzter Kapitel-P90 bekommt ein „≈", exakter nicht', () => {
  const [exact, approx] = buildStilRows([
    chapter({ key: '1', sentence_len_p90: 30, sentence_len_p90_exact: true }),
    chapter({ key: '2', sentence_len_p90: 31, sentence_len_p90_exact: false }),
  ], 'de');
  assert.equal(exact.cells.sentence_len_p90.text, '30');
  assert.equal(approx.cells.sentence_len_p90.text, '≈ 31');
});

test('buildStilRows: Ich-Anteil null wird „–" und bleibt ungefaerbt', () => {
  const rows = buildStilRows([
    chapter({ key: '1', first_person_share: null }),
    chapter({ key: '2', first_person_share: 10 }),
    chapter({ key: '3', first_person_share: 90 }),
  ], 'de');
  assert.equal(rows[0].cells.first_person_share.text, '–');
  assert.ok(rows[0].cells.first_person_share.cls.startsWith('heatmap-cell--neutral'));
  assert.equal(rows[0].cells.first_person_share.clickable, false);
  assert.ok(rows[2].cells.first_person_share.cls.startsWith('heatmap-cell--primary'));
});

test('buildStilRows: Kapitel unter der Mindestmenge bleiben ungefaerbt und ausserhalb der Skala', async () => {
  const { HEATMAP_MIN_WORDS } = await import('../../public/js/utils.js');
  const rows = buildStilRows([
    chapter({ key: '1', words: 2000, filler_per1k: 2 }),
    chapter({ key: '2', words: 2000, filler_per1k: 6 }),
    chapter({ key: '3', words: HEATMAP_MIN_WORDS - 1, filler_per1k: 40 }), // Prolog-Ausreisser
  ], 'de');
  assert.ok(rows[2].cells.filler_per1k.cls.startsWith('heatmap-cell--lowdata'));
  assert.deepEqual(rows[2].cells.filler_per1k.vars, {});
  assert.equal(rows[2].cells.filler_per1k.lowData, true);
  // Ohne den Ausreisser spannt die Skala 2..6 — K2 ist rot statt blassgruen.
  assert.equal(rows[1].cells.filler_per1k.vars['--heatmap-t'], '100%');
  // Beispiele bleiben trotzdem aufklappbar.
  assert.equal(rows[2].cells.filler_per1k.clickable, true);
});

test('buildStilRows: kurzes Buch — unter zwei Kapiteln ueber der Schwelle gilt sie nicht', () => {
  const rows = buildStilRows([
    chapter({ key: '1', words: 80, filler_per1k: 2 }),
    chapter({ key: '2', words: 90, filler_per1k: 6 }),
  ], 'de');
  assert.ok(rows[0].cells.filler_per1k.cls.startsWith('heatmap-cell--tinted'));
});

test('buildStilRows: Mindestmenge zaehlt Prosa-Woerter — ein reines Chat-Kapitel faerbt nicht', () => {
  // 1200 Woerter, alles Nachrichtenverlauf: alle Raten 0, aber ohne Prosa gemessen.
  const chat = chapter({ key: 'chat', words: 1200, prose_words: 0, filler_per1k: 0 });
  const rows = buildStilRows([
    chapter({ key: 'a', prose_words: 1000, filler_per1k: 4 }),
    chapter({ key: 'b', prose_words: 1000, filler_per1k: 8 }),
    chat,
  ], 'de');
  const byKey = Object.fromEntries(rows.map(r => [r.key, r]));
  assert.match(byKey.chat.cells.filler_per1k.cls, /heatmap-cell--lowdata/);
  // Die Skala geht von 4 bis 8, nicht von 0 bis 8: «a» ist das gruene Ende.
  assert.match(byKey.a.cells.filler_per1k.cls, /heatmap-cell--tinted/);
  const tA = JSON.stringify(byKey.a.cells.filler_per1k.vars);
  const tAlone = JSON.stringify(buildStilRows([
    chapter({ key: 'a', prose_words: 1000, filler_per1k: 4 }),
    chapter({ key: 'b', prose_words: 1000, filler_per1k: 8 }),
  ], 'de')[0].cells.filler_per1k.vars);
  assert.equal(tA, tAlone, 'das Chat-Kapitel verschiebt die Skala nicht');
});

test('buildStilRows: Farbskala je Gliederungsebene', () => {
  // Ein Oberkapitel (Summe) neben seinen Unterkapiteln: verglichen wird nur mit
  // Zeilen derselben Tiefe.
  const rows = buildStilRows([
    chapter({ key: 'T1', depth: 1, has_children: true, filler_per1k: 6 }),
    chapter({ key: 'a', depth: 2, parent_key: 'T1', filler_per1k: 2 }),
    chapter({ key: 'b', depth: 2, parent_key: 'T1', filler_per1k: 10 }),
    chapter({ key: 'T2', depth: 1, filler_per1k: 7 }),
  ], 'de');
  const byKey = Object.fromEntries(rows.map(r => [r.key, r]));
  // Ebene 1: 6..7 → T1 ist das gruene Ende (t = 0), obwohl 6 in Ebene 2 mittig laege.
  assert.deepEqual(byKey.T1.cells.filler_per1k.vars, buildStilRows([
    chapter({ key: 'x', filler_per1k: 6 }), chapter({ key: 'y', filler_per1k: 7 }),
  ], 'de')[0].cells.filler_per1k.vars);
  assert.equal(byKey.a.indentVars['--heatmap-depth'], '1');
  assert.equal(byKey.T1.hasChildren, true);
});
