'use strict';
// Erzählprofil: Speichern nur kapitel-zugeordneter Einträge, Teil-Ausfälle eines Laufs und
// die Leseseite (Kapitelfolge, Abweichungen, fehlende Kapitel).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('erzaehlprofil-phase');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveChapterNarrativeProfiles, getChapterNarrativeProfile } = require('../../db/narrative-profiles');
const { saveBookSettings } = require('../../db/book-settings');

const USER = 'autor@x.ch';
const NOW = new Date().toISOString();
let seq = 0;

function newBook(nChapters) {
  const bookId = 8000 + (++seq);
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, USER);
  const chNameToId = {};
  for (let i = 0; i < nChapters; i++) {
    const id = bookId * 100 + i;
    db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, bookId, `Kap ${i + 1}`, i, NOW);
    chNameToId[`Kap ${i + 1}`] = id;
  }
  return { bookId, chNameToId };
}

test('Speichern: Einträge ohne Kapitel (Vorwort, verschriebener Name) werden verworfen', () => {
  const { bookId, chNameToId } = newBook(2);
  const saved = saveChapterNarrativeProfiles(bookId, USER, [
    { kapitel: 'Kap 1', perspektive: 'ich' },
    { kapitel: 'Sonstige Seiten', perspektive: 'ich' },
    { kapitel: 'Kap  2 (falsch)', perspektive: 'ich' },
    { kapitel: 'egal', chapter_id: chNameToId['Kap 2'], perspektive: 'du' },
    { kapitel: 'Kap 1', perspektive: 'wir' }, // Dublette
  ], chNameToId, {});
  assert.equal(saved, 2);
  const p = getChapterNarrativeProfile(bookId, USER);
  assert.deepEqual(p.chapters.map(c => [c.kapitel, c.perspektive]), [['Kap 1', 'ich'], ['Kap 2', 'du']]);
});

test('Lesen: Alt-Zeilen ohne chapter_id zählen nicht zur Kapitel-Achse', () => {
  const { bookId, chNameToId } = newBook(1);
  saveChapterNarrativeProfiles(bookId, USER, [{ kapitel: 'Kap 1', perspektive: 'ich' }], chNameToId, {});
  db.prepare('INSERT INTO chapter_narrative_profile (book_id, user_email, chapter_id, sort_order) VALUES (?, ?, NULL, 1)').run(bookId, USER);
  assert.equal(getChapterNarrativeProfile(bookId, USER).chapters.length, 1);
});

// ── Buchreihenfolge, Teil-Ausfälle ─────────────────────────
test('Speichern: sort_order folgt der Buchreihenfolge, nicht der Antwort-Reihenfolge', () => {
  const { bookId, chNameToId } = newBook(3);
  const order = ['Kap 1', 'Kap 2', 'Kap 3'].map(k => chNameToId[k]);
  saveChapterNarrativeProfiles(bookId, USER, [
    { kapitel: 'Kap 3', perspektive: 'ich' }, { kapitel: 'Kap 1', perspektive: 'er' }, { kapitel: 'Kap 2', perspektive: 'du' },
  ], chNameToId, {}, { chapterOrder: order });
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).chapters.map(c => c.kapitel), ['Kap 1', 'Kap 2', 'Kap 3']);
  // Ohne explizite Reihenfolge: Kapitel-position
  const b = newBook(3);
  saveChapterNarrativeProfiles(b.bookId, USER, [{ kapitel: 'Kap 2' }, { kapitel: 'Kap 1' }], b.chNameToId, {});
  assert.deepEqual(getChapterNarrativeProfile(b.bookId, USER).chapters.map(c => c.kapitel), ['Kap 1', 'Kap 2']);
});

test('Speichern: keepChapterIds behält das alte Profil gescheiterter Kapitel', () => {
  const { bookId, chNameToId } = newBook(3);
  const order = ['Kap 1', 'Kap 2', 'Kap 3'].map(k => chNameToId[k]);
  saveChapterNarrativeProfiles(bookId, USER, ['Kap 1', 'Kap 2', 'Kap 3'].map(k => ({ kapitel: k, perspektive: 'alt' })),
    chNameToId, {}, { chapterOrder: order });
  saveChapterNarrativeProfiles(bookId, USER, [{ kapitel: 'Kap 3', perspektive: 'neu' }, { kapitel: 'Kap 1', perspektive: 'neu' }],
    chNameToId, {}, { chapterOrder: order, keepChapterIds: [chNameToId['Kap 2']] });
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).chapters.map(c => [c.kapitel, c.perspektive]),
    [['Kap 1', 'neu'], ['Kap 2', 'alt'], ['Kap 3', 'neu']]);
});

test('Phase: gescheiterte Kapitel → Warnung + alter Stand; ein Call je Kapitel, kein weiterer', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const min = 6;
  const calls = [];
  const { bookId, chNameToId } = newBook(min);
  const names = Object.keys(chNameToId);
  const order = names.map(k => chNameToId[k]);
  saveChapterNarrativeProfiles(bookId, USER, names.map(k => ({ kapitel: k, perspektive: 'ich' })), chNameToId, {}, { chapterOrder: order });

  const groups = new Map(names.map(k => [String(chNameToId[k]), { name: k, pages: [{ title: 'S', text: 'Text' }] }]));
  const warnings = [];
  const ctx = {
    jobId: 'none', bookIdInt: bookId, bookName: 'B', email: USER, tok: {}, effectiveProvider: 'claude',
    log: { info() {}, warn() {} }, singlePassLimit: 0, totalChars: 10, fullBookText: '', pageContents: [],
    groups, groupOrder: [...groups.keys()], idMaps: { chNameToId }, sys: {}, warnings,
    prompts: {
      buildErzaehlprofilChapterPrompt: (_b, chName) => chName,
      buildErzaehlprofilSinglePassPrompt: () => 'single',
      SCHEMA_ERZAEHLPROFIL_CHAPTER: {},
    },
    call: async (_j, _t, prompt) => {
      calls.push(prompt);
      if (prompt === 'Kap 2') throw new Error('kaputt');
      return { perspektive: 'du' };
    },
  };
  const saved = await runErzaehlprofil(ctx, {});
  assert.equal(saved, min - 1);
  const chapters = getChapterNarrativeProfile(bookId, USER).chapters;
  assert.equal(chapters.length, min, 'gescheitertes Kapitel bleibt mit altem Profil stehen');
  assert.equal(chapters[1].kapitel, 'Kap 2');
  assert.equal(chapters[1].perspektive, 'ich');
  assert.equal(chapters[0].perspektive, 'du');
  assert.deepEqual(warnings.map(w => w.key), ['job.warn.narrativeProfileChaptersSkipped']);
  assert.equal(warnings[0].params.chapters, 'Kap 2');
  assert.deepEqual([...calls].sort(), [...names].sort());
});

// ── Erzählerfigur, Call-Argumente, ausgelassene Kapitel, Werte-Normalisierung ─────
function phaseCtx({ bookId, chNameToId, call, warnings = [], singlePass = false, prompts = {} }) {
  const names = Object.keys(chNameToId);
  const groups = new Map(names.map(k => [String(chNameToId[k]), { name: k, pages: [{ title: 'S', text: 'Text' }] }]));
  return {
    jobId: 'none', bookIdInt: bookId, bookName: 'B', email: USER, tok: {}, effectiveProvider: 'claude',
    log: { info() {}, warn() {} }, singlePassLimit: singlePass ? 1000 : 0, totalChars: 10, fullBookText: 'Text', pageContents: [],
    groups, groupOrder: [...groups.keys()], idMaps: { chNameToId }, sys: {}, warnings,
    prompts: {
      buildErzaehlprofilChapterPrompt: (_b, chName) => chName,
      buildErzaehlprofilSinglePassPrompt: () => 'single',
      SCHEMA_ERZAEHLPROFIL: {}, SCHEMA_ERZAEHLPROFIL_CHAPTER: {},
      ...prompts,
    },
    call,
  };
}

function addFigure(bookId, figId, name, extra = {}) {
  db.prepare(`INSERT INTO figures (book_id, fig_id, name, kurzname, weitere_namen, geschlecht, user_email, sort_order, stale, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(bookId, figId, name, extra.kurzname || null,
    extra.weitere_namen ? JSON.stringify(extra.weitere_namen) : null, extra.geschlecht || null, USER, extra.stale ? 1 : 0, NOW);
}

test('Erzählerfigur: Kurzname und weitere Namen lösen auf die Katalogfigur auf (Prod: «Lilli» → «Liliane»)', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const { loadNarratorCandidates } = require('../../routes/jobs/komplett/pruefung/job-erzaehlprofil');
  const { bookId, chNameToId } = newBook(3);
  addFigure(bookId, 'fig_lili', 'Liliane', { kurzname: 'Lilli' });
  addFigure(bookId, 'fig_max', 'Maximilian Weber', { weitere_namen: ['Maxi'] });
  addFigure(bookId, 'fig_old', 'Lilli', { stale: true });
  const narrator = { 'Kap 1': 'Lilli', 'Kap 2': 'Maxi', 'Kap 3': 'Weber' };
  const ctx = phaseCtx({ bookId, chNameToId, call: async (_j, _t, prompt) => ({ perspektive: 'ich', erzaehler_figur: narrator[prompt] }) });
  await runErzaehlprofil(ctx, { figuren: loadNarratorCandidates(bookId, USER) });
  const chapters = getChapterNarrativeProfile(bookId, USER).chapters;
  assert.deepEqual(chapters.map(c => [c.kapitel, c.erzaehler_fig_id, c.erzaehler_figur]), [
    ['Kap 1', 'fig_lili', 'Liliane'],
    ['Kap 2', 'fig_max', 'Maximilian Weber'],
    ['Kap 3', 'fig_max', 'Maximilian Weber'],
  ]);
});

test('Call-Argumente: Output-Cap im maxTokens-Slot, keine Zeichen-Schätzung aus dem Cap', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const { komplettMaxTokens } = require('../../routes/jobs/komplett/phases/tokens');
  const cap = komplettMaxTokens('claude');
  for (const singlePass of [false, true]) {
    const { bookId, chNameToId } = newBook(2);
    const seen = [];
    const ctx = phaseCtx({ bookId, chNameToId, singlePass, call: async (...args) => {
      seen.push(args);
      return singlePass ? { kapitel: Object.keys(chNameToId).map(k => ({ kapitel: k, perspektive: 'ich' })) } : { perspektive: 'ich' };
    } });
    await runErzaehlprofil(ctx, {});
    assert.ok(seen.length >= 1);
    for (const args of seen) {
      assert.equal(args[6], undefined, `expectedChars (singlePass=${singlePass})`);
      assert.equal(args[8], cap, `maxTokens (singlePass=${singlePass})`);
    }
  }
});

test('Single-Pass: vom Modell ausgelassenes Kapitel behält sein Profil + Warnung', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const { bookId, chNameToId } = newBook(3);
  const order = Object.values(chNameToId);
  saveChapterNarrativeProfiles(bookId, USER, Object.keys(chNameToId).map(k => ({ kapitel: k, perspektive: 'ich' })), chNameToId, {}, { chapterOrder: order });
  const warnings = [];
  const ctx = phaseCtx({ bookId, chNameToId, singlePass: true, warnings,
    call: async () => ({ kapitel: [{ kapitel: 'Kap 1', perspektive: 'du' }, { kapitel: 'Kap 3', perspektive: 'du' }] }) });
  await runErzaehlprofil(ctx, {});
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).chapters.map(c => [c.kapitel, c.perspektive]),
    [['Kap 1', 'du'], ['Kap 2', 'ich'], ['Kap 3', 'du']]);
  assert.deepEqual(warnings.map(w => [w.key, w.params?.chapters]), [['job.warn.narrativeProfileChaptersSkipped', 'Kap 2']]);
});

test('Multi-Pass: leere Antwort eines Kapitels behält sein Profil + Warnung', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const { bookId, chNameToId } = newBook(2);
  saveChapterNarrativeProfiles(bookId, USER, Object.keys(chNameToId).map(k => ({ kapitel: k, perspektive: 'ich' })), chNameToId, {});
  const warnings = [];
  const ctx = phaseCtx({ bookId, chNameToId, warnings, call: async (_j, _t, prompt) => (prompt === 'Kap 2' ? null : { perspektive: 'du' }) });
  await runErzaehlprofil(ctx, {});
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).chapters.map(c => [c.kapitel, c.perspektive]),
    [['Kap 1', 'du'], ['Kap 2', 'ich']]);
  assert.deepEqual(warnings.map(w => w.key), ['job.warn.narrativeProfileChaptersSkipped']);
});

test('Unbekannte Perspektive/Erzählzeit → leer statt Rohwert (zählt nicht als Abweichung)', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const { bookId, chNameToId } = newBook(2);
  saveBookSettings(bookId, { erzaehlperspektive: 'ich', erzaehlzeit: 'praeteritum' });
  const ctx = phaseCtx({ bookId, chNameToId, call: async (_j, _t, prompt) => (prompt === 'Kap 1'
    ? { perspektive: 'er_sie', erzaehlzeit: 'futur' }
    : { perspektive: ' Ich ', erzaehlzeit: 'Praesens' }) });
  await runErzaehlprofil(ctx, {});
  const chapters = getChapterNarrativeProfile(bookId, USER).chapters;
  assert.deepEqual(chapters.map(c => [c.perspektive, c.erzaehlzeit, c.pov_abweichung, c.tempus_abweichung]), [
    [null, null, false, false],
    ['ich', 'praesens', false, true],
  ]);
});

test('Lesen: umsortierte und ausgeschlossene Kapitel wirken ohne neuen Lauf', () => {
  const { bookId, chNameToId } = newBook(4);
  saveChapterNarrativeProfiles(bookId, USER, Object.keys(chNameToId).map(k => ({ kapitel: k, perspektive: 'ich' })), chNameToId, {});
  db.prepare('UPDATE chapters SET position = -1 WHERE chapter_id = ?').run(chNameToId['Kap 4']);
  db.prepare('UPDATE chapters SET excluded = 1 WHERE chapter_id = ?').run(chNameToId['Kap 2']);
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).chapters.map(c => c.kapitel), ['Kap 4', 'Kap 1', 'Kap 3']);
});

test('Lesen: Abweichung und Hinweis getrennt, gegen die deklarierte Form', () => {
  const { bookId, chNameToId } = newBook(4);
  saveBookSettings(bookId, { erzaehlperspektive: 'ich', erzaehlzeit: 'praesens' });
  saveChapterNarrativeProfiles(bookId, USER, Object.keys(chNameToId).map((k, i) => ({
    kapitel: k, perspektive: 'ich', erzaehlzeit: { 1: 'gemischt', 3: 'praeteritum' }[i] || 'praesens',
  })), chNameToId, {});
  const flags = getChapterNarrativeProfile(bookId, USER).chapters.map(c => [c.tempus_abweichung, c.tempus_gemischt, c.pov_abweichung, c.pov_gemischt]);
  assert.deepEqual(flags, [[false, false, false, false], [false, true, false, false], [false, false, false, false], [true, false, false, false]]);
});

test('Lesen: ohne deklarierte Form zählt die überwiegende des Buchs als Vergleich', () => {
  const { bookId, chNameToId } = newBook(4);
  saveChapterNarrativeProfiles(bookId, USER, Object.keys(chNameToId).map((k, i) => ({
    kapitel: k, perspektive: i === 2 ? 'ich' : 'er_sie_auktorial', erzaehlzeit: 'praeteritum',
  })), chNameToId, {});
  const p = getChapterNarrativeProfile(bookId, USER);
  assert.deepEqual(p.basis, { erzaehlperspektive: 'er_sie_auktorial', erzaehlzeit: 'praeteritum' });
  assert.deepEqual(p.chapters.map(c => c.pov_abweichung), [false, false, true, false]);
});

test('Lesen: updated_at ist der neueste Stand, auch wenn ein behaltenes Alt-Kapitel vorne steht', () => {
  const { bookId, chNameToId } = newBook(2);
  const order = Object.values(chNameToId);
  saveChapterNarrativeProfiles(bookId, USER, Object.keys(chNameToId).map(k => ({ kapitel: k, perspektive: 'ich' })), chNameToId, {}, { chapterOrder: order });
  db.prepare('UPDATE chapter_narrative_profile SET updated_at = ? WHERE book_id = ?').run('2020-01-01T00:00:00.000Z', bookId);
  saveChapterNarrativeProfiles(bookId, USER, [{ kapitel: 'Kap 2', perspektive: 'du' }], chNameToId, {},
    { chapterOrder: order, keepChapterIds: [chNameToId['Kap 1']] });
  const p = getChapterNarrativeProfile(bookId, USER);
  assert.equal(p.chapters[0].kapitel, 'Kap 1');
  assert.notEqual(p.updated_at, '2020-01-01T00:00:00.000Z');
});

test('Lesen: Kapitel mit Text, aber ohne Profil werden als fehlend gemeldet (ohne ausgeschlossene/leere)', () => {
  const { bookId, chNameToId } = newBook(5);
  const [k1, k2, k3, k4, k5] = Object.values(chNameToId);
  db.prepare('UPDATE chapters SET excluded = 1 WHERE chapter_id = ?').run(k4);
  db.prepare('UPDATE chapters SET parent_chapter_id = ? WHERE chapter_id = ?').run(k4, k5); // Unterkapitel eines ausgeschlossenen
  let pid = bookId * 1000;
  const page = (chId, chars) => {
    pid++;
    db.prepare('INSERT INTO pages (page_id, book_id, page_name, chapter_id, updated_at) VALUES (?, ?, ?, ?, ?)').run(pid, bookId, 'S' + pid, chId, NOW);
    db.prepare('INSERT INTO page_stats (page_id, book_id, chars, words, tok, updated_at) VALUES (?, ?, ?, 0, 0, ?)').run(pid, bookId, chars, NOW);
  };
  page(k1, 100); page(k2, 100); page(k3, 0); page(k4, 100); page(k5, 100);
  saveChapterNarrativeProfiles(bookId, USER, [{ kapitel: 'Kap 1', perspektive: 'ich' }], chNameToId, {});
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).missingChapters, [{ chapter_id: k2, kapitel: 'Kap 2' }]);
});

// ── Single-Pass: Kapitel-Zuordnung per ID (gleichnamige Kapitel) ─────────────────
// Zwei Kapitel «Prolog» (Teil I und Teil II): der rohe Name fehlt in chNameToId
// (write-helpers.js#chapterNameMap verwirft mehrdeutige Namen). Die Antwort trägt
// darum `kapitel_id` aus der Kapitel-Liste des Prompts; der Name ist nur Rückfall.
function bookWithTwoPrologs() {
  const bookId = 8000 + (++seq);
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, USER);
  const ins = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, parent_chapter_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const t1 = bookId * 100, p1 = t1 + 1, t2 = t1 + 2, p2 = t1 + 3;
  ins.run(t1, bookId, 'Teil I', 0, null, NOW);
  ins.run(p1, bookId, 'Prolog', 1, t1, NOW);
  ins.run(t2, bookId, 'Teil II', 2, null, NOW);
  ins.run(p2, bookId, 'Prolog', 3, t2, NOW);
  // Wie loader.js#loadOrderedBookContents: Pfade eindeutig, roher Name «Prolog» fehlt.
  const chNameToId = { 'Teil I': t1, 'Teil I › Prolog': p1, 'Teil II': t2, 'Teil II › Prolog': p2 };
  const groups = new Map([
    [String(p1), { name: 'Teil I › Prolog', pages: [{ title: 'S', text: 'Text' }] }],
    [String(p2), { name: 'Teil II › Prolog', pages: [{ title: 'S', text: 'Text' }] }],
  ]);
  return { bookId, chNameToId, groups, p1, p2 };
}

function twoPrologCtx({ bookId, chNameToId, groups, call, warnings, prompts = {} }) {
  return {
    jobId: 'none', bookIdInt: bookId, bookName: 'B', email: USER, tok: {}, effectiveProvider: 'claude',
    log: { info() {}, warn() {} }, singlePassLimit: 1000, totalChars: 10, fullBookText: 'Text', pageContents: [],
    groups, groupOrder: [...groups.keys()], idMaps: { chNameToId }, sys: {}, warnings,
    prompts: {
      buildErzaehlprofilSinglePassPrompt: () => 'single',
      SCHEMA_ERZAEHLPROFIL: {},
      ...prompts,
    },
    call,
  };
}

test('Single-Pass: zwei gleichnamige Kapitel erhalten beide ihr Profil über kapitel_id, keine Warnung', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const b = bookWithTwoPrologs();
  const warnings = [];
  let offered = null;
  const ctx = twoPrologCtx({ ...b, warnings,
    prompts: { buildErzaehlprofilSinglePassPrompt: (_name, _text, kapitelListe) => { offered = kapitelListe; return 'single'; } },
    call: async () => ({ kapitel: [
      { kapitel_id: b.p1, kapitel: 'Prolog', perspektive: 'ich' },
      { kapitel_id: b.p2, kapitel: 'Prolog', perspektive: 'du' },
    ] }) });
  const saved = await runErzaehlprofil(ctx, {});
  assert.equal(saved, 2);
  assert.deepEqual(getChapterNarrativeProfile(b.bookId, USER).chapters.map(c => [c.chapter_id, c.perspektive]),
    [[b.p1, 'ich'], [b.p2, 'du']]);
  assert.deepEqual(warnings, []);
  // Der Prompt bekommt die Kapitel mit ID und eindeutigem Pfad angeboten.
  assert.deepEqual(offered, [{ id: b.p1, pfad: 'Teil I › Prolog' }, { id: b.p2, pfad: 'Teil II › Prolog' }]);
});

test('Single-Pass: fremde/unbekannte kapitel_id zählt nicht; eindeutiger Pfad greift als Rückfall', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const b = bookWithTwoPrologs();
  const warnings = [];
  const ctx = twoPrologCtx({ ...b, warnings,
    call: async () => ({ kapitel: [
      { kapitel_id: 999999, kapitel: 'Teil I › Prolog', perspektive: 'ich' }, // falsche ID, eindeutiger Pfad
      { kapitel_id: 'x', kapitel: 'Prolog', perspektive: 'du' },              // keine ID, mehrdeutiger Name
    ] }) });
  await runErzaehlprofil(ctx, {});
  assert.deepEqual(getChapterNarrativeProfile(b.bookId, USER).chapters.map(c => [c.chapter_id, c.perspektive]),
    [[b.p1, 'ich']]);
  assert.deepEqual(warnings.map(w => [w.key, w.params?.chapters]),
    [['job.warn.narrativeProfileChaptersSkipped', 'Teil II › Prolog']]);
});
