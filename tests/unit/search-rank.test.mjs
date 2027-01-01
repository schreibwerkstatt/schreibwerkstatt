// Bester Treffer zuerst, solange in einer Listensuche etwas steht
// (public/js/search-rank.js, DESIGN.md «Filter-Bar»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rankByQuery } from '../../public/js/search-rank.js';
import { groupByChapter } from '../../public/js/chapter-groups.js';
import { faktenNachKategorie } from '../../public/js/cards/world-facts-groups.js';
import { buildMotifGroups } from '../../public/js/book/motiv/outline.js';
import { computeFilteredFiguren } from '../../public/js/cards/figuren-card.js';

const names = (l) => l.map(x => x.name);
const byName = (x) => [[x.name], [x.text]];

test('Name vor Nebenfeld, darin ganz › Wort › Wortanfang › Wortmitte, Gleichstand stabil', () => {
  const list = [
    { name: 'Bert', text: 'Bruder von Anna' }, { name: 'Johanna' }, { name: 'Annabelle' },
    { name: 'Tante Anna' }, { name: 'Anna' }, { name: 'Annalena' }, { name: 'Weg' },
  ];
  assert.deepEqual(names(rankByQuery(list, ' anna ', byName)),
    ['Anna', 'Tante Anna', 'Annabelle', 'Annalena', 'Johanna', 'Bert', 'Weg']);
  assert.equal(rankByQuery(list, '  ', byName), list, 'ohne Suche dieselbe Liste');
  assert.equal(list[0].name, 'Bert', 'Quelle unverändert');
});

test('Figuren: Relevanz schlägt die Sortierung, sie ordnet den Gleichstand und gilt ohne Suche', () => {
  const figuren = [
    { id: 1, name: 'Bert', beschreibung: 'liebt Anna' }, { id: 2, name: 'Anna Zorn' },
    { id: 3, name: 'Anna Abt' }, { id: 4, name: 'Anna' },
  ];
  const run = (suche) => names(computeFilteredFiguren(figuren, () => 0, { suche, sort: 'name' }));
  assert.deepEqual(run('anna'), ['Anna', 'Anna Abt', 'Anna Zorn', 'Bert']);
  assert.deepEqual(run(''), ['Anna', 'Anna Abt', 'Anna Zorn', 'Bert'].sort());
  assert.deepEqual(names(computeFilteredFiguren(figuren, () => 0, { suche: 'zorn', sort: 'name' })), ['Anna Zorn']);
});

test('Gruppen folgen ihrem besten Treffer', () => {
  const items = [{ id: 1, k: 'b' }, { id: 2, k: 'a' }, { id: 3, k: 'b' }];
  const ref = (x) => ({ key: x.k, rank: 0, idx: x.k === 'a' ? 0 : 1 });
  assert.deepEqual(groupByChapter(items, ref).list.map(x => x.id), [2, 1, 3]);
  assert.deepEqual(groupByChapter(items, ref, undefined, { ranked: true }).list.map(x => x.id), [1, 3, 2]);
  const keys = (o) => faktenNachKategorie(items, ['a', 'b'], x => x.k, o).map(g => g.key);
  assert.deepEqual(keys(), ['a', 'b']);
  assert.deepEqual(keys({ ranked: true }), ['b', 'a']);
  const groups = buildMotifGroups([{ id: 1, name: 'T1', position: 0 }, { id: 2, name: 'T2', position: 1 }],
    [{ id: 1, theme_id: 1, name: 'Eis', beschreibung: 'See' }, { id: 2, theme_id: 2, name: 'Seerose' }, { id: 3, theme_id: 2, name: 'See' }], 'see');
  assert.deepEqual(groups.map(g => g.motifs.map(m => m.id)), [[3, 2], [1]]);
});

test('jede Tabelle mit Suchfeld im selben Partial reicht ihren Suchtext durch', () => {
  const dir = join(import.meta.dirname, '../../public/partials');
  const bad = readdirSync(dir).filter(f => f.endsWith('.html')).filter((f) => {
    const src = readFileSync(join(dir, f), 'utf8');
    return src.includes('filter-search-input') && /sortableTable\(/.test(src) && !/query: \(\) =>/.test(src);
  });
  assert.deepEqual(bad, [], 'sortableTable ohne `query` (DESIGN.md «Filter-Bar»)');
});
