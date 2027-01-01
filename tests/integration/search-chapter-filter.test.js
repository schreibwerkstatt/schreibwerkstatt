'use strict';
// Kapitel-Filter der Suche (`chapters=`): Volltext und sinngemäss liefern nur Einträge
// der gewählten Kapitel samt Unterkapiteln, gefiltert vor dem Trefferschnitt.
// Kein Embedding-Endpunkt: der Freitext-Pfad ist gestubbt, «ähnliche Stellen» rechnet
// auf von Hand gesetzten Vektoren.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'autor@test.dev';
const BOOK = 9501, OTHER = 9502;
const TEIL = 95011, UNTER = 95012, ZWEI = 95013, FREMD = 95021;
const P_TEIL = 950111, P_UNTER = 950121, P_ZWEI = 950131, P_OHNE = 950191;
const NOW = '2026-01-01T00:00:00.000Z';
const MODEL = 'test-embed';
const ids = {};
let ctx, db, srv, semanticRetrieval;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  const appSettings = require('../../lib/app-settings');
  for (const [k, v] of Object.entries({ enabled: true, host: 'http://embed.invalid', model: MODEL, dim: 3 })) appSettings.set(`embed.${k}`, v);
  semanticRetrieval = require('../../lib/semantic-retrieval');
  srv = await startApp({ user: ME, mount: (app) => { app.use('/search', require('../../routes/search')); } });

  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(ME);
  seedBook({ id: BOOK, name: 'Hafen', user: ME, role: 'owner', now: NOW });
  seedBook({ id: OTHER, name: 'Anderes', user: ME, role: 'owner', now: NOW });
  const chap = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, parent_chapter_id, position, updated_at) VALUES (?, ?, ?, ?, 0, ?)');
  chap.run(TEIL, BOOK, 'Hafen Teil', null, NOW);
  chap.run(UNTER, BOOK, 'Hafen Unter', TEIL, NOW);
  chap.run(ZWEI, BOOK, 'Hafen Zwei', null, NOW);
  chap.run(FREMD, OTHER, 'Hafen Fremd', null, NOW);
  const page = db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html) VALUES (?, ?, ?, ?, 0, ?, '<p>Der Hafen schlief.</p>')`);
  page.run(P_TEIL, BOOK, 'A', TEIL, NOW);
  page.run(P_UNTER, BOOK, 'B', UNTER, NOW);
  page.run(P_ZWEI, BOOK, 'C', ZWEI, NOW);
  page.run(P_OHNE, BOOK, 'D', null, NOW);

  const ins = (table, row) => Number(db.prepare(
    `INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid);
  const own = { book_id: BOOK, user_email: ME, updated_at: NOW };
  const pair = (fn) => [fn(UNTER, P_UNTER, 1), fn(ZWEI, P_ZWEI, 2)];
  ids.figure = pair((c, _p, n) => { const id = ins('figures', { ...own, fig_id: 'f' + n, name: 'Hafen F' + n }); ins('figure_appearances', { figure_id: id, chapter_id: c }); return id; });
  ids.location = pair((c, _p, n) => { const id = ins('locations', { ...own, loc_id: 'l' + n, name: 'Hafen L' + n }); ins('location_chapters', { location_id: id, chapter_id: c }); return id; });
  ids.scene = pair((c, p, n) => ins('figure_scenes', { ...own, titel: 'Hafen S' + n, chapter_id: c, page_id: p }));
  ids.idea = pair((_c, p, n) => ins('ideen', { ...own, content: 'Hafen I' + n, page_id: p, created_at: NOW }));
  ids.fact = pair((c, _p, n) => { const id = ins('world_facts', { ...own, fakt: 'Hafen W' + n }); ins('world_fact_chapters', { fact_id: id, chapter_id: c }); return id; });
  ids.research = pair((c, _p, n) => {
    const id = ins('research_items', { ...own, kind: 'note', title: 'Hafen R' + n, body: 'x', created_at: NOW });
    ins('research_item_links', { item_id: id, target_kind: 'chapter', chapter_id: c });
    return id;
  });
  const act = ins('plot_acts', { book_id: BOOK, user_email: ME, name: 'Akt' });
  ids.beat = pair((c, _p, n) => {
    // Beat 1 erbt das Kapitel seines Strangs.
    const thread = n === 1 ? ins('plot_threads', { book_id: BOOK, user_email: ME, name: 'Strang', chapter_id: c }) : null;
    return ins('plot_beats', { book_id: BOOK, user_email: ME, act_id: act, thread_id: thread, chapter_id: n === 1 ? null : c, titel: 'Hafen B' + n });
  });
  require('../../lib/search').reindexAll();

  const sc = require('../../db/semantic-chunks');
  const put = (kind, id, v, text) => sc.replaceEntity(kind, id, BOOK, MODEL, 3, [{ chunk_ix: 0, content_hash: kind + id, vector: Float32Array.from(v), text }]);
  put('figure', ids.figure[0], [1, 0, 0], 'F1');
  for (const p of [P_TEIL, P_UNTER, P_ZWEI]) put('page', p, [0.9, 0.44, 0], 'Seite ' + p);
  put('fact', ids.fact[0], [0.8, 0.6, 0], 'W1');
  put('fact', ids.fact[1], [0.99, 0.1, 0], 'W2');
});
test.after(async () => { await srv.close(); ctx.cleanup(); });

const keys = (hits) => hits.map(h => `${h.kind}:${h.entity_id}`).sort();
const KINDS = ['page', 'chapter', 'book', 'figure', 'location', 'scene', 'idea', 'research', 'beat'];
const fts = (extra) => srv.api('GET', `/search?q=Hafen&kind=${KINDS.join(',')}&limit=200${extra}`);

test('Volltext: Teil trifft auch sein Unterkapitel, andere Kapitel und das Buch selbst fallen weg', async () => {
  const all = await fts(`&book_id=${BOOK}`);
  assert.equal(all.json.hits.length, 1 + 3 + 4 + 6 * 2, 'ohne Filter das ganze Buch');
  const expected = ['chapter:' + TEIL, 'chapter:' + UNTER, 'page:' + P_TEIL, 'page:' + P_UNTER,
    ...['figure', 'location', 'scene', 'idea', 'research', 'beat'].map(k => `${k}:${ids[k][0]}`)].sort();
  for (const sort of ['', '&sort=title_asc', '&sort=book_order']) {
    const r = await fts(`&book_id=${BOOK}&chapters=${TEIL}${sort}`);
    assert.equal(r.status, 200);
    assert.deepEqual(keys(r.json.hits), expected, sort || 'relevance');
  }
});

test('Volltext: mehrere Kapitel zusammen; Titel-Ähnlichkeit bleibt im Kapitel', async () => {
  const r = await srv.api('GET', `/search?q=Hafen&kind=page&book_id=${BOOK}&chapters=${UNTER},${ZWEI}`);
  assert.deepEqual(keys(r.json.hits), ['page:' + P_UNTER, 'page:' + P_ZWEI]);
  const tri = await srv.api('GET', `/search?q=afen&kind=chapter&book_id=${BOOK}&chapters=${ZWEI}`);
  assert.equal(tri.json.fallback, true);
  assert.deepEqual(keys(tri.json.hits), ['chapter:' + ZWEI]);
});

test('fremdes Kapitel findet nichts, ungültige Angaben werden abgelehnt', async () => {
  assert.deepEqual((await fts(`&book_id=${BOOK}&chapters=${FREMD}`)).json.hits, []);
  for (const path of [
    `/search?q=Hafen&chapters=${TEIL}`, // ohne Buch
    `/search?q=Hafen&book_id=${BOOK}&chapters=abc`,
    `/search/semantic?q=Hafen&book_id=${BOOK}&chapters=1,x`,
  ]) {
    const r = await srv.api('GET', path);
    assert.equal(r.status, 400, path);
    assert.equal(r.json.error_code, 'INVALID_VALUE', path);
  }
});

test('ähnliche Stellen: nur Einträge der gewählten Kapitel, auch bei knappem Limit', async () => {
  const q = `/search/semantic?book_id=${BOOK}&like_kind=figure&like_id=f1`;
  const one = await srv.api('GET', `${q}&limit=1`);
  assert.deepEqual(keys(one.json.hits), ['fact:' + ids.fact[1]], 'ohne Filter gewinnt der Fakt aus Kapitel zwei');
  const r = await srv.api('GET', `${q}&chapters=${TEIL}`);
  assert.deepEqual(keys(r.json.hits), ['fact:' + ids.fact[0], 'page:' + P_TEIL, 'page:' + P_UNTER]);
  const capped = await srv.api('GET', `${q}&limit=1&kind=fact&chapters=${TEIL}`);
  assert.deepEqual(keys(capped.json.hits), ['fact:' + ids.fact[0]]);
});

test('sinngemäss per Freitext: Ausschnitt geht an die Suche, auch für Inhaltsangaben und die Ersatz-Wortsuche', async () => {
  const orig = semanticRetrieval.semanticQuery;
  let seen;
  try {
    semanticRetrieval.semanticQuery = async (_b, _q, opts) => { seen = opts.restrictTo; return []; };
    await srv.api('GET', `/search/semantic?q=Hafen&book_id=${BOOK}&chapters=${TEIL}`);
    assert.deepEqual([...seen.page].sort(), [P_TEIL, P_UNTER]);
    assert.deepEqual(seen.summary, seen.page);
    await srv.api('GET', `/search/semantic?q=Hafen&book_id=${BOOK}`);
    assert.equal(seen, null, 'ohne Filter das ganze Buch');

    semanticRetrieval.semanticQuery = async () => { throw new Error('weg'); };
    const r = await srv.api('GET', `/search/semantic?q=Hafen&kind=page&book_id=${BOOK}&chapters=${ZWEI}`);
    assert.equal(r.json.lexicalFallback, true);
    assert.deepEqual(keys(r.json.hits), ['page:' + P_ZWEI]);
  } finally { semanticRetrieval.semanticQuery = orig; }
});
