// Layouter (lib/pdf-render/linebreak.js): Invariante «keine Zeile breiter als
// verfügbar» — auch für Verbund-Tokens (URL + schliessende Interpunktion,
// Kompositum + Notenziffer), die nie als Ganzes auf eine Zeile passen.
//
// Lauf: `node --test tests/unit/pdf-linebreak-overflow.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const { layoutRuns } = require('../../lib/pdf-render/justify.js');
const { createHyphenator } = require('../../lib/pdf-render/hyphenate.js');

function mkDoc() {
  const doc = new PDFDocument({ size: 'A5', margin: 50 });
  doc.registerFont('body', 'Helvetica');
  doc.registerFont('body-bold', 'Helvetica-Bold');
  doc.registerFont('body-italic', 'Helvetica-Oblique');
  doc.registerFont('body-bolditalic', 'Helvetica-BoldOblique');
  return doc;
}

const URL = 'https://example.com/a/very/long/path/that/does/not/fit/on/one/line/at/all/really/longer/still';
const COMPOUND = 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenherstellungsbetrieb';
const HUGE = 'x'.repeat(400);

const CASES = {
  'URL + Punkt': [{ text: 'Siehe ' }, { text: URL, link: URL, underline: true }, { text: '.' }],
  'URL + Klammer + Komma': [{ text: '(' }, { text: URL, link: URL }, { text: '),' }, { text: ' weiter' }],
  'Kompositum + Notenziffer': [{ text: 'Wort ' }, { text: COMPOUND }, { text: '1', sup: true, noteId: 1 }],
  'Kompositum fett + Punkt': [{ text: COMPOUND, bold: true }, { text: '.' }],
  'langes Wort allein': [{ text: COMPOUND + COMPOUND }],
  'Überlanges Token + Punkt': [{ text: 'a ' }, { text: HUGE, italic: true }, { text: '.' }],
  'Wort+Ziffer+Punkt mit festem Leerzeichen': [{ text: 'S.\u00a0' }, { text: COMPOUND }, { text: '2', sup: true }, { text: ' …' }],
  'H₂O-Kette': [{ text: 'H' }, { text: '2', sub: true }, { text: COMPOUND }, { text: '.' }],
};

const WIDTHS = [60, 120, 200, 319.5];

for (const [name, runs] of Object.entries(CASES)) {
  for (const width of WIDTHS) {
    for (const hy of [false, true]) {
      test(`keine Zeile breiter als verfügbar: ${name} @ ${width}pt${hy ? ' (Silbentrennung)' : ''}`, () => {
        const doc = mkDoc();
        const hyphenate = hy ? createHyphenator('de') : null;
        const L = layoutRuns(doc, runs, { sizePt: 11, lineHeight: 1.4, width, hyphenate });
        for (const l of L.lines) assert.ok(l.width <= width + 0.01, `Zeile ${l.width.toFixed(1)} > ${width}`);
        // Text vollständig und in Reihenfolge (Trennstrich der Silbentrennung abgezogen).
        const out = L.lines.map(l => l.items.map(it => (it.space ? ' ' : (it.parts ? it.parts.map(p => p.text).join('') : it.word))).join('')).join('');
        const src = runs.map(r => r.text).join('');
        const squash = (s) => s.replace(/[\s\u00a0-]/g, '');
        assert.equal(squash(out), squash(src));
      });
    }
  }
}

test('Satzzeichen bleibt am letzten Stück der umbrochenen URL', () => {
  const doc = mkDoc();
  const L = layoutRuns(doc, CASES['URL + Punkt'], { sizePt: 11, lineHeight: 1.4, width: 200 });
  const last = L.lines[L.lines.length - 1];
  const lastItem = last.items[last.items.length - 1];
  const parts = lastItem.parts || [{ text: lastItem.word, style: lastItem.style }];
  assert.equal(parts[parts.length - 1].text, '.');
  assert.ok(parts.length >= 2, 'Punkt klebt an einem URL-Stück, steht nicht allein');
  assert.ok(parts[0].style.link, 'das Stück davor ist noch Teil des Links');
});

test('Notenziffer bleibt am letzten Stück des Kompositums', () => {
  const doc = mkDoc();
  const L = layoutRuns(doc, CASES['Kompositum + Notenziffer'], { sizePt: 11, lineHeight: 1.4, width: 120 });
  const last = L.lines[L.lines.length - 1];
  const it = last.items[last.items.length - 1];
  assert.ok(it.parts, 'Ziffer im Verbund');
  assert.equal(it.parts[it.parts.length - 1].style.noteId, 1);
  assert.ok(it.parts.length >= 2);
});
