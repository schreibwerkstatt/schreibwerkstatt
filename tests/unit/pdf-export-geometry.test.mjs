// Satzspiegel-Geometrie, Seitenzahl-Schätzung, Trim-Preset-Spiegelung und
// Export-Befunde der PDF-Export-Karte (pure Module neben pdf-export-card.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { defaultConfig } = require('../../lib/pdf-export-defaults');
const geo = await import('../../public/js/cards/pdf-export-geometry.js');
const presets = await import('../../public/js/cards/pdf-export-presets.js');
const { buildRenderWarnings } = await import('../../public/js/cards/pdf-export-warnings.js');

const t = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

test('viewBox der Vorschau ist im Partial als Literal gepinnt (PREVIEW_VB)', () => {
  const html = readFileSync(new URL('../../public/partials/pdf-export-satzspiegel.html', import.meta.url), 'utf8');
  const { w, h } = geo.PREVIEW_VB;
  assert.ok(html.includes(`viewBox="0 0 ${w} ${h}"`), 'viewBox im Partial weicht von PREVIEW_VB ab');
  assert.ok(!/:viewBox="/i.test(html), 'gebundenes :viewBox wirkt nicht (Parser schreibt klein)');
});

test('satzspiegelPreview: Doppelseite in der viewBox, Spiegelung tauscht Bund', () => {
  const cfg = defaultConfig();
  cfg.layout.mirrorMargins = true;
  cfg.layout.marginsMm = { top: 20, right: 30, bottom: 20, left: 15 };
  const g = geo.satzspiegelPreview(cfg);
  const [verso, recto] = g.pages;
  assert.ok(verso.x >= 0 && recto.x + recto.w <= geo.PREVIEW_VB.w + 0.01);
  // Recto: Bund (left 15) innen = links; Verso: Bund rechts.
  const rectoInner = recto.text.x - recto.x;
  const versoInner = (verso.x + verso.w) - (verso.text.x + verso.text.w);
  assert.ok(Math.abs(rectoInner - versoInner) < 0.05, 'Bund nicht gespiegelt');
  assert.equal(g.textWidthMm, 210 - 45);
  assert.equal(g.bleed, null);
  cfg.print.bleedMm = 3;
  assert.ok(geo.satzspiegelPreview(cfg).bleed);
});

test('geometryWarnings / headingChainViolations', () => {
  const cfg = defaultConfig();
  assert.deepEqual(geo.geometryWarnings(cfg, t), []);
  cfg.layout.pageSize = 'A6';
  cfg.layout.marginsMm = { top: 60, right: 40, bottom: 60, left: 40 };
  assert.equal(geo.geometryWarnings(cfg, t).length, 2);
  const h = defaultConfig();
  assert.deepEqual(geo.headingChainViolations(h), []);
  h.font.heading.sizes.h3 = 30;
  h.font.body.sizePt = 12;
  const v = geo.headingChainViolations(h);
  assert.ok(v.some(x => x.upper === 'h2' && x.lower === 'h3'));
  assert.ok(v.some(x => x.upper === 'h6' && x.lower === 'body'));
});

test('estimatePageCount: wächst mit Text und Schriftgrösse, gerade bei padToEvenPages', () => {
  const cfg = defaultConfig();
  assert.equal(geo.estimatePageCount(cfg, { chars: 0 }), 0);
  const a = geo.estimatePageCount(cfg, { chars: 500000, chapters: 20 });
  assert.ok(a > 100 && a < 400, `unplausibel: ${a}`);
  assert.equal(a % 2, 0);
  const big = defaultConfig();
  big.font.body.sizePt = 14;
  assert.ok(geo.estimatePageCount(big, { chars: 500000, chapters: 20 }) > a);
});

test('matchTrimPreset spiegelt den Zustand, bevorzugt den gewählten Dienst', () => {
  const cfg = defaultConfig();
  assert.equal(presets.matchTrimPreset(cfg), 'bod-210x297'); // A4 = BoD-A4
  cfg.layout.pageSize = 'custom';
  cfg.layout.customWidthMm = 120; cfg.layout.customHeightMm = 190;
  assert.equal(presets.matchTrimPreset(cfg), 'bod-120x190');
  assert.equal(presets.matchTrimPreset(cfg, 'tredition-120x190'), 'tredition-120x190');
  cfg.layout.customWidthMm = 111;
  assert.equal(presets.matchTrimPreset(cfg, 'tredition-120x190'), 'custom');
  // Dienst-Formate setzen passende Ränder.
  presets.applyTrimPreset(cfg, 'epubli-148x210');
  assert.equal(cfg.layout.customWidthMm, 148);
  assert.ok(cfg.layout.marginsMm.left >= 18);
  const opts = presets.trimPresetOptions(t);
  assert.ok(opts.every(o => o.group));
});

test('KDP: Aussenrand 9.53 mm mit Beschnitt, Schätzung gekennzeichnet', () => {
  const cfg = { print: { bleedMm: 3 }, extras: {},
    layout: { mirrorMargins: true, marginsMm: { left: 20, right: 8, top: 10, bottom: 10 } } };
  const w = presets.kdpMarginWarnings(cfg, t, 240);
  assert.ok(w.some(x => x.ok === false && x.text.includes('kdpWarnOuter') && x.text.includes('9.53')));
  const okCfg = { ...cfg, layout: { mirrorMargins: true, marginsMm: { left: 20, right: 10, top: 10, bottom: 10 } } };
  assert.ok(presets.kdpMarginWarnings(okCfg, t, 240).some(x => x.ok === true && x.text.includes('pagesEstimated')));
  assert.ok(w.some(x => x.text === 'pdfExport.print.kdpEstimateHint'));
  presets.applyKdpPreset(cfg, 240);
  assert.equal(cfg.layout.marginsMm.right, 9.53);
});

test('buildRenderWarnings: alle Befunde, beide Feldformen', () => {
  const all = buildRenderWarnings({
    pdfa: { requested: true, validatorAvailable: false },
    pdfx: { requested: false },
    coverInInterior: true,
    hyphenationDisabled: ['Source Serif 4'],
    renderWarnings: {
      footnoteFallback: true, footnoteOverflowPages: 3, xrefUnresolved: 2,
      fontFallbacks: [{ role: 'body', requested: 'X', used: 'Lora' }],
      dpiWarnings: [{}, {}], hyphenationDisabled: true, oversizeImages: 1,
    },
  }, t);
  const ids = all.map(w => w.id);
  for (const id of ['pdfaNoValidator', 'hyphenation', 'fontFallback0', 'footnoteFallback', 'footnoteOverflow', 'xrefUnresolved', 'lowRes', 'oversizeImages', 'coverInInterior']) {
    assert.ok(ids.includes(id), `${id} fehlt`);
  }
  // Array-Form von xrefUnresolved, alte Form lowResImages, leeres Result.
  const one = buildRenderWarnings({ renderWarnings: { xrefUnresolved: ['a'] } }, t)[0].text;
  assert.ok(one.startsWith('pdfExport.warn.xrefUnresolvedOne') && one.includes('"n":1'), one);
  assert.equal(buildRenderWarnings({ lowResImages: 2 }, t)[0].id, 'lowRes');
  assert.deepEqual(buildRenderWarnings({}, t), []);
  assert.equal(buildRenderWarnings({ pdfa: { requested: true, validatorAvailable: true, passed: false } }, t)[0].id, 'pdfaFailed');
});

test('buildRenderWarnings: Zähl-Befunde wählen die Einzahl-Variante', () => {
  const w = buildRenderWarnings({ renderWarnings: { footnoteOverflowPages: 1, oversizeImages: 3, dpiWarnings: [{}] } }, t);
  const byId = Object.fromEntries(w.map(x => [x.id, x.text]));
  assert.ok(byId.footnoteOverflow.startsWith('pdfExport.warn.footnoteOverflowOne '), byId.footnoteOverflow);
  assert.ok(byId.oversizeImages.startsWith('pdfExport.warn.oversizeImages '), byId.oversizeImages);
  assert.ok(byId.lowRes.startsWith('pdfExport.warn.lowResOne ') && byId.lowRes.includes('"dpi":300'), byId.lowRes);
});

test('buildRenderWarnings: neue Befunde (Bilder, Glyphen, Klappentext, PDF/A-Prüfung), Fehlen toleriert', () => {
  const w = buildRenderWarnings({
    pdfa: { requested: true, validatorAvailable: false, checkFailed: true },
    renderWarnings: { missingImages: 2, missingGlyphs: ['ʬ', '𝄞'], blurbShrunkPt: 8.5, blurbTruncated: true },
  }, t);
  const byId = Object.fromEntries(w.map(x => [x.id, x]));
  assert.ok(byId.pdfaCheckFailed && byId.pdfaCheckFailed.level === 'warn');
  assert.equal(byId.pdfaNoValidator, undefined, 'checkFailed hat Vorrang');
  assert.ok(byId.missingImages.text.startsWith('pdfExport.warn.missingImages ') && byId.missingImages.level === 'warn');
  assert.ok(byId.missingGlyphs.text.includes('ʬ 𝄞'));
  assert.equal(byId.blurbShrunk.level, 'info');
  assert.ok(byId.blurbShrunk.text.includes('"size":8.5'));
  assert.equal(byId.blurbTruncated.level, 'warn');
  assert.deepEqual(buildRenderWarnings({ renderWarnings: { missingImages: 0, missingGlyphs: [], blurbShrunkPt: null } }, t), []);
});

test('Satzspiegel-Vorschau: Kopfzeile beginnt 22 pt über dem Satzspiegel (wie chrome.js)', () => {
  const cfg = defaultConfig();
  cfg.layout.headerCenter = '{title}';
  const p = geo.satzspiegelPreview(cfg).pages[1];
  const s = p.w / 210;
  const expectedY = p.y + (cfg.layout.marginsMm.top - 22 * 25.4 / 72) * s;
  assert.ok(Math.abs(p.header.y - expectedY) < 0.02, `header.y ${p.header.y} ≠ ${expectedY}`);
  assert.ok(p.header.y + p.header.h <= p.frame.y + 0.01, 'Kopfzeile ragt in den Satzspiegel');
});

test('Seitenschätzung zählt kein Innen-Cover (Rückenbreite = gebundener Innenteil)', () => {
  const cfg = defaultConfig();
  cfg.print.padToEvenPages = false;
  const a = geo.estimatePageCount(cfg, { chars: 300000, chapters: 10 });
  cfg.cover.enabled = true;
  assert.equal(geo.estimatePageCount(cfg, { chars: 300000, chapters: 10 }), a);
});

test('estimateInputs: Unterkapitel zählen als Umbruch nur mit breakBeforeSubchapter', () => {
  const tree = [
    { type: 'chapter', id: 1, depth: 1, pages: [{ id: 1 }] }, { type: 'chapter', id: 2, depth: 2, parent_id: 1, pages: [{ id: 2 }] },
    { type: 'chapter', id: 3, depth: 3, parent_id: 2, pages: [{ id: 3 }] },
    { type: 'chapter', id: 4, depth: 1, pages: [{ id: 4 }] }, { type: 'chapter', id: 5, solo: true, depth: 1, pages: [{ id: 5 }] },
  ];
  const ts = { 1: { chars: 1 }, 2: { chars: 1 }, 3: { chars: 1 }, 4: { chars: 1 }, 5: { chars: 1 } };
  const cfg = defaultConfig();
  cfg.chapter.breakBeforeSubchapter = false;
  assert.equal(geo.estimateInputs(cfg, tree, ts).chapters, 3);
  cfg.chapter.breakBeforeSubchapter = true;
  assert.equal(geo.estimateInputs(cfg, tree, ts).chapters, 5);
  assert.equal(geo.estimateInputs(cfg, null, ts), null);
});

// Gemessen an echten Sätzen (lib/pdf-render): dieselben Eingänge, gezählte
// Innenteil-Seiten. Die Schätzung treibt Rückenbreite und KDP-Bundsteg, bis ein
// Export die echte Zahl liefert.
test('estimatePageCount trifft gesetzte Bücher auf ±15 % — über Schriften mit verschiedener natürlicher Zeilenhöhe', () => {
  const mk = (font, w, h, m, chapter) => {
    const cfg = defaultConfig();
    Object.assign(cfg.layout, { pageSize: 'custom', customWidthMm: w, customHeightMm: h, marginsMm: m });
    Object.assign(cfg.font.body, { paragraphGap: 0, ...font });
    Object.assign(cfg.chapter, chapter);
    Object.assign(cfg.toc, { depth: 1, includePages: false });
    return cfg;
  };
  const spectral = mk({ family: 'Spectral', sizePt: 10, lineHeight: 1.42 }, 125, 200, { top: 16, right: 14, bottom: 19, left: 18 }, { spaceBeforeMm: 34 });
  const crimson = mk({ family: 'Crimson Pro', sizePt: 10, lineHeight: 1.38 }, 120, 190, { top: 15, right: 13, bottom: 18, left: 17 }, { spaceBeforeMm: 38 });
  const garamond = mk({ family: 'EB Garamond', sizePt: 11.5, lineHeight: 1.5 }, 155, 230, { top: 24, right: 30, bottom: 38, left: 20 }, { spaceBeforeMm: 55, breakBefore: 'right-page' });
  const reise = { chars: 154413, chapters: 7, sections: 14, tocChapters: 7 };
  const roman = { chars: 1209721, chapters: 5, sections: 72, tocChapters: 5 };
  for (const [name, cfg, input, real] of [
    ['Spectral', spectral, reise, 134],
    ['Crimson Pro', crimson, reise, 102],
    ['EB Garamond', garamond, reise, 128],
    ['EB Garamond, grosser Roman', garamond, roman, 950],
  ]) {
    const n = geo.estimatePageCount(cfg, input);
    assert.ok(Math.abs(n / real - 1) <= 0.15, `${name}: geschätzt ${n}, gesetzt ${real}`);
  }
});

test('Schriftmasse decken die ganze Whitelist ab', async () => {
  require('../../db/migrations');
  const { listFonts } = require('../../lib/font-fetch');
  const { FONT_METRICS } = await import('../../public/js/cards/pdf-font-metrics.js');
  assert.deepEqual(Object.keys(FONT_METRICS).sort(), listFonts().map(f => f.family).sort());
});
