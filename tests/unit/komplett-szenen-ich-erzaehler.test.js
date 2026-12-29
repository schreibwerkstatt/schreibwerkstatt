'use strict';
// Komplettanalyse: In einem Buch mit Ich-Perspektive (book_settings.erzaehlperspektive
// = 'ich') und genau einer aktiven Erzähler-Figur (figures.ist_erzaehler) hängt
// saveSzenenAndEvents diese Figur an jede Szene. Die Ich-Stimme erlebt jede Szene ihrer
// Erzählung; das Modell trägt sie aber oft nicht in figuren_namen ein, weil ihr Name im
// Text kaum steht (Prod, Buch 1000016: Erzähler in 2 von 48 Szenen).
// Beim Wiedererkennen über Läufe zählt sie nicht als gemeinsame Figur — sonst teilten
// alle Szenen des Buchs eine Figur. Doku: docs/komplett.md.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-szenen-ich-erzaehler');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveSzenenAndEvents, planSzenenMatch } = require('../../routes/jobs/komplett/szenen-save');

const USER = 'autor@x.ch';
const log = { info() {}, warn() {} };
const now = new Date().toISOString();
let nextBook = 7400;

// Buch mit Kapitel, zwei Abschnitten und den angegebenen Figuren.
function setupBook(perspektive, figuren) {
  const book = nextBook++;
  const ch = book * 10;
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(book, 'Testbuch', now, now, USER);
  db.prepare('INSERT INTO book_settings (book_id, erzaehlperspektive, updated_at) VALUES (?, ?, ?)')
    .run(book, perspektive, now);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(ch, book, 'Kapitel', 0, now);
  const pg = db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, updated_at) VALUES (?, ?, ?, ?, ?)');
  pg.run(ch + 1, book, ch, 'Eins', now);
  pg.run(ch + 2, book, ch, 'Zwei', now);
  const ids = {};
  for (const [figId, name, erz] of figuren) {
    ids[figId] = Number(db.prepare(
      'INSERT INTO figures (book_id, fig_id, name, user_email, ist_erzaehler, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(book, figId, name, USER, erz ? 1 : 0, now).lastInsertRowid);
  }
  const idMaps = {
    chNameToId: { Kapitel: ch },
    pageNameToIdByChapter: { [ch]: { Eins: ch + 1, Zwei: ch + 2 } },
  };
  return { book, ids, idMaps };
}

const szene = (titel, seite, figIds) => ({
  titel, kapitel: 'Kapitel', seite, wertung: 'mittel', kommentar: null,
  fig_ids: figIds, ort_ids: [], sort_order: 0,
});

function figurenJeSzene(book) {
  const rows = db.prepare(`
    SELECT s.titel, f.fig_id FROM figure_scenes s
    LEFT JOIN scene_figures sf ON sf.scene_id = s.id
    LEFT JOIN figures f ON f.id = sf.figure_id
    WHERE s.book_id = ? AND s.stale = 0 ORDER BY s.titel, f.fig_id`).all(book);
  const out = {};
  for (const r of rows) (out[r.titel] ??= []).push(...(r.fig_id ? [r.fig_id] : []));
  return out;
}

test.before(() => {
  db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'Autor');
});

test('Ich-Buch: die Erzähler-Figur steht in jeder Szene', () => {
  const { book, idMaps } = setupBook('ich', [['fig_1', 'David', true], ['fig_2', 'Arameh', false]]);
  saveSzenenAndEvents(book, USER, [
    szene('Ohne Figur', 'Eins', []),
    szene('Mit Arameh', 'Zwei', ['fig_2']),
    szene('Mit David', 'Zwei', ['fig_1']),
  ], [], {}, idMaps, log, null);
  assert.deepEqual(figurenJeSzene(book), {
    'Mit Arameh': ['fig_1', 'fig_2'],
    'Mit David': ['fig_1'],
    'Ohne Figur': ['fig_1'],
  });
});

test('Kein Ich-Buch oder nicht genau eine Erzähler-Figur: nichts wird ergänzt', () => {
  const gemischt = setupBook('gemischt', [['fig_1', 'David', true]]);
  saveSzenenAndEvents(gemischt.book, USER, [szene('Leer', 'Eins', [])], [], {}, gemischt.idMaps, log, null);
  assert.deepEqual(figurenJeSzene(gemischt.book), { Leer: [] });

  const zwei = setupBook('ich', [['fig_1', 'David', true], ['fig_2', 'Doris', true]]);
  saveSzenenAndEvents(zwei.book, USER, [szene('Leer', 'Eins', [])], [], {}, zwei.idMaps, log, null);
  assert.deepEqual(figurenJeSzene(zwei.book), { Leer: [] });
});

test('Wiedererkennen: die Erzähler-Figur zählt nicht als gemeinsame Figur', () => {
  const { book, idMaps, ids } = setupBook('ich', [
    ['fig_1', 'David', true], ['fig_2', 'Arameh', false], ['fig_3', 'Benj', false],
  ]);
  // Lauf 1: «Der Streit» auf Abschnitt Eins mit Arameh (+ Erzähler ergänzt).
  saveSzenenAndEvents(book, USER, [szene('Der Streit', 'Eins', ['fig_2'])], [], {}, idMaps, log, null);
  // Lauf 2: gleichnamige Szene auf einem anderen Abschnitt mit einer anderen Figur.
  // Ohne den Erzähler: anderer Abschnitt + disjunkte Figuren → Widerspruch → kein
  // automatischer Match. Mit ihm teilten beide eine Figur und würden still verschmolzen.
  const ch = idMaps.chNameToId.Kapitel;
  const plan = planSzenenMatch(book, USER, [{
    titel: 'Der Streit', chapterId: ch, pageId: ch + 2, fig_ids: ['fig_1', 'fig_3'], ort_ids: [],
  }], {});
  assert.equal(plan.matchOf.size, 0, 'kein stiller Match über die Erzähler-Figur');
  assert.ok(ids.fig_1);
});
