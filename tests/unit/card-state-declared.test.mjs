// Jede Karte deklariert ihren State (docs/state-modell.md).
//
// `this` ist in Alpine die Summe aller Scopes bis zum Root. Weist eine Karte
// `this.x` zu, ohne `x` zu deklarieren, landet das Feld am ROOT: es gilt dann für
// alle Karten zugleich, überlebt deren Reset und ist im Template nicht sicher
// reaktiv. Der Test baut jede Karte auf und vergleicht die Zuweisungen ihrer
// Methoden mit ihren Feldern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';

const ROOT = new URL('../../public/js/', import.meta.url);
const { document } = parseHTML('<!doctype html><html><body></body></html>');
const store = new Proxy({}, { get: (_, k) => (k === 'toJSON' ? undefined : null) });
const factories = new Map();
const Alpine = {
  data: (name, f) => factories.set(name, f),
  store: () => store, directive() {}, magic() {}, bind() {}, plugin() {}, effect() {}, reactive: (x) => x, raw: (x) => x,
};
const ls = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
const win = Object.assign(new EventTarget(), {
  Alpine, document, localStorage: ls, sessionStorage: ls, innerWidth: 1200, innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener() {} }), location: { hash: '', pathname: '/', search: '' },
  __app: new Proxy({}, { get: (_, k) => (k === 't' ? (x) => x : undefined) }),
});
def('window', win); def('Alpine', Alpine); def('document', document); def('localStorage', ls); def('sessionStorage', ls);
def('location', win.location); def('matchMedia', win.matchMedia);

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
  });
}
const withCards = files(ROOT.pathname).filter((p) => /Alpine\.data\(/.test(readFileSync(p, 'utf8')) && !/\/vendor\/|\/js\/app\.js$/.test(p));
for (const p of withCards) {
  const mod = await import(p);
  for (const [name, fn] of Object.entries(mod)) if (/^register/.test(name) && typeof fn === 'function') { try { fn(Alpine); } catch { /* braucht die echte App */ } }
}

// Absichtlich am Root: [Karte, Feld] → Grund.
const ROOT_WRITES = {
  // `this` ist dort der Wheel-Handler von Leaflet, nicht die Karte.
  orteCard: { _lastMousePos: true },
};
// Karten, deren Factory ein gültiges Argument braucht.
const ARGS = { catalogFilter: ['figur'], entityPicker: [{ entity: 'figur' }] };

const WRITE = /\bthis\.([A-Za-z_$][\w$]*)\s*(?:=(?![=>])|\+\+|--|[-+*/|&?]{1,2}=)/g;

test('Karten gefunden', () => { assert.ok(factories.size > 60, `nur ${factories.size}`); });

for (const [name, factory] of factories) {
  test(`${name}: jedes zugewiesene Feld ist deklariert`, () => {
    let card;
    try { card = factory(...(ARGS[name] || [{}])); } catch (e) { assert.fail(`${name} lässt sich nicht aufbauen: ${e.message}`); }
    const desc = Object.getOwnPropertyDescriptors(card);
    const missing = new Map();
    for (const [method, d] of Object.entries(desc)) {
      for (const fn of [d.value, d.get, d.set]) {
        if (typeof fn !== 'function') continue;
        for (const m of fn.toString().replace(/\/\/.*$/gm, '').matchAll(WRITE)) {
          if (!(m[1] in desc) && !(ROOT_WRITES[name] || {})[m[1]]) missing.set(m[1], method);
        }
      }
    }
    assert.deepEqual([...missing].map(([f, m]) => `${f} (${m})`), []);
  });
}
