// PDF-Export-Profil: Validator-Fixes aus dem Review — leeres Zahlenfeld,
// Satzspiegel-Mindestmass mit zweitem Durchgang, Spaltenbreite, Ueberschriften-
// Kette unter dem Feld-Maximum, Font-Rolle «code», Umschlag-Optionen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateConfig, defaultConfig } = require('../../lib/pdf-export-defaults.js');
const geo = require('../../lib/pdf-export-defaults/geometry.js');
const fe = await import('../../public/js/cards/pdf-export-geometry.js');

test('leeres Zahlenfeld (null, "", Leerzeichen) fällt auf den Default, nicht auf die Untergrenze', () => {
  const d = defaultConfig();
  for (const empty of [null, '', '  ', undefined]) {
    const c = validateConfig({ layout: { marginsMm: { top: empty, right: 22, bottom: 25, left: 22 }, pageNumberStart: empty }, font: { body: { sizePt: empty } } });
    assert.equal(c.layout.marginsMm.top, d.layout.marginsMm.top, `top bei ${JSON.stringify(empty)}`);
    assert.equal(c.layout.pageNumberStart, d.layout.pageNumberStart);
    assert.equal(c.font.body.sizePt, d.font.body.sizePt);
  }
  // Eine echte 0 bleibt ein Wert (geclampt).
  assert.equal(validateConfig({ layout: { bodyInsetMm: { top: 0, right: 0, bottom: 0, left: 0 } } }).layout.bodyInsetMm.top, 0);
  assert.equal(validateConfig({ layout: { marginsMm: { top: 0 } } }).layout.marginsMm.top, 5);
});

test('Satzspiegel: 5-mm-Minimum lässt keinen Rest übrig (A6, links 5 / rechts 80)', () => {
  const c = validateConfig({ layout: { pageSize: 'A6', marginsMm: { top: 20, right: 80, bottom: 20, left: 5 } } });
  const tb = geo.textBlockMm(c.layout);
  assert.ok(tb.width >= geo.MIN_TEXT_WIDTH_MM - 0.01, `Breite ${tb.width}`);
  assert.equal(c.layout.marginsMm.left, 5);
  assert.ok(c.layout.marginsMm.right < 80);
});

test('Zweispaltensatz: jede Spalte ≥ Minimum, erst der Spaltenabstand, dann die Ränder', () => {
  const min = geo.MIN_COLUMN_WIDTH_MM;
  const colW = (l) => (geo.textBlockMm(l).width - l.columnGapMm) / 2;
  // Abstand allein reicht: Ränder bleiben.
  const a = validateConfig({ layout: { pageSize: 'A6', columns: 2, columnGapMm: 20, marginsMm: { top: 20, right: 20, bottom: 20, left: 20 } } });
  assert.ok(colW(a.layout) >= min - 0.01, `Spalte ${colW(a.layout)}`);
  assert.equal(a.layout.marginsMm.left, 20);
  assert.ok(a.layout.columnGapMm < 20);
  // Abstand reicht nicht: Ränder geben nach.
  const b = validateConfig({ layout: { pageSize: 'A6', columns: 2, columnGapMm: 10, marginsMm: { top: 20, right: 40, bottom: 20, left: 30 } } });
  assert.ok(colW(b.layout) >= min - 0.01, `Spalte ${colW(b.layout)}`);
  // Einspaltig unberührt, Defaults unberührt.
  const one = validateConfig({ layout: { pageSize: 'A6', columns: 1, columnGapMm: 20, marginsMm: { top: 20, right: 20, bottom: 20, left: 20 } } });
  assert.equal(one.layout.columnGapMm, 20);
  assert.deepEqual(validateConfig({ layout: { columns: 2 } }).layout.marginsMm, defaultConfig().layout.marginsMm);
  // Frontend warnt mit derselben Grenze.
  assert.equal(fe.MIN_COLUMN_WIDTH_MM, min);
  const cfg = { layout: { pageSize: 'A6', columns: 2, columnGapMm: 20, marginsMm: { top: 20, right: 20, bottom: 20, left: 20 }, bodyInsetMm: {} } };
  const w = fe.geometryWarnings(cfg, (k, p) => k + JSON.stringify(p));
  assert.ok(w.some(s => s.startsWith('pdfExport.layout.warnColumnWidth')), JSON.stringify(w));
});

test('Überschriften-Kette hebt keine Ebene über ihr Feld-Maximum; Round-Trip stabil', () => {
  const c = validateConfig({ font: { body: { sizePt: 40 } } });
  for (const [k, [, max]] of Object.entries(geo.HEADING_SIZE_RANGE)) assert.ok(c.font.heading.sizes[k] <= max, `${k} ${c.font.heading.sizes[k]} > ${max}`);
  const s = c.font.heading.sizes;
  const chain = [s.h1, s.h2, s.h3, s.h4, s.h5, s.h6];
  for (let i = 1; i < chain.length; i++) assert.ok(chain[i] <= chain[i - 1], `Kette ${chain}`);
  assert.deepEqual(validateConfig(c), c, 'zweites Speichern ändert nichts');
});

test('Formular-Maxima der Überschriften = Validator-Feldgrenzen (Drift)', () => {
  const html = readFileSync(new URL('../../public/partials/pdf-export-font.html', import.meta.url), 'utf8');
  const m = /x-for="lv in (\[\[.*?\]\])"/.exec(html);
  assert.ok(m, 'Heading-Grössenliste im Partial nicht gefunden');
  const list = JSON.parse(m[1].replace(/'/g, '"'));
  assert.deepEqual(Object.fromEntries(list.map(([k, lo, hi]) => [k, [lo, hi]])), geo.HEADING_SIZE_RANGE);
});

test('Font-Rolle code: Default + Validierung wie die übrigen Rollen', async () => {
  const d = defaultConfig().font.code;
  assert.deepEqual(d, { family: 'JetBrains Mono', weight: 400, sizePt: 9, lineHeight: 1.35, color: '#1a1a1a' });
  const c = validateConfig({ font: { code: { family: 'Lora', sizePt: 200, lineHeight: 9, color: 'x', evil: 1 } } }).font.code;
  assert.deepEqual(c, { family: 'Lora', weight: 400, sizePt: 72, lineHeight: 3, color: '#1a1a1a' });
  const { findDisallowedFont } = require('../../lib/font-fetch.js');
  assert.equal(findDisallowedFont(defaultConfig().font), null, 'JetBrains Mono muss in FONT_LIST stehen');
  const bad = findDisallowedFont({ code: { family: 'Comic Sans', weight: 400 } });
  assert.ok(bad && bad.role === 'code', JSON.stringify(bad));
});

test('coverSpec: neue Optionen mit Defaults, Barcode erbt den Impressum-Schalter', () => {
  const d = validateConfig({}).coverSpec;
  assert.equal(d.spineDirection, 'top-to-bottom');
  assert.equal(d.spineAuthor, false);
  assert.equal(d.barcode, true);
  assert.equal(validateConfig({ extras: { barcode: false }, coverSpec: { pageCount: 10 } }).coverSpec.barcode, false);
  assert.equal(validateConfig({ extras: { barcode: false }, coverSpec: { barcode: true } }).coverSpec.barcode, true);
  assert.equal(validateConfig({ coverSpec: { spineAuthor: true } }).coverSpec.spineAuthor, true);
  assert.deepEqual(validateConfig(defaultConfig()).coverSpec, defaultConfig().coverSpec);
});
