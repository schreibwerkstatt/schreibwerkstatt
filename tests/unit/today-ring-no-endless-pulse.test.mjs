// Heute-Ring (Header + Buchübersicht) darf nicht endlos pulsieren.
// Eine `stroke-opacity`-Animation läuft nicht auf dem Compositor: jeder Frame
// zeichnet das ganze Dokument neu, im Notebook-Editor samt offenem Abschnitt.
// Gemessen (2026-12-14, 400-Absatz-Abschnitt): Tipp-Latenz im Median 12 → 4 ms,
// 17 → 2 Frames je Taste, als der Dauerpuls wegfiel. Erlaubt ist ein
// begrenzter Puls beim Erreichen des Ziels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const FILES = ['public/css/book/header-actions.css', 'public/css/book-overview/stats.css'];

test('Heute-Ring: keine endlose Animation', () => {
  for (const f of FILES) {
    const css = fs.readFileSync(f, 'utf8');
    const rules = css.match(/[^{}]*today-ring[^{}]*\{[^}]*\}/g) || [];
    assert.ok(rules.length > 0, `${f}: keine Heute-Ring-Regeln gefunden`);
    for (const r of rules) {
      assert.doesNotMatch(r, /animation[^;]*\binfinite\b/, `${f}: endlose Animation am Heute-Ring:\n${r.trim()}`);
      assert.doesNotMatch(r, /animation-iteration-count\s*:\s*infinite/, `${f}: endlose Animation am Heute-Ring:\n${r.trim()}`);
    }
  }
});
