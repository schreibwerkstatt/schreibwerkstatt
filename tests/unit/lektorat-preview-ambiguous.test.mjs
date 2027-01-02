// Leseansicht-Vorschau (public/js/book/page-view.js#buildHighlightedHtml): ein
// angehakter Befund zeigt seine Korrektur als <ins> — ausser die Stelle steht
// mehrfach im Text. «Übernehmen» überspringt sie dann (checkAmbiguous); die
// Vorschau darf sie nicht als korrigiert zeigen.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
window.matchMedia = () => ({ matches: false, addEventListener() {} });

const { buildHighlightedHtml } = await import('../../public/js/book/page-view.js');

const ins = (html) => (html.match(/<ins class="lektorat-ins">([^<]*)<\/ins>/g) || []);

test('eindeutige Stelle, angehakt → Korrektur als <ins>', () => {
  const out = buildHighlightedHtml('<p>Er ging nach Hause.</p>', [{ typ: 'grammatik', original: 'ging nach', korrektur: 'lief nach' }], [true]);
  assert.equal(ins(out).length, 1);
});

test('mehrfache Stelle, angehakt → markiert, aber nicht als korrigiert', () => {
  const html = '<p>Er sagte er komme.</p><p>Sie sagte er komme nicht.</p>';
  const out = buildHighlightedHtml(html, [{ typ: 'grammatik', original: 'sagte er', korrektur: 'sagte, er' }], [true]);
  assert.match(out, /<mark class="lektorat-mark lektorat-mark--selected"/);
  assert.equal(ins(out).length, 0);
});

test('Befund und Chat-Vorschlag an derselben Stelle: nur der Befund ist markiert', () => {
  const html = '<p>Er ging langsam nach Hause und schlief.</p>';
  const befund = [{ typ: 'grammatik', original: 'ging langsam', korrektur: 'lief langsam' }];
  const chat = [{ msgIdx: 0, vIdx: 0, original: 'langsam nach Hause', ersatz: 'heim' }, { msgIdx: 0, vIdx: 1, original: 'schlief', ersatz: 'döste' }];
  const out = buildHighlightedHtml(html, befund, [false], chat);
  assert.match(out, /<mark class="lektorat-mark" data-error-idx="0">ging langsam<\/mark>/);
  assert.deepEqual(out.match(/data-chat-v-idx="\d"/g), ['data-chat-v-idx="1"'], 'der andere Vorschlag bleibt markiert');
});
