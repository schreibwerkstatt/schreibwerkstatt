// Alpine.data('quotePages'): mehr Zitate, als ein Aufruf von /quote-pages annimmt
// (Erzählprofil ab rund 40 Kapiteln), gehen in Paketen hinaus.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerPassageLinks, QUOTE_BATCH } from '../../public/js/passage-links.js';

let saved, calls, failAt, nav;
beforeEach(() => {
  saved = { window: globalThis.window, fetch: globalThis.fetch, warn: console.warn };
  calls = []; failAt = -1; nav = { selectedBookId: 7 };
  console.warn = () => {};
  globalThis.fetch = async (url, opts) => {
    const { quotes } = JSON.parse(opts.body);
    calls.push(quotes.length);
    const ok = quotes.length <= 400 && calls.length - 1 !== failAt;
    const body = ok ? { pages: quotes.map(q => Number(q.zitat.slice(1))) } : { error_code: 'INVALID_BODY' };
    return new Response(JSON.stringify(body), { status: ok ? 200 : 400, headers: { 'Content-Type': 'application/json' } });
  };
});
afterEach(() => { Object.assign(globalThis, { window: saved.window, fetch: saved.fetch }); console.warn = saved.warn; });

function component() {
  const reg = {};
  globalThis.window = { Alpine: { data: (n, f) => { reg[n] = f; } } };
  registerPassageLinks();
  return Object.assign(reg.quotePages(), { $store: { nav } });
}
const quotes = n => Array.from({ length: n }, (_, i) => ({ zitat: 'z' + (i + 1), chapter_id: 1 }));

test('950 Zitate: drei Pakete, jedes Zitat verortet', async () => {
  const c = component();
  await c.quoteLoad(quotes(950));
  assert.deepEqual(calls, [400, 400, 150]);
  assert.equal(c.quotePage('z1', 1), 1);
  assert.equal(c.quotePage('z950', 1), 950);
});

test('Ein Paket scheitert: das Geladene bleibt, der nächste Anlass versucht es wieder', async () => {
  const c = component();
  failAt = 1;
  await c.quoteLoad(quotes(500));
  assert.equal(c.quotePage('z1', 1), 1);
  assert.equal(c.quoteMissing('z450', 1), false, 'nicht gesucht ist nicht «fehlt»');
  failAt = -1;
  await c.quoteLoad(quotes(500));
  assert.equal(c.quotePage('z450', 1), 450);
});

test('Buchwechsel während des Ladens: keine weiteren Pakete fürs alte Buch', async () => {
  const c = component();
  const alt = c.quoteLoad(quotes(900));
  nav.selectedBookId = 8;
  await c.quoteLoad([{ zitat: 'z5' }]);
  await alt;
  assert.deepEqual(calls, [400, 1]);
  assert.deepEqual(c.quotePageIds, { '|z5': 5 });
});

test('Paketgrösse passt zur Grenze der Route', () => {
  const src = readFileSync(new URL('../../routes/quote-pages.js', import.meta.url), 'utf8');
  assert.ok(QUOTE_BATCH <= Number(src.match(/MAX_QUOTES = (\d+)/)[1]));
});

test('entryPlaces mit all: ein Kapitel, aus dem kein Abschnitt gezeigt wird, steht mit da', async () => {
  const { entryPlaces } = await import('../../public/js/passage-links.js');
  const chapterOf = { 10: 1, 11: 1, 20: 2 };
  const lookup = { pageIdx: id => id, chapterIdx: id => id * 10 - 1, pageChapter: id => chapterOf[id] };
  const spec = { pages: [10], chapters: [{ chapter_id: 1, name: 'A' }, { chapter_id: 2, name: 'B' }] };
  assert.deepEqual(entryPlaces({ ...spec, all: true }, lookup).map(p => p.key), ['s10', 'k2']);
  assert.deepEqual(entryPlaces(spec, lookup).map(p => p.key), ['s10'], 'ohne all wie bisher');
  assert.deepEqual(entryPlaces({ pages: [{ name: 'S', kapitel: 'A' }], chapters: [{ name: 'A' }], all: true }, lookup).map(p => p.key), ['s:A|S']);
});
