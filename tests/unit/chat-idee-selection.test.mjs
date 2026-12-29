// Markierter Chat-Text → Idee (public/js/chat/chat-idee-selection.js): reine Logik.
// Das Zusammenspiel im Browser prüft tests/e2e-app/chat-idee-selection.spec.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { anchorOfLane, presetLane, selectionFinding } from '../../public/js/chat/chat-idee-selection.js';
import { ideeCaptureBody } from '../../public/js/book/idee-capture.js';
import { IDEE_SOURCE_KINDS, LANE_BOOK } from '../../public/js/book/ideen-shared.js';
import { buildLaneOrder, laneAnchorOptions } from '../../public/js/book/ideen-board/model.js';

const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('Bahn → Anker: Abschnitt, Kapitel, ganzes Buch', () => {
  assert.deepEqual(anchorOfLane('page:12'), { pageId: 12 });
  assert.deepEqual(anchorOfLane('chapter:7'), { chapterId: 7 });
  assert.deepEqual(anchorOfLane(LANE_BOOK), {});
});

test('Herkunft: Chat-Art, Nachricht und Stelle; gleiche Stelle = gleicher Schlüssel', () => {
  const picked = { kind: 'book', msgId: '42', text: 'Die Tür bleibt offen.' };
  const a = ideeCaptureBody({ bookId: 1, ...selectionFinding(picked, 'page:12') });
  assert.equal(a.page_id, 12);
  assert.equal(a.content, picked.text);
  assert.equal(a.source.kind, 'chat_book');
  assert.match(a.source.ref, /^msg:42:sel:page:12:/);
  assert.equal(a.source.ref, selectionFinding(picked, 'page:12').ref);
  assert.notEqual(a.source.ref, selectionFinding(picked, 'page:13').ref);
});

test('Vorauswahl: Abschnitts-Chat der offene Abschnitt, sonst letzte Wahl, sonst Buch', () => {
  const options = [{ value: LANE_BOOK }, { value: 'page:1' }, { value: 'chapter:2' }];
  assert.equal(presetLane({ kind: 'page', pageId: 1, lastKey: 'chapter:2', options }), 'page:1');
  assert.equal(presetLane({ kind: 'book', pageId: 1, lastKey: 'chapter:2', options }), 'chapter:2');
  assert.equal(presetLane({ kind: 'book', pageId: 1, lastKey: 'page:99', options }), LANE_BOOK);
  assert.equal(presetLane({ kind: 'plot', lastKey: null, options }), LANE_BOOK);
});

test('Picker-Optionen: Kapitel vor Abschnitten, ohne namenlose Buch-Bahn', () => {
  const tree = [
    { id: 1, name: 'Eins', depth: 1, pages: [{ id: 10, name: 'A' }, { id: 11, name: 'B' }] },
    { id: 2, name: 'Zwei', depth: 1, pages: [{ id: 20, name: 'C' }] },
  ];
  const opts = laneAnchorOptions(buildLaneOrder(tree), (k) => k);
  assert.deepEqual(opts.map(o => [o.value, o.label]),
    [['chapter:1', 'Eins'], ['page:20', 'Zwei'], ['page:10', 'Eins / A'], ['page:11', 'Eins / B']]);
});

test('alle fünf Verläufe tragen eine bekannte Chat-Art', () => {
  const kinds = ['chat', 'ideen-chat', 'plot-chat', 'recherche-chat']
    .flatMap(f => read(`public/partials/${f}.html`).split('\n').filter(l => /class="chat-messages/.test(l)))
    .map(l => /data-chat-kind="(\w+)"/.exec(l)?.[1]);
  assert.deepEqual([...kinds].sort(), ['book', 'ideen', 'page', 'plot', 'research']);
  for (const k of kinds) assert.ok(IDEE_SOURCE_KINDS.includes(`chat_${k}`), k);
});
