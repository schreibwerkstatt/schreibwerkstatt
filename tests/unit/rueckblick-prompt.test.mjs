// Unit: Tagebuch-Rückblick-Prompts + Schema (prompts/tagebuch.js).
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildRueckblickPrompt, buildRueckblickReducePrompt, SCHEMA_RUECKBLICK, SCHEMA_RUECKBLICK_SYNTH } from '../../public/js/prompts/tagebuch.js';
import { createRequire } from 'node:module';
const { mergeRueckblickFacets } = createRequire(import.meta.url)('../../routes/jobs/rueckblick-facets.js');
import { configurePrompts } from '../../public/js/prompts.js';
import { readFileSync } from 'node:fs';

// Prompt-Config laden (configurePrompts setzt _isLocal → _jsonOnly()).
const cfg = JSON.parse(readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
configurePrompts(cfg, 'claude');

const ENTRIES = [
  { datum: '2024-03-04', titel: '2024-03-04', text: 'Heute war ein guter Tag.' },
  { datum: '2024-03-15', titel: '2024-03-15', text: 'Anna besucht.' },
];

test('buildRueckblickPrompt: Zeitraum, Einträge, JSON-Only-Marker', () => {
  const p = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' });
  assert.match(p, /2024-03/);
  // Einträge als Tags mit Datum (public/js/prompts/book-text-format.js).
  assert.match(p, /<abschnitt titel="2024-03-04" datum="2024-03-04">/);
  assert.match(p, /<abschnitt titel="2024-03-15" datum="2024-03-15">/);
  // JSON-Only-Marker (Claude-Modus) am Ende angehängt.
  assert.match(p, /ausschliesslich mit einem JSON-Objekt/);
});

test('buildRueckblickPrompt: Halluzinations-Constraint + kein Schreiben in den Text', () => {
  const p = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' });
  assert.match(p, /Erfinde nichts/);
  assert.match(p, /mit mindestens einem Eintragsdatum/);
  assert.match(p, /Schreibe NICHT in den Tagebuchtext/);
});

test('buildRueckblickPrompt: optionaler Figuren-/Orts-Kontext (Namen + Info)', () => {
  const withCtx = buildRueckblickPrompt(ENTRIES, {
    zeitraum: '2024-03',
    figuren: [{ name: 'Anna', info: 'Protagonistin, auch: Annie' }],
    orte: [{ name: 'Zürich', info: 'Stadt, Schweiz' }],
  });
  assert.match(withCtx, /Bekannte Figuren/);
  // Info nach Gedankenstrich, nie in Klammern — das Modell übernahm sonst
  // das Muster «Name (Info)» in seine Namen.
  assert.match(withCtx, /- Anna — Protagonistin, auch: Annie/);
  assert.match(withCtx, /- Zürich — Stadt, Schweiz/);
  assert.doesNotMatch(withCtx, /Anna \(/);
  const noCtx = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' });
  assert.doesNotMatch(noCtx, /Bekannte Figuren/);
});

test('buildRueckblickPrompt: nackte Namen-Strings bleiben unterstützt', () => {
  const p = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03', figuren: ['Anna'], orte: ['Zürich'] });
  assert.match(p, /- Anna\n/);
  assert.match(p, /- Zürich\n/);
});

test('buildRueckblickPrompt: vorheriger Rückblick als Entwicklungs-Kontext', () => {
  const vorblick = {
    zeitraum: '2024-02',
    result: {
      themen: [{ label: 'Umzug', haeufigkeit: 3, belege: ['2024-02-01'] }],
      personen: [{ name: 'Anna', haeufigkeit: 2 }],
      orte: [], bemerkenswerteTage: [], zusammenfassung: 'Februar war turbulent.',
    },
  };
  const p = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03', vorblick });
  assert.match(p, /<vorheriger_rueckblick zeitraum="2024-02">/);
  assert.match(p, /Themen: Umzug/);
  assert.match(p, /Februar war turbulent\./);
  // Belege des Vorblicks dürfen NICHT eingebettet sein (nur verdichtet).
  assert.doesNotMatch(p, /2024-02-01/);
  // Kein Vorblick → kein Block.
  const noVb = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' });
  assert.doesNotMatch(noVb, /vorheriger_rueckblick/);
});

test('buildRueckblickReducePrompt: vorheriger Rückblick fliesst in den Reduce', () => {
  const monthResults = [
    { monat: '2024-01', themen: [], personen: [], orte: [], bemerkenswerteTage: [], zusammenfassung: 'Januar.' },
  ];
  const vorblick = { zeitraum: '2023', result: { themen: [], personen: [], orte: [], bemerkenswerteTage: [], zusammenfassung: 'Das Vorjahr.' } };
  const p = buildRueckblickReducePrompt(monthResults, { zeitraum: '2024', vorblick });
  assert.match(p, /<vorheriger_rueckblick zeitraum="2023">/);
  assert.match(p, /Das Vorjahr\./);
});

test('buildRueckblickReducePrompt: verdichtete Facetten + Synthese-Auftrag', () => {
  const monthResults = [
    { monat: '2024-01', themen: [{ label: 'Arbeit', haeufigkeit: 2, belege: ['2024-01-03', '2024-01-10'] }], personen: [], orte: [], bemerkenswerteTage: [], zusammenfassung: 'Januar.' },
    { monat: '2024-02', themen: [], personen: [{ name: 'Anna', haeufigkeit: 1, belege: ['2024-02-01'] }], orte: [], bemerkenswerteTage: [], zusammenfassung: 'Februar.' },
  ];
  const p = buildRueckblickReducePrompt(monthResults, { zeitraum: '2024', merged: mergeRueckblickFacets(monthResults) });
  // Monats-Labels als Teil-Tag (ohne "Monat "-Präfix).
  assert.match(p, /<teilrueckblick monat="2024-01">/);
  assert.match(p, /<teilrueckblick monat="2024-02">/);
  // Facetten sind bereits gemergt und werden dem Modell final vorgelegt.
  assert.match(p, /<verdichtete_facetten/);
  assert.match(p, /- Arbeit \(2×\)/, 'Themen je Zeile, damit die Labels wörtlich zurückkommen');
  assert.match(p, /Anna \(1×\)/);
  // Synthese-Auftrag: Themen zuordnen, Tage, Zusammenfassung; Personen/Orte nicht erneut.
  assert.match(p, /bemerkenswertesten Tage/);
  assert.match(p, /Ordne die Themen-Labels/);
  assert.match(p, /Gib Personen und Orte NICHT erneut aus/);
  assert.match(p, /ausschliesslich mit einem JSON-Objekt/);
});

test('SCHEMA_RUECKBLICK: Struktur + Pflichtfelder', () => {
  assert.equal(SCHEMA_RUECKBLICK.type, 'object');
  assert.equal(SCHEMA_RUECKBLICK.additionalProperties, false);
  for (const k of ['themen', 'personen', 'orte', 'bemerkenswerteTage', 'zusammenfassung']) {
    assert.ok(SCHEMA_RUECKBLICK.properties[k], `Feld ${k} fehlt`);
    assert.ok(SCHEMA_RUECKBLICK.required.includes(k), `${k} nicht required`);
  }
  assert.equal(SCHEMA_RUECKBLICK.properties.themen.type, 'array');
  // haeufigkeit zählt der Server — nicht Teil des Modell-Outputs.
  assert.equal(SCHEMA_RUECKBLICK.properties.themen.items.properties.haeufigkeit, undefined);
  assert.equal(SCHEMA_RUECKBLICK.properties.zusammenfassung.type, 'string');
});

test('SCHEMA_RUECKBLICK: Personen + Orte tragen Datums-Belege', () => {
  for (const k of ['personen', 'orte']) {
    const item = SCHEMA_RUECKBLICK.properties[k].items;
    assert.ok(item.properties.belege, `${k}: belege-Feld fehlt`);
    assert.equal(item.properties.belege.type, 'array');
    assert.equal(item.properties.belege.items.type, 'string');
    assert.ok(item.required.includes('belege'), `${k}: belege nicht required`);
    assert.equal(item.properties.aliase.type, 'array', `${k}: aliase fehlt`);
    assert.ok(item.required.includes('aliase'), `${k}: aliase nicht required`);
    assert.equal(item.properties.haeufigkeit, undefined);
  }
});

test('buildRueckblickPrompt: Themen-Deckel, Namen ohne Klammer, Varianten in aliase', () => {
  const p = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' });
  assert.match(p, /Höchstens 8 Themen/);
  assert.match(p, /übernimm dessen Label wörtlich/);
  assert.match(p, /ohne Klammerzusatz/);
  assert.match(p, /gehören in "aliase"/);
  assert.doesNotMatch(p, /haeufigkeit/);
});

test('buildRueckblickPrompt: Personen/Orte-Belege im Output-Schema + Constraint', () => {
  const p = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' });
  // Output-Beispiel enthält belege bei personen/orte.
  assert.match(p, /"personen": \[ \{[^}]*"aliase"[^}]*"belege"/);
  assert.match(p, /"orte": +\[ \{[^}]*"aliase"[^}]*"belege"/);
  // Constraint deckt Personen/Orte explizit ab.
  assert.match(p, /jede Person, jeder Ort/);
});

test('SCHEMA_RUECKBLICK_SYNTH: Themen-Zuordnung, Tage, Zusammenfassung — keine Personen/Orte', () => {
  assert.equal(SCHEMA_RUECKBLICK_SYNTH.type, 'object');
  assert.deepEqual(Object.keys(SCHEMA_RUECKBLICK_SYNTH.properties).sort(), ['bemerkenswerteTage', 'themen', 'zusammenfassung']);
  const thema = SCHEMA_RUECKBLICK_SYNTH.properties.themen.items;
  assert.deepEqual(Object.keys(thema.properties).sort(), ['label', 'quellLabels'], 'nur Zuordnung, keine Belege/Zählung');
  assert.ok(!SCHEMA_RUECKBLICK_SYNTH.properties.personen, 'Personen kommen aus dem Merge');
  assert.ok(!SCHEMA_RUECKBLICK_SYNTH.properties.orte, 'Orte kommen aus dem Merge');
});

test('buildRueckblickReducePrompt: eigener Regelblock ohne Beleg-/Alias-Regeln der Einzel-Pässe', () => {
  const p = buildRueckblickReducePrompt([], { zeitraum: '2024', merged: { themen: [], personen: [], orte: [] } });
  assert.match(p, /quellLabels/);
  assert.match(p, /1–4 Wörter/);
  assert.doesNotMatch(p, /gehören in "aliase"/);
  assert.doesNotMatch(p, /"belege" listet ALLE/);
});

test('buildRueckblickPrompt: Label-Länge 1–4 Wörter', () => {
  assert.match(buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' }), /1–4 Wörter/);
});

test('Vorgänger über eine Lücke wird als solcher benannt', () => {
  const r = { themen: [], personen: [], orte: [], zusammenfassung: 'Früher.' };
  const direkt = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03', vorblick: { zeitraum: '2024-02', result: r } });
  const luecke = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03', vorblick: { zeitraum: '2023-11', result: r, luecke: true } });
  assert.match(direkt, /unmittelbar vorangegangenen/);
  assert.match(luecke, /Zeiträume ohne Rückblick/);
  assert.doesNotMatch(luecke, /unmittelbar vorangegangenen/);
});

const viele = (n, zeichen = 2000) => Array.from({ length: n }, (_, i) => ({ datum: `2024-03-${String(i + 1).padStart(2, '0')}`, titel: '', text: 'x'.repeat(zeichen) }));

test('Umfang folgt dem Material: Absätze und Höchstzahl bemerkenswerter Tage', () => {
  const kurz = buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' });
  assert.match(kurz, /1 kurzer Absatz/);
  assert.match(kurz, /höchstens 1, lieber weniger/);
  assert.doesNotMatch(kurz, /2–4 Absätze/);
  assert.match(buildRueckblickPrompt(viele(2, 20000), { zeitraum: '2024-03' }), /2–4 Absätze/, 'wenige, aber lange Einträge');
  const monat = buildRueckblickPrompt(viele(20), { zeitraum: '2024-03' });
  assert.match(monat, /2–4 Absätze/);
  assert.match(monat, /höchstens 5, lieber weniger/);
  const jahr = buildRueckblickReducePrompt([], { zeitraum: '2024', anzahl: 200, zeichen: 400000 });
  assert.match(jahr, /4–6 Absätze/);
  assert.match(jahr, /höchstens 10, lieber weniger/);
  assert.doesNotMatch(jahr, /2–4 Absätze/);
});

test('Beide Pässe: die schreibende Person wird nicht genannt', () => {
  for (const p of [buildRueckblickPrompt(ENTRIES, { zeitraum: '2024-03' }), buildRueckblickReducePrompt([], { zeitraum: '2024' })]) {
    assert.match(p, /Nenne die schreibende Person in "zusammenfassung" und "begruendung" nicht/);
  }
});

test('Belege übernehmen das Datum des Eintrags, auch ohne Tag', () => {
  const p = buildRueckblickPrompt([{ datum: '2006-12', titel: '2006-12 revolution', text: 'x' }], { zeitraum: '2006-12' });
  assert.match(p, /zeichengenau aus dem Attribut datum/);
  assert.match(p, /ergänze keinen Tag/);
  assert.doesNotMatch(p, /Eintragsdatum \(YYYY-MM-DD\)/);
});
