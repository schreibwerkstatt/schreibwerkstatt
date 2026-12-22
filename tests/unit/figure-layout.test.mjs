// Darstellung einer Abbildung (Grösse + Ausrichtung) und die Bildmasse am
// `<img>`: Markup-SSoT (figure-html.js), freistehende Import-Bilder, und was die
// Server-Ausgaben daraus machen (PDF-Walker, DOCX, WordPress, HubSpot).
//
// Lauf: `node --test tests/unit/figure-layout.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  buildFigureHtml, figureModel, applyFigureMeta, figureLayout, normalizeFigureLayout,
  wrapImageInFigure, FIGURE_SIZE_FRACTION,
} from '../../public/js/figure/figure-html.js';

const require_ = createRequire(import.meta.url);
const { parseHTML } = require_('linkedom');
const { parseHtmlToBlocks } = require_('../../lib/pdf-render/html-walker.js');

function dom(html) {
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  return document.getElementById('r');
}

test('buildFigureHtml: Darstellung als Klassen, Defaults ohne Klasse, Masse am img', () => {
  assert.match(buildFigureHtml({ src: '/x' }), /^<figure><img src="\/x" alt=""><figcaption>/);
  const html = buildFigureHtml({ src: '/x', size: 'medium', align: 'right', width: 1200, height: 800 });
  assert.match(html, /^<figure class="figure--medium figure--right"><img src="\/x" alt="" width="1200" height="800">/);
  // Masse nur paarweise; ungültige fallen weg.
  assert.ok(!buildFigureHtml({ src: '/x', width: 10 }).includes('width='));
  assert.ok(!buildFigureHtml({ src: '/x', width: -3, height: 'a' }).includes('width='));
});

test('normalizeFigureLayout: volle Breite ist immer mittig, Unbekanntes fällt auf Default', () => {
  assert.deepEqual(normalizeFigureLayout({ size: 'full', align: 'left' }), { size: 'full', align: 'center' });
  assert.deepEqual(normalizeFigureLayout({ size: 'riesig', align: 'oben' }), { size: 'full', align: 'center' });
  assert.deepEqual(normalizeFigureLayout({ size: 'small', align: 'left' }), { size: 'small', align: 'left' });
});

test('figureModel/applyFigureMeta: Darstellung lesen und setzen, fremde Klassen bleiben', () => {
  const r = dom('<figure class="wp-block-image figure--large"><img src="/a" alt=""><figcaption>K</figcaption></figure>');
  const fig = r.querySelector('figure');
  assert.deepEqual(figureLayout(fig), { size: 'large', align: 'center' });
  assert.equal(figureModel(fig).bare, false);

  assert.equal(applyFigureMeta(fig, { alt: '', credit: '', size: 'small', align: 'left' }), true);
  assert.equal(fig.getAttribute('class'), 'wp-block-image figure--small figure--left');
  // Gleicher Stand: keine Änderung gemeldet (Seite bleibt sauber).
  assert.equal(applyFigureMeta(fig, { alt: '', credit: '', size: 'small', align: 'left' }), false);
  // Ohne size/align im Patch bleibt die Darstellung.
  applyFigureMeta(fig, { alt: 'neu', credit: '' });
  assert.deepEqual(figureLayout(fig), { size: 'small', align: 'left' });
  // Zurück auf Default: Klassen weg, fremde bleiben.
  applyFigureMeta(fig, { alt: 'neu', credit: '', size: 'full', align: 'left' });
  assert.equal(fig.getAttribute('class'), 'wp-block-image');
});

test('freistehendes <img>: Modell, Ersatztext ohne Rahmen, Umwandlung in eine Abbildung', () => {
  const r = dom('<p data-bid="p1"><img src="/content/page-image/5" alt="alt"></p><p>Text <img src="/y"> mehr</p>');
  const lone = r.querySelector('img');
  const m = figureModel(lone);
  assert.equal(m.bare, true);
  assert.equal(m.src, '/content/page-image/5');
  // Nur alt: bleibt ein <img>.
  assert.equal(applyFigureMeta(lone, { alt: 'neu', credit: 'x' }), true);
  assert.equal(lone.getAttribute('alt'), 'neu');
  assert.equal(r.querySelector('figure'), null);

  // Allein im Absatz: die Abbildung ersetzt den Absatz.
  const fig = wrapImageInFigure(lone, r);
  assert.equal(r.firstElementChild, fig);
  assert.ok(fig.querySelector('img') === lone && fig.querySelector('figcaption'));

  // Mitten im Text: die Abbildung kommt hinter den Absatz, der Text bleibt.
  const inline = r.querySelector('p img');
  const fig2 = wrapImageInFigure(inline, r);
  assert.equal(fig2.previousElementSibling.tagName, 'P');
  assert.match(fig2.previousElementSibling.textContent, /Text\s+mehr/);
});

test('PDF-/DOCX-Walker: Bildblock trägt Breitenanteil und Ausrichtung', () => {
  const blocks = parseHtmlToBlocks('<figure class="figure--medium figure--right"><img src="/a.png"><figcaption>K</figcaption></figure><figure><img src="/b.png"></figure>');
  const imgs = blocks.filter(b => b.kind === 'image');
  assert.equal(imgs[0].widthFrac, FIGURE_SIZE_FRACTION.medium);
  assert.equal(imgs[0].align, 'right');
  assert.equal(imgs[1].widthFrac, 1);
  assert.equal(imgs[1].align, 'center');
  // Freistehendes Bild: keine Darstellung (PDF setzt es wie bisher links).
  const bare = parseHtmlToBlocks('<p><img src="/c.png"></p>').find(b => b.kind === 'image');
  assert.equal(bare.align, undefined);
});

test('DOCX: verkleinerte Abbildung schrumpft, Ausrichtung am Absatz', () => {
  const { imageParagraph } = require_('../../lib/export-builders/docx-images.js');
  const ctx = {
    pageImages: new Map([['/a', { data: Buffer.from([1]), type: 'png', width: 600, height: 300 }]]),
    brk: { take: () => false },
  };
  const { defaultConfig, contentWidthTwip } = require_('../../lib/docx-export-defaults.js');
  const cfg = defaultConfig();
  const maxPx = Math.floor(contentWidthTwip(cfg) / 15);
  const full = imageParagraph({ src: '/a', widthFrac: 1, align: 'center' }, ctx, cfg);
  const half = imageParagraph({ src: '/a', widthFrac: 0.5, align: 'left' }, ctx, cfg);
  assert.ok(full && half);
  const json = (p) => JSON.stringify(p);
  assert.equal(half.options.alignment, 'left');
  assert.equal(full.options.alignment, 'center');
  // Halbe Satzbreite: das 600-px-Bild schrumpft auf höchstens die Hälfte, Seitenverhältnis bleibt.
  const ext = (p) => /"cx":(\d+),"cy":(\d+)/.exec(json(p)) || assert.fail('kein Extent');
  const [, hw, hh] = ext(half).map(Number);
  const [, fw, fh] = ext(full).map(Number);
  assert.ok(600 > maxPx / 2, 'Fixture muss breiter sein als die halbe Satzbreite');
  assert.ok(hw < fw, 'halbe Breite schmaler als volle');
  assert.equal(Math.round(hw / hh), Math.round(fw / fh));
  assert.equal(imageParagraph({ src: '/fehlt' }, ctx, cfg), null);
});

test('WordPress: Ausrichtung als align, eigene Klassen reisen hin und zurück', async () => {
  const { appToWpHtml, wpToAppHtml } = require_('../../lib/wp-html.js');
  const out = appToWpHtml('<figure class="figure--small figure--left"><img src="https://x/a.jpg" alt="a"><figcaption>K</figcaption></figure>');
  assert.match(out, /<!-- wp:image \{"align":"left","className":"figure--small figure--left"\} -->/);
  assert.match(out, /<figure class="wp-block-image alignleft size-full figure--small figure--left">/);
  const back = await wpToAppHtml(out);
  assert.match(back, /<figure class="figure--small figure--left">/);
  // Ohne Darstellung: unverändert wie bisher.
  assert.match(appToWpHtml('<figure><img src="https://x/a.jpg" alt=""></figure>'), /<!-- wp:image -->\n<figure class="wp-block-image size-full">/);
});
