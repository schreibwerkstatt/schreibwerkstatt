// Ladefehler einer Karte: «noch nichts da» ist dann falsch. Der Leerzustand
// wartet auf `cardLoadFailed` (cards/card-lifecycle.js), daneben steht
// `@include card-load-failed` mit «Erneut versuchen».
//
// Neue Karte mit Leerzustand über Serverdaten → hier eintragen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../public/${p}`, import.meta.url), 'utf8');
const CARDS = ['szenen', 'orte', 'songs', 'ereignisse', 'snapshots', 'plot', 'figur-werkstatt', 'ideen-board',
  'sources', 'submissions', 'buchreview', 'stil-heatmap', 'tagebuch-rueckblick', 'recherche', 'motiv-tree', 'motiv-outline',
  'erzaehlprofil', 'fehler-heatmap', 'world-facts', 'wortschatz', 'share-links', 'druckreife'];

for (const name of CARDS) {
  test(`${name}: Ladefehler hat einen eigenen Zustand mit Wiederholung`, () => {
    const html = read(`partials/${name}.html`);
    assert.match(html, /@include card-load-failed/);
    assert.match(html, /cardLoadFailed && !cardLoading|=== 'loadFailed'/);
    // Ladefehler-Block per x-if mounten, nicht als zweites immer im DOM stehendes
    // .card-empty mit x-show: sonst sind zwei .card-empty gleichzeitig im DOM und
    // Selektoren auf `.card-empty` laufen in Playwrights Strict-Mode.
    const templates = [...html.matchAll(/<template\s+x-if="([^"]*(?:cardLoadFailed|loadFailed)[^"]*)"[^>]*>([\s\S]*?)<\/template>/g)];
    assert.equal(templates.length, 1, `${name}: genau ein <template x-if> mit cardLoadFailed/loadFailed erwartet`);
    assert.ok(templates[0][2].includes('@include card-load-failed'), `${name}: @include card-load-failed muss in diesem x-if-Template stehen`);
    assert.match(templates[0][2], /class="card-empty[^"]*"/, `${name}: .card-empty-Container gehoert in das x-if-Template`);
    assert.equal(html.split('@include card-load-failed').length - 1, 1, `${name}: doppeltes Include`);
    // Kein Leerzustand über derselben Liste ohne die Bremse.
    const empties = [...html.matchAll(/<(?:div|p) x-show="(!?[^"]*)"[^>]*class="(?:card-empty|muted-msg[^"]*)"/g)]
      .map((m) => m[1]).filter((c) => /length === 0|!\S+\.length|HasData\(\)/.test(c) && !/ > 0|\bcreating &&|\bimporting &&/.test(c)
        && !c.includes('statsLoading')); // Statistik je Lese-Link: eigener Lader, nicht der der Karte
    for (const c of empties) assert.match(c, /cardLoadFailed/, c);
  });
}

test('Text und Knopf stehen nur im Fragment', () => {
  assert.match(read('partials/card-load-failed.html'), /retryCardLoad\(\)/);
});
