// Wort-Popover im contenteditable sind keine Prosa: weder der LanguageTool-
// Textstrom noch die Stilmarkierungen duerfen ihren Text lesen. Sonst prueft
// LanguageTool bei offenem Stil-Popover dessen Meldung mit (und alle Offsets
// dahinter verrutschen), und die Stilmarkierung markiert Woerter im Popover.
// Lauf: node --test tests/unit/word-popover-skip.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
globalThis.NodeFilter = window.NodeFilter
  || { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
globalThis.HTMLElement = window.HTMLElement;

const { buildOffsetTable } = await import('../../public/js/cards/editor-spellcheck/mapping.js');
const { collectStyleRuns } = await import('../../public/js/editor/notebook/style-marks.js');

const POPOVER = (cls) => `<div class="word-popover ${cls}" contenteditable="false">`
  + '<div class="word-popover__header"><span class="word-popover__badge">Füllwort</span></div>'
  + '<p class="word-popover__message">Das Wort eigentlich ist ein Füllwort.</p></div>';

function makeRoot(fragment) {
  const { document: d } = parseHTML(`<!doctype html><html><body><div id="root">${fragment}</div></body></html>`);
  globalThis.document = d;
  return d.getElementById('root');
}

test('LanguageTool-Textstrom überspringt den Stil-Popover', () => {
  const root = makeRoot('<p>Hallo Welt.</p>' + POPOVER('style-popover'));
  const { text, positions } = buildOffsetTable(root);
  assert.equal(text, 'Hallo Welt.');
  assert.equal(positions.length, 1);
});

test('Stilmarkierungen lesen keinen Popover-Text (LanguageTool- wie Stil-Popover)', () => {
  for (const cls of ['style-popover', 'lt-popover']) {
    const root = makeRoot('<p>Hallo Welt.</p>' + POPOVER(cls));
    const { text, blocks } = collectStyleRuns(Array.from(root.children));
    assert.equal(text, 'Hallo Welt.', cls);
    assert.equal(blocks.length, 1, cls);
  }
});

test('Stilmarkierungen melden die Wörter übersprungener Verläufe und Tabellen als Lücke', () => {
  const root = makeRoot('<p>Davor.</p><div class="msg-thread"><p class="msg-name">Tom</p><p class="msg-in">bist du da?</p></div>'
    + '<table><tbody><tr><td>eins</td><td>zwei</td></tr></tbody></table><p>Danach.</p>' + POPOVER('style-popover'));
  const { text, gaps } = collectStyleRuns(Array.from(root.children));
  assert.equal(text, 'Davor.\nDanach.');
  assert.deepEqual(gaps, [{ at: 6, words: 4 }, { at: 6, words: 2 }]);
});
