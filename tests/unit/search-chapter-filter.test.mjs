// Suchkarte, Kapitel-Filter: wirksame IDs, Offline-Suche samt Unterkapiteln und
// Speicherung, die «Startseite» (view:reset) übersteht.
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage ??= {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
};
const { effectiveChapterIds, SEARCH_FILTER_SCOPES } = await import('../../public/js/cards/search-card/chapter-filter.js');
const { searchOffline, flattenTree } = await import('../../public/js/shared/offline-search.js');
const { persistFilterScope, resetFilterScopes, restoreFilterScopes } = await import('../../public/js/filter-persist.js');

test('gelöschte Kapitel filtern nicht; ohne Baum gilt der gespeicherte Stand', () => {
  const opts = [{ value: 1, label: 'A' }, { value: 2, label: 'B' }];
  assert.deepEqual(effectiveChapterIds([2, 99], opts, true), [2]);
  assert.deepEqual(effectiveChapterIds([99], opts, true), []);
  assert.deepEqual(effectiveChapterIds([2], [], false), [2]);
});

test('offline: Kapitel meint seinen Teilbaum', () => {
  const page = (id) => ({ id, name: 'Hafen ' + id });
  const { pages, chapters } = flattenTree({
    topPages: [page(1)],
    chapters: [
      { id: 10, name: 'Hafen Teil', pages: [page(2)], subchapters: [{ id: 11, name: 'Hafen Unter', pages: [page(3)] }] },
      { id: 20, name: 'Hafen Zwei', pages: [page(4)] },
    ],
  });
  const find = (chapterIds) => searchOffline({ pages: pages.map(p => ({ ...p, text: '' })), chapters }, 'hafen', { chapterIds })
    .map(h => `${h.kind}:${h.entity_id}`).sort();
  assert.deepEqual(find([10]), ['chapter:10', 'chapter:11', 'page:2', 'page:3']);
  assert.equal(find([]).length, 7);
});

test('gemerkt pro Buch und User, «Startseite» räumt ihn nicht ab', () => {
  const [spec] = SEARCH_FILTER_SCOPES;
  const host = { searchKapitelIds: [10, 20] };
  persistFilterScope(host, spec, 'a@b.ch', 7);
  resetFilterScopes(host, [spec]);
  assert.deepEqual(host.searchKapitelIds, [10, 20]);
  restoreFilterScopes(host, [spec], 'a@b.ch', 8);
  assert.deepEqual(host.searchKapitelIds, [], 'anderes Buch');
  restoreFilterScopes(host, [spec], 'c@d.ch', 7);
  assert.deepEqual(host.searchKapitelIds, [], 'anderer User');
  restoreFilterScopes(host, [spec], 'a@b.ch', 7);
  assert.deepEqual(host.searchKapitelIds, [10, 20]);
});
