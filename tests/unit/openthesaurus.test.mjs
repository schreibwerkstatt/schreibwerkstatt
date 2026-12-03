// OpenThesaurus-Client (lib/openthesaurus.js): Grundform-Wahl, Hinweise,
// Bedeutungsgruppen, Ausfall, Cache. Netz per fetchImpl gestubbt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ot = require('../../lib/openthesaurus.js');

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// Antworten je Suchwort; zählt die Aufrufe.
function stubFetch(byWord) {
  const calls = [];
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams.get('q');
    calls.push(q);
    const r = byWord[q];
    if (r instanceof Error) throw r;
    if (typeof r === 'number') return jsonRes({}, r);
    return jsonRes(r || { synsets: [] });
  };
  return { fetchImpl, calls };
}

const syn = (...terms) => ({ terms: terms.map(t => (typeof t === 'string' ? { term: t } : t)) });

test('orderBaseforms: Grundform, die erst ohne Umlaut passt, nach hinten (fügte → fügen, nicht fugen)', () => {
  assert.deepEqual(ot.orderBaseforms('fügte', ['fugen', 'fügen']), ['fügen', 'fugen']);
  assert.deepEqual(ot.orderBaseforms('Häuser', ['Haus']), ['Haus']);
  assert.deepEqual(ot.orderBaseforms('ging', ['ging', 'gehen']), ['gehen']);
});

test('orderBaseforms: sonst bleibt die Reihenfolge der API (akzeptierte → akzeptieren vor akzeptiert)', () => {
  assert.deepEqual(ot.orderBaseforms('akzeptierte', ['akzeptieren', 'akzeptiert']), ['akzeptieren', 'akzeptiert']);
});

test('extractSynonyms: Gruppen ohne das Suchwort (unscharfer Treffer) und «…»-Bruchstücke fallen weg', () => {
  const data = { synsets: [
    syn('abdichten', 'ausfugen', 'fugen'),
    syn('nachgeben', '(sich) fügen', 'einlenken', 'Haus...'),
  ] };
  assert.deepEqual(ot.extractSynonyms(data, 'fügen').map(s => s.wort), ['nachgeben', 'einlenken']);
  assert.deepEqual(ot.extractSynonyms(data, 'fügen').map(s => s.gruppe), [0, 0]);
});

test('lookup: Grundform-Treffer tragen den Grundform-Hinweis auch neben einer Stilangabe', async () => {
  ot._resetCache();
  const { fetchImpl } = stubFetch({
    fügte: { synsets: [], baseforms: ['fugen', 'fügen'] },
    fügen: { synsets: [syn('fügen', 'verbinden', { term: 'zusammenstoppeln', level: 'umgangssprachlich' })] },
    fugen: { synsets: [syn('fugen', 'verfugen')] },
  });
  const r = await ot.lookup('fügte', { fetchImpl, baseFormHint: (l) => `Grundform: ${l}` });
  assert.equal(r.lemma, 'fügen');
  assert.deepEqual(r.synonyme.map(s => s.wort), ['verbinden', 'zusammenstoppeln']);
  assert.equal(r.synonyme[0].hinweis, 'Grundform: fügen');
  assert.equal(r.synonyme[1].hinweis, 'Grundform: fügen · umgangssprachlich');
});

test('lookup: Bedeutungsgruppen nummeriert, leere Gruppen übersprungen', async () => {
  ot._resetCache();
  const { fetchImpl } = stubFetch({
    akzeptieren: { synsets: [
      syn('akzeptieren', 'billigen'),
      syn('(jemanden als ...) akzeptieren'),
      syn('akzeptieren', 'billigen', 'annehmen'),
    ] },
  });
  const r = await ot.lookup('akzeptieren', { fetchImpl });
  assert.deepEqual(r.synonyme, [
    { wort: 'billigen', hinweis: '', gruppe: 0 },
    { wort: 'annehmen', hinweis: '', gruppe: 1 },
  ]);
});

test('lookup: Ausfall von OpenThesaurus wirft statt «keine Treffer»', async () => {
  ot._resetCache();
  await assert.rejects(ot.lookup('Haus', { fetchImpl: stubFetch({ Haus: 503 }).fetchImpl }), { code: 'THESAURUS_UNAVAILABLE' });
  await assert.rejects(ot.lookup('Haus', { fetchImpl: stubFetch({ Haus: new Error('ECONNRESET') }).fetchImpl }), { code: 'THESAURUS_UNAVAILABLE' });
});

test('lookup: echtes «nichts gefunden» bleibt eine leere Liste', async () => {
  ot._resetCache();
  const r = await ot.lookup('getimt', { fetchImpl: stubFetch({ getimt: { synsets: [], baseforms: [] } }).fetchImpl });
  assert.deepEqual(r, { synonyme: [], lemma: null });
});

test('lookup: wiederholte Anfrage kommt aus dem Cache', async () => {
  ot._resetCache();
  const { fetchImpl, calls } = stubFetch({ Haus: { synsets: [syn('Haus', 'Gebäude')] } });
  await ot.lookup('Haus', { fetchImpl });
  const r = await ot.lookup('Haus', { fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(r.synonyme[0].wort, 'Gebäude');
});
