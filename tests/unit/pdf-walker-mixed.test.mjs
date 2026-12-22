// Geteilter HTML-Walker (lib/pdf-render/html-walker.js): gemischter Inhalt
// (Text neben Blöcken), Codeblock mit <br>, Gedicht mit Auszeichnung direkt im
// div.poem, Listen mit Nicht-<li>-Kindern, verschachtelte Tabellen/Abbildungen,
// Inline-Auszeichnung <s>/<sub>/<code> — und die Invariante «kein Text geht
// verloren» über einen Korpus schwierigen Markups.
//
// Lauf: `node --test tests/unit/pdf-walker-mixed.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseHtmlToBlocks } = require('../../lib/pdf-render/html-walker.js');
const { cleanPageHtml } = require('../../lib/html-clean.js');
const { parseHTML } = require('linkedom');

const walk = (html) => parseHtmlToBlocks(cleanPageHtml(html));
const txt = (runs) => (runs || []).map(r => r.text).join('');

// ── Codeblock ────────────────────────────────────────────────────────────────

test('pre: <br> im Codeblock (Notebook-Editor) bleibt ein Zeilenumbruch', () => {
  const [b] = walk('<pre>a<br>b</pre>');
  assert.equal(b.kind, 'pre');
  assert.deepEqual(b.lines.map(txt), ['a', 'b']);
});

test('pre: Quelltext-Zeilenumbrüche und Auszeichnung im Codeblock', () => {
  const [b] = parseHtmlToBlocks('<pre>x = 1\n  <b>y</b> = 2<br>z</pre>');
  assert.deepEqual(b.lines.map(txt), ['x = 1', '  y = 2', 'z']);
});

// ── Gemischter Inhalt: Text neben Blöcken ────────────────────────────────────

test('blockquote mit Inline-Inhalt: EIN Absatz, Auszeichnung bleibt', () => {
  const [q] = walk('<blockquote>Er sagte <em>nein</em> und ging.</blockquote>');
  assert.equal(q.kind, 'blockquote');
  assert.equal(q.blocks.length, 1);
  const runs = q.blocks[0].runs;
  assert.equal(txt(runs), 'Er sagte nein und ging.');
  assert.equal(runs.find(r => r.text === 'nein')?.italic, true);
});

test('div mit Vorspann und Absatz: Vorspann ein Absatz mit Fettung, dann der Absatz', () => {
  const blocks = walk('<div>Vorspann <b>fett</b><p>Absatz</p></div>');
  assert.equal(blocks.length, 2);
  assert.equal(txt(blocks[0].runs), 'Vorspann fett');
  assert.equal(blocks[0].runs.find(r => r.text === 'fett')?.bold, true);
  assert.equal(txt(blocks[1].runs), 'Absatz');
});

test('Inline-Inhalt auf oberster Ebene bleibt ein Absatz samt Auszeichnung', () => {
  const blocks = parseHtmlToBlocks('Lose <em>kursiv</em> Text<p>B</p>');
  assert.equal(blocks.length, 2);
  assert.equal(txt(blocks[0].runs), 'Lose kursiv Text');
  assert.equal(blocks[0].runs.find(r => r.text === 'kursiv')?.italic, true);
});

test('unbekannter Container mit Absätzen: Absätze bleiben getrennt', () => {
  const blocks = parseHtmlToBlocks('<section><p>Eins</p><p>Zwei</p></section>');
  assert.deepEqual(blocks.map(b => txt(b.runs)), ['Eins', 'Zwei']);
});

test('li mit Text und Auszeichnung vor einer Unterliste', () => {
  const [l] = walk('<ul><li>Punkt <strong>stark</strong><ul><li>b</li></ul></li></ul>');
  const item = l.items[0];
  assert.equal(txt(item[0].runs), 'Punkt stark');
  assert.equal(item[0].runs.find(r => r.text === 'stark')?.bold, true);
  assert.equal(item[1].kind, 'list');
});

// ── Gedicht ──────────────────────────────────────────────────────────────────

test('div.poem mit Inline-Auszeichnung direkt im Container: kein Vers-Teil fehlt', () => {
  const [p] = walk('<div class="poem">Rose ist <em>rot</em><br>Veilchen <strong>blau</strong></div>');
  assert.equal(p.kind, 'poem');
  assert.deepEqual(p.lines.map(txt), ['Rose ist rot', 'Veilchen blau']);
  assert.equal(p.lines[1].find(r => r.text === 'blau')?.bold, true);
  for (const l of p.lines) for (const r of l) assert.equal(r.italic, true, 'Verse laufen kursiv');
});

test('div.poem: Absatz-Schreibweise unverändert', () => {
  const [p] = walk('<div class="poem"><p>A<br>B</p><p>C</p></div>');
  assert.deepEqual(p.lines.map(txt), ['A', 'B', '', 'C']);
});

// ── Listen ───────────────────────────────────────────────────────────────────

test('Unterliste als direktes Kind von <ul> hängt am vorigen Punkt', () => {
  const [l] = walk('<ul><li>a</li><ul><li>b</li></ul></ul>');
  assert.equal(l.items.length, 1);
  assert.equal(txt(l.items[0][0].runs), 'a');
  assert.equal(l.items[0][1].kind, 'list');
  assert.equal(txt(l.items[0][1].items[0][0].runs), 'b');
});

test('Nicht-<li>-Inhalt vor dem ersten Punkt bekommt einen eigenen Punkt', () => {
  const [l] = parseHtmlToBlocks('<ol>lose<li>a</li></ol>');
  assert.equal(l.items.length, 2);
  assert.equal(txt(l.items[0][0].runs), 'lose');
});

// ── Verschachtelte Tabelle / Abbildung ──────────────────────────────────────

test('Tabelle in Tabelle: Zeilen der inneren Tabelle nicht doppelt', () => {
  const [t] = walk('<table><tr><td>a<table><tr><td>inner</td></tr></table></td></tr></table>');
  assert.equal(t.rows.length, 1);
  assert.match(txt(t.rows[0][0]).replace(/\s+/g, ''), /^ainner$/);
});

test('Tabelle: Zeilen aus thead/tbody/tfoot, Beschriftung nur die eigene', () => {
  const [t] = parseHtmlToBlocks('<table><caption>Aussen</caption><thead><tr><th>K</th></tr></thead>'
    + '<tbody><tr><td><table><caption>Innen</caption><tr><td>x</td></tr></table></td></tr></tbody>'
    + '<tfoot><tr><td>F</td></tr></tfoot></table>');
  assert.equal(txt(t.caption), 'Aussen');
  assert.equal(t.rows.length, 2);
});

test('Abbildung in Abbildung: jede Legende genau einmal', () => {
  const blocks = walk('<figure><figure><img src="x"><figcaption>Inner</figcaption></figure><figcaption>Outer</figcaption></figure>');
  const caps = blocks.filter(b => b.figCaption).map(b => txt(b.runs));
  assert.deepEqual(caps, ['Inner', 'Outer']);
});

// ── Inline-Auszeichnung ──────────────────────────────────────────────────────

test('<s>/<del>, <sub>, <code> tragen ihre Run-Flags', () => {
  const [p] = walk('<p>H<sub>2</sub>O und <s>falsch</s> <del>weg</del> <code>x=1</code></p>');
  const by = (t) => p.runs.find(r => r.text === t);
  assert.equal(by('2')?.sub, true);
  assert.equal(by('falsch')?.strike, true);
  assert.equal(by('weg')?.strike, true);
  assert.equal(by('x=1')?.code, true);
});

// ── Nachrichtenverlauf ──────────────────────────────────────────────────────

test('msg-thread: loser Text neben den Zeilen geht nicht verloren', () => {
  const [m] = parseHtmlToBlocks('<div class="msg-thread"><p>hi</p>lose Text</div>');
  assert.deepEqual(m.lines.map(l => txt(l.runs)), ['hi', 'lose Text']);
});

// ── Invariante: kein Text geht verloren ─────────────────────────────────────

function blocksText(blocks) {
  let s = '';
  for (const b of blocks) {
    switch (b.kind) {
      case 'heading': s += b.text; break;
      case 'paragraph': s += txt(b.runs); break;
      case 'list': for (const it of b.items) s += blocksText(it); break;
      case 'blockquote': s += blocksText(b.blocks); break;
      case 'poem': case 'pre': for (const l of b.lines) s += txt(l); break;
      case 'messages': for (const l of b.lines) s += txt(l.runs); break;
      case 'table':
        s += txt(b.caption);
        for (const r of [...(b.header ? [b.header] : []), ...b.rows]) for (const c of r) s += txt(c);
        break;
      default: break;
    }
  }
  return s;
}

const norm = (s) => s.replace(/[\s\u00a0\u00ad]+/g, '');

const CORPUS = [
  '<blockquote>Er sagte <em>nein</em> und ging.</blockquote>',
  '<div class="poem">Rose ist <em>rot</em><br>Veilchen <strong>blau</strong></div>',
  '<div class="poem"><p>Strophe <em>eins</em><br>zwei</p><p></p><p>drei</p></div>',
  '<ul><li></li><li>b</li></ul>',
  '<ul><li>a</li><ul><li>b</li></ul></ul>',
  '<ul><li>a<ul><li>b<ol><li>c <em>d</em></li></ol></li></ul>e</li></ul>',
  '<p>H<sub>2</sub>O und <s>falsch</s> <code>x=1</code> m<sup>2</sup> Note<sup data-fn="1">1</sup></p>',
  '<div>Vorspann <b>fett</b><p>Absatz</p>Nachspann</div>',
  '<pre>a<br>b\nc</pre>',
  '<p>Zeile<br>Zeile <span>mit <i>Span</i></span></p>',
  '<h2>Titel<br>zwei</h2><p>x</p>',
  '<figure><img src="data:image/png;base64,AA"><figcaption>Cap <em>tion</em></figcaption><p class="figure-credit">Foto: X</p></figure>',
  '<figure><figure><img src="x"><figcaption>Inner</figcaption></figure><figcaption>Outer</figcaption></figure>',
  '<div class="msg-thread"><p class="msg-name">Anna</p><p>hi <em>du</em></p><p class="msg-out">ok</p>lose Text</div>',
  '<table><caption>Cap</caption><tr><th>A</th><th>B</th></tr><tr><td>a<table><tr><td>inner</td></tr></table></td><td colspan="1">b</td></tr></table>',
  '<p><a href="https://x.y"><img src="https://x.y/a.png"></a> danach</p>',
  'Loser Text <em>oben</em><p>und Absatz</p>',
  '<section><p>Eins</p>zwischen<p>Zwei</p></section>',
];

for (const html of CORPUS) {
  test(`Invariante «kein Text geht verloren»: ${html.slice(0, 60)}`, () => {
    const clean = cleanPageHtml(html);
    const { document } = parseHTML(`<!doctype html><html><body>${clean}</body></html>`);
    const expected = norm(document.body.textContent || '');
    assert.equal(norm(blocksText(parseHtmlToBlocks(clean))), expected);
  });
}
