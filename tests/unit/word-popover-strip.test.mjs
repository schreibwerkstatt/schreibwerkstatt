// Wort-Popover im contenteditable: der Popover einer Stilmarkierung haengt wie
// der LanguageTool-Popover als `contenteditable="false"`-Insel IM Editier-Root
// (js/word-popover/word-popover.js). Wer bei offenem Popover speichert, darf
// sein Markup nicht als Inhalt persistieren — weder ueber den Client-Filter
// (Save + Dirty-Vergleich) noch ueber den Server-Sanitizer.
// Lauf: node --test tests/unit/word-popover-strip.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseHTML } from 'linkedom';

const require = createRequire(import.meta.url);

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
globalThis.HTMLElement = window.HTMLElement;
if (!window.matchMedia) {
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
}
// linkedom parst keine Fragmente: ganzes Dokument je Aufruf.
globalThis.DOMParser = class {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
};

const { stripLektoratMarks, normalizeForCompare } = await import('../../public/js/editor/shared/html-clean.js');
const { stripEditorUiArtefacts, cleanPageHtml } = require('../../lib/html-clean');

const STYLE_POPOVER = '<div class="word-popover style-popover style-popover--filler" role="dialog" contenteditable="false">'
  + '<div class="word-popover__header"><span class="word-popover__badge">Füllwort</span>'
  + '<button class="word-popover__close">×</button></div>'
  + '<p class="word-popover__message">«eigentlich» ist ein Füllwort.</p>'
  + '<div class="word-popover__choices"><button class="word-popover__choice">Entfernen</button></div>'
  + '</div>';

test('Client-Save: Stil-Popover fällt aus dem gespeicherten HTML', () => {
  const out = stripLektoratMarks('<p>Das ist eigentlich gut.</p>' + STYLE_POPOVER);
  assert.equal(out.indexOf('word-popover'), -1);
  assert.equal(out.indexOf('<button'), -1);
  assert.ok(out.includes('Das ist eigentlich gut.'));
});

test('Client-Dirty-Vergleich: offener Stil-Popover macht den Abschnitt nicht geändert', () => {
  const clean = '<p>Das ist eigentlich gut.</p>';
  assert.equal(normalizeForCompare(clean + STYLE_POPOVER), normalizeForCompare(clean));
});

test('Server: stripEditorUiArtefacts entfernt den Stil-Popover', () => {
  assert.equal(stripEditorUiArtefacts('<p>Das ist eigentlich gut.</p>' + STYLE_POPOVER), '<p>Das ist eigentlich gut.</p>');
});

test('Server: cleanPageHtml lässt kein Popover-Markup im Content', () => {
  const out = cleanPageHtml('<p>A</p>' + STYLE_POPOVER + '<p>B</p>');
  assert.equal(out, '<p>A</p><p>B</p>');
});
