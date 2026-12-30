// «Nach Kapitel gruppieren» (DESIGN.md „Nach Kapitel gruppieren", public/js/chapter-groups.js,
// partials/chapter-group-head.html): eine Regel und ein Kopf für alle Katalog-Listen.
//
// Geprueft wird:
//   1. Gruppierung: Buchfolge, «Mehrere Kapitel» und «Ohne Kapitel» am Schluss,
//      jede Gruppe zusammenhängend, Reihenfolge in der Gruppe bleibt.
//   2. `.entity-group-head` steht nur im gemeinsamen Partial, der Schalter-Text
//      nur in chapter-groups.js.
//   3. Buchfakten-Gruppen: jede mögliche Gruppe hat einen Klappzustand.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, htmlFiles, rel, stripHtmlComments, walk } from './_helpers/scan.mjs';
import { chapterRef, groupByChapter, ungrouped, chapterGroupLabel, groupByChapterItem } from '../../public/js/chapter-groups.js';
import { faktenNachKapitel, faktenNachKategorie, faktenGruppenKeys } from '../../public/js/cards/world-facts-groups.js';

const NAMES = new Map([[10, 'Eins'], [20, 'Zwei'], [30, 'Drei']]);
const labels = { labelOf: (id) => NAMES.get(id) || '', idxOf: (id) => [...NAMES.keys()].indexOf(id) };
const refOf = (x) => chapterRef(x.ch, { ...labels, name: x.name || '' });
const item = (id, ch, name) => ({ id, ch, name });

test('Gruppen in Buchfolge, mehrere/ohne am Schluss, Reihenfolge in der Gruppe bleibt', () => {
  const r = groupByChapter([item(1, []), item(2, [20]), item(3, [10, 20]), item(4, [10]), item(5, [20]), item(6, [10])], refOf);
  assert.deepEqual(r.list.map(x => x.id), [4, 6, 2, 5, 3, 1]);
  assert.deepEqual([...r.heads].map(([id, g]) => [id, g.kind, g.label, g.total]),
    [[4, 'kapitel', 'Eins', 2], [2, 'kapitel', 'Zwei', 2], [3, 'mehrere', '', 1], [1, 'ohne', '', 1]]);
});

test('gleichnamige Kapitel bleiben zwei Gruppen, doppelte IDs zählen einmal', () => {
  const same = (x) => chapterRef(x.ch, { labelOf: () => 'Einleitung', idxOf: (id) => id });
  assert.equal(groupByChapter([item(1, [1]), item(2, [2])], same).groups.length, 2);
  assert.equal(chapterRef([10, '10', null], labels).key, 'c10');
});

test('gelöschtes Kapitel: Name als Rückfall hinter den bekannten Kapiteln, sonst «ohne»', () => {
  const r = groupByChapter([item(1, [99], 'Weg'), item(2, [30]), item(3, [99]), item(4, [98], 'Fort'), item(5, [97], 'Weg')], refOf);
  assert.deepEqual(r.groups.map(g => [g.label, g.items.map(x => x.id)]),
    [['Drei', [2]], ['Weg', [1, 5]], ['Fort', [4]], ['', [3]]]);
});

test('ungrouped: flache Liste ohne Köpfe; Sammelgruppen übersetzt', () => {
  const list = [item(1, [10])];
  assert.equal(ungrouped(list).list, list);
  assert.equal(ungrouped(list).heads.size, 0);
  assert.equal(chapterGroupLabel({ kind: 'mehrere' }, k => k), 'chapterGroups.mehrere');
  assert.equal(chapterGroupLabel({ kind: 'kapitel', label: 'Eins' }, k => k), 'Eins');
  assert.deepEqual(groupByChapterItem({ on: undefined, base: true, toggle: null }, k => k),
    { kind: 'toggle', key: 'groupByChapter', base: true, on: false, toggle: null, tip: null, label: 'chapterGroups.toggle' });
});

test('Buchfakten: nach Kategorie oder Kapitel, Klappzustand für jede Gruppe', () => {
  const f = (id, kategorie, subjekt, chapter_ids) => ({ id, kategorie, subjekt, chapter_ids });
  const fakten = [f(1, 'ort', 'Haus', [20]), f(2, 'figur', 'Tom', [10]), f(3, 'ort', 'Tom', [20]), f(4, 'ort', 'haus', [20]), f(5, 'figur', '', []), f(6, 'figur', 'Tom', [10, 20])];
  assert.deepEqual(faktenNachKategorie(fakten, ['figur', 'ort', 'zeit'], x => x.kategorie).map(g => [g.key, g.kategorie, g.fakten.map(x => x.id)]),
    [['figur', 'figur', [2, 6, 5]], ['ort', 'ort', [1, 4, 3]]]);
  const kap = faktenNachKapitel(fakten, x => chapterRef(x.chapter_ids, labels));
  assert.deepEqual(kap.map(g => [g.key, g.kapitel.kind, g.fakten.map(x => x.id), [...g.folgen]]),
    [['c10', 'kapitel', [2], []], ['c20', 'kapitel', [1, 4, 3], [4]], ['mehrere', 'mehrere', [6], []], ['ohne', 'ohne', [5], []]]);
  const keys = faktenGruppenKeys(fakten, ['figur', 'ort']);
  for (const g of kap) assert.ok(keys.includes(g.key), g.key);
});

test('ein Kopf-Markup, ein Schalter-Text', () => {
  const html = htmlFiles().filter(f => /class="[^"]*\bentity-group-head\b/.test(stripHtmlComments(readFileSync(f, 'utf8')))).map(rel);
  assert.deepEqual(html, ['public/partials/chapter-group-head.html']);
  const js = walk(join(REPO_ROOT, 'public/js'), '.js').filter(f => readFileSync(f, 'utf8').includes("'chapterGroups.toggle'")).map(rel);
  assert.deepEqual(js, ['public/js/chapter-groups.js']);
});
