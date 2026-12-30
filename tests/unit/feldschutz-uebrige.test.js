'use strict';
// Feld-Schutz ausserhalb der Figuren (db/manual-fields.js, Migration 433): Zeitstrahl-Ereignisse,
// Buchfakten, Beziehungen und das Zusammenführen von Schauplätzen. Die Analyse lässt genau
// stehen, was der Autor geändert hat, und pflegt den Rest derselben Zeile weiter.
const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('feldschutz-uebrige');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveZeitstrahlEvents, listZeitstrahlEvents } = require('../../db/zeitstrahl');
const { patchZeitstrahlEvent, validateEventPatch, resetZeitstrahlEvent } = require('../../db/zeitstrahl-patch');
const { saveFaktenToDb, listWorldFacts, listFactSuppressions } = require('../../db/world-facts');
const { updateWorldFact, deleteWorldFact, createWorldFact } = require('../../db/world-facts-edit');
const { saveFigurenToDb, listFigurenWithDetails, updateFigurenSoziogramm } = require('../../db/figures');
const { retargetFigureRelation } = require('../../db/figures/relation-edits');
const { mergeLocations } = require('../../db/entity-merge');
const { loadDeltaBestand } = require('../../db/komplett-delta-bestand');
const { factKey } = require('../../lib/world-fact-key');
const { eventModel } = require('../../lib/esm-bridge');

const U = 'feld2@x.ch', T = '2026-01-01T00:00:00.000Z';
let nextBook = 6400, groupKey;
test.before(async () => {
  ({ eventGroupKey: groupKey } = await eventModel());
  db.prepare('INSERT INTO app_users (email) VALUES (?)').run(U);
});

function newBook() {
  const b = nextBook++;
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)').run(b, `B${b}`, T, T, U);
  for (const i of [1, 2]) {
    db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)').run(b * 10 + i, b, `Kapitel ${i}`, i, T);
    db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, updated_at) VALUES (?, ?, ?, ?, ?)').run(b * 10 + i, b, b * 10 + i, `S${i}`, T);
  }
  return b;
}

// ── Zeitstrahl ───────────────────────────────────────────────────────────────
const EV = (o = {}) => ({ datum_label: '1985', datum_year: 1985, ereignis: 'Anna zieht nach Bern', typ: 'persoenlich', subtyp: 'umzug', bedeutung: 'KI A', ...o });
const zLauf = (b, ...evs) => saveZeitstrahlEvents(b, U, evs, {}, null, { groupKey });
const zRows = (b) => db.prepare('SELECT * FROM zeitstrahl_events WHERE book_id = ? ORDER BY id').all(b);
const zEdit = (b, fields) => patchZeitstrahlEvent(b, U, zRows(b)[0].id, validateEventPatch({ fields }).fields, groupKey);
const anker = (id) => db.prepare('SELECT chapter_id FROM zeitstrahl_event_chapters WHERE event_id = ? ORDER BY 1').all(id).map(r => r.chapter_id);

test('Ereignis: nur der Text geändert, Bedeutung, Kategorie und Anker folgen der Analyse', () => {
  const b = newBook();
  zLauf(b, EV({ chapter_ids: [b * 10 + 1] }));
  const { id } = zRows(b)[0];
  zEdit(b, { ereignis: 'Anna zieht nach Basel' });
  assert.deepEqual(listZeitstrahlEvents(b, U)[0].manual_fields, ['ereignis']);
  zLauf(b, EV({ bedeutung: 'KI B', subtyp: 'reise', chapter_ids: [b * 10 + 2] }));
  const rows = zRows(b);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].id, rows[0].ereignis, rows[0].bedeutung, rows[0].subtyp], [id, 'Anna zieht nach Basel', 'KI B', 'reise']);
  assert.deepEqual(anker(id), [b * 10 + 2]);
});

test('Ereignis: leerer Analysewert löscht die bekannte Bedeutung nicht', () => {
  const b = newBook();
  zLauf(b, EV());
  zEdit(b, { ereignis: 'Anders' });
  zLauf(b, EV({ bedeutung: '' }));
  assert.equal(zRows(b)[0].bedeutung, 'KI A');
});

test('Ereignis: Text gepflegt, die Analyse datiert um: Datum folgt, kein Doppel', () => {
  const b = newBook();
  zLauf(b, EV());
  zEdit(b, { ereignis: 'Anna zieht nach Basel' });
  for (let i = 0; i < 2; i++) zLauf(b, EV({ datum_label: '1987', datum_year: 1987 }));
  assert.deepEqual(zRows(b).map(r => [r.ereignis, r.datum_year]), [['Anna zieht nach Basel', 1987]]);
});

test('Ereignis: Datum gepflegt, die Analyse datiert um: Datum bleibt, kein Doppel', () => {
  const b = newBook();
  zLauf(b, EV());
  zEdit(b, { datum: '1986', datum_label: '1986' });
  zLauf(b, EV({ datum_label: '1987', datum_year: 1987, bedeutung: 'KI B' }));
  assert.deepEqual(zRows(b).map(r => [r.datum_year, r.datum_label, r.bedeutung]), [[1986, '1986', 'KI B']]);
});

test('Ereignis: gleichnamiges anderes Ereignis, das es vorher schon gab, wird nicht vereinnahmt', () => {
  const b = newBook();
  zLauf(b, EV({ ereignis: 'Hochzeit' }), EV({ ereignis: 'Hochzeit', datum_label: '2005', datum_year: 2005 }));
  zEdit(b, { bedeutung: 'Meine' });
  zLauf(b, EV({ ereignis: 'Hochzeit', datum_label: '2005', datum_year: 2005 }));
  assert.deepEqual(zRows(b).map(r => [r.datum_year, r.bedeutung]), [[1985, 'Meine'], [2005, 'KI A']]);
});

test('Ereignis: ohne Feldliste (Altbestand) bleiben alle Angaben; Verwerfen räumt die Liste', () => {
  const b = newBook();
  zLauf(b, EV());
  zEdit(b, { ereignis: 'Anders' });
  db.prepare('UPDATE zeitstrahl_events SET manual_fields = NULL WHERE book_id = ?').run(b);
  zLauf(b, EV({ bedeutung: 'KI B' }));
  assert.equal(zRows(b)[0].bedeutung, 'KI A');
  zEdit(b, { bedeutung: 'Meine' });
  resetZeitstrahlEvent(b, U, zRows(b)[0].id);
  assert.deepEqual([zRows(b)[0].manually_edited, zRows(b)[0].manual_fields], [0, null]);
});

// ── Buchfakten ───────────────────────────────────────────────────────────────
const F = (o = {}) => ({ kategorie: 'ort', subjekt: 'Turm', fakt: 'hat neun Stockwerke', ...o });
const fLauf = (b, list, opts) => saveFaktenToDb(b, [{ kapitel: 'Kapitel 1', fakten: list }], U, { 'Kapitel 1': b * 10 + 1 }, opts);
const fRows = (b) => db.prepare('SELECT * FROM world_facts WHERE book_id = ? ORDER BY id').all(b);

test('Buchfakt: nur die Aussage geändert, die Kategorie folgt der Analyse', () => {
  const b = newBook();
  fLauf(b, [F()]);
  updateWorldFact(b, U, fRows(b)[0].id, { ...F({ fakt: 'hat zehn Stockwerke' }), chapter_ids: [] });
  assert.deepEqual(listWorldFacts(b, U, { withManual: true })[0].manual_fields, ['fakt', 'subjekt']);
  fLauf(b, [F({ kategorie: 'regel' })]);
  assert.deepEqual(fRows(b).map(r => [r.fakt, r.kategorie]), [['hat zehn Stockwerke', 'regel']]);
});

test('Buchfakt: nur die Kategorie geändert, der Wortlaut folgt der Analyse', () => {
  const b = newBook();
  fLauf(b, [F()]);
  const { id } = fRows(b)[0];
  updateWorldFact(b, U, id, F({ kategorie: 'regel' }));
  const neu = F({ fakt: 'zählt neun Stockwerke' });
  fLauf(b, [neu], { matches: new Map([[factKey(neu.subjekt, neu.fakt), { target: id, score: 0.9 }]]) });
  assert.deepEqual(fRows(b).map(r => [r.id, r.fakt, r.kategorie]), [[id, 'zählt neun Stockwerke', 'regel']]);
  // Steht die bisherige Aussage weiter da, gewinnt sie gegen eine ähnliche.
  fLauf(b, [F(), neu], { matches: new Map([[factKey('Turm', F().fakt), { target: id, score: 0.9 }]]) });
  assert.equal(fRows(b)[0].fakt, 'zählt neun Stockwerke');
});

test('Buchfakt: unverändert gespeichert schützt nichts; Kapitel allein lassen den Wortlaut frei', () => {
  const b = newBook();
  fLauf(b, [F()]);
  const { id } = fRows(b)[0];
  updateWorldFact(b, U, id, { ...F(), chapter_ids: [] });
  assert.equal(fRows(b)[0].manually_edited, 0);
  updateWorldFact(b, U, id, { ...F(), chapter_ids: [b * 10 + 2] });
  assert.deepEqual([fRows(b)[0].manually_edited, fRows(b)[0].manual_fields], [1, '["kapitel"]']);
  fLauf(b, [F({ kategorie: 'regel' })]);
  assert.equal(fRows(b)[0].kategorie, 'regel');
  updateWorldFact(b, U, id, { chapter_ids: [] });
  assert.equal(fRows(b)[0].manually_edited, 0, 'letzter Kapitel-Bezug entfernt: wieder ein Fakt der Analyse');
});

test('Buchfakt: Löschen verwirft die Aussage der Analyse auch nach einer Kategorie-Änderung', () => {
  const b = newBook();
  fLauf(b, [F()]);
  updateWorldFact(b, U, fRows(b)[0].id, { kategorie: 'regel' });
  deleteWorldFact(b, U, fRows(b)[0].id);
  assert.equal(listFactSuppressions(b, U).length, 1);
  fLauf(b, [F()]);
  assert.deepEqual(fRows(b), []);
});

test('Buchfakt: selbst angelegt schützt alles', () => {
  const b = newBook();
  createWorldFact(b, U, F({ kategorie: 'regel' }));
  fLauf(b, [F()]);
  assert.deepEqual(fRows(b).map(r => r.kategorie), ['regel']);
});

// ── Beziehungen ──────────────────────────────────────────────────────────────
const fig = (n, name, bz = []) => ({ id: `fig_${n}`, name, typ: 'nebenfigur', beziehungen: bz });
const bz = (n, typ, o = {}) => ({ figur_id: `fig_${n}`, typ, beschreibung: 'KI A', machtverhaltnis: 1, naehe: 1, ...o });
const rLauf = (b, ...rel) => saveFigurenToDb(b, [fig(1, 'Anna', rel), fig(2, 'Bert'), fig(3, 'Clara')], U, null, { onMissing: 'stale' });
const rRow = (b) => db.prepare('SELECT * FROM figure_relations WHERE book_id = ? ORDER BY id').all(b);

test('Beziehung umgehängt: Paar und Typ bleiben, Beschreibung und Nähe folgen der Analyse', () => {
  const b = newBook();
  rLauf(b, bz(2, 'freund'));
  const clara = db.prepare("SELECT fig_id FROM figures WHERE book_id = ? AND name = 'Clara'").pluck().get(b);
  retargetFigureRelation(b, U, rRow(b)[0].id, clara);
  const vorher = rRow(b)[0];
  rLauf(b, bz(3, 'freund', { beschreibung: 'KI B', naehe: 2, machtverhaltnis: null }));
  const [r, ...rest] = rRow(b);
  assert.equal(rest.length, 0);
  assert.deepEqual([r.id, r.to_fig_id, r.origin, r.beschreibung, r.naehe, r.machtverhaltnis], [vorher.id, vorher.to_fig_id, 'manual', 'KI B', 2, 1]);
  // Ein anderer Typ am selben Paar bleibt gesperrt.
  rLauf(b, bz(3, 'feind', { beschreibung: 'KI C' }));
  assert.deepEqual(rRow(b).map(x => [x.typ, x.beschreibung]), [['freund', 'KI B']]);
});

test('Beziehung im Katalog-PUT geändert: nur das geänderte Feld ist geschützt, auch im Soziogramm-Nachlauf', () => {
  const b = newBook();
  rLauf(b, bz(2, 'freund'));
  const kat = listFigurenWithDetails(b, U).figuren;
  kat.find(f => f.name === 'Anna').beziehungen[0].beschreibung = 'Meine';
  saveFigurenToDb(b, kat, U, null, { matchBy: 'figId', onMissing: 'delete' });
  rLauf(b, bz(2, 'freund', { beschreibung: 'KI B', naehe: 2, machtverhaltnis: 2 }));
  assert.deepEqual(rRow(b).map(r => [r.beschreibung, r.naehe, r.machtverhaltnis]), [['Meine', 2, 2]]);
  const id = (n) => db.prepare('SELECT fig_id FROM figures WHERE book_id = ? AND name = ?').pluck().get(b, n);
  updateFigurenSoziogramm(b, [], [{ from_fig_id: id('Anna'), to_fig_id: id('Bert'), machtverhaltnis: -1 }], U);
  assert.equal(rRow(b)[0].machtverhaltnis, -1);
  db.prepare('UPDATE figure_relations SET manual_fields = NULL WHERE book_id = ?').run(b);
  updateFigurenSoziogramm(b, [], [{ from_fig_id: id('Anna'), to_fig_id: id('Bert'), machtverhaltnis: 2 }], U);
  assert.equal(rRow(b)[0].machtverhaltnis, -1, 'Altbestand ohne Feldliste schützt alles');
});

test('Beziehung: die Gegenrichtung der Analyse dreht das Machtverhältnis', () => {
  const b = newBook();
  rLauf(b, bz(2, 'elternteil', { machtverhaltnis: 2 }));
  db.prepare(`UPDATE figure_relations SET origin = 'manual', manual_fields = '["paar"]' WHERE book_id = ?`).run(b);
  saveFigurenToDb(b, [fig(1, 'Anna'), fig(2, 'Bert', [bz(1, 'kind', { machtverhaltnis: -1 })])], U, null, { onMissing: 'stale' });
  assert.deepEqual(rRow(b).map(r => [r.typ, r.machtverhaltnis]), [['elternteil', 1]]);
});

// ── Schauplätze ──────────────────────────────────────────────────────────────
test('Schauplätze zusammenführen: nachgefüllte, in der Quelle geschützte Felder bleiben geschützt', () => {
  const b = newBook();
  const ins = db.prepare(`INSERT INTO locations (book_id, loc_id, name, typ, beschreibung, user_email, updated_at, manually_edited, manual_fields)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const q = Number(ins.run(b, 'ort_1', 'Alt', 'raum', 'Meine', U, T, 1, '["beschreibung"]').lastInsertRowid);
  const z = Number(ins.run(b, 'ort_2', 'Neu', null, null, U, T, 0, null).lastInsertRowid);
  mergeLocations(b, U, q, z);
  const r = db.prepare('SELECT typ, beschreibung, manually_edited, manual_fields FROM locations WHERE id = ?').get(z);
  assert.deepEqual(r, { typ: 'raum', beschreibung: 'Meine', manually_edited: 1, manual_fields: '["beschreibung"]' });
});

// ── Delta-Bestand ────────────────────────────────────────────────────────────
test('Delta-Bestand: Schauplatz, Fakt und Beziehung nennen ihre geschützten Felder', () => {
  const b = newBook(), p = b * 10 + 1;
  const o = db.prepare(`INSERT INTO locations (book_id, loc_id, name, stimmung, user_email, updated_at, manually_edited, manual_fields) VALUES (?, ?, 'O', 'eng', ?, ?, 1, ?)`);
  const orte = ['["stimmung"]', '["name"]', null].map((mf, i) => Number(o.run(b, `ort_${i}`, U, T, mf).lastInsertRowid));
  for (const id of orte) db.prepare('INSERT INTO page_location_mentions (page_id, location_id, count) VALUES (?, ?, 1)').run(p, id);
  saveFaktenToDb(b, [{ kapitel: 'Kapitel 1', fakten: [F({ seite: 'S1' }), F({ subjekt: 'Tor', seite: 'S1' })] }], U, { 'Kapitel 1': p });
  const [turm, tor] = fRows(b);
  updateWorldFact(b, U, turm.id, { kategorie: 'regel' });
  updateWorldFact(b, U, tor.id, { fakt: 'ist zu' });
  const best = loadDeltaBestand(b, U, [p]);
  assert.deepEqual(best.orte.map(x => [x.geschuetzt, x.gepflegt]), [[['stimmung'], false], [[], false], [['beschreibung', 'stimmung', 'land'], true]]);
  const fakt = (id) => best.fakten.find(x => x.id === id);
  assert.deepEqual([fakt(turm.id).geschuetzt, fakt(turm.id).gepflegt], [['kategorie'], false]);
  assert.equal(fakt(tor.id).gepflegt, true, 'fremder Wortlaut: im Ganzen gesperrt');
});
