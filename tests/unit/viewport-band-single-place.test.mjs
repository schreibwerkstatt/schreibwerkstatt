// Sichtbare Breite für Popover nur aus public/js/viewport-band.js: der Streifen
// von `scrollbar-gutter: stable` gehört nicht dazu, `innerWidth` zählt ihn mit.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { layoutWidth, visibleBand } from '../../public/js/viewport-band.js';
import { computePopoverPos } from '../../public/js/popover-anchor.js';

const saved = { window: globalThis.window, document: globalThis.document };
afterEach(() => { Object.assign(globalThis, saved); });

function env({ inner = 1000, html = 985, vv = null }) {
  globalThis.window = { innerWidth: inner, innerHeight: 600, visualViewport: vv };
  globalThis.document = { documentElement: { getBoundingClientRect: () => ({ width: html }) } };
}

test('reservierter Scrollbalken-Streifen zählt nicht zur Breite', () => {
  env({ vv: { offsetTop: 0, offsetLeft: 0, width: 1000, height: 600 } });
  assert.equal(layoutWidth(), 985);
  assert.equal(visibleBand().width, 985);
  const pos = computePopoverPos({ top: 10, bottom: 30, left: 960, right: 985 }, 200, 100, { align: 'start' });
  assert.equal(pos.left, 985 - 200 - 8);
});

test('eingezoomt oder verschoben: der schmalere visualViewport gilt', () => {
  env({ html: 1000, vv: { offsetTop: 50, offsetLeft: 100, width: 400, height: 300 } });
  assert.deepEqual(visibleBand(), { top: 50, left: 100, width: 400, height: 300 });
});

test('ohne messbares <html> gilt innerWidth', () => {
  env({ html: 0 });
  assert.equal(layoutWidth(), 1000);
});

test('kein Modul klemmt selbst gegen innerWidth oder visualViewport.width', () => {
  const root = fileURLToPath(new URL('../../public/js/', import.meta.url));
  const offenders = readdirSync(root, { recursive: true })
    .filter((f) => f.endsWith('.js') && f !== 'viewport-band.js')
    .filter((f) => {
      const code = readFileSync(root + f, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
      return /innerWidth\s*-|=\s*window\.innerWidth\s*;[\s\S]{0,600}?\bvw\s*-|(\bvv|visualViewport)\??\.width/.test(code);
    });
  assert.deepEqual(offenders, []);
});
