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
  assert.equal(r.synonyme[1].hinweis, 'Grundform: fügen, umgangssprachlich');
});

test('lookup: Verb-Grundform zieht nicht die Gruppe des Substantivs («mied» → «meiden», nicht «das Meiden»)', async () => {
  ot._resetCache();
  const { fetchImpl } = stubFetch({
    mied: { synsets: [], baseforms: ['meiden'] },
    meiden: { synsets: [syn('Umgehung', 'Vermeidung', 'Meiden'), syn('meiden', 'umgehen', 'scheuen')] },
  });
  const r = await ot.lookup('mied', { fetchImpl });
  assert.deepEqual(r.synonyme.map(s => [s.wort, s.gruppe]), [['umgehen', 0], ['scheuen', 0]]);
});

test('extractSynonyms: Gross-/Kleinschreibung nur beim kleingeschriebenen Suchwort, sonst wie gehabt', () => {
  const data = { synsets: [syn('Meiden', 'Umgehung'), syn('meiden', 'scheuen')] };
  assert.deepEqual(ot.extractSynonyms(data, 'meiden').map(s => s.wort), ['scheuen']);
  // Gross kann Satzanfang sein: beide Wortarten bleiben.
  assert.deepEqual(ot.extractSynonyms(data, 'Meiden').map(s => s.wort), ['Umgehung', 'scheuen']);
  // Klein geschrieben, aber nur als Substantiv geführt: lieber das als nichts.
  assert.deepEqual(ot.extractSynonyms({ synsets: [syn('Haus', 'Gebäude')] }, 'haus').map(s => s.wort), ['Gebäude']);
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

test('lookup: gleichzeitige Anfragen zum selben Wort teilen sich einen Abruf', async () => {
  ot._resetCache();
  let release;
  const gate = new Promise(r => { release = r; });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(new URL(url).searchParams.get('q'));
    await gate;
    return jsonRes({ synsets: [syn('Haus', 'Gebäude')] });
  };
  const a = ot.lookup('Haus', { fetchImpl });
  const b = ot.lookup('Haus', { fetchImpl });
  release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(calls.length, 1);
  assert.equal(ra.synonyme[0].wort, 'Gebäude');
  assert.equal(rb.synonyme[0].wort, 'Gebäude');
});

test('lookup: Abbruch eines Aufrufers trifft den geteilten Abruf nicht', async () => {
  ot._resetCache();
  let release;
  const gate = new Promise(r => { release = r; });
  const fetchImpl = async () => { await gate; return jsonRes({ synsets: [syn('Haus', 'Gebäude')] }); };
  const ac = new AbortController();
  const a = ot.lookup('Haus', { fetchImpl, signal: ac.signal });
  const b = ot.lookup('Haus', { fetchImpl });
  ac.abort();
  await assert.rejects(a, { name: 'AbortError' });
  release();
  assert.equal((await b).synonyme[0].wort, 'Gebäude');
});

test('Cache: ein Treffer frischt den Eintrag auf, verdrängt wird der am längsten ungenutzte', async () => {
  ot._resetCache();
  const { fetchImpl, calls } = stubFetch({});
  const max = ot._CACHE_MAX;
  for (let i = 0; i < max; i++) await ot.lookup(`w${i}`, { fetchImpl });
  await ot.lookup('w0', { fetchImpl });           // Treffer: w0 rückt nach hinten
  await ot.lookup('neu', { fetchImpl });          // verdrängt w1, nicht w0
  const before = calls.length;
  await ot.lookup('w0', { fetchImpl });
  assert.equal(calls.length, before, 'w0 kommt aus dem Cache');
  await ot.lookup('w1', { fetchImpl });
  assert.equal(calls.length, before + 1, 'w1 wurde verdrängt');
});

test('Cache: abgelaufener Eintrag wird beim Lesen entfernt und neu geholt', async () => {
  ot._resetCache();
  const { fetchImpl, calls } = stubFetch({ Haus: { synsets: [syn('Haus', 'Gebäude')] } });
  const realNow = Date.now;
  try {
    await ot.lookup('Haus', { fetchImpl });
    Date.now = () => realNow() + 25 * 60 * 60 * 1000;
    await ot.lookup('Haus', { fetchImpl });
    assert.equal(calls.length, 2);
    assert.equal(ot._cacheSize(), 1);
  } finally { Date.now = realNow; }
});

test('lookup: Schweizer ss findet die ß-Gruppe («gross» → «groß»), ohne «groß» selbst vorzuschlagen', async () => {
  ot._resetCache();
  const { fetchImpl, calls } = stubFetch({ gross: { synsets: [syn('bedeutend', 'groß', 'wichtig')] } });
  const r = await ot.lookup('gross', { fetchImpl });
  assert.deepEqual(r.synonyme.map(s => s.wort), ['bedeutend', 'wichtig']);
  assert.equal(r.lemma, null);
  assert.deepEqual(calls, ['gross']);
});

test('lookup: gibt es das Wort mit ss, zählt nur diese Gruppe («Masse», nicht «Maße»)', async () => {
  ot._resetCache();
  const { fetchImpl } = stubFetch({ Masse: { synsets: [syn('Masse', 'Menge'), syn('Maße', 'Abmessungen')] } });
  const r = await ot.lookup('Masse', { fetchImpl });
  assert.deepEqual(r.synonyme.map(s => s.wort), ['Menge']);
});

test('lookup: gebeugte Form mit ss sucht mit ß weiter («verliess» → «verließ» → «verlassen»)', async () => {
  ot._resetCache();
  const { fetchImpl, calls } = stubFetch({
    verließ: { synsets: [], baseforms: ['verlassen'] },
    verlassen: { synsets: [syn('verlassen', 'fortgehen')] },
  });
  const r = await ot.lookup('verliess', { fetchImpl });
  assert.equal(r.lemma, 'verlassen');
  assert.deepEqual(r.synonyme.map(s => s.wort), ['fortgehen']);
  assert.deepEqual(calls, ['verliess', 'verließ', 'verlassen']);
});

test('eszettVariants: jede ss-Stelle einzeln, gedeckelt; ohne ss nichts', () => {
  assert.deepEqual(ot.eszettVariants('heisst'), ['heißt']);
  assert.deepEqual(ot.eszettVariants('Fussmassen'), ['Fußmassen', 'Fussmaßen']);
  assert.deepEqual(ot.eszettVariants('Haus'), []);
});
