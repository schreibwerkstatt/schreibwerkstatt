// Kürzel-Hinweis nach dem Mausklick (public/js/shortcut-hint.js): wann ein Klick
// einen Hinweis auslöst. Anzeige im echten DOM: tests/e2e-app/shortcut-hint.spec.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hintIdForClick, stripKeys } from '../../public/js/shortcut-hint.js';

const click = (id, detail = 1) => ({
  detail,
  target: { closest: () => (id === undefined ? null : { getAttribute: () => id }) },
});

test('Mausklick auf ein Element mit bekanntem Kürzel', () => {
  assert.equal(hintIdForClick(click('save'), 'mouse'), 'save');
});
test('kein Hinweis per Tastatur, Touch, Stift oder ohne (bekanntes) Kürzel', () => {
  assert.equal(hintIdForClick(click('save', 0), 'mouse'), null);
  assert.equal(hintIdForClick(click('save'), 'touch'), null);
  assert.equal(hintIdForClick(click('save'), 'pen'), null);
  assert.equal(hintIdForClick(click(undefined), 'mouse'), null);
  assert.equal(hintIdForClick(click('gibtsNicht'), 'mouse'), null);
  assert.equal(hintIdForClick(click('constructor'), 'mouse'), null);
});
test('Beschriftung, die ihr Kürzel selbst nennt, zeigt es nicht doppelt', () => {
  assert.equal(stripKeys('Diktat starten (⇧⌘ Leertaste)', '⇧⌘ Leertaste'), 'Diktat starten');
  assert.equal(stripKeys('Fett', '⌘B'), 'Fett');
});
