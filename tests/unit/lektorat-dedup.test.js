'use strict';
// Tests fuer die Findings-Nachbearbeitung aus routes/jobs/lektorat-filter.js.
//
// AI-Output (insb. lokale Modelle) enthaelt gelegentlich byte-gleiche
// Duplikate desselben Findings — typisch bei mehrfachem Vorkommen eines
// fehlerhaften Tokens. Da `original` fuer Replace-Logik als Match-String
// dient, reicht ein Eintrag; Duplikate muellen die Findings-Liste zu.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');

// Temp-DB, damit das Laden von lektorat.js (→ db/schema.js) keine Live-DB anfasst.
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('lektorat-dedup');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
require('../../db/migrations');

const {
  dedupFehler, validateLektoratFehler, capStylisticFehler, STYLISTIC_TYPEN, _runSig,
  effectiveStylisticCap, finalizeFehler,
} = require('../../routes/jobs/lektorat-filter');

// validateLektoratFehler filtert gegen das Typ-Set des Buchtyp-Profils (SSoT:
// public/js/prompts/lektorat-typen.js, ESM — hier nicht importierbar, weil diese
// Suite CJS ist; die Uebereinstimmung Profil <-> Server gated
// tests/unit/lektorat-typen-drift.test.mjs). Die Tests hier pruefen die UEBRIGEN
// Filter, darum ein Set, das die verwendeten Typen deckt.
const NARRATIV = new Set(['rechtschreibung', 'grammatik', 'stil', 'show_vs_tell', 'hedging']);

test('dedupFehler entfernt byte-gleiche Duplikate (gleicher typ+original+korrektur)', () => {
  const input = [
    { typ: 'rechtschreibung', original: 'warscheinlich', korrektur: 'wahrscheinlich', kontext: 'irgendwas', erklaerung: 'Tippfehler' },
    { typ: 'rechtschreibung', original: 'warscheinlich', korrektur: 'wahrscheinlich', kontext: 'irgendwas', erklaerung: 'Tippfehler' },
    { typ: 'grammatik', original: 'Plöztlich', korrektur: 'Plötzlich', kontext: 'Plöztlich fror ich', erklaerung: 'Tippfehler' },
  ];
  const out = dedupFehler(input);
  assert.equal(out.length, 2);
  assert.equal(out[0].original, 'warscheinlich');
  assert.equal(out[1].original, 'Plöztlich');
});

test('dedupFehler behaelt unterschiedliche Korrekturen fuer gleiches Original', () => {
  const input = [
    { typ: 'stil', original: 'einfach', korrektur: 'simpel', kontext: 'a', erklaerung: 'x' },
    { typ: 'stil', original: 'einfach', korrektur: 'klar', kontext: 'b', erklaerung: 'y' },
  ];
  assert.equal(dedupFehler(input).length, 2);
});

test('dedupFehler unterscheidet typen', () => {
  const input = [
    { typ: 'rechtschreibung', original: 'foo', korrektur: 'bar' },
    { typ: 'grammatik',       original: 'foo', korrektur: 'bar' },
  ];
  assert.equal(dedupFehler(input).length, 2);
});

test('dedupFehler haelt leeres/null-Korrektur-Feld stabil', () => {
  const input = [
    { typ: 'stil', original: 'foo' },
    { typ: 'stil', original: 'foo' },
    { typ: 'stil', original: 'foo', korrektur: null },
  ];
  // null/undefined kollabieren beide auf '' im Key → alle drei sind Duplikate.
  assert.equal(dedupFehler(input).length, 1);
});

test('validateLektoratFehler strippt Legacy-Feld `kontext` (PROMPTS_VERSION 16: Feld entfernt)', () => {
  const input = [
    { typ: 'rechtschreibung', original: 'foo', korrektur: 'bar', kontext: 'halluzinierter Satz', erklaerung: 'x' },
  ];
  const out = validateLektoratFehler(input, 'de-CH', NARRATIV);
  assert.equal(out.length, 1);
  assert.equal('kontext' in out[0], false, 'kontext-Feld muss entfernt sein');
  assert.equal(out[0].original, 'foo');
  assert.equal(out[0].korrektur, 'bar');
});

test('validateLektoratFehler behält Befunde, die nur Leerraum ändern', () => {
  // Absatz-Umbruch beim Sprecherwechsel und echtes Doppel-Leerzeichen sind
  // übernehmbare Befunde: auf Prod übernahm der Autor 13 von 20 solcher Befunde,
  // die Umbrüche stehen heute als eigene <p> im Text. Nur 1:1-gleiche (nach trim) fallen.
  const input = [
    { typ: 'dialogformat', original: 'fragte sie ihn. «Ja, ich komme»', korrektur: 'fragte sie ihn.\n\n«Ja, ich komme»', erklaerung: 'Sprecherwechsel braucht einen neuen Absatz.' },
    { typ: 'grammatik', original: 'Er  war nervös', korrektur: 'Er war nervös', erklaerung: 'Doppeltes Leerzeichen.' },
    { typ: 'rechtschreibung', original: 'anderes \u00A0auslöst', korrektur: 'anderes auslöst', erklaerung: 'Leerzeichen.' },
    { typ: 'grammatik', original: 'ein Geruch', korrektur: ' ein Geruch ', erklaerung: 'Gleich bis auf Rand-Leerzeichen.' },
  ];
  const out = validateLektoratFehler(input, 'de-CH', new Set([...NARRATIV, 'dialogformat']));
  assert.deepEqual(out.map(f => f.typ), ['dialogformat', 'grammatik', 'rechtschreibung']);
});

test('validateLektoratFehler verwirft Selbst-Widerruf-Einträge (DE + EN)', () => {
  const input = [
    // Echter Fehler – bleibt.
    { typ: 'grammatik', original: 'wegen dem Regen', korrektur: 'wegen des Regens', erklaerung: '«wegen» verlangt den Genitiv.' },
    // DE-Selbstwiderruf.
    { typ: 'grammatik', original: 'sassen', korrektur: 'saßen', erklaerung: 'Im Schweizer Kontext akzeptabel, kein Fehler.' },
    // EN-Selbstwiderruf (genau der gemeldete Fall): Modell zieht den Eintrag selbst zurück.
    { typ: 'grammatik', original: 'I laid my phone down', korrektur: 'I lay my phone down',
      erklaerung: '«laid» is in fact correct for transitive use, so this entry is withdrawn.' },
    // Weitere EN-Varianten.
    { typ: 'grammatik', original: 'it buzzed', korrektur: 'it buzzed', erklaerung: 'This is not an error; leave as is.' },
    { typ: 'stil', original: 'she ran fast', korrektur: 'she sprinted', erklaerung: 'No correction needed, the sentence is fine.' },
  ];
  const out = validateLektoratFehler(input, 'en-US', NARRATIV);
  assert.equal(out.length, 1, 'nur der echte Genitiv-Fehler bleibt');
  assert.equal(out[0].original, 'wegen dem Regen');
});

test('validateLektoratFehler: blosse Abschwaecher kippen keinen echten Befund', () => {
  // «möglicherweise», «vertretbar», «akzeptabel» stehen auch in echten Befunden —
  // nur als Widerrufsform («ist vertretbar») verwerfen sie einen Eintrag.
  const WISS = new Set([...NARRATIV, 'unbelegt']);
  const keep = [
    { typ: 'stil', original: 'Er ging.', korrektur: 'Er schlich.', erklaerung: 'Die Formulierung ist möglicherweise zu blass für die Szene.' },
    { typ: 'unbelegt', original: 'Die Zahl stieg stark.', korrektur: 'Die Zahl stieg.', erklaerung: 'Die Behauptung ist möglicherweise nicht belegt.' },
    { typ: 'stil', original: 'sehr sehr gross', korrektur: 'riesig', erklaerung: 'Eine vertretbare, aber schwache Doppelung; ein Wort trägt mehr.' },
    { typ: 'grammatik', original: 'wegen dem', korrektur: 'wegen des', erklaerung: 'Umgangssprachlich akzeptabel klingend, schriftsprachlich Genitiv.' },
  ];
  const drop = [
    { typ: 'grammatik', original: 'sassen', korrektur: 'sahsen', erklaerung: 'Die Schreibung ist hier vertretbar.' },
    { typ: 'stil', original: 'ging', korrektur: 'lief', erklaerung: 'Beide Varianten sind stilistisch akzeptabel.' },
  ];
  const out = validateLektoratFehler([...keep, ...drop], 'de-DE', WISS);
  assert.deepEqual(out.map(f => f.original), keep.map(f => f.original));
});

test('dedupFehler behaelt Reihenfolge des ersten Vorkommens', () => {
  const input = [
    { typ: 'stil', original: 'B' },
    { typ: 'stil', original: 'A' },
    { typ: 'stil', original: 'B' },
  ];
  const out = dedupFehler(input);
  assert.equal(out.length, 2);
  assert.equal(out[0].original, 'B');
  assert.equal(out[1].original, 'A');
});

// ── capStylisticFehler: Handler-Backstop zur Prompt-Mengen-Obergrenze ──────────

test('capStylisticFehler kappt stilistische Findings auf cap, unter cap unveraendert', () => {
  const under = Array.from({ length: 5 }, (_, i) => ({ typ: 'stil', original: `s${i}` }));
  assert.equal(capStylisticFehler(under, 20).length, 5, 'unter dem Cap: nichts entfernt');

  const over = Array.from({ length: 30 }, (_, i) => ({ typ: 'fuellwort', original: `f${i}` }));
  const out = capStylisticFehler(over, 20);
  assert.equal(out.length, 20, 'ueber dem Cap: auf 20 gekappt');
  assert.equal(out[0].original, 'f0', 'Reihenfolge erhalten, Anfang dabei');
  const idx = out.map(f => Number(f.original.slice(1)));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b), 'Array-Reihenfolge bleibt erhalten');
  assert.ok(idx[19] >= 27, 'das Ende des Textes ist vertreten, nicht nur die ersten 20');
});

test('capStylisticFehler verteilt die behaltenen Funde gleichmaessig ueber den Text', () => {
  // 40 Funde, Cap 10 → gleichmaessig gestreut, erster und letzter dabei; ohne Text
  // zaehlt die Array-Reihenfolge.
  const over = Array.from({ length: 40 }, (_, i) => ({ typ: 'stil', original: `s${i}` }));
  assert.deepEqual(capStylisticFehler(over, 10).map(f => f.original),
    ['s0', 's4', 's9', 's13', 's17', 's22', 's26', 's30', 's35', 's39']);

  // Mit Text ranken die Fundstellen von `original`, nicht die Array-Reihenfolge:
  // das Modell hat die zweite Hälfte vorne einsortiert.
  const words = Array.from({ length: 20 }, (_, i) => `wort${String(i).padStart(2, '0')}`);
  const text = words.join(' ');
  const shuffled = [...words.slice(10), ...words.slice(0, 10)].map(w => ({ typ: 'fuellwort', original: w }));
  const kept = capStylisticFehler(shuffled, 4, text).map(f => f.original).sort();
  assert.deepEqual(kept, ['wort00', 'wort06', 'wort13', 'wort19'], 'Anfang, Mitte und Ende vertreten');

  // Erste Hälfte des Abschnitts voller Funde, zweite dünn: das Ende bleibt drin.
  const dense = [
    ...Array.from({ length: 30 }, (_, i) => ({ typ: 'stil', original: `a${i}` })),
    { typ: 'stil', original: 'ende1' }, { typ: 'stil', original: 'ende2' },
  ];
  const out = capStylisticFehler(dense, 8);
  assert.equal(out.length, 8);
  assert.ok(out.some(f => f.original.startsWith('ende')), 'Funde am Abschnittsende ueberleben den Cap');
});

test('capStylisticFehler kappt mechanische/objektive Fehler NIE', () => {
  // 40 Rechtschreib- + 40 Grammatik-Fehler dürfen alle bleiben.
  const mech = [
    ...Array.from({ length: 40 }, (_, i) => ({ typ: 'rechtschreibung', original: `r${i}` })),
    ...Array.from({ length: 40 }, (_, i) => ({ typ: 'grammatik', original: `g${i}` })),
  ];
  assert.equal(capStylisticFehler(mech, 20).length, 80, 'objektive Fehler bleiben vollständig');
});

test('capStylisticFehler: Konsistenz-Typen zaehlen nicht als stilistisch', () => {
  // namenskonsistenz/figurenmerkmal/anrede/schauplatzmerkmal + tempuswechsel/perspektivbruch/
  // dialogformat sind objektiv → nicht im Cap.
  const objektiv = ['namenskonsistenz', 'figurenmerkmal', 'anrede', 'schauplatzmerkmal',
    'tempuswechsel', 'perspektivbruch', 'dialogformat']
    .flatMap(typ => Array.from({ length: 10 }, (_, i) => ({ typ, original: `${typ}${i}` })));
  assert.equal(capStylisticFehler(objektiv, 5).length, objektiv.length, 'kein Konsistenz-/Tempus-Finding gekappt');
  // Gegenprobe: keiner dieser Typen ist im STYLISTIC_TYPEN-Set.
  for (const typ of ['namenskonsistenz', 'figurenmerkmal', 'anrede', 'schauplatzmerkmal',
    'tempuswechsel', 'perspektivbruch', 'dialogformat', 'rechtschreibung', 'grammatik']) {
    assert.equal(STYLISTIC_TYPEN.has(typ), false, `${typ} darf nicht stilistisch sein`);
  }
});

test('capStylisticFehler: gemischte Liste – nur stilistische Ueberzahl faellt weg', () => {
  const input = [
    { typ: 'rechtschreibung', original: 'r1' },   // bleibt
    ...Array.from({ length: 25 }, (_, i) => ({ typ: 'stil', original: `s${i}` })),
    { typ: 'grammatik', original: 'g1' },          // bleibt
  ];
  const out = capStylisticFehler(input, 20);
  assert.equal(out.length, 22, '2 objektiv + 20 stilistisch');
  assert.equal(out.filter(f => f.typ === 'stil').length, 20);
  assert.ok(out.some(f => f.typ === 'rechtschreibung') && out.some(f => f.typ === 'grammatik'));
});

test('capStylisticFehler: nicht-Array bleibt unveraendert (defensiv)', () => {
  assert.equal(capStylisticFehler(null), null);
  assert.equal(capStylisticFehler(undefined), undefined);
});

// ── Profil-Filter: nur Typen des Buchtyp-Profils passieren ────────────────────

test('validateLektoratFehler verwirft profilfremde Typen', () => {
  const input = [
    { typ: 'grammatik',   original: 'wegen dem Regen', korrektur: 'wegen des Regens', erklaerung: 'Genitiv.' },
    { typ: 'show_vs_tell', original: 'Er war wuetend.', korrektur: 'Seine Faust traf den Tisch.', erklaerung: 'Telling.' },
    { typ: 'hedging',     original: 'moeglicherweise unter Umstaenden', korrektur: 'moeglicherweise', erklaerung: 'Stapel.' },
  ];
  // Wissenschaftliches Profil: show_vs_tell existiert dort nicht, hedging schon.
  const wissenschaft = new Set(['rechtschreibung', 'grammatik', 'stil', 'hedging']);
  const wiss = validateLektoratFehler(input, 'de-CH', wissenschaft);
  assert.deepEqual(wiss.map(f => f.typ), ['grammatik', 'hedging']);

  // Narratives Profil: umgekehrt – show_vs_tell bleibt, hedging faellt weg.
  const narrativ = new Set(['rechtschreibung', 'grammatik', 'stil', 'show_vs_tell']);
  const nar = validateLektoratFehler(input, 'de-CH', narrativ);
  assert.deepEqual(nar.map(f => f.typ), ['grammatik', 'show_vs_tell']);
});

// ── effectiveStylisticCap: Regler gilt pro 10'000 Zeichen ───────────────────

test('effectiveStylisticCap: kurz = Regler, lang proportional, gedeckelt', () => {
  assert.equal(effectiveStylisticCap(0, 10), 10, 'leer → Regler');
  assert.equal(effectiveStylisticCap(3000, 10), 10, 'kurzer Abschnitt nie unter dem Regler');
  assert.equal(effectiveStylisticCap(10000, 10), 10, 'eine Einheit = Regler');
  assert.equal(effectiveStylisticCap(14000, 10), 14, 'darueber proportional');
  assert.equal(effectiveStylisticCap(20000, 10), 20);
  assert.equal(effectiveStylisticCap(43000, 10), 43);
  assert.equal(effectiveStylisticCap(60000, 10), 50, 'Deckel 5x Regler');
  assert.equal(effectiveStylisticCap(500000, 60), 200, 'Deckel 200 (Validator-Maximum)');
  assert.equal(effectiveStylisticCap(25000, 3), 8, 'kleiner Regler skaliert mit');
  assert.equal(effectiveStylisticCap(NaN, 10), 10, 'defensiv');
});

test('finalizeFehler kappt mit der laengenabhaengigen Obergrenze des Prompt-Texts', () => {
  const words = Array.from({ length: 60 }, (_, i) => `wort${String(i).padStart(2, '0')}`);
  const fehler = words.map(w => ({ typ: 'stil', original: w, korrektur: w + 'x', erklaerung: 'e' }));
  const typen = new Set(['stil']);
  // Kurzer Text: Regler (10).
  const shortText = words.join(' ');
  assert.equal(finalizeFehler(fehler, 'de', typen, { text: shortText, excerpts: [] }).length, 10);
  // 30'000 Zeichen: dreifacher Regler (30).
  const longText = shortText + ' ' + 'x'.repeat(30000 - shortText.length - 1);
  assert.equal(longText.length, 30000);
  const out = finalizeFehler(fehler, 'de', typen, { text: longText, excerpts: [] });
  assert.equal(out.length, effectiveStylisticCap(30000));
  assert.equal(out.length, 30);
});

// ── _runSig: Lauf-Parameter in der Cache-Signatur ────────────────────────────
// Stil-Obergrenze und Pass-Aufteilung stecken in keinem Prompt-String, formen aber
// den Output — ohne sie in der Signatur lieferte der Cache nach einer Umstellung
// das Ergebnis der alten Konfiguration (z.B. beim Split-an/aus-Vergleich).
test('_runSig: Stil-Obergrenze und Split-Konfiguration aendern die Signatur', () => {
  const appSettings = require('../../lib/app-settings');
  assert.deepEqual(_runSig(false), { sc: 10, sp: '1/2' });
  assert.deepEqual(_runSig(true), { sc: 10, sp: 0 }, 'lokal splittet nie');
  appSettings.set('ai.lektorat_stylistic_cap', 5);
  assert.deepEqual(_runSig(false), { sc: 5, sp: '1/2' });
  appSettings.set('ai.lektorat_split', false);
  assert.deepEqual(_runSig(false), { sc: 5, sp: 0 });
  // `sc` ist die wirksame Obergrenze: kurze Abschnitte behalten ihre Signatur,
  // lange bekommen eine eigene.
  assert.deepEqual(_runSig(false, 'x'.repeat(8000)), { sc: 5, sp: 0 });
  assert.deepEqual(_runSig(false, 'x'.repeat(40000)), { sc: 20, sp: 0 });
});

// In Stücken (lib/lektorat-chunks.js): `ck` kommt nur bei zerlegten Abschnitten
// dazu, und `sc` ist die Summe der Stück-Obergrenzen — der Backstop darf nicht
// unter das fallen, was die Stück-Prompts zusammen erlauben.
test('_runSig/stylisticCapForText: zerlegte Abschnitte tragen ck und die Summen-Obergrenze', () => {
  const appSettings = require('../../lib/app-settings');
  const { stylisticCapForText } = require('../../routes/jobs/lektorat-filter');
  appSettings.set('ai.lektorat_split', true);
  appSettings.set('ai.lektorat_stylistic_cap', 10);
  appSettings.set('ai.lektorat_chunk_chars', 10000);
  const para = 'Ein Satz, der einen Absatz füllt. '.repeat(30).trim();   // ~1000 Zeichen
  const long = Array.from({ length: 30 }, () => para).join('\n\n');      // ~30K, 4–5 Stücke
  const short = Array.from({ length: 5 }, () => para).join('\n\n');
  assert.deepEqual(_runSig(false, short), { sc: 10, sp: '1/2' }, 'unter der Schwelle: keine Stücke, Signatur wie bisher');
  const sig = _runSig(false, long);
  assert.equal(sig.ck, '10000/7000/1500');
  const { chunkText } = require('../../lib/lektorat-chunks');
  assert.equal(sig.sc, chunkText(long).length * 10, 'jedes Stück unter 10K bringt den Reglerwert mit');
  assert.ok(sig.sc > effectiveStylisticCap(long.length));
  assert.equal(stylisticCapForText(long, { local: true }), effectiveStylisticCap(long.length), 'lokal nie in Stücken');
  assert.equal(_runSig(true, long).ck, undefined);
  appSettings.set('ai.lektorat_chunk_chars', 0);
  assert.equal(_runSig(false, long).ck, undefined, '0 = nie zerlegen');
});

// Andere Provider der Cloud-Klasse (openai-compat mit `cloud`): kein Split, lange
// Abschnitte trotzdem in Stücken. Die Signatur muss das tragen, sonst liefert der
// Cache nach der Umstellung das Split-Ergebnis; die Obergrenze ist die Stück-Summe.
test('_runSig/stylisticCapForText: openai-compat ohne Split, aber mit Stücken', () => {
  const appSettings = require('../../lib/app-settings');
  const { stylisticCapForText } = require('../../routes/jobs/lektorat-filter');
  const { chunkText } = require('../../lib/lektorat-chunks');
  appSettings.set('ai.lektorat_split', true);
  appSettings.set('ai.lektorat_stylistic_cap', 10);
  appSettings.set('ai.lektorat_chunk_chars', 10000);
  const para = 'Ein Satz, der einen Absatz füllt. '.repeat(30).trim();
  const long = Array.from({ length: 30 }, () => para).join('\n\n');
  const short = Array.from({ length: 5 }, () => para).join('\n\n');
  assert.deepEqual(_runSig(false, short, 'openai-compat'), { sc: 10, sp: 0 }, 'kein Split');
  const sig = _runSig(false, long, 'openai-compat');
  assert.equal(sig.sp, 0);
  assert.equal(sig.ck, '10000/7000/1500');
  assert.equal(sig.sc, chunkText(long).length * 10);
  assert.equal(stylisticCapForText(long, { local: false, provider: 'openai-compat' }), sig.sc);
  assert.deepEqual(_runSig(false, short), { sc: 10, sp: '1/2' }, 'Claude unverändert');
});

test('validateLektoratFehler de-CH: ss→ß fällt weg, ß→ss bleibt als echte Korrektur', () => {
  const out = validateLektoratFehler([
    { typ: 'rechtschreibung', original: 'Strasse', korrektur: 'Straße', erklaerung: 'x' },
    { typ: 'rechtschreibung', original: 'Straße', korrektur: 'Strasse', erklaerung: 'x' },
  ], 'de-CH', NARRATIV);
  assert.deepEqual(out.map(f => [f.original, f.korrektur]), [['Straße', 'Strasse']]);
});

test('finalizeFehler: kaputte Einzelbefunde fallen weg, der Rest bleibt', () => {
  const gut = { typ: 'grammatik', original: 'gieng', korrektur: 'ging', erklaerung: 'x' };
  const out = finalizeFehler([
    null, 'text', 5, [],
    { typ: 'grammatik', original: 3, korrektur: 'drei', erklaerung: 'x' },
    { typ: 'grammatik', original: 'a', korrektur: 4, erklaerung: 'x' },
    { typ: 7, original: 'b', korrektur: 'c', erklaerung: 'x' },
    gut,
  ], 'de-DE', NARRATIV);
  assert.deepEqual(out, [gut]);
});

test('postProcessFehler: Stil-Obergrenze zählt nur auffindbare Befunde', async () => {
  const { postProcessFehler } = require('../../routes/jobs/lektorat-page');
  const { countInText } = await import('../../public/js/utils/text-match.js');
  const words = Array.from({ length: 12 }, (_, i) => `Wort${i}`);
  const text = words.join(' ') + '.';
  const stil = (o) => ({ typ: 'stil', original: o, korrektur: o + 'x', erklaerung: 'blass' });
  // Drei falsch zitierte zuerst (Rang vor allen auffindbaren), dann zwölf auffindbare.
  const fehler = [stil('Fehlt1'), stil('Fehlt2'), stil('Fehlt3'), ...words.map(stil)];
  const out = postProcessFehler(fehler, {
    text, locale: 'de-DE', validTypen: NARRATIV, neighbour: { text, excerpts: [null, null] }, countInText,
  });
  assert.equal(out.dropped, 3);
  assert.equal(out.fehler.length, effectiveStylisticCap(text.length), 'Obergrenze voll mit auffindbaren Befunden');
  assert.ok(out.fehler.every(f => text.includes(f.original)));
});
