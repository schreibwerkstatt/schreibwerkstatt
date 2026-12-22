// Inline-Auszeichnung im PDF-Satz: Durchgestrichen (<s>/<del>), Tiefgestellt
// (<sub>) und Code (<code>) — im Layouter (justify.js), im Zweispalter
// (runs.js) und in der Tabellenzelle (table.js).
//
// Lauf: `node --test tests/unit/pdf-inline-styles.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const { layoutRuns, drawLayout } = require('../../lib/pdf-render/justify.js');
const { _sizeFor, SUP_SCALE } = require('../../lib/pdf-render/linebreak.js');
const { _renderRuns } = require('../../lib/pdf-render/runs.js');
const { renderTable } = require('../../lib/pdf-render/table.js');

function mkDoc({ code = true } = {}) {
  const doc = new PDFDocument({ size: 'A5', margin: 50 });
  doc.registerFont('body', 'Helvetica');
  doc.registerFont('body-bold', 'Helvetica-Bold');
  doc.registerFont('body-italic', 'Helvetica-Oblique');
  doc.registerFont('body-bolditalic', 'Helvetica-BoldOblique');
  if (code) doc.registerFont('code', 'Courier');
  // Mitschnitt: welcher Text mit welcher Schrift, an welchem y, mit welchen Optionen.
  const calls = [];
  const origText = doc.text.bind(doc);
  const origFont = doc.font.bind(doc);
  let font = null;
  doc.font = (k, ...a) => { font = k; return origFont(k, ...a); };
  doc.text = (t, x, y, o) => {
    if (typeof t === 'string' && t.trim()) calls.push({ t, x, y, o: (typeof x === 'object' ? x : o) || {}, font, size: doc._fontSize });
    return origText(t, x, y, o);
  };
  return { doc, calls };
}

const RUNS = [
  { text: 'H' }, { text: '2', sub: true }, { text: 'O ist ' },
  { text: 'falsch', strike: true }, { text: ' und ' }, { text: 'x=1', code: true }, { text: ' Ende.' },
];

test('Tiefgestellt läuft in der Grösse der Hochstellung', () => {
  assert.equal(_sizeFor({ sub: true }, 10), 10 * SUP_SCALE);
});

test('Layouter: Durchstreichen, Tiefstellung unter der Grundlinie, Code in der Code-Rolle', () => {
  const { doc, calls } = mkDoc();
  const opts = { sizePt: 11, lineHeight: 1.4, align: 'left' };
  drawLayout(doc, layoutRuns(doc, RUNS, opts), opts);
  const by = (t) => calls.find(c => c.t.includes(t));
  assert.equal(by('falsch').o.strike, true, 'durchgestrichen');
  assert.ok(!by('Ende').o.strike, 'Folgetext nicht durchgestrichen');
  assert.ok(by('2').y > by('H').y, 'tiefgestellte Ziffer sitzt tiefer');
  assert.ok(by('2').size < 11, 'tiefgestellte Ziffer kleiner');
  assert.equal(by('x=1').font, 'code');
  assert.equal(by('Ende').font, 'body');
});

test('Layouter: ohne registrierte Code-Rolle fällt Code auf die Absatzschrift', () => {
  const { doc, calls } = mkDoc({ code: false });
  const opts = { sizePt: 11, lineHeight: 1.4, align: 'left' };
  drawLayout(doc, layoutRuns(doc, RUNS, opts), opts);
  assert.equal(calls.find(c => c.t.includes('x=1')).font, 'body');
});

test('Zweispalter: Durchstreichen, Tiefstellung, Code', () => {
  const { doc, calls } = mkDoc();
  _renderRuns(doc, RUNS, { sizePt: 11, lineHeight: 1.4, align: 'left', columns: 2, columnGap: 12 });
  const by = (t) => calls.find(c => c.t.includes(t));
  assert.equal(by('falsch').o.strike, true);
  assert.equal(by('x=1').font, 'code');
  assert.ok(Number.isFinite(by('2').o.baseline), 'Tiefstellung über die Grundlinie gesetzt');
});

test('Tabellenzelle: Durchstreichen, Tiefstellung, Code', () => {
  const { doc, calls } = mkDoc();
  renderTable(doc, { kind: 'table', caption: [], align: ['left'], header: null, rows: [[RUNS]] }, {
    font: { body: { sizePt: 11, lineHeight: 1.3 } }, table: {},
  });
  const by = (t) => calls.find(c => c.t.includes(t));
  assert.equal(by('falsch').o.strike, true);
  assert.equal(by('x=1').font, 'code');
  assert.ok(by('2').y > by('H').y, 'tiefgestellte Ziffer sitzt tiefer');
});
