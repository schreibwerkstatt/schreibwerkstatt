// Suchkarte: das Kapitel eines Abschnitts-Treffers als Kapitel-Referenz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitChapterRef } from '../../public/js/cards/search-hit.js';
import { searchOffline, flattenTree } from '../../public/js/shared/offline-search.js';

const HIT = { kind: 'page', entity_id: 7, book_id: 3, chapter_id: 12, chapter: 'Am Hafen' };

test('Treffer im gewählten Buch: Referenz per ID, Sprung über die zentrale Navigation', () => {
  assert.deepEqual(hitChapterRef(HIT, '3'), { type: 'kapitel', id: 12, name: 'Am Hafen' });
});

test('ohne Kapitel oder andere Art: keine Referenz', () => {
  assert.equal(hitChapterRef({ ...HIT, chapter_id: null }, '3'), null);
  assert.equal(hitChapterRef({ ...HIT, kind: 'scene' }, '3'), null);
});

test('Treffer aus einem anderen Buch: Sprung über den Hash dieses Buchs', () => {
  const ref = hitChapterRef(HIT, '4');
  globalThis.location = { hash: '' };
  try {
    ref.onOpen();
    assert.equal(globalThis.location.hash, '#book/3/kapitel/12');
  } finally { delete globalThis.location; }
});

test('Offline-Treffer tragen die Kapitel-ID aus dem Baum', () => {
  const { pages } = flattenTree({ topPages: [{ id: 1, name: 'Vorwort' }], chapters: [{ id: 12, name: 'Am Hafen', pages: [{ id: 7, name: 'A' }] }] });
  const hits = searchOffline({ pages: pages.map(p => ({ ...p, text: 'Leuchtturm' })) }, 'leuchtturm');
  assert.deepEqual(hits.map(h => [h.entity_id, h.chapter_id]).sort(), [[1, null], [7, 12]]);
});
