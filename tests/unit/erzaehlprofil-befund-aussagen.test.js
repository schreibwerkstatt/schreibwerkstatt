'use strict';
// Erzählprofil: der Buch-Befund behauptet nur, was Text und Katalog hergeben —
// Werkstand, Abweichungen, Kapitelfolge (Prod-Befund 29.12.2026).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('erzaehlprofil-befund-aussagen');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveChapterNarrativeProfiles, getChapterNarrativeProfile } = require('../../db/narrative-profiles');
const { getNarrativeReport } = require('../../db/narrative-report');
const { saveBookSettings } = require('../../db/book-settings');

const USER = 'autor@x.ch';
const NOW = new Date().toISOString();
let seq = 0;

function newBook(n) {
  const bookId = 9000 + (++seq);
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, USER);
  const map = {};
  for (let i = 0; i < n; i++) {
    const id = bookId * 100 + i;
    db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, bookId, `Kap ${i + 1}`, i, NOW);
    map[`Kap ${i + 1}`] = id;
  }
  return { bookId, map };
}
function addText(bookId, chapterId, chars = 100) {
  const pid = chapterId * 10;
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, chapter_id, updated_at) VALUES (?, ?, ?, ?, ?)').run(pid, bookId, 'S' + pid, chapterId, NOW);
  db.prepare('INSERT INTO page_stats (page_id, book_id, chars, words, tok, updated_at) VALUES (?, ?, ?, 0, 0, ?)').run(pid, bookId, chars, NOW);
}
const profileAll = (bookId, map, extra = () => ({})) => saveChapterNarrativeProfiles(bookId, USER,
  Object.keys(map).map((k, i) => ({ kapitel: k, perspektive: 'ich', ...extra(i) })), map, {});

test('Kapitelfolge: umsortierte und ausgeschlossene Kapitel wirken sofort auf Karte und Befund', () => {
  const { bookId, map } = newBook(8);
  profileAll(bookId, map, i => ({ intensitaet: i < 5 ? 2 : 5 }));
  db.prepare('UPDATE chapters SET position = -1 WHERE chapter_id = ?').run(map['Kap 8']);
  db.prepare('UPDATE chapters SET excluded = 1 WHERE chapter_id = ?').run(map['Kap 4']);
  const soll = ['Kap 8', 'Kap 1', 'Kap 2', 'Kap 3', 'Kap 5', 'Kap 6', 'Kap 7'];
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).chapters.map(c => c.kapitel), soll);
  const r = getNarrativeReport(bookId, USER);
  assert.deepEqual(r.pacing.curve.map(c => c.kap), soll);
  assert.equal(r.pacing.sags[0].len, 4);
});

test('Geplante Kapitel: leere Endkapitel mit Platz im Buch, nicht der Behälter und nicht im fertigen Buch', () => {
  const { bookId, map } = newBook(5);
  const ids = Object.values(map);
  addText(bookId, ids[0]); addText(bookId, ids[2]);
  db.prepare('UPDATE chapters SET parent_chapter_id = ? WHERE chapter_id = ?').run(ids[1], ids[2]); // Kap 2 = Teil ohne eigenen Text
  saveChapterNarrativeProfiles(bookId, USER, [{ kapitel: 'Kap 1' }, { kapitel: 'Kap 3' }], map, {});
  const p = getChapterNarrativeProfile(bookId, USER);
  assert.deepEqual(p.plannedChapters.map(c => c.kapitel), ['Kap 4', 'Kap 5']);
  assert.ok(p.plannedChapters[0].pos > p.chapters[1].pos);
  saveBookSettings(bookId, { is_finished: 1 });
  assert.deepEqual(getChapterNarrativeProfile(bookId, USER).plannedChapters, []);
});

test('Abweichungen: Kapitel genannt, Perspektive und Erzählzeit getrennt', () => {
  const { bookId, map } = newBook(6);
  saveBookSettings(bookId, { erzaehlperspektive: 'ich', erzaehlzeit: 'praesens' });
  profileAll(bookId, map, i => ({ erzaehlzeit: { 1: 'gemischt', 3: 'praeteritum' }[i] || 'praesens' }));
  assert.deepEqual(getNarrativeReport(bookId, USER).pov, {
    deviationCount: 1, deviations: [{ kap: 'Kap 4', erzaehlzeit: 'praeteritum' }], lowConfidenceRuns: [],
  });
  const flags = getChapterNarrativeProfile(bookId, USER).chapters.map(c => [c.tempus_abweichung, c.tempus_gemischt, c.pov_abweichung, c.pov_gemischt]);
  assert.deepEqual(flags[1], [false, true, false, false], 'gemischt = Hinweis');
  assert.deepEqual(flags[3], [true, false, false, false]);
});

test('Autoren-Befund: Werkstand, keine Figuren und keine internen Kennungen im Prompt', async () => {
  const { runErzaehlprofil } = require('../../routes/jobs/komplett/pruefung/erzaehlprofil');
  const { buildAutorenBefundPrompt } = await import('../../public/js/prompts/komplett/erzaehlprofil.js');
  const run = async (finished) => {
    const { bookId, map } = newBook(8);
    saveBookSettings(bookId, { goal_target_chars: 1000, is_finished: finished });
    const names = Object.keys(map).slice(0, 6);
    db.prepare(`INSERT INTO figures (book_id, fig_id, name, rolle, user_email, sort_order, stale, updated_at) VALUES (?, 'f1', 'Sarah', 'Lottes Mutter', ?, 0, 0, ?)`).run(bookId, USER, NOW);
    const fid = db.prepare('SELECT id FROM figures WHERE book_id = ?').get(bookId).id;
    for (const k of names.slice(0, 3)) db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id) VALUES (?, ?)').run(fid, map[k]);
    let prompt = null;
    const groups = new Map(names.map(k => [String(map[k]), { name: k, pages: [{ title: 'S', text: 'Text' }] }]));
    await runErzaehlprofil({
      jobId: 'none', bookIdInt: bookId, bookName: 'B', email: USER, tok: {}, effectiveProvider: 'claude',
      log: { info() {}, warn(m) { throw new Error(m); } }, singlePassLimit: 0, totalChars: 600, fullBookText: '', pageContents: [],
      groups, groupOrder: [...groups.keys()], idMaps: { chNameToId: map }, sys: {}, warnings: [],
      chaptersFlat: Object.entries(map).map(([name, id]) => ({ id, name })),
      prompts: { buildErzaehlprofilChapterPrompt: () => 'kap', buildErzaehlprofilSinglePassPrompt: () => 'single', buildAutorenBefundPrompt: (...a) => { prompt = buildAutorenBefundPrompt(...a); return prompt; } },
      call: async (_j, _t, p) => (p === 'kap' ? { perspektive: 'ich', intensitaet: 3 } : { zusammenfassung: '', befunde: [] }),
    }, {});
    return prompt;
  };
  const offen = await run(0);
  assert.match(offen, /NICHT als abgeschlossen/);
  assert.match(offen, /60 %/);
  assert.match(offen, /«Kap 7», «Kap 8»/);
  assert.doesNotMatch(offen, /Sarah|Lottes Mutter|encounters|presenceBand|\barcs\b/);
  assert.match(offen, /KEINE Aussagen über einzelne Figuren/);
  assert.doesNotMatch(offen.split('Struktur-Befunde (JSON):')[1], /"(id|figId|chapter_id|\w+ChapterId|combinedPresence|computed)"/);
  assert.doesNotMatch(await run(1), /NICHT als abgeschlossen/);
  assert.match(offen, /Nur Befunde mit Handlungsbedarf/);
  assert.doesNotMatch(offen, /Motiv|Schauplatz|droppedMotifs|\borte\b/i);
});
