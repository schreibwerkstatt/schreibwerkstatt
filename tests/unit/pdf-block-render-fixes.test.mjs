// Block-Satz des PDF-Renderers: Liste und Initiale, leerer Listenpunkt,
// Zitatstrich ohne Text, Bild/Tabelle/Nachrichtenverlauf im Zweispaltensatz.
//
// Lauf: `node --test tests/unit/pdf-block-render-fixes.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const { _renderBlock } = require('../../lib/pdf-render/blocks.js');
const { renderImage } = require('../../lib/pdf-render/block-image.js');
const { renderTable } = require('../../lib/pdf-render/table.js');
const { renderMessages } = require('../../lib/pdf-render/block-messages.js');
const { parseHtmlToBlocks } = require('../../lib/pdf-render/html-walker.js');

const BODY_PT = 11;

function mkDoc() {
  const doc = new PDFDocument({ size: 'A5', margin: 50, bufferPages: true });
  doc.registerFont('body', 'Helvetica');
  doc.registerFont('body-bold', 'Helvetica-Bold');
  doc.registerFont('body-italic', 'Helvetica-Oblique');
  doc.registerFont('body-bolditalic', 'Helvetica-BoldOblique');
  doc.registerFont('heading', 'Times-Bold');
  const calls = [];
  const origText = doc.text.bind(doc);
  doc.text = (t, x, y, o) => {
    if (typeof t === 'string' && t.trim()) {
      calls.push({ t, x, y: typeof y === 'number' ? y : doc.y, size: doc._fontSize, page: doc.bufferedPageRange().start + doc.bufferedPageRange().count - 1, o: (typeof x === 'object' ? x : o) || {} });
    }
    return origText(t, x, y, o);
  };
  return { doc, calls };
}

function mkCtx(over = {}) {
  return {
    font: {
      body: { sizePt: BODY_PT, lineHeight: 1.4, paragraphGap: 0.4, color: '#000000' },
      heading: { sizes: { h1: 20, h2: 16, h3: 13 }, color: '#000000' },
    },
    dropCapHint: { pending: true },
    firstParaHint: { pending: false },
    widowOrphanControl: true,
    ...over,
  };
}

const LONG = 'Es war einmal ein König, der hatte drei Töchter und einen grossen Garten hinter dem Schloss, '.repeat(3);

test('Liste verbraucht die Initiale nicht: kein Initial im zweiten Absatz eines Punkts', async () => {
  const { doc, calls } = mkDoc();
  const ctx = mkCtx();
  const [list] = parseHtmlToBlocks(`<ul><li><p>Erster</p><p>${LONG}</p></li></ul>`);
  await _renderBlock(doc, list, ctx);
  const big = calls.filter(c => c.size > BODY_PT + 0.01);
  assert.deepEqual(big.map(c => c.t), [], 'kein Initial in der Liste');
});

test('Leere Listenpunkte rücken weiter: Marker überlagern sich nicht', async () => {
  const { doc, calls } = mkDoc();
  const [list] = parseHtmlToBlocks('<ol><li></li><li></li><li>c</li></ol>');
  await _renderBlock(doc, list, mkCtx({ dropCapHint: { pending: false } }));
  const ys = ['1.', '2.', '3.'].map(t => calls.find(c => c.t === t).y);
  assert.ok(ys[0] < ys[1] && ys[1] < ys[2], `Marker-y aufsteigend: ${ys.join(', ')}`);
});

test('Zitatstrich: kein Strich auf der Seite, die das Zitat nicht mehr trägt', async () => {
  const { doc } = mkDoc();
  const ctx = mkCtx({ dropCapHint: { pending: false } });
  // Eine Zeile Platz: der Absatz (mehrzeilig) wandert ganz auf die Folgeseite.
  doc.y = doc.page.maxY() - BODY_PT * 1.6;
  const strokes = [];
  const origMoveTo = doc.moveTo.bind(doc);
  doc.moveTo = (x, y) => {
    const r = doc.bufferedPageRange();
    strokes.push({ page: doc._pageIdxForTest ?? null, pages: r, y, pageObj: doc.page });
    return origMoveTo(x, y);
  };
  const firstPage = doc.page;
  const [q] = parseHtmlToBlocks(`<blockquote><p>${LONG}</p></blockquote>`);
  await _renderBlock(doc, q, ctx);
  assert.ok(doc.bufferedPageRange().count >= 2, 'Zitat ist auf die Folgeseite gewandert');
  assert.equal(strokes.filter(s => s.pageObj === firstPage).length, 0, 'kein Strich auf der ersten Seite');
  assert.ok(strokes.some(s => s.pageObj !== firstPage), 'Strich auf der Folgeseite');
});

// ── Zweispaltensatz ─────────────────────────────────────────────────────────

const COLS = { columns: 2, columnGap: 12 };
const colWidth = (doc) => (doc.page.width - doc.page.margins.left - doc.page.margins.right - COLS.columnGap) / 2;

test('Zweispaltensatz: Bild höchstens so breit wie eine Spalte', async () => {
  const { doc } = mkDoc();
  let drawnW = null;
  doc.image = (buf, x, y, o) => { drawnW = o.width; return doc; };
  const fetch = async () => ({ buffer: Buffer.alloc(1), width: 2000, height: 400, naturalWidthPt: 2000 });
  await renderImage(doc, { kind: 'image', src: 'x' }, mkCtx(COLS), null, fetch);
  assert.ok(drawnW <= colWidth(doc) + 0.01, `Bildbreite ${drawnW} > Spalte ${colWidth(doc)}`);
});

test('Zweispaltensatz: Tabelle bleibt in der Spalte', () => {
  const { doc, calls } = mkDoc();
  const cell = (t) => [{ text: t }];
  renderTable(doc, {
    kind: 'table', caption: [], align: ['left', 'left', 'left'],
    header: [cell('Kopf eins lang'), cell('Kopf zwei lang'), cell('Kopf drei')],
    rows: [[cell('a '.repeat(40)), cell('b'), cell('c')]],
  }, { font: mkCtx().font, table: {}, ...COLS });
  const right = doc.page.margins.left + colWidth(doc);
  for (const c of calls) assert.ok(c.x + doc.widthOfString(c.t) <= right + 0.5, `«${c.t}» ragt über die Spalte`);
});

test('Zweispaltensatz: Tabelle über den Block-Satz bleibt in der Spalte', async () => {
  const { doc, calls } = mkDoc();
  const cell = (t) => [{ text: t }];
  await _renderBlock(doc, {
    kind: 'table', caption: [], align: ['left', 'left', 'left'],
    header: [cell('Kopf eins lang'), cell('Kopf zwei lang'), cell('Kopf drei')],
    rows: [[cell('a '.repeat(40)), cell('b'), cell('c')]],
  }, { ...mkCtx(COLS), table: {} }, null);
  const right = doc.page.margins.left + colWidth(doc);
  for (const c of calls) assert.ok(c.x + doc.widthOfString(c.t) <= right + 0.5, `«${c.t}» ragt über die Spalte`);
});

test('Zweispaltensatz: Nachrichtenverlauf bleibt in der Spalte', async () => {
  const { doc, calls } = mkDoc();
  const [m] = parseHtmlToBlocks(`<div class="msg-thread"><p class="msg-out">${'Hallo '.repeat(30)}</p><p>${'Ja '.repeat(30)}</p></div>`);
  await renderMessages(doc, m, mkCtx(COLS));
  const right = doc.page.margins.left + colWidth(doc);
  for (const c of calls) assert.ok(c.x <= right, `«${c.t.slice(0, 10)}» beginnt rechts der Spalte`);
  const maxRight = Math.max(...calls.map(c => c.x + (c.o.textWidth || 0)));
  assert.ok(maxRight <= right + 0.5, `Text endet bei ${maxRight}, Spalte bei ${right}`);
});

test('Flattersatz (justify: false): kein gedehnter Wortabstand, auch nicht im Initialen-Absatz', async () => {
  const wordSpacing = async (over) => {
    const { doc, calls } = mkDoc();
    const [para] = parseHtmlToBlocks(`<p>${LONG}</p>`);
    await _renderBlock(doc, para, mkCtx(over));
    return calls.filter(c => c.size < BODY_PT + 0.01).map(c => c.o.wordSpacing || 0);
  };
  for (const dropCap of [true, false]) {
    const base = { dropCapHint: { pending: dropCap } };
    assert.ok((await wordSpacing(base)).some(ws => ws > 0), 'Vorgabe bleibt Blocksatz');
    assert.deepEqual([...new Set(await wordSpacing({ ...base, justify: false }))], [0], `Initiale=${dropCap}`);
  }
});

test('Tabellenzeilen überlappen nicht bei engem lineHeight (Schrift mit hoher natürlicher Zeile)', async () => {
  const { doc, calls } = mkDoc();
  const ctx = mkCtx();
  ctx.font.body.lineHeight = 0.9;
  const [table] = parseHtmlToBlocks(`<table><tbody><tr><td>${LONG}</td></tr></tbody></table>`);
  renderTable(doc, table, ctx);
  const ys = [...new Set(calls.map(c => c.y))];
  assert.ok(ys.length > 2, 'Zelle bricht nicht um');
  const size = calls[0].size;
  assert.ok(ys[1] - ys[0] >= size * 1.15 - 0.01, `Zeilenvorschub ${(ys[1] - ys[0]).toFixed(1)} pt bei ${size.toFixed(1)} pt Schrift`);
});
