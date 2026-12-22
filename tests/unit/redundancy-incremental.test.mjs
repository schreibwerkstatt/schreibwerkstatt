// Inkrementeller Scan des Redundanz-Radars (lib/redundancy.js, docs/redundanz.md
// «Nacht-Lauf»): geänderte Abschnitte gegen alle + übernommene Paare aus dem Pool
// müssen exakt das Ergebnis eines Vollscans liefern. Dazu Stempel, Pool und die
// Auswahl nach dem Lernmodell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  prepare, scanBlock, finalizePairs, pageStamps, changedPages, poolFromBest, seedFromPool,
  scanChangedBlock, splitLearnedPairs,
} = require('../../lib/redundancy.js');

// Deterministischer Pseudozufall, damit ein roter Lauf reproduzierbar ist.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const TEXT = 'Ein ausreichend langer Beispieltext für den Chunk, Variante ';

// Buch mit `pages` Abschnitten in `chapters` Kapiteln, je 1–3 Chunks. Vektoren
// liegen um wenige Grundrichtungen, damit es viele Treffer über der Schwelle gibt.
function makeBook(rand, pages = 24, chapters = 3) {
  const base = Array.from({ length: 4 }, () => Array.from({ length: 6 }, () => rand() - 0.5));
  const order = new Map();
  const chunks = [];
  for (let p = 0; p < pages; p++) {
    const id = 100 + p;
    order.set(id, { pos: p, chapterId: 1 + Math.floor(p * chapters / pages) });
    const n = 1 + Math.floor(rand() * 3);
    for (let ix = 0; ix < n; ix++) chunks.push(makeChunk(rand, base, id, ix));
  }
  return { order, chunks, base };
}
function makeChunk(rand, base, id, ix) {
  const b = base[Math.floor(rand() * base.length)];
  return { entity_id: id, chunk_ix: ix, text: TEXT + id + '/' + ix + '/' + rand(), vector: b.map(x => x + (rand() - 0.5) * 0.3) };
}
const sorted = (chunks, order) => chunks.slice().sort((x, y) =>
  (order.get(x.entity_id).pos - order.get(y.entity_id).pos) || (x.chunk_ix - y.chunk_ix));

function skipFor(order, dismissed = new Set()) {
  return (a, b) => {
    if (dismissed.has(a + ':' + b)) return true;
    const pa = order.get(a), pb = order.get(b);
    return Math.abs(pa.pos - pb.pos) === 1 && pa.chapterId === pb.chapterId;
  };
}
function fullScan(chunks, order, threshold, dismissed) {
  const { vecs, metas } = prepare(sorted(chunks, order));
  const best = new Map();
  scanBlock(vecs, metas, 0, vecs.length, threshold, best, { skipPair: skipFor(order, dismissed) });
  return { best, metas, vecs };
}
function incrementalScan(prev, chunks, order, threshold, dismissed) {
  const { vecs, metas } = prepare(sorted(chunks, order));
  const drop = changedPages(prev.stamps, pageStamps(metas, order));
  const isChanged = new Uint8Array(metas.length);
  const changedIdx = [];
  metas.forEach((m, i) => { if (drop.has(m.entity_id)) { isChanged[i] = 1; changedIdx.push(i); } });
  const best = new Map();
  const skipPair = skipFor(order, dismissed);
  seedFromPool(prev.pool, metas, drop, best, { skipPair });
  for (let c = 0; c < changedIdx.length; c += 2) {
    scanChangedBlock(vecs, metas, changedIdx, isChanged, c, Math.min(c + 2, changedIdx.length), threshold, best, { skipPair });
  }
  return { best, metas, drop };
}
const view = (best, metas) => finalizePairs(best, metas, { topK: 1e6 }).pairs
  .map(p => `${p.a_id}/${p.a_ix}:${p.b_id}/${p.b_ix}@${p.score.toFixed(5)}`).sort();
function snapshot(chunks, order, threshold, dismissed) {
  const { best, metas } = fullScan(chunks, order, threshold, dismissed);
  return { stamps: pageStamps(metas, order), pool: poolFromBest(best, 1e6).pool };
}

test('inkrementell == voll: Text eines Abschnitts geändert', () => {
  const rand = rng(7);
  const { order, chunks, base } = makeBook(rand);
  const prev = snapshot(chunks, order, 0.6);
  const changed = chunks.filter(c => c.entity_id !== 105).concat([makeChunk(rand, base, 105, 0), makeChunk(rand, base, 105, 1)]);
  const inc = incrementalScan(prev, changed, order, 0.6);
  assert.deepEqual([...inc.drop], [105]);
  const full = fullScan(changed, order, 0.6);
  assert.ok(view(full.best, full.metas).length > 10, 'Testbuch hat genug Treffer');
  assert.deepEqual(view(inc.best, inc.metas), view(full.best, full.metas));
});

test('inkrementell == voll: Abschnitt gelöscht, neu eingefügt (Nachbarn ändern sich)', () => {
  const rand = rng(11);
  const { order, chunks, base } = makeBook(rand);
  const prev = snapshot(chunks, order, 0.6);
  // 110 fällt weg, 999 kommt an Position 3 dazu: alle Positionen dahinter verschieben sich.
  const order2 = new Map();
  const ids = [...order.keys()].filter(id => id !== 110);
  ids.splice(3, 0, 999);
  ids.forEach((id, pos) => order2.set(id, { pos, chapterId: id === 999 ? order.get(ids[2]).chapterId : order.get(id).chapterId }));
  const chunks2 = chunks.filter(c => c.entity_id !== 110).concat([makeChunk(rand, base, 999, 0)]);
  const inc = incrementalScan(prev, chunks2, order2, 0.6);
  assert.ok(inc.drop.has(110) && inc.drop.has(999));
  assert.ok(inc.drop.size < 8, 'nur die Umgebung der Änderung wird neu gerechnet');
  const full = fullScan(chunks2, order2, 0.6);
  assert.deepEqual(view(inc.best, inc.metas), view(full.best, full.metas));
});

test('inkrementell: seither ignoriertes Paar fällt auch aus dem übernommenen Pool', () => {
  const rand = rng(3);
  const { order, chunks } = makeBook(rand);
  const prev = snapshot(chunks, order, 0.6);
  const [a, b] = prev.pool[0];
  const dismissed = new Set([a + ':' + b]);
  const inc = incrementalScan(prev, chunks, order, 0.6, dismissed);
  const full = fullScan(chunks, order, 0.6, dismissed);
  assert.equal(inc.drop.size, 0);
  assert.ok(!inc.best.has(a + ':' + b));
  assert.deepEqual(view(inc.best, inc.metas), view(full.best, full.metas));
});

test('pageStamps: Inhalt, Kapitel und Nachbarn im selben Kapitel fliessen ein', () => {
  const metas = [
    { entity_id: 1, chunk_ix: 0, text: 'a' },
    { entity_id: 2, chunk_ix: 0, text: 'b' },
    { entity_id: 3, chunk_ix: 0, text: 'c' },
  ];
  const order = new Map([[1, { pos: 0, chapterId: 9 }], [2, { pos: 1, chapterId: 9 }], [3, { pos: 2, chapterId: 8 }], [4, { pos: 3, chapterId: 8 }]]);
  const s = pageStamps(metas, order);
  assert.deepEqual(Object.keys(s).sort(), ['1', '2', '3', '4'], 'auch Abschnitte ohne Chunks');
  assert.match(s[2], /\|9\|1\|$/, 'Nachbar 3 liegt in einem anderen Kapitel');
  assert.match(s[4], /^-\|8\|3\|$/);
  const s2 = pageStamps([...metas.slice(0, 2), { entity_id: 3, chunk_ix: 0, text: 'C' }], order);
  assert.deepEqual([...changedPages(s, s2)], [3]);
  assert.deepEqual([...changedPages(s, { 1: s[1] })].sort(), [2, 3, 4], 'verschwundene Abschnitte zählen als geändert');
});

test('poolFromBest: kappt nach Score und meldet den Überlauf', () => {
  const best = new Map([
    ['1:2', { a_id: 1, a_ix: 0, b_id: 2, b_ix: 1, score: 0.81234567 }],
    ['1:3', { a_id: 1, a_ix: 0, b_id: 3, b_ix: 0, score: 0.9 }],
  ]);
  assert.deepEqual(poolFromBest(best, 5), { pool: [[1, 0, 3, 0, 0.9], [1, 0, 2, 1, 0.812346]], truncated: false });
  assert.deepEqual(poolFromBest(best, 1), { pool: [[1, 0, 3, 0, 0.9]], truncated: true });
});

test('splitLearnedPairs: abgelehntes Paar macht Platz, statt die Liste zu kürzen', () => {
  const learned = [
    { id: 1 }, { id: 2, learningAccepted: false }, { id: 3 }, { id: 4, learningAccepted: false, feedback: { label: 1 } }, { id: 5 },
  ];
  const r = splitLearnedPairs(learned, 3);
  assert.deepEqual(r.pairs.map(p => p.id), [1, 3, 4], '👍 hält ein abgelehntes Paar sichtbar; 5 rückt nicht vor 4');
  assert.deepEqual(r.hiddenPairs.map(p => p.id), [2]);
  assert.equal(r.hiddenCount, 1);
});
