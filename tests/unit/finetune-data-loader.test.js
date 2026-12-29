'use strict';
// Finetune-Export, Daten-Lader (routes/jobs/finetune-export/data-loader.js):
// ausgemusterte Figuren, Orte und Szenen (`stale = 1`, «nicht mehr im Text»)
// fallen samt ihren Kanten weg; Kapitel- und Abschnittsnamen der Relationen
// kommen aus den Inhaltstabellen (Namens-JOIN im db/-Modul), auch für
// ausgeschlossene Kapitel.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');

useTmpDb('finetune-data-loader');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const { loadFinetuneData } = require('../../routes/jobs/finetune-export/data-loader');

const U = 'loader@ft.test';
const B = 7701;
const NOW = '2026-01-01T00:00:00.000Z';

function seed() {
  appUsers.createUser({ email: U, displayName: 'Lena' });
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(B, 'Buch', NOW, NOW);
  const ch = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)');
  ch.run(77011, B, 'Erstes Kapitel', 0, NOW);
  ch.run(77012, B, 'Zweites Kapitel', 1, NOW);
  const pg = db.prepare('INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html) VALUES (?, ?, ?, ?, ?, ?, ?)');
  pg.run(770111, B, 'Ankunft', 77011, 0, NOW, '<p>Anna kommt an.</p>');
  pg.run(770121, B, 'Abschied', 77012, 0, NOW, '<p>Anna geht.</p>');

  const fig = db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email, sort_order, stale)
                          VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`);
  const anna = fig.get(B, 'f1', 'Anna', NOW, U, 0, 0).id;
  const alt = fig.get(B, 'f2', 'Annette', NOW, U, 1, 1).id;
  const bert = fig.get(B, 'f3', 'Bert', NOW, U, 2, 0).id;

  const loc = db.prepare(`INSERT INTO locations (book_id, loc_id, name, updated_at, user_email, sort_order, stale)
                          VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`);
  const bahnhof = loc.get(B, 'l1', 'Bahnhof', NOW, U, 0, 0).id;
  const muehle = loc.get(B, 'l2', 'Alte Mühle', NOW, U, 1, 1).id;

  const lc = db.prepare('INSERT INTO location_chapters (location_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)');
  lc.run(bahnhof, 77011, 3);
  lc.run(bahnhof, 77012, 1);
  lc.run(muehle, 77012, 2);
  const lf = db.prepare('INSERT INTO location_figures (location_id, figure_id) VALUES (?, ?)');
  lf.run(bahnhof, anna);
  lf.run(bahnhof, alt);

  const fa = db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)');
  fa.run(anna, 77012, 5);
  fa.run(anna, 77011, 2);
  fa.run(alt, 77011, 1);

  const fe = db.prepare('INSERT INTO figure_events (figure_id, datum, ereignis, sort_order) VALUES (?, ?, ?, ?)');
  fe.run(anna, '2020', 'Anna zieht um', 0);
  fe.run(alt, '2019', 'Annette zieht um', 1);

  const rel = db.prepare('INSERT INTO figure_relations (book_id, from_fig_id, to_fig_id, typ, user_email) VALUES (?, ?, ?, ?, ?)');
  rel.run(B, anna, bert, 'freund', U);
  rel.run(B, alt, bert, 'feind', U);

  const sc = db.prepare(`INSERT INTO figure_scenes (book_id, user_email, titel, chapter_id, page_id, sort_order, stale)
                         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`);
  const s1 = sc.get(B, U, 'Ankunft am Bahnhof', 77011, 770111, 0, 0).id;
  const s2 = sc.get(B, U, 'Verworfene Szene', 77012, 770121, 1, 1).id;
  const sf = db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)');
  sf.run(s1, anna);
  sf.run(s1, alt);
  sf.run(s2, bert);
  const sl = db.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?, ?)');
  sl.run(s1, bahnhof);
  sl.run(s1, muehle);
  sl.run(s2, bahnhof);
  return { anna, alt, bert, bahnhof, muehle, s1, s2 };
}

const ids = seed();
const pageContents = [
  { id: 770111, title: 'Ankunft', chapter: 'Erstes Kapitel', chapter_id: 77011, text: 'Anna kommt an. Annette. Bert. Bahnhof. Alte Mühle.' },
  { id: 770121, title: 'Abschied', chapter: 'Zweites Kapitel', chapter_id: 77012, text: 'Anna geht.' },
];
const data = loadFinetuneData({ bookIdInt: B, userEmail: U, pageContents, langIsEn: false });

test('Kapitel- und Abschnittsnamen der Relationen', () => {
  assert.deepEqual(data.chaptersByLocPk.get(ids.bahnhof), ['Erstes Kapitel', 'Zweites Kapitel'], 'nach Häufigkeit');
  assert.deepEqual(data.appearancesByFigPk.get(ids.anna), ['Zweites Kapitel', 'Erstes Kapitel']);
  const s1 = data.sceneRows.find(s => s.id === ids.s1);
  assert.equal(s1.kapitel, 'Erstes Kapitel');
  assert.equal(s1.seite, 'Ankunft');
  assert.equal(s1.chapter_id, 77011);
  assert.equal(s1.page_id, 770111);
});

test('ausgemusterte Figuren fallen samt Kanten weg', () => {
  assert.deepEqual(data.figRows.map(f => f.fig_id), ['f1', 'f3']);
  assert.equal(data.appearancesByFigPk.has(ids.alt), false, 'Auftritte');
  assert.equal(data.eventsByFigPk.has(ids.alt), false, 'Ereignisse');
  assert.deepEqual(data.figRelRows.map(r => [r.from_fig_id, r.to_fig_id]), [['f1', 'f3']], 'Beziehungen');
  assert.deepEqual(data.figsByLocPk.get(ids.bahnhof), ['f1'], 'Figuren am Ort');
  assert.deepEqual(data.figsByScene.get(ids.s1), ['f1'], 'Figuren der Szene');
});

test('ausgemusterte Orte fallen samt Kanten weg', () => {
  assert.deepEqual(data.locRows.map(l => l.loc_id), ['l1']);
  assert.equal(data.chaptersByLocPk.has(ids.muehle), false, 'Kapitel des Orts');
  assert.deepEqual(data.locsByScene.get(ids.s1), ['l1'], 'Orte der Szene');
});

test('ausgemusterte Szenen fallen samt Kanten weg', () => {
  assert.deepEqual(data.sceneRows.map(s => s.id), [ids.s1]);
  assert.equal(data.figsByScene.has(ids.s2), false);
  assert.equal(data.locsByScene.has(ids.s2), false);
  assert.deepEqual(data.scenesByLocPk.get(ids.bahnhof), [ids.s1]);
});

test('Besetzung und Schauplätze je Kapitel-ID, ohne Ausgemusterte', () => {
  assert.deepEqual(data.figNamesByChapterId.get(77011), ['Anna']);
  assert.deepEqual(data.figNamesByChapterId.get(77012), ['Anna']);
  assert.deepEqual(data.locNamesByChapterId.get(77011), ['Bahnhof']);
  assert.deepEqual(data.locNamesByChapterId.get(77012), ['Bahnhof'], 'Alte Mühle ist ausgemustert');
});

// Das erste Kapitel einer Figur gilt in den Beispielen als ihr Hauptkapitel.
test('Kapitel einer Figur nach Szenenzahl, nicht nach KI-Häufigkeit', () => {
  const carla = db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email, sort_order, stale)
                            VALUES (?, 'f9', 'Carla', ?, ?, 9, 0) RETURNING id`).get(B, NOW, U).id;
  const fa = db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)');
  fa.run(carla, 77011, 2);
  fa.run(carla, 77012, 1);
  for (let i = 0; i < 3; i++) {
    const sid = db.prepare(`INSERT INTO figure_scenes (book_id, user_email, titel, chapter_id, sort_order, stale, updated_at)
                            VALUES (?, ?, ?, 77012, ?, 0, ?) RETURNING id`).get(B, U, `Carla ${i}`, 10 + i, NOW).id;
    db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(sid, carla);
  }
  const neu = loadFinetuneData({ bookIdInt: B, userEmail: U, pageContents, langIsEn: false });
  assert.deepEqual(neu.appearancesByFigPk.get(carla), ['Zweites Kapitel', 'Erstes Kapitel']);
});
