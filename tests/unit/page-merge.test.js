'use strict';
// Server-Merge (lib/page-merge.js): Block-IDs von base/local/remote vor dem
// Merge abgleichen. Native Clients klonen `data-bid` beim Enter, und ihre Basis
// kann der eigene gesendete Stand sein — mit Dubletten oder ohne die IDs, die
// der Server beim Schreiben vergeben hat. Ohne Abgleich hielte der Merge pro ID
// nur einen Block und verlöre die übrigen still.

const test = require('node:test');
const assert = require('node:assert/strict');

const { mergeAgainstServer } = require('../../lib/page-merge');

const p = (bid, text) => `<p${bid ? ` data-bid="${bid}"` : ''}>${text}</p>`;
const texts = (html) => [...html.matchAll(/<p[^>]*>(.*?)<\/p>/g)].map((m) => m[1]);
const bids = (html) => [...html.matchAll(/data-bid="([^"]+)"/g)].map((m) => m[1]);
const merge = (base, local, remote) => mergeAgainstServer({ baseHtml: base, localHtml: local, remoteHtml: remote });

test('geklonte ID nach Enter: alle Absätze bleiben, fremde Änderung kommt dazu', async () => {
  const { html, conflicts } = await merge(
    p('a', 'Alt A') + p('q', 'Alt Q'),
    p('a', 'Alt A') + p('a', 'Neu 1') + p('a', 'Neu 2') + p('q', 'Alt Q'),
    p('a', 'Alt A') + p('q', 'Alt Q geändert'),
  );
  assert.deepEqual(conflicts, []);
  assert.deepEqual(texts(html), ['Alt A', 'Neu 1', 'Neu 2', 'Alt Q geändert']);
  assert.equal(new Set(bids(html)).size, 4, 'IDs eindeutig');
});

test('Enter am Absatzanfang: der Block mit dem Basistext behält die ID', async () => {
  const { html, conflicts } = await merge(
    p('a', 'Alt A') + p('q', 'Alt Q'),
    p('a', 'Davor') + p('a', 'Alt A') + p('q', 'Alt Q'),
    p('a', 'Alt A geändert') + p('q', 'Alt Q'),
  );
  assert.deepEqual(conflicts, []);
  assert.deepEqual(texts(html), ['Davor', 'Alt A geändert', 'Alt Q']);
});

test('Basis = eigener gesendeter Stand mit Dubletten: auf die Server-IDs abgebildet', async () => {
  const sent = p('a', 'Alt A') + p('a', 'Neu 1') + p('a', 'Neu 2') + p('q', 'Alt Q');
  const { html, conflicts } = await merge(
    sent,
    sent.replace('Neu 2', 'Neu 2 weiter'),
    p('a', 'Alt A') + p('s1', 'Neu 1') + p('s2', 'Neu 2') + p('q', 'Alt Q geändert'),
  );
  assert.deepEqual(conflicts, []);
  assert.deepEqual(texts(html), ['Alt A', 'Neu 1', 'Neu 2 weiter', 'Alt Q geändert']);
  const ids = bids(html);
  assert.deepEqual([ids[0], ids[1], ids[3]], ['a', 's1', 'q']);
  assert.equal(new Set(ids).size, 4);
});

test('Basis ohne IDs an neuen Blöcken: fremde Änderung daran gewinnt, nichts doppelt', async () => {
  const sent = p('a', 'Alt A') + p('', 'Neu 1') + p('q', 'Alt Q');
  const { html, conflicts } = await merge(
    sent,
    sent.replace('Alt Q', 'Alt Q lokal'),
    p('a', 'Alt A') + p('s1', 'Neu 1 fremd') + p('q', 'Alt Q'),
  );
  assert.deepEqual(conflicts, []);
  assert.deepEqual(texts(html), ['Alt A', 'Neu 1 fremd', 'Alt Q lokal']);
});

test('Antwort verloren: schon geschriebene neue Absätze werden nicht verdoppelt', async () => {
  const { html, conflicts } = await merge(
    p('a', 'Alt A') + p('q', 'Alt Q'),
    p('a', 'Alt A') + p('a', 'Neu 1') + p('a', 'Neu 2') + p('q', 'Alt Q'),
    p('a', 'Alt A') + p('s1', 'Neu 1') + p('q', 'Alt Q geändert'),
  );
  assert.deepEqual(conflicts, []);
  assert.deepEqual(texts(html), ['Alt A', 'Neu 1', 'Neu 2', 'Alt Q geändert']);
});

test('gleicher neuer Block an anderer Stelle bleibt eigener Block (Szenentrenner)', async () => {
  const { html, conflicts } = await merge(
    p('a', 'A') + p('b', 'B') + p('c', 'C'),
    p('a', 'A') + p('', '***') + p('b', 'B') + p('c', 'C'),
    p('a', 'A') + p('b', 'B') + p('s1', '***') + p('c', 'C'),
  );
  assert.deepEqual(conflicts, []);
  assert.deepEqual(texts(html), ['A', '***', 'B', '***', 'C']);
});

test('Server-Stand ohne IDs: Dubletten gehen trotzdem nicht verloren', async () => {
  const { html } = await merge(
    p('a', 'Alt A'),
    p('a', 'Alt A') + p('a', 'Neu 1'),
    '',
  );
  assert.deepEqual(texts(html), ['Neu 1'], 'fremd gelöscht, eigener neuer Absatz bleibt');
});

test('eindeutige IDs: Ergebnis zeichengleich zum Merge ohne Abgleich', async () => {
  const base = p('a', 'Eins &amp; &lt;zwei&gt;') + p('b', 'Drei');
  const { html, conflicts } = await merge(base, base.replace('Drei', 'Drei lokal'), base.replace('Eins', 'Eins fern'));
  assert.deepEqual(conflicts, []);
  assert.equal(html, p('a', 'Eins fern &amp; &lt;zwei&gt;') + p('b', 'Drei lokal'));
});

test('echte Kollision bleibt Konflikt mit der ID des Blocks', async () => {
  const { conflicts } = await merge(p('a', 'Alt'), p('a', 'Lokal'), p('a', 'Fern'));
  assert.deepEqual(conflicts, ['a']);
});
