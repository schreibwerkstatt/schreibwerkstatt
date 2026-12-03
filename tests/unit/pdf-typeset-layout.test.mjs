// Layouter des PDF-Renderers (lib/pdf-render/linebreak.js + justify.js):
// Grundlinien-Drift nach Notenziffern, Leerzeichen des Autors vor Satzzeichen,
// feste Leerzeichen, Trennung an vorhandenen Bindestrichen, überlange Tokens.
//
// Lauf: `node --test tests/unit/pdf-typeset-layout.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const { layoutRuns, drawLayout, _tokenize, _breakLines, _renderLine } = require('../../lib/pdf-render/justify.js');
const { _tryHyphenate } = require('../../lib/pdf-render/linebreak.js');
const { measureCacheSize } = require('../../lib/pdf-render/measure.js');
const { createHyphenator } = require('../../lib/pdf-render/hyphenate.js');

function mkDoc() {
  const doc = new PDFDocument({ size: 'A5', margin: 50, compress: false });
  for (const k of ['body', 'heading', 'footnote']) {
    doc.registerFont(k, 'Helvetica');
    doc.registerFont(`${k}-bold`, 'Helvetica-Bold');
    doc.registerFont(`${k}-italic`, 'Helvetica-Oblique');
    doc.registerFont(`${k}-bolditalic`, 'Helvetica-BoldOblique');
  }
  return doc;
}

const words = (items) => items.map(i => (i.br ? 'br' : i.space ? '_' : i.word));

test('Absatz, der auf einer Notenziffer endet, verschiebt die Grundlinie der Folgezeilen nicht', () => {
  const doc = mkDoc();
  const o = { sizePt: 11, lineHeight: 1.4 };
  doc.y = 100;
  const plain = layoutRuns(doc, [{ text: 'Ein Satz.' }], o);
  drawLayout(doc, plain, o);
  const yPlain = doc.y;
  doc.y = 100;
  const withSup = layoutRuns(doc, [{ text: 'Ein Satz.' }, { text: '1', sup: true }], o);
  drawLayout(doc, withSup, o);
  assert.ok(Math.abs(doc.y - yPlain) < 1e-6, `doc.y nach Hochstellung ${doc.y} ≠ ${yPlain}`);
});

test('_renderLine stellt doc.y auf die Zeilen-Oberkante zurück', () => {
  const doc = mkDoc();
  const lines = _breakLines(doc, _tokenize([{ text: 'Wort' }, { text: '12', sup: true }]), {
    sizePt: 11, hyphenate: null, totalWidth: 300, firstIndent: 0, spaceWidth: 3,
  });
  _renderLine(doc, lines[0], 50, 200, { sizePt: 11, ws: 0, textColor: '#000', linkColor: '#000' });
  assert.equal(doc.y, 200);
});

test('Leerzeichen des Autors vor % / … bleibt stehen (fest, nicht gelöscht)', () => {
  assert.deepEqual(words(_tokenize([{ text: 'Es sind 5 % mehr' }])), ['Es', '_', 'sind', '_', '5\u00a0%', '_', 'mehr']);
  assert.deepEqual(words(_tokenize([{ text: 'Und dann …' }])), ['Und', '_', 'dann\u00a0…']);
  // Ohne Leerzeichen über eine Run-Grenze: weiterhin direkt geklebt.
  assert.deepEqual(words(_tokenize([{ text: '5' }, { text: '%', bold: true }])), ['5%']);
});

test('feste Leerzeichen sind keine Umbruchstelle', () => {
  const items = _tokenize([{ text: 'Siehe S.\u00a012 und 5\u202f% sowie' }]);
  assert.deepEqual(words(items), ['Siehe', '_', 'S.\u00a012', '_', 'und', '_', '5\u202f%', '_', 'sowie']);
  // Als eigener Textknoten (linkedom teilt an der Entity) — derselbe Verbund.
  const split = _tokenize([{ text: 'S.' }, { text: '\u00a0' }, { text: '12' }]);
  assert.deepEqual(words(split), ['S.\u00a012']);
});

test('Blocksatz dehnt ein festes Leerzeichen nicht (pdfkit würde es im wordSpacing-Zweig trennen)', () => {
  const doc = mkDoc();
  const calls = [];
  const orig = doc.text.bind(doc);
  doc.text = (t, x, y, opts) => { calls.push({ t, x, opts }); return orig(t, x, y, opts); };
  const lines = _breakLines(doc, _tokenize([{ text: 'aa S.\u00a012 bb' }]), {
    sizePt: 11, hyphenate: null, totalWidth: 400, firstIndent: 0, spaceWidth: 3,
  });
  _renderLine(doc, lines[0], 50, 100, { sizePt: 11, ws: 20, textColor: '#000', linkColor: '#000' });
  // Der Text mit dem festen Leerzeichen wird ohne wordSpacing gezeichnet.
  const nb = calls.find(c => c.t.includes('\u00a0'));
  assert.ok(nb, 'Gruppe mit festem Leerzeichen gezeichnet');
  assert.equal(nb.opts.wordSpacing, 0);
  // Und die Wortabstände drumherum sind gedehnt: "bb" steht um 2×(Space+20) weiter.
  const bb = calls.find(c => c.t === 'bb');
  const aa = calls.find(c => c.t === 'aa');
  const space = doc.font('body').fontSize(11).widthOfString(' ');
  const wAa = doc.widthOfString('aa');
  const wNb = doc.widthOfString('S.\u00a012');
  assert.ok(Math.abs(bb.x - (aa.x + wAa + wNb + 2 * (space + 20))) < 0.01, `bb.x=${bb.x}`);
});

test('Silbentrennung bevorzugt den vorhandenen Bindestrich (kein zusätzlicher Trennstrich)', () => {
  const doc = mkDoc();
  const hy = createHyphenator('de');
  const o = { hyphenate: hy, sizePt: 11, fontKeyBase: 'body' };
  const word = 'Nord-Süd-Verbindungsstrasse';
  const full = doc.font('body').fontSize(11).widthOfString('Nord-Süd-Verbindungs');
  const res = _tryHyphenate(doc, word, {}, full, o);
  assert.equal(res.head, 'Nord-Süd-');
  assert.equal(res.tail, 'Verbindungsstrasse');
  // Passt kein Teil bis zum Bindestrich, greifen die Silbenfugen.
  const narrow = doc.widthOfString('Nordse') + 0.5;
  const soft = _tryHyphenate(doc, 'Nordsee-Ufer', {}, narrow, o);
  assert.deepEqual(soft, { head: 'Nord-', tail: 'see-Ufer' });
});

test('überlanges Token: kein Stacküberlauf, kein Cache-Wachstum je Restlänge', () => {
  const doc = mkDoc();
  const o = { sizePt: 10, lineHeight: 1.3 };
  const before = measureCacheSize(doc);
  const lay = layoutRuns(doc, [{ text: 'A'.repeat(100000) }], o);
  assert.ok(lay.lines.length > 100);
  assert.equal(lay.lines.map(l => l.items.map(i => i.word).join('')).join(''), 'A'.repeat(100000));
  assert.ok(measureCacheSize(doc) - before < 50, `Cache wuchs um ${measureCacheSize(doc) - before}`);
  // Schmale Spalte (jedes Zeichen breiter als die Zeile): ein Zeichen pro Zeile.
  const narrow = layoutRuns(doc, [{ text: 'B'.repeat(20000) }], { ...o, width: 3 });
  assert.equal(narrow.lines.length, 20000);
});
