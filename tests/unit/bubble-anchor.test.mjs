// Bubble-Toolbar des Notebook-Editors: wo sie hängt (editor/notebook/toolbar/
// bubble-anchor.js). Rein, ohne DOM — die Rechtecke kommen sonst aus
// `range.getClientRects()`.
import test from 'node:test';
import assert from 'node:assert/strict';

import { bubbleAnchor } from '../../public/js/editor/notebook/toolbar/bubble-anchor.js';

const band = { top: 0, left: 0, width: 1000, height: 600 };
const R = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

test('eine Zeile: Rechteck der Zeile, Bubble darüber', () => {
  const a = bubbleAnchor([R(100, 200, 180, 220), R(180, 200, 260, 220)], band, { forward: true });
  assert.deepEqual([a.rect.left, a.rect.right, a.rect.top, a.rect.bottom], [100, 260, 200, 220]);
  assert.equal(a.prefer, 'above');
});

test('ganz ausserhalb des sichtbaren Bandes: keine Bubble', () => {
  assert.equal(bubbleAnchor([R(100, -80, 200, -60)], band, { forward: true }), null);
  assert.equal(bubbleAnchor([R(100, 700, 200, 720)], band, { forward: true }), null);
  assert.equal(bubbleAnchor([], band, { forward: true }), null);
});

test('leere Rechtecke zählen nicht', () => {
  assert.equal(bubbleAnchor([R(100, 200, 100, 200)], band, { forward: true }), null);
});

// Vorwärts über drei Zeilen; das Element-Rechteck eines ganz markierten
// Absatzes (volle Breite, mehrere Zeilen hoch) steht mit in der Liste.
const multi = [
  R(400, 100, 900, 120),          // Rest der ersten Zeile
  R(50, 120, 900, 180),           // ganz markierter Absatz (Element-Box)
  R(50, 140, 900, 160),
  R(50, 160, 300, 180),           // letzte Zeile bis zum Fokus
];

test('mehrzeilig vorwärts: unter der letzten Zeile', () => {
  const a = bubbleAnchor(multi, band, { forward: true });
  assert.equal(a.prefer, 'below');
  assert.equal(a.rect.bottom, 180);
  assert.equal(a.rect.top, 160, 'Oberkante der letzten Zeile, nicht die der Absatz-Box');
});

test('mehrzeilig rückwärts: über der ersten Zeile', () => {
  const a = bubbleAnchor(multi, band, { forward: false });
  assert.equal(a.prefer, 'above');
  assert.equal(a.rect.top, 100);
  assert.equal(a.rect.bottom, 120, 'Unterkante der ersten Zeile, nicht die der Absatz-Box');
});

test('Touch: immer unter der Markierung (das Systemmenü steht darüber)', () => {
  assert.equal(bubbleAnchor([R(100, 200, 180, 220)], band, { forward: true, touch: true }).prefer, 'below');
  const a = bubbleAnchor(multi, band, { forward: false, touch: true });
  assert.equal(a.prefer, 'below');
  assert.equal(a.rect.bottom, 180);
});

test('Ende der Markierung unterhalb des Bandes: an der letzten sichtbaren Zeile', () => {
  const a = bubbleAnchor([R(50, 500, 900, 520), R(50, 580, 900, 600), R(50, 640, 300, 660)], band, { forward: true });
  assert.equal(a.rect.bottom, 600);
});
