// Spaltengriff (public/js/column-resize.js): jedes Ende eines Ziehens räumt auf, auch
// ein vom System abgebrochenes (`pointercancel`: Geste des Betriebssystems, Stift weg).
import test from 'node:test';
import assert from 'node:assert/strict';

const classList = () => { const s = new Set(); return { add: (...c) => c.forEach(x => s.add(x)), remove: (...c) => c.forEach(x => s.delete(x)), has: (c) => s.has(c) }; };
globalThis.window = new EventTarget();
globalThis.document = { body: { classList: classList() } };
const observers = [];
globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe(el) { this.el = el; } };
const { bindColumnResize, liveColumn } = await import('../../public/js/column-resize.js');

const ev = (type, props) => Object.assign(new Event(type, { cancelable: true }), props);
function makeHandle() {
  const el = Object.assign(new EventTarget(), { dataset: { tip: 'Breite ziehen' }, classList: classList(), attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const seen = { width: 300, persisted: 0, reset: 0 };
  bindColumnResize(el, { min: 100, max: 900, measure: () => seen.width, apply: (w) => { seen.width = w; }, persist: () => { seen.persisted++; }, cancel: () => { seen.width = 300; }, reset() { seen.reset++; seen.width = 280; } });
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

test('Esc bricht das Ziehen ab: alte Breite, nichts gespeichert, und niemand sonst bekommt die Taste', () => {
  const { el, seen } = makeHandle();
  el.dispatchEvent(ev('pointerdown', { button: 0, clientX: 10 }));
  window.dispatchEvent(ev('pointermove', { clientX: 60 }));
  let others = 0;
  const other = () => { others++; };
  window.addEventListener('keydown', other);
  const esc = ev('keydown', { key: 'Escape' });
  window.dispatchEvent(esc);
  assert.deepEqual([seen.width, seen.persisted, others, esc.defaultPrevented], [300, 0, 0, true]);
  assert.equal(document.body.classList.has('col-resizing'), false);
  window.dispatchEvent(ev('pointermove', { clientX: 200 }));
  window.dispatchEvent(ev('pointerup', {}));
  assert.deepEqual([seen.width, seen.persisted], [300, 0], 'Loslassen übernimmt nichts mehr');
  window.dispatchEvent(ev('keydown', { key: 'Escape' }));
  assert.equal(others, 1, 'danach gehört Esc wieder den anderen');
  window.removeEventListener('keydown', other);
});

test('ein zweiter Finger auf dem Griff nimmt den Tooltip nicht weg', () => {
  const { el } = makeHandle();
  el.dispatchEvent(ev('pointerdown', { button: 0, clientX: 10 }));
  el.dispatchEvent(ev('pointerdown', { button: 0, clientX: 12 }));
  window.dispatchEvent(ev('pointerup', {}));
  assert.equal(el.dataset.tip, 'Breite ziehen');
});

test('aria-valuenow stimmt, sobald der Griff erscheint, nicht erst nach einem Tastendruck', () => {
  const { el, seen } = makeHandle();
  const ro = observers.find(o => o.el === el);
  const box = (height) => ro.fn([{ contentRect: { width: 8, height } }]);
  seen.width = 0; box(0);
  seen.width = 450; box(600);
  assert.equal(el.attrs['aria-valuenow'], '450');
});

test('Entf und Rücktaste setzen zurück wie der Doppelklick', () => {
  for (const key of ['Delete', 'Backspace']) {
    const { el, seen } = makeHandle();
    const e = ev('keydown', { key });
    el.dispatchEvent(e);
    assert.equal(seen.reset, 1, key);
    assert.ok(e.defaultPrevented);
    assert.equal(el.attrs['aria-valuenow'], '280');
  }
});

test('während des Ziehens wird nicht gemessen (erzwungenes Layout je Bewegung ruckelt)', () => {
  const el = Object.assign(new EventTarget(), { dataset: {}, classList: classList(), setAttribute() {} });
  let measured = 0; let scaled = 0; const shown = [];
  bindColumnResize(el, { min: 100, max: 900, measure: () => { measured++; return 300; }, scale: () => { scaled++; return 1; }, apply: (w) => shown.push(w), persist() {}, reset() {} });
  el.dispatchEvent(ev('pointerdown', { button: 0, clientX: 0 }));
  measured = 0; scaled = 0;
  for (const clientX of [10, 20, 30]) window.dispatchEvent(ev('pointermove', { clientX }));
  assert.deepEqual(shown, [310, 320, 330]);
  assert.deepEqual([measured, scaled], [0, 0]);
  window.dispatchEvent(ev('pointerup', {}));
});

test('liveColumn: schreibt nur an die Ziele, blosser Klick übernimmt nichts, clear räumt auf', () => {
  const props = new Map();
  const target = { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } };
  const live = liveColumn(() => [target]);
  assert.equal(live.active, false);
  live.set('400px');
  assert.equal(props.get('--col-live'), '400px');
  assert.equal(live.active, true);
  live.clear();
  assert.equal(props.size, 0);
  assert.equal(live.active, false);
});
