// Quelle einer Karten-Öffnung aus der letzten Geste (public/js/usage-source.js):
// Klick-Ort → Quelle, Tastenkürzel, Zeitfenster, Verbrauch der Geste.
import test from 'node:test';
import assert from 'node:assert/strict';

// isTextEntry vergleicht mit document.body.
globalThis.document = globalThis.document || { body: {} };
import {
  classifyClickSource, isShortcutKey, noteGesture, takeGestureSource, GESTURE_WINDOW_MS,
} from '../../public/js/usage-source.js';

// Element-Attrappe: `closest` prüft eine Liste von Vorfahren-Selektoren.
const el = (...ancestors) => ({
  closest: (sel) => sel.split(',').map(s => s.trim()).some(s => ancestors.includes(s)) || null,
});

test('Klick-Ort: erster passender Container gewinnt', () => {
  assert.equal(classifyClickSource(el('.palette-overlay', '.card--plot', '.card')), 'palette');
  assert.equal(classifyClickSource(el('.layout-sidebar', '.card')), 'sidebar');
  // Die Buch-Übersicht ist selbst eine .card — sie zählt als Kachel.
  assert.equal(classifyClickSource(el('.card--bookoverview', '.card')), 'tile');
  // Die Werkzeug-Kachel darin hat eine eigene Quelle.
  assert.equal(classifyClickSource(el('.overview-tools', '.card--bookoverview', '.card')), 'tools');
  assert.equal(classifyClickSource(el('.site-header-row')), 'header');
  assert.equal(classifyClickSource(el('.card')), 'card');
  assert.equal(classifyClickSource(el()), 'other');
  assert.equal(classifyClickSource(null), 'other');
});

test('Klick auf einen Textknoten: der Elternknoten entscheidet', () => {
  assert.equal(classifyClickSource({ parentElement: el('.layout-sidebar') }), 'sidebar');
});

test('Tastenkürzel: Chords immer, sonst nur ausserhalb von Textfeldern', () => {
  const input = { tagName: 'INPUT', type: 'text', readOnly: false };
  const button = { tagName: 'BUTTON' };
  assert.equal(isShortcutKey({ key: 'f', ctrlKey: true, shiftKey: true, target: input }), true);
  assert.equal(isShortcutKey({ key: 'j', altKey: true, target: input }), true);
  assert.equal(isShortcutKey({ key: '/', target: button }), true);
  assert.equal(isShortcutKey({ key: 'a', target: input }), false);
  assert.equal(isShortcutKey({ key: 'a', target: { tagName: 'DIV', isContentEditable: true } }), false);
});

test('Geste: innerhalb des Fensters abgeholt, danach verbraucht', () => {
  noteGesture('sidebar', 1000);
  assert.equal(takeGestureSource(1000 + GESTURE_WINDOW_MS), 'sidebar');
  assert.equal(takeGestureSource(1001 + GESTURE_WINDOW_MS), 'auto', 'zweite Öffnung erbt die Geste nicht');
});

test('Geste: zu alt oder keine → auto; die jüngste Geste gewinnt', () => {
  assert.equal(takeGestureSource(5000), 'auto');
  noteGesture('card', 0);
  assert.equal(takeGestureSource(GESTURE_WINDOW_MS + 1), 'auto');
  // Enter auf einem Knopf: erst keydown (shortcut), dann click am Knopf.
  noteGesture('shortcut', 100);
  noteGesture('sidebar', 101);
  assert.equal(takeGestureSource(200), 'sidebar');
});
