// Umfang-Schaetzwerte des Seitenbaums: Nachtrag nach dem Speichern und das
// Nachreichen fuer sichtbare Zeilen.
//
// 1. `_syncPageStatsAfterSave` (tree/stats.js) gehoert zum Buch des
//    ABSCHNITTS, nicht zum gerade gewaehlten. Ein Save, der erst nach einem
//    Buchwechsel ankommt, schrieb sonst die ID des neuen Buchs mit — der Server
//    verwarf die Zeile als BOOK_MISMATCH, und `tokEsts` des neuen Buchs trug
//    einen fremden Abschnitt.
// 2. Das Nachreichen fuer sichtbare Zeilen (tree/token-estimates.js#_setupStatsObserver)
//    meldet Zeilen ab, sobald sie in der Warteschlange stehen. Scheiterte der
//    Abruf, waren ihre IDs verloren — die Plakette blieb bis zum naechsten
//    Buch-Load leer.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { treeStatsMethods } from '../../public/js/book/tree/stats.js';
import { treeTokenEstimateMethods } from '../../public/js/book/tree/token-estimates.js';

function captureFetch(respond = () => ({ ok: true, json: async () => ({}) })) {
  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null }); return respond(calls.length); };
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

function statsCtx() {
  globalThis.window = { ...(globalThis.window || {}), dispatchEvent: () => true };
  return {
    ...treeStatsMethods,
    $store: { nav: { selectedBookId: '3', pages: [{ id: 1, book_id: 3 }, { id: 2 }] } },
    tokEsts: {},
  };
}

test('Save eines Abschnitts aus einem anderen Buch: Buch des Abschnitts, nicht das gewaehlte', () => {
  const ctx = statsCtx();
  const f = captureFetch();
  try {
    ctx._syncPageStatsAfterSave({ id: 99, book_id: 5, updated_at: 'x' }, '<p>Hallo</p>');
  } finally { f.restore(); }
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body[0].book_id, 5);
  assert.equal(ctx.tokEsts[99], undefined, 'fremder Abschnitt gehoert nicht in die Plaketten dieses Buchs');
});

test('Abschnitt ohne book_id aus dem eigenen Baum zaehlt zum gewaehlten Buch', () => {
  const ctx = statsCtx();
  const f = captureFetch();
  try {
    ctx._syncPageStatsAfterSave({ id: 2, updated_at: 'x' }, '<p>Hallo Welt</p>');
  } finally { f.restore(); }
  assert.equal(f.calls[0].body[0].book_id, 3);
  assert.equal(ctx.tokEsts[2].words, 2);
});

test('Abschnitt ohne book_id, der nicht im Baum steht: kein Write unter fremder Buch-ID', () => {
  const ctx = statsCtx();
  const f = captureFetch();
  try {
    ctx._syncPageStatsAfterSave({ id: 77, updated_at: 'x' }, '<p>Hallo</p>');
  } finally { f.restore(); }
  assert.equal(f.calls.length, 0);
  assert.equal(ctx.tokEsts[77], undefined);
});

test('Gescheiterter Nachreich-Abruf versucht die sichtbaren Zeilen erneut', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let ioCallback;
  globalThis.IntersectionObserver = class { constructor(cb) { ioCallback = cb; } observe() {} unobserve() {} disconnect() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.document = { getElementById: () => ({ matches: () => false, querySelectorAll: () => [] }), body: null };
  globalThis.Element = class {};
  const f = captureFetch((n) => (n === 1
    ? { ok: false, status: 503, json: async () => ({}) }
    : { ok: true, json: async () => ({ stats: { 4: { tok: 1, words: 1, chars: 4 } } }) }));
  const ctx = { ...treeTokenEstimateMethods, _tokenEstGen: 1, tokEsts: {} };
  try {
    ctx._setupStatsObserver('3', 1);
    ioCallback([{ isIntersecting: true, target: { dataset: { pageId: '4' } } }]);
    mock.timers.tick(200);
    await new Promise(r => setImmediate(r));
    assert.equal(f.calls.length, 1, 'erster Abruf');
    mock.timers.tick(60_000);
    await new Promise(r => setImmediate(r));
    assert.equal(f.calls.length, 2, 'nach dem Fehlschlag muss Abschnitt 4 erneut angefragt werden');
    assert.deepEqual(f.calls[1].body.ids, [4]);
    assert.deepEqual(ctx.tokEsts[4], { tok: 1, words: 1, chars: 4 });
  } finally {
    ctx._teardownStatsObserver();
    f.restore();
    mock.timers.reset();
    delete globalThis.IntersectionObserver;
    delete globalThis.MutationObserver;
    delete globalThis.document;
    delete globalThis.Element;
  }
});
