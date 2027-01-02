'use strict';
// Ein ganzes Buch in Prompt-Text umwandeln darf den Prozess nicht am Stück
// halten (lib/CLAUDE.md «Server nie blockieren»). Geprüft wird die Reihenfolge,
// nicht die Uhr: ein eingereihter Macrotask muss drankommen, bevor alles fertig ist.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

const N = 30;
let contentStore, loader, reader, embedIndex, shared, tools, bookId, pages;

test.before(async () => {
  bootstrap();
  // Vor den Konsumenten: sie holen die Funktionen beim Laden per Destructuring.
  slowDown(require('../../routes/jobs/shared/ai'), 'htmlToTextForPrompt');
  shared = require('../../routes/jobs/shared'); // eigene Kopie im Sammel-Export, lädt schon bootstrap()
  slowDown(shared, 'htmlToTextForPrompt');
  slowDown(require('../../lib/html-text'), 'htmlToPlainText');
  const embed = require('../../lib/embed');
  embed.isEnabled = () => true;
  embed.getConfig = () => ({ model: 'test-embed', dim: 3, passagePrefix: '' });
  embed.embedBatch = async (texts) => texts.map(() => new Float32Array([1, 0, 0]));
  contentStore = require('../../lib/content-store');
  loader = require('../../routes/jobs/shared/loader');
  reader = require('../../routes/jobs/shared/section-reader');
  embedIndex = require('../../routes/jobs/embed-index');
  tools = require('../../routes/jobs/chat-tools/tools-text');
  bookId = (await contentStore.createBook({ name: 'Takt' }, { session: { user: { email: 't@x.test' } } })).id;
  const ch = await contentStore.createChapter({ book_id: bookId, name: 'K1' }, null);
  for (let i = 0; i < N; i++) {
    await contentStore.createPage({
      book_id: bookId, chapter_id: i % 2 ? ch.id : undefined, name: `S${i}`,
      html: i === 7 ? '<p>kurz</p>' : `<p>Abschnitt Nummer ${i} mit Text.</p><p>Zweiter Absatz.</p>`,
    }, null);
  }
  pages = await contentStore.listPages(bookId, null);
});

// Jede Umwandlung dauert 3 ms (30 × 3 ms liegt weit über einer Scheibe von 20 ms).
// `seenAt` = bei der wievielten Umwandlung ein beim Start eingereihter Macrotask lief.
const cell = new Int32Array(new SharedArrayBuffer(4));
let probe = null;
function slowDown(mod, name) {
  const orig = mod[name];
  mod[name] = (...a) => {
    const p = probe;
    if (p) {
      if (p.calls++ === 0) setImmediate(() => { p.seenAt = p.calls; });
      if (p.run++ === 0) setImmediate(() => { p.run = 0; });
      p.maxRun = Math.max(p.maxRun, p.run);
      Atomics.wait(cell, 0, 0, 3);
    }
    return orig(...a);
  };
}
async function withSlowText(fn) {
  const p = probe = { calls: 0, seenAt: null, run: 0, maxRun: 0 };
  try { return { result: await fn(), ...p }; }
  finally { probe = null; }
}
function assertYielded(r, n = N) {
  assert.ok(r.calls >= n, `nur ${r.calls} Umwandlungen — der Test misst nichts`);
  assert.ok(r.seenAt !== null && r.seenAt < n, `Macrotask lief erst nach ${r.seenAt} von ${r.calls} Umwandlungen`);
}

test('loadPageContents: gibt zwischendurch frei, Ergebnis unverändert, eine Abfrage', async () => {
  const chMap = {};
  const expected = pages.map(p => p.id).filter(id => id !== pages.find(p => p.name === 'S7').id);
  const origBatch = contentStore.loadPagesBatch;
  let batches = 0;
  contentStore.loadPagesBatch = (...a) => { batches++; return origBatch(...a); };
  let r;
  try { r = await withSlowText(() => loader.loadPageContents(pages, chMap, 10, null, null, { keepHtml: true })); }
  finally { contentStore.loadPagesBatch = origBatch; }
  assertYielded(r);
  assert.equal(batches, 1, 'ein einheitlicher Stand des Buchs');
  assert.deepEqual(r.result.map(s => s.id), expected);
  const s0 = r.result.find(s => s.title === 'S0');
  assert.equal(s0.text, 'Abschnitt Nummer 0 mit Text.\n\nZweiter Absatz.');
  assert.equal(s0.chapter, null);
  assert.match(s0.html, /Zweiter Absatz/);
  assert.equal(r.result.find(s => s.title === 'S1').chapter, 'Kapitel');
});

test('readSections: gibt zwischendurch frei, Reihenfolge und Felder unverändert', async () => {
  const outline = await contentStore.bookOutline(bookId);
  const r = await withSlowText(() => reader.readSections(bookId, { all: true, withCompare: true }));
  assertYielded(r);
  assert.deepEqual(r.result.sections.map(s => s.id), outline.filter(n => n.type === 'page').map(n => n.id));
  const s1 = r.result.sections.find(s => s.title === 'S1');
  assert.equal(s1.chapterName, 'K1');
  assert.equal(s1.text, 'Abschnitt Nummer 1 mit Text.\n\nZweiter Absatz.');
  assert.ok(s1.compare.includes('Zweiter Absatz.'));
  assert.ok(!('html' in s1));
});

test('Suchindex-Lauf: gibt beim Einsammeln frei, alle Abschnitte landen im Index', async () => {
  const r = await withSlowText(() => waitForJob(shared, embedIndex.enqueueEmbedIndexJob(bookId), { timeoutMs: 10000 }));
  assertYielded(r);
  assert.equal(r.result.status, 'done', r.result.error);
  const { db } = require('../../db/connection');
  assert.equal(db.prepare("SELECT COUNT(DISTINCT entity_id) FROM semantic_chunks WHERE book_id = ? AND kind = 'page'").pluck().get(bookId), N);
});

// Zweiter Lauf ohne Änderung: das Abgleichen der Chunks gegen den Bestand ist die Arbeit.
test('Suchindex-Lauf ohne Änderung: gibt beim Abgleichen frei', async () => {
  const semanticChunks = require('../../db/semantic-chunks');
  const orig = semanticChunks.getEntityChunks;
  slowDown(semanticChunks, 'getEntityChunks');
  let r;
  try {
    r = await withSlowText(() => waitForJob(shared, embedIndex.enqueueEmbedIndexJob(bookId), { timeoutMs: 10000 }));
  } finally { semanticChunks.getEntityChunks = orig; }
  assert.equal(r.result.status, 'done', r.result.error);
  assert.ok(r.maxRun < N, `${r.maxRun} Umwandlungen und Abgleiche ohne Pause`);
});

test('Redundanz-Laden: gibt zwischendurch frei, Reihenfolge unverändert', async () => {
  const { loadChunksForPairing } = require('../../db/semantic-chunks');
  let ticks = 0;
  const tick = () => { if (ticks >= 0) { ticks++; setImmediate(tick); } };
  const realNow = performance.now;
  let clock = 0;
  performance.now = () => (clock += 5); // jede Zeitabfrage kostet 5 ms
  let rows;
  setImmediate(tick);
  try { rows = await loadChunksForPairing(bookId, 'test-embed', ['page']); }
  finally { performance.now = realNow; }
  const seen = ticks; ticks = -1;
  assert.ok(seen >= 3, `nur ${seen} Pausen`);
  assert.equal(rows.length, N);
  assert.deepEqual(rows.map(c => c.entity_id), [...rows.map(c => c.entity_id)].sort((a, b) => a - b));
  assert.equal(rows[0].vector.length, 3);
});

test('Regex-Suche im Chat: gibt beim Umwandeln frei, Treffer in Buch-Reihenfolge', async () => {
  const r = await withSlowText(() => tools.tool_search_passages({ pattern: 'Nummer \\d+', regex: true, max_results: 5 }, { bookId }));
  assertYielded(r);
  assert.equal(r.result.results.length, 5);
  assert.ok(r.result.results.every(h => /^Nummer \d+$/.test(h.match)));
});

test('Trefferverteilung im Chat: gibt beim Umwandeln frei, zählt alle Treffer', async () => {
  const diary = (await contentStore.createBook({ name: 'Tagebuch' }, { session: { user: { email: 't@x.test' } } })).id;
  for (let i = 0; i < N; i++) {
    const day = `20${i % 2 ? '24' : '25'}-01-${String(i + 1).padStart(2, '0')}`;
    await contentStore.createPage({ book_id: diary, name: day, html: '<p>Regen.</p>' }, null);
  }
  const r = await withSlowText(() => tools.tool_search_passages({ pattern: 'regen', regex: true, max_results: 3 }, { bookId: diary }));
  assertYielded(r);
  assert.equal(r.result.total_matches, N);
  assert.equal(r.result.matches_per_year, `2024: ${N / 2}, 2025: ${N / 2}`);
});

test('wörtliche Suche im Chat: gibt zwischendurch frei, vollständiger Lauf ohne Hinweis', async () => {
  const r = await withSlowText(() => tools.tool_search_passages({ pattern: 'Nebelkrähe', max_results: 5 }, { bookId }));
  assertYielded(r);
  assert.deepEqual(r.result.results, []);
  assert.equal(r.result.incomplete, undefined);
});

test('wörtliche Suche am Zeitdeckel: meldet den ungeprüften Rest, auch ohne Treffer', async () => {
  for (const [pattern, found] of [['Zweiter Absatz', true], ['Nebelkrähe im Turm', false]]) {
    const realNow = Date.now;
    let calls = 0;
    // Ab der 5. Zeitabfrage ist der Deckel überschritten.
    Date.now = () => realNow() + (++calls > 5 ? 60_000 : 0);
    let r;
    try { r = await tools.tool_search_passages({ pattern, max_results: 30 }, { bookId }); }
    finally { Date.now = realNow; }
    assert.equal(r.incomplete, true, pattern);
    assert.match(r.hint, /UNGEPRÜFT/);
    assert.equal(r.results.length > 0, found);
    assert.ok(r.results.length < N - 1);
  }
});
