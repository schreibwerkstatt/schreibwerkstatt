// Stille Befunde und Schriftrollen des PDF-Renderers: fehlende Glyphen
// (`missingGlyphs`), Messen des tatsächlich gezeichneten Texts, unsichtbares
// abgeleitetes Fett, Code-Rolle mit Body-Rückfall, Codeblock-Leerraum,
// absolute Adressen eigener Manuskript-Bilder.
//
// Font-Loader und DB werden über den Require-Cache ersetzt — kein Netz, keine DB.
//
// Lauf: `node --test tests/unit/pdf-typeset-fonts-images.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function mock(rel, exports) {
  const p = require.resolve(rel);
  require.cache[p] = { id: p, filename: p, loaded: true, exports };
}

const FAMILIES = [
  { family: 'Testfam', category: 'serif', weights: [400, 700], styles: ['normal', 'italic'] },
  { family: 'Leicht', category: 'serif', weights: [400], styles: ['normal'] },
];
mock('../../lib/font-fetch.js', {
  FONT_LIST: FAMILIES,
  isAllowed: (f, w, s) => FAMILIES.some(x => x.family === f && x.weights.includes(Number(w)) && x.styles.includes(s)),
  fetchFont: async (f) => {
    if (!FAMILIES.some(x => x.family === f)) { const e = new Error('job.error.fontNotAllowed'); throw e; }
    return 'Helvetica';
  },
});
let publicBase = '';
mock('../../lib/public-url.js', { publicUrl: () => publicBase, absoluteUrl: (p) => publicBase + p });
const sharp = require('sharp');
const PNG = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#336699' } }).png().toBuffer();
const pageImages = new Map();
mock('../../db/page-images.js', { getPageImage: (id) => pageImages.get(id) || null });

const PDFDocument = require('pdfkit');
const { _registerFonts, _sanitizeAgainstFont, missingGlyphSet } = require('../../lib/pdf-render/fonts.js');
const { measureText } = require('../../lib/pdf-render/measure.js');
const { _codeText, renderVerse } = require('../../lib/pdf-render/block-quote.js');
const { _fetchImage } = require('../../lib/pdf-render/images.js');

function fontCfg(over = {}) {
  const r = (family, weight = 400) => ({ family, weight, sizePt: 10, lineHeight: 1.3, color: '#000000' });
  return {
    body: r('Testfam'), heading: r('Testfam'), title: r('Testfam'), subtitle: r('Testfam'), byline: r('Testfam'),
    dedication: r('Testfam'), imprint: r('Testfam'), year: r('Testfam'), toc: r('Testfam'), tocTitle: r('Testfam'),
    ...over,
  };
}

// Stub-Schrift: kennt ASCII und 'é', sonst nichts.
const stubFont = { glyphForCodePoint: (cp) => ({ id: (cp < 0x80 || cp === 0xe9) ? 1 : 0 }) };

test('Sanitizer sammelt verworfene Zeichen in missingGlyphs (eindeutig)', () => {
  const doc = { _font: { font: stubFont } };
  assert.equal(_sanitizeAgainstFont(doc, 'a☃b☃é'), 'abé');
  assert.deepEqual([...missingGlyphSet(doc)], ['☃']);
  // Ein festes Leerzeichen, das zum normalen wird, ist kein Verlust.
  _sanitizeAgainstFont(doc, 'x\u00a0y');
  assert.deepEqual([...missingGlyphSet(doc)], ['☃']);
});

test('measureText misst den gezeichneten (bereinigten) Text', () => {
  const doc = {
    _font: { font: stubFont },
    font() { return doc; }, fontSize() { return doc; },
    widthOfString: (s) => s.length,
  };
  assert.equal(measureText(doc, 'a☃b', 'body', 10), 2);
});

test('_registerFonts: Fett, das nicht schwerer ist als der Grundschnitt, wird gemeldet', async () => {
  const doc = new PDFDocument({ autoFirstPage: false });
  const res = await _registerFonts(doc, fontCfg({ body: { family: 'Testfam', weight: 700, sizePt: 10, lineHeight: 1.3 } }));
  const roles = res.fallbacks.map(f => f.role);
  assert.ok(roles.includes('body-bold'), JSON.stringify(res.fallbacks));
  assert.ok(res.missingGlyphs instanceof Set);
  // Gewöhnlicher Fall (400 → 700 vorhanden): nichts zu melden.
  const doc2 = new PDFDocument({ autoFirstPage: false });
  const ok = await _registerFonts(doc2, fontCfg());
  assert.ok(!ok.fallbacks.some(f => f.role === 'body-bold'), JSON.stringify(ok.fallbacks));
});

test('_registerFonts: Rolle "code" — fehlt sie im Profil, Body; unbekannte Familie fällt gemeldet auf Body', async () => {
  const doc = new PDFDocument({ autoFirstPage: false });
  const res = await _registerFonts(doc, fontCfg());
  assert.ok(doc._registeredFonts.code, 'code registriert');
  assert.ok(!res.fallbacks.some(f => f.role === 'code'));
  const doc2 = new PDFDocument({ autoFirstPage: false });
  const res2 = await _registerFonts(doc2, fontCfg({ code: { family: 'JetBrains Mono', weight: 400, sizePt: 9, lineHeight: 1.35 } }));
  assert.ok(doc2._registeredFonts.code);
  assert.ok(res2.fallbacks.some(f => f.role === 'code' && /JetBrains Mono/.test(f.requested)), JSON.stringify(res2.fallbacks));
});

test('Codeblock: jede Leerzeichenfolge bleibt erhalten (fest), in der Rolle "code"', async () => {
  assert.equal(_codeText('a  b    c d'), 'a \u00a0b \u00a0\u00a0\u00a0c d');
  const doc = new PDFDocument({ size: 'A5', margin: 50 });
  for (const k of ['body', 'code']) doc.registerFont(k, k === 'code' ? 'Courier' : 'Helvetica');
  const used = [];
  const origFont = doc.font.bind(doc);
  doc.font = (k, ...r) => { used.push(k); return origFont(k, ...r); };
  const drawn = [];
  const origText = doc.text.bind(doc);
  doc.text = (t, x, ...r) => { drawn.push({ t, x }); return origText(t, x, ...r); };
  await renderVerse(doc, { kind: 'pre', lines: [[{ text: 'x  =  1' }]] }, {
    font: { body: { sizePt: 10, lineHeight: 1.3 }, code: { sizePt: 9, lineHeight: 1.35 } },
  });
  assert.ok(used.includes('code'));
  // Monospace: die «1» steht genau sechs Zeichenbreiten hinter dem «x».
  const charW = 9 * 0.6;
  const x0 = drawn.find(d => d.t === 'x').x;
  const one = drawn.find(d => d.t.endsWith('1'));
  const lead = one.t.length - 1; // führende feste Leerzeichen im Stück
  assert.ok(Math.abs(one.x + lead * charW - (x0 + 6 * charW)) < 0.01, JSON.stringify(drawn));
});

test('absolute Adresse der eigenen Instanz löst ein Manuskript-Bild lokal auf (mit Buch-Prüfung)', async () => {
  pageImages.set(5, { image: PNG, book_id: 2 });
  publicBase = 'https://app.example.test';
  const own = await _fetchImage('https://app.example.test/content/page-image/5', new Map(), { bookId: 2 });
  assert.ok(own && own.width === 4, 'lokal aufgelöst');
  const foreignBook = await _fetchImage('https://app.example.test/content/page-image/5', new Map(), { bookId: 3 });
  assert.equal(foreignBook, null);
  // Ohne konfigurierte Basis-URL bleibt es ein Fremd-Link (kein DB-Zugriff).
  publicBase = '';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Object.assign(new Error('offline'), { code: 'X' }); };
  process.env.SSRF_SKIP_DNS_CHECK = '1';
  try {
    assert.equal(await _fetchImage('https://app.example.test/content/page-image/5', new Map(), { bookId: 2 }), null);
  } finally { globalThis.fetch = realFetch; }
});

// Trennbarkeit je Rolle: getrennt wird nur in Fliesstext und Verzeichnissen.
// Eine Schrift mit geteiltem Trennstrich-Glyph auf der Widmung oder in den
// Überschriften darf die Silbentrennung des Buchs nicht abschalten.
const hyphenDoc = (sharedKeys) => ({
  registerFont() {},
  font(key) {
    const shared = sharedKeys.some(k => key === k || key.startsWith(k + '-'));
    this._font = { font: { glyphForCodePoint: (cp) => ({ id: cp === 0xad ? (shared ? 5 : 6) : 5 }) } };
    return this;
  },
});

test('_registerFonts: geteilter Trennstrich-Glyph zählt nur in getrennten Rollen', async () => {
  const cfg = fontCfg({ dedication: { family: 'Leicht', weight: 400, sizePt: 10, lineHeight: 1.3 } });
  const none = await _registerFonts(hyphenDoc(['dedication', 'heading', 'title', 'footnote', 'code']), cfg);
  assert.deepEqual(none.hyphenationUnsafe, { body: [], bibliography: [] });
  const body = await _registerFonts(hyphenDoc(['body-italic']), cfg);
  assert.deepEqual(body.hyphenationUnsafe, { body: ['Testfam'], bibliography: [] });
  const bib = await _registerFonts(hyphenDoc(['bibliography']), cfg);
  assert.deepEqual(bib.hyphenationUnsafe, { body: [], bibliography: ['Testfam'] });
});
