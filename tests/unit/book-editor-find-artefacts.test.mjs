// Bucheditor-Find/Replace: Anzeige-Artefakte inaktiver Blöcke (gerendertes
// Mermaid-SVG, Nummern-Badges der Beschriftungen) sind kein Manuskript — kein
// Treffer darin, und das Replace-Ergebnis in `block.html` enthält sie nicht.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { document, window } = parseHTML('<body></body>');
globalThis.document = document;
globalThis.window = globalThis.window || window;
globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4 };

const { filterArtefactMatch } = await import('../../public/js/editor/shared/find-artefacts.js');
const { cleanBlockHtml, bookEditorFindMethods } = await import('../../public/js/cards/book-editor/find.js');
const { collectMatches } = await import('../../public/js/editor/shared/text-find.js');

function block(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

const HTML = '<pre class="mermaid mermaid--rendered">graph TD; Knoten </pre>'
  + '<div class="mermaid-render"><svg><text> Knoten </text></svg></div>'
  + '<figure><figcaption><span class="xref-num">Abb. 1: </span>Knoten zeigt</figcaption></figure>';

test('Treffer im SVG, im ausgeblendeten Quelltext und im Nummern-Badge gelten als Artefakt', () => {
  const el = block(HTML);
  const matches = collectMatches(el, 'Knoten', {});
  const kept = matches.map(m => filterArtefactMatch(m, el)).filter(Boolean);
  // Nur der Legendentext bleibt: das SVG ist Bild, der Quelltext daneben ist
  // ausgeblendet, solange das Bild steht (Treffer wäre unsichtbar).
  assert.equal(matches.length, 3);
  assert.equal(kept.length, 1);
  assert.ok(kept.every(m => !m.startNode.parentElement.closest('.mermaid-render, .mermaid--rendered, .xref-num')));
  // Treffer direkt hinter dem Badge beginnt im Legenden-Node, nicht im Badge.
  assert.equal(kept[0].startNode.nodeValue, 'Knoten zeigt');
  assert.equal(kept[0].startOffset, 0);
});

test('Quelltext ohne Bild (aktiver Block) wird gefunden', () => {
  const el = block('<pre class="mermaid">graph TD; Knoten</pre>');
  const kept = collectMatches(el, 'Knoten', {}).map(m => filterArtefactMatch(m, el)).filter(Boolean);
  assert.equal(kept.length, 1);
});

test('Badge-Text "Abb." wird nicht gefunden', () => {
  const el = block(HTML);
  const kept = collectMatches(el, 'Abb. 1', {}).map(m => filterArtefactMatch(m, el)).filter(Boolean);
  assert.equal(kept.length, 0);
});

test('cleanBlockHtml: SVG, Render-Klasse und Badge fallen, Live-DOM bleibt', () => {
  const el = block(HTML);
  const out = cleanBlockHtml(el);
  assert.ok(!out.includes('mermaid-render'));
  assert.ok(!out.includes('mermaid--rendered'));
  assert.ok(!out.includes('xref-num'));
  assert.ok(out.includes('graph TD'));
  assert.ok(out.includes('Knoten zeigt'));
  // Das sichtbare Bild bleibt stehen.
  assert.ok(el.querySelector('.mermaid-render'));
  assert.ok(el.querySelector('.xref-num'));
});

test('_rescanFindPage: nur ein Abschnitt neu gesucht, Treffer der übrigen bleiben dieselben Objekte', () => {
  const root = document.createElement('div');
  root.innerHTML = '<div data-book-editor-page="1"><p>Anna und Anna</p></div>'
    + '<div data-book-editor-page="2"><p>Anna</p></div>'
    + '<div data-book-editor-page="3"><p>Anna</p></div>';
  const ctx = Object.assign(Object.create(bookEditorFindMethods), {
    $root: root, findTerm: 'Anna', findCaseSensitive: false, findWholeWord: false, findNameForms: false,
    findMatches: [], findIndex: -1,
    blocks: [1, 2, 3].map((id) => ({ kind: 'page', pageId: id })),
    _blockEl: (id) => root.querySelector(`[data-book-editor-page="${id}"]`),
  });
  ctx.recomputeFindMatches();
  assert.deepEqual(ctx.findMatches.map(m => m.pageId), [1, 1, 2, 3]);
  const others = ctx.findMatches.filter(m => m.pageId !== 1);
  root.querySelector('[data-book-editor-page="1"] p').textContent = 'Lena und Anna';
  ctx._rescanFindPage(1);
  assert.deepEqual(ctx.findMatches.map(m => m.pageId), [1, 2, 3]);
  assert.equal(ctx.findMatches[1], others[0]);
  assert.equal(ctx.findMatches[2], others[1]);
  // Abschnitt ohne Treffer bekommt neue: an seiner Stelle im Stream eingereiht.
  root.querySelector('[data-book-editor-page="2"] p').textContent = 'Anna Anna';
  ctx._rescanFindPage(2);
  assert.deepEqual(ctx.findMatches.map(m => m.pageId), [1, 2, 2, 3]);
  root.querySelector('[data-book-editor-page="2"] p').textContent = 'leer';
  ctx._rescanFindPage(2);
  assert.deepEqual(ctx.findMatches.map(m => m.pageId), [1, 3]);
  root.querySelector('[data-book-editor-page="2"] p').textContent = 'Anna';
  ctx._rescanFindPage(2);
  assert.deepEqual(ctx.findMatches.map(m => m.pageId), [1, 2, 3], 'eingereiht zwischen 1 und 3');
});
