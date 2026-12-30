// Unit: Prompt des Delta-Laufs (public/js/prompts/komplett/delta.js) und seine
// Vorbereitung (routes/jobs/komplett/delta/plan.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('komplett-delta-prompt');
const require = createRequire(import.meta.url);
const prompts = await import('../../public/js/prompts.js');
const cfg = JSON.parse(fs.readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
prompts.configurePrompts(cfg, 'claude');

const { EXTRACT_SYS_KEYS } = require('../../routes/jobs/komplett/signatures');
const { planDeltaBlocks, formatDeltaText, pickUmfeld } = require('../../routes/jobs/komplett/delta/plan');
const { loadDeltaBestand } = require('../../db/komplett-delta-bestand');
const { placeScenes } = require('../../db/komplett-delta-save');
const { FIGUR_FELDER, ORT_FELDER } = require('../../routes/jobs/komplett/delta/answer');
const { db } = require('../../db/connection');

const sysText = () => [].concat(prompts.getLocalePromptsForBook('de-CH', null, '').SYSTEM_KOMPLETT_DELTA_BLOCKS)
  .map(b => (typeof b === 'string' ? b : b.text)).join('\n');

test('Delta-Prompt verschiebt den Extraktions-Cache des Volllaufs nicht', () => {
  // Der Hash des Volllaufs liest genau diese Liste; stünde der Delta-Prompt darin, kostete
  // jede Wortlaut-Änderung an ihm eine volle Neuanalyse.
  const facade = fs.readFileSync(new URL('../../public/js/prompts.js', import.meta.url), 'utf8');
  const hashSrc = facade.slice(facade.indexOf('const _KOMPLETT_EXTRACT_SYSTEM_KEYS'), facade.indexOf('Pflichtaufruf beim App-Start'));
  assert.ok(hashSrc.includes('SYSTEM_KOMPLETT_EVENTS_PASS'), 'Ausschnitt trifft die Hash-Quelle');
  assert.ok(!/DELTA/.test(hashSrc));
  assert.ok(!EXTRACT_SYS_KEYS.some(k => /DELTA/.test(k)));
});

test('System-Prompt: JSON-only, Abgleich-Regeln vor den Feldregeln', () => {
  const s = sysText();
  assert.match(s, /JSON/);
  assert.ok(s.indexOf('Abgleich-Regeln') < s.indexOf('Figuren-Regeln'));
  for (const k of ['"neu"', '"geaendert"', '"weg"']) assert.ok(s.includes(k), k);
});

test('Claude bekommt das Schema nur im Prompt: es übersteigt die Grenze der API', () => {
  for (const kontext of ['', 'Ein Krimi.']) {
    const blocks = prompts.getLocalePromptsForBook('de-CH', null, kontext).SYSTEM_KOMPLETT_DELTA_BLOCKS;
    assert.ok(Array.isArray(blocks) && blocks[0].schemaInPrompt === true, kontext);
  }
  // Ohne erzwungene Form muss der Prompt sagen, dass leere Listen dastehen.
  assert.match(sysText(), /Leere Listen als \[\] ausgeben/);
});

test('Ereignis-Regeln passen zum Format: ein Eintrag mit Figurenliste statt eine Liste je Figur', () => {
  const s = sysText();
  assert.match(s, /VOLLSTÄNDIGKEIT vor Kürze/);
  assert.match(s, /UNBEKANNT HEISST null/);
  assert.ok(!/WORTGLEICH formulieren/.test(s) && !/Nur Figuren ausgeben die mindestens ein Ereignis/.test(s));
});

test('Schema und Prompt nennen dieselben Bereiche und Felder', () => {
  const S = prompts.SCHEMA_KOMPLETT_DELTA;
  assert.deepEqual(Object.keys(S.properties), ['neu', 'geaendert', 'weg', 'songs_im_text']);
  assert.deepEqual(Object.keys(S.properties.neu.properties),
    ['figuren', 'orte', 'songs', 'szenen', 'ereignisse', 'fakten', 'beziehungen']);
  assert.deepEqual(Object.keys(S.properties.geaendert.properties), ['figuren', 'orte', 'szenen', 'ereignisse', 'fakten', 'beziehungen']);
  assert.deepEqual(S.properties.geaendert.properties.figuren.items.properties.feld.enum, prompts.DELTA_FIGUR_FELDER);
  const s = sysText();
  for (const k of Object.keys(S.properties.neu.properties)) assert.ok(s.includes(`"${k}"`), k);
  assert.ok(s.includes(prompts.DELTA_FIGUR_FELDER.join('|')));
});

test('Figurenprofil wächst mit: Wesentliches aus neuen Abschnitten ergänzt ein belegtes Feld', () => {
  const s = sysText();
  const regel = s.split('\n').find(l => l.startsWith('- geaendert.figuren ergänzen')) || '';
  for (const f of ['beschreibung', 'rolle', 'motivation', 'konflikt', 'hintergrund', 'aeusseres', 'stimme']) {
    assert.ok(regel.includes(f), f);
  }
  // Gegen das Umformulieren bei jedem Lauf: Wortlaut bleibt, Einzelmomente zählen nicht.
  assert.match(regel, /im Wortlaut/);
  assert.match(regel, /einzelner Moment/);
  // Die allgemeine Regel darf dem nicht mehr widersprechen; Schauplätze bleiben bei ihr.
  assert.doesNotMatch(s, /geaendert\.figuren und geaendert\.orte: NUR wenn/);
  assert.match(s, /geaendert\.orte: NUR wenn/);
});

test('Start-Dialog sagt, was «Nur Änderungen» an Figuren nicht erneuert', () => {
  const locale = (l) => JSON.parse(fs.readFileSync(new URL(`../../public/js/i18n/${l}.json`, import.meta.url), 'utf8'))['komplett.mode.deltaHint'];
  assert.match(locale('de'), /Entwicklung.*Schlüsselzitate.*ganze Buch/);
  assert.match(locale('en'), /development.*key quotes.*whole book/);
});

test('Server lässt genau die Felder zu, die der Prompt anbietet', () => {
  assert.deepEqual(FIGUR_FELDER, prompts.DELTA_FIGUR_FELDER);
  assert.deepEqual(ORT_FELDER, prompts.DELTA_ORT_FELDER);
});

test('placeScenes: hinter den Anker, sonst an die Leseposition des Abschnitts', () => {
  const order = [{ id: 1, page_id: 10 }, { id: 2, page_id: 10 }, { id: 3, page_id: 30 }, { id: 4, page_id: null }];
  const pos = new Map([[5, 0], [10, 1], [20, 2], [30, 3], [40, 4]]);
  const run = (...ins) => placeScenes(order, ins.map(([id, pageId, nach = null]) => ({ id, pageId, nach })), pos).map(s => s.id);
  assert.deepEqual(run([9, 10, 1]), [1, 9, 2, 3, 4]);
  assert.deepEqual(run([9, 10]), [9, 1, 2, 3, 4]);
  assert.deepEqual(run([8, 20], [9, 20]), [1, 2, 8, 9, 3, 4]);
  assert.deepEqual(run([8, 10, 2], [9, 10, 2]), [1, 2, 8, 9, 3, 4]);
  assert.deepEqual(run([9, 5]), [9, 1, 2, 3, 4]);
  assert.deepEqual(run([9, 10, 777]), [9, 1, 2, 3, 4]);
});

test('planDeltaBlocks: bündelt bis zur Grenze, teilt einen Abschnitt nie', () => {
  const p = (id, n) => ({ id, text: 'x'.repeat(n) });
  assert.deepEqual(planDeltaBlocks([p(1, 40), p(2, 50), p(3, 20), p(4, 300), p(5, 10)], 100).map(b => b.map(x => x.id)),
    [[1, 2], [3], [4], [5]]);
  assert.deepEqual(planDeltaBlocks([], 100), []);
});

test('formatDeltaText: jeder Abschnitt trägt seine Kennung', () => {
  const t = formatDeltaText([{ id: 7, title: 'Prolog', chapter_id: 1, chapter: 'Teil 1', text: 'Es war.' }]);
  assert.match(t, /<kapitel pfad="Teil 1">\n<abschnitt titel="Prolog" id="A7">\nEs war\.\n<\/abschnitt>/);
});

test('pickUmfeld: Nachbarn ohne geänderte und veraltete Angaben', () => {
  const items = [1, 2, 3, 4, 5, 6].map(i => ({ page_id: i, page_name: `S${i}`, path: ['T'], inhalt: `i${i}`, stale: i === 2 }));
  assert.deepEqual(pickUmfeld(items, new Set([3]), new Set([3, 4])).map(u => u.titel), ['S1', 'S5']);
});

test('Bestand: nur aktive Einträge dieser Abschnitte, Gepflegtes markiert', () => {
  const T = '2026-01-01T00:00:00.000Z', B = 71, U = 'delta@x.ch';
  db.prepare('INSERT INTO app_users (email) VALUES (?)').run(U);
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'B', ?, ?)").run(B, T, T);
  for (const id of [1, 2]) db.prepare('INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, ?, ?, ?)').run(id, B, `S${id}`, T);
  const fig = db.prepare('INSERT INTO figures (id, book_id, fig_id, name, beruf, user_email, updated_at, manually_edited, stale) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  fig.run(11, B, 'fig_1', 'Anna', 'Ärztin', U, T, 0, 0);
  fig.run(12, B, 'fig_2', 'Bert', 'Koch', U, T, 1, 0);
  fig.run(13, B, 'fig_3', 'Alt', null, U, T, 0, 1);
  fig.run(14, B, 'fig_4', 'Woanders', null, U, T, 0, 0);
  const scene = db.prepare('INSERT INTO figure_scenes (id, book_id, user_email, titel, wertung, page_id, stale, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  scene.run(21, B, U, 'Streit', 'stark', 1, 0, T); scene.run(22, B, U, 'Fremd', 'stark', 2, 0, T); scene.run(23, B, U, 'Alt', 'stark', 1, 1, T);
  for (const f of [11, 12, 13]) db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (21, ?)').run(f);
  db.prepare("INSERT INTO figure_events (id, figure_id, datum, ereignis, page_id, manually_edited) VALUES (31, 11, '1987', 'Umzug nach Bern', 1, 1)").run();
  // Dasselbe Ereignis bei zwei Figuren ist im Prompt EINE Zeile unter der ersten Kennung.
  for (const [id, f] of [[32, 11], [33, 12]]) {
    db.prepare("INSERT INTO figure_events (id, figure_id, datum, ereignis, page_id) VALUES (?, ?, '1990', 'Hochzeit', 1)").run(id, f);
  }
  const fact = db.prepare("INSERT INTO world_facts (id, book_id, kategorie, subjekt, fakt, user_email, updated_at) VALUES (?, ?, 'ort', 'Bern', ?, ?, ?)");
  fact.run(41, B, 'liegt an der Aare', U, T); fact.run(42, B, 'ohne Abschnitt', U, T);
  for (const p of [1, 2]) db.prepare('INSERT INTO world_fact_pages (fact_id, page_id) VALUES (41, ?)').run(p);
  const rel = db.prepare("INSERT INTO figure_relations (id, book_id, from_fig_id, to_fig_id, typ, beschreibung, naehe, machtverhaltnis, user_email, origin) VALUES (?, ?, ?, ?, 'freund', 'Seit der Schule.', 1, -1, ?, ?)");
  rel.run(51, B, 11, 12, U, 'ki'); rel.run(52, B, 11, 14, U, 'ki'); rel.run(53, B, 12, 11, U, 'manual');

  // Schauplatz ohne Szene, der nur im Text fällt; Ausgemustertes und Fremdes bleiben draussen.
  const ort = db.prepare("INSERT INTO locations (id, book_id, loc_id, name, land, user_email, updated_at, stale) VALUES (?, ?, ?, ?, 'ch', ?, ?, ?)");
  ort.run(61, B, 'ort_1', 'Olten', U, T, 0); ort.run(62, B, 'ort_2', 'Altort', U, T, 1); ort.run(63, B, 'ort_3', 'Fremdort', U, T, 0);
  const vor = db.prepare('INSERT INTO page_location_mentions (page_id, location_id, count) VALUES (?, ?, 1)');
  vor.run(1, 61); vor.run(1, 62); vor.run(2, 63);

  const b = loadDeltaBestand(B, U, [1]);
  assert.deepEqual(b.orte.map(o => o.id), [61], 'Schauplätze aus dem Erwähnungsindex');
  assert.deepEqual(b.szenen.map(s => [s.id, s.figuren]), [[21, [11, 12]]]);
  assert.deepEqual(b.fakten.map(f => [f.id, f.page_ids]), [[41, [1]]], 'nur Belege dieses Blocks');
  assert.deepEqual(b.ereignisse.map(e => [e.id, e.ids, e.figuren]), [[31, [31], [11]], [32, [32, 33], [11, 12]]]);
  assert.deepEqual(b.figuren.map(f => f.id), [11, 12]);

  const txt = prompts.buildKomplettDeltaPrompt({ bookName: 'B', katalogBlock: 'K11: Anna', bestand: b, text: '<abschnitt/>' });
  assert.match(txt, /S21 \[A1\] Streit \| stark \| K11, K12/);
  assert.match(txt, /F41 \[A1\] ort \| Bern \| liegt an der Aare/);
  assert.match(txt, /E31 \[A1\] K11 \| 1987 \|.*Umzug nach Bern \[vom Autor gepflegt\]/);
  // Beziehungen: im Bestand nur jene zwischen Figuren dieser Abschnitte, sonst als Paar.
  assert.match(txt, /B51 K11 → K12 \| freund \| naehe 1 \| machtverhaltnis -1 \| Seit der Schule\.\n/);
  assert.match(txt, /B53 K12 → K11 \|.*\[vom Autor gepflegt\]/);
  assert.ok(!txt.includes('B52') && txt.includes('K11 → K14: freund'));
  assert.match(txt, /E32 \[A1\] K11, K12 \| 1990 \|.*Hochzeit\n/);
  assert.match(txt, /K11 Anna\n {2}beruf: Ärztin\n {2}wohnadresse: \(leer\)/);
  // Gepflegte Figur: keine Felder zeigen — das Modell soll nichts daran abgleichen.
  assert.match(txt, /K12 Bert \[vom Autor gepflegt\]\n/);
  assert.ok(!txt.includes('Koch') && !txt.includes('Woanders') && !txt.includes('Fremd') && !txt.includes('<umfeld>'));
});

test('Bestand: ein einzelnes geschütztes Feld trägt den Zusatz, die übrigen bleiben prüfbar', () => {
  const bestand = { szenen: [], ereignisse: [], fakten: [], beziehungen: [], orte: [], songs: [],
    figuren: [{ id: 12, name: 'Bert', beruf: 'Koch', motivation: 'Ruhe', geschuetzt: ['beruf'], gepflegt: false }] };
  const txt = prompts.buildKomplettDeltaPrompt({ bookName: 'B', katalogBlock: '', bestand, text: '' });
  assert.match(txt, /K12 Bert\n {2}beruf: Koch \[vom Autor gepflegt\]\n/);
  assert.match(txt, /motivation: Ruhe\n/);
  assert.match(sysText(), /hinter einem einzelnen Feld, gilt er nur für dieses Feld/);
});

test('Bestand: der Zusatz steht auch bei Schauplatz, Fakt und Beziehung am einzelnen Feld', () => {
  const bestand = { szenen: [], ereignisse: [], figuren: [], songs: [],
    orte: [{ id: 61, name: 'Olten', stimmung: 'eng', land: 'ch', geschuetzt: ['stimmung'], gepflegt: false }],
    fakten: [{ id: 41, page_ids: [1], kategorie: 'regel', subjekt: 'Turm', fakt: 'ist hoch', geschuetzt: ['kategorie'], gepflegt: false }],
    beziehungen: [{ id: 53, von: 12, zu: 11, typ: 'freund', naehe: 1, beschreibung: 'Alt.', geschuetzt: ['paar', 'naehe'], gepflegt: false, imBlock: true }] };
  const txt = prompts.buildKomplettDeltaPrompt({ bookName: 'B', katalogBlock: '', bestand, text: '' });
  assert.match(txt, /stimmung: eng \[vom Autor gepflegt\]\n {2}land: ch(\n|$)/);
  assert.match(txt, /F41 \[A1\] regel \[vom Autor gepflegt\] \| Turm \| ist hoch(\n|$)/);
  assert.match(txt, /B53 K12 → K11 \| freund \[vom Autor gepflegt\] \| naehe 1 \[vom Autor gepflegt\] \| Alt\.(\n|$)/);
  assert.match(sysText(), /Typ einer Beziehung/);
});

test('Dubletten-Urteil: die Eltern-Regel steht nur da, wenn ein Paar über die Elternrolle entstand', () => {
  const paar = { nr: 1, art: 'figur', a: { name: 'Annas Vater', beschreibung: 'Elternteil von Anna.' }, b: { name: 'Adam', beschreibung: 'Elternteil von Anna.' } };
  assert.doesNotMatch(prompts.buildDeltaDublettenPrompt('B', [paar]), /Stief-/);
  assert.match(prompts.buildDeltaDublettenPrompt('B', [{ ...paar, eltern: true }]), /Stief-, Schwieger-/);
});
