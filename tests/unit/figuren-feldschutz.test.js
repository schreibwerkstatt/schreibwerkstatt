'use strict';
// Feld-Schutz der Figuren-Stammdaten (figures.manual_fields / ki_werte, Migration 432):
// die Analyse lässt genau die Felder stehen, die der Autor geändert hat, und pflegt alle
// übrigen weiter. Muster: Schauplätze (tests/integration/locations-manual.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figuren-feldschutz');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveFigurenToDb, listFigurenWithDetails, updateFigurenSoziogramm, planFigurenMatch } = require('../../db/figures');
const { patchFigure, restoreFigureAnalysis } = require('../../db/figures/patch');
const { mergeFigures } = require('../../db/entity-merge');
const { loadDeltaBestand } = require('../../db/komplett-delta-bestand');

const U = 'feld@x.ch', T = '2026-01-01T00:00:00.000Z';
let nextBook = 6200;
test.before(() => { db.prepare('INSERT INTO app_users (email) VALUES (?)').run(U); });

function newBook() {
  const b = nextBook++;
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)').run(b, `B${b}`, T, T, U);
  return b;
}
const anna = (o = {}) => ({ id: 'fig_1', name: 'Anna', typ: 'hauptfigur', beruf: 'Ärztin', geschlecht: 'w', geburtstag: '1970',
  beschreibung: 'KI A', sozialschicht: 'mittel', eigenschaften: ['ki-a'],
  arc: { typ: 'wandel', anfang: 'scheu', wendepunkte: [], ende: 'mutig' }, ...o });
const lauf = (b, ...figs) => saveFigurenToDb(b, figs, U, null, { onMissing: 'stale' });
const row = (b) => db.prepare('SELECT * FROM figures WHERE book_id = ? ORDER BY id').get(b);
const figId = (b) => row(b).fig_id;
const felder = (b) => listFigurenWithDetails(b, U).figuren[0].manual_fields;
const tags = (b) => db.prepare('SELECT tag FROM figure_tags WHERE figure_id = ?').all(row(b).id).map(r => r.tag);

test('nur der Beruf geändert: Beruf bleibt, alles übrige folgt der Analyse, leere Felder füllen sich', () => {
  const b = newBook();
  lauf(b, anna());
  patchFigure(b, U, figId(b), { beruf: 'Chirurgin' });
  assert.deepEqual(felder(b), ['beruf']);
  lauf(b, anna({ beruf: 'Pflegerin', beschreibung: 'KI B', motivation: 'Ruhe', geburtstag: '1971', eigenschaften: ['ki-b'] }));
  const r = row(b);
  assert.equal(r.beruf, 'Chirurgin');
  assert.equal(r.beschreibung, 'KI B');
  assert.equal(r.motivation, 'Ruhe', 'leeres Feld gefüllt');
  assert.equal(r.geburtstag, '1971');
  assert.deepEqual(tags(b), ['ki-b']);
  assert.equal(r.manually_edited, 1);
});

test('Katalog-PUT schützt nur die geänderten Felder; Eigenschaften zählen als Feld', () => {
  const b = newBook();
  lauf(b, anna());
  const kat = listFigurenWithDetails(b, U).figuren;
  kat[0].eigenschaften = ['verschwiegen'];
  saveFigurenToDb(b, kat, U, null, { matchBy: 'figId', onMissing: 'delete' });
  assert.deepEqual(felder(b), ['eigenschaften']);
  lauf(b, anna({ beruf: 'Pflegerin', eigenschaften: ['ki-b'] }));
  assert.equal(row(b).beruf, 'Pflegerin');
  assert.deepEqual(tags(b), ['verschwiegen']);
});

test('Entwicklung schützt den Bogen mit: sonst stünde ein fremder Text neben dem des Autors', () => {
  const b = newBook();
  lauf(b, anna());
  const arc = row(b).arc;
  patchFigure(b, U, figId(b), { entwicklung: 'Lernt Nein sagen.' });
  assert.deepEqual(felder(b), ['entwicklung'], 'arc ist kein eigenes Feld der Oberfläche');
  lauf(b, anna({ arc: { typ: 'fall', anfang: 'x', wendepunkte: [], ende: 'y' } }));
  assert.equal(row(b).entwicklung, 'Lernt Nein sagen.');
  assert.equal(row(b).arc, arc);
});

test('Bestand ohne Feldliste (manually_edited allein) bleibt ganz geschützt', () => {
  const b = newBook();
  lauf(b, anna());
  db.prepare('UPDATE figures SET manually_edited = 1, manual_fields = NULL WHERE book_id = ?').run(b);
  lauf(b, anna({ beruf: 'Pflegerin', beschreibung: 'KI B' }));
  assert.equal(row(b).beruf, 'Ärztin');
  assert.equal(row(b).beschreibung, 'KI A');
  assert.ok(felder(b).includes('beschreibung') && felder(b).includes('eigenschaften'));
});

test('Analyse-Wert übernehmen: gibt das Feld frei und schreibt den letzten Analysewert', () => {
  const b = newBook();
  lauf(b, anna());
  patchFigure(b, U, figId(b), { beruf: 'Chirurgin', beschreibung: 'Autor' });
  // Direkt nach der Korrektur: der Wert davor war der Analysewert.
  assert.deepEqual(restoreFigureAnalysis(b, U, figId(b), ['beschreibung']).restored, ['beschreibung']);
  assert.equal(row(b).beschreibung, 'KI A');
  assert.deepEqual(felder(b), ['beruf']);
  // Nach einem Lauf: der Wert des Laufs. Ein leerer Lauf-Wert löscht den bekannten nicht.
  lauf(b, anna({ beruf: 'Pflegerin' }));
  lauf(b, anna({ beruf: '' }));
  restoreFigureAnalysis(b, U, figId(b), null);
  const r = row(b);
  assert.equal(r.beruf, 'Pflegerin');
  assert.equal(r.manually_edited, 0);
  assert.equal(r.manual_fields, null);
  lauf(b, anna({ beruf: 'Hebamme' }));
  assert.equal(row(b).beruf, 'Hebamme', 'danach pflegt wieder die Analyse');
});

test('Übernehmen: Name, Eigenschaften, unbekannter Wert, nie gefundene Figur, falsche Zeile', () => {
  const b = newBook();
  lauf(b, anna());
  patchFigure(b, U, figId(b), { name: 'Eva' });
  assert.equal(restoreFigureAnalysis(b, U, figId(b), ['name']).nameChanged, true);
  assert.equal(row(b).name, 'Anna');

  db.prepare('UPDATE figures SET manually_edited = 1, manual_fields = NULL, beruf = ? WHERE book_id = ?').run('Alt', b);
  const u = restoreFigureAnalysis(b, U, figId(b), ['beruf']);
  assert.deepEqual([u.restored, u.unprotected, row(b).beruf], [[], ['beruf'], 'Alt'], 'unbekannt → Text bleibt bis zum nächsten Lauf');
  assert.ok(!felder(b).includes('beruf') && felder(b).includes('beschreibung'), 'nur dieses Feld frei');
  lauf(b, anna({ beruf: 'Pflegerin', eigenschaften: ['ki-b'] }));
  assert.equal(row(b).beruf, 'Pflegerin');
  restoreFigureAnalysis(b, U, figId(b), ['eigenschaften']);
  assert.deepEqual(tags(b), ['ki-b']);

  assert.deepEqual(restoreFigureAnalysis(b, U, figId(b), null, { expectId: 999999 }), { conflict: true });
  assert.equal(restoreFigureAnalysis(b, U, 'nope', null), null);
  const c = newBook();
  saveFigurenToDb(c, [{ id: 'fig_1', name: 'Handgemacht' }], U, null, { matchBy: 'figId', onMissing: 'delete' });
  assert.deepEqual(restoreFigureAnalysis(c, U, figId(c), null), { noAnalysis: true });
});

test('Soziogramm-Nachlauf: nur eine geschützte Sozialschicht bleibt', () => {
  const b = newBook();
  lauf(b, anna());
  patchFigure(b, U, figId(b), { beruf: 'Chirurgin' });
  updateFigurenSoziogramm(b, [{ fig_id: figId(b), sozialschicht: 'ober' }], [], U);
  assert.equal(row(b).sozialschicht, 'ober');
  patchFigure(b, U, figId(b), { sozialschicht: 'unter' });
  updateFigurenSoziogramm(b, [{ fig_id: figId(b), sozialschicht: 'mittel' }], [], U);
  assert.equal(row(b).sozialschicht, 'unter');
  restoreFigureAnalysis(b, U, figId(b), ['sozialschicht']);
  assert.equal(row(b).sozialschicht, 'mittel', 'Soziogramm-Wert ist der letzte Analysewert');
});

test('Abgleich misst gegen den Analysewert nur, wo der Autor das Geburtsdatum geändert hat', () => {
  const b = newBook();
  lauf(b, anna({ geburtstag: '1960' }));
  patchFigure(b, U, figId(b), { beruf: 'Chirurgin' });
  lauf(b, anna({ geburtstag: '' }));                         // Lauf ohne Datum: 1960 bleibt stehen
  patchFigure(b, U, figId(b), { geburtstag: '1965' });
  assert.equal(row(b).ki_geburtstag, '1960', 'bisheriger Wert gesichert');
  assert.ok(planFigurenMatch(b, [anna({ geburtstag: '1960' })], U).matchOf.has(0));
});

test('Zusammenführen: das Ziel erbt den Schutz nur für nachgefüllte, geschützte Felder', () => {
  const b = newBook();
  lauf(b, anna({ beruf: '', beschreibung: 'Ziel' }), { id: 'fig_2', name: 'Bert', beruf: 'Koch', wohnadresse: 'Bern' });
  const [ziel, quelle] = db.prepare('SELECT id, fig_id FROM figures WHERE book_id = ? ORDER BY id').all(b);
  patchFigure(b, U, quelle.fig_id, { beruf: 'Konditor', beschreibung: 'Quelle' });
  mergeFigures(b, U, quelle.id, ziel.id);
  assert.deepEqual(felder(b), ['beruf']);
  assert.equal(row(b).beschreibung, 'Ziel');
});

test('Delta-Bestand nennt die geschützten Felder; ganz geschützt heisst gepflegt', () => {
  const b = newBook();
  const p = 620001;
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, ?, ?, ?)').run(p, b, 'S', T);
  lauf(b, anna());
  db.prepare('INSERT INTO page_figure_mentions (page_id, figure_id, count) VALUES (?, ?, 1)').run(p, row(b).id);
  patchFigure(b, U, figId(b), { beruf: 'Chirurgin' });
  let f = loadDeltaBestand(b, U, [p]).figuren[0];
  assert.deepEqual([f.geschuetzt, !!f.gepflegt], [['beruf'], false]);
  db.prepare('UPDATE figures SET manual_fields = NULL WHERE book_id = ?').run(b);
  f = loadDeltaBestand(b, U, [p]).figuren[0];
  assert.equal(!!f.gepflegt, true);
});
