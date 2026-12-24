// Popup-Position am sichtbaren Band (editor/shared/popup-position.js): die
// Mobile-Tastatur schrumpft den visualViewport, innerHeight bleibt gleich.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { popupPositionInBand } from '../../public/js/editor/shared/popup-position.js';

const rect = (top, left = 100, h = 20, w = 40) => ({ top, bottom: top + h, left, right: left + w, width: w, height: h });
const desktop = { top: 0, left: 0, width: 1200, height: 800 };

test('Platz unten: unter dem Anker, max-height = Platz bis zum Bandende', () => {
  const p = popupPositionInBand(rect(100), { w: 300, h: 200 }, desktop, { gap: 4, padding: 8 });
  assert.equal(p.y, 124);
  assert.equal(p.placeBelow, true);
  assert.equal(p.maxHeight, 800 - 124 - 8);
});

test('Tastatur offen: Band endet über der Tastatur, Popup klappt nach oben', () => {
  const band = { top: 0, left: 0, width: 400, height: 350 };   // innerHeight wäre 800
  const p = popupPositionInBand(rect(300, 20), { w: 380, h: 200 }, band, { gap: 4, padding: 8 });
  assert.equal(p.placeBelow, false);
  assert.equal(p.y, 300 - 200 - 4);
  assert.equal(p.maxHeight, 300 - 4 - 8);
});

test('Weder oben noch unten genug Platz: die grössere Seite, Höhe gedeckelt', () => {
  const band = { top: 0, left: 0, width: 400, height: 300 };
  const p = popupPositionInBand(rect(100, 20), { w: 380, h: 400 }, band, { gap: 4, padding: 8 });
  assert.equal(p.placeBelow, true);
  assert.equal(p.y, 124);
  assert.equal(p.maxHeight, 300 - 124 - 8);
});

test('Verschobenes Band (iOS scrollt den visualViewport): Koordinaten im Band', () => {
  const band = { top: 200, left: 0, width: 400, height: 300 };
  const p = popupPositionInBand(rect(250, 20), { w: 380, h: 100 }, band, { gap: 4, padding: 8 });
  assert.equal(p.y, 274);
  assert.equal(p.maxHeight, 200 + 300 - 274 - 8);
});

test('Horizontal ans Band geklemmt', () => {
  const p = popupPositionInBand(rect(100, 1100), { w: 300, h: 100 }, desktop, { gap: 4, padding: 8 });
  assert.equal(p.x, 1200 - 300 - 8);
  const q = popupPositionInBand(rect(100, -50), { w: 300, h: 100 }, desktop, { gap: 4, padding: 8 });
  assert.equal(q.x, 8);
});
