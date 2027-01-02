// Sprung-Scroll: «Bewegung reduzieren» gilt auch für JS-Scrolls, und ein zweites
// Aufleuchten wird nicht vom Timer des ersten abgeschnitten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, rel, walk } from './_helpers/scan.mjs';
import { flashRow } from '../../public/js/utils/scroll-when-ready.js';
import { scrollMotion } from '../../public/js/utils/glide.js';

test('scrollMotion folgt «Bewegung reduzieren»', (t) => {
  const orig = globalThis.window;
  t.after(() => { globalThis.window = orig; });
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  assert.equal(scrollMotion(), 'instant');
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  assert.equal(scrollMotion(), 'smooth');
});

test('flashRow: zweites Aufleuchten startet die volle Dauer neu', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cls = new Set();
  const el = { offsetWidth: 1, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) } };
  flashRow(el, 'x');
  t.mock.timers.tick(1000);
  flashRow(el, 'x');
  t.mock.timers.tick(1000);
  assert.ok(cls.has('x'));
  t.mock.timers.tick(600);
  assert.ok(!cls.has('x'));
});

// Ein ausgeschriebenes 'smooth' übergeht das CSS-`scroll-behavior` und damit
// «Bewegung reduzieren»; die Einstellung selbst liest nur utils/glide.js.
test('Weiches Scrollen und «Bewegung reduzieren» nur über utils/glide.js', () => {
  const RAW = /behavior\s*[:=]\s*'smooth'|matchMedia\??\.?\([^)]*prefers-reduced-motion/;
  const files = walk(JS_DIR, '.js').filter((f) => !/[\\/]vendor[\\/]/.test(f) && !f.endsWith('utils/glide.js'));
  assert.ok(files.length > 300, 'Scan findet zu wenige Dateien');
  assert.deepEqual(files.filter((f) => RAW.test(readFileSync(f, 'utf8'))).map((f) => rel(f)), []);
});
