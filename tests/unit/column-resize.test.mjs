// Spaltengriff (public/js/column-resize.js): jedes Ende eines Ziehens räumt auf, auch
// ein vom System abgebrochenes (`pointercancel`: Geste des Betriebssystems, Stift weg).
import test from 'node:test';
import assert from 'node:assert/strict';

const classList = () => { const s = new Set(); return { add: (...c) => c.forEach(x => s.add(x)), remove: (...c) => c.forEach(x => s.delete(x)), has: (c) => s.has(c) }; };
globalThis.window = new EventTarget();
globalThis.document = { body: { classList: classList() } };
const { bindColumnResize } = await import('../../public/js/column-resize.js');

const ev = (type, props) => Object.assign(new Event(type, { cancelable: true }), props);
function makeHandle() {
  const el = Object.assign(new EventTarget(), { dataset: { tip: 'Breite ziehen' }, classList: classList(), setAttribute() {} });
  const seen = { width: 300, persisted: 0 };
  bindColumnResize(el, { min: 100, max: 900, measure: () => seen.width, apply: (w) => { seen.width = w; }, persist: () => { seen.persisted++; }, reset() {} });
  return { el, seen };
}

for (const end of ['pointerup', 'pointercancel']) {
  test(`${end} beendet das Ziehen`, () => {
    const { el, seen } = makeHandle();
    el.dispatchEvent(ev('pointerdown', { button: 0, clientX: 10 }));
    assert.equal(el.dataset.tip, undefined, 'kein Tooltip während des Ziehens');
    window.dispatchEvent(ev('pointermove', { clientX: 60 }));
    window.dispatchEvent(ev(end, {}));
    assert.equal(el.dataset.tip, 'Breite ziehen');
    assert.equal(document.body.classList.has('col-resizing'), false);
    assert.equal(seen.persisted, 1);
    window.dispatchEvent(ev('pointermove', { clientX: 200 }));
    assert.equal(seen.width, 350, 'danach folgt die Spalte dem Zeiger nicht mehr');
  });
}

test('ein zweiter Finger auf dem Griff nimmt den Tooltip nicht weg', () => {
  const { el } = makeHandle();
  el.dispatchEvent(ev('pointerdown', { button: 0, clientX: 10 }));
  el.dispatchEvent(ev('pointerdown', { button: 0, clientX: 12 }));
  window.dispatchEvent(ev('pointerup', {}));
  assert.equal(el.dataset.tip, 'Breite ziehen');
});
