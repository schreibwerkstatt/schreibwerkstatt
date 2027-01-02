// Geteilter Find-Kern (public/js/editor/shared/text-find.js) — Match-Suche
// über Text-Node-Grenzen hinweg, Offset-Rückmapping, Ganzwort-Regel.
// Konsumenten: Notebook-Finder (editor/find.js, ein Root) und Bucheditor-
// Finder (cards/book-editor/find.js, N Block-Roots).
//
// DOM aus linkedom: `createTreeWalker` reicht für den Kern. `rangeOf` und die
// Highlight-Factory brauchen echte Range-/CSS-Highlight-APIs (linkedom hat
// keine) — die deckt die E2E-Ebene im Browser ab.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { document } = parseHTML('<body></body>');
globalThis.document = document;
globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4 };

const { collectMatches, collectTextNodes, nameFormReplacement } = await import('../../public/js/editor/shared/text-find.js');

// Baut einen Root aus HTML und liefert zusätzlich den konkatenierten Text,
// damit die Erwartungen als Offsets im Gesamttext lesbar bleiben.
function root(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

// Ein Match auf seinen tatsächlichen Text zurückauflösen (ohne Range-API):
// gültig, solange Start und Ende im selben Text-Node liegen.
function textOf(match) {
  assert.equal(match.startNode, match.endNode, 'Helper deckt nur Single-Node-Matches ab');
  return match.startNode.nodeValue.slice(match.startOffset, match.endOffset);
}

test('collectTextNodes: alle Text-Nodes in Dokumentreihenfolge', () => {
  const nodes = collectTextNodes(root('<p>Ein <b>Haus</b> steht</p><p>hier</p>'));
  assert.deepEqual(nodes.map(n => n.nodeValue), ['Ein ', 'Haus', ' steht', 'hier']);
});

test('collectMatches: leerer Term oder fehlender Root → keine Treffer', () => {
  assert.deepEqual(collectMatches(root('<p>Haus</p>'), ''), []);
  assert.deepEqual(collectMatches(null, 'Haus'), []);
});

test('collectMatches: case-insensitive per Default, case-sensitive auf Wunsch', () => {
  const el = root('<p>Haus haus HAUS</p>');
  assert.equal(collectMatches(el, 'haus').length, 3);
  assert.equal(collectMatches(el, 'haus', { caseSensitive: true }).length, 1);
  assert.equal(textOf(collectMatches(el, 'haus', { caseSensitive: true })[0]), 'haus');
});

test('collectMatches: Offsets zeigen auf den richtigen Text-Node', () => {
  const el = root('<p>Ein Haus</p><p>und ein Haus</p>');
  const [a, b] = collectMatches(el, 'Haus');
  assert.equal(textOf(a), 'Haus');
  assert.equal(a.startNode.nodeValue, 'Ein Haus');
  assert.equal(a.startOffset, 4);
  assert.equal(textOf(b), 'Haus');
  assert.equal(b.startNode.nodeValue, 'und ein Haus');
  assert.equal(b.startOffset, 8);
});

test('collectMatches: Treffer über Text-Node-Grenze hinweg (Inline-Markup)', () => {
  // «Haustür» steht im DOM als «Haus» + «tür» — der konkatenierte Stream findet
  // es trotzdem, Start und Ende landen in verschiedenen Nodes.
  //
  // Grenz-Semantik: liegt der Start-Offset exakt auf einer Node-Grenze, gewinnt
  // der FRÜHERE Node mit Offset == seiner Länge. Das ist dieselbe Position im
  // Dokument (Range.setStart akzeptiert offset === length) — nur eben nicht die
  // naheliegende Schreibweise. Beide Editoren mappen so; hier festgenagelt,
  // damit ein „Aufräumen" der Bedingung nicht unbemerkt die Ranges verschiebt.
  const el = root('<p>Die <b>Haus</b>tür</p>');
  const [m] = collectMatches(el, 'Haustür');
  assert.equal(m.startNode.nodeValue, 'Die ');
  assert.equal(m.startOffset, 4);
  assert.equal(m.startOffset, m.startNode.nodeValue.length, 'Position == Ende des früheren Nodes');
  assert.equal(m.endNode.nodeValue, 'tür');
  assert.equal(m.endOffset, 3);
});

test('collectMatches: wholeWord ignoriert Treffer mitten im Wort', () => {
  const el = root('<p>Haus Hausboot behaust</p>');
  assert.equal(collectMatches(el, 'Haus').length, 3);
  const whole = collectMatches(el, 'Haus', { wholeWord: true });
  assert.equal(whole.length, 1);
  assert.equal(whole[0].startOffset, 0);
});

test('collectMatches: wholeWord zählt Bindestrich und Apostroph als Wortzeichen', () => {
  // Eine Regel für beide Editoren (vorher: Notebook mit -/', Bucheditor ohne).
  // «Haus» ist damit in «Haus-Tür» KEIN Ganzwort-Treffer.
  assert.equal(collectMatches(root('<p>Haus-Tür</p>'), 'Haus', { wholeWord: true }).length, 0);
  assert.equal(collectMatches(root("<p>wir's</p>"), 'wir', { wholeWord: true }).length, 0);
  assert.equal(collectMatches(root('<p>Haus_2</p>'), 'Haus', { wholeWord: true }).length, 0);
  assert.equal(collectMatches(root('<p>(Haus)</p>'), 'Haus', { wholeWord: true }).length, 1);
});

test('collectMatches: überlappende Treffer werden nicht doppelt gezählt', () => {
  // «aa» in «aaaa» → 2 Treffer (0-2, 2-4), nicht 3.
  assert.equal(collectMatches(root('<p>aaaa</p>'), 'aa').length, 2);
});

test('collectMatches: Treffer am Textende terminiert die Schleife', () => {
  const el = root('<p>Ende</p>');
  const m = collectMatches(el, 'Ende');
  assert.equal(m.length, 1);
  assert.equal(m[0].endOffset, 4);
});

test('collectMatches: Absatzgrenze ist Wortgrenze (Ganzwort am Absatzende)', () => {
  // Ohne Trenner läse der Kern «Das HausDer Morgen» — «Haus» wäre kein Ganzwort.
  const el = root('<h2>Das Haus</h2><p>Der Morgen</p>');
  const [m] = collectMatches(el, 'Haus', { wholeWord: true });
  assert.ok(m, 'Ganzwort-Treffer am Ende der Überschrift');
  assert.equal(textOf(m), 'Haus');
  assert.equal(collectMatches(root('<ul><li>Haus</li><li>tür</li></ul>'), 'Haus', { wholeWord: true }).length, 1);
  assert.equal(collectMatches(root('<p>Haus<br>tür</p>'), 'Haus', { wholeWord: true }).length, 1);
});

test('collectMatches: kein Treffer über eine Absatzgrenze hinweg', () => {
  // Ersetzen über eine Grenze verschmölze die beiden Absätze.
  assert.equal(collectMatches(root('<p>Haus</p><p>tür</p>'), 'Haustür').length, 0);
  assert.equal(collectMatches(root('<div><p>Haus</p>tür</div>'), 'Haustür').length, 0);
  assert.equal(collectMatches(root('<table><tr><td>Haus</td><td>tür</td></tr></table>'), 'Haustür').length, 0);
});

test('collectMatches: Treffer am Absatzanfang beginnt im eigenen Absatz', () => {
  // Ohne Trenner fiele der Start auf das ENDE des vorigen Absatzes (Grenz-
  // Semantik oben: der frühere Node gewinnt) — Ersetzen hängte das neue Wort
  // dann an den vorigen Absatz und löschte nur im aktuellen.
  const el = root('<p>Ein Haus</p><p>Haus und <em>noch</em> ein Haus</p>');
  const ms = collectMatches(el, 'Haus');
  assert.equal(ms.length, 3);
  assert.equal(ms[1].startNode.nodeValue, 'Haus und ');
  assert.equal(ms[1].startOffset, 0);
  assert.equal(ms[2].startNode.nodeValue, ' ein Haus');
  assert.equal(ms[2].startOffset, 5);
});

// ── Namensformen (nur Bucheditor: Ersetzen beim Umbenennen einer Figur) ──────

test('collectMatches nameForms: Ganzwort plus Genitiv/Possessiv, Treffer deckt die Endung', () => {
  const el = root('<p>Anna, Annas Hand, Anna’s Hut, Anna\'s Tasche, Annabel, Anna-Lena.</p>');
  const ms = collectMatches(el, 'Anna', { nameForms: true, caseSensitive: true });
  assert.deepEqual(ms.map(textOf), ['Anna', 'Annas', 'Anna’s', 'Anna\'s']);
  assert.deepEqual(ms.map(m => m.suffix), ['', 's', '’s', '\'s']);
});

test('collectMatches nameForms: Name auf -s mit Apostroph-Genitiv', () => {
  const ms = collectMatches(root('<p>Hans’ Mantel und Hans\' Schuh, Hansi.</p>'), 'Hans', { nameForms: true });
  assert.deepEqual(ms.map(textOf), ['Hans’', 'Hans\'']);
});

test('collectMatches nameForms: schliessendes Anführungszeichen ist keine Genitiv-Endung', () => {
  const ms = collectMatches(root('<p>‘Komm, Anna’ und ging. Sie rief \'Anna\' laut.</p>'), 'Anna', { nameForms: true, caseSensitive: true });
  assert.deepEqual(ms.map(textOf), ['Anna', 'Anna']);
  assert.deepEqual(ms.map(m => m.suffix), ['', '']);
});

test('collectMatches withContext: Satzumfeld innerhalb des Absatzes', () => {
  const el = root('<p>Vorher.</p><p>Dann kam <b>Anna</b> herein.</p>');
  const [m] = collectMatches(el, 'Anna', { withContext: true });
  assert.equal(m.before, 'Dann kam ');
  assert.equal(m.text, 'Anna');
  assert.equal(m.after, ' herein.');
});

test('nameFormReplacement: Endung passt sich dem neuen Namen an', () => {
  assert.equal(nameFormReplacement('', 'Lena'), 'Lena');
  assert.equal(nameFormReplacement('s', 'Lena'), 'Lenas');
  assert.equal(nameFormReplacement('’s', 'Lena'), 'Lena’s');
  assert.equal(nameFormReplacement('\'s', 'Lena'), 'Lena\'s');
  // Deutscher Genitiv: Name auf s/ß/x/z bekommt den Apostroph, sonst das s.
  assert.equal(nameFormReplacement('s', 'Hans'), 'Hans’');
  assert.equal(nameFormReplacement('’', 'Lena'), 'Lenas');
  assert.equal(nameFormReplacement('\'', 'Max'), 'Max\'');
  assert.equal(nameFormReplacement('’', 'Fritz'), 'Fritz’');
});

test('collectMatches nameForms: ß und ss sind ein Name, die freie Suche bleibt wörtlich', () => {
  const el = root('<p>Strauß kam. Strauss’ Hut. Straussberg.</p>');
  const ms = collectMatches(el, 'Strauß', { nameForms: true, caseSensitive: true });
  assert.deepEqual(ms.map(textOf), ['Strauß', 'Strauss’']);
  assert.deepEqual(ms.map(m => m.suffix), ['', '’']);
  assert.deepEqual(ms.map(m => m.name), ['Strauß', 'Strauss']);
  assert.deepEqual(collectMatches(el, 'Strauß').map(textOf), ['Strauß']);
});
