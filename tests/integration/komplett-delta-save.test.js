'use strict';
// Integration: Speicherpfad des Delta-Laufs (routes/jobs/komplett/delta/save.js).
//
// Kern-Invariante: ein Block ändert nur Einträge SEINER Abschnitte. Alles andere — andere
// Abschnitte, Gepflegtes, ein zweiter User — bleibt Zeile für Zeile gleich. Ein Fehler hier
// fällt niemandem auf: der Katalog verliert still Einträge.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

let ctx, M;
test.before(() => {
  ctx = bootstrap();
  M = {
    ...require('../../routes/jobs/komplett/delta/save'),
    ...require('../../routes/jobs/komplett/textstand'),
    ...require('../../db/komplett-delta-bestand'),
  };
});
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', U2 = 'zweite@test.dev', B = 91, T = '2026-01-01T00:00:00.000Z';
const db = () => ctx.dbSchema.db;
const log = { info(m) { log.infos.push(m); }, warn(m) { log.warnings.push(m); }, infos: [], warnings: [] };
const TEXT = 'Anna ging weiter durch das Land, und niemand sah ihr nach. ';

function seedContent(texts = {}, { ohne = [] } = {}) {
  const ids = [1, 2, 3, 4].filter(i => !ohne.includes(9100 + i));
  ctx.dbSeed.setBook({
    chapters: [{ id: 9001, book_id: B, name: 'Teil 1' }, { id: 9002, book_id: B, name: 'Teil 2' }],
    pages: ids.map(i => ({ id: 9100 + i, book_id: B, chapter_id: i < 3 ? 9001 : 9002, name: `S${i}`, updated_at: T })),
    pageBodies: Object.fromEntries(ids.map(i => [9100 + i, `<p>${TEXT}${texts[9100 + i] || ''}</p>`])),
  });
}

// Katalog mit je einem Eintrag jeder Art an S1 … S4; S2 ist der geänderte Abschnitt.
function seedCatalog(user, o) {
  const d = db();
  const fig = d.prepare('INSERT INTO figures (id, book_id, fig_id, name, beruf, beschreibung, user_email, updated_at, manually_edited, stale, ki_name, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  fig.run(o + 1, B, 'fig_1', 'Anna', 'Ärztin', 'Ruhig.', user, T, 0, 0, 'Anna', 0);
  fig.run(o + 2, B, 'fig_2', 'Bert', 'Koch', 'Laut.', user, T, 1, 0, 'Bert', 1);
  fig.run(o + 3, B, 'orphan_3', 'Dora', null, null, user, T, 0, 1, 'Dora', 2);
  const loc = d.prepare('INSERT INTO locations (id, book_id, loc_id, name, stimmung, land, user_email, updated_at, ki_name, manual_fields, manually_edited, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  loc.run(o + 1, B, 'ort_1', 'Bern', 'hell', 'ch', user, T, 'Bern', null, 0, 0);
  loc.run(o + 2, B, 'ort_2', 'Küche', 'eng', null, user, T, 'Küche', '["stimmung"]', 1, 1);
  const sc = d.prepare('INSERT INTO figure_scenes (id, book_id, user_email, titel, wertung, kommentar, sort_order, chapter_id, page_id, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const ev = d.prepare('INSERT INTO figure_events (id, figure_id, datum, ereignis, bedeutung, page_id, chapter_id, manually_edited, sort_order) VALUES (?,?,?,?,?,?,?,?,?)');
  const fa = d.prepare('INSERT INTO world_facts (id, book_id, kategorie, subjekt, fakt, seite_label, sort_order, user_email, manually_edited, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const fp = d.prepare('INSERT INTO world_fact_pages (fact_id, page_id) VALUES (?,?)');
  const fc = d.prepare('INSERT INTO world_fact_chapters (fact_id, chapter_id) VALUES (?,?)');
  for (let i = 1; i <= 4; i++) {
    const ch = i < 3 ? 9001 : 9002;
    sc.run(o + i, B, user, `Szene ${i}`, 'mittel', 'Ok.', i - 1, ch, 9100 + i, T);
    d.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?,?)').run(o + i, o + 1);
    d.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?,?)').run(o + i, o + 1);
    ev.run(o + i * 10, o + 1, '1990', `Ereignis ${i}`, 'wichtig', 9100 + i, ch, 0, i);
    fa.run(o + i, B, 'ort', 'Land', `Fakt ${i}`, `S${i}`, i, user, 0, T);
    fp.run(o + i, 9100 + i); fc.run(o + i, ch);
  }
  // S2: Ereignis zweier Figuren, gepflegtes Ereignis, gepflegter Fakt, Fakt aus zwei Kapiteln.
  ev.run(o + 21, o + 2, '1990', 'Ereignis 2', 'für Bert', 9102, 9001, 0, 1);
  ev.run(o + 22, o + 1, '1991', 'Von Hand', null, 9102, 9001, 1, 9);
  fa.run(o + 5, B, 'ort', 'Land', 'Gepflegt', null, 5, user, 1, T);
  fa.run(o + 6, B, 'ort', 'Land', 'Überall', 'S2', 6, user, 0, T);
  fp.run(o + 5, 9102); fp.run(o + 6, 9102);
  fc.run(o + 6, 9001); fc.run(o + 6, 9002);
}

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  log.infos = []; log.warnings = [];
  for (const t of ['world_facts', 'figure_scenes', 'figures', 'locations', 'songs', 'figure_relations', 'world_fact_suppressions']) {
    db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  }
  db().prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(U2);
  seedContent();
  seedCatalog(U, 1000);
  seedCatalog(U2, 5000);
});

const LEER = () => ({
  neu: { figuren: [], orte: [], songs: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [] },
  geaendert: { figuren: [], orte: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [] },
  weg: [],
});
const answer = (o) => {
  const a = LEER();
  Object.assign(a.neu, o.neu); Object.assign(a.geaendert, o.geaendert); a.weg = o.weg || [];
  return a;
};
const ev = (o) => ({ ereignis: 'E', typ: 'persoenlich', subtyp: 'sonstiges', datum: '1999', datum_label: '1999', figuren: [], ...o });
const sz = (o) => ({ titel: 'T', wertung: 'stark', kommentar: 'K.', figuren: [], orte: [], ...o });

/** S2 hat sich geändert; speichert `raw` als Antwort des Blocks. */
async function save(raw, { pageIds = [9102], texts = { 9102: 'Neu.' }, vorher = null } = {}) {
  vorher?.();
  seedContent();
  require('../../db/komplett-page-state').savePageStates(U, { clean: M.snapshotTextState((await M.detectTextChanges(B, U)).contents) });
  seedContent(texts);
  const changes = await M.detectTextChanges(B, U);
  assert.deepEqual(changes.changed.map(p => p.id), Object.keys(texts).map(Number));
  return M.saveDeltaBlock({ bookId: B, userEmail: U, raw, changes, log,
    block: { pageIds, bestand: M.loadDeltaBestand(B, U, pageIds) } });
}

const all = (sql, ...a) => db().prepare(sql).all(...a);
const get = (sql, ...a) => db().prepare(sql).get(...a);
const belege = (fact) => all('SELECT page_id FROM world_fact_pages WHERE fact_id = ? ORDER BY 1', fact).map(r => r.page_id);
/** Alles, was nicht zu S2 gehört. sort_order fehlt: Einreihen schiebt Nachbarn. */
function outside() {
  return {
    szenen: all('SELECT id, titel, wertung, kommentar, chapter_id, page_id, stale, updated_at, user_email FROM figure_scenes WHERE book_id = ? AND (page_id != 9102 OR user_email = ?) ORDER BY id', B, U2),
    sf: all('SELECT sf.* FROM scene_figures sf JOIN figure_scenes s ON s.id = sf.scene_id WHERE s.book_id = ? AND (s.page_id != 9102 OR s.user_email = ?) ORDER BY 1, 2', B, U2),
    sl: all('SELECT sl.* FROM scene_locations sl JOIN figure_scenes s ON s.id = sl.scene_id WHERE s.book_id = ? AND (s.page_id != 9102 OR s.user_email = ?) ORDER BY 1, 2', B, U2),
    events: all('SELECT e.* FROM figure_events e JOIN figures f ON f.id = e.figure_id WHERE f.book_id = ? AND (e.page_id != 9102 OR f.user_email = ? OR e.manually_edited = 1) ORDER BY e.id', B, U2),
    fakten: all(`SELECT * FROM world_facts WHERE book_id = ? AND (user_email = ? OR manually_edited = 1
      OR (id NOT IN (1002, 1006) AND id NOT IN (SELECT fact_id FROM world_fact_pages WHERE page_id = 9102))) ORDER BY id`, B, U2),
    belege: all('SELECT * FROM world_fact_pages WHERE page_id != 9102 ORDER BY 1, 2'),
    figuren: all('SELECT * FROM figures WHERE book_id = ? ORDER BY id', B),
    orte: all('SELECT * FROM locations WHERE book_id = ? ORDER BY id', B),
  };
}
const order = () => all('SELECT titel FROM figure_scenes WHERE book_id = ? AND user_email = ? AND stale = 0 ORDER BY sort_order, id', B, U).map(r => r.titel);

test('leere Antwort: nichts geändert, nur der Textstand rückt vor', async () => {
  const before = [outside(), all('SELECT * FROM world_facts WHERE book_id = ? ORDER BY id', B), order()];
  const r = await save(LEER());
  assert.deepEqual([outside(), all('SELECT * FROM world_facts WHERE book_id = ? ORDER BY id', B), order()], before);
  assert.equal(r.verworfen.length, 0);
  assert.deepEqual((await M.detectTextChanges(B, U)).changed, []);
});

test('weg: nur Einträge des Blocks, Gepflegtes und fremde Kennungen bleiben', async () => {
  const before = outside();
  const r = await save(answer({ weg: ['S1002', 'E1020', 'F1002', 'S1001', 'E1022', 'F1005', 'F1003', 'K1001', 'S5002', 'S99999', 'quatsch']
    .map(id => ({ id, grund: 'x' })) }));
  assert.deepEqual(outside(), before);
  // Szene: ausgemustert statt gelöscht (Recherche-Verknüpfungen hängen an der id).
  assert.equal(get('SELECT stale FROM figure_scenes WHERE id = 1002').stale, 1);
  // Ereignis: die Zeilen BEIDER Figuren.
  assert.deepEqual(all('SELECT id FROM figure_events WHERE id IN (1020, 1021)'), []);
  assert.equal(get('SELECT id FROM world_facts WHERE id = 1002'), undefined);
  assert.equal(r.verworfen.length, 8);
});

test('weg: ein Fakt, den ein anderes Kapitel auch belegt, bleibt dort stehen', async () => {
  await save(answer({ weg: [{ id: 'F1006', grund: 'x' }] }));
  assert.deepEqual(belege(1006), []);
  assert.deepEqual(all('SELECT chapter_id FROM world_fact_chapters WHERE fact_id = 1006'), [{ chapter_id: 9002 }]);
});

test('geaendert: dieselben Zeilen, id bleibt', async () => {
  const before = outside();
  await save(answer({ geaendert: {
    szenen: [sz({ id: 'S1002', abschnitt: 'A9102', titel: 'Anders', figuren: ['K1002'], orte: [] })],
    ereignisse: [ev({ id: 'E1020', abschnitt: 'A9102', ereignis: 'Anders', figuren: [{ id: 'K1001', bedeutung: '' }] })],
    fakten: [{ id: 'F1002', abschnitt: 'A9102', kategorie: 'regel', subjekt: 'Land', fakt: 'Anders' }],
  } }));
  assert.deepEqual(outside(), before);
  const s = get('SELECT titel, wertung, page_id, stale FROM figure_scenes WHERE id = 1002');
  assert.deepEqual(s, { titel: 'Anders', wertung: 'stark', page_id: 9102, stale: 0 });
  assert.deepEqual(all('SELECT figure_id FROM scene_figures WHERE scene_id = 1002'), [{ figure_id: 1002 }]);
  assert.deepEqual(all('SELECT * FROM scene_locations WHERE scene_id = 1002'), []);
  // Leere Bedeutung überschreibt die bekannte nicht; Bert ist nicht mehr beteiligt.
  assert.deepEqual(get('SELECT ereignis, datum_year, bedeutung FROM figure_events WHERE id = 1020'), { ereignis: 'Anders', datum_year: 1999, bedeutung: 'wichtig' });
  assert.equal(get('SELECT id FROM figure_events WHERE id = 1021'), undefined);
  assert.deepEqual(get('SELECT kategorie, fakt FROM world_facts WHERE id = 1002'), { kategorie: 'regel', fakt: 'Anders' });
});

test('geaendert mit unbekannten Figuren kostet keine Zuordnung', async () => {
  const r = await save(answer({ geaendert: {
    szenen: [sz({ id: 'S1002', abschnitt: 'A9102', titel: 'Anders', figuren: ['K777'], orte: ['Bern'] })],
    ereignisse: [ev({ id: 'E1020', abschnitt: 'A9102', ereignis: 'Anders', figuren: [{ id: 'K1001', bedeutung: 'x' }, { id: 'K777', bedeutung: '' }] })],
  } }));
  assert.deepEqual(all('SELECT figure_id FROM scene_figures WHERE scene_id = 1002'), [{ figure_id: 1001 }]);
  assert.deepEqual(all('SELECT location_id FROM scene_locations WHERE scene_id = 1002'), [{ location_id: 1001 }]);
  assert.ok(get('SELECT id FROM figure_events WHERE id = 1021'), 'Bert bleibt');
  assert.ok(r.verworfen.some(v => v.grund === 'unbekannte Kennung'));
});

// Die Antwort kürzt eine Änderung mitunter auf das, was sich geändert hat. Eine ausdrücklich
// leere Angabe leert dagegen weiterhin (Test «dieselben Zeilen, id bleibt»).
test('geaendert ohne alle Felder: nicht Genanntes bleibt stehen', async () => {
  db().prepare(`UPDATE figure_events SET typ = 'extern', subtyp = 'umzug', datum = '3. Mai 1990', datum_label = '3. Mai 1990',
    datum_year = 1990, datum_month = 5, datum_day = 3, story_tag = 4, datum_unsicher = 1 WHERE id IN (1020, 1021)`).run();
  const spalten = 'datum, datum_label, datum_year, datum_month, datum_day, story_tag, datum_unsicher, typ, subtyp';
  const vorher = get(`SELECT ${spalten} FROM figure_events WHERE id = 1020`);
  db().prepare("INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at, manually_edited, sort_order) VALUES (1008, ?, 'fig_8', 'Clara', ?, ?, 0, 9)").run(B, U, T);
  await save(answer({ geaendert: {
    szenen: [{ id: 'S1002', abschnitt: 'A9102', titel: 'Anders' }],
    ereignisse: [{ id: 'E1020', abschnitt: 'A9102', ereignis: 'Anders', figuren: ['K1001', 'K1002', 'K1008'].map(id => ({ id, bedeutung: '' })) }],
    fakten: [{ id: 'F1002', abschnitt: 'A9102', fakt: 'Anders' }],
  } }));
  assert.deepEqual(get('SELECT titel, wertung, kommentar FROM figure_scenes WHERE id = 1002'), { titel: 'Anders', wertung: 'mittel', kommentar: 'Ok.' });
  assert.deepEqual(all('SELECT figure_id FROM scene_figures WHERE scene_id = 1002'), [{ figure_id: 1001 }]);
  assert.deepEqual(all('SELECT location_id FROM scene_locations WHERE scene_id = 1002'), [{ location_id: 1001 }]);
  assert.deepEqual(all(`SELECT figure_id, ${spalten} FROM figure_events WHERE ereignis = 'Anders' ORDER BY figure_id`),
    [1001, 1002, 1008].map(figure_id => ({ figure_id, ...vorher })), 'auch die neu beteiligte Figur bekommt Datum und Typ');
  assert.deepEqual(get('SELECT kategorie, subjekt, fakt FROM world_facts WHERE id = 1002'), { kategorie: 'ort', subjekt: 'Land', fakt: 'Anders' });
});

test('geaendert ohne Pflichtfeld: Beteiligte, Text, Titel und Paar kommen aus dem Bestand, die Änderung zählt', async () => {
  rel(2001, 1001, 1002, 'freund');
  const beteiligte = all("SELECT figure_id FROM figure_events WHERE id IN (1020, 1021) ORDER BY figure_id");
  const titel = get('SELECT titel FROM figure_scenes WHERE id = 1002').titel;
  const r = await save(answer({ geaendert: {
    szenen: [{ id: 'S1002', abschnitt: 'A9102', kommentar: 'Neu.' }],
    ereignisse: [{ id: 'E1020', abschnitt: 'A9102', ereignis: 'Anders' }],
    fakten: [{ id: 'F1002', abschnitt: 'A9102', subjekt: 'Kanton' }],
    beziehungen: [{ id: 'B2001', abschnitt: 'A9102', beschreibung: 'Neu.' }],
  } }));
  assert.deepEqual(r.verworfen, []);
  assert.deepEqual(get('SELECT titel, kommentar FROM figure_scenes WHERE id = 1002'), { titel, kommentar: 'Neu.' });
  assert.deepEqual(all("SELECT figure_id FROM figure_events WHERE ereignis = 'Anders' ORDER BY figure_id"), beteiligte);
  assert.equal(get('SELECT subjekt FROM world_facts WHERE id = 1002').subjekt, 'Kanton');
  assert.deepEqual([relRow(2001).typ, relRow(2001).beschreibung], ['freund', 'Neu.']);
});

test('geaendert: ausdrücklich Leeres leert, ein genanntes Datum gilt als ganzes', async () => {
  const setze = () => db().prepare(`UPDATE figure_events SET datum = 'Mai 1990', datum_label = 'Mai 1990', datum_year = 1990, datum_month = 5,
    datum_ende_year = 1992 WHERE id IN (1020, 1021)`).run();
  const datum = () => get('SELECT datum, datum_year, datum_month, datum_ende_year FROM figure_events WHERE id = 1020');
  const mit = (o) => ({ id: 'E1020', abschnitt: 'A9102', ereignis: 'Anders', figuren: [{ id: 'K1001', bedeutung: '' }, { id: 'K1002', bedeutung: '' }], ...o });
  setze();
  await save(answer({ geaendert: { ereignisse: [mit({ datum: '2001' })], fakten: [{ id: 'F1002', abschnitt: 'A9102', subjekt: '', fakt: 'Anders' }] } }));
  assert.deepEqual(datum(), { datum: '2001', datum_year: 2001, datum_month: null, datum_ende_year: null });
  assert.equal(get('SELECT subjekt FROM world_facts WHERE id = 1002').subjekt, null);
  setze();
  await save(answer({ geaendert: { ereignisse: [mit({ datum: '', datum_label: null })] } }));
  assert.deepEqual(datum(), { datum: '', datum_year: null, datum_month: null, datum_ende_year: null });
});

test('Figuren und Schauplätze: Feld ersetzen, Gepflegtes nie', async () => {
  await save(answer({ geaendert: {
    figuren: [
      { id: 'K1001', feld: 'beruf', wert: 'Chirurgin', grund: 'g', abschnitt: 'A9102' },
      { id: 'K1001', feld: 'beschreibung', wert: '  ', grund: 'g', abschnitt: 'A9102' },
      { id: 'K1001', feld: 'name', wert: 'Eva', grund: 'g', abschnitt: 'A9102' },
      { id: 'K1002', feld: 'beruf', wert: 'Bäcker', grund: 'g', abschnitt: 'A9102' },
    ],
    orte: [
      { id: 'O1001', feld: 'land', wert: 'Schweiz', grund: 'g', abschnitt: 'A9102' },
      { id: 'O1001', feld: 'stimmung', wert: 'düster', grund: 'g', abschnitt: 'A9102' },
      { id: 'O1002', feld: 'stimmung', wert: 'weit', grund: 'g', abschnitt: 'A9102' },
    ],
  } }));
  assert.deepEqual(all('SELECT name, beruf, beschreibung, manually_edited FROM figures WHERE id IN (1001, 1002) ORDER BY id'), [
    { name: 'Anna', beruf: 'Chirurgin', beschreibung: 'Ruhig.', manually_edited: 0 },
    { name: 'Bert', beruf: 'Koch', beschreibung: 'Laut.', manually_edited: 1 },
  ]);
  assert.deepEqual(all('SELECT land, stimmung, ki_stimmung FROM locations WHERE id IN (1001, 1002) ORDER BY id'), [
    { land: 'ch', stimmung: 'düster', ki_stimmung: 'düster' }, { land: null, stimmung: 'eng', ki_stimmung: null },
  ]);
});

test('Feld-Schutz: der Autor hat nur den Beruf geändert, die übrigen Felder ändert der Lauf', async () => {
  const setze = () => db().prepare(`UPDATE figures SET manually_edited = 1, manual_fields = '["beruf"]', beruf = 'Pilotin' WHERE id = 1001`).run();
  const raw = answer({ geaendert: { figuren: [
    { id: 'K1001', feld: 'beruf', wert: 'Chirurgin', grund: 'g', abschnitt: 'A9102' },
    { id: 'K1001', feld: 'beschreibung', wert: 'Laut geworden.', grund: 'g', abschnitt: 'A9102' },
  ] } });
  setze();
  await save(raw);
  assert.deepEqual(get('SELECT beruf, beschreibung, manual_fields FROM figures WHERE id = 1001'),
    { beruf: 'Pilotin', beschreibung: 'Laut geworden.', manual_fields: '["beruf"]' });
  // Dasselbe, wenn der Autor erst nach dem Lesen des Bestands geändert hat.
  db().prepare("UPDATE figures SET manually_edited = 0, manual_fields = NULL, beruf = 'Ärztin', beschreibung = 'Ruhig.' WHERE id = 1001").run();
  const changes = await M.detectTextChanges(B, U);
  const bestand = M.loadDeltaBestand(B, U, [9102]);
  setze();
  await M.saveDeltaBlock({ bookId: B, userEmail: U, raw, changes, log, block: { pageIds: [9102], bestand } });
  assert.deepEqual(get('SELECT beruf, beschreibung FROM figures WHERE id = 1001'), { beruf: 'Pilotin', beschreibung: 'Laut geworden.' });
});

test('Feld-Schutz am Schauplatz: nur die Stimmung ist gesperrt, Beschreibung und Land ändert der Lauf', async () => {
  const r = await save(answer({ geaendert: { orte: [
    { id: 'O1002', feld: 'stimmung', wert: 'weit', grund: 'g', abschnitt: 'A9102' },
    { id: 'O1002', feld: 'beschreibung', wert: 'Mit Herd.', grund: 'g', abschnitt: 'A9102' },
  ] } }), { vorher: () => db().prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (1002, 1002)').run() });
  assert.deepEqual(get('SELECT stimmung, beschreibung, manual_fields FROM locations WHERE id = 1002'),
    { stimmung: 'eng', beschreibung: 'Mit Herd.', manual_fields: '["stimmung"]' });
  assert.deepEqual(r.verworfen.map(v => v.grund), ['stimmung vom Autor gepflegt']);
});

test('Feld-Schutz am Fakt: nur die Kategorie ist gesperrt, der Wortlaut folgt; «weg» löst Belege, die Zeile bleibt', async () => {
  const schuetze = () => db().prepare(`UPDATE world_facts SET manually_edited = 1, manual_fields = '["kategorie"]', kategorie = 'regel' WHERE id = 1002`).run();
  await save(answer({ geaendert: { fakten: [{ id: 'F1002', abschnitt: 'A9102', kategorie: 'objekt', subjekt: 'Land', fakt: 'Anders' }] } }), { vorher: schuetze });
  assert.deepEqual(get('SELECT kategorie, fakt, manual_fields FROM world_facts WHERE id = 1002'), { kategorie: 'regel', fakt: 'Anders', manual_fields: '["kategorie"]' });
  await save(answer({ weg: [{ id: 'F1002', grund: 'x' }] }));
  assert.ok(get('SELECT id FROM world_facts WHERE id = 1002'));
  assert.deepEqual(belege(1002), []);
});

test('Feld-Schutz am Fakt: den neuen Wortlaut gibt es schon, die gepflegte Zeile bleibt unberührt', async () => {
  const vorher = () => db().prepare(`UPDATE world_facts SET manually_edited = 1, manual_fields = '["kategorie"]' WHERE id = 1002`).run();
  await save(answer({ geaendert: { fakten: [{ id: 'F1002', abschnitt: 'A9102', kategorie: 'ort', subjekt: 'Land', fakt: 'Fakt 3' }] } }), { vorher });
  assert.equal(get('SELECT fakt FROM world_facts WHERE id = 1002').fakt, 'Fakt 2');
  assert.deepEqual(belege(1002), [9102]);
});

test('Feld-Schutz an der Beziehung: Paar und Typ des Autors bleiben, freie Felder ändert der Lauf', async () => {
  rel(2001, 1001, 1002, 'freund', { origin: 'manual' });
  db().prepare(`UPDATE figure_relations SET manual_fields = '["paar","naehe"]', naehe = 1 WHERE id = 2001`).run();
  await save(answer({ geaendert: { beziehungen: [bz({ typ: 'freund', naehe: -2 })] } }));
  assert.deepEqual([relRow(2001).typ, relRow(2001).beschreibung, relRow(2001).naehe], ['freund', 'Neu.', 1]);
  const vorher = relRow(2001);
  log.infos = [];
  await save(answer({ geaendert: { beziehungen: [bz({ typ: 'geschwister', beschreibung: 'Anders.' })] } }));
  assert.deepEqual(relRow(2001), vorher);
  assert.ok(log.infos.some(m => m.includes('Typ vom Autor gepflegt')));
});

test('während des Laufs gepflegt: der Autor gewinnt', async () => {
  const raw = answer({
    geaendert: { figuren: [{ id: 'K1001', feld: 'beruf', wert: 'Chirurgin', grund: 'g', abschnitt: 'A9102' }] },
    weg: [{ id: 'F1002', grund: 'x' }],
  });
  const changes = await M.detectTextChanges(B, U);
  const bestand = M.loadDeltaBestand(B, U, [9102]);
  db().prepare("UPDATE figures SET manually_edited = 1, beruf = 'Pilotin' WHERE id = 1001").run();
  db().prepare('UPDATE world_facts SET manually_edited = 1 WHERE id = 1002').run();
  await M.saveDeltaBlock({ bookId: B, userEmail: U, raw, changes, log, block: { pageIds: [9102], bestand } });
  assert.equal(get('SELECT beruf FROM figures WHERE id = 1001').beruf, 'Pilotin');
  assert.ok(get('SELECT id FROM world_facts WHERE id = 1002'));
});

const FIG = (o) => ({ id: 'fig_1', katalog_id: '', name: 'Clara', typ: 'nebenfigur', beschreibung: 'Neu.', eigenschaften: ['mutig'], kapitel: [], schluesselzitate: [], ...o });
const ORT = (o) => ({ id: 'ort_1', katalog_id: '', name: 'Bahnhof', typ: 'gebaeude', stimmung: 'laut', land: 'CH', teil_von: '', kapitel: [], figuren_namen: [], ...o });

test('neuer Schauplatz und Song: Vorkommen im Text sind nach dem Block verknüpft', async () => {
  await save(answer({ neu: {
    orte: [ORT()],
    songs: [{ titel: 'Mondlied', interpret: '', kapitel: [], figuren_namen: [] }],
  } }), { texts: { 9102: 'Am Bahnhof lief das Mondlied. Der Bahnhof war leer.' } });
  assert.deepEqual(all(`SELECT m.page_id, m.count FROM page_location_mentions m JOIN locations l ON l.id = m.location_id
    WHERE l.book_id = ? AND l.name = 'Bahnhof'`, B), [{ page_id: 9102, count: 2 }]);
  assert.deepEqual(all(`SELECT m.page_id, m.count FROM page_song_mentions m JOIN songs s ON s.id = m.song_id
    WHERE s.book_id = ? AND s.titel = 'Mondlied'`, B), [{ page_id: 9102, count: 1 }]);
});

test('neu: alle Arten, Verweise auf neue und bestehende Einträge', async () => {
  const before = outside();
  const r = await save(answer({ neu: {
    figuren: [FIG()],
    orte: [ORT({ teil_von: 'O1001', figuren_namen: ['fig_1', 'Anna'] })],
    songs: [{ id: 'song_1', titel: 'Yesterday', interpret: 'The Beatles', art: 'song', kontext_typ: 'hört', kapitel: [], figuren_namen: [{ name: 'Clara', rolle: 'singt' }] }],
    szenen: [sz({ abschnitt: 'A9102', titel: 'Danach', figuren: ['fig_1', 'K1001'], orte: ['ort_1'], nach: 'S1002' }),
      sz({ abschnitt: 'A9102', titel: 'Zuerst', figuren: ['K1001'], nach: '' })],
    ereignisse: [ev({ abschnitt: 'A9102', ereignis: 'Treffen', figuren: [{ id: 'fig_1', bedeutung: 'b' }, { id: 'K1001', bedeutung: '' }] })],
    fakten: [{ abschnitt: 'A9102', kategorie: 'ort', subjekt: 'Land', fakt: 'Neu' }],
    beziehungen: [{ abschnitt: 'A9102', von: 'K1001', zu: 'fig_1', typ: 'freund', machtverhaltnis: 0, naehe: 1, beschreibung: 'b' }],
  } }));
  const clara = get("SELECT * FROM figures WHERE book_id = ? AND name = 'Clara'", B);
  assert.equal(clara.user_email, U); assert.equal(clara.manually_edited, 0); assert.equal(clara.ki_name, 'Clara');
  const bhf = get("SELECT * FROM locations WHERE book_id = ? AND name = 'Bahnhof'", B);
  assert.equal(bhf.land, 'ch'); assert.equal(bhf.parent_id, 1001);
  assert.deepEqual(all('SELECT figure_id FROM location_figures WHERE location_id = ? ORDER BY 1', bhf.id).map(x => x.figure_id), [1001, clara.id].sort((a, b) => a - b));
  assert.deepEqual(order(), ['Szene 1', 'Zuerst', 'Szene 2', 'Danach', 'Szene 3', 'Szene 4']);
  assert.equal(all("SELECT id FROM figure_events WHERE ereignis = 'Treffen' AND page_id = 9102 AND chapter_id = 9001").length, 2);
  const fakt = get("SELECT id, seite_label FROM world_facts WHERE book_id = ? AND fakt = 'Neu'", B);
  assert.deepEqual([fakt.seite_label, belege(fakt.id)], ['S2', [9102]]);
  const rel = get('SELECT from_fig_id, to_fig_id, typ, origin, belege FROM figure_relations WHERE book_id = ?', B);
  assert.deepEqual([rel.from_fig_id, rel.to_fig_id, rel.typ, rel.origin], [1001, clara.id, 'freund', 'ki']);
  assert.equal(JSON.parse(rel.belege)[0].page_id, 9102);
  const song = get('SELECT id FROM songs WHERE book_id = ?', B);
  assert.deepEqual(all('SELECT figure_id, kontext_typ FROM song_figures WHERE song_id = ?', song.id), [{ figure_id: clara.id, kontext_typ: 'singt' }]);
  assert.ok(get('SELECT 1 AS x FROM figure_appearances WHERE figure_id = ? AND chapter_id = 9001', clara.id));
  // Bestehendes ausserhalb ist gleich; dazugekommen sind nur die neuen Zeilen.
  const after = outside();
  after.figuren = after.figuren.filter(f => f.id !== clara.id); after.orte = after.orte.filter(o => o.id !== bhf.id);
  assert.deepEqual(after, before);
  assert.deepEqual(r.verworfen, []);
});

test('neu, aber schon da: kein Doppel', async () => {
  db().prepare("INSERT INTO world_fact_suppressions (book_id, user_email, fact_key, subjekt, fakt, created_at) VALUES (?, ?, ?, 'Land', 'Verworfen', ?)")
    .run(B, U, require('../../lib/world-fact-key').factKey('Land', 'Verworfen'), T);
  const count = () => ['figures', 'locations', 'figure_scenes', 'world_facts'].map(t => get(`SELECT COUNT(*) n FROM ${t} WHERE book_id = ?`, B).n);
  const before = count();
  await save(answer({ neu: {
    figuren: [FIG({ name: 'Anna' }), FIG({ id: 'fig_2', name: 'Annchen', katalog_id: 'K1001' }), FIG({ id: 'fig_3', name: 'Dora' })],
    orte: [ORT({ name: 'bern' })],
    szenen: [sz({ abschnitt: 'A9102', titel: 'szene 2', nach: '' })],
    ereignisse: [ev({ abschnitt: 'A9102', ereignis: 'Ereignis 2', figuren: [{ id: 'K1001', bedeutung: '' }] })],
    fakten: ['Fakt 3', 'Verworfen'].map(fakt => ({ abschnitt: 'A9102', kategorie: 'ort', subjekt: 'Land', fakt })),
  } }));
  assert.deepEqual(count(), before);
  assert.equal(all("SELECT id FROM figure_events WHERE ereignis = 'Ereignis 2' AND figure_id = 1001").length, 1);
  assert.equal(get('SELECT stale FROM figures WHERE id = 1003').stale, 0, 'Dora steht wieder im Text');
  // Die Aussage steht jetzt auch in S2 (Teil 1).
  assert.deepEqual(all('SELECT chapter_id FROM world_fact_chapters WHERE fact_id = 1003 ORDER BY 1').map(r => r.chapter_id), [9001, 9002]);
  assert.deepEqual(belege(1003), [9102, 9103]);
});

test('neu ohne gültigen Abschnitt wird verworfen', async () => {
  const before = outside();
  const r = await save(answer({ neu: {
    szenen: [sz({ abschnitt: 'A9103', titel: 'Fremd' }), sz({ abschnitt: 'S2', titel: 'Name' })],
    fakten: [{ abschnitt: '', kategorie: 'ort', subjekt: 'x', fakt: 'y' }],
  } }));
  assert.deepEqual(outside(), before);
  assert.equal(r.verworfen.length, 3);
});

test('fehlt ein Pflichtbereich, wird nichts gespeichert', async () => {
  const before = outside();
  for (const kaputt of [null, {}, { neu: LEER().neu, geaendert: LEER().geaendert }, { ...LEER(), geaendert: { figuren: [] } }]) {
    await assert.rejects(save(kaputt), /komplettDeltaMissing/);
  }
  assert.deepEqual(outside(), before);
  assert.deepEqual((await M.detectTextChanges(B, U)).changed.map(p => p.id), [9102]);
});

test('Fehler mitten im Schreiben: alles zurück, Stand bleibt', async () => {
  const before = outside();
  db().exec(`CREATE TEMP TRIGGER boom BEFORE INSERT ON world_facts WHEN NEW.fakt = 'Bumm' BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  try {
    await assert.rejects(save(answer({
      neu: { figuren: [FIG()], fakten: [{ abschnitt: 'A9102', kategorie: 'ort', subjekt: 'x', fakt: 'Bumm' }] },
      weg: [{ id: 'S1002', grund: 'x' }],
    })), /boom/);
  } finally { db().exec('DROP TRIGGER boom'); }
  assert.deepEqual(outside(), before);
  assert.equal(get('SELECT stale FROM figure_scenes WHERE id = 1002').stale, 0);
  assert.deepEqual((await M.detectTextChanges(B, U)).changed.map(p => p.id), [9102]);
});

test('Konsolidierungs-Marker fällt: sonst überspränge der nächste Volllauf sich selbst', async () => {
  ctx.dbSchema.saveCheckpoint('komplett-consolidation', B, U, { sig: 'x' });
  await save(LEER());
  assert.equal(ctx.dbSchema.loadCheckpoint('komplett-consolidation', B, U), null);
});

test('Marker mit ausgefallenem Schritt bleibt offen: der Dialog rät weiter zum Lauf über das ganze Buch', async () => {
  ctx.dbSchema.saveCheckpoint('komplett-consolidation', B, U, { sig: null, offen: ['job.warn.szenenFailed'], figCount: 3 });
  await save(LEER());
  assert.deepEqual(ctx.dbSchema.loadCheckpoint('komplett-consolidation', B, U), { sig: null, offen: ['job.warn.szenenFailed'] });
});

test('erster Delta-Lauf ohne Stand: Unverändertes gilt danach als gelesen, Offenes bleibt offen', async () => {
  // Basis «zeit»: 9102 und 9103 wurden nach dem letzten Lauf gespeichert.
  const contents = (await M.detectTextChanges(B, U)).contents;
  const neu = contents.filter(p => [9102, 9103].includes(p.id));
  const changes = { basis: 'zeit', contents, changed: neu, unchanged: contents.filter(p => !neu.includes(p)), removedIds: [] };
  M.seedTextState(changes, U);
  await M.saveDeltaBlock({ bookId: B, userEmail: U, raw: LEER(), changes, log, block: { pageIds: [9102], bestand: M.loadDeltaBestand(B, U, [9102]) } });
  const d = await M.detectTextChanges(B, U);
  assert.equal(d.basis, 'stand');
  assert.deepEqual(d.changed.map(p => p.id), [9103]);
});

test('Abschnitt ohne Text: Einträge ausgemustert, Gepflegtes und Rest bleiben', async () => {
  const before = outside();
  require('../../db/komplett-page-state').savePageStates(U, { clean: M.snapshotTextState((await M.detectTextChanges(B, U)).contents) });
  M.retireRemovedSections({ bookId: B, userEmail: U, pageIds: [9102], log });
  assert.deepEqual(outside(), before);
  assert.equal(get('SELECT stale FROM figure_scenes WHERE id = 1002').stale, 1);
  assert.deepEqual(all('SELECT id FROM figure_events WHERE id IN (1020, 1021)'), []);
  assert.equal(get('SELECT id FROM world_facts WHERE id = 1002'), undefined);
  assert.deepEqual(get('SELECT COUNT(*) n FROM komplett_page_state WHERE page_id = 9102'), { n: 0 });
});

// ── Dieselben Filter und Regeln wie im Volllauf ─────────────────────────────────────

test('Schauplatz-Häufigkeit folgt der Zahl der Szenen, wie im Volllauf', async () => {
  const orte = ['O1001'];
  await save(answer({ neu: { szenen: [sz({ abschnitt: 'A9102', titel: 'Am See', orte }), sz({ abschnitt: 'A9102', titel: 'Im Wald', orte })] } }));
  // Teil 1: Szene 1, Szene 2 und die beiden neuen.
  assert.equal(get('SELECT haeufigkeit FROM location_chapters WHERE location_id = 1001 AND chapter_id = 9001').haeufigkeit, 4);
});

const figur = (o) => ({ typ: 'nebenfigur', beschreibung: 'Neu.', eigenschaften: [], kapitel: [], schluesselzitate: [], katalog_id: '', ...o });

test('Pseudo-Figur: weder Eintrag noch Zuordnung, bestehende Zuordnungen werden trotzdem bereinigt', async () => {
  const r = await save(answer({
    neu: { figuren: [figur({ id: 'fig_1', name: 'Vorfahren von Anna (allgemein)' })] },
    geaendert: { szenen: [sz({ id: 'S1002', abschnitt: 'A9102', titel: 'Szene 2', figuren: ['K1002', 'fig_1'] })] },
  }));
  assert.equal(get("SELECT COUNT(*) n FROM figures WHERE book_id = ? AND name LIKE 'Vorfahren%'", B).n, 0);
  assert.deepEqual(all('SELECT figure_id FROM scene_figures WHERE scene_id = 1002').map(x => x.figure_id), [1002]);
  assert.deepEqual(r.verworfen.map(v => [v.bereich, v.id]), [['neu.figuren', 'fig_1']]);
});

test('Schlüsselzitat einer neuen Figur: nur was wörtlich im Text steht', async () => {
  const raw = answer({ neu: { figuren: [figur({ id: 'fig_1', name: 'Clara', schluesselzitate: ['Clara lachte laut und lange.', 'Diesen Satz gibt es nirgends.'] })] } });
  await save(raw, { texts: { 9102: 'Clara lachte laut und lange.' } });
  assert.deepEqual(JSON.parse(get("SELECT schluesselzitate z FROM figures WHERE book_id = ? AND name = 'Clara'", B).z), ['Clara lachte laut und lange.']);
  assert.equal(raw.neu.figuren[0].schluesselzitate.length, 2, 'die Antwort bleibt unverändert (sie wird zweimal geprüft)');
});

test('Songs: Platzhalter fallen, ein blosser Interpret wird zum Interpreten-Eintrag', async () => {
  const song = (o) => ({ titel: '', interpret: '', art: 'song', kapitel: [], figuren_namen: [], ...o });
  const r = await save(answer({ neu: { songs: [song({ titel: '(Reggae-Musik)' }), song({ titel: 'Kizomba (unnamed track)' }), song({ interpret: 'Radiohead' }), song()] } }));
  assert.deepEqual(all('SELECT titel, interpret, art FROM songs WHERE book_id = ?', B), [{ titel: 'Radiohead', interpret: 'Radiohead', art: 'interpret' }]);
  assert.equal(r.verworfen.filter(v => v.bereich === 'neu.songs').length, 3);
});

test('zwei neue Szenen gleichen Titels im selben Abschnitt: eine Szene mit den Beteiligten beider', async () => {
  const r = await save(answer({ neu: { szenen: [
    sz({ abschnitt: 'A9102', titel: 'Gespräch', kommentar: 'Kurz.', figuren: ['K1001'], orte: ['O1001'] }),
    sz({ abschnitt: 'A9102', titel: 'Gespräch', kommentar: 'Der längere Kommentar.', figuren: ['K1002'], orte: ['O1002'] }),
  ] } }));
  const rows = all("SELECT id, kommentar FROM figure_scenes WHERE book_id = ? AND titel = 'Gespräch'", B);
  assert.deepEqual(rows.map(x => x.kommentar), ['Der längere Kommentar.']);
  assert.deepEqual(all('SELECT figure_id f FROM scene_figures WHERE scene_id = ? ORDER BY 1', rows[0].id).map(x => x.f), [1001, 1002]);
  assert.deepEqual(all('SELECT location_id l FROM scene_locations WHERE scene_id = ? ORDER BY 1', rows[0].id).map(x => x.l), [1001, 1002]);
  assert.equal(r.stats.szenen.neu, 1);
  assert.equal(r.stats.szenen.zusammengelegt, 1);
});

// ── Beziehungen ─────────────────────────────────────────────────────────────────────

const rel = (id, von, zu, typ, o = {}) => db().prepare(`INSERT INTO figure_relations (id, book_id, from_fig_id, to_fig_id, typ, beschreibung, naehe, machtverhaltnis, belege, user_email, origin)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, B, von, zu, typ, o.beschreibung ?? 'Alt.', 1, 0, o.belege ?? null, o.user ?? U, o.origin ?? 'ki');
const relRow = (id) => get('SELECT from_fig_id AS von, to_fig_id AS zu, typ, beschreibung, naehe, machtverhaltnis AS macht FROM figure_relations WHERE id = ?', id);
const bz = (o) => ({ id: 'B2001', abschnitt: 'A9102', von: 'K1001', zu: 'K1002', typ: 'geschwister', machtverhaltnis: 1, naehe: 2, beschreibung: 'Neu.', ...o });

test('geaendert.beziehungen: dieselbe Zeile bekommt Typ, Werte und Beleg des Blocks', async () => {
  rel(2001, 1001, 1002, 'freund', { belege: JSON.stringify([{ kapitel: 'Teil 2', seite: 'S4', chapter_id: 9002, page_id: 9104 }]) });
  const r = await save(answer({ geaendert: { beziehungen: [bz({ von: 'K1002', zu: 'K1001', typ: 'elternteil' })] } }));
  assert.deepEqual(relRow(2001), { von: 1002, zu: 1001, typ: 'elternteil', beschreibung: 'Neu.', naehe: 2, macht: 1 });
  assert.deepEqual(JSON.parse(get('SELECT belege FROM figure_relations WHERE id = 2001').belege).map(b => b.page_id), [9102], 'der alte Beleg trug den alten Typ');
  assert.equal(r.stats.beziehungen.geaendert, 1);
  assert.deepEqual(r.verworfen, []);
});

test('geaendert.beziehungen ohne Macht und Nähe: die bekannten Werte bleiben, Macht dreht mit dem Paar', async () => {
  rel(2001, 1001, 1002, 'freund');
  db().prepare('UPDATE figure_relations SET machtverhaltnis = 2, naehe = -1 WHERE id = 2001').run();
  const ohne = (o) => { const { machtverhaltnis, naehe, ...b } = bz(o); return b; };
  await save(answer({ geaendert: { beziehungen: [ohne()] } }));
  assert.deepEqual(relRow(2001), { von: 1001, zu: 1002, typ: 'geschwister', beschreibung: 'Neu.', naehe: -1, macht: 2 });
  await save(answer({ geaendert: { beziehungen: [ohne({ von: 'K1002', zu: 'K1001', typ: 'elternteil' })] } }));
  assert.deepEqual(relRow(2001), { von: 1002, zu: 1001, typ: 'elternteil', beschreibung: 'Neu.', naehe: -1, macht: -2 });
});

test('geaendert.beziehungen: Kanten des Autors, verworfene, fremde und solche ausserhalb des Blocks bleiben', async () => {
  const fig = db().prepare("INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at, manually_edited, sort_order) VALUES (?,?,?,?,?,?,0,9)");
  fig.run(1008, B, 'fig_8', 'Woanders', U, T);
  rel(2001, 1001, 1002, 'freund', { origin: 'manual' });
  rel(2002, 1001, 1008, 'freund');            // Woanders kommt in S2 nicht vor
  rel(2003, 5001, 5002, 'freund', { user: U2 });
  const vorher = [2001, 2002, 2003].map(relRow);
  const r = await save(answer({ geaendert: { beziehungen: [bz(), bz({ id: 'B2002', zu: 'K1008' }), bz({ id: 'B2003' }), bz({ id: 'B9' })] } }));
  assert.deepEqual([2001, 2002, 2003].map(relRow), vorher);
  assert.equal(r.verworfen.length, 4);
  // Eine Aussage, die der Autor gelöscht hat, kommt auch als Änderung nicht zurück.
  db().prepare('DELETE FROM figure_relations WHERE id = 2001').run();
  rel(2001, 1001, 1002, 'freund');
  require('../../db/figures/relation-edits').suppressRelation(B, U, 1001, 1002, 'geschwister');
  log.infos = [];
  await save(answer({ geaendert: { beziehungen: [bz()] } }));
  assert.deepEqual(relRow(2001), vorher[0]);
  assert.deepEqual(log.infos.filter(m => m.includes('nicht gespeichert')),
    ['Delta-Block: 1 Beziehungen nicht gespeichert: Anna → Bert «geschwister» (Änderung, vom Autor verworfen).']);
});

test('geaendert.beziehungen: anderes Paar oder fehlender Typ wird verworfen, unbekannter Typ normalisiert', async () => {
  rel(2001, 1001, 1002, 'freund');
  const vorher = relRow(2001);
  const r = await save(answer({ geaendert: { beziehungen: [bz({ zu: 'K1001' })] } }));
  await save(answer({ geaendert: { beziehungen: [bz({ typ: '' })] } }));
  assert.deepEqual(relRow(2001), vorher);
  assert.equal(r.verworfen.length, 1);
  await save(answer({ geaendert: { beziehungen: [bz({ typ: 'freund|geschwister' })] } }));
  assert.equal(relRow(2001).typ, 'freund');
});

test('geaendert.beziehungen: während des Laufs vom Autor übernommen, bleibt seine Fassung', async () => {
  rel(2001, 1001, 1002, 'freund');
  seedContent();
  require('../../db/komplett-page-state').savePageStates(U, { clean: M.snapshotTextState((await M.detectTextChanges(B, U)).contents) });
  seedContent({ 9102: 'Neu.' });
  const changes = await M.detectTextChanges(B, U), bestand = M.loadDeltaBestand(B, U, [9102]);
  db().prepare("UPDATE figure_relations SET origin = 'manual' WHERE id = 2001").run();
  await M.saveDeltaBlock({ bookId: B, userEmail: U, raw: answer({ geaendert: { beziehungen: [bz()] } }), changes, log, block: { pageIds: [9102], bestand } });
  assert.equal(relRow(2001).typ, 'freund');
});

test('neu.beziehungen auf ein besetztes Paar bleibt gesperrt', async () => {
  rel(2001, 1001, 1002, 'freund');
  await save(answer({ neu: { beziehungen: [bz({ id: undefined })] } }));
  assert.deepEqual(all('SELECT typ FROM figure_relations WHERE book_id = ? AND user_email = ?', B, U), [{ typ: 'freund' }]);
});

test('neu.beziehungen: was nicht gespeichert wird, steht mit Paar, Typ und Grund im Log', async () => {
  const fig = db().prepare('INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at, manually_edited, sort_order) VALUES (?,?,?,?,?,?,0,9)');
  fig.run(1008, B, 'fig_8', 'Clara', U, T);
  fig.run(1009, B, 'fig_9', 'Emil', U, T);
  rel(2001, 1001, 1002, 'freund');
  require('../../db/figures/relation-edits').suppressRelation(B, U, 1002, 1008, 'feind');
  const neu = (von, zu, typ) => bz({ id: undefined, von, zu, typ });
  const r = await save(answer({ neu: { beziehungen: [
    neu('K1002', 'K1001', 'geschwister'), neu('K1002', 'K1008', 'feind'), neu('K1001', 'K1009', 'kollege'), neu('K1009', 'K1001', 'rivale'),
  ] } }));
  assert.equal(r.stats.beziehungen.neu, 1);
  const zeilen = log.infos.filter(m => m.includes('Beziehungen nicht gespeichert'));
  assert.equal(zeilen.length, 1);
  assert.match(zeilen[0], /^Delta-Block: 3 Beziehungen nicht gespeichert: /);
  assert.match(zeilen[0], /Bert → Anna «geschwister» \(Paar schon verbunden: freund\)/);
  assert.match(zeilen[0], /Bert → Clara «feind» \(vom Autor verworfen\)/);
  assert.match(zeilen[0], /Emil → Anna «rivale» \(Paar schon verbunden: kollege\)/);

  // Alles gespeichert: keine Zeile.
  log.infos = [];
  await save(answer({ neu: { beziehungen: [neu('K1008', 'K1009', 'freund')] } }));
  assert.deepEqual(log.infos.filter(m => m.includes('nicht gespeichert')), []);
});
