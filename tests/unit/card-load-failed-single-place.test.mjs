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
  'sources', 'submissions', 'buchreview', 'stil-heatmap', 'tagebuch-rueckblick', 'recherche', 'motiv-tree', 'motiv-outline'];

for (const name of CARDS) {
  test(`${name}: Ladefehler hat einen eigenen Zustand mit Wiederholung`, () => {
    const html = read(`partials/${name}.html`);
    assert.match(html, /@include card-load-failed/);
    assert.match(html, /cardLoadFailed && !cardLoading|=== 'loadFailed'/);
    // Kein Leerzustand über derselben Liste ohne die Bremse.
    const empties = [...html.matchAll(/<(?:div|p) x-show="(!?[^"]*)"[^>]*class="(?:card-empty|muted-msg[^"]*)"/g)]
      .map((m) => m[1]).filter((c) => /length === 0|!\S+\.length|HasData\(\)/.test(c) && !/ > 0|\bcreating &&|\bimporting &&/.test(c));
    for (const c of empties) assert.match(c, /cardLoadFailed/, c);
  });
}

test('Text und Knopf stehen nur im Fragment', () => {
  assert.match(read('partials/card-load-failed.html'), /retryCardLoad\(\)/);
});
