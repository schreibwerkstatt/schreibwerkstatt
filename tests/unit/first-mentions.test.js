'use strict';
// «Erste Erwähnung» als Verweis auf einen Abschnitt (db/first-mentions.js): nennt die KI
// nur ein Kapitel, gilt der frühste belegte Abschnitt darin. Dazu die Abschnitte, in denen
// ein Eintrag vorkommt, ohne beim Namen genannt zu sein (db/catalog-mentions.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('first-mentions');
require('../../db/migrations');
const { db } = require('../../db/connection');
const { seedBook } = require('./_helpers/seed');
const { linkFirstMentions } = require('../../db/first-mentions');
const { listMentionPages } = require('../../db/catalog-mentions');

const A = 'a@x.ch', B = 'b@x.ch', NOW = new Date().toISOString();
let next = 90000;
const id = () => ++next;

/** Buch: Kapitel «Berlin» (mit Unterkapitel «Ostberlin») und «Norden». Die Abschnitts-IDs
 *  laufen gegen die Leseordnung: der erste Abschnitt hat die höchste ID. */
function buch() {
  const book = seedBook(db, { owner: A, users: [B] });
  const chapter = (name, position, parent = null) => {
    const c = id();
    db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, parent_chapter_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(c, book, name, position, parent, NOW);
    return c;
  };
  const berlin = chapter('Berlin', 0), ost = chapter('Ostberlin', 1, berlin), norden = chapter('Norden', 2);
  const base = next + 10;
  next = base;
  const page = (offset, name, ch, position) => {
    db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(base - offset, book, ch, name, position, NOW);
    return base - offset;
  };
  const p = {
    b1: page(1, 'Zoo', berlin, 0), b2: page(2, 'Bühne', berlin, 1), o1: page(3, 'Hof', ost, 0),
    n1: page(4, 'Berlin', norden, 0), n2: page(5, 'Hafen', norden, 1),
  };
  const katalog = (table, extra) => (name, erste, { pageId = null, user = A } = {}) => {
    const r = db.prepare(`INSERT INTO ${table} (book_id, ${extra.key}, ${extra.name}, erste_erwaehnung, erste_erwaehnung_page_id, user_email, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(book, `x_${id()}`, name, erste, pageId, user, NOW);
    return Number(r.lastInsertRowid);
  };
  const szene = (pageId, { figuren = [], orte = [], stale = 0 } = {}) => {
    const s = Number(db.prepare('INSERT INTO figure_scenes (book_id, user_email, titel, page_id, stale) VALUES (?, ?, ?, ?, ?)')
      .run(book, A, 'Szene', pageId, stale).lastInsertRowid);
    for (const f of figuren) db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(s, f);
    for (const o of orte) db.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?, ?)').run(s, o);
  };
  return {
    book, p, berlin, norden, szene,
    figur: katalog('figures', { key: 'fig_id', name: 'name' }),
    ort: katalog('locations', { key: 'loc_id', name: 'name' }),
    song: katalog('songs', { key: 'song_uid', name: 'titel' }),
    nennt: (kind, eid, pageId, count = 1) => db.prepare(
      `INSERT INTO page_${kind}_mentions (page_id, ${kind}_id, count) VALUES (?, ?, ?)`).run(pageId, eid, count),
    ereignis: (fig, pageId) => db.prepare('INSERT INTO figure_events (figure_id, datum, ereignis, page_id) VALUES (?, ?, ?, ?)')
      .run(fig, '1999', 'kommt an', pageId),
  };
}
const link = (table, eid) => db.prepare(`SELECT erste_erwaehnung_page_id AS p FROM ${table} WHERE id = ?`).get(eid).p;

test('nur ein Kapitel genannt: frühster belegter Abschnitt darin, in Leseordnung', async () => {
  const b = buch();
  const name = b.figur('Anna', 'Berlin'), szene = b.figur('Die Kellnerin', 'Berlin'), ereignis = b.figur('Der Arzt', 'Norden');
  b.nennt('figure', name, b.p.b2); b.nennt('figure', name, b.p.b1);
  b.szene(b.p.b2, { figuren: [szene] });
  b.ereignis(ereignis, b.p.n2);
  const ort = b.ort('Bar', 'Berlin'), song = b.song('Heroes', 'Norden');
  b.szene(b.p.b2, { orte: [ort] });
  b.nennt('song', song, b.p.n2);
  await linkFirstMentions(b.book);
  assert.equal(link('figures', name), b.p.b1);
  assert.equal(link('figures', szene), b.p.b2);
  assert.equal(link('figures', ereignis), b.p.n2);
  assert.equal(link('locations', ort), b.p.b2);
  assert.equal(link('songs', song), b.p.n2);
});

test('ein Namenstreffer in einem anderen Kapitel zählt nicht, ein Unterkapitel gehört dazu', async () => {
  const b = buch();
  const schweizer = b.figur('Schweizer vom Bodensee', 'Norden'), nurAussen = b.figur('Freundin', 'Norden'), hof = b.figur('Wirt', 'Berlin');
  b.nennt('figure', schweizer, b.p.b1); b.szene(b.p.n2, { figuren: [schweizer] });
  b.nennt('figure', nurAussen, b.p.b1);
  b.szene(b.p.o1, { figuren: [hof] });
  await linkFirstMentions(b.book);
  assert.equal(link('figures', schweizer), b.p.n2);
  assert.equal(link('figures', nurAussen), null);
  assert.equal(link('figures', hof), b.p.o1);
});

test('genannter Abschnitt bleibt, ausgemusterte Szenen zählen nicht, ohne Angabe kein Verweis', async () => {
  const b = buch();
  const genannt = b.ort('Mole', 'Hafen', { pageId: b.p.n2 }), alt = b.ort('Keller', 'Berlin'), leer = b.ort('Turm', null);
  b.szene(b.p.n1, { orte: [genannt] });
  b.szene(b.p.b1, { orte: [alt], stale: 1 });
  b.nennt('location', leer, b.p.b1);
  await linkFirstMentions(b.book);
  assert.equal(link('locations', genannt), b.p.n2);
  assert.equal(link('locations', alt), null);
  assert.equal(link('locations', leer), null);
});

test('Bestand: Verweis auf den gleichnamigen Abschnitt eines anderen Kapitels wird berichtigt', async () => {
  const b = buch();
  const mit = b.figur('Anna', 'Berlin', { pageId: b.p.n1 }), ohne = b.figur('Unbekannt', 'Berlin', { pageId: b.p.n1 });
  const dort = b.figur('Lotse', 'Berlin', { pageId: b.p.n1 });
  db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit) VALUES (?, ?, 1)').run(dort, b.norden);
  b.nennt('figure', mit, b.p.b2);
  await linkFirstMentions(b.book);
  assert.equal(link('figures', mit), b.p.b2);
  assert.equal(link('figures', ohne), null);
  // Nur im Kapitel «Norden» belegt: dort heisst ein Abschnitt so.
  assert.equal(link('figures', dort), b.p.n1);
});

test('Name nicht mehr auflösbar: der gesetzte Verweis bleibt, ein fehlender kommt aus dem ganzen Buch', async () => {
  const b = buch();
  const umbenannt = b.figur('Anna', 'Alter Titel', { pageId: b.p.n2 }), offen = b.figur('Ben', 'Alter Titel');
  b.nennt('figure', umbenannt, b.p.b1);
  b.szene(b.p.o1, { figuren: [offen] }); b.nennt('figure', offen, b.p.n1);
  await linkFirstMentions(b.book);
  assert.equal(link('figures', umbenannt), b.p.n2);
  assert.equal(link('figures', offen), b.p.o1);
});

test('jedes Konto für sich, zweiter Lauf schreibt nichts, neue Reihenfolge zieht nach', async () => {
  const b = buch();
  const meine = b.figur('Anna', 'Berlin'), fremde = b.figur('Anna', 'Berlin', { user: B });
  b.nennt('figure', meine, b.p.b1); b.nennt('figure', meine, b.p.b2);
  b.nennt('figure', fremde, b.p.b2);
  assert.deepEqual(await linkFirstMentions(b.book), { figure: 2, location: 0, song: 0 });
  assert.equal(link('figures', fremde), b.p.b2);
  assert.deepEqual(await linkFirstMentions(b.book), { figure: 0, location: 0, song: 0 });
  db.prepare('UPDATE pages SET position = 9 WHERE page_id = ?').run(b.p.b1);
  await linkFirstMentions(b.book);
  assert.equal(link('figures', meine), b.p.b2);
});

test('Vorkommen: Szenen und Ereignisse zählen als Abschnitt, die Zahl nur wörtliche Nennungen', () => {
  const b = buch();
  const f = b.figur('Taffe Dame', 'Norden', { pageId: b.p.n1 }), o = b.ort('Haus der Dame', 'Norden');
  b.nennt('figure', f, b.p.n2, 3); b.szene(b.p.n2, { figuren: [f], orte: [o] });
  b.ereignis(f, b.p.b2); b.ereignis(f, b.p.b2);
  b.szene(b.p.b1, { figuren: [f], orte: [o], stale: 1 });
  const pages = (kind) => [...listMentionPages(kind, b.book, A).values()].flat().map(m => [m.page_id, m.count]);
  const nachId = (x, y) => x[0] - y[0];
  assert.deepEqual(pages('figure'), [[b.p.n2, 3], [b.p.b2, 0], [b.p.n1, 0]].sort(nachId));
  assert.deepEqual(pages('location'), [[b.p.n2, 0]]);
  assert.equal(listMentionPages('figure', b.book, B).size, 0);
});
