import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('semantic-learning');

const schema = require('../../db/schema');
const appUsers = require('../../db/app-users');
const learningDb = require('../../db/semantic-learning');
const shared = require('../../lib/semantic-learning/shared');
const { trainSemanticModel, predictProbability, averagePrecision, baselineScores, MIN_QUERIES } = require('../../lib/semantic-learning/train');
const {
  decorateSemanticHits, learningPayload, backfillStoredLearning, restoreStoredLearning,
  restoreSemanticFeedback, clearLearningCache,
} = require('../../lib/semantic-learning/runtime');
const { decorateRedundancyPairs } = require('../../lib/semantic-learning/redundancy');

const USER = 'learning@x.test';
const BOOK = 883001;
appUsers.createUser({ email: USER, displayName: 'Learning' });
schema.upsertBookByName(BOOK, 'Lernbuch');

function examples(n = 30) {
  return Array.from({ length: n }, (_, id) => {
    const positive = id % 2 === 0;
    return {
      id, label: positive ? 1 : -1,
      features: {
        baseScore: (id % 7) / 10,
        cos: positive ? 0.7 : 0.2,
        rerank: positive ? 0.8 + (id % 3) * 0.03 : 0.1 + (id % 3) * 0.03,
      },
    };
  });
}

test('Metadaten: stabil, validiert und ohne Rohtext', () => {
  const a = shared.makeMetadata('search', { queryText: '  Eine   Frage ', targetText: 'Antwort', features: { cos: 0.5, unknown: 9 } });
  const b = shared.makeMetadata('search', { queryText: 'eine frage', targetText: 'Antwort', features: { cos: 0.5 } });
  assert.equal(a.queryHash, b.queryHash);
  assert.equal(a.targetHash, b.targetHash);
  assert.equal(a.features.cos, 0.5);
  assert.equal(a.features.unknown, undefined);
  assert.equal(a.queryHash.includes('frage'), false);
  assert.equal(shared.validMetadata(a), true);
  assert.equal(shared.validMetadata({ ...a, task: 'other' }), false);
  assert.equal(shared.validMetadata({ ...a, features: { cos: 'NaN' } }), false);
});

test('Training: Cold Start bleibt inaktiv; klare Labels schlagen die Baseline', async () => {
  assert.equal((await trainSemanticModel(examples(10))).active, false);
  const model = await trainSemanticModel(examples());
  assert.equal(model.active, true);
  assert.equal(model.metrics.reason, 'validated');
  assert.ok(model.metrics.modelAP > model.metrics.baselineAP);
  assert.ok(predictProbability(model, examples()[0].features) > 0.5);
});

test('Training: kein Gewinn gegen Baseline → keine Aktivierung', async () => {
  const rows = Array.from({ length: 30 }, (_, id) => ({
    id, label: id % 2 === 0 ? 1 : -1,
    features: { baseScore: id % 2 === 0 ? 0.9 : 0.1, cos: id % 2 === 0 ? 0.9 : 0.1 },
  }));
  const model = await trainSemanticModel(rows);
  assert.equal(model.active, false);
  assert.equal(model.metrics.reason, 'not_better_than_baseline');
});

test('Runtime: Treffer tragen Feedback, gespeichertes Label und validierten Score', async () => {
  const modelKey = shared.currentModelKey();
  const trained = await trainSemanticModel(examples());
  learningDb.saveModel({ userEmail: USER, task: 'search', modelKey, ...trained });
  clearLearningCache();
  const hit = { kind: 'page', entity_id: 1, text: 'Konkrete Antwort', score: 0.8, semScore: 0.7, rerankScore: 0.8 };
  const [decorated] = decorateSemanticHits([hit], { task: 'search', userEmail: USER, bookId: BOOK, queryText: 'Frage' });
  assert.equal(decorated.feedback.task, 'search');
  assert.equal(decorated.feedback.label, 0);
  assert.ok(decorated.learningScore != null);
  assert.equal(typeof decorated.learningAccepted, 'boolean');

  learningDb.recordFeedback({
    userEmail: USER, bookId: BOOK, task: 'search', modelKey,
    queryHash: decorated.feedback.queryHash, targetHash: decorated.feedback.targetHash,
    label: 1, features: decorated.feedback.features,
  });
  const [labelled] = decorateSemanticHits([hit], { task: 'search', userEmail: USER, bookId: BOOK, queryText: 'Frage' });
  assert.equal(labelled.feedback.label, 1);
  const status = learningDb.learningStatus(USER, modelKey).find(r => r.task === 'search');
  assert.equal(status.labels, 1);
  assert.equal(status.positives, 1);
  assert.equal(status.active, true);

  const [restored] = restoreStoredLearning([{ learning_json: JSON.stringify(learningPayload(labelled)) }], { task: 'search', userEmail: USER, bookId: BOOK });
  assert.equal(restored.feedback.label, 1);
  assert.equal(restored.feedback.features.rerank, labelled.feedback.features.rerank);
  assert.equal('learning_json' in restored, false);
});

test('Veraltete Modellversion: Feedback bleibt sichtbar, wird aber als stale markiert', () => {
  const old = { ...shared.makeMetadata('search', { queryText: 'Alt', targetText: 'Alt' }), modelKey: '0'.repeat(32) };
  const [restored] = restoreStoredLearning([{ learning_json: JSON.stringify(old) }], { task: 'search', userEmail: USER, bookId: BOOK });
  assert.equal(restored.feedback.stale, true);
  const [fromRun] = restoreSemanticFeedback([{ feedback: old }], { task: 'search', userEmail: USER, bookId: BOOK });
  assert.equal(fromRun.feedback.stale, true);

  const fresh = shared.makeMetadata('search', { queryText: 'Neu', targetText: 'Neu' });
  const [current] = restoreStoredLearning([{ learning_json: JSON.stringify(fresh) }], { task: 'search', userEmail: USER, bookId: BOOK });
  assert.equal(current.feedback.stale, false);
});

test('Backfill: alte Fundstelle wird bewertbar, ohne ihren Score umzuschreiben', () => {
  const old = { kind: 'page', page_id: 9, score: 0.66, rerank_score: 0.7, snippet: 'Live-Auszug', learning_json: null };
  const [row] = backfillStoredLearning([old], { task: 'beat', userEmail: USER, bookId: BOOK, queryText: 'Beat' });
  const learning = JSON.parse(row.learning_json);
  assert.equal(learning.task, 'beat');
  assert.equal(learning.features.cos, 0.66);
  assert.equal(learning.features.rerank, 0.7);
  assert.equal(row.score, 0.66);
  const [trigger] = backfillStoredLearning([{ ...old, source: 'trigger', learning_json: null }], { task: 'beat', userEmail: USER, bookId: BOOK, queryText: 'Beat' });
  assert.equal(trigger.learning_json, null, 'wörtlicher FTS-Treffer ist kein semantisches Lernbeispiel');
});

test('Beat-Anker: validiertes Modell filtert schwachen Beleg und speichert Lernmetadaten', async () => {
  const modelKey = shared.currentModelKey();
  learningDb.saveModel({ userEmail: USER, task: 'beat', modelKey, ...(await trainSemanticModel(examples())) });
  clearLearningCache();
  const retrieval = require('../../lib/semantic-retrieval');
  const original = retrieval.semanticQuery;
  retrieval.semanticQuery = async () => ([
    { kind: 'page', entity_id: 1, text: 'belegt', semScore: 0.7, rerankScore: 0.85 },
    { kind: 'page', entity_id: 2, text: 'nur Thema', semScore: 0.6, rerankScore: 0.05 },
  ]);
  try {
    delete require.cache[require.resolve('../../routes/jobs/beat-anchor')];
    const { _anchorBeat } = require('../../routes/jobs/beat-anchor');
    const rows = await _anchorBeat(BOOK, { id: 1, titel: 'Beat', beschreibung: '', status: 'im_buch' }, true, () => undefined, 0.45, {
      promote: false, userEmail: USER,
    });
    // Verworfen heisst ausgeblendet, nicht weg: die Fundstelle bleibt zum Korrigieren.
    assert.deepEqual(rows.map(r => r.pageId), [1, 2]);
    assert.deepEqual(rows.map(r => !!r.hidden), [false, true]);
    assert.equal(rows[0].learning.task, 'beat');
    assert.equal(rows[0].learning.features.rerank, 0.85);
    assert.equal(typeof rows[0].learning.learningScore, 'number');

    // Ausdrücklich positiv bewertet schützt vor späterem Modell-Filter.
    const [weak] = decorateSemanticHits([{ kind: 'page', entity_id: 2, text: 'nur Thema', semScore: 0.6, rerankScore: 0.05 }], {
      task: 'beat', userEmail: USER, bookId: BOOK, queryText: 'Beat',
    });
    learningDb.recordFeedback({
      userEmail: USER, bookId: BOOK, task: 'beat', modelKey,
      queryHash: weak.feedback.queryHash, targetHash: weak.feedback.targetHash,
      label: 1, features: weak.feedback.features,
    });
    const protectedRows = await _anchorBeat(BOOK, { id: 1, titel: 'Beat', beschreibung: '', status: 'im_buch' }, true, () => undefined, 0.45, {
      promote: false, userEmail: USER,
    });
    assert.deepEqual(protectedRows.map(r => r.pageId), [1, 2]);
    assert.deepEqual(protectedRows.map(r => !!r.hidden), [false, false], '👍 schützt vor dem Ausblenden');
  } finally {
    retrieval.semanticQuery = original;
    delete require.cache[require.resolve('../../routes/jobs/beat-anchor')];
  }
});

test('Motiv-Scan: ausgeblendet gespeichert, ein wörtlicher Trigger belegt die Stelle trotzdem', async () => {
  const modelKey = shared.currentModelKey();
  learningDb.saveModel({ userEmail: USER, task: 'motif', modelKey, ...(await trainSemanticModel(examples())) });
  clearLearningCache();
  const retrieval = require('../../lib/semantic-retrieval');
  const searchIndex = require('../../lib/search');
  const originalQuery = retrieval.semanticQuery;
  const originalFts = searchIndex.query;
  retrieval.semanticQuery = async () => ([
    { kind: 'page', entity_id: 1, text: 'belegt', semScore: 0.7, rerankScore: 0.85 },
    { kind: 'page', entity_id: 2, text: 'nur Thema', semScore: 0.6, rerankScore: 0.05 },
    { kind: 'page', entity_id: 3, text: 'auch schwach', semScore: 0.6, rerankScore: 0.04 },
  ]);
  searchIndex.query = () => ({ hits: [{ kind: 'page', entity_id: 3, snippet: 'Spiegel' }] });
  try {
    delete require.cache[require.resolve('../../routes/jobs/motif-scan')];
    const { _scanMotif } = require('../../routes/jobs/motif-scan');
    const rows = await _scanMotif(BOOK, { name: 'Spiegel', trigger_terms: ['Spiegel'] }, true, () => undefined, 10, USER);
    const byPage = new Map(rows.map(r => [r.pageId, r]));
    assert.equal(!!byPage.get(1).hidden, false);
    assert.equal(byPage.get(2).hidden, true, 'vom Modell verworfen → ausgeblendet');
    assert.equal(byPage.get(3).source, 'trigger', 'wörtlicher Trigger ist ungegatet');
    assert.equal(!!byPage.get(3).hidden, false);
  } finally {
    retrieval.semanticQuery = originalQuery;
    searchIndex.query = originalFts;
    delete require.cache[require.resolve('../../routes/jobs/motif-scan')];
  }
});

test('Beat-Promotion: Lernfilter darf die Dominanz nicht künstlich herstellen', async () => {
  const modelKey = shared.currentModelKey();
  learningDb.saveModel({
    userEmail: USER, task: 'beat', modelKey, active: true,
    weights: shared.FEATURE_KEYS.map(k => k === 'rerank' ? 1 : 0),
    means: shared.FEATURE_KEYS.map(() => 0), scales: shared.FEATURE_KEYS.map(() => 1),
    bias: -0.72, threshold: 0.5, metrics: {},
  });
  clearLearningCache();
  const retrieval = require('../../lib/semantic-retrieval');
  const original = retrieval.semanticQuery;
  retrieval.semanticQuery = async () => ([
    { kind: 'page', entity_id: 21, text: 'Besttreffer', semScore: 0.7, rerankScore: 0.75 },
    { kind: 'page', entity_id: 22, text: 'Naher Konkurrent', semScore: 0.7, rerankScore: 0.70 },
  ]);
  try {
    delete require.cache[require.resolve('../../routes/jobs/beat-anchor')];
    const { _anchorBeat } = require('../../routes/jobs/beat-anchor');
    const rows = await _anchorBeat(BOOK, { id: 99, titel: 'Ambigu', beschreibung: '', status: 'geplant' }, true, () => undefined, 0.55, {
      promote: true, userEmail: USER, rerankFloor: 0.7, rerankMargin: 0.15,
    });
    assert.deepEqual(rows, [], 'der verworfene Konkurrent bleibt für die Dominanzprüfung relevant');
  } finally {
    retrieval.semanticQuery = original;
    delete require.cache[require.resolve('../../routes/jobs/beat-anchor')];
  }
});

test('Redundanz: Paaridentität ist unabhängig von Seite A/B', () => {
  const a = { a_id: 1, b_id: 2, a_text: 'Alpha', b_text: 'Beta', score: 0.9 };
  const b = { a_id: 2, b_id: 1, a_text: 'Beta', b_text: 'Alpha', score: 0.9 };
  const [da] = decorateRedundancyPairs([a], { kind: 'page', bookId: BOOK, userEmail: USER });
  const [db] = decorateRedundancyPairs([b], { kind: 'page', bookId: BOOK, userEmail: USER });
  assert.equal(da.feedback.targetHash, db.feedback.targetHash);
  assert.equal(da.feedback.task, 'redundancy');
  assert.equal(da.feedback.features.cos, 0.9);
});

test('Feedback-Identität: gleiche Hashes bleiben zwischen Büchern unabhängig', () => {
  const otherBook = BOOK + 1;
  schema.upsertBookByName(otherBook, 'Zweites Lernbuch');
  const meta = shared.makeMetadata('search', { queryText: 'isolierbar', targetText: 'gleiches Ziel' });
  for (const [bookId, label] of [[BOOK, 1], [otherBook, -1]]) {
    learningDb.recordFeedback({
      userEmail: USER, bookId, task: 'search', modelKey: meta.modelKey,
      queryHash: meta.queryHash, targetHash: meta.targetHash, label, features: meta.features,
    });
  }
  assert.equal(learningDb.feedbackLabelMap(USER, 'search', meta.modelKey, [meta], BOOK).get(`${meta.queryHash}:${meta.targetHash}`), 1);
  assert.equal(learningDb.feedbackLabelMap(USER, 'search', meta.modelKey, [meta], otherBook).get(`${meta.queryHash}:${meta.targetHash}`), -1);
  learningDb.deleteFeedback({
    userEmail: USER, bookId: BOOK, task: 'search', modelKey: meta.modelKey,
    queryHash: meta.queryHash, targetHash: meta.targetHash,
  });
  assert.equal(learningDb.feedbackLabelMap(USER, 'search', meta.modelKey, [meta], BOOK).size, 0);
  assert.equal(learningDb.feedbackLabelMap(USER, 'search', meta.modelKey, [meta], otherBook).size, 1);
});

test('Redundanz: textidentische Paare bleiben verschieden und Scan-Metadaten stabil', () => {
  const order = new Map([1, 2, 3, 4].map((id, pos) => [id, { pos, chapterId: 9 }]));
  const pairs = [
    { a_id: 1, b_id: 2, a_text: 'Gleich', b_text: 'Gleich', score: 0.9 },
    { a_id: 3, b_id: 4, a_text: 'Gleich', b_text: 'Gleich', score: 0.9 },
  ];
  const scanned = decorateRedundancyPairs(pairs, { kind: 'page', bookId: BOOK, userEmail: USER, order });
  assert.notEqual(scanned[0].feedback.targetHash, scanned[1].feedback.targetHash);
  assert.equal(scanned[0].feedback.features.sameChapter, 1);
  const reread = decorateRedundancyPairs(scanned, { kind: 'page', bookId: BOOK, userEmail: USER });
  assert.deepEqual(reread.map(p => p.feedback.targetHash), scanned.map(p => p.feedback.targetHash));
  assert.deepEqual(reread.map(p => p.feedback.features), scanned.map(p => p.feedback.features));
});

test('Runtime: rohe Rerank-Logits bleiben für Baseline und Features erhalten', () => {
  const hits = [-3, -1, 4].map((rerankScore, id) => ({
    kind: 'page', entity_id: id + 1, text: `Logit ${id}`, semScore: 0.5, rerankScore,
  }));
  const decorated = decorateSemanticHits(hits, { task: 'search', userEmail: USER, bookId: BOOK, queryText: 'Logits' });
  assert.deepEqual(decorated.map(h => h.feedback.features.rerank), [-3, -1, 4]);
  assert.deepEqual(decorated.map(h => h.feedback.features.baseScore), [-3, -1, 4]);
});

test('Average Precision ist bei Gleichständen permutationsinvariant', () => {
  const positive = { label: 1, score: 0.5 };
  const negative = { label: -1, score: 0.5 };
  assert.equal(averagePrecision([positive, negative]), 0.5);
  assert.equal(averagePrecision([negative, positive]), 0.5);
});

test('Training respektiert einen bereits gesetzten Abbruch', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => trainSemanticModel(examples(), { signal: controller.signal }),
    { name: 'AbortError' },
  );
});

test('Trainingsmenge ist auf die neuesten Labels gedeckelt', () => {
  const modelKey = 'f'.repeat(32);
  const stmt = schema.db.prepare(`INSERT INTO semantic_feedback
    (user_email, book_id, task, model_key, query_hash, target_hash, label, origin, features_json, created_at, updated_at)
    VALUES (?, ?, 'search', ?, ?, ?, ?, 'explicit', '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`);
  for (let i = 0; i < learningDb.MAX_TRAINING_LABELS + 1; i++) {
    stmt.run(USER, BOOK, modelKey, i.toString(16).padStart(64, '0'), '1'.repeat(64), i % 2 ? 1 : -1);
  }
  const rows = learningDb.listTrainingRows(USER, 'search', modelKey);
  assert.equal(rows.length, learningDb.MAX_TRAINING_LABELS);
  assert.ok(rows[0].id < rows.at(-1).id, 'nach dem Deckel wird zeitlich aufsteigend trainiert');
  assert.equal(rows.at(-1).id, schema.db.prepare('SELECT MAX(id) AS id FROM semantic_feedback WHERE model_key = ?').get(modelKey).id);
});

test('Runtime: gemischte Liste nimmt eine Skala (Cosinus), der Abstand gehört dem Bestwert', () => {
  // strictRerank: Treffer ausserhalb des Reranker-Pools tragen kein rerankScore.
  const mixed = decorateSemanticHits([
    { kind: 'page', entity_id: 1, text: 'Nur Cosinus', semScore: 0.62, rerankScore: null },
    { kind: 'page', entity_id: 2, text: 'Gererankt', semScore: 0.7, rerankScore: 0.05 },
  ], { task: 'search', userEmail: USER, bookId: BOOK, queryText: 'Skala' });
  assert.deepEqual(mixed.map(h => h.feedback.features.baseScore), [0.62, 0.7]);
  // RRF-Reihenfolge: der beste Wert steht nicht vorn.
  const rrf = decorateSemanticHits([
    { kind: 'page', entity_id: 3, text: 'Zweiter', semScore: 0.5 },
    { kind: 'page', entity_id: 4, text: 'Bester', semScore: 0.9 },
  ], { task: 'search', userEmail: USER, bookId: BOOK, queryText: 'Abstand' });
  assert.equal(rrf[0].feedback.features.margin, 0);
  assert.ok(Math.abs(rrf[1].feedback.features.margin - 0.4) < 1e-9);
});

test('Backfill: wörtliche Zeilen ohne Metadaten lösen keinen Nachtrag aus', () => {
  const sem = { kind: 'page', page_id: 9, score: 0.66, snippet: 'x', source: 'semantic', learning_json: '{"task":"beat"}' };
  const fts = { kind: 'page', page_id: 10, score: null, snippet: 'y', source: 'fts', learning_json: null };
  const rows = [sem, fts];
  assert.equal(backfillStoredLearning(rows, { task: 'beat', userEmail: USER, bookId: BOOK, queryText: 'Beat' }), rows);
});

test('Training: Labels aus zu wenigen Anfragen aktivieren kein Modell', async () => {
  // Wie auf Prod: viele Labels, aber nur aus zwei Suchanfragen.
  const twoQueries = examples().map((r, ix) => ({ ...r, queryHash: ix % 2 ? 'a'.repeat(64) : 'b'.repeat(64) }));
  const model = await trainSemanticModel(twoQueries);
  assert.equal(model.active, false);
  assert.equal(model.metrics.reason, 'insufficient_queries');
  assert.equal(model.metrics.queries, 2);
  assert.equal(model.metrics.minQueries, MIN_QUERIES);
  // Genug verschiedene Anfragen: dieselben Labels dürfen wieder validieren.
  const many = examples().map((r, ix) => ({ ...r, queryHash: (ix % 10).toString(16).repeat(64) }));
  assert.equal((await trainSemanticModel(many)).active, true);
  // Redundanz kennt keine Anfrage: ohne Gruppierung gilt die Grenze nicht.
  const pairs = await trainSemanticModel(twoQueries, { groupByQuery: false });
  assert.notEqual(pairs.metrics.reason, 'insufficient_queries');
  assert.equal(pairs.metrics.queries, undefined);
});

test('Training: Treffer einer Anfrage landen nie getrennt in Training und Prüfung', async () => {
  // Jede Anfrage trägt nur eine Klasse; das «Merkmal» queryLen kodiert die Anfrage.
  // Mit Folds je Label lernte das Modell die Anfrage-Identität auswendig und
  // schlüge die (nutzlose) Baseline — gruppiert gibt es nichts Übertragbares.
  const rows = [];
  let id = 0;
  for (let q = 0; q < 10; q++) {
    for (let k = 0; k < 4; k++) {
      rows.push({ id: id++, label: q % 2 ? 1 : -1, queryHash: q.toString(16).repeat(64),
        features: { baseScore: 0.5, queryLen: q / 10 + (q % 2 ? 0.37 : 0) } });
    }
  }
  const leaky = await trainSemanticModel(rows, { groupByQuery: false });
  const grouped = await trainSemanticModel(rows);
  assert.equal(leaky.active, true, 'Folds je Label: die Anfrage-Identität scheint zu generalisieren');
  assert.equal(grouped.active, false, 'Folds je Anfrage: kein übertragbarer Gewinn');
  assert.ok(grouped.metrics.modelAP < leaky.metrics.modelAP);
});

test('Baseline: gemischte Skalen werden je Skala auf Quantile gebracht', () => {
  const rerank = (v) => ({ features: { baseScore: v, rerank: v, hasRerank: 1 } });
  const cosine = (v) => ({ features: { baseScore: v, cos: v, hasRerank: 0 } });
  // Nur eine Skala: Rohwerte bleiben.
  assert.deepEqual(baselineScores([cosine(0.2), cosine(0.8)]), [0.2, 0.8]);
  // Logits (bis 9) und Cosinus (bis 0.8): der jeweils beste Treffer steht gleich hoch.
  const mixed = baselineScores([rerank(-3), rerank(9), cosine(0.2), cosine(0.8)]);
  assert.equal(mixed[1], mixed[3]);
  assert.equal(mixed[0], mixed[2]);
  assert.ok(mixed[1] > mixed[0]);
});

test('Cold Start: lernwertig ist die Mitte der Liste, nicht die Spitze', () => {
  assert.equal(shared.priorityFor({ rank: 0.5 }), 1);
  assert.equal(shared.priorityFor({ rank: 0 }), 0);
  assert.equal(shared.priorityFor({ rank: 1 }), 0);
  assert.ok(shared.priorityFor({ rank: 0.1 }) < 0.75, 'Spitzentreffer nicht als lernwertig markieren');
});

test('Startup: Konten mit neuerem Feedback als ihr Modell werden nachtrainiert', () => {
  const other = 'stale@x.test';
  appUsers.createUser({ email: other, displayName: 'Stale' });
  const modelKey = shared.currentModelKey();
  const meta = shared.makeMetadata('motif', { queryText: 'Nachholen', targetText: 'Stelle', features: { cos: 0.4 } });
  learningDb.recordFeedback({ userEmail: other, bookId: BOOK, task: 'motif', modelKey, queryHash: meta.queryHash, targetHash: meta.targetHash, label: 1, features: meta.features });
  assert.ok(learningDb.listStaleTrainingAccounts(modelKey).includes(other), 'nie trainiert');
  learningDb.saveModel({ userEmail: other, task: 'motif', modelKey, active: false, metrics: { labels: 1 } });
  schema.db.prepare("UPDATE semantic_learning_models SET trained_at = '2999-01-01T00:00:00.000Z' WHERE user_email = ?").run(other);
  assert.equal(learningDb.listStaleTrainingAccounts(modelKey).includes(other), false, 'aktuell');
  // Gelöschtes Label nach dem Lauf: Labelzahl passt nicht mehr.
  learningDb.deleteFeedback({ userEmail: other, bookId: BOOK, task: 'motif', modelKey, queryHash: meta.queryHash, targetHash: meta.targetHash });
  learningDb.saveModel({ userEmail: other, task: 'motif', modelKey, active: true, metrics: { labels: 1 } });
  assert.ok(learningDb.listStaleTrainingAccounts(modelKey).includes(other), 'aktives Modell ohne Labels');
});
