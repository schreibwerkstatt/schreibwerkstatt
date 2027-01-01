'use strict';
// Route-Test GET /search/semantic — „Ähnliche Stellen zu Entität" + Treffer-Skopierung.
//   - like_kind=figure mit der TEXT-ID (fig_id), wie die Figuren-Karte sie schickt,
//     und weiterhin mit dem INTEGER-PK
//   - like_kind=location mit loc_id
//   - Quelle aus fremdem Buch / vom Co-Autor → 404 (kein Existenz-Leak, kein
//     Retrieval mit fremdem Vektor)
//   - Treffer: Co-Autor-Figuren fallen weg, verschobene Seiten (anderes Buch) auch
//   - notIndexed wird durchgereicht
// Kein Embedding-Endpunkt: die Vektoren werden von Hand gesetzt, der like-Pfad
// embeddet nichts.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
let semanticRetrieval;
let origIndexReady;
let indexReadyValue = true;

const ME = 'autor@test.dev';
const COAUTHOR = 'ko@test.dev';
const BOOK = 9301;
const OTHER_BOOK = 9302;
const NOW = '2026-01-01T00:00:00.000Z';
const MODEL = 'test-embed';
const DIM = 3;
const V = Float32Array.from([1, 0, 0]);
const NEAR = Float32Array.from([0.9, 0.44, 0]);

const ids = {};

const row = (vector, text) => ({ chunk_ix: 0, content_hash: 'h' + text, vector, text });

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  const appSettings = require('../../lib/app-settings');
  appSettings.set('embed.enabled', true);
  appSettings.set('embed.host', 'http://embed.invalid');
  appSettings.set('embed.model', MODEL);
  appSettings.set('embed.dim', DIM);
  semanticRetrieval = require('../../lib/semantic-retrieval');
  origIndexReady = semanticRetrieval.indexReady;
  semanticRetrieval.indexReady = () => indexReadyValue;
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/search', require('../../routes/search'));
  } });
});
test.after(async () => {
  if (semanticRetrieval) semanticRetrieval.indexReady = origIndexReady;
  await srv.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  indexReadyValue = true;
  for (const t of ['semantic_chunks', 'figures', 'locations', 'book_access']) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare('DELETE FROM pages').run();
  db.prepare('DELETE FROM chapters').run();
  db.prepare('DELETE FROM books').run();
  const { grantAccess } = require('../../db/book-access');
  for (const u of [ME, COAUTHOR]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  seedBook({ id: BOOK, name: 'Buch', user: ME, role: 'owner', now: NOW });
  seedBook({ id: OTHER_BOOK, name: 'Anderes Buch', user: COAUTHOR, role: 'owner', now: NOW });
  grantAccess(BOOK, COAUTHOR, 'editor', ME);

  const insFig = db.prepare('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)');
  ids.myFig = insFig.run(BOOK, 'fig_1', 'Anna', ME, NOW).lastInsertRowid;
  ids.myFig2 = insFig.run(BOOK, 'fig_2', 'Bruno', ME, NOW).lastInsertRowid;
  ids.coFig = insFig.run(BOOK, 'fig_1', 'Ko-Anna', COAUTHOR, NOW).lastInsertRowid;
  ids.foreignFig = insFig.run(OTHER_BOOK, 'fig_9', 'Fremd', COAUTHOR, NOW).lastInsertRowid;
  const insLoc = db.prepare('INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)');
  ids.myLoc = insLoc.run(BOOK, 'loc_1', 'Hafen', ME, NOW).lastInsertRowid;

  const insChap = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, 0, ?)');
  insChap.run(93011, BOOK, 'K1', NOW);
  insChap.run(93021, OTHER_BOOK, 'K2', NOW);
  const insPage = db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
                              VALUES (?, ?, ?, ?, 0, ?, '<p>x</p>')`);
  insPage.run(930111, BOOK, 'Eigene Seite', 93011, NOW);
  insPage.run(930112, BOOK, 'Verschobene Seite', 93011, NOW);

  const sc = require('../../db/semantic-chunks');
  sc.replaceEntity('figure', ids.myFig, BOOK, MODEL, DIM, [row(V, 'Anna am Hafen')]);
  sc.replaceEntity('figure', ids.myFig2, BOOK, MODEL, DIM, [row(NEAR, 'Bruno')]);
  sc.replaceEntity('figure', ids.coFig, BOOK, MODEL, DIM, [row(NEAR, 'Ko-Figur')]);
  sc.replaceEntity('location', ids.myLoc, BOOK, MODEL, DIM, [row(NEAR, 'Der Hafen')]);
  sc.replaceEntity('page', 930111, BOOK, MODEL, DIM, [row(NEAR, 'Seitentext')]);
  sc.replaceEntity('page', 930112, BOOK, MODEL, DIM, [row(NEAR, 'Alter Text')]);
  // Seite nach dem Indexlauf in ein anderes Buch verschoben — Chunk hängt noch am alten.
  db.prepare('UPDATE pages SET book_id = ?, chapter_id = ? WHERE page_id = ?').run(OTHER_BOOK, 93021, 930112);
});

function keys(hits) { return hits.map(h => `${h.kind}:${h.entity_id}`).sort(); }

test('like_kind=figure mit fig_id: Treffer, ohne Co-Autor-Figur und ohne verschobene Seite', async () => {
  const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&like_kind=figure&like_id=fig_1`);
  assert.equal(r.status, 200);
  assert.deepEqual(keys(r.json.hits), [`figure:${ids.myFig2}`, `location:${ids.myLoc}`, 'page:930111'].sort());
  assert.equal(r.json.notIndexed, false);
  const loc = r.json.hits.find(h => h.kind === 'location');
  assert.equal(loc.title, 'Hafen');
  assert.equal(loc.nav_id, 'loc_1');
  assert.equal(r.json.hits.find(h => h.kind === 'figure').nav_id, 'fig_2');
  const pageHit = r.json.hits.find(h => h.kind === 'page');
  assert.equal(pageHit.chapter_id, 93011, 'Kapitel am Abschnitts-Treffer');
  assert.equal(pageHit.chapter, 'K1');
});

test('like_kind=figure mit INTEGER-PK funktioniert weiterhin', async () => {
  const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&like_kind=figure&like_id=${ids.myFig}`);
  assert.equal(r.status, 200);
  assert.ok(r.json.hits.length > 0);
  assert.ok(!r.json.hits.some(h => h.kind === 'figure' && h.entity_id === ids.myFig), 'Quelle ausgeschlossen');
});

test('like_kind=location mit loc_id', async () => {
  const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&like_kind=location&like_id=loc_1`);
  assert.equal(r.status, 200);
  assert.ok(r.json.hits.some(h => h.kind === 'figure' && h.entity_id === ids.myFig));
});

test('fremde Quellen → 404, gleich wie nicht vorhanden', async () => {
  for (const q of [
    `like_kind=figure&like_id=${ids.foreignFig}`, // fremdes Buch
    'like_kind=figure&like_id=fig_9',
    `like_kind=figure&like_id=${ids.coFig}`, // Co-Autor im selben Buch
    'like_kind=page&like_id=930112', // verschobene Seite
    'like_kind=figure&like_id=999999',
    'like_kind=figure&like_id=fig_404',
  ]) {
    const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&${q}`);
    assert.equal(r.status, 404, q);
    assert.equal(r.json.error_code, 'LIKE_ENTITY_NOT_FOUND', q);
  }
});

test('notIndexed wird durchgereicht', async () => {
  indexReadyValue = false;
  const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&like_kind=figure&like_id=fig_1`);
  assert.equal(r.status, 200);
  assert.equal(r.json.notIndexed, true);
});

test('Backend-Fehler: 503 ohne interne Details (Embedding-Host bleibt verborgen)', async () => {
  const origQ = semanticRetrieval.semanticQuery;
  const origS = semanticRetrieval.semanticSourceQuery;
  const boom = async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:8080'); };
  semanticRetrieval.semanticQuery = boom;
  semanticRetrieval.semanticSourceQuery = boom;
  try {
    for (const path of [`/search/semantic?book_id=${BOOK}&q=Leuchtturm`, '/search/sources-semantic?q=Leuchtturm']) {
      const r = await srv.api('GET', path);
      assert.equal(r.status, 503, path);
      assert.equal(r.json.error_code, 'EMBED_UNAVAILABLE', path);
      assert.equal(r.json.detail, undefined, path);
      assert.ok(!JSON.stringify(r.json).includes('10.0.0.5'), path);
    }
  } finally {
    semanticRetrieval.semanticQuery = origQ;
    semanticRetrieval.semanticSourceQuery = origS;
  }
});

test('Client bricht ab → Signal an semanticQuery feuert', async () => {
  const origQ = semanticRetrieval.semanticQuery;
  let seenSignal = null;
  let release;
  const reached = new Promise(r => { release = r; });
  semanticRetrieval.semanticQuery = (bookId, q, opts) => {
    seenSignal = opts.signal;
    release();
    return new Promise((_, reject) => {
      opts.signal.addEventListener('abort', () => {
        const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
      });
    });
  };
  try {
    const ac = new AbortController();
    const p = srv.api('GET', `/search/semantic?book_id=${BOOK}&q=Leuchtturm`, null, { signal: ac.signal }).catch(e => e);
    await reached;
    ac.abort();
    await p;
    for (let i = 0; i < 50 && !seenSignal.aborted; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(seenSignal.aborted, true);
  } finally {
    semanticRetrieval.semanticQuery = origQ;
  }
});

test('Freitext, Endpunkt weg: Wortsuche-Treffer mit lexicalFallback statt 503', async () => {
  const origQ = semanticRetrieval.semanticQuery;
  semanticRetrieval.semanticQuery = async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:8080'); };
  db.prepare("UPDATE pages SET body_html = '<p>Der Leuchtturm stand am Kap.</p>' WHERE page_id = 930111").run();
  require('../../lib/search').upsertPage(930111);
  try {
    const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&q=${encodeURIComponent('wo steht der Leuchtturm')}&kind=page`);
    assert.equal(r.status, 200);
    assert.equal(r.json.lexicalFallback, true);
    assert.deepEqual(r.json.hits.map(h => h.entity_id), [930111]);
    assert.ok(!JSON.stringify(r.json).includes('10.0.0.5'));
  } finally {
    semanticRetrieval.semanticQuery = origQ;
    require('../../lib/search').remove('page', 930111);
  }
});

test('Freitext-Treffer: Ausschnitt um die passende Stelle, `jump` als Klartext ohne Escape', async () => {
  const origQ = semanticRetrieval.semanticQuery;
  const filler = 'Ein ruhiger Satz über das Wetter am Morgen. '.repeat(20);
  const text = `${filler}Am Leuchtturm sagte Anna: "Komm & sieh." ${filler}`;
  semanticRetrieval.semanticQuery = async () => ([{ kind: 'page', entity_id: 930111, chunk_ix: 0, text, score: 0.5, semScore: 0.5 }]);
  try {
    const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&q=Leuchtturm`);
    assert.equal(r.status, 200);
    const h = r.json.hits[0];
    assert.match(h.snippet, /Leuchtturm/, 'Fenster um die Fundstelle, nicht der Passagen-Anfang');
    assert.match(h.snippet, /&amp;/, 'Anzeige-Ausschnitt escapt');
    assert.match(h.jump, /Komm & sieh/, 'Sprungtext unescapt');
    assert.ok(!h.jump.startsWith('…'));
  } finally {
    semanticRetrieval.semanticQuery = origQ;
  }
});

test('Inhaltsangaben: mitgesucht, als Abschnitt zusammengeführt, `inhalt` am Text-Treffer', async () => {
  const origQ = semanticRetrieval.semanticQuery;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
              VALUES (930113, ?, 'Dritte Seite', 93011, 1, ?, '<p>y</p>')`).run(BOOK, NOW);
  const insSum = db.prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at)
                             VALUES (?, ?, 's', ?, 'm', ?, ?)`);
  const LATER = '2026-02-01T00:00:00.000Z';
  insSum.run(930111, BOOK, 'Anna verabschiedet sich am Leuchtturm.', LATER, LATER);
  insSum.run(930113, BOOK, 'Bruno <b>flieht</b> nachts über die Grenze.', LATER, LATER);
  let seenKinds = null;
  semanticRetrieval.semanticQuery = async (_b, _q, opts) => {
    seenKinds = opts.kinds;
    return [
      { kind: 'page', entity_id: 930111, chunk_ix: 0, text: 'Am Leuchtturm.', score: 0.6, semScore: 0.6 },
      { kind: 'summary', entity_id: 930111, chunk_ix: 0, text: 'Anna verabschiedet sich am Leuchtturm.', score: 0.55, semScore: 0.55 },
      { kind: 'summary', entity_id: 930113, chunk_ix: 0, text: 'Bruno <b>flieht</b> nachts über die Grenze.', score: 0.5, semScore: 0.5 },
    ];
  };
  try {
    const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&q=Abschied&kind=page`);
    assert.equal(r.status, 200);
    assert.deepEqual(seenKinds, ['page', 'summary']);
    assert.deepEqual(r.json.hits.map(h => `${h.kind}:${h.entity_id}`), ['page:930111', 'page:930113'], 'Angabe desselben Abschnitts fällt weg');
    const [text, viaSum] = r.json.hits;
    assert.equal(text.inhalt, 'Anna verabschiedet sich am Leuchtturm.');
    assert.equal(text.viaSummary, undefined);
    assert.equal(viaSum.viaSummary, true);
    assert.equal(viaSum.jump, '', 'keine Sprungstelle: die Angabe steht nicht im Text');
    assert.equal(viaSum.chunk_ix, null);
    assert.match(viaSum.snippet, /&lt;b&gt;flieht/, 'Angabe escapt');
    assert.equal(viaSum.inhalt, undefined, 'Angabe nicht doppelt');

    // Ohne Abschnitte im Filter keine Inhaltsangaben.
    await srv.api('GET', `/search/semantic?book_id=${BOOK}&q=Abschied&kind=figure`);
    assert.deepEqual(seenKinds, ['figure']);
  } finally {
    semanticRetrieval.semanticQuery = origQ;
  }
});

test('GET /search/summaries: Angaben des Buchs mit Frische, viewer-Guard', async () => {
  const LATER = '2026-02-01T00:00:00.000Z';
  db.prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at)
              VALUES (930111, ?, 's', 'Anna geht.', 'm', ?, ?)`).run(BOOK, LATER, LATER);
  const r = await srv.api('GET', `/search/summaries?book_id=${BOOK}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.summaries, { 930111: { inhalt: 'Anna geht.', stale: false } });
  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = 930111').run('2026-03-01T00:00:00.000Z');
  assert.equal((await srv.api('GET', `/search/summaries?book_id=${BOOK}`)).json.summaries[930111].stale, true);
  assert.equal((await srv.api('GET', `/search/summaries?book_id=${OTHER_BOOK}`)).status, 403);
  assert.equal((await srv.api('GET', '/search/summaries')).status, 400);
});

test('GET /search/semantic/status: Pol-Kandidaten der Buchlandkarte nur auf Wunsch und nur eigene', async () => {
  const plain = await srv.api('GET', `/search/semantic/status?book_id=${BOOK}`);
  assert.equal(plain.status, 200);
  assert.equal(plain.json.poleCandidates, undefined, 'ohne Parameter keine Kandidaten');
  const r = await srv.api('GET', `/search/semantic/status?book_id=${BOOK}&pole_candidates=1`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.poleCandidates.map(c => `${c.kind}:${c.name}`).sort(),
    ['figure:Anna', 'figure:Bruno', 'location:Hafen']);
});

test('Zeit-Log: eine Zeile je sinngemässe Suche mit den Stufen, auch bei Abbruch nicht doppelt', async () => {
  const logger = require('../../logger');
  const orig = logger.info;
  const lines = [];
  logger.info = (msg, ...rest) => { if (String(msg).includes('[search] Sinngemäss')) lines.push(String(msg)); return orig.call(logger, msg, ...rest); };
  try {
    const r = await srv.api('GET', `/search/semantic?book_id=${BOOK}&like_kind=figure&like_id=fig_1`);
    assert.equal(r.status, 200);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /Sinngemäss ähnlich zu figure \d+ ms: vektoren \d+.*auflösen \d+ · Pool \d+ sem · \d+ Treffer$/);
    // 404 vor der Suche: keine Zeile (nichts gesucht).
    await srv.api('GET', `/search/semantic?book_id=${BOOK}&like_kind=figure&like_id=fig_404`);
    assert.equal(lines.length, 1);
  } finally {
    logger.info = orig;
  }
});

test('POST /search/chosen: sinngemäss gewählter Treffer steht mit Rang im Log', async () => {
  const logger = require('../../logger');
  const orig = logger.info;
  const lines = [];
  logger.info = (msg, ...rest) => { if (String(msg).includes('gewählt')) lines.push(String(msg)); return orig.call(logger, msg, ...rest); };
  try {
    const base = { mode: 'semantic', via: 'suche', kind: 'fact', id: 12, rank: 2, shown: 28, book_id: BOOK };
    assert.equal((await srv.api('POST', '/search/chosen', { ...base, q: 'Wann ist das Daily?' })).status, 204);
    assert.equal((await srv.api('POST', '/search/chosen', { ...base, q: '', like_kind: 'figure' })).status, 204);
    assert.equal((await srv.api('POST', '/search/chosen', { q: 'Urs', kind: 'idea', id: 3, rank: 1, shown: 8, book_id: BOOK })).status, 204);
    assert.equal(lines.length, 3);
    assert.ok(lines[0].endsWith(`Sinngemäss gewählt "Wann ist das Daily?" via suche → fact 12 · Rang 2/28 · buch ${BOOK}`), lines[0]);
    assert.ok(lines[1].includes('Sinngemäss gewählt ähnlich zu figure via suche'), lines[1]);
    assert.ok(lines[2].includes('Volltext gewählt "Urs" via palette → idea 3'), lines[2]);
    assert.equal((await srv.api('POST', '/search/chosen', { ...base, q: '' })).status, 400);
    assert.equal((await srv.api('POST', '/search/chosen', { ...base, q: 'x y', book_id: OTHER_BOOK })).status, 403);
  } finally {
    logger.info = orig;
  }
});
