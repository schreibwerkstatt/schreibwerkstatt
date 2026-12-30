// Geteilter Leisten-Kern: gelöschte Stellen, Filter «Vorschläge», Sprung zum
// nächsten offenen, erhaltene Kartenlage beim Neuberechnen, Auswahl am Text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { document } = parseHTML('<!doctype html><html><body><div id="v"><p data-bid="b1">eins zwei drei</p><p data-bid="b2">vier</p></div></body></html>');
globalThis.document = document;
globalThis.window = globalThis;
globalThis.NodeFilter ??= { SHOW_TEXT: 4 };
globalThis.CSS = { escape: (s) => String(s) };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent ??= class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
document.createRange = () => ({ setStart(n, o) { this.s = [n, o]; }, setEnd(n, o) { this.e = [n, o]; }, getBoundingClientRect: () => ({ height: 1 }) });
const status = [];
globalThis.__app = { t: (k) => k, setStatus: (...a) => status.push(a) };
globalThis.Alpine = { store: () => ({ selectedBookId: 7 }) };

const { createCommentRail } = await import('../../public/js/editor/comment-rail-core.js');

const row = (id, over = {}) => ({ id, parent_id: null, anchor_bid: 'b1', anchor_quote: 'eins', anchor_start: 0, anchor_end: 4, created_at: '2026-01-01', reader_name: 'A', body: 'x', resolved_at: null, suggestion_text: null, ...over });
const flush = () => new Promise(r => setTimeout(r, 20));

function make(rows, cfg = {}) {
  const scrolled = [];
  const rail = createCommentRail({
    id: 't', scopeEl: () => document.getElementById('v'), hlAll: 'a', hlActive: 'b',
    keys: { comments: 'comments', threads: 'threads', generalThreads: 'general', selectedRootId: 'sel', railVisible: 'visible', replyDrafts: 'drafts', savingReply: 'sr', savingResolve: 'sv', loadingBookId: 'lb', recomputeRaf: 'raf', filterStatus: 'fs', filterReviewer: 'fr', totalCount: 'total', openCount: 'open' },
    generalFilter: () => true, goneFilter: () => true, shouldWait: () => false,
    scrollToRange: (r) => scrolled.push(r),
    ...cfg,
  });
  const ctx = { comments: rows, threads: [], general: [], sel: null, visible: true, drafts: {}, sr: {}, sv: {}, lb: null, raf: null, fs: 'all', fr: '', total: 0, open: 0, ...rail };
  ctx._railRecompute();
  return Object.assign(ctx, { scrolled });
}

test('gelöschte Stelle bleibt als Karte erreichbar und zählt mit', () => {
  const ctx = make([row(1, { anchor_bid: 'weg' }), row(2)]);
  assert.deepEqual(ctx.threads.map(t => [t.root.id, t.gone]), [[2, false], [1, true]]);
  assert.equal(ctx.open, 2);
});

test('ohne goneFilter (fremder Abschnitt in der Notebook-Leiste) bleibt sie weg', () => {
  const ctx = make([row(1, { anchor_bid: 'weg' })], { goneFilter: () => false });
  assert.equal(ctx.threads.length, 0);
});

test('übernommener Vorschlag: die Stelle gilt nicht als «seither geändert»', () => {
  const ctx = make([row(1, { anchor_quote: 'fünf', suggestion_text: 'eins', suggestion_state: 'accepted', resolved_at: 'x' }), row(2, { anchor_quote: 'sechs' })]);
  assert.deepEqual(ctx.threads.map(t => [t.root.id, t.changed]), [[1, false], [2, true]]);
});

test('Neuberechnen behält Lage und Diff der Karte', () => {
  const ctx = make([row(1)]);
  Object.assign(ctx.threads[0], { _railTop: 120, _anchorY: 110 });
  ctx._railRecompute();
  assert.equal(ctx.threads[0]._railTop, 120);
  assert.equal(ctx.threads[0]._anchorY, 110);
});

test('Filter «Vorschläge» zeigt offene Vorschläge', () => {
  const ctx = make([row(1), row(2, { suggestion_text: 'y', suggestion_state: 'open' }), row(3, { suggestion_text: 'z', suggestion_state: 'accepted' })]);
  assert.equal(ctx._railHasSuggestions(), true);
  ctx._railSetFilter({ status: 'suggestions' });
  assert.deepEqual(ctx.threads.map(t => t.root.id), [2]);
});

test('nächster/vorheriger offener: springt der Reihe nach, überspringt erledigte, läuft um', () => {
  const ctx = make([row(1), row(2, { resolved_at: 'x', anchor_start: 5, anchor_end: 9, anchor_quote: 'zwei' }), row(3, { anchor_bid: 'b2', anchor_quote: 'vier' }), row(4, { anchor_bid: null })]);
  assert.equal(ctx._railOpenCount(), 3);
  ctx._railStep(1); assert.equal(ctx.sel, 1);
  ctx._railStep(1); assert.equal(ctx.sel, 3);
  ctx._railStep(1); assert.equal(ctx.sel, 4);
  ctx._railStep(1); assert.equal(ctx.sel, 1);
  ctx._railStep(-1); assert.equal(ctx.sel, 4);
});

test('Antwort: nachgesendetes enthält den ersten Teil nicht noch einmal', async () => {
  const ctx = make([row(1, { share_token: 't' })]);
  const bodies = [];
  let done;
  globalThis.fetch = (url, opts) => {
    bodies.push(JSON.parse(opts.body).body);
    if (bodies.length === 1) {
      return new Promise(r => { done = () => r({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ id: 9, parent_id: 1, body: 'Hallo' }) }); });
    }
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ id: 10, parent_id: 1, body: bodies.at(-1) }) });
  };
  ctx.drafts[1] = 'Hallo';
  const p = ctx._railReply(ctx.threads[0]);
  ctx.drafts[1] = 'Hallo du';
  done();
  await p;
  assert.equal(ctx.drafts[1], 'du');
  await ctx._railReply(ctx.threads[0]);
  assert.deepEqual(bodies, ['Hallo', 'du']);
  assert.equal(ctx.drafts[1], '');
  await flush();
});

test('nächster offener ohne Textstelle: die Karte selbst kommt ins Bild', () => {
  const revealed = [];
  const ctx = make([row(1), row(2, { anchor_quote: 'sechs' }), row(3, { anchor_bid: 'weg' }), row(4, { anchor_bid: null })],
    { revealThread: (id, _ctx, hasRange) => revealed.push([id, hasRange]) });
  for (let i = 0; i < 4; i++) ctx._railStep(1);
  assert.deepEqual(revealed.sort((a, b) => a[0] - b[0]), [[1, true], [2, false], [3, false], [4, false]]);
});
