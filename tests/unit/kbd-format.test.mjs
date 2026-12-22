// Tasten-Beschriftung je Plattform (public/js/kbd-format.js) und das Gate, das
// fest eingetippte Kürzel aus den Locale-Dateien heraushält.
//
// Ein Text wie «Rückgängig (Cmd/Strg+Z)» zeigt beiden Plattformen die Taste der
// jeweils anderen mit an und driftete in vier Schreibweisen auseinander
// («Strg/⌘+B», «⌘K / Strg+K», «Umschalt+Cmd/Ctrl+Z»). Kürzel im Text stehen
// deshalb als `{kbd:mod+Z}`; tRaw/t lösen den Platzhalter je Plattform auf.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { applyKbd, detectMac, formatCombo, keyLabel, parseCombo } from '../../public/js/kbd-format.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const LOCALES = ['de', 'en'].map((loc) => [
  loc, JSON.parse(fs.readFileSync(path.join(ROOT, 'public/js/i18n', `${loc}.json`), 'utf8')),
]);
const DE = Object.fromEntries(LOCALES)['de'];
const tr = (k) => DE[k] ?? k;

test('parseCombo: Modifier in beliebiger Reihenfolge, Key darf fehlen', () => {
  assert.deepEqual(parseCombo('mod+shift+Z'), { mod: true, shift: true, key: 'Z' });
  assert.deepEqual(parseCombo('Shift+Mod+z'), { mod: true, shift: true, key: 'z' });
  assert.deepEqual(parseCombo('mod'), { mod: true });
  assert.deepEqual(parseCombo('alt+shift+↑'), { alt: true, shift: true, key: '↑' });
});

test('formatCombo: Mac-Glyphen ⌃⌥⇧⌘, sonst Namen mit +', () => {
  assert.equal(formatCombo(parseCombo('mod+shift+Z'), true, tr), '⇧⌘Z');
  assert.equal(formatCombo(parseCombo('mod+shift+Z'), false, tr), 'Strg+Shift+Z');
  assert.equal(formatCombo(parseCombo('alt+shift+↑'), true, tr), '⌥⇧↑');
  assert.equal(formatCombo(parseCombo('alt+shift+↑'), false, tr), 'Alt+Shift+↑');
  // Benannte Taste: übersetzt, auf dem Mac mit Leerzeichen abgesetzt.
  assert.equal(formatCombo(parseCombo('shift+enter'), true, tr), '⇧ Enter');
  assert.equal(formatCombo(parseCombo('mod+shift+space'), false, tr), 'Strg+Shift+Leertaste');
  // Nur Modifier («⌘-Klick»).
  assert.equal(formatCombo(parseCombo('mod'), true, tr), '⌘');
  assert.equal(formatCombo(parseCombo('mod'), false, tr), 'Strg');
  // ctrl bleibt Control, auch auf dem Mac.
  assert.equal(formatCombo(parseCombo('ctrl+enter'), true, tr), '⌃ Enter');
});

test('applyKbd ersetzt jeden Platzhalter und lässt {name} stehen', () => {
  const msg = '«{name}» gelöscht. Rückgängig mit {kbd:mod+Z}, wiederholen mit {kbd:mod+shift+Z}.';
  assert.equal(applyKbd(msg, true, tr), '«{name}» gelöscht. Rückgängig mit ⌘Z, wiederholen mit ⇧⌘Z.');
  assert.equal(applyKbd(msg, false, tr), '«{name}» gelöscht. Rückgängig mit Strg+Z, wiederholen mit Strg+Shift+Z.');
  assert.equal(applyKbd('ohne Kürzel', true, tr), 'ohne Kürzel');
});

test('keyLabel: Einzeltasten je Plattform, Einfg fehlt auf dem Mac', () => {
  assert.equal(keyLabel('cmdCtrl', true, tr), '⌘');
  assert.equal(keyLabel('cmdCtrl', false, tr), 'Strg');
  assert.equal(keyLabel('alt', true, tr), '⌥');
  assert.equal(keyLabel('ins', true, tr), null);
  assert.equal(keyLabel('home', true, tr), DE['shortcuts.keyMac.home']);
});

test('detectMac: macOS und iPad ja, Windows/Linux nein', () => {
  assert.equal(detectMac({ platform: 'MacIntel', userAgent: '' }), true);
  assert.equal(detectMac({ platform: 'iPad', userAgent: '' }), true);
  assert.equal(detectMac({ platform: 'Win32', userAgent: 'Windows NT 10.0' }), false);
  assert.equal(detectMac({ platform: 'Linux x86_64', userAgent: 'X11; Linux' }), false);
  assert.equal(detectMac(null), false);
});

// ── Gate: Locale-Texte ────────────────────────────────────────────────────
// Ausgenommen: die Tastennamen selbst (shortcuts.key.*, shortcuts.keyMac.*).
const HARDCODED = /[⌘⌥⇧⌃]|\b(?:Strg|Ctrl|Cmd|Alt|Shift|Umschalt|Option)\s*\+|\b(?:Strg|Ctrl|Cmd)-/;

test('Locale-Texte nennen Tastenkürzel nur als {kbd:…}', () => {
  const bad = [];
  for (const [loc, msgs] of LOCALES) {
    for (const [k, v] of Object.entries(msgs)) {
      if (/^shortcuts\.key(Mac)?\./.test(k) || typeof v !== 'string') continue;
      if (HARDCODED.test(v.replace(/\{kbd:[^}]+\}/g, ''))) bad.push(`${loc} ${k}: ${v}`);
    }
  }
  assert.deepEqual(bad, [], 'Kürzel von Hand im Text — als {kbd:mod+Z} o. ä. schreiben (public/js/kbd-format.js).');
});

test('{kbd:…}-Platzhalter: gleiche Kürzel in de und en, nur bekannte Tokens', () => {
  const [[, de], [, en]] = LOCALES;
  const combos = (v) => [...String(v).matchAll(/\{kbd:([^}]+)\}/g)].map((m) => m[1]).sort();
  const known = new Set(['mod', 'ctrl', 'alt', 'shift']);
  for (const [k, v] of Object.entries(de)) {
    const c = combos(v);
    if (!c.length) continue;
    assert.deepEqual(combos(en[k]), c, `${k}: de und en nennen verschiedene Kürzel.`);
    for (const combo of c) {
      for (const tok of combo.split('+')) {
        const ok = known.has(tok.toLowerCase()) || tok.length === 1 || tok !== tok.toLowerCase()
          || de[`shortcuts.key.${tok}`] !== undefined || ['up', 'down', 'left', 'right'].includes(tok);
        assert.ok(ok, `${k}: unbekanntes Token «${tok}» in {kbd:${combo}}.`);
      }
    }
  }
});

test('formatCombo short: knapper Tastenname aus shortcuts.keyShort.*, sonst der volle', () => {
  const spec = parseCombo('mod+shift+semicolon');
  assert.equal(formatCombo(spec, true, tr, { short: true }), '⇧⌘Ö');
  assert.equal(formatCombo(spec, false, tr, { short: true }), 'Strg+Shift+Ö');
  // Ohne `short` der volle Name; ohne Kurzform fällt `short` auf ihn zurück.
  assert.equal(formatCombo(spec, true, tr), '⇧⌘ ' + DE['shortcuts.key.semicolon']);
  assert.equal(formatCombo(parseCombo('mod+enter'), false, tr, { short: true }), formatCombo(parseCombo('mod+enter'), false, tr));
});
