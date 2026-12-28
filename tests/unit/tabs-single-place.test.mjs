// Gate für Tab-Reihen (DESIGN.md «Tabs / Modus-Toggle»). Geprueft wird:
//   1. Jede `.tabs`-Reihe hängt an `x-tab-row` oder am `tablist`-Spread von
//      `tabs()` — nur dort kommen ARIA, Tastatur und Mitscrollen her.
//   2. Jede Reihe hat einen Namen (`aria-label`/`aria-labelledby`).
//   3. Kein handverdrahteter Zustand am Knopf: kein `tabs-btn--active`, kein
//      `role="tab"`/`role="tablist"` im Markup.
//   4. Jeder `.tabs-btn` trägt seinen Schlüssel (`data-tab` bzw. `tabBtn()`).
//   5. Rechenkern von tab-row.js: Pfeil-/Home-/End-Ziel, Mitscrollen, Alt+Pfeil.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { nextTabIndex, revealScrollLeft } from '../../public/js/tab-row.js';
import { hasCommandModifier } from '../../public/js/utils/keys.js';
import { segToggleData } from '../../public/js/seg-toggle.js';

const PUBLIC = new URL('../../public/', import.meta.url).pathname;
const files = ['index.html', ...readdirSync(PUBLIC + 'partials').filter((f) => f.endsWith('.html')).map((f) => 'partials/' + f)];

// Öffnende Tags; Attributwerte dürfen `>` enthalten (Pfeilfunktionen).
export function violations(src) {
  const html = src.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const bad = [];
  let rows = 0;
  for (const m of html.matchAll(/<[a-z][\w-]*(?:"[^"]*"|'[^']*'|[^>"'])*>/g)) {
    const tag = m[0];
    const at = html.slice(0, m.index).split('\n').length;
    const cls = (/\sclass="([^"]*)"/.exec(tag)?.[1] || '').split(/\s+/);
    if (cls.includes('tabs')) {
      rows++;
      if (!/\sx-tab-row(\.filter)?=|\sx-bind="tablist"/.test(tag)) bad.push(`${at}: Reihe ohne x-tab-row / tablist`);
      if (!/\s:?aria-label(ledby)?=/.test(tag)) bad.push(`${at}: Reihe ohne Namen`);
    }
    if (cls.includes('tabs-btn') && !/\s:?data-tab=|\sx-bind="tabBtn\(/.test(tag)) bad.push(`${at}: .tabs-btn ohne data-tab`);
    if (/tabs-btn--active|\srole="(tab|tablist)"/.test(tag)) bad.push(`${at}: Zustand/Rolle von Hand`);
  }
  return { bad, rows };
}

test('jede .tabs-Reihe läuft über x-tab-row und hat einen Namen', () => {
  const bad = []; let rows = 0;
  for (const f of files) {
    const v = violations(readFileSync(PUBLIC + f, 'utf8'));
    rows += v.rows;
    bad.push(...v.bad.map((b) => `${f}:${b}`));
  }
  assert.ok(rows > 30, `nur ${rows} Reihen gefunden — Muster prüfen`);
  assert.deepEqual(bad, [], 'DESIGN.md «Tabs / Modus-Toggle»:\n' + bad.join('\n'));
});

test('Gate erkennt handverdrahtete Reihen', () => {
  assert.equal(violations('<div class="tabs"><button class="tabs-btn" @click="a => b"></button></div>').bad.length, 3);
  assert.equal(violations('<div class="tabs" role="tablist" aria-label="x" x-tab-row="{}"></div>').bad.length, 1);
  assert.equal(violations('<div class="tabs" :aria-label="x" x-tab-row.filter="{ set: v => a = v }"><button class="tabs-btn" data-tab=""></button></div>').bad.length, 0);
});

test('Pfeile laufen um, Home/End an den Rand, ohne aktiven Reiter zum ersten', () => {
  assert.equal(nextTabIndex('ArrowRight', 2, 3), 0);
  assert.equal(nextTabIndex('ArrowUp', 0, 3), 2);
  assert.equal(nextTabIndex('Home', 2, 3), 0);
  assert.equal(nextTabIndex('End', 0, 3), 2);
  assert.equal(nextTabIndex('ArrowLeft', -1, 3), 0);
});

test('Mitscrollen: nur wenn der Reiter nicht ganz zu sehen ist', () => {
  const at = (left, right) => revealScrollLeft({ scrollLeft: 100, width: 300, left, right });
  assert.equal(at(10, 90), 100);
  assert.ok(at(280, 360) >= 160);
  assert.ok(at(-50, 30) <= 50);
  assert.equal(revealScrollLeft({ scrollLeft: 5, width: 300, left: -5, right: 40 }), 0);
});

test('Alt/Ctrl/Cmd+Pfeil bleibt dem Browser, auch im segToggle', () => {
  assert.equal(hasCommandModifier({ altKey: true }), true);
  assert.equal(hasCommandModifier({ shiftKey: true }), false);
  const s = segToggleData({ value: 'a' });
  Object.assign(s, { $dispatch() {}, $nextTick() {}, options: [{ value: 'a' }, { value: 'b' }] });
  let prevented = false;
  s._move({ altKey: true, preventDefault() { prevented = true; } }, 1);
  assert.equal(s.value, 'a');
  assert.equal(prevented, false);
});
