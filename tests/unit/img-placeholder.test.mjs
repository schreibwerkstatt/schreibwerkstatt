// Bildplatzhalter: Markup-SSoT (public/js/figure/img-placeholder-html.js),
// Push-Label + Zuruecklesen in beiden Blog-Serializern, Veroeffentlichen-Sperre
// (lib/sync/img-placeholder.js). Buchtyp-Weiche des Slash-Eintrags:
// tests/unit/notebook-toolbar.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseHTML } from 'linkedom';
import {
  buildImgPlaceholderHtml, hasImgPlaceholder, isImgPlaceholderEl, closestImgPlaceholderEl,
  imgPlaceholderText, markImgPlaceholdersAtomic, IMG_PLACEHOLDER_MAX_CHARS,
} from '../../public/js/figure/img-placeholder-html.js';

const require = createRequire(import.meta.url);
const { labelImgPlaceholders, imgPlaceholderBlocksPublish, stripImgPlaceholderLabels } = require('../../lib/sync/img-placeholder.js');
const { appToHubspotHtml, hubspotToAppHtml } = require('../../lib/hubspot-html.js');
const { appToWpHtml, wpToAppHtml } = require('../../lib/wp-html.js');

const APP = '<p>Text</p><p class="img-placeholder">Grafik Wertstrom</p>';

test('buildImgPlaceholderHtml: escaped, einzeilig, gedeckelt', () => {
  assert.equal(buildImgPlaceholderHtml('  a <b>\n & c '), '<p class="img-placeholder">a &lt;b&gt; &amp; c</p>');
  const long = buildImgPlaceholderHtml('x'.repeat(IMG_PLACEHOLDER_MAX_CHARS + 50));
  assert.equal(long.length, '<p class="img-placeholder"></p>'.length + IMG_PLACEHOLDER_MAX_CHARS);
});

test('hasImgPlaceholder: nur die Klasse am Absatz, auch zwischen anderen Klassen/Attributen', () => {
  assert.ok(hasImgPlaceholder('<p data-bid="a" class="x img-placeholder">y</p>'));
  assert.ok(hasImgPlaceholder("<p class='img-placeholder'>y</p>"));
  assert.ok(!hasImgPlaceholder('<p class="img-placeholderish">y</p>'));
  assert.ok(!hasImgPlaceholder('<div class="img-placeholder">y</div>'));
  assert.ok(!hasImgPlaceholder('<p>img-placeholder</p>'));
});

test('DOM-Helfer: finden, Text, atomar', () => {
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${APP}</div></body></html>`);
  const root = document.getElementById('r');
  const ph = root.querySelector('p.img-placeholder');
  assert.ok(isImgPlaceholderEl(ph));
  assert.ok(!isImgPlaceholderEl(root.querySelector('p')));
  assert.equal(closestImgPlaceholderEl(ph.firstChild, root), ph);
  assert.equal(imgPlaceholderText(ph), 'Grafik Wertstrom');
  markImgPlaceholdersAtomic(root);
  assert.equal(ph.getAttribute('contenteditable'), 'false');
});

test('Push-Label in der Buchsprache, Zuruecklesen ohne Label (HubSpot)', () => {
  const de = appToHubspotHtml(labelImgPlaceholders(APP, 'de-CH'));
  assert.equal(de, '<p>Text</p><p class="img-placeholder"><strong>🖼️ Bild einfügen:</strong> Grafik Wertstrom</p>');
  assert.equal(hubspotToAppHtml(de), APP);
  const en = appToHubspotHtml(labelImgPlaceholders(APP, 'en-US'));
  assert.match(en, /<strong>🖼️ Insert image:<\/strong> Grafik Wertstrom/);
  assert.equal(hubspotToAppHtml(en), APP);
});

test('Push-Label + Zuruecklesen (WordPress): Klasse als Gutenberg-className, Label faellt weg', async () => {
  const wp = appToWpHtml(labelImgPlaceholders(APP, 'de-CH'));
  assert.match(wp, /<!-- wp:paragraph \{"className":"img-placeholder"\} -->\n<p class="img-placeholder"><strong>🖼️ Bild einfügen:<\/strong> Grafik Wertstrom<\/p>/);
  const back = await wpToAppHtml(wp);
  assert.match(back, /<p class="img-placeholder">Grafik Wertstrom<\/p>/);
  assert.doesNotMatch(back, /Bild einfügen/);
});

test('stripImgPlaceholderLabels: nur ein fuehrendes Label, sonst unveraendert', () => {
  const { document } = parseHTML('<!doctype html><html><body><p class="img-placeholder">Ohne <strong>fett</strong></p><p><strong>X</strong> y</p></body></html>');
  stripImgPlaceholderLabels(document.body);
  assert.equal(document.body.innerHTML, '<p class="img-placeholder">Ohne <strong>fett</strong></p><p><strong>X</strong> y</p>');
});

test('Veroeffentlichen-Sperre: nur beim Veroeffentlichen/Planen und nur mit Platzhalter', () => {
  assert.equal(imgPlaceholderBlocksPublish({ publish: { mode: 'now' }, html: APP }), true);
  assert.equal(imgPlaceholderBlocksPublish({ publish: { mode: 'schedule' }, html: APP }), true);
  assert.equal(imgPlaceholderBlocksPublish({ publish: null, html: APP }), false);
  assert.equal(imgPlaceholderBlocksPublish({ publish: { mode: 'now' }, html: '<p>Text</p>' }), false);
});
