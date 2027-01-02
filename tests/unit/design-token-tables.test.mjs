// Drift-Gate: was die Design-Doku ueber Tokens sagt, stimmt mit dem CSS ueberein.
//
// WARUM: DESIGN.md und docs/design/ sind der Katalog, nach dem neue UI gebaut wird.
// Ein umbenanntes Token oder ein alter Wert dort fuehrt zu `var(--gibt-es-nicht)`
// oder zu einer Groesse, die es nicht gibt.
//
// Geprueft wird: jedes genannte Design-Token existiert, und ein Wert in Klammern
// dahinter (`--space-md` (12px)) ist der aus tokens/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JS_DIR, REPO_ROOT, cssSources, htmlFiles, lineOf, rel, walk } from './_helpers/scan.mjs';

const defs = new Map();
for (const s of [...cssSources()].sort((a, b) => b.rel.includes('/tokens/') - a.rel.includes('/tokens/'))) {
  for (const m of s.text.matchAll(/(--[a-z][\w-]*)\s*:\s*([^;{}]+)/g)) if (!defs.has(m[1])) defs.set(m[1], m[2].trim());
}
const FAMILY = /^--(color|space|pad|card-gap|radius|shadow|font|fw|lh|tracking|opacity|z|duration|transition|border|focus|icon|ease|hatch)-/;
const DOCS = [...walk(join(REPO_ROOT, 'docs/design'), '.md'), ...['DESIGN.md', 'public/CLAUDE.md', 'public/css/CLAUDE.md'].map((f) => join(REPO_ROOT, f))];
const MENTION = /(?<![\w.-])(--[a-z][\w-]*[a-z0-9])(?![\w*-])(?:`?\s*\((\d[\d.]*(?:px|em|s|ms)?)(?=[),; ]))?/g;

test('Tokens in der Design-Doku existieren und tragen den genannten Wert', () => {
  // Im JS gesetzte Custom Properties (--dot-color …) zaehlen als vorhanden.
  const code = [...htmlFiles(), ...walk(JS_DIR, '.js')].map((f) => readFileSync(f, 'utf8')).join('\n');
  const bad = [];
  let values = 0;
  for (const f of DOCS) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(MENTION)) {
      const [, name, value] = m;
      if (!FAMILY.test(name)) continue;
      const at = `${rel(f)}:${lineOf(src, m.index)}`;
      const css = defs.get(name);
      if (css === undefined) { if (!code.includes(name)) bad.push(`${at}  ${name} gibt es nicht`); continue; }
      if (!value || css.includes('var(')) continue;
      values++;
      if (!css.split(/[\s,()]+/).includes(value)) bad.push(`${at}  ${name}: Doku ${value}, CSS ${css}`);
    }
  }
  assert.ok(values > 20, `nur ${values} Werte verglichen, Muster greift nicht`);
  assert.deepEqual(bad, [], 'Doku an tokens/ angleichen');
});
