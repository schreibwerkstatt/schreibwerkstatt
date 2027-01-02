// Unit-Tests fuer die Offset-Treue der Entity-Highlights (Notebook-Editor):
//   - buildRanges faltet die Gross-/Kleinschreibung laengenerhaltend, damit
//     Treffer-Offsets auch hinter laengenaendernden Zeichen (İ → i̇) auf den
//     Originaltext passen.
//   - locateOffsets bildet sortierte Treffer mit EINEM monotonen Zeiger auf
//     die Text-Nodes ab (Aufwand Nodes + Treffer, nicht Nodes × Treffer).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildRanges, containsWholeWord } = await import('../../public/js/editor/notebook/entities.js');
const { locateOffsets } = await import('../../public/js/shared/dom-text.js');

const F = (id, name) => ({ id, name, kind: 'figure' });

test('buildRanges: Treffer hinter İ liegen exakt auf dem Namen', () => {
  const text = 'In İstanbul traf İlker Lea. Lea lachte.';
  const out = buildRanges(text, [F(1, 'Lea'), F(2, 'İlker')]);
  assert.deepEqual(out.map(h => text.slice(h.start, h.end)), ['İlker', 'Lea', 'Lea']);
});

test('buildRanges: Name mit İ matcht case-insensitiv ohne Offset-Drift', () => {
  const text = 'Gestern İSTANBUL, heute Bern.';
  const out = buildRanges(text, [F(1, 'İstanbul'), F(2, 'Bern')]);
  assert.deepEqual(out.map(h => text.slice(h.start, h.end)), ['İSTANBUL', 'Bern']);
});

function countingNodes(values) {
  let reads = 0;
  const nodes = values.map(v => ({ get nodeValue() { reads++; return v; } }));
  const starts = [];
  let acc = 0;
  for (const v of values) { starts.push(acc); acc += v.length + 1; } // +1 = Block-Trenner
  return { nodes, starts, reads: () => reads };
}

test('locateOffsets: bildet Treffer auf (Node, Offset) ab, auch ueber Node-Grenzen', () => {
  const { nodes, starts } = countingNodes(['Lea ging', 'nach Bern.', 'Lea']);
  // full = "Lea ging\nnach Bern.\nLea"
  const out = locateOffsets(nodes, starts, [
    { start: 0, end: 3 }, { start: 14, end: 18 }, { start: 20, end: 23 },
  ]);
  assert.deepEqual(out.map(p => p && [nodes.indexOf(p.startNode), p.startOffset, nodes.indexOf(p.endNode), p.endOffset]), [
    [0, 0, 0, 3], [1, 5, 1, 9], [2, 0, 2, 3],
  ]);
});

test('locateOffsets: Aufwand linear in Nodes + Treffer', () => {
  const N = 400;
  const values = Array.from({ length: N }, (_, i) => `Absatz ${i} mit Lea.`);
  const { nodes, starts, reads } = countingNodes(values);
  const hits = values.map((v, i) => ({ start: starts[i] + v.indexOf('Lea'), end: starts[i] + v.indexOf('Lea') + 3 }));
  const out = locateOffsets(nodes, starts, hits);
  assert.equal(out.length, N);
  assert.ok(out.every((p, i) => p && p.startNode === nodes[i] && p.endNode === nodes[i]));
  assert.ok(reads() <= 4 * (N + hits.length), `nodeValue ${reads()}× gelesen — quadratisch?`);
});

test('locateOffsets: Treffer am Knotenanfang beginnt in seinem Knoten, nicht am Ende des vorigen', () => {
  // «Er war <strong>wirklich</strong> gut»: Inline-Knoten ohne Trenner.
  const nodes = ['Er war ', 'wirklich', ' gut'].map(nodeValue => ({ nodeValue }));
  const [p] = locateOffsets(nodes, [0, 7, 15], [{ start: 7, end: 15 }]);
  assert.deepEqual([p.startNode, p.startOffset, p.endNode, p.endOffset], [nodes[1], 0, nodes[1], 8]);
});

test('buildRanges: ß und ss treffen einander, die Marke deckt das Wort im Text', () => {
  const text = 'Strauß ging. Dann kam Strauss, nicht Straussberg. Bern.';
  for (const name of ['Strauß', 'Strauss']) {
    const out = buildRanges(text, [F(1, name), F(2, 'Bern')]);
    assert.deepEqual(out.map(r => text.slice(r.start, r.end)), ['Strauß', 'Strauss', 'Bern'], name);
  }
  assert.ok(containsWholeWord(text, 'STRAUSS'));
  assert.ok(!containsWholeWord('Straussberg', 'Strauß'));
});
