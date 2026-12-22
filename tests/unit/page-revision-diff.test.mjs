// Tests fuer page-revision-diff: htmlToPlainText-Normalisierung, parseBlocks
// und Side-by-Side-Diff-Rendering. diffLib (diffArrays) wird gemockt, damit der
// Test nicht von jsdiff abhaengt; der Wort-Diff innerhalb eines Absatzes laeuft
// ueber diff/word-diff.js und braucht keinen Mock (diffWords nur als Ausweichweg
// fuer zu grosse Absaetze).
import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlToPlainText, parseBlocks, renderSideBySide, renderInline } from '../../public/js/page-revision-diff.js';
// Echtes jsdiff (Server-Dependency) nur fuer die End-zu-End-Faelle unten, deren
// Aussage am Zusammenspiel von Block-Parse und Diff haengt.
import * as Diff from 'diff';

function mockDiffLib({ arrays = [], words = [] } = {}) {
  return {
    diffArrays: () => arrays,
    diffWords: () => words,
  };
}

test('htmlToPlainText: Tags raus, Whitespace gecollapsed', () => {
  assert.equal(htmlToPlainText('<p>Hallo  <em>Welt</em></p>'), 'Hallo Welt');
  assert.equal(htmlToPlainText('<h1>Titel</h1>\n<p>Text</p>'), 'Titel Text');
  assert.equal(htmlToPlainText(null), '');
  assert.equal(htmlToPlainText(''), '');
});

test('parseBlocks: extrahiert p/h*/li/blockquote/pre, ignoriert leere Bloecke', () => {
  const blocks = parseBlocks('<h1>Titel</h1><p>Erster Satz.</p><ul><li>A</li><li>B</li></ul>');
  assert.deepEqual(blocks, [
    { tag: 'h1', text: 'Titel' },
    { tag: 'p', text: 'Erster Satz.' },
    { tag: 'li', text: 'A' },
    { tag: 'li', text: 'B' },
  ]);
});

test('parseBlocks: ohne erkannte Bloecke → Fallback auf einen p-Block', () => {
  assert.deepEqual(parseBlocks('blosser text'), [{ tag: 'p', text: 'blosser text' }]);
  assert.deepEqual(parseBlocks(''), []);
});

test('renderSideBySide: identischer Inhalt → unchanged=true, html leer', () => {
  const lib = mockDiffLib({ arrays: [{ value: ['Hallo Welt'] }] });
  const out = renderSideBySide('<p>Hallo Welt</p>', '<p>Hallo Welt</p>', lib);
  assert.equal(out.unchanged, true);
  assert.equal(out.html, '');
});

test('renderSideBySide: gepaarter Change → zwei Zellen (left=del+eq, right=ins+eq)', () => {
  const lib = mockDiffLib({
    arrays: [
      { value: ['a'], removed: true },
      { value: ['b'], added: true },
    ],
    words: [
      { value: 'Hallo ' },
      { value: 'alte', removed: true },
      { value: 'neue', added: true },
      { value: ' Welt' },
    ],
  });
  const out = renderSideBySide('<p>Hallo alte Welt</p>', '<p>Hallo neue Welt</p>', lib);
  assert.equal(out.unchanged, false);
  // Linke Spalte: del+eq (kein ins)
  assert.match(out.html, /diff-cell--changed diff-cell--left/);
  assert.match(out.html, /<del class="diff-del">alte<\/del>/);
  // Rechte Spalte: ins+eq (kein del)
  assert.match(out.html, /diff-cell--changed diff-cell--right/);
  assert.match(out.html, /<ins class="diff-add">neue<\/ins>/);
  // Inline-eq erscheint auf beiden Seiten
  const eqCount = (out.html.match(/<span class="diff-eq">Hallo <\/span>/g) || []).length;
  assert.equal(eqCount, 2);
});

test('renderSideBySide: fehlende diffLib oder Methoden → wirft', () => {
  assert.throws(() => renderSideBySide('a', 'b', null), /diffLib/);
  assert.throws(() => renderSideBySide('a', 'b', {}), /diffLib/);
  assert.throws(() => renderSideBySide('a', 'b', { diffWords: () => [] }), /diffArrays/);
});

test('renderSideBySide: nur removed → links del, rechts empty', () => {
  const lib = mockDiffLib({ arrays: [{ value: ['alles weg'], removed: true }] });
  const out = renderSideBySide('<p>alles weg</p>', '', lib);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /diff-cell--removed diff-cell--left/);
  assert.match(out.html, /<del class="diff-del">alles weg<\/del>/);
  assert.match(out.html, /diff-cell--empty diff-cell--right/);
});

test('renderSideBySide: nur added → links empty, rechts ins', () => {
  const lib = mockDiffLib({ arrays: [{ value: ['alles neu'], added: true }] });
  const out = renderSideBySide('', '<p>alles neu</p>', lib);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /diff-cell--empty diff-cell--left/);
  assert.match(out.html, /diff-cell--added diff-cell--right/);
  assert.match(out.html, /<ins class="diff-add">alles neu<\/ins>/);
});

test('renderSideBySide: unveraenderter Stretch wird kollabiert mit skipLabel', () => {
  const lib = mockDiffLib({
    arrays: [
      { value: ['eq1', 'eq2'] },
      { value: ['change-old'], removed: true },
      { value: ['change-new'], added: true },
      { value: ['eq3', 'eq4'] },
    ],
    words: [
      { value: 'change-old', removed: true },
      { value: 'change-new', added: true },
    ],
  });
  const oldHtml = '<p>eq1</p><p>eq2</p><p>change-old</p><p>eq3</p><p>eq4</p>';
  const newHtml = '<p>eq1</p><p>eq2</p><p>change-new</p><p>eq3</p><p>eq4</p>';
  const out = renderSideBySide(oldHtml, newHtml, lib, { skipLabel: (n) => `skip:${n}` });
  assert.equal(out.unchanged, false);
  // Trail-/Lead-Context sichtbar
  assert.match(out.html, />eq2</);
  assert.match(out.html, />eq3</);
  // eq1 + eq4 ausserhalb des Context-Fensters
  assert.doesNotMatch(out.html, />eq1</);
  assert.doesNotMatch(out.html, />eq4</);
  assert.match(out.html, /diff-cell--skip/);
  assert.match(out.html, /skip:1/);
});

test('renderSideBySide: Heading-Block behaelt semantisches Tag in beiden Spalten', () => {
  const lib = mockDiffLib({
    arrays: [
      { value: ['Alter Titel'], removed: true },
      { value: ['Neuer Titel'], added: true },
    ],
    words: [
      { value: 'Alter', removed: true },
      { value: 'Neuer', added: true },
      { value: ' Titel' },
    ],
  });
  const out = renderSideBySide('<h1>Alter Titel</h1>', '<h1>Neuer Titel</h1>', lib);
  assert.match(out.html, /<h1 class="diff-cell diff-cell--h1 diff-cell--changed diff-cell--left">/);
  assert.match(out.html, /<h1 class="diff-cell diff-cell--h1 diff-cell--changed diff-cell--right">/);
});

test('renderSideBySide: parseBlocks-Miss → Plain-Text-Fallback rendert Change', () => {
  // Aenderung steckt in <div> (nicht in parseBlocks-BLOCK_TAGS). diffArrays
  // bekommt [] vs [] und meldet unchanged. Fallback muss htmlToPlainText
  // vergleichen und einen Change rendern, sonst Phantom-Rev unsichtbar.
  const lib = mockDiffLib({
    arrays: [],
    words: [
      { value: 'alt', removed: true },
      { value: 'neu', added: true },
    ],
  });
  const out = renderSideBySide('<div>alt</div>', '<div>neu</div>', lib);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /<del class="diff-del">alt<\/del>/);
  assert.match(out.html, /<ins class="diff-add">neu<\/ins>/);
});

test('renderSideBySide: identischer Plain-Text trotz Byte-Diff → unchanged', () => {
  // Sicherheitsnetz, dass Fallback nicht uebersensibel feuert. Beide
  // Bodies normalisieren zu identischem Plain-Text (trailing NBSP-Entity
  // wird via decode + \s+ collapsed entfernt).
  const lib = mockDiffLib({ arrays: [{ value: ['Hallo'] }] });
  const out = renderSideBySide('<p>Hallo</p>', '<p>Hallo&#160;</p>', lib);
  assert.equal(out.unchanged, true);
});

test('renderSideBySide: eq-Block erscheint identisch in beiden Spalten', () => {
  // Anker-Change zwingt eq-Block ins kollabierende Fenster.
  const lib = mockDiffLib({
    arrays: [
      { value: ['eq'] },
      { value: ['old'], removed: true },
      { value: ['new'], added: true },
    ],
    words: [
      { value: 'old', removed: true },
      { value: 'new', added: true },
    ],
  });
  const out = renderSideBySide('<p>eq</p><p>old</p>', '<p>eq</p><p>new</p>', lib);
  const leftEq = (out.html.match(/diff-cell--eq diff-cell--left">eq</g) || []).length;
  const rightEq = (out.html.match(/diff-cell--eq diff-cell--right">eq</g) || []).length;
  assert.equal(leftEq, 1);
  assert.equal(rightEq, 1);
});

// ── renderInline (Lesefluss, eine Spalte) ───────────────────────────────────────

test('renderInline: fehlende diffLib → wirft', () => {
  assert.throws(() => renderInline('a', 'b', null), /diffLib/);
  assert.throws(() => renderInline('a', 'b', { diffWords: () => [] }), /diffArrays/);
});

test('renderInline: identischer Inhalt → unchanged=true, html leer', () => {
  const lib = mockDiffLib({ arrays: [{ value: ['Hallo Welt'] }] });
  const out = renderInline('<p>Hallo Welt</p>', '<p>Hallo Welt</p>', lib);
  assert.equal(out.unchanged, true);
  assert.equal(out.html, '');
});

test('renderInline: gepaarter Change → eine Zeile mit del+ins inline (keine Spalten)', () => {
  const lib = mockDiffLib({
    arrays: [
      { value: ['a'], removed: true },
      { value: ['b'], added: true },
    ],
    words: [
      { value: 'Hallo ' },
      { value: 'alte', removed: true },
      { value: 'neue', added: true },
      { value: ' Welt' },
    ],
  });
  const out = renderInline('<p>Hallo alte Welt</p>', '<p>Hallo neue Welt</p>', lib);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /diff-line--change/);
  assert.match(out.html, /<del class="diff-del">alte<\/del>/);
  assert.match(out.html, /<ins class="diff-add">neue<\/ins>/);
  // Lesefluss: keine Side-by-Side-Zellen, eq-Wort als Plain-Text (kein span).
  assert.doesNotMatch(out.html, /diff-cell--(left|right)/);
  assert.match(out.html, /Hallo /);
});

test('renderInline: nur entfernt → del-Zeile', () => {
  const lib = mockDiffLib({ arrays: [{ value: ['alles weg'], removed: true }] });
  const out = renderInline('<p>alles weg</p>', '', lib);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /diff-line--del/);
  assert.match(out.html, /<del class="diff-del">alles weg<\/del>/);
});

test('renderInline: nur neu → ins-Zeile', () => {
  const lib = mockDiffLib({ arrays: [{ value: ['alles neu'], added: true }] });
  const out = renderInline('', '<p>alles neu</p>', lib);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /diff-line--add/);
  assert.match(out.html, /<ins class="diff-add">alles neu<\/ins>/);
});

test('renderInline: Heading behaelt semantisches Tag', () => {
  const lib = mockDiffLib({
    arrays: [
      { value: ['Alter Titel'], removed: true },
      { value: ['Neuer Titel'], added: true },
    ],
    words: [
      { value: 'Alter', removed: true },
      { value: 'Neuer', added: true },
      { value: ' Titel' },
    ],
  });
  const out = renderInline('<h1>Alter Titel</h1>', '<h1>Neuer Titel</h1>', lib);
  assert.match(out.html, /<h1 class="diff-line diff-line--change">/);
});

test('renderInline: parseBlocks-Miss → Plain-Text-Fallback rendert Change', () => {
  const lib = mockDiffLib({
    arrays: [],
    words: [
      { value: 'alt', removed: true },
      { value: 'neu', added: true },
    ],
  });
  const out = renderInline('<div>alt</div>', '<div>neu</div>', lib);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /<del class="diff-del">alt<\/del>/);
  assert.match(out.html, /<ins class="diff-add">neu<\/ins>/);
});

test('renderSideBySide: Rand-Whitespace ausserhalb der Marke, Satzzeichen als diff-mark--punct', () => {
  const lib = mockDiffLib({ arrays: [{ value: ['x'], removed: true }, { value: ['y'], added: true }] });
  const out = renderSideBySide('<p>neugierig," ich zeige alt</p>', '<p>neugierig,‹ich zeige</p>', lib);
  assert.match(out.html, /<del class="diff-del diff-mark--punct">&quot;<\/del><span class="diff-eq"> ich zeige <\/span>/);
  assert.match(out.html, /<ins class="diff-add diff-mark--punct">‹<\/ins>/);
  assert.match(out.html, / <\/span><del class="diff-del">alt<\/del>/);
});

test('parseBlocks: nur Blattbloecke — Container verdoppeln keinen Text', () => {
  const blocks = parseBlocks('<blockquote><p>Zitat eins</p><p>Zitat zwei</p></blockquote><ul><li><p>Punkt</p></li><li>Flach</li></ul>');
  assert.deepEqual(blocks, [
    { tag: 'p', text: 'Zitat eins' },
    { tag: 'p', text: 'Zitat zwei' },
    { tag: 'p', text: 'Punkt' },
    { tag: 'li', text: 'Flach' },
  ]);
});

test('parseBlocks: Tabellenzellen und Bildunterschriften sind Bloecke', () => {
  const blocks = parseBlocks('<table><tr><th>Kopf</th><td>Zelle</td></tr></table><figure><img src="a.png"><figcaption>Bildtext</figcaption></figure>');
  assert.deepEqual(blocks.map(b => b.text), ['Kopf', 'Zelle', 'Bildtext']);
});

test('parseBlocks: Bilder nur mit imageLabel, in Dokument-Reihenfolge', () => {
  const html = '<p>Vor <img src="/img/foto%20a.png?x=1"></p><p><img alt="Karte" src="k.png"></p><p>Nach</p>';
  assert.deepEqual(parseBlocks(html).map(b => b.text), ['Vor', 'Nach']);
  const withImg = parseBlocks(html, { imageLabel: (n) => `[${n}]` });
  assert.deepEqual(withImg, [
    { tag: 'p', text: 'Vor' },
    { tag: 'img', text: '[foto a.png]' },
    { tag: 'img', text: '[Karte]' },
    { tag: 'p', text: 'Nach' },
  ]);
});

test('renderSideBySide: Tabellenzelle geaendert → kein «unveraendert»', () => {
  const a = '<p>Kopf</p><table><tr><td>alt</td></tr></table>';
  const b = '<p>Kopf</p><table><tr><td>neu</td></tr></table>';
  const out = renderSideBySide(a, b, Diff);
  assert.equal(out.unchanged, false);
  assert.match(out.html, /diff-add[^>]*>neu</);
});

test('renderSideBySide: eingefuegtes Bild erscheint mit imageLabel', () => {
  const out = renderSideBySide('<p>A</p>', '<p>A</p><p><img src="x.png"></p>', Diff, { imageLabel: (n) => `Bild ${n}` });
  assert.equal(out.unchanged, false);
  assert.match(out.html, /diff-cell--img[\s\S]*Bild x\.png/);
});

test('renderSideBySide: reine Formatierung → unchanged (Tag-Grenze vor Satzzeichen)', () => {
  const out = renderSideBySide('<p>Text Absatz.</p>', '<p>Text <strong>Absatz</strong>.</p>', Diff);
  assert.equal(out.unchanged, true);
  assert.equal(renderInline('<p>Text Absatz.</p>', '<p>Text <strong>Absatz</strong>.</p>', Diff).unchanged, true);
});

// ── Container mit eigenem Text ───────────────────────────────────────────────
// Ein Listenpunkt mit Unterliste traegt eigenen Text vor dem Kind-Block; ein
// Blattblock-Parser ohne Containertext liess ihn ganz fallen.
const NESTED = '<ul><li>Punkt eins<ul><li>Unterpunkt</li></ul></li></ul><blockquote>Zitat direkt<p>Absatz</p></blockquote>';
const NESTED_BLOCKS = [
  { tag: 'li', text: 'Punkt eins' },
  { tag: 'li', text: 'Unterpunkt' },
  { tag: 'blockquote', text: 'Zitat direkt' },
  { tag: 'p', text: 'Absatz' },
];

test('parseBlocks: eigener Text eines Containers bleibt ein Block (Regex-Pfad)', () => {
  assert.deepEqual(parseBlocks(NESTED), NESTED_BLOCKS);
});

// Browser-DOMParser fuer den DOM-Pfad. linkedom parst ein Fragment nicht wie
// ein Browser (setzt <head>/<body> in das erste Element) — darum als ganzes
// Dokument.
async function useDomParser() {
  const { DOMParser: LinkedomParser } = await import('linkedom');
  globalThis.DOMParser = class {
    parseFromString(html, type) {
      return new LinkedomParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, type);
    }
  };
}

test('parseBlocks: eigener Text eines Containers bleibt ein Block (DOM-Pfad)', async () => {
  await useDomParser();
  try {
    assert.deepEqual(parseBlocks(NESTED), NESTED_BLOCKS);
    // Container ohne eigenen Text liefern weiter nur ihre Kinder.
    assert.deepEqual(parseBlocks('<blockquote><p>Eins</p></blockquote><ul><li><p>Zwei</p></li></ul>').map(b => b.text), ['Eins', 'Zwei']);
  } finally {
    delete globalThis.DOMParser;
  }
});

test('renderSideBySide: Aenderung am Listenpunkt mit Unterliste ist sichtbar, neben anderer Aenderung', () => {
  const a = '<p>Kopf alt</p><ul><li>Punkt eins<ul><li>Unterpunkt</li></ul></li></ul>';
  const b = '<p>Kopf neu</p><ul><li>Punkt zwei<ul><li>Unterpunkt</li></ul></li></ul>';
  const out = renderSideBySide(a, b, Diff);
  assert.match(out.html, /diff-add[^>]*>zwei</);
  assert.match(out.html, /diff-add[^>]*>neu</);
});

// ── Paarung nach Aehnlichkeit ────────────────────────────────────────────────
test('renderSideBySide: geloeschter Absatz + bearbeiteter Absatz → nach Inhalt gepaart', () => {
  const a = '<p>Erster Absatz wird gelöscht.</p><p>Zweiter Absatz alt.</p><p>Dritter</p>';
  const b = '<p>Zweiter Absatz neu.</p><p>Dritter</p>';
  const out = renderSideBySide(a, b, Diff);
  assert.match(out.html, /diff-cell--removed diff-cell--left"><del class="diff-del">Erster Absatz wird gelöscht\.<\/del>/);
  assert.match(out.html, /<del class="diff-del">alt<\/del>/);
  assert.match(out.html, /<ins class="diff-add">neu<\/ins>/);
  assert.doesNotMatch(out.html, /<ins class="diff-add">Zweiter<\/ins>/);
  const inline = renderInline(a, b, Diff).html;
  assert.match(inline, /diff-line--del"><del class="diff-del">Erster Absatz wird gelöscht\.<\/del>/);
});

test('renderSideBySide: genau ein geloeschter und ein neuer Block bleiben ein Paar, auch unaehnlich', () => {
  const out = renderSideBySide('<p>A</p><h2>Anfang</h2><p>Z</p>', '<p>A</p><h2>Beginn</h2><p>Z</p>', Diff);
  assert.match(out.html, /diff-cell--changed diff-cell--left/);
  assert.doesNotMatch(out.html, /diff-cell--removed/);
});

test('renderSideBySide: Absatz eingefuegt vor bearbeitetem Absatz → neu + Paar', () => {
  const a = '<p>Der Hund bellt laut im Hof.</p>';
  const b = '<p>Ganz neuer Einstieg hier.</p><p>Der Hund bellt leise im Hof.</p>';
  const out = renderSideBySide(a, b, Diff);
  assert.match(out.html, /diff-cell--added diff-cell--right"><ins class="diff-add">Ganz neuer Einstieg hier\.<\/ins>/);
  assert.match(out.html, /<del class="diff-del">laut<\/del>/);
});

// ── Formatierung sichtbar (opt-in ueber formatLabel) ─────────────────────────
test('renderSideBySide: Ueberschriften-Ebene geaendert → Formatierungs-Zeile statt unchanged', () => {
  const out = renderSideBySide('<h2>Titel</h2><p>Text</p>', '<p>Titel</p><p>Text</p>', Diff, { formatLabel: 'Formatierung' });
  assert.equal(out.unchanged, false);
  assert.match(out.html, /<h2 class="diff-cell diff-cell--h2 diff-cell--format diff-cell--left">Titel/);
  assert.match(out.html, /diff-cell--p diff-cell--format diff-cell--right">Titel<span class="diff-format-mark">Formatierung<\/span>/);
});

test('renderSideBySide: Fett/Link/Todo-Haken geaendert → Formatierungs-Zeile', () => {
  const opts = { formatLabel: 'F' };
  assert.equal(renderSideBySide('<p>Text Absatz.</p>', '<p>Text <strong>Absatz</strong>.</p>', Diff, opts).unchanged, false);
  assert.equal(renderSideBySide('<p><a href="https://a.ch">Link</a></p>', '<p><a href="https://b.ch">Link</a></p>', Diff, opts).unchanged, false);
  assert.equal(renderSideBySide('<ul><li class="todo">X</li></ul>', '<ul><li class="todo done">X</li></ul>', Diff, opts).unchanged, false);
});

test('renderSideBySide: nur Block-IDs, Attribut-Reihenfolge, Whitespace → weiter unchanged', () => {
  const a = '<p data-bid="a1" class="x y">Text  <em>eins</em></p>';
  const b = '<p class="y x" data-bid="b2">Text <em>eins</em></p>';
  assert.equal(renderSideBySide(a, b, Diff, { formatLabel: 'F' }).unchanged, true);
});

test('renderSideBySide: Formatierung im DOM-Pfad', async () => {
  await useDomParser();
  try {
    const opts = { formatLabel: 'F' };
    assert.equal(renderSideBySide('<h2 data-bid="1">T</h2>', '<h3 data-bid="1">T</h3>', Diff, opts).unchanged, false);
    assert.equal(renderSideBySide('<p data-bid="a" class="x y">T <em>e</em></p>', '<p class="y x" data-bid="b">T  <em>e</em></p>', Diff, opts).unchanged, true);
  } finally {
    delete globalThis.DOMParser;
  }
});

// ── Aufklappbare Luecken (opt-in ueber expandSkips) ──────────────────────────
test('renderSideBySide: expandSkips rendert die Luecke als Knopf + versteckte Zellen', () => {
  const a = '<p>eq1</p><p>eq2</p><p>alt</p><p>eq3</p><p>eq4</p>';
  const b = '<p>eq1</p><p>eq2</p><p>neu</p><p>eq3</p><p>eq4</p>';
  const out = renderSideBySide(a, b, Diff, { skipLabel: (n) => `skip:${n}`, expandSkips: true });
  assert.match(out.html, /<button type="button" class="diff-cell diff-cell--skip" data-diff-skip="0" aria-expanded="false">skip:1<\/button>/);
  assert.match(out.html, /<div class="diff-cell diff-cell--p diff-cell--eq diff-cell--left" data-diff-skip-cell="0" hidden>eq1<\/div>/);
  assert.match(out.html, /data-diff-skip-cell="1" hidden>eq4</);
});

test('toggleDiffSkip: Knopf blendet seine Zellen ein und wieder aus', async () => {
  await useDomParser();
  const { toggleDiffSkip } = await import('../../public/js/diff/diff-skip.js');
  globalThis.CSS = globalThis.CSS || { escape: (s) => String(s) };
  try {
    const a = '<p>eq1</p><p>eq2</p><p>alt</p><p>eq3</p><p>eq4</p>';
    const b = '<p>eq1</p><p>eq2</p><p>neu</p><p>eq3</p><p>eq4</p>';
    const { html } = renderSideBySide(a, b, Diff, { expandSkips: true });
    const doc = new DOMParser().parseFromString(`<div id="r">${html}</div>`, 'text/html');
    const root = doc.getElementById('r');
    const btn = root.querySelector('[data-diff-skip="0"]');
    const cells = () => [...root.querySelectorAll('[data-diff-skip-cell="0"]')];
    assert.ok(cells().every(c => c.hidden));
    assert.equal(toggleDiffSkip({ target: btn, currentTarget: root }), true);
    assert.ok(cells().every(c => !c.hidden));
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.ok([...root.querySelectorAll('[data-diff-skip-cell="1"]')].every(c => c.hidden), 'andere Luecke bleibt zu');
    toggleDiffSkip({ target: btn, currentTarget: root });
    assert.ok(cells().every(c => c.hidden));
    assert.equal(toggleDiffSkip({ target: root.querySelector('.diff-cell--changed'), currentTarget: root }), false);
  } finally {
    delete globalThis.DOMParser;
  }
});
