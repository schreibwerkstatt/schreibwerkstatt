'use strict';
// Erzählraster (lib/narrative-grid.js + db/narrative-grid.js): eine Zeile je Abschnitt,
// Kapitel als Summe ihres Teilbaums, ohne KI-Lauf.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('narrative-grid');
delete process.env.ADMIN_EMAIL;
require('../../db/migrations');
const { db } = require('../../db/connection');
const { getNarrativeGrid } = require('../../db/narrative-grid');
const { buildNarrativeGrid, mainPeriod, compareErzaehlform, NARRATIVE_GRID_THRESHOLDS: T } = require('../../lib/narrative-grid');

const ev = (jahr, monat = null, endeJahr = null, endeMonat = null) => ({ jahr, monat, endeJahr, endeMonat });
const zeit = (von, bis, vonMonat = null, bisMonat = null, neben = []) => ({ von, bis, vonMonat, bisMonat, neben });

test('Erzählform: «gemischt» ist ein Hinweis, Soll «gemischt» oder fehlend toleriert alles', () => {
  assert.equal(compareErzaehlform('ich', 'gemischt'), 'gemischt');
  assert.equal(compareErzaehlform('ich', 'du'), 'abweichung');
  for (const [soll, ist] of [['ich', 'ich'], ['gemischt', 'du'], [null, 'du'], ['ich', null]]) assert.equal(compareErzaehlform(soll, ist), null);
});

test('Zeit der Handlung: ein Ausreisser verschiebt sie nicht und steht in `neben`', () => {
  assert.deepEqual(mainPeriod([ev(2002, 4), ev(1983), ev(2002, 5), ev(2002, 4)]), zeit(2002, 2002, 4, 5, [1983]));
});

test('Zeit der Handlung: ohne Mehrheit gilt die ganze Spanne, Monate nur wenn alle einen haben', () => {
  assert.deepEqual(mainPeriod([ev(1983), ev(1995), ev(2002, 4)]), zeit(1983, 2002));
  assert.deepEqual(mainPeriod([ev(2001, 11), ev(2002, 2), ev(2002)]), zeit(2001, 2002));
  assert.deepEqual(mainPeriod([ev(1998, 9, 2001, 6)]), zeit(1998, 2001, 9, 6));
  assert.equal(mainPeriod([]), null);
  assert.equal(mainPeriod([ev(null), ev(0)]), null);
});

const page = (page_id, chapter_id, o = {}) => ({ page_id, chapter_id, name: 'S' + page_id, words: 100, chars: 500, dialog_chars: 0, ich: 0, ...o });
const ch = (chapter_id, position, parent_chapter_id = null) => ({ chapter_id, chapter_name: 'K' + chapter_id, parent_chapter_id, position });
const build = (o) => buildNarrativeGrid({ chapters: [], pages: [], events: [], topByPage: new Map(), mentionsByChapter: new Map(), figuren: new Map(), perspektive: null, ...o });

test('Kapitel mit einem Abschnitt sind eine Zeile, sonst Kapitel plus Abschnitte', () => {
  const g = build({ chapters: [ch(1, 0), ch(2, 1)], pages: [page(11, 1), page(21, 2), page(22, 2, { chars: 1500, dialog_chars: 1000 })] });
  assert.deepEqual(g.rows.map(r => [r.key, r.page_id, r.depth, r.parent_key, r.has_children]),
    [['1', 11, 1, null, false], ['2', null, 1, null, true], ['p21', 21, 2, '2', false], ['p22', 22, 2, '2', false]]);
  assert.equal(g.rows[1].words, 200);
  assert.equal(g.rows[1].dialog, 0.5, 'nach Länge gewichtet, nicht Mittel der Abschnitte');
  assert.equal(g.pageCount, 3);
});

test('Teil mit Unterkapiteln summiert den Teilbaum; Abschnitte ohne Kapitel stehen am Ende', () => {
  const g = build({ chapters: [ch(1, 0), ch(2, 1, 1), ch(3, 2, 1)], pages: [page(99, null), page(21, 2), page(31, 3)] });
  assert.deepEqual(g.rows.map(r => [r.key, r.words, r.has_children]),
    [['1', 200, true], ['2', 100, false], ['3', 100, false], ['__uncat__', 100, true], ['p99', 100, false]]);
});

test('Meistgenannte Figur: Abschnitt anders als das Kapitel ist markiert', () => {
  const g = build({ chapters: [ch(1, 0)], pages: [page(11, 1), page(12, 1), page(13, 1)],
    topByPage: new Map([[11, 7], [12, 8]]), mentionsByChapter: new Map([['1', [{ figure_id: 7, count: 9 }, { figure_id: 8, count: 4 }]]]),
    figuren: new Map([[7, { id: 'f7', name: 'Ada' }], [8, { id: 'f8', name: 'Bo' }]]) });
  assert.deepEqual(g.rows.map(r => [r.figur?.name ?? null, r.figurAnders]), [['Ada', false], ['Ada', false], ['Bo', true], [null, false]]);
});

test('Erzählerstimme: nur bei auktorialer Perspektive und ab der Mindestzahl; lange Strecken ohne sie', () => {
  const pages = Array.from({ length: 12 }, (_, i) => page(i + 1, 1, { ich: [0, 1, 7, 11].includes(i) ? 2 : 0 }));
  const o = { chapters: [ch(1, 0)], pages };
  const g = build({ ...o, perspektive: 'er_sie_auktorial' });
  assert.equal(g.showIch, true);
  assert.deepEqual(g.luecken, [{ chapter_id: 1, kapitel: 'K1', n: T.NARRATOR_GAP_MIN_RUN, words: 500, vonPageId: 3, von: 'S3', bis: 'S7' }]);
  for (const p of ['ich', 'er_sie_personal', null]) {
    const x = build({ ...o, perspektive: p });
    assert.equal(x.showIch, false);
    assert.deepEqual(x.luecken, []);
  }
  assert.equal(build({ ...o, pages: pages.slice(1, 7), perspektive: 'er_sie_auktorial' }).showIch, false);
});

// ── Gather gegen die DB ──────────────────────────────────────────────────────
const USER = 'autor@x.ch', NOW = new Date().toISOString(), B = 9100;
db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)').run(B, 'Buch', NOW, NOW, USER);

test('DB: Lesereihenfolge, ausgeschlossene Kapitel und leere Abschnitte draussen, Zeit und Figur ohne KI-Profil', () => {
  const insC = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, parent_chapter_id, excluded, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insC.run(1, B, 'Eins', 1, null, 0, NOW); insC.run(2, B, 'Zwei', 0, null, 0, NOW);
  insC.run(3, B, 'Weg', 2, null, 1, NOW); insC.run(4, B, 'Unter Weg', 3, 3, 0, NOW);
  const insP = db.prepare('INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const insS = db.prepare('INSERT INTO page_stats (page_id, book_id, chars, words, tok, dialog_chars, pronoun_counts, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)');
  const p = (id, c, pos, chars = 400, pron = null) => { insP.run(id, B, 'S' + id, c, pos, NOW); insS.run(id, B, chars, chars / 4, chars / 2, pron, NOW); };
  p(11, 1, 1); p(12, 1, 0, 400, '{"ich":{"narr":3,"dlg":9}}'); p(13, 1, 2, 0); p(21, 2, 0); p(31, 3, 0); p(41, 4, 0); p(51, null, 0);
  const fig = db.prepare(`INSERT INTO figures (book_id, fig_id, name, user_email, sort_order, stale, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)`);
  const ada = fig.run(B, 'f1', 'Ada', USER, 0, NOW).lastInsertRowid;
  const alt = fig.run(B, 'f2', 'Alt', USER, 1, NOW).lastInsertRowid;
  const men = db.prepare('INSERT INTO page_figure_mentions (page_id, figure_id, count) VALUES (?, ?, ?)');
  men.run(11, ada, 2); men.run(11, alt, 50);
  const g = getNarrativeGrid(B, USER);
  assert.deepEqual(g.rows.map(r => r.key), ['2', '1', 'p12', 'p11', '__uncat__', 'p51']);
  assert.equal(g.rows[2].ich, 3);
  assert.equal(g.rows[1].dialog, 0.5);
  assert.deepEqual(g.rows[3].figur, { id: 'f1', name: 'Ada' }, 'veraltete Figur zählt nicht');
  assert.equal(getNarrativeGrid(B, 'fremd@x.ch').rows[3].figur, null);
});
