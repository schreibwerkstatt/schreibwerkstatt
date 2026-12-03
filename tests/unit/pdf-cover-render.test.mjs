// Umschlag-PDF (Phase 4): Geometrie-Asserts auf den Bogen — Rückenbreite,
// MediaBox = Bleed + 2×Trim + Spine, TrimBox vorhanden, ein einzelner Bogen.
// Kein Pixel-Vergleich; Marker + Masse reichen.

import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('pdfx-cover');
await import('../../db/schema.js');
const { renderCoverBuffer, computeSpineMm } = await import('../../lib/pdf-cover-render.js');
const { defaultConfig } = await import('../../lib/pdf-export-defaults.js');
const { MM_TO_PT, _pageSize } = await import('../../lib/pdf-render/layout.js');

const book = { name: 'Test', created_by: { name: 'X' } };

function mediaBox(buf) {
  const m = buf.toString('binary').match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
  return m ? m.slice(1).map(Number) : null;
}
function pageCount(buf) {
  return (buf.toString('binary').match(/\/Type\s*\/Page(?!s)/g) || []).length;
}

test('computeSpineMm = paperBulkMmPer1000 × pageCount / 1000', () => {
  assert.equal(computeSpineMm({ pageCount: 200, paperBulkMmPer1000: 80 }), 16);
  assert.equal(computeSpineMm({ pageCount: 0, paperBulkMmPer1000: 80 }), 0);
  assert.equal(computeSpineMm({}), 0);
});

test('renderCoverBuffer: MediaBox = Bleed + 2×Trim + Spine, ein Bogen', async () => {
  const cfg = defaultConfig();
  cfg.print.bleedMm = 3;
  cfg.print.cropMarks = true;
  cfg.coverSpec.pageCount = 200;
  cfg.coverSpec.paperBulkMmPer1000 = 80;
  // Klappentext kommt buch-weit (book_publication → extras.description).
  cfg.extras.description = 'Klappentext über das Buch.';
  cfg.coverSpec.spineText = 'Test';

  const buf = await renderCoverBuffer({ book, profile: { config: cfg }, frontImageBuf: null, backImageBuf: null, lang: 'de' });
  assert.ok(buf.toString('binary').startsWith('%PDF'), 'kein PDF-Header');
  assert.equal(pageCount(buf), 1, 'Umschlag muss genau ein Bogen sein');

  const [trimW, trimH] = _pageSize(cfg.layout);
  const bleedPt = 3 * MM_TO_PT;
  const spinePt = 16 * MM_TO_PT;
  const box = mediaBox(buf);
  assert.ok(box, 'MediaBox fehlt');
  const expectedW = bleedPt + trimW + spinePt + trimW + bleedPt;
  const expectedH = bleedPt + trimH + bleedPt;
  assert.ok(Math.abs(box[2] - expectedW) < 1, `Bogenbreite ${box[2]} ≠ ${expectedW}`);
  assert.ok(Math.abs(box[3] - expectedH) < 1, `Bogenhöhe ${box[3]} ≠ ${expectedH}`);
  assert.match(buf.toString('binary'), /\/TrimBox/, 'TrimBox fehlt');
});

test('renderCoverBuffer: ohne Bleed kein TrimBox-Eintrag', async () => {
  const cfg = defaultConfig();
  cfg.print.bleedMm = 0;
  cfg.coverSpec.pageCount = 100;
  cfg.coverSpec.paperBulkMmPer1000 = 70;
  const buf = await renderCoverBuffer({ book, profile: { config: cfg }, frontImageBuf: null, backImageBuf: null, lang: 'de' });
  assert.equal(pageCount(buf), 1);
  assert.doesNotMatch(buf.toString('binary'), /\/TrimBox/);
});

// ── Klappentext einpassen, Norm, Titel, Barcode, Ruecken ─────────────────────
const { isbnToEan13 } = await import('../../lib/pdf-cover-render.js');
const { validateConfig } = await import('../../lib/pdf-export-defaults.js');

function coverCfg(over = {}) {
  const cfg = defaultConfig();
  cfg.layout.pageSize = 'A5';
  cfg.coverSpec.pageCount = 200;
  cfg.coverSpec.paperBulkMmPer1000 = 80;
  Object.assign(cfg.extras, over.extras || {});
  Object.assign(cfg.coverSpec, over.coverSpec || {});
  if (over.pdfa) cfg.pdfa = over.pdfa;
  return cfg;
}
const { inflateSync } = await import('node:zlib');
function contentStreams(buf) {
  const bin = buf.toString('binary');
  let out = '';
  for (const m of bin.matchAll(/\/FlateDecode\s*>>\s*stream\r?\n([\s\S]*?)endstream/g)) {
    try { out += inflateSync(Buffer.from(m[1], 'binary')).toString('latin1') + '\n'; } catch {}
  }
  return out;
}
const words = (n) => Array.from({ length: n }, (_, i) => 'Wort' + i).join(' ');

test('Klappentext: kurzer Text bleibt in Originalgrösse, keine Befunde', async () => {
  const meta = {};
  const buf = await renderCoverBuffer({ book, profile: { config: coverCfg({ extras: { description: words(30) } }) }, lang: 'de', meta });
  assert.equal(pageCount(buf), 1);
  assert.deepEqual(meta, {});
});

test('Klappentext: mittellang → Schrift verkleinert, ein Bogen, nicht gekürzt', async () => {
  const meta = {};
  const buf = await renderCoverBuffer({ book, profile: { config: coverCfg({ extras: { description: words(260) } }) }, lang: 'de', meta });
  assert.equal(pageCount(buf), 1, 'langer Klappentext darf keinen zweiten Bogen erzeugen');
  assert.ok(meta.blurbShrunkPt >= 8 && meta.blurbShrunkPt < 11, `blurbShrunkPt ${meta.blurbShrunkPt}`);
  assert.equal(meta.blurbTruncated, undefined);
});

test('Klappentext: zu lang → 8 pt und gekürzt, ein Bogen, über der Barcode-Fläche', async () => {
  const meta = {};
  const cfg = coverCfg({ extras: { description: words(3000), isbn: '978-3-16-148410-0' } });
  const buf = await renderCoverBuffer({ book, profile: { config: cfg }, lang: 'de', meta });
  assert.equal(pageCount(buf), 1);
  assert.equal(meta.blurbShrunkPt, 8);
  assert.equal(meta.blurbTruncated, true);
});

test('Umschlag: nicht getaggt, Titel in der Buchsprache, Norm aus pdfa.standard', async () => {
  const en = (await renderCoverBuffer({ book, profile: { config: coverCfg() }, lang: 'en' })).toString('binary');
  assert.doesNotMatch(en, /\/MarkInfo|\/StructTreeRoot/, 'Umschlag darf nicht als getaggt deklariert sein');
  const enUtf8 = Buffer.from(en, 'binary').toString('utf8');
  assert.ok(enUtf8.includes('Test — Cover'), 'englischer Titel fehlt (XMP dc:title)');
  assert.doesNotMatch(enUtf8, /Umschlag|pdfExport\./);
  // Legacy enabled=true, aber Standard 'none' → kein PDF/A-Subset.
  const none = (await renderCoverBuffer({ book, profile: { config: coverCfg({ pdfa: { standard: 'none', enabled: true, conformance: 'B' } }) }, lang: 'de' })).toString('binary');
  assert.doesNotMatch(none, /pdfaid:part/);
  const pdfa = (await renderCoverBuffer({ book, profile: { config: coverCfg({ pdfa: { standard: 'pdfa', enabled: false, conformance: 'B' } }) }, lang: 'de' })).toString('binary');
  assert.match(pdfa, /pdfaid:part/);
});

test('isbnToEan13: ISBN-10 → 978 + neue Prüfziffer, EAN-13 unverändert', () => {
  assert.equal(isbnToEan13('3-16-148410-X'), '9783161484100');
  assert.equal(isbnToEan13('0-306-40615-2'), '9780306406157');
  assert.equal(isbnToEan13('978-3-16-148410-0'), '9783161484100');
  assert.equal(isbnToEan13('978316148410'), '9783161484100');
  assert.equal(isbnToEan13('9783161484101'), null, 'falsche Prüfziffer');
  assert.equal(isbnToEan13(''), null);
});

test('Umschlag-Barcode: eigener Schalter, erbt sonst extras.barcode', async () => {
  // Barcode gezeichnet ⇔ die weisse Barcode-Fläche (50.8 × 30.48 mm = 144 × 86.4 pt) liegt im Stream.
  const has = async (over) => {
    const buf = await renderCoverBuffer({ book, profile: { config: coverCfg(over) }, lang: 'de' });
    return /144 86\.4 re/.test(contentStreams(buf));
  };
  assert.equal(await has({ extras: { isbn: '3-16-148410-X', barcode: true } }), true, 'ISBN-10 muss einen Barcode ergeben');
  assert.equal(await has({ extras: { isbn: '3-16-148410-X', barcode: true }, coverSpec: { barcode: false } }), false, 'coverSpec.barcode=false schaltet ab');
  assert.equal(await has({ extras: { isbn: '978-3-16-148410-0', barcode: false }, coverSpec: { barcode: true } }), true, 'unabhängig vom Impressum-Schalter');
  assert.equal(validateConfig({ extras: { barcode: false } }).coverSpec.barcode, false, 'erbt extras.barcode');
  assert.equal(validateConfig({ extras: { barcode: false }, coverSpec: { barcode: true } }).coverSpec.barcode, true);
});

test('Ruecken: Richtung + Autor validiert, Defaults unverändert', async () => {
  const d = validateConfig({});
  assert.equal(d.coverSpec.spineDirection, 'top-to-bottom');
  assert.equal(d.coverSpec.spineAuthor, false);
  assert.equal(validateConfig({ coverSpec: { spineDirection: 'bottom-to-top' } }).coverSpec.spineDirection, 'bottom-to-top');
  assert.equal(validateConfig({ coverSpec: { spineDirection: 'sideways' } }).coverSpec.spineDirection, 'top-to-bottom');
  const meta = {};
  const buf = await renderCoverBuffer({
    book, lang: 'de', meta,
    profile: { config: coverCfg({ extras: { authorName: 'Jane Doe' }, coverSpec: { spineText: 'Ein sehr langer Titel '.repeat(12), spineAuthor: true, spineDirection: 'bottom-to-top' } }) },
  });
  assert.equal(pageCount(buf), 1);
  // −90° = Rotationsmatrix «0 -1 1 0» im (komprimierten) Content-Stream.
  assert.match(contentStreams(buf), /(^|\s)0 -1 1 0 /);
});

test('renderCoverBuffer: abgebrochenes Signal → AbortError', async () => {
  const ac = new AbortController(); ac.abort();
  await assert.rejects(renderCoverBuffer({ book, profile: { config: coverCfg() }, lang: 'de', signal: ac.signal }), { name: 'AbortError' });
});
