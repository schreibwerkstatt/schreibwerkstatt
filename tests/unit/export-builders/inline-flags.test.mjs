// Inline-Auszeichnungen des geteilten HTML-Walkers (Durchstreichung, Tiefstellung,
// Code im Fliesstext) in den Run-Konsumenten DOCX, Markdown und Substack.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { useTmpDb } from '../_helpers/tmp-db.js';

useTmpDb('inline-flags');
await import('../../../db/schema.js');

const { buildMd }       = await import('../../../lib/export-builders/md.js');
const { buildSubstack } = await import('../../../lib/export-builders/substack.js');
const { buildDocx }     = await import('../../../lib/export-builders/docx.js');

const book = { id: 1, name: 'Mein Buch', slug: 'mein-buch' };
const chapter = { id: 10, name: 'K1' };

function bundleOf(html) {
  const page = { id: 100, name: 'p1', html };
  return { scope: 'page', book, chapter, page, groups: [{ chapterId: 10, chapter, pages: [{ p: page, pd: page }] }] };
}

const HTML = '<p>Alt <s>weg</s> <del>raus</del>, H<sub>2</sub>O, Befehl <code>ls -a</code> und <kbd>Strg</kbd>, <ins>neu</ins>.</p>';

test('md: Durchstreichung, Tiefstellung und Code im Fliesstext', async () => {
  const s = (await buildMd(bundleOf(HTML))).toString('utf8');
  assert.ok(s.includes('~~weg~~'), s);
  assert.ok(s.includes('~~raus~~'), s);
  assert.ok(s.includes('H<sub>2</sub>O'), s);
  assert.ok(s.includes('`ls -a`'), s);
  assert.ok(s.includes('`Strg`'), s);
});

test('md: Code bleibt wörtlich — kein Escape, Backticks per längerem Zaun', async () => {
  const s = (await buildMd(bundleOf('<p><code>a_b*c</code> <code>x`y</code> <code>`z</code></p>'))).toString('utf8');
  assert.ok(s.includes('`a_b*c`'), 'kein Markdown-Escape im Code: ' + s);
  assert.ok(s.includes('``x`y``'), 'Backtick im Code braucht einen längeren Zaun: ' + s);
  assert.ok(s.includes('`` `z ``'), 'Backtick am Rand braucht Leerraum-Polster: ' + s);
});

test('md: gleich ausgezeichnete Nachbar-Runs verschmelzen zu einer Spanne', async () => {
  const s = (await buildMd(bundleOf('<p><code>a<span>b</span></code> <s>c<span>d</span></s></p>'))).toString('utf8');
  assert.ok(s.includes('`ab`'), s);
  assert.ok(s.includes('~~cd~~'), s);
});

test('substack: <s>, <sub>, <code> mit Escape', async () => {
  const s = (await buildSubstack(bundleOf(HTML + '<p><code>&lt;b&gt;</code></p>'), { lang: 'de' })).toString('utf8');
  assert.ok(s.includes('<s>weg</s>'), s);
  assert.ok(s.includes('<s>raus</s>'));
  assert.ok(s.includes('H<sub>2</sub>O'));
  assert.ok(s.includes('<code>ls -a</code>'));
  assert.ok(s.includes('<code>Strg</code>'));
  assert.ok(s.includes('<u>neu</u>'));
  assert.ok(s.includes('<code>&lt;b&gt;</code>'));
});

test('docx: Durchstreichung, Tiefstellung und Code-Schrift', async () => {
  const zip = await JSZip.loadAsync(await buildDocx(bundleOf(HTML)));
  const xml = await zip.file('word/document.xml').async('string');
  const runOf = (text) => {
    const i = xml.indexOf(`>${text}</w:t>`);
    assert.ok(i > 0, `Text fehlt: ${text}`);
    return xml.slice(xml.lastIndexOf('<w:r>', i), i);
  };
  assert.match(runOf('weg'), /<w:strike\/>/);
  assert.match(runOf('raus'), /<w:strike\/>/);
  assert.match(runOf('2'), /vertAlign w:val="subscript"/);
  assert.match(runOf('ls -a'), /Courier New/);
  assert.match(runOf('Strg'), /Courier New/);
  assert.match(runOf('neu'), /<w:u /);
});
