// Geschlossene Combobox (public/js/combobox.js): der Trigger zeigt nur das Label
// des gewählten Werts. Er darf dafür nicht jede Option durch den reaktiven Proxy
// lesen — bei Zielen über alle Abschnitte eines Buchs kostete das je Feld
// Zehntelsekunden, bevor jemand die Liste öffnet.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let reads = 0;
const RAW = new WeakMap();
const reactive = (arr) => {
  const p = new Proxy(arr, { get(t, k, r) { if (typeof k === 'string' && /^\d+$/.test(k)) reads++; return Reflect.get(t, k, r); } });
  RAW.set(p, arr);
  return p;
};
const factories = {};
globalThis.window = { Alpine: { raw: (v) => RAW.get(v) ?? v, data: (n, f) => { factories[n] = f; }, store: () => ({}) }, __app: { t: (k) => k } };
const { comboboxData } = await import('../../public/js/combobox.js');
const { registerEntityPicker } = await import('../../public/js/cards/entity-picker.js');
registerEntityPicker();

const opts = (n) => Array.from({ length: n }, (_, i) => ({ value: i + 1, label: 'O' + (i + 1) }));

test('selectedLabel/ariaName lesen keine Option reaktiv', () => {
  const cb = comboboxData({ placeholder: 'wählen', emptyLabel: 'Alle' });
  cb.options = reactive(opts(500));
  reads = 0;
  assert.equal(cb.selectedLabel, 'Alle');
  assert.equal(cb.ariaName, 'Alle');
  cb.value = '500';
  assert.equal(cb.selectedLabel, 'O500');
  assert.equal(reads, 0);
});

test('Label bleibt richtig: neue Optionen, unbekannter Wert, ohne Leer-Label', () => {
  const cb = comboboxData({ emptyLabel: 'Alle' });
  cb.options = [{ value: 3, label: 'alt' }];
  cb.value = 3;
  assert.equal(cb.selectedLabel, 'alt');
  cb.options = [{ value: 3, label: 'neu' }];
  assert.equal(cb.selectedLabel, 'neu');
  cb.value = 99;
  assert.equal(cb.selectedLabel, 'Alle');
  const ohne = comboboxData({});
  ohne.options = [{ value: '', label: 'Eigene leere Option' }];
  assert.equal(ohne.selectedLabel, 'Eigene leere Option');
  ohne.value = 99;
  assert.equal(ohne.selectedLabel, '');
});

test('entityPicker: Optionen einmal gebaut, Memo schreibt nicht in die Komponente', () => {
  const list = opts(3).map((o) => ({ id: o.value, label: o.label }));
  const map = { page: list };
  const raw = factories.entityPicker({ entity: 'target', items: () => map, kind: () => 'page' });
  const written = [];
  const picker = new Proxy(raw, { set(t, k, v, r) { written.push(k); return Reflect.set(t, k, v, r); } });
  const first = picker.options;
  assert.equal(picker.options, first);
  assert.deepEqual(first.map((o) => o.value), ['1', '2', '3']);
  assert.deepEqual(written, []);
  map.page = [...list].slice(1);
  assert.deepEqual(picker.options.map((o) => o.value), ['2', '3']);
});
