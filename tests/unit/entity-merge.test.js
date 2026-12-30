'use strict';
// db/entity-merge.js — manuelles Zusammenfuehren zweier Katalog-Eintraege.
//
// Der Merge existiert, damit die Verknuepfungen eines verwaisten Eintrags
// (Plot-Beats, Recherche-Links, manuell editierte Ereignisse) nicht verloren gehen,
// wenn der Autor erkennt, dass zwei Eintraege dieselbe Figur/denselben Ort/dieselbe
// Szene bezeichnen. Getestet wird genau das: jede Bruecke muss beim Ziel landen,
// Constraint-Kollisionen duerfen nicht werfen, und die FK-Integritaet muss halten.

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const { useTmpDb } = require('./_helpers/tmp-db');
const tmpDb = useTmpDb('entity-merge');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { mergeFigures, mergeLocations, mergeScenes } = require('../../db/entity-merge');

const USER = 'autor@x.ch';
const OTHER = 'fremd@x.ch';
let seq = 0;
const NOW = new Date().toISOString();

function fkClean() {
  return db.pragma('foreign_key_check').length === 0;
}

// Frisches Buch pro Test — die Faelle sollen sich nicht ueber gemeinsame Zeilen
// beeinflussen (ein Merge loescht Zeilen, das faellt sonst dem naechsten Test auf).
function newBook(owner = USER) {
  const bookId = 7000 + (++seq);
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(owner, 'A');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, owner);
  return bookId;
}

function addChapter(bookId, name, pos = 0) {
  const id = 90000 + (++seq);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, bookId, name, pos, NOW);
  return id;
}

function addPage(bookId, chapterId, name) {
  const id = 60000 + (++seq);
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, bookId, chapterId, name, '<p>x</p>', NOW);
  return id;
}

function addFigur(bookId, figId, name, extra = {}, email = USER) {
  const cols = { book_id: bookId, fig_id: figId, name, updated_at: NOW, user_email: email, ...extra };
  const keys = Object.keys(cols);
  db.prepare(`INSERT INTO figures (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map(k => cols[k]));
  return db.prepare('SELECT id FROM figures WHERE book_id = ? AND fig_id = ?').get(bookId, figId).id;
}

function addOrt(bookId, locId, name, extra = {}, email = USER) {
  const cols = { book_id: bookId, loc_id: locId, name, updated_at: NOW, user_email: email, ...extra };
  const keys = Object.keys(cols);
  db.prepare(`INSERT INTO locations (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map(k => cols[k]));
  return db.prepare('SELECT id FROM locations WHERE book_id = ? AND loc_id = ?').get(bookId, locId).id;
}

function addSzene(bookId, titel, extra = {}, email = USER) {
  const cols = { book_id: bookId, titel, updated_at: NOW, user_email: email, ...extra };
  const keys = Object.keys(cols);
  const r = db.prepare(`INSERT INTO figure_scenes (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map(k => cols[k]));
  return r.lastInsertRowid;
}

function addEvent(figureId, ereignis, extra = {}) {
  const cols = { figure_id: figureId, datum: '1980', ereignis, ...extra };
  const keys = Object.keys(cols);
  return db.prepare(`INSERT INTO figure_events (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map(k => cols[k])).lastInsertRowid;
}

function addRelation(bookId, from, to, typ, email = USER) {
  return db.prepare(
    'INSERT INTO figure_relations (book_id, from_fig_id, to_fig_id, typ, user_email) VALUES (?, ?, ?, ?, ?)'
  ).run(bookId, from, to, typ, email).lastInsertRowid;
}

// Plot-Board-Kette (Akt → Beat), um plot_beat_figures fuellen zu koennen.
function addBeat(bookId) {
  const act = db.prepare(
    'INSERT INTO plot_acts (book_id, user_email, name, position) VALUES (?, ?, ?, 0)'
  ).run(bookId, USER, 'Akt 1').lastInsertRowid;
  return db.prepare(
    'INSERT INTO plot_beats (book_id, user_email, act_id, titel, sort_order) VALUES (?, ?, ?, ?, 0)'
  ).run(bookId, USER, act, 'Beat 1').lastInsertRowid;
}

function addResearchItem(bookId) {
  return db.prepare(
    'INSERT INTO research_items (book_id, user_email, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(bookId, USER, 'Fundstueck', NOW, NOW).lastInsertRowid;
}

function linkResearch(itemId, kind, col, id) {
  return db.prepare(
    `INSERT INTO research_item_links (item_id, target_kind, ${col}) VALUES (?, ?, ?)`
  ).run(itemId, kind, id).lastInsertRowid;
}

test('Figuren-Merge: alle Referenzen der Quelle landen beim Ziel, Quelle ist weg', () => {
  const book = newBook();
  const ch = addChapter(book, 'Kapitel 1');
  const src = addFigur(book, 'fig_1', 'Gerold');
  const tgt = addFigur(book, 'fig_2', 'Gerold Brunner');
  const dritte = addFigur(book, 'fig_3', 'Marta');

  const beat = addBeat(book);
  const item = addResearchItem(book);
  const szene = addSzene(book, 'Ankunft');
  const ort = addOrt(book, 'ort_1', 'Bahnhof');

  db.prepare('INSERT INTO plot_beat_figures (beat_id, figure_id) VALUES (?, ?)').run(beat, src);
  linkResearch(item, 'figure', 'figure_id', src);
  db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(szene, src);
  db.prepare('INSERT INTO location_figures (location_id, figure_id) VALUES (?, ?)').run(ort, src);
  db.prepare('INSERT INTO figure_tags (figure_id, tag) VALUES (?, ?)').run(src, 'mutig');
  db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)').run(src, ch, 3);
  addEvent(src, 'Zieht nach Bern');
  addRelation(book, src, dritte, 'freund');

  const r = mergeFigures(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT COUNT(*) n FROM figures WHERE id = ?').get(src).n, 0, 'Quelle geloescht');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plot_beat_figures WHERE beat_id = ? AND figure_id = ?').get(beat, tgt).n, 1);
  assert.equal(db.prepare('SELECT figure_id FROM research_item_links WHERE id = ?').get(
    db.prepare('SELECT id FROM research_item_links WHERE item_id = ?').get(item).id).figure_id, tgt);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scene_figures WHERE scene_id = ? AND figure_id = ?').get(szene, tgt).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM location_figures WHERE location_id = ? AND figure_id = ?').get(ort, tgt).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM figure_tags WHERE figure_id = ? AND tag = ?').get(tgt, 'mutig').n, 1);
  assert.equal(db.prepare('SELECT haeufigkeit h FROM figure_appearances WHERE figure_id = ? AND chapter_id = ?').get(tgt, ch).h, 3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM figure_events WHERE figure_id = ?').get(tgt).n, 1);
  assert.equal(db.prepare('SELECT from_fig_id f FROM figure_relations WHERE to_fig_id = ?').get(dritte).f, tgt);
  assert.equal(r.sourceName, 'Gerold');
  assert.equal(r.targetName, 'Gerold Brunner');
  assert.ok(fkClean(), 'foreign_key_check leer');
});

test('Figuren-Merge: Composite-PK-Kollision wirft nicht und hinterlaesst eine Zeile', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');
  const szene = addSzene(book, 'Gemeinsame Szene');
  const ort = addOrt(book, 'ort_1', 'Platz');
  const beat = addBeat(book);
  // Beide Figuren haengen an derselben Szene / demselben Ort / demselben Beat.
  for (const fid of [src, tgt]) {
    db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(szene, fid);
    db.prepare('INSERT INTO location_figures (location_id, figure_id) VALUES (?, ?)').run(ort, fid);
    db.prepare('INSERT INTO plot_beat_figures (beat_id, figure_id) VALUES (?, ?)').run(beat, fid);
    db.prepare('INSERT INTO figure_tags (figure_id, tag) VALUES (?, ?)').run(fid, 'geteilt');
  }

  assert.doesNotThrow(() => mergeFigures(book, USER, src, tgt));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scene_figures WHERE scene_id = ?').get(szene).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM location_figures WHERE location_id = ?').get(ort).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plot_beat_figures WHERE beat_id = ?').get(beat).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM figure_tags WHERE figure_id = ?').get(tgt).n, 1);
  assert.ok(fkClean());
});

test('Figuren-Merge: Schulweg der Quelle ersetzt eine Ziel-Zeile, die nur einen KI-Lauf traegt', () => {
  const sp = (fid) => db.prepare('SELECT weg, source, vorschlag_json FROM figure_school_paths WHERE figure_id = ?').get(fid);
  // Ziel hat nur einen Job-Stand, Quelle einen Autor-Weg → Quelle gewinnt.
  let book = newBook();
  let src = addFigur(book, 'fig_1', 'A');
  let tgt = addFigur(book, 'fig_2', 'B');
  db.prepare("INSERT INTO figure_school_paths (figure_id, weg, source) VALUES (?, 'bez', 'autor')").run(src);
  db.prepare(`INSERT INTO figure_school_paths (figure_id, vorschlag_json) VALUES (?, '{"weg":"sek"}')`).run(tgt);
  mergeFigures(book, USER, src, tgt);
  assert.deepEqual({ ...sp(tgt) }, { weg: 'bez', source: 'autor', vorschlag_json: null });
  assert.ok(fkClean());

  // Ziel hat selbst einen Weg → Ziel bleibt.
  book = newBook();
  src = addFigur(book, 'fig_1', 'A');
  tgt = addFigur(book, 'fig_2', 'B');
  db.prepare("INSERT INTO figure_school_paths (figure_id, weg, source) VALUES (?, 'bez', 'autor')").run(src);
  db.prepare("INSERT INTO figure_school_paths (figure_id, weg, source) VALUES (?, 'kanti', 'ki')").run(tgt);
  mergeFigures(book, USER, src, tgt);
  assert.equal(sp(tgt).weg, 'kanti');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM figure_school_paths WHERE figure_id = ?').get(src).n, 0);
});

test('Figuren-Merge: Kapitel-Haeufigkeit wird summiert, Seiten-Nennungen ebenso', () => {
  const book = newBook();
  const ch = addChapter(book, 'Kapitel 1');
  const page = addPage(book, ch, 'Seite 1');
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');
  db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)').run(src, ch, 4);
  db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)').run(tgt, ch, 6);
  db.prepare('INSERT INTO page_figure_mentions (page_id, figure_id, count, first_offset) VALUES (?, ?, ?, ?)').run(page, src, 2, 50);
  db.prepare('INSERT INTO page_figure_mentions (page_id, figure_id, count, first_offset) VALUES (?, ?, ?, ?)').run(page, tgt, 3, 120);

  mergeFigures(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT haeufigkeit h FROM figure_appearances WHERE figure_id = ?').get(tgt).h, 10);
  const m = db.prepare('SELECT count, first_offset FROM page_figure_mentions WHERE figure_id = ?').get(tgt);
  assert.equal(m.count, 5);
  assert.equal(m.first_offset, 50, 'frueheste Fundstelle gewinnt');
  assert.ok(fkClean());
});

test('Figuren-Merge: Beziehung Quelle↔Ziel verschwindet statt Selbstbezug zu werden', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');
  addRelation(book, src, tgt, 'freund');

  const r = mergeFigures(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT COUNT(*) n FROM figure_relations WHERE book_id = ?').get(book).n, 0);
  assert.ok(r.relationsDropped >= 1);
  assert.ok(fkClean());
});

test('Figuren-Merge: UNIQUE-Dublette und Paar-Dublette gleichen Typs fallen weg', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');
  const x = addFigur(book, 'fig_3', 'X');
  // Beide Figuren haben dieselbe Beziehung zu X (nach dem Remap eine UNIQUE-Kollision).
  addRelation(book, src, x, 'freund');
  addRelation(book, tgt, x, 'freund');
  // Gegenrichtung gleichen Typs → ungeordnete Paar-Dublette.
  addRelation(book, x, src, 'freund');

  mergeFigures(book, USER, src, tgt);

  const rels = db.prepare('SELECT from_fig_id, to_fig_id, typ FROM figure_relations WHERE book_id = ?').all(book);
  assert.equal(rels.length, 1, 'genau eine Beziehung B↔X uebrig');
  assert.ok(rels[0].from_fig_id === tgt || rels[0].to_fig_id === tgt);
  assert.ok(fkClean());
});

test('Figuren-Merge: gerichtete Gegenrichtung anderen Typs bleibt erhalten', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');
  const x = addFigur(book, 'fig_3', 'X');
  addRelation(book, src, x, 'elternteil');
  addRelation(book, x, tgt, 'mentor');

  mergeFigures(book, USER, src, tgt);

  const typen = db.prepare('SELECT typ FROM figure_relations WHERE book_id = ? ORDER BY typ').all(book).map(r => r.typ);
  assert.deepEqual(typen, ['elternteil', 'mentor'], 'kein Informationsverlust bei verschiedenen Typen');
  assert.ok(fkClean());
});

test('Figuren-Merge: identische Ereignisse werden dedupliziert, manuell editierte gewinnen', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');
  addEvent(src, 'Heirat', { datum_year: 1990, manually_edited: 1, bedeutung: 'vom Autor gepflegt' });
  addEvent(tgt, 'heirat  ', { datum_year: 1990 });
  addEvent(src, 'Umzug', { datum_year: 1995 });

  const r = mergeFigures(book, USER, src, tgt);

  const evs = db.prepare('SELECT ereignis, manually_edited, bedeutung FROM figure_events WHERE figure_id = ? ORDER BY ereignis').all(tgt);
  assert.equal(evs.length, 2);
  assert.equal(r.eventsDeduped, 1);
  const heirat = evs.find(e => e.ereignis.trim().toLowerCase() === 'heirat');
  assert.equal(heirat.manually_edited, 1, 'die manuell editierte Zeile ueberlebt');
  assert.equal(heirat.bedeutung, 'vom Autor gepflegt');
  assert.ok(fkClean());
});

test('Figuren-Merge: leere Ziel-Felder werden gefuellt, belegte nie ueberschrieben', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'Gerold', { beruf: 'Schmied', beschreibung: 'aus der Quelle', geschlecht: 'm' });
  const tgt = addFigur(book, 'fig_2', 'Gerold Brunner', { beschreibung: 'bleibt stehen' });

  const r = mergeFigures(book, USER, src, tgt);
  const row = db.prepare('SELECT name, kurzname, beruf, beschreibung, geschlecht FROM figures WHERE id = ?').get(tgt);

  assert.equal(row.beschreibung, 'bleibt stehen', 'Bestandswert unangetastet');
  assert.equal(row.beruf, 'Schmied');
  assert.equal(row.geschlecht, 'm');
  assert.equal(row.kurzname, 'Gerold', 'Quell-Name als Alias gesichert');
  assert.equal(row.name, 'Gerold Brunner');
  assert.ok(r.filled.includes('beruf'));
  assert.ok(!r.filled.includes('beschreibung'));
});

test('Figuren-Merge: gleichnamige Dublette setzt keinen kurzname == name', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'Gerold Brunner');
  const tgt = addFigur(book, 'fig_2', 'gerold  brunner');

  mergeFigures(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT kurzname FROM figures WHERE id = ?').get(tgt).kurzname, null);
});

test('Figuren-Merge: nullable Einzel-Referenzen wandern mit', () => {
  const book = newBook();
  const ch = addChapter(book, 'Kapitel 1');
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');

  db.prepare('INSERT INTO chapter_narrative_profile (book_id, user_email, chapter_id, sort_order, erzaehler_figur_id) VALUES (?, ?, ?, 0, ?)')
    .run(book, USER, ch, src);
  db.prepare('INSERT INTO plot_threads (book_id, user_email, name, figure_id, position) VALUES (?, ?, ?, ?, 0)')
    .run(book, USER, 'Strang', src);
  db.prepare('INSERT INTO draft_figures (book_id, user_email, name, mindmap_json, source_figure_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(book, USER, 'Entwurf', '{}', src, NOW, NOW);
  const check = db.prepare('INSERT INTO continuity_checks (book_id, user_email, checked_at) VALUES (?, ?, ?)')
    .run(book, USER, NOW).lastInsertRowid;
  const issue = db.prepare('INSERT INTO continuity_issues (check_id, book_id, typ, schwere, beschreibung) VALUES (?, ?, ?, ?, ?)')
    .run(check, book, 'zeitlinie', 'mittel', 'x').lastInsertRowid;
  db.prepare('INSERT INTO continuity_issue_figures (issue_id, figure_id, figur_name) VALUES (?, ?, ?)')
    .run(issue, src, 'A');
  const zEvent = db.prepare('INSERT INTO zeitstrahl_events (book_id, user_email, datum, ereignis) VALUES (?, ?, ?, ?)')
    .run(book, USER, '1980', 'Ereignis').lastInsertRowid;
  db.prepare('INSERT INTO zeitstrahl_event_figures (event_id, figure_id, figur_name) VALUES (?, ?, ?)')
    .run(zEvent, src, 'A');

  mergeFigures(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT erzaehler_figur_id x FROM chapter_narrative_profile WHERE chapter_id = ?').get(ch).x, tgt);
  assert.equal(db.prepare('SELECT figure_id x FROM plot_threads WHERE book_id = ?').get(book).x, tgt);
  assert.equal(db.prepare('SELECT source_figure_id x FROM draft_figures WHERE book_id = ?').get(book).x, tgt);
  assert.equal(db.prepare('SELECT figure_id x FROM continuity_issue_figures WHERE issue_id = ?').get(issue).x, tgt);
  assert.equal(db.prepare('SELECT figure_id x FROM zeitstrahl_event_figures WHERE event_id = ?').get(zEvent).x, tgt);
  assert.ok(fkClean());
});

test('Figuren-Merge: Rufnamen vereinigt, Erzählstimme und Vorband-Herkunft der Quelle bleiben', () => {
  const b = newBook();
  const vorband = newBook();
  const ahn = addFigur(vorband, 'fig_1', 'Anna Berg');
  const src = addFigur(b, 'fig_1', 'Anni', {
    weitere_namen: JSON.stringify(['Annchen', 'Bergi']), ist_erzaehler: 1, origin_figure_id: ahn,
  });
  const tgt = addFigur(b, 'fig_2', 'Anna Berg', { weitere_namen: JSON.stringify(['bergi', 'Frau Berg']) });
  mergeFigures(b, USER, src, tgt);
  const row = db.prepare('SELECT weitere_namen, ist_erzaehler, origin_figure_id FROM figures WHERE id = ?').get(tgt);
  assert.deepEqual(JSON.parse(row.weitere_namen).sort(), ['Annchen', 'Frau Berg', 'bergi'].sort());
  assert.equal(row.ist_erzaehler, 1);
  assert.equal(row.origin_figure_id, ahn);
  assert.ok(fkClean());
});

test('Figuren-Merge: eigene Vorband-Herkunft und Rufnamen des Ziels bleiben, Quelle ohne Rufnamen ändert nichts', () => {
  const b = newBook();
  const vorband = newBook();
  const a1 = addFigur(vorband, 'fig_1', 'Anna');
  const a2 = addFigur(vorband, 'fig_2', 'Anni');
  const src = addFigur(b, 'fig_1', 'Anni', { origin_figure_id: a2 });
  const tgt = addFigur(b, 'fig_2', 'Anna', { origin_figure_id: a1, weitere_namen: JSON.stringify(['Annchen']) });
  mergeFigures(b, USER, src, tgt);
  const row = db.prepare('SELECT weitere_namen, ist_erzaehler, origin_figure_id FROM figures WHERE id = ?').get(tgt);
  assert.equal(row.origin_figure_id, a1);
  assert.deepEqual(JSON.parse(row.weitere_namen), ['Annchen']);
  assert.equal(row.ist_erzaehler, 0);
});

test('Figuren-Merge: jede figures-Spalte hat genau eine Merge-Regel', () => {
  // Drift-Gate: eine neue Spalte muss bewusst einer Regel zugeordnet werden, sonst
  // fällt sie beim Zusammenführen still weg (so geschehen mit weitere_namen).
  const { FIG_MERGE_RULES } = require('../../db/entity-merge');
  const cols = db.prepare("SELECT name FROM pragma_table_info('figures')").all().map(r => r.name);
  const seen = new Map();
  for (const [rule, list] of Object.entries(FIG_MERGE_RULES)) {
    for (const c of list) {
      assert.ok(!seen.has(c), `Spalte ${c} in zwei Regeln (${seen.get(c)}, ${rule})`);
      seen.set(c, rule);
    }
  }
  const missing = cols.filter(c => !seen.has(c));
  assert.deepEqual(missing, [], 'figures-Spalten ohne Merge-Regel in db/entity-merge.js#FIG_MERGE_RULES');
  const stale = [...seen.keys()].filter(c => !cols.includes(c));
  assert.deepEqual(stale, [], 'Merge-Regel für eine Spalte, die es nicht gibt');
});

test('Figuren-Merge: Guards — fremdes Buch, fremder User, identische ids', () => {
  const bookA = newBook();
  const bookB = newBook();
  const a = addFigur(bookA, 'fig_1', 'A');
  const b = addFigur(bookB, 'fig_1', 'B');
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(OTHER, 'F');
  const fremd = addFigur(bookA, 'fig_9', 'Fremd', {}, OTHER);

  assert.throws(() => mergeFigures(bookA, USER, a, b), /nicht in Buch/);
  assert.throws(() => mergeFigures(bookA, USER, a, fremd), /nicht in Buch/);
  assert.throws(() => mergeFigures(bookA, USER, a, a), /identisch/);
  assert.throws(() => mergeFigures(bookA, USER, a, 999999), /nicht in Buch/);
  // Nichts angefasst.
  assert.equal(db.prepare('SELECT COUNT(*) n FROM figures WHERE book_id = ?').get(bookA).n, 2);
});

test('Schauplatz-Merge: Kapitel summiert, Bruecken umgehaengt, Quelle weg', () => {
  const book = newBook();
  const ch = addChapter(book, 'Kapitel 1');
  const src = addOrt(book, 'ort_1', 'Bahnhof', { beschreibung: 'aus der Quelle', lat: 47.1, lng: 7.2 });
  const tgt = addOrt(book, 'ort_2', 'Bahnhof Bettlach');
  const fig = addFigur(book, 'fig_1', 'A');
  const szene = addSzene(book, 'Ankunft');
  const item = addResearchItem(book);

  db.prepare('INSERT INTO location_chapters (location_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)').run(src, ch, 2);
  db.prepare('INSERT INTO location_chapters (location_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)').run(tgt, ch, 5);
  db.prepare('INSERT INTO location_figures (location_id, figure_id) VALUES (?, ?)').run(src, fig);
  db.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?, ?)').run(szene, src);
  linkResearch(item, 'location', 'location_id', src);

  const r = mergeLocations(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT COUNT(*) n FROM locations WHERE id = ?').get(src).n, 0);
  assert.equal(db.prepare('SELECT haeufigkeit h FROM location_chapters WHERE location_id = ?').get(tgt).h, 7);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM location_figures WHERE location_id = ? AND figure_id = ?').get(tgt, fig).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scene_locations WHERE scene_id = ? AND location_id = ?').get(szene, tgt).n, 1);
  assert.equal(db.prepare('SELECT location_id x FROM research_item_links WHERE item_id = ?').get(item).x, tgt);
  const row = db.prepare('SELECT beschreibung, lat, lng FROM locations WHERE id = ?').get(tgt);
  assert.equal(row.beschreibung, 'aus der Quelle');
  assert.equal(row.lat, 47.1, 'Koordinaten der Quelle retten den Ziel-Eintrag');
  assert.equal(r.sourceName, 'Bahnhof');
  assert.ok(fkClean());
});

test('Schauplatz-Merge: KI-Herkunft gehört zur Position', () => {
  const book = newBook();
  const geo = (id) => db.prepare('SELECT lat, geo_query, geo_land, geo_fallback FROM locations WHERE id = ?').get(id);
  // Von Hand gesetzter Pin (ohne Herkunft): der Treffer der Quelle beschreibt ihn nicht.
  const s1 = addOrt(book, 'ort_1', 'A', { lat: 46.9, lng: 7.4, geo_query: 'Bern', geo_land: 'ch' });
  const t1 = addOrt(book, 'ort_2', 'B', { lat: 47.3, lng: 7.9 });
  mergeLocations(book, USER, s1, t1);
  assert.deepEqual({ ...geo(t1) }, { lat: 47.3, geo_query: null, geo_land: null, geo_fallback: null });
  // Übernommene Position bringt ihre eigene Herkunft mit, auch über eine alte des Ziels.
  const s2 = addOrt(book, 'ort_3', 'C', { lat: 46.9, lng: 7.4, geo_query: 'Bern', geo_land: 'ch' });
  const t2 = addOrt(book, 'ort_4', 'D', { geo_query: 'Olten', geo_land: 'de' });
  mergeLocations(book, USER, s2, t2);
  assert.deepEqual({ ...geo(t2) }, { lat: 46.9, geo_query: 'Bern', geo_land: 'ch', geo_fallback: null });
});

test('Schauplatz-Merge: geteilte Szene kollidiert nicht', () => {
  const book = newBook();
  const src = addOrt(book, 'ort_1', 'A');
  const tgt = addOrt(book, 'ort_2', 'B');
  const szene = addSzene(book, 'Szene');
  db.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?, ?)').run(szene, src);
  db.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?, ?)').run(szene, tgt);

  assert.doesNotThrow(() => mergeLocations(book, USER, src, tgt));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scene_locations WHERE scene_id = ?').get(szene).n, 1);
  assert.ok(fkClean());
});

test('Schauplatz-Merge: Plot-Beat-Verknüpfungen wandern mit (kein CASCADE-Verlust)', () => {
  const book = newBook();
  const src = addOrt(book, 'ort_1', 'Mühle');
  const tgt = addOrt(book, 'ort_2', 'Alte Mühle');
  const act = db.prepare("INSERT INTO plot_acts (book_id, user_email, name, position) VALUES (?, ?, 'Akt', 0)").run(book, USER).lastInsertRowid;
  const beat = db.prepare("INSERT INTO plot_beats (book_id, act_id, user_email, titel) VALUES (?, ?, ?, 'Beat')").run(book, act, USER).lastInsertRowid;
  const both = db.prepare("INSERT INTO plot_beats (book_id, act_id, user_email, titel) VALUES (?, ?, ?, 'Beat 2')").run(book, act, USER).lastInsertRowid;
  db.prepare('INSERT INTO plot_beat_locations (beat_id, location_id) VALUES (?, ?)').run(beat, src);
  db.prepare('INSERT INTO plot_beat_locations (beat_id, location_id) VALUES (?, ?)').run(both, src);
  db.prepare('INSERT INTO plot_beat_locations (beat_id, location_id) VALUES (?, ?)').run(both, tgt);

  mergeLocations(book, USER, src, tgt);

  const rows = db.prepare('SELECT beat_id FROM plot_beat_locations WHERE location_id = ? ORDER BY beat_id').all(tgt).map(r => r.beat_id);
  assert.deepEqual(rows, [beat, both].sort((a, b) => a - b));
  assert.ok(fkClean());
});

test('Schauplatz-Merge: Unterorte der Quelle hängen danach am Ziel, kein Zyklus', () => {
  const book = newBook();
  const stadt = addOrt(book, 'ort_0', 'Olten');
  const src = addOrt(book, 'ort_1', 'Hotel Krone', { parent_id: stadt });
  const kind = addOrt(book, 'ort_2', 'Gaststube', { parent_id: src });
  // Ziel liegt UNTER der Quelle — nach dem Merge darf es nicht auf sich selbst zeigen.
  const tgt = addOrt(book, 'ort_3', 'Krone', { parent_id: src });

  mergeLocations(book, USER, src, tgt);

  const parentOf = (id) => db.prepare('SELECT parent_id p FROM locations WHERE id = ?').get(id).p;
  assert.equal(parentOf(kind), tgt, 'Kind der Quelle hängt am Ziel');
  assert.equal(parentOf(tgt), stadt, 'Ziel rückt an den Platz der Quelle');
  assert.ok(fkClean());
});

test('Schauplatz-Merge: Elternort der Quelle wird nicht übernommen, wenn er ein Nachfahre des Ziels ist', () => {
  const book = newBook();
  const tgt = addOrt(book, 'ort_1', 'Stadt');
  const unter = addOrt(book, 'ort_2', 'Quartier', { parent_id: tgt });
  const src = addOrt(book, 'ort_3', 'Stadt (alt)', { parent_id: unter });

  mergeLocations(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT parent_id p FROM locations WHERE id = ?').get(tgt).p, null);
  assert.ok(fkClean());
});

test('Szenen-Merge: Figuren/Orte/Recherche wandern, Quelle weg', () => {
  const book = newBook();
  const ch = addChapter(book, 'Kapitel 1');
  const src = addSzene(book, 'Ankunft am Bahnhof', { kommentar: 'aus der Quelle', chapter_id: ch });
  const tgt = addSzene(book, 'Ankunft');
  const fig = addFigur(book, 'fig_1', 'A');
  const ort = addOrt(book, 'ort_1', 'Bahnhof');
  const item = addResearchItem(book);

  db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(src, fig);
  db.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?, ?)').run(src, ort);
  linkResearch(item, 'scene', 'scene_id', src);

  const r = mergeScenes(book, USER, src, tgt);

  assert.equal(db.prepare('SELECT COUNT(*) n FROM figure_scenes WHERE id = ?').get(src).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scene_figures WHERE scene_id = ? AND figure_id = ?').get(tgt, fig).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scene_locations WHERE scene_id = ? AND location_id = ?').get(tgt, ort).n, 1);
  assert.equal(db.prepare('SELECT scene_id x FROM research_item_links WHERE item_id = ?').get(item).x, tgt);
  const row = db.prepare('SELECT kommentar, chapter_id FROM figure_scenes WHERE id = ?').get(tgt);
  assert.equal(row.kommentar, 'aus der Quelle');
  assert.equal(row.chapter_id, ch, 'Kapitel-Zuordnung der Quelle rettet die verwaiste Szene');
  assert.equal(r.sourceName, 'Ankunft am Bahnhof');
  assert.ok(fkClean());
});

test('Szenen-Merge: dieselbe Figur an beiden Szenen kollidiert nicht', () => {
  const book = newBook();
  const src = addSzene(book, 'A');
  const tgt = addSzene(book, 'B');
  const fig = addFigur(book, 'fig_1', 'F');
  db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(src, fig);
  db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(tgt, fig);

  assert.doesNotThrow(() => mergeScenes(book, USER, src, tgt));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM scene_figures WHERE figure_id = ?').get(fig).n, 1);
  assert.ok(fkClean());
});

test('Recherche-Link auf beide Seiten: UNIQUE-Tupel kollidiert nicht, ein Link bleibt', () => {
  const book = newBook();
  const src = addFigur(book, 'fig_1', 'A');
  const tgt = addFigur(book, 'fig_2', 'B');
  const item = addResearchItem(book);
  linkResearch(item, 'figure', 'figure_id', src);
  linkResearch(item, 'figure', 'figure_id', tgt);

  assert.doesNotThrow(() => mergeFigures(book, USER, src, tgt));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM research_item_links WHERE item_id = ?').get(item).n, 1);
  assert.ok(fkClean());
});

test('Figuren-Merge: Rufname der Quelle bleibt, auch wenn gleichzeitig ein eigener zum Kurznamen wird', () => {
  const b = newBook();
  const ins = db.prepare('INSERT INTO figures (book_id, fig_id, name, kurzname, weitere_namen, updated_at, user_email) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const ziel = ins.run(b, 'fig_z', 'Anton Berger', null, '["A. Berger"]', NOW, USER).lastInsertRowid;
  const quelle = ins.run(b, 'fig_q', 'A. Berger', null, '["Tony"]', NOW, USER).lastInsertRowid;
  mergeFigures(b, USER, Number(quelle), Number(ziel));
  const row = db.prepare('SELECT kurzname, weitere_namen FROM figures WHERE id = ?').get(ziel);
  assert.equal(row.kurzname, 'A. Berger');
  assert.deepEqual(JSON.parse(row.weitere_namen), ['Tony']);
});

test('Figuren-Merge: verstorben und Todesdatum der Quelle gehen aufs Ziel über', () => {
  const b = newBook();
  const src = addFigur(b, 'fig_1', 'Anni', { verstorben: 1, todestag: '1972' });
  const tgt = addFigur(b, 'fig_2', 'Anna Berg');
  mergeFigures(b, USER, src, tgt);
  assert.deepEqual({ ...db.prepare('SELECT verstorben, todestag FROM figures WHERE id = ?').get(tgt) }, { verstorben: 1, todestag: '1972' });
});

test('Merge im Vorband: die übernommenen Einträge des Folgebands zeigen danach auf das Ziel', () => {
  const b1 = newBook(), b2 = newBook();
  const src = addFigur(b1, 'fig_1', 'Anni'), tgt = addFigur(b1, 'fig_2', 'Anna');
  const folge = addFigur(b2, 'fig_1', 'Anna', { origin_figure_id: src });
  mergeFigures(b1, USER, src, tgt);
  assert.equal(db.prepare('SELECT origin_figure_id o FROM figures WHERE id = ?').get(folge).o, tgt);
  const os1 = addOrt(b1, 'ort_1', 'Hof'), ot = addOrt(b1, 'ort_2', 'Bauernhof');
  const ofolge = addOrt(b2, 'ort_1', 'Hof', { origin_location_id: os1 });
  mergeLocations(b1, USER, os1, ot);
  assert.equal(db.prepare('SELECT origin_location_id o FROM locations WHERE id = ?').get(ofolge).o, ot);
  assert.ok(fkClean());
});

test('Figur ohne Eigennamen: führt der Autor einen echten Namen hinein, gilt sie nicht mehr als namenlos', () => {
  const bookId = newBook();
  const neu = (name, kurzname, namenlos) => db.prepare(`INSERT INTO figures (book_id, fig_id, name, kurzname, namenlos, user_email, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(bookId, `f${++seq}`, name, kurzname, namenlos, USER, NOW).lastInsertRowid;
  const ziel = neu('Kellnerin im Rumpel', null, 1);
  const quelle = neu('Rosa Keller', 'Rosa', 0);
  mergeFigures(bookId, USER, quelle, ziel);
  assert.equal(db.prepare('SELECT namenlos FROM figures WHERE id = ?').pluck().get(ziel), null);
  // Der Eigenname kann auch nur als Rufname an einer umschriebenen Figur stehen.
  const ziel2 = neu('Frau am Tresen', null, 1);
  mergeFigures(bookId, USER, neu('Kellnerin im Rumpel', 'Rosa', null), ziel2);
  assert.equal(db.prepare('SELECT namenlos FROM figures WHERE id = ?').pluck().get(ziel2), null);
});
