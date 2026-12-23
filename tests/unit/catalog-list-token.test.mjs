// $watch auf eine Katalog-Liste (Alpine.store('catalog').figuren …): Alpine 3.17.6
// stringifiziert den Getter-Wert im Effekt (liest also jede Figur reaktiv mit) und
// klont den alten Wert per JSON.parse(JSON.stringify). Bei einigen hundert Figuren
// kostet jeder Lauf spürbar Main-Thread — obwohl die Watcher nur auf eine NEUE
// Liste reagieren wollen (Loader weisen neu zu, nie in place).
// Darum beobachten sie `catalogListToken(key)`: eine Zahl je Array-Identität, deren
// Lesen nur die Store-Eigenschaft berührt, kein Element.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');

// Alpine-Stub: Store als Proxy, der Element-Lesezugriffe zählt; Alpine.raw packt aus.
let elementReads = 0;
const RAW = new WeakMap();
const watched = (arr) => {
  const p = new Proxy(arr, { get(t, k, r) { if (typeof k === 'string' && /^\d+$/.test(k)) elementReads++; return Reflect.get(t, k, r); } });
  RAW.set(p, arr);
  return p;
};
const store = { figuren: watched([{ id: 'a' }, { id: 'b' }]), orte: watched([]) };
globalThis.window = { Alpine: { store: () => store, raw: (v) => RAW.get(v) ?? v } };

const { catalogListToken } = await import('../../public/js/cards/catalog-store.js');

test('catalogListToken: gleiche Liste, gleiche Zahl; neue Liste, neue Zahl; kein Element gelesen', () => {
  elementReads = 0;
  const t1 = catalogListToken('figuren');
  assert.equal(typeof t1, 'number');
  assert.equal(catalogListToken('figuren'), t1);
  store.figuren = watched([{ id: 'a' }, { id: 'b' }]);
  const t2 = catalogListToken('figuren');
  assert.notEqual(t2, t1);
  assert.notEqual(catalogListToken('orte'), t2);
  assert.equal(elementReads, 0);
});

// Gate: kein $watch-Getter in den Karten gibt eine Katalog-Liste selbst zurück
// (auch nicht in einem Array) — dafür gibt es catalogListToken.
test('kein $watch auf eine ganze Katalog-Liste', () => {
  const list = String.raw`(?:Alpine\.store\('catalog'\)|this\.\$store\.catalog|\$store\.catalog)\.(?:figuren|orte|songs|szenen|globalZeitstrahl)`;
  const re = new RegExp(String.raw`\$watch\(\s*\(\)\s*=>\s*\[?[^;]*?` + list + String.raw`\s*[,\]]`);
  const dir = join(ROOT, 'public/js/cards');
  const hits = [];
  for (const name of readdirSync(dir).filter(n => n.endsWith('.js'))) {
    readFileSync(join(dir, name), 'utf8').split('\n').forEach((line, i) => {
      if (re.test(line)) hits.push(`${name}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});
