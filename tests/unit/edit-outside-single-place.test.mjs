// Klick neben ein Inline-Edit: eine Stelle entscheidet, was «daneben» ist
// (row-click.js#handleEditOutside, Magic `$editOutside`). Rechtschreib-Popover,
// Picker, Menü, Dialog und Tooltip hängen ausserhalb des Formulars und gehören
// trotzdem dazu — wer selbst prüft oder die Prüfung vergisst, schliesst dem User
// das Formular mitten in der Korrektur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JS_DIR, htmlFiles, lineOf, rel, walk } from './_helpers/scan.mjs';
import { handleEditOutside } from '../../public/js/row-click.js';

test('jedes @click.outside, das speichert, läuft über $editOutside', () => {
  const bad = [];
  let seen = 0;
  for (const file of htmlFiles()) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/@click\.outside="([^"]*)"/g)) {
      if (m[1].startsWith('$editOutside($event, ')) { seen++; continue; }
      if (/commit|save|[oO]utside\(/.test(m[1])) bad.push(`${rel(file)}:${lineOf(src, m.index)}  ${m[1]}`);
    }
  }
  assert.deepEqual(bad, [], 'statt dessen: @click.outside="$editOutside($event, () => …)"');
  assert.ok(seen >= 13, `Scan findet nur ${seen} Formulare`);
});

test('kein Modul führt eine eigene Liste schwebender Ebenen für den Klick daneben', () => {
  const own = join(JS_DIR, 'row-click.js');
  const bad = walk(JS_DIR, '.js').filter((f) => f !== own
    && /closest\?*\.?\(\s*'[^']*\.picker-popover[^']*\.context-menu|closest\?*\.?\(\s*'[^']*\.context-menu[^']*\.picker-popover/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad.map(rel), []);
});

test('Klick in eine schwebende Ebene speichert nicht, daneben schon', () => {
  const click = (hit) => ({ target: { isConnected: true, closest: (sel) => (sel.split(', ').includes(hit) ? {} : null) } });
  const run = (hit) => { let n = 0; handleEditOutside(click(hit), () => { n++; }); return n; };
  for (const layer of ['.lt-popover', '.lt-badge', '.picker-popover', '.context-menu', '.tip-layer', 'dialog']) {
    assert.equal(run(layer), 0, layer);
  }
  assert.equal(run('.card'), 1);
});
