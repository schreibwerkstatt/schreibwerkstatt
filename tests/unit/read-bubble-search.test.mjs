// Suchanfrage aus der Lese-Bubble (cards/editor-read-bubble-card.js): reine Logik.
// Das Zusammenspiel prüft tests/e2e-app/notebook-read-bubble.spec.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchForSelection } from '../../public/js/cards/editor-read-bubble-card.js';

test('ein Wort geht in die Wortsuche, eine Passage in die sinngemässe', () => {
  assert.deepEqual(searchForSelection(' Hafen\n', true), { q: 'Hafen', mode: 'fts' });
  assert.deepEqual(searchForSelection('der alte\n\nHafen', true), { q: 'der alte Hafen', mode: 'semantic' });
  assert.deepEqual(searchForSelection('der alte Hafen', false), { q: 'der alte Hafen', mode: 'fts' });
});

test('lange Passage: höchstens 200 Zeichen, ohne Auslassungszeichen', () => {
  const { q } = searchForSelection('wort '.repeat(100), true);
  assert.ok(q.length <= 200);
  assert.ok(q.startsWith('wort wort') && !q.includes('…'));
});
