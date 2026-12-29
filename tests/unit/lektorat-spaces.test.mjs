// Doppelte Leerzeichen: Regel (shared/space-rule.js), DOM-Seite, Übernahme-Pfad
// und der Server-Filter, der reine Leerzeichen-Befunde auslässt.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;

const require = createRequire(import.meta.url);
const { normalizeTypoInHtml } = await import('../../public/js/editor/shared/quote-normalize/api.js');
const { resolveQuoteStyle } = await import('../../public/js/editor/shared/quote-normalize.js');
const { resolveDashStyle } = await import('../../public/js/shared/dash-rule.js');
const { countInText, normalizeMatchText } = await import('../../public/js/utils/text-match.js');
const { postProcessFehler } = require('../../routes/jobs/lektorat-page.js');

const N = ' ';
const TYPO = { quote: resolveQuoteStyle('de', 'CH'), dash: resolveDashStyle('de', 'CH') };
// linkedom schreibt U+00A0 je nach Version als Entity.
const uebernehmen = (html) => normalizeTypoInHtml(html, TYPO).replace(/&nbsp;|&#160;/g, N);

test('Übernahme fasst sichtbare doppelte Leerzeichen zusammen', () => {
  assert.equal(uebernehmen(`<p>fröhlich${N} und</p>`), '<p>fröhlich und</p>');
  assert.equal(uebernehmen(`<p>auf die ${N}Couch</p>`), '<p>auf die Couch</p>');
  assert.equal(uebernehmen(`<p>Geil.${N}${N} Ich</p>`), '<p>Geil. Ich</p>');
});

test('Übernahme: auch über Inline-Tags hinweg, Auszeichnung bleibt', () => {
  assert.equal(uebernehmen(`<p>ein <em>${N}Wort</em> da</p>`), '<p>ein <em>Wort</em> da</p>');
});

test('Übernahme: das Leerzeichen nach Code, Bild und innerem Block bleibt', () => {
  for (const html of [
    `<p>der Befehl${N}<code>ls</code> zeigt</p>`,
    `<p>Bild${N}<img src="/x.png"> dann</p>`,
    `<p>Bild${N}<span><img src="/x.png"></span> dann</p>`,
    `<p>Anker${N}<a id="x"></a> dann</p>`,
    `<ul><li>eins${N}<ul><li>zwei</li></ul> drei</li></ul>`,
  ]) assert.equal(uebernehmen(html), html, html);
  assert.equal(uebernehmen(`<p>der${N} Befehl${N}<code>ls</code> zeigt${N} an</p>`), `<p>der Befehl${N}<code>ls</code> zeigt an</p>`);
});

test('Übernahme lässt gewollten und unsichtbaren Leerraum stehen', () => {
  for (const html of [
    `<p>50${N}m lang</p>`,                                        // einzelnes geschütztes
    `<p>${N} eingerückt</p>`,                                     // Zeilenanfang
    `<p>eins<br>${N} zwei</p>`,
    '<p>eine  Art</p>',                                           // rendert als ein Leerzeichen
    `<div class="poem">Halt ${N} ein</div>`,
    `<pre>x ${N} y</pre>`,
    `<p>tut weh.${N}\n\nIch brauche</p>`,                        // roher Umbruch aus einem Import
    `<p>so <code>a ${N} b</code></p>`,
    `<div class="msg-thread"><p class="msg-in">ja ${N} gut</p></div>`,
  ]) assert.equal(uebernehmen(html), html, html);
});

test('lange Leerzeichen-Läufe bleiben linear', async () => {
  const { collapseSpaces } = await import('../../public/js/shared/space-rule.js');
  const t0 = performance.now();
  for (const t of [`a${N.repeat(200000)}`, `a${N.repeat(200000)}b`, `a${N}  `.repeat(60000), ' '.repeat(200000)]) collapseSpaces(t);
  assert.ok(performance.now() - t0 < 1000);
});

const lauf = (fehler, text) => postProcessFehler(fehler, {
  text, locale: 'de-CH', validTypen: new Set(['grammatik', 'rechtschreibung', 'dialogformat']),
  neighbour: { text, excerpts: [] }, countInText, normText: normalizeMatchText, language: 'de', region: 'CH',
});

test('Server: reine Leerzeichen-Befunde entfallen, alle übrigen bleiben', () => {
  const text = `Sie sitzt auf die${N} Couch und schreib${N} ihm.\n\n«Komm», sagte er. «Ja.»`;
  const f = (original, korrektur) => ({ typ: 'grammatik', original, korrektur, erklaerung: 'x' });
  const out = lauf([
    f(`auf die${N} Couch`, 'auf die Couch'),
    f('auf die  Couch', 'auf die Couch'),          // Modell zitiert mit zwei gewöhnlichen
    f(`schreib${N} ihm`, 'schreibt ihm'),          // ändert auch ein Wort
    f('sagte er. «Ja.»', 'sagte er.\n\n«Ja.»'),    // Absatz, kein Leerzeichen
  ], text);
  assert.equal(out.leerzeichen, 2);
  assert.deepEqual(out.fehler.map(x => x.korrektur), ['schreibt ihm', 'sagte er.\n\n«Ja.»']);
});
