'use strict';
// Integration: Wechselt ein Abschnitt das Kapitel, folgen die Kapitelbezüge der Analyse
// (db/page-chapter-follow.js, eingehängt in db/book-order.js#materializeTree).
//
// Ohne das Nachführen stünden Szene und Ereignis weiter im alten Kapitel: der Text hat sich
// nicht geändert, also liest auch der Delta-Lauf den Abschnitt nicht neu.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

const U = 'tester@test.dev', U2 = 'zweite@test.dev', T = '2026-01-01T00:00:00.000Z';
let ctx, bookOrder, contentStore, stand;
test.before(() => {
  ctx = bootstrap();
  bookOrder = require('../../db/book-order');
  contentStore = require('../../lib/content-store');
  stand = require('../../db/komplett-zeitstrahl-stand');
  ctx.dbSchema.db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(U2);
});
test.after(() => { ctx.cleanup(); });

const db = () => ctx.dbSchema.db;
const one = (sql, ...a) => db().prepare(sql).pluck().get(...a);
const all = (sql, ...a) => db().prepare(sql).pluck().all(...a);
const run = (sql, ...a) => Number(db().prepare(sql).run(...a).lastInsertRowid);

const page = (id) => ({ type: 'page', id });
const chapter = (id, ...children) => ({ type: 'chapter', id, children });

// Zwei Kapitel mit je zwei Abschnitten, dazu ein leeres drittes. Kapitel A = b*100+1 …,
// Abschnitte b*100+11 … b*100+14.
let nextBook = 700;
function seed() {
  const b = nextBook++, [A, B, C] = [1, 2, 3].map(i => b * 100 + i), [p1, p2, p3, p4] = [11, 12, 13, 14].map(i => b * 100 + i);
  ctx.dbSeed.setBook({
    chapters: [{ id: A, book_id: b, name: 'A' }, { id: B, book_id: b, name: 'B' }, { id: C, book_id: b, name: 'C' }],
    pages: [[p1, A], [p2, A], [p3, B], [p4, B]].map(([id, ch]) => ({ id, book_id: b, chapter_id: ch, name: `S${id}`, updated_at: T })),
    pageBodies: Object.fromEntries([p1, p2, p3, p4].map(id => [id, '<p>Text.</p>'])),
  });
  bookOrder.putOrder(b, [chapter(A, page(p1), page(p2)), chapter(B, page(p3), page(p4)), chapter(C)]);
  return { b, A, B, C, p1, p2, p3, p4 };
}
const figur = (b, user) => run('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at) VALUES (?,?,?,?,?)', b, 'fig_1', 'Anna', user, T);
const ort = (b, user) => run('INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?,?,?,?,?)', b, 'ort_1', 'Bern', user, T);
const szene = (b, user, ch, pg, stale = 0) => run('INSERT INTO figure_scenes (book_id, user_email, titel, chapter_id, page_id, updated_at, stale) VALUES (?,?,?,?,?,?,?)', b, user, 'Szene', ch, pg, T, stale);
const ereignis = (f, ch, pg) => run("INSERT INTO figure_events (figure_id, datum, datum_year, ereignis, typ, chapter_id, page_id) VALUES (?, '1990', 1990, ?, 'persoenlich', ?, ?)", f, `Ereignis ${pg}`, ch, pg);
const fakt = (b, user, text, pages, chapters, gepflegt = 0) => {
  const id = run("INSERT INTO world_facts (book_id, user_email, kategorie, subjekt, fakt, sort_order, updated_at, manually_edited) VALUES (?,?,'ort','Bern',?,0,?,?)", b, user, text, T, gepflegt);
  for (const p of pages) run('INSERT INTO world_fact_pages (fact_id, page_id) VALUES (?,?)', id, p);
  for (const c of chapters) run('INSERT INTO world_fact_chapters (fact_id, chapter_id, manual) VALUES (?,?,0)', id, c);
  return id;
};
const factChapters = (id) => all('SELECT chapter_id FROM world_fact_chapters WHERE fact_id = ? ORDER BY chapter_id', id);

test('Abschnitt in ein anderes Kapitel: Szenen, Ereignisse und Altersbelege beider User folgen', () => {
  const s = seed();
  const f = figur(s.b, U), f2 = figur(s.b, U2), o = ort(s.b, U);
  const sz = szene(s.b, U, s.A, s.p2), alt = szene(s.b, U, s.A, s.p2, 1), sz2 = szene(s.b, U2, s.A, s.p2), bleibt = szene(s.b, U, s.A, s.p1);
  run('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?,?)', sz, f);
  run('INSERT INTO scene_locations (scene_id, location_id) VALUES (?,?)', sz, o);
  const ev = ereignis(f, s.A, s.p2), ev2 = ereignis(f2, s.A, s.p2), evBleibt = ereignis(f, s.A, s.p1);
  run("INSERT INTO figure_age_belege (figure_id, book_id, art, wert, zitat, page_id, chapter_id) VALUES (?,?,'alter',30,'dreissig',?,?)", f, s.b, s.p2, s.A);

  bookOrder.putOrder(s.b, [chapter(s.A, page(s.p1)), chapter(s.B, page(s.p3), page(s.p4)), chapter(s.C, page(s.p2))]);

  const kapSz = (id) => one('SELECT chapter_id FROM figure_scenes WHERE id = ?', id);
  const kapEv = (id) => one('SELECT chapter_id FROM figure_events WHERE id = ?', id);
  assert.deepEqual([sz, alt, sz2, bleibt].map(kapSz), [s.C, s.C, s.C, s.A]);
  assert.deepEqual([ev, ev2, evBleibt].map(kapEv), [s.C, s.C, s.A]);
  assert.equal(one('SELECT chapter_id FROM figure_age_belege WHERE figure_id = ?', f), s.C);
  // Abgeleitete Kapitel: ergänzt, damit Figur und Schauplatz im neuen Kapitel erscheinen.
  assert.ok(all('SELECT chapter_id FROM figure_appearances WHERE figure_id = ?', f).includes(s.C));
  assert.ok(all('SELECT chapter_id FROM figure_appearances WHERE figure_id = ?', f2).includes(s.C));
  assert.ok(all('SELECT chapter_id FROM location_chapters WHERE location_id = ?', o).includes(s.C));
});

test('Umsortieren innerhalb des Kapitels und Umhängen des ganzen Kapitels ändern keinen Bezug', () => {
  const s = seed(), f = figur(s.b, U);
  // Ein abweichender Bezug, den nur ein echter Wechsel anfassen darf.
  const sz = szene(s.b, U, s.B, s.p1), ev = ereignis(f, s.A, s.p2);
  bookOrder.putOrder(s.b, [chapter(s.C), chapter(s.B, page(s.p3), page(s.p4), chapter(s.A, page(s.p2), page(s.p1)))]);
  assert.equal(one('SELECT chapter_id FROM figure_scenes WHERE id = ?', sz), s.B);
  assert.equal(one('SELECT chapter_id FROM figure_events WHERE id = ?', ev), s.A);
});

test('Kapitel gelöscht: seine Szenen und Ereignisse gehen mit den Abschnitten ins Elternkapitel, ohne Eltern bleiben sie ohne Kapitel', async () => {
  const s = seed(), f = figur(s.b, U);
  bookOrder.putOrder(s.b, [chapter(s.A, page(s.p1), page(s.p2), chapter(s.B, page(s.p3), page(s.p4))), chapter(s.C)]);
  const sz = szene(s.b, U, s.B, s.p3), ev = ereignis(f, s.B, s.p4);
  await contentStore.deleteChapter(s.B, null);
  assert.equal(one('SELECT chapter_id FROM pages WHERE page_id = ?', s.p3), s.A);
  assert.equal(one('SELECT chapter_id FROM figure_scenes WHERE id = ?', sz), s.A);
  assert.equal(one('SELECT chapter_id FROM figure_events WHERE id = ?', ev), s.A);
  bookOrder.putOrder(s.b, [page(s.p3), chapter(s.A, page(s.p1), page(s.p2), page(s.p4)), chapter(s.C)]);
  assert.equal(one('SELECT chapter_id FROM figure_scenes WHERE id = ?', sz), null);
});

test('Welt-Fakten: das neue Kapitel ersetzt das alte nur, wenn dort kein Beleg bleibt; Entscheide des Autors bleiben', () => {
  const s = seed();
  const nur = fakt(s.b, U, 'nur p2', [s.p2], [s.A]);
  const beide = fakt(s.b, U, 'p1 und p2', [s.p1, s.p2], [s.A]);
  const ohneAbschnitt = fakt(s.b, U, 'p2, dazu Kapitel B ohne Abschnitt', [s.p2], [s.A, s.B]);
  const fremd = fakt(s.b, U2, 'anderer Abschnitt', [s.p3], [s.B]);
  const entfernt = fakt(s.b, U, 'Autor hat Kapitel A entfernt', [s.p2], [], 1);
  const gesetzt = fakt(s.b, U, 'Autor hat Kapitel A gesetzt', [s.p2], [], 1);
  run('INSERT INTO world_fact_chapters (fact_id, chapter_id, manual) VALUES (?,?,1)', gesetzt, s.A);

  bookOrder.putOrder(s.b, [chapter(s.A, page(s.p1)), chapter(s.B, page(s.p3), page(s.p4)), chapter(s.C, page(s.p2))]);

  assert.deepEqual(factChapters(nur), [s.C]);
  assert.deepEqual(factChapters(beide), [s.A, s.C]);
  assert.deepEqual(factChapters(ohneAbschnitt), [s.B, s.C]);
  assert.deepEqual(factChapters(fremd), [s.B]);
  assert.deepEqual(factChapters(entfernt), []);
  assert.deepEqual(factChapters(gesetzt), [s.A, s.C]);
});

test('Zeitstrahl: Kapitel folgen, und ein passender Stand bleibt passend, ohne neuen KI-Aufbau', () => {
  const s = seed(), f = figur(s.b, U), f2 = figur(s.b, U2);
  ereignis(f, s.A, s.p2); ereignis(f, s.B, s.p3); ereignis(f2, s.A, s.p2);
  const zs = run("INSERT INTO zeitstrahl_events (book_id, user_email, datum, ereignis, typ, sort_order, updated_at) VALUES (?,?,'1990','E','persoenlich',0,?)", s.b, U, T);
  const kap = (ch, i) => run('INSERT INTO zeitstrahl_event_chapters (event_id, chapter_id, sort_order) VALUES (?,?,?)', zs, ch, i);
  const seite = (pg, i) => run('INSERT INTO zeitstrahl_event_pages (event_id, page_id, sort_order) VALUES (?,?,?)', zs, pg, i);
  kap(s.A, 0); kap(s.B, 1); seite(s.p2, 0); seite(s.p3, 1);
  const events = require('../../db/zeitstrahl').listFigureEventsForTimeline;
  // U: passender Stand aus einem gescheiterten KI-Call (roh). U2: seit dem Aufbau kam ein Ereignis dazu.
  stand.closeTimeline(s.b, U, { eingabe: stand.timelineInput(events(s.b, U)), roh: true });
  stand.closeTimeline(s.b, U2, { eingabe: stand.timelineInput(events(s.b, U2)) });
  ereignis(f2, s.B, s.p4);
  assert.deepEqual([U, U2].map(u => stand.timelineOpen(s.b, u)), [false, true]);

  bookOrder.putOrder(s.b, [chapter(s.A, page(s.p1)), chapter(s.B, page(s.p3), page(s.p4)), chapter(s.C, page(s.p2))]);

  assert.deepEqual(all('SELECT chapter_id FROM zeitstrahl_event_chapters WHERE event_id = ? ORDER BY sort_order, id', zs), [s.C, s.B]);
  assert.deepEqual([U, U2].map(u => stand.timelineOpen(s.b, u)), [false, true]);
  assert.equal(stand.timelineDue(s.b, U), true, 'der Ersatz-Aufbau bleibt als solcher vorgemerkt');

  // Beide Abschnitte im selben Kapitel: das Ereignis nennt es einmal.
  bookOrder.putOrder(s.b, [chapter(s.A, page(s.p1)), chapter(s.B, page(s.p2), page(s.p3), page(s.p4)), chapter(s.C)]);
  assert.deepEqual(all('SELECT chapter_id FROM zeitstrahl_event_chapters WHERE event_id = ?', zs), [s.B]);
});
