// Seitenumbruch-Entscheidungen des PDF-Renderers: Tabellen-Endlosschleife,
// Fussnoten-Deckel im Layouter, Szenentrenner am Seitenfuss, Umbruch-Blöcke auf
// einer leeren Seite, Sprechblase mit Fussnote, Listenmarker vor einem Block,
// Initiale/Einzug-Hinweis und Bildlegende.
//
// Lauf: `node --test tests/unit/pdf-typeset-pagination.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const sharp = require('sharp');
const { renderTable } = require('../../lib/pdf-render/table.js');
const { layoutRuns, drawLayout, noteIdsOfLine } = require('../../lib/pdf-render/justify.js');
const { createFootnoteState } = require('../../lib/pdf-render/footnotes.js');
const { _renderBlock } = require('../../lib/pdf-render/blocks.js');

function mkDoc({ maxPages = 60, margin = 50 } = {}) {
  const doc = new PDFDocument({ size: 'A5', margin, bufferPages: true, compress: false });
  for (const k of ['body', 'heading', 'footnote']) {
    doc.registerFont(k, 'Helvetica');
    doc.registerFont(`${k}-bold`, 'Helvetica-Bold');
    doc.registerFont(`${k}-italic`, 'Helvetica-Oblique');
    doc.registerFont(`${k}-bolditalic`, 'Helvetica-BoldOblique');
  }
  let pages = 1;
  doc.on('pageAdded', () => { if (++pages > maxPages) throw new Error(`HANG: >${maxPages} Seiten`); });
  doc.pages = () => pages;
  return doc;
}
const pageIdx = (doc) => { const r = doc.bufferedPageRange(); return r.start + r.count - 1; };

const FONT = {
  body: { sizePt: 10, lineHeight: 1.3, paragraphGap: 0.4, color: '#000000' },
  heading: { sizes: { h1: 20, h2: 16, h3: 13, h4: 12, h5: 11, h6: 10 }, color: '#000000' },
};

// Fussnoten-Attrappe mit fester Notenhöhe.
function fakeNotes(h, capPt) {
  return {
    capPt,
    extraHeightFor: () => h,
    wouldExceedCap: (_p, extra) => extra > capPt,
    fitsUnderCap: () => h <= capPt,
    commit() {},
    reserveOf: () => 0,
  };
}

test('Tabelle: Zeile mit Riesen-Note hängt nicht Seite um Seite an (Deckel + Kopfzeile)', () => {
  const doc = mkDoc();
  doc.y = 200;
  const block = {
    align: ['left', 'left'], header: [[{ text: 'H1' }], [{ text: 'H2' }]],
    rows: [[[{ text: 'x' }, { text: '1', sup: true, noteId: 1 }], [{ text: 'y' }]]],
  };
  renderTable(doc, block, { font: FONT, table: {}, footnotes: { ...fakeNotes(2000, 200) } });
  assert.ok(doc.pages() <= 2, `Seiten: ${doc.pages()}`);
});

test('Tabelle: fast seitenhohe Kopfzeile + Folgezeile terminiert', () => {
  // Kopfzeile so hoch, dass nach ihr keine Datenzeile mehr auf die Seite passt:
  // jede Folgeseite begann mit der wiederholten Kopfzeile und war damit nie
  // „frisch" — die Reissleine griff nie.
  const doc = mkDoc({ margin: 72 });
  const long = Array.from({ length: 334 }, (_, i) => 'w' + i).join(' ');
  const block = { align: ['left', 'left'], header: [[{ text: long }], [{ text: 'H2' }]], rows: [[[{ text: 'x' }], [{ text: 'y' }]]] };
  renderTable(doc, block, { font: FONT, table: {} });
  assert.ok(doc.pages() < 10, `Seiten: ${doc.pages()}`);
});

test('Fussnoten: extraHeightFor zählt eine Note, die schon auf der Seite steht, nicht noch einmal', () => {
  const doc = mkDoc();
  const notesById = new Map([[1, { id: 1, n: 1, runs: [{ text: 'Notentext' }] }], [2, { id: 2, n: 2, runs: [{ text: 'Zweite' }] }]]);
  const fn = createFootnoteState({
    doc, notesById, cfg: { gapMm: 2, hangMm: 3, separator: true, maxHeightPct: 45 },
    fontCfg: { sizePt: 8, lineHeight: 1.2 }, outerMargins: doc.page.margins, pageWidth: doc.page.width, pageHeight: doc.page.height,
  });
  fn.commit(0, [1]);
  assert.equal(fn.extraHeightFor(0, [1]), 0);
  assert.equal(fn.extraHeightFor(0, [1, 2]), fn.heightOf(notesById.get(2)));
});

test('Layouter: Note grösser als der Deckel erzwingt keinen Umbruch mitten auf der Seite', () => {
  const doc = mkDoc();
  doc.y = 150;
  const o = { sizePt: 10, lineHeight: 1.3, footnotes: fakeNotes(5000, 150) };
  drawLayout(doc, layoutRuns(doc, [{ text: 'Satz' }, { text: '1', sup: true, noteId: 1 }], o), o);
  assert.equal(doc.pages(), 1, 'Umbruch hülfe nichts — die Note passt auf keine Seite unter den Deckel');
});

test('Witwen/Waisen rechnen den Notenplatz mit: keine erste Zeile allein am Seitenfuss', () => {
  const doc = mkDoc();
  const o = { sizePt: 10, lineHeight: 1.3, width: 80, widowOrphan: true, footnotes: fakeNotes(60, 300) };
  // 4 Zeilen; die zweite trägt eine Note.
  const runs = [{ text: 'aaaa bbbb cccc dddd eeee' }, { text: '1', sup: true, noteId: 1 }, { text: ' ffff gggg hhhh iiii jjjj kkkk llll mmmm' }];
  const lay = layoutRuns(doc, runs, o);
  assert.ok(lay.lines.length >= 4, `Zeilen: ${lay.lines.length}`);
  assert.equal(noteIdsOfLine(lay.lines[0]).length, 0);
  assert.deepEqual(noteIdsOfLine(lay.lines[1]), [1]);
  // Genau zwei Zeilen hätten ohne Note Platz.
  doc.y = doc.page.maxY() - (lay.advance + lay.fitHeight) - 1;
  const firstPage = [];
  const orig = doc.text.bind(doc);
  doc.text = (t, ...rest) => { firstPage.push(pageIdx(doc)); return orig(t, ...rest); };
  drawLayout(doc, lay, o);
  assert.ok(firstPage[0] === 1, `erste Zeile auf Seite ${firstPage[0]} (Waise am Fuss)`);
});

function ctxOf(doc, extra = {}) {
  return {
    font: FONT, imageCache: new Map(), dropCapHint: { pending: false }, firstParaHint: { pending: false },
    blankPageIdxs: new Set(), stats: {}, widowOrphanControl: true, ...extra,
  };
}

test('Szenentrenner (<hr>) am Seitenfuss steht nicht unter dem Satzspiegel', async () => {
  const doc = mkDoc();
  doc.y = doc.page.maxY() - 2;
  const lines = [];
  const origMove = doc.moveTo.bind(doc);
  doc.moveTo = (x, y) => { lines.push({ y, page: pageIdx(doc), maxY: doc.page.maxY() }); return origMove(x, y); };
  await _renderBlock(doc, { kind: 'hr' }, ctxOf(doc));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].y <= lines[0].maxY, `Linie bei y=${lines[0].y} > ${lines[0].maxY}`);
});

test('Seitenumbruch-Block auf leerer Seite erzeugt keine zusätzliche Seite', async () => {
  const doc = mkDoc();
  const ctx = ctxOf(doc);
  await _renderBlock(doc, { kind: 'pagebreak' }, ctx);
  assert.equal(doc.pages(), 1);
  doc.y = 200;
  await _renderBlock(doc, { kind: 'pagebreak' }, ctx);
  assert.equal(doc.pages(), 2);
});

test('Leerseiten-Block auf leerer Seite: diese Seite ist die (markierte) Leerseite', async () => {
  const doc = mkDoc();
  const ctx = ctxOf(doc);
  await _renderBlock(doc, { kind: 'blankpage' }, ctx);
  assert.equal(doc.pages(), 2);
  assert.deepEqual([...ctx.blankPageIdxs], [0]);
  doc.y = 200;
  await _renderBlock(doc, { kind: 'blankpage' }, ctx);
  assert.equal(doc.pages(), 4);
  assert.deepEqual([...ctx.blankPageIdxs], [0, 2]);
});

test('Sprechblase mit Fussnote: Fläche und Text auf derselben Seite', async () => {
  const doc = mkDoc();
  const o = { sizePt: 10 * 0.94, lineHeight: 1.3 };
  const adv = layoutRuns(doc, [{ text: 'x' }], o);
  // Blase (eine Zeile) passt knapp — mit Note nicht mehr. Vor dem Verlauf
  // steht eine Leerzeile Abstand (moveDown in der aktuellen Schrift).
  doc.font('body').fontSize(10);
  const gap = doc.currentLineHeight(true);
  doc.y = doc.page.maxY() - (gap + adv.fitHeight + 2 * 3.5) - 10;
  const rects = [];
  const texts = [];
  const origRR = doc.roundedRect.bind(doc);
  doc.roundedRect = (...a) => { rects.push(pageIdx(doc)); return origRR(...a); };
  const origText = doc.text.bind(doc);
  doc.text = (t, ...r) => { texts.push(pageIdx(doc)); return origText(t, ...r); };
  const block = { kind: 'messages', lines: [{ kind: 'in', runs: [{ text: 'Hallo' }, { text: '1', sup: true, noteId: 1 }] }] };
  await _renderBlock(doc, block, ctxOf(doc, { messages: { style: 'bubbles' }, footnotes: fakeNotes(40, 200) }));
  assert.equal(rects.length, 1);
  assert.ok(texts.every(p => p === rects[0]), `Blase auf Seite ${rects[0]}, Text auf ${texts}`);
});

test('Listenpunkt, der mit einem Bild beginnt: Marker auf der Seite des Bilds', async () => {
  const doc = mkDoc();
  const png = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#888888' } }).png().toBuffer();
  const ctx = ctxOf(doc);
  ctx.imageCache.set('img.png', { buffer: png, width: 300, height: 300, naturalWidthPt: 200 });
  doc.y = doc.page.maxY() - 60;
  const marks = [];
  const images = [];
  const origText = doc.text.bind(doc);
  doc.text = (t, ...r) => { if (t === '•') marks.push(pageIdx(doc)); return origText(t, ...r); };
  const origImg = doc.image.bind(doc);
  doc.image = (...a) => { images.push(pageIdx(doc)); return origImg(...a); };
  await _renderBlock(doc, { kind: 'list', ordered: false, items: [[{ kind: 'image', src: 'img.png', alt: '' }]] }, ctx);
  assert.deepEqual(marks, images);
});

test('Bildlegende verbraucht weder Initiale noch „erster Absatz ohne Einzug"', async () => {
  const doc = mkDoc();
  const ctx = ctxOf(doc, { bodyFirstLineIndentPt: 12 });
  ctx.dropCapHint.pending = true;
  ctx.firstParaHint.pending = true;
  await _renderBlock(doc, { kind: 'paragraph', figCaption: true, runs: [{ text: 'Legende zum Bild', italic: true }] }, ctx);
  assert.equal(ctx.dropCapHint.pending, true);
  assert.equal(ctx.firstParaHint.pending, true);
});

test('fehlendes Bild wird als Befund gezählt (stats.missingImages)', async () => {
  const doc = mkDoc();
  const ctx = ctxOf(doc);
  ctx.imageCache.set('weg.png', null);
  await _renderBlock(doc, { kind: 'image', src: 'weg.png', alt: '' }, ctx);
  await _renderBlock(doc, { kind: 'image', src: 'weg.png', alt: '' }, ctx);
  assert.equal(ctx.stats.missingImages, 2);
});
