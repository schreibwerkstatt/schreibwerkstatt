// Satzzeichen am Anfang eines eigenen Elements (`x-text="', ' + …"`) kleben am
// vorigen Wort: Zwischenraum im Markup (auch ein Zeilenumbruch) rendert der
// Browser als Leerzeichen VOR dem Komma. Also `…</span><span x-text="', ' + …">`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, rel, walk } from './_helpers/scan.mjs';

const PUBLIC = join(REPO_ROOT, 'public');
const LEADING = /x-text="'[,;:.)]/g;

function gaps(html) {
  const hits = [];
  for (const m of html.matchAll(LEADING)) {
    const tag = html.slice(0, m.index).search(/<[a-z][^<]*$/);
    if (/\s/.test(html[tag - 1] || '')) hits.push(html.slice(0, m.index).split('\n').length);
  }
  return hits;
}

test('Selbsttest: Zwischenraum wird erkannt, angrenzende Tags nicht', () => {
  assert.deepEqual(gaps('<i></i>\n<span x-show="a > 0"\n x-text="\', \' + b"></span>'), [3]);
  assert.deepEqual(gaps('<i></i><span x-show="a > 0"\n x-text="\', \' + b"></span>'), []);
});

test('kein Zwischenraum vor einem Element, das mit einem Satzzeichen beginnt', () => {
  const hits = walk(PUBLIC, { ext: /\.html$/, skipDirs: ['vendor', 'fonts'] })
    .flatMap((f) => gaps(readFileSync(f, 'utf8')).map((line) => `${rel(f)}:${line}`));
  assert.deepEqual(hits, [], 'Tags direkt aneinandersetzen: </span><span …>');
});

test('Komplett-Status: tok/s ohne Komma (Spalten mit fester Breite, kein Satz)', () => {
  const html = readFileSync(join(PUBLIC, 'partials/komplett-status.html'), 'utf8');
  const tag = html.match(/<span class="komplett-tok-tps".*<\/span>/)?.[0];
  assert.ok(tag);
  assert.ok(!tag.includes("', '"), tag);
});
