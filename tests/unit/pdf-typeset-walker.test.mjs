// Geteilter HTML-Walker (lib/pdf-render/html-walker.js): Struktur, die vorher
// still verloren ging oder umsortiert wurde. Der Walker speist PDF, DOCX,
// Markdown, TXT und Substack — jeder Fehler hier fehlt in allen Formaten.
//
// Lauf: `node --test tests/unit/pdf-typeset-walker.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseHtmlToBlocks } = require('../../lib/pdf-render/html-walker.js');

const kinds = (blocks) => blocks.map(b => b.kind);
const text = (b) => (b.runs || []).map(r => r.text).join('');

test('<p><img></p> (html-clean packt jedes Top-Level-Bild so) ergibt einen Bildblock, keine Leerzeile', () => {
  const blocks = parseHtmlToBlocks('<p>Davor</p><p><img src="/content/page-image/7" alt="A"></p><p>Danach</p>');
  assert.deepEqual(kinds(blocks), ['paragraph', 'image', 'paragraph']);
  assert.equal(blocks[1].src, '/content/page-image/7');
  assert.equal(blocks[1].alt, 'A');
});

test('Absatz mit Text UND Bild behält beides in Reihenfolge', () => {
  const blocks = parseHtmlToBlocks('<p>vor <a href="https://x.test"><img src="i.png"></a> nach</p>');
  assert.deepEqual(kinds(blocks), ['paragraph', 'image', 'paragraph']);
  assert.equal(text(blocks[0]), 'vor');
  assert.equal(text(blocks[2]), 'nach');
});

test('<li> mit <figure>: Bild und Legende bleiben erhalten', () => {
  const [list] = parseHtmlToBlocks('<ul><li><figure><img src="a.png"><figcaption>Cap</figcaption></figure></li></ul>');
  assert.equal(list.kind, 'list');
  assert.deepEqual(kinds(list.items[0]), ['image', 'paragraph']);
  assert.equal(list.items[0][1].figCaption, true);
});

test('<li> mit <table>: echte Tabelle statt zusammengeklebter Zellen', () => {
  const [list] = parseHtmlToBlocks('<ul><li><table><tr><td>a</td><td>b</td></tr></table></li></ul>');
  assert.deepEqual(kinds(list.items[0]), ['table']);
  assert.deepEqual(list.items[0][0].rows, [[[{ text: 'a' }], [{ text: 'b' }]]]);
});

test('<figure> mit Tabelle / Zitat / Codeblock: Inhalt geht nicht verloren, Legende dahinter', () => {
  const blocks = parseHtmlToBlocks(
    '<figure data-bid="abcdef12"><table><tr><td>z</td></tr></table><figcaption>Tab</figcaption></figure>'
    + '<figure><blockquote><p>Q</p></blockquote><pre>x  y</pre></figure>',
  );
  assert.deepEqual(kinds(blocks), ['table', 'paragraph', 'blockquote', 'pre']);
  assert.equal(blocks[1].figCaption, true);
  assert.equal(blocks[3].lines[0][0].text, 'x  y');
});

test('<figure>: Anker-ID nur am ersten Bild, Legende nach den Bildern', () => {
  const blocks = parseHtmlToBlocks('<figure data-bid="abcdef12"><figcaption>C</figcaption><img src="1"><img src="2"></figure>');
  assert.deepEqual(kinds(blocks), ['image', 'image', 'paragraph']);
  assert.equal(blocks[0].bid, 'abcdef12');
  assert.equal(blocks[1].bid, undefined);
});

test('<style>/<script>-Inhalt wird nicht als Absatz gedruckt', () => {
  const blocks = parseHtmlToBlocks('<style>.a{color:red}</style><script>alert(1)</script><p>x</p><div><style>p{}</style>y</div>');
  assert.deepEqual(blocks.map(text), ['x', 'y']);
});

test('feste Leerzeichen (U+00A0, U+202F) überleben das Kollabieren', () => {
  const [p] = parseHtmlToBlocks('<p>S.&nbsp;12 und 5&#8239;%</p>');
  assert.equal(text(p), 'S.\u00a012 und 5\u202f%');
});

test('Listenpunkt: Text nach einem Block bleibt NACH dem Block (Dokumentreihenfolge)', () => {
  const [list] = parseHtmlToBlocks('<ul><li><p>Erster</p>Zweiter</li></ul>');
  assert.deepEqual(list.items[0].map(text), ['Erster', 'Zweiter']);
  const [nested] = parseHtmlToBlocks('<ul><li>A<ul><li>x</li></ul>B</li></ul>');
  assert.deepEqual(nested.items[0].map(b => b.kind + ':' + text(b)), ['paragraph:A', 'list:', 'paragraph:B']);
});
