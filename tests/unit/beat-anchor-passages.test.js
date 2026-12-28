'use strict';
// Beat-Verankerung: alle Passagen je Abschnitt (die beste zählt), Inhaltsangaben nur
// für die Reihenfolge, Promotion auch am ganzen Plan, Schreibfehler kostet nur seinen
// Beat, und die wahrscheinlichsten Stellen für Beats ohne Beleg.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('beat-anchor-passages');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const plot = require('../../db/plot');
const embed = require('../../lib/embed');
const rerank = require('../../lib/rerank');
const retrieval = require('../../lib/semantic-retrieval');

const USER = 'passagen@example.com';
const BOOK = 81391;
let hits = [];
let seen = null;
let throwFor = null;
retrieval.semanticQuery = async (_b, q, opts) => {
  seen = opts;
  if (throwFor && q.startsWith(throwFor)) throw new Error('weg');
  return hits;
};
retrieval.indexReady = () => true;
embed.isEnabled = () => true;

const { createJob, jobs } = require('../../routes/jobs/shared');
const { _anchorBeat, runBeatAnchorJob } = require('../../routes/jobs/beat-anchor');
const { beatCandidates } = require('../../lib/beat-search');

const beat = { id: 1, titel: 'Der Brief', beschreibung: 'Der Vater verbrennt ihn.', status: 'im_buch' };
const p = (id, ix, sem, rr, text = `Text ${id}/${ix}`, kind = 'page') =>
  ({ kind, entity_id: id, chunk_ix: ix, text, semScore: sem, rerankScore: rr });
const run = (b, min, opts) => _anchorBeat(BOOK, b, true, () => undefined, min, opts);

test.before(() => {
  appUsers.createUser({ email: USER });
  const now = new Date().toISOString();
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Buch', ?, ?)").run(BOOK, now, now);
  for (const id of [2001, 2002, 2003, 2004]) {
    db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, BOOK, `Abschnitt ${id}`, `<p>Text ${id}/0 steht hier. Text ${id}/1 steht auch hier.</p>`, id, now, now);
  }
});

test('alle Passagen eines Abschnitts gehen an die Suche, die beste zählt', async () => {
  hits = [p(1, 7, 0.52, 0.9), p(2, 0, 0.6, 0.5), p(1, 0, 0.7, 0.05)];
  const rows = await run(beat, 0.45, { promote: false });
  assert.ok(seen.perEntity > 16, 'nicht nur eine Passage je Abschnitt');
  assert.equal(seen.minChunkGap, 1);
  assert.deepEqual(rows.map(r => [r.pageId, r.rerankScore, r.score]), [[1, 0.9, 0.52], [2, 0.5, 0.6]]);
});

test('steht die beste Passage nicht mehr im Text, zählt die nächste desselben Abschnitts', async () => {
  hits = [p(1, 7, 0.6, 0.9, 'weg'), p(1, 0, 0.6, 0.4, 'da')];
  const rows = await run(beat, 0.45, { promote: false, snippetFor: async h => (h.text === 'weg' ? null : h.text) });
  assert.deepEqual(rows.map(r => [r.snippet, r.rerankScore]), [['da', 0.4]]);
});

test('Inhaltsangabe hebt ihren Abschnitt nach oben, belegt aber nichts', async () => {
  hits = [p(3, 0, 0.6, 0.95, 'Angabe', 'summary'), p(4, 0, 0.6, 0.9, 'Angabe', 'summary'), p(2, 0, 0.6, 0.5), p(3, 1, 0.6, 0.1)];
  const rows = await run(beat, 0.45, { promote: false, restrictTo: { page: [2, 3, 4], scene: [] } });
  assert.ok(seen.kinds.includes('summary'));
  assert.deepEqual(seen.restrictTo.summary, [2, 3, 4]);
  assert.deepEqual(rows.map(r => [r.kind, r.pageId, r.rerankScore]), [['page', 3, 0.1], ['page', 2, 0.5]]);
  await run({ ...beat, status: 'geplant' }, 0.55, { promote: true, rerankFloor: 0.7 });
  assert.ok(!seen.kinds.includes('summary'), 'Promotion sucht nur im Text');
});

test('gespeicherte Reihenfolge = Reihenfolge des Laufs', () => {
  const act = plot.createAct(BOOK, USER, { name: 'A' });
  const b = plot.createBeat(BOOK, act.id, USER, { titel: 'Ordnung', status: 'im_buch' });
  plot.replaceBeatOccurrences(b.id, BOOK, [
    { kind: 'page', pageId: 2003, score: 0.6, rerankScore: 0.1, snippet: 'a', source: 'semantic' },
    { kind: 'page', pageId: 2002, score: 0.6, rerankScore: 0.5, snippet: 'b', source: 'semantic' },
  ]);
  const e = plot.beatOccurrenceEntry(b.id);
  assert.deepEqual(e.top.map(o => o.page_id), [2003, 2002]);
  assert.equal(e.bestRerank, 0.5);
  plot.deleteBeat(b.id);
});

test('Promotion: auch der ganze Plan muss das Rerank-Tor bestehen', async () => {
  const orig = [rerank.isEnabled, rerank.rerank];
  let wert = 0.3;
  const gefragt = [];
  rerank.isEnabled = () => true;
  rerank.rerank = async (q, docs) => { gefragt.push(q); return docs.map((_, index) => ({ index, score: wert })); };
  try {
    const g = { ...beat, status: 'geplant' };
    const opts = { promote: true, rerankFloor: 0.7, rerankMargin: 0.15 };
    hits = [p(1, 0, 0.6, 0.83)];
    assert.deepEqual(await run(g, 0.55, opts), []);
    assert.match(gefragt[0], /Der Brief.*verbrennt/s);
    wert = 0.75;
    assert.deepEqual((await run(g, 0.55, opts)).map(r => r.pageId), [1]);
    gefragt.length = 0;
    assert.equal((await run({ ...g, beschreibung: '' }, 0.55, opts)).length, 1);
    assert.equal(gefragt.length, 0, 'ohne Beschreibung ist der Titel der ganze Plan');
  } finally { [rerank.isEnabled, rerank.rerank] = orig; }
});

test('Schreibfehler kostet nur seinen Beat, nicht den Lauf', async () => {
  const act = plot.createAct(BOOK, USER, { name: 'Lauf' });
  const b1 = plot.createBeat(BOOK, act.id, USER, { titel: 'Eins', status: 'im_buch' });
  const b2 = plot.createBeat(BOOK, act.id, USER, { titel: 'Zwei', status: 'im_buch' });
  hits = [p(2001, 0, 0.6, 0.5, 'Text 2001/0 steht hier.')];
  const orig = plot.replaceBeatOccurrences;
  plot.replaceBeatOccurrences = (id, ...rest) => {
    if (id === b1.id) throw new Error('FOREIGN KEY constraint failed');
    return orig(id, ...rest);
  };
  try {
    const id = createJob('beat-anchor', BOOK, USER, 'x');
    await runBeatAnchorJob(id, BOOK, USER);
    const j = jobs.get(id);
    assert.equal(j.status, 'done', JSON.stringify(j.error));
    assert.equal(j.result.failed, 1);
    assert.equal(plot.beatOccurrenceEntry(b2.id).count, 1);
  } finally { plot.replaceBeatOccurrences = orig; }
});

test('beatCandidates: wahrscheinlichste Abschnitte auch unter dem Tor, höchstens drei', async () => {
  hits = [2001, 2002, 2003, 2004].map((id, i) => p(id, 0, 0.42, 0.004 - i / 1000, `Text ${id}/0 steht hier.`));
  const list = await beatCandidates(BOOK, { ...beat, figure_ids: [] }, { userEmail: USER });
  assert.equal(seen.rerankGate, false);
  assert.deepEqual(list.map(c => c.page_id), [2001, 2002, 2003]);
  assert.equal(list[0].page_name, 'Abschnitt 2001');
  assert.match(list[0].snippet, /Text 2001\/0/);
});
