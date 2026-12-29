// Einpassen der Figuren-Graphen unter dem Streifen von Steuerung und Kopfzeile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitView } from '../../public/js/graph-kit/viewport.js';

// Netz-Koordinate → Bildschirm bei gegebener Ansicht.
const toDom = (v, { scale, position }, boxW, boxH) => ({
  x: (v.x - position.x) * scale + boxW / 2, y: (v.y - position.y) * scale + boxH / 2,
});

test('fitView: alles liegt unterhalb von `top` und in der Fläche', () => {
  for (const range of [
    { left: 0, right: 400, top: 0, bottom: 3000 },   // Höhe begrenzt
    { left: -80, right: 6000, top: 0, bottom: 500 }, // Breite begrenzt
    { left: 0, right: 100, top: 0, bottom: 100 },    // passt ohne Skalieren
  ]) {
    const view = fitView({ range, boxW: 1000, boxH: 600, top: 70 });
    const a = toDom({ x: range.left, y: range.top }, view, 1000, 600);
    const b = toDom({ x: range.right, y: range.bottom }, view, 1000, 600);
    assert.ok(a.x >= 0 && b.x <= 1000, `x ${a.x}…${b.x}`);
    assert.ok(a.y >= 70 && b.y <= 600, `y ${a.y}…${b.y}`);
    assert.ok(view.scale <= 1);
  }
});
