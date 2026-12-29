// Komplettanalyse: die Extraktion liefert zu jedem Ort den umgebenden Ort (`teil_von`),
// daraus setzt Phase 3 die Hierarchie (docs/schauplaetze.md#hierarchie).
//
// Prod-Lauf «Ohne Geld» (29.11.2026): 68 Orte flach — Küchenzelt/Zeltdorf, Bahnhof Zoo/Berlin,
// Sachsenhausen/Frankfurt standen unverbunden nebeneinander.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ORTE_SCHEMA, ORTE_RULES } from '../../public/js/prompts/komplett/schema-strings.js';
import * as schemas from '../../public/js/prompts/komplett/schemas.js';
import { buildOrteGapPrompt } from '../../public/js/prompts/komplett/extraktion/messages.js';
import { buildLocationsConsolidationPrompt } from '../../public/js/prompts/komplett/konsolidierung.js';

test('Format-Beispiel und Regeln verlangen teil_von als id derselben Antwort', () => {
  assert.match(ORTE_SCHEMA, /"teil_von":/);
  assert.match(ORTE_RULES, /- teil_von: /);
  assert.match(ORTE_RULES, /direkt umgebend/);
});

test('Orte-Schemas tragen teil_von (Pass B, kombinierte Extraktion, Konsolidierung)', () => {
  schemas._rebuildKomplettSchemas();
  const ortItem = (s) => s.properties.orte.items;
  for (const [name, s] of Object.entries({
    ORTE_PASS: schemas.SCHEMA_KOMPLETT_ORTE_PASS,
    EXTRAKTION: schemas.SCHEMA_KOMPLETT_EXTRAKTION,
    KONSOL: schemas.SCHEMA_ORTE_KONSOL,
  })) {
    assert.deepEqual(ortItem(s).properties.teil_von, { type: 'string' }, name);
  }
});

test('Orte-Gap: teil_von darf auf einen schon erfassten Ort per Name zeigen', () => {
  const p = buildOrteGapPrompt('B', ['Berlin', 'Bremen']);
  assert.match(p, /teil_von.*exakt wie in <bereits_erfasste_schauplaetze>/);
});

test('Konsolidierung bekommt den umgebenden Ort der Kapitel-Orte mit', () => {
  const p = buildLocationsConsolidationPrompt('B', [{ kapitel: 'K1', orte: [
    { name: 'Bahnhof Zoo', typ: 'gebaeude', teil_von_name: 'Berlin' }, { name: 'Berlin', typ: 'stadt' },
  ] }], []);
  assert.match(p, /- Bahnhof Zoo \(gebaeude\): [^\n]*\| Teil von: Berlin/);
  assert.doesNotMatch(p, /- Berlin \(stadt\): [^\n]*Teil von/);
});

test('Ortsname steht für sich: Gattungsname nur mit Ortsbezug, auch bei gesetztem teil_von', () => {
  // Prod 29.12.2026: mit teil_von kürzte das Modell «Hotel in Berlin» auf «Hotel».
  const regel = ORTE_RULES.split('\n').find(l => l.startsWith('- name: '));
  assert.ok(regel, 'eigene Regel für «name»');
  assert.match(regel, /ohne «teil_von»/);
  assert.match(regel, /«Hotel in Berlin», nicht «Hotel»/);
  assert.match(regel, /Eigennamen/);
});

test('Konsolidierung (grosse Bücher): Katalog-ID kommt mit, der Katalogname bleibt', () => {
  const p = buildLocationsConsolidationPrompt('B', [{ kapitel: 'K1', orte: [
    { name: 'Hotel in Berlin', typ: 'gebaeude', katalog_id: 'O7', teil_von_name: 'Berlin' }, { name: 'Berlin', typ: 'stadt' },
  ] }], []);
  assert.match(p, /- Hotel in Berlin \(gebaeude\): [^\n]*\| Katalog-ID: O7/);
  assert.doesNotMatch(p, /- Berlin \(stadt\): [^\n]*Katalog-ID/);
  const regeln = p.slice(p.indexOf('Konsolidierungs-Regeln:'));
  assert.match(regeln, /- katalog_id: die «Katalog-ID» der Eingabe unverändert übernehmen/);
  assert.match(regeln, /- name: [^\n]*mit Katalog-ID[^\n]*wortgleich/);
  assert.match(regeln, /- name: [^\n]*nicht kürzen/);
});
