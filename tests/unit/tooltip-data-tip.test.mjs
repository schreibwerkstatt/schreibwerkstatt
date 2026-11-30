// Gate fuer Tooltips (DESIGN.md «Sofort-Tooltip (data-tip)»): Wert- und
// Erklaerungs-Tooltips laufen ueber `data-tip` (sofort, geteilter Layer), nicht
// ueber natives `title=` (~500 ms Verzoegerung). Ein `title` ist nur neben einem
// `data-tip` am selben Element erlaubt (Screenreader-Hinweis zusaetzlich).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const PARTIALS = join(ROOT, 'public/partials');
const files = [...readdirSync(PARTIALS).filter((f) => f.endsWith('.html')).map((f) => join(PARTIALS, f)),
  join(ROOT, 'public/index.html')];

test('title= nur neben data-tip', () => {
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const m of src.matchAll(/<(?!title\b)[a-z][\w-]*\b[^>]*?(?<![\w-])(?::|x-bind:)?title="[^>]*>/gs)) {
      const tag = m[0];
      if (!/(?<![\w-])(?::|x-bind:)?data-tip=/.test(tag)) bad.push(`${f.replace(ROOT, '')}: ${tag.slice(0, 100).replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(bad, [], 'Tooltip ueber natives title — `:data-tip` setzen:\n' + bad.join('\n'));
});
