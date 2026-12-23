'use strict';
// Integration test: Chat-Werkzeuge
// get_book_settings / find_repetitions / get_dialogue / list_revisions (Liste + diff) /
// get_figure_mentions ohne Index / quote_passage (DB-only Pfade).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');

let ctx;
let bookChatTools;
let pageRevisions;

test.before(() => {
  ctx = bootstrap();
  bookChatTools = require('../../routes/jobs/chat-tools');
  pageRevisions = require('../../db/page-revisions');
});
test.after(() => { ctx.cleanup(); });

// ── get_book_settings ────────────────────────────────────────────────────────

test('get_book_settings: liefert Defaults für leeres Buch', () => {
  const BOOK_ID = 8001;
  ctx.dbSchema.upsertBookByName(BOOK_ID, 'Mein Buch');

  const result = bookChatTools.TOOLS.get_book_settings({}, {
    bookId: BOOK_ID, userEmail: 'alice@example.com',
  });
  assert.equal(result.book_id, BOOK_ID);
  assert.equal(result.book_name, 'Mein Buch');
  assert.equal(result.language, 'de');
  assert.equal(result.region, 'CH');
  assert.equal(result.locale, 'de-CH');
  assert.equal(result.is_finished, 0);
});

test('get_book_settings: löst Buchtyp/POV/Tempus zu Labels auf', () => {
  const BOOK_ID = 8002;
  ctx.dbSchema.upsertBookByName(BOOK_ID, 'Krimi');
  ctx.dbSchema.saveBookSettings(BOOK_ID, { language: 'de', region: 'DE', buchtyp: 'krimi', buch_kontext: 'Düster, knapp.', erzaehlperspektive: 'ich', erzaehlzeit: 'praeteritum', is_finished: 1, allow_lektor_book_chat: 0, daily_goal_chars: 5000 });

  const result = bookChatTools.TOOLS.get_book_settings({}, {
    bookId: BOOK_ID, userEmail: 'alice@example.com',
  });
  assert.equal(result.buchtyp, 'krimi');
  assert.equal(result.buchtyp_label, 'Krimi / Thriller');
  assert.equal(result.erzaehlperspektive, 'ich');
  assert.match(result.erzaehlperspektive_label, /1\. Person/);
  assert.equal(result.erzaehlzeit, 'praeteritum');
  assert.match(result.erzaehlzeit_label, /Präteritum/);
  assert.equal(result.buch_kontext, 'Düster, knapp.');
  assert.equal(result.is_finished, 1);
  assert.equal(result.daily_goal_chars, 5000);
});

// ── find_repetitions ────────────────────────────────────────────────────────

test('find_repetitions: findet wiederkehrendes Tri-Gramm', () => {
  const BOOK_ID = 8010;
  const body = '<p>' + Array(8).fill('Sie ging zur Tür').join(' und dann ') + '</p>';
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Wdh' }],
    chapters: [{ id: 80100, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: 80101, book_id: BOOK_ID, name: 'P1', chapter_id: 80100 }],
    pageBodies: { 80101: body },
  });

  const result = bookChatTools.TOOLS.find_repetitions(
    { n: 3, scope: 'book', min_count: 5 },
    { bookId: BOOK_ID, userEmail: 'alice@example.com' }
  );
  assert.equal(result.pages_scanned, 1);
  const hit = result.results.find(r => r.phrase === 'sie ging zur');
  assert.ok(hit, `expected "sie ging zur" in ${JSON.stringify(result.results.slice(0, 5))}`);
  assert.ok(hit.count >= 5);
  assert.equal(hit.sample_pages[0].page_id, 80101);
});

test('find_repetitions: scope=page bricht ohne page_id', () => {
  const result = bookChatTools.TOOLS.find_repetitions(
    { scope: 'page' },
    { bookId: 8010, userEmail: 'alice@example.com' }
  );
  assert.match(result.error, /page_id/);
});

// ── get_dialogue ────────────────────────────────────────────────────────────

test('get_dialogue: extrahiert Anführungszeichen-Dialoge', () => {
  const BOOK_ID = 8020;
  // DE-typografische Anführungszeichen — vermeidet das «...»-Inversion-Merge,
  // bei dem zwei CH-Guillemet-Dialoge mit der inverted-DE-Pattern »…«
  // verschmolzen werden.
  const body = '<p>„Hallo&#8220;, sagte Anna. „Geht’s?&#8220; fragte sie.</p>';
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Dlg' }],
    chapters: [{ id: 80200, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: 80201, book_id: BOOK_ID, name: 'P1', chapter_id: 80200 }],
    pageBodies: { 80201: body },
  });

  const result = bookChatTools.TOOLS.get_dialogue(
    {},
    { bookId: BOOK_ID, userEmail: 'alice@example.com' }
  );
  assert.ok(result.results.length >= 2, `expected >=2 dialogues, got ${result.results.length}`);
  assert.ok(result.results.some(r => r.text.includes('Hallo')));
  for (const r of result.results) {
    assert.equal(typeof r.offset, 'number');
    assert.equal(typeof r.length, 'number');
  }
});

test('get_dialogue: Nachricht trägt ihren Absender, Figur-Filter folgt ihm', () => {
  const BOOK_ID = 8021;
  const U = 'alice@example.com';
  // Lena steht über der eingehenden, Tom über der ausgehenden Seite. Der Name
  // «Tom» im Umfeld der eingehenden Nachricht macht sie nicht zu Toms.
  const body = '<p>Tom starrte aufs Handy.</p><div class="msg-thread">'
    + '<p class="msg-name">Lena</p><p class="msg-in">bist du schon da?</p>'
    + '<p class="msg-name">Tom</p><p class="msg-out">gleich, 5 min</p></div>'
    + '<div class="msg-thread"><p class="msg-in">wer ist da?</p></div>'
    + '<p>Tom las es zweimal.</p>';
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Msg' }],
    chapters: [{ id: 80210, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: 80211, book_id: BOOK_ID, name: 'P1', chapter_id: 80210 }],
    pageBodies: { 80211: body },
  });
  const { db } = require('../../db/connection');
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, sort_order, updated_at)
              VALUES (?, ?, 'fig_tom', 'Tom Berger', 'Tom', 0, '2026-01-01T00:00:00.000Z')`).run(BOOK_ID, U);
  const call = (input) => bookChatTools.TOOLS.get_dialogue(input, { bookId: BOOK_ID, userEmail: U });

  const all = call({});
  const bySender = Object.fromEntries(all.results.map(r => [r.text, r.sender ?? null]));
  assert.deepEqual(bySender, { 'bist du schon da?': 'Lena', 'gleich, 5 min': 'Tom', 'wer ist da?': null });

  // Mit Figur: Toms Nachricht über den Absender; Lenas trotz «Tom» im Umfeld
  // nicht; die Nachricht ohne Absender über das Namens-Umfeld (Fallback).
  const tom = call({ figur_id: 'fig_tom' });
  assert.deepEqual(tom.results.map(r => r.text), ['gleich, 5 min', 'wer ist da?']);
});

test('get_dialogue: Figur im Umfeld nach der Namensregel, inkl. Rufnamen und Aliasse', () => {
  const BOOK_ID = 8023;
  const U = 'alice@example.com';
  // «neben»/«leben» enthalten «ben», «Tomate» enthält «Tom»: kein Name. «Benny»
  // (weitere_namen) und «Tommi» (Alias) sind Namen der Figur, «Ben» gross ebenfalls.
  // Füllabsätze halten die Stellen weiter auseinander als das Sprecher-Fenster.
  const fill = '<p>' + 'Regen fiel auf das Dach, und die Strasse blieb still. '.repeat(3) + '</p>';
  const body = ['<p>„Komm her“, rief jemand neben dem Tor.</p>',
    '<p>Die Tomate lag da. „So geht das nicht“, hiess es.</p>',
    '<p>„Ich will leben“, flüsterte es.</p>',
    '<p>„Morgen dann“, sagte Benny.</p>',
    '<p>„Gute Nacht“, sagte Tommi.</p>',
    '<p>„Wer da?“, fragte Ben.</p>'].join(fill);
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Umfeld' }],
    chapters: [{ id: 80230, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: 80231, book_id: BOOK_ID, name: 'P1', chapter_id: 80230 }],
    pageBodies: { 80231: body },
  });
  const { db } = require('../../db/connection');
  const { lastInsertRowid: figId } = db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, weitere_namen, sort_order, updated_at)
              VALUES (?, ?, 'fig_ben', 'Ben Tom', 'Ben', '["Benny"]', 0, '2026-01-01T00:00:00.000Z')`).run(BOOK_ID, U);
  db.prepare('INSERT INTO figure_aliases (figure_id, book_id, alias) VALUES (?, ?, ?)').run(figId, BOOK_ID, 'Tommi');
  const ben = bookChatTools.TOOLS.get_dialogue({ figur_id: 'fig_ben' }, { bookId: BOOK_ID, userEmail: U });
  assert.deepEqual(ben.results.map(r => r.text), ['„Morgen dann“', '„Gute Nacht“', '„Wer da?“']);
});

test('get_dialogue: Absenderzeile zählt ohne Gross-/Kleinschreibung, aber als ganzes Wort', () => {
  const BOOK_ID = 8024;
  const U = 'alice@example.com';
  const body = '<div class="msg-thread">'
    + '<p class="msg-name">ben</p><p class="msg-in">bin gleich da</p>'
    + '<p class="msg-name">Bente</p><p class="msg-in">ich auch</p>'
    + '<p class="msg-name">Tommi</p><p class="msg-in">und ich</p></div>';
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Absender' }],
    chapters: [{ id: 80240, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: 80241, book_id: BOOK_ID, name: 'P1', chapter_id: 80240 }],
    pageBodies: { 80241: body },
  });
  const { db } = require('../../db/connection');
  const { lastInsertRowid: figId } = db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, sort_order, updated_at)
              VALUES (?, ?, 'fig_ben2', 'Ben Keller', 'Ben', 0, '2026-01-01T00:00:00.000Z')`).run(BOOK_ID, U);
  db.prepare('INSERT INTO figure_aliases (figure_id, book_id, alias) VALUES (?, ?, ?)').run(figId, BOOK_ID, 'Tommi');
  const ben = bookChatTools.TOOLS.get_dialogue({ figur_id: 'fig_ben2' }, { bookId: BOOK_ID, userEmail: U });
  assert.deepEqual(ben.results.map(r => r.text), ['bin gleich da', 'und ich']);
});

test('Verlauf-Marken in der Buchsprache: bookTextOpts + Lese-Werkzeug', async () => {
  const BOOK_ID = 8022;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'EN' }],
    chapters: [{ id: 80220, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: 80221, book_id: BOOK_ID, name: 'P1', chapter_id: 80220 }],
    pageBodies: { 80221: '<p>Before.</p><div class="msg-thread"><p class="msg-in">u there?</p></div>' },
  });
  const { bookTextOpts } = require('../../routes/jobs/shared');
  assert.deepEqual(bookTextOpts(BOOK_ID), { langCode: 'de' });
  ctx.dbSchema.saveBookSettings(BOOK_ID, { language: 'en', region: 'US' });
  assert.deepEqual(bookTextOpts(BOOK_ID), { langCode: 'en' });
  assert.deepEqual(bookTextOpts(null), { langCode: 'de' });
  const r = await bookChatTools.TOOLS.get_pages({ ids: [80221] }, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  // Text mit Absätzen (Abschnitts-Leser): Marke, Nachricht und Ende je eigener Absatz.
  assert.match(r.pages[0].text, /\[Message thread [^\]]*\]\s+u there\?\s+\[End of message thread\]/);
});

// ── list_revisions (Liste + diff) ───────────────────────────────────────────

test('list_revisions diff: vergleicht zwei jüngste Revisionen, ohne diff die Liste', () => {
  const BOOK_ID = 8030;
  const PAGE_ID = 80301;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Rev' }],
    chapters: [{ id: 80300, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: PAGE_ID, book_id: BOOK_ID, name: 'P1', chapter_id: 80300 }],
    pageBodies: { [PAGE_ID]: '<p>alter Text</p>' },
  });

  pageRevisions.insert({
    pageId: PAGE_ID, bookId: BOOK_ID,
    bodyHtml: '<p>Sie ging zur alten Tür.</p>',
    source: 'main', userEmail: 'alice@example.com',
  });
  pageRevisions.insert({
    pageId: PAGE_ID, bookId: BOOK_ID,
    bodyHtml: '<p>Sie rannte zur neuen Tür.</p>',
    source: 'main', userEmail: 'alice@example.com',
  });

  const list = bookChatTools.TOOLS.list_revisions(
    { page_id: PAGE_ID },
    { bookId: BOOK_ID, userEmail: 'alice@example.com' }
  );
  assert.equal(list.total_revisions, 2);
  assert.equal(list.results.length, 2);
  const result = bookChatTools.TOOLS.list_revisions(
    { page_id: PAGE_ID, diff: true },
    { bookId: BOOK_ID, userEmail: 'alice@example.com' }
  );
  assert.equal(result.page_id, PAGE_ID);
  assert.notEqual(result.unchanged, true);
  assert.ok(result.from && result.to);
  assert.ok(result.blocks.length > 0);
  const changes = result.blocks.filter(b => b.kind === 'change' || b.kind === 'add' || b.kind === 'del');
  assert.ok(changes.length > 0);
});

test('list_revisions diff: nur eine rev_id → Nachbarin, nicht die zwei jüngsten', () => {
  const BOOK_ID = 8032;
  const PAGE_ID = 80321;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Rev3' }],
    chapters: [{ id: 80320, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: PAGE_ID, book_id: BOOK_ID, name: 'P1', chapter_id: 80320 }],
    pageBodies: { [PAGE_ID]: '<p>x</p>' },
  });
  const ids = ['<p>eins</p>', '<p>zwei</p>', '<p>drei</p>', '<p>vier</p>'].map((bodyHtml, i) => Number(pageRevisions.insert({
    pageId: PAGE_ID, bookId: BOOK_ID, bodyHtml, source: 'main', userEmail: 'alice@example.com',
    createdAt: `2026-01-0${i + 1}T10:00:00.000Z`,
  })));
  const c = { bookId: BOOK_ID, userEmail: 'alice@example.com' };

  const onlyTo = bookChatTools.TOOLS.list_revisions({ page_id: PAGE_ID, to_rev_id: ids[1] }, c);
  assert.deepEqual([onlyTo.from.id, onlyTo.to.id], [ids[0], ids[1]], 'to_rev_id allein: gegen ihre Vorgaengerin');

  const onlyFrom = bookChatTools.TOOLS.list_revisions({ page_id: PAGE_ID, from_rev_id: ids[1] }, c);
  assert.deepEqual([onlyFrom.from.id, onlyFrom.to.id], [ids[1], ids[2]], 'from_rev_id allein: gegen die naechstjuengere');

  const first = bookChatTools.TOOLS.list_revisions({ page_id: PAGE_ID, to_rev_id: ids[0] }, c);
  assert.ok(first.error, 'aelteste Revision hat keine Vorgaengerin');
  const newest = bookChatTools.TOOLS.list_revisions({ page_id: PAGE_ID, from_rev_id: ids[3] }, c);
  assert.ok(newest.error, 'juengste Revision hat keine Nachfolgerin');
});

test('list_revisions diff: < 2 Revisionen → Fehler', () => {
  const BOOK_ID = 8031;
  const PAGE_ID = 80311;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'OneRev' }],
    chapters: [{ id: 80310, book_id: BOOK_ID, name: 'K1' }],
    pages: [{ id: PAGE_ID, book_id: BOOK_ID, name: 'P1', chapter_id: 80310 }],
    pageBodies: { [PAGE_ID]: '<p>foo</p>' },
  });
  pageRevisions.insert({
    pageId: PAGE_ID, bookId: BOOK_ID,
    bodyHtml: '<p>nur eine Revision</p>',
    source: 'main', userEmail: 'alice@example.com',
  });

  const result = bookChatTools.TOOLS.list_revisions(
    { page_id: PAGE_ID, diff: true },
    { bookId: BOOK_ID, userEmail: 'alice@example.com' }
  );
  assert.match(result.error, /< 2|Weniger/);
});

// ── get_figure_mentions ohne Index ──────────────────────────────────────────

test('get_figure_mentions: ohne Figur → Fehler', async () => {
  const result = await bookChatTools.TOOLS.get_figure_mentions(
    {},
    { bookId: 8001, userEmail: 'alice@example.com' }
  );
  assert.match(result.error, /Figur nicht gefunden/);
});

test('get_figure_mentions: Figur ohne Index → 0 Erwähnungen + Hinweis', async () => {
  const BOOK_ID = 8040;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'FL' }],
    chapters: [],
    pages: [],
  });
  const { db } = require('../../db/connection');
  db.prepare(`
    INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at)
    VALUES (?, ?, 'fig_1', 'Anna', 'Anna', ?)
  `).run(BOOK_ID, 'alice@example.com', new Date().toISOString());

  const result = await bookChatTools.TOOLS.get_figure_mentions(
    { figur_id: 'fig_1' },
    { bookId: BOOK_ID, userEmail: 'alice@example.com' }
  );
  assert.equal(result.fig_id, 'fig_1');
  assert.equal(result.total_mentions, 0);
  assert.match(result.note, /Index|Erwähnung/);
});

// ── list_songs ──────────────────────────────────────────────────────────────

test('list_songs: liefert Soundtrack mit Kapitel-/Figur-Verknüpfung + filtert', () => {
  const BOOK_ID = 8050;
  const CH1 = 80500, CH2 = 80501;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Mixtape' }],
    chapters: [{ id: CH1, book_id: BOOK_ID, name: 'K1' }, { id: CH2, book_id: BOOK_ID, name: 'K2' }],
    pages: [],
  });
  const { db } = require('../../db/connection');
  const now = new Date().toISOString();

  const fig = db.prepare(`
    INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at)
    VALUES (?, ?, 'fig_h', 'Held', 'Held', ?)
  `).run(BOOK_ID, 'alice@example.com', now);
  const figId = fig.lastInsertRowid;

  const s1 = db.prepare(`
    INSERT INTO songs (book_id, song_uid, titel, interpret, genre, stimmung, user_email, sort_order, updated_at)
    VALUES (?, 'song_a', 'Heldenlied', 'Band X', 'Rock', 'episch', ?, 0, ?)
  `).run(BOOK_ID, 'alice@example.com', now);
  const s1Id = s1.lastInsertRowid;
  db.prepare(`
    INSERT INTO songs (book_id, song_uid, titel, user_email, sort_order, updated_at)
    VALUES (?, 'song_b', 'Outro', ?, 1, ?)
  `).run(BOOK_ID, 'alice@example.com', now);

  db.prepare('INSERT INTO song_chapters (song_id, chapter_id, haeufigkeit) VALUES (?, ?, 3)').run(s1Id, CH1);
  db.prepare('INSERT INTO song_figures (song_id, figure_id, kontext_typ) VALUES (?, ?, ?)').run(s1Id, figId, 'leitmotiv');

  const all = bookChatTools.TOOLS.list_songs({}, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  assert.equal(all.total, 2);
  const lied = all.songs.find(s => s.song_id === 'song_a');
  assert.equal(lied.titel, 'Heldenlied');
  assert.equal(lied.interpret, 'Band X');
  assert.equal(lied.kapitel[0].chapter_id, CH1);
  assert.equal(lied.kapitel[0].haeufigkeit, 3);
  assert.equal(lied.figuren[0].fig_id, 'fig_h');
  assert.equal(lied.szenen, undefined);

  const byChapter = bookChatTools.TOOLS.list_songs({ chapter_id: CH1 }, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  assert.equal(byChapter.total, 1);
  assert.equal(byChapter.songs[0].song_id, 'song_a');

  const byFig = bookChatTools.TOOLS.list_songs({ figur_name: 'Held' }, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  assert.equal(byFig.total, 1);
  assert.equal(byFig.songs[0].song_id, 'song_a');
});

test('list_songs: leeres Resultat liefert hint', () => {
  const BOOK_ID = 8051;
  ctx.dbSeed.setBook({ books: [{ id: BOOK_ID, name: 'Stumm' }], chapters: [], pages: [] });
  const result = bookChatTools.TOOLS.list_songs({}, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  assert.equal(result.total, 0);
  assert.match(result.hint, /Songs/);
});

// ── get_location_profile ────────────────────────────────────────────────────

test('get_location_profile: tiefes Profil per loc_id + Name-Fallback', async () => {
  const BOOK_ID = 8060;
  const CH1 = 80600;
  ctx.dbSeed.setBook({
    books: [{ id: BOOK_ID, name: 'Welt' }],
    chapters: [{ id: CH1, book_id: BOOK_ID, name: 'K1' }],
    pages: [],
  });
  const { db } = require('../../db/connection');
  const now = new Date().toISOString();

  const loc = db.prepare(`
    INSERT INTO locations (book_id, loc_id, name, typ, beschreibung, stimmung, user_email, sort_order, updated_at)
    VALUES (?, 'loc_wald', 'Dunkler Wald', 'natur', 'Dicht und nass.', 'bedrohlich', ?, 0, ?)
  `).run(BOOK_ID, 'alice@example.com', now);
  const locId = loc.lastInsertRowid;

  const figJ = db.prepare(`
    INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at)
    VALUES (?, ?, 'fig_j', 'Jäger', 'Jäger', ?)
  `).run(BOOK_ID, 'alice@example.com', now);
  const scene = db.prepare(`
    INSERT INTO figure_scenes (book_id, user_email, titel, wertung, chapter_id, updated_at)
    VALUES (?, ?, 'Verfolgung', 'spannend', ?, ?)
  `).run(BOOK_ID, 'alice@example.com', CH1, now);

  db.prepare('INSERT INTO location_chapters (location_id, chapter_id, haeufigkeit) VALUES (?, ?, 2)').run(locId, CH1);
  db.prepare('INSERT INTO location_figures (location_id, figure_id) VALUES (?, ?)').run(locId, figJ.lastInsertRowid);
  db.prepare('INSERT INTO scene_locations (scene_id, location_id) VALUES (?, ?)').run(scene.lastInsertRowid, locId);

  const byId = await bookChatTools.TOOLS.get_location_profile({ loc_id: 'loc_wald' }, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  assert.equal(byId.name, 'Dunkler Wald');
  assert.equal(byId.typ, 'natur');
  assert.equal(byId.stimmung, 'bedrohlich');
  assert.equal(byId.total_kapitel, 1);
  assert.equal(byId.kapitel[0].chapter_id, CH1);
  assert.equal(byId.last_chapter.chapter_id, CH1);
  assert.equal(byId.figuren[0].fig_id, 'fig_j');
  assert.equal(byId.total_szenen, 1);
  assert.equal(byId.szenen[0].titel, 'Verfolgung');
  assert.equal(byId.szenen[0].chapter_id, CH1);

  const byName = await bookChatTools.TOOLS.get_location_profile({ name: 'dunkler' }, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  assert.equal(byName.loc_id, 'loc_wald');
});

test('list_locations: Orte mit assoziierten Figuren (figure_id-Join)', () => {
  const BOOK_ID = 8061;
  ctx.dbSeed.setBook({ books: [{ id: BOOK_ID, name: 'Karte' }], chapters: [], pages: [] });
  const { db } = require('../../db/connection');
  const now = new Date().toISOString();
  const loc = db.prepare(`
    INSERT INTO locations (book_id, loc_id, name, user_email, sort_order, updated_at)
    VALUES (?, 'loc_burg', 'Burg', ?, 0, ?)
  `).run(BOOK_ID, 'alice@example.com', now);
  const fig = db.prepare(`
    INSERT INTO figures (book_id, user_email, fig_id, name, updated_at)
    VALUES (?, ?, 'fig_k', 'König', ?)
  `).run(BOOK_ID, 'alice@example.com', now);
  db.prepare('INSERT INTO location_figures (location_id, figure_id) VALUES (?, ?)')
    .run(loc.lastInsertRowid, fig.lastInsertRowid);

  const result = bookChatTools.TOOLS.list_locations({}, { bookId: BOOK_ID, userEmail: 'alice@example.com' });
  assert.equal(result.total, 1);
  assert.equal(result.locations[0].figuren[0].fig_id, 'fig_k');
  assert.equal(result.locations[0].figuren[0].name, 'König');
});

test('get_location_profile: unbekannter Ort → Fehler', async () => {
  const result = await bookChatTools.TOOLS.get_location_profile(
    { loc_id: 'nope' },
    { bookId: 8060, userEmail: 'alice@example.com' }
  );
  assert.match(result.error, /nicht gefunden/);
});
