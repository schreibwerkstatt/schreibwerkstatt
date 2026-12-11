'use strict';
// Laufzeit-Brücke: Treffer mit Feedback-Metadaten, gespeicherten Labels und —
// nur nach erfolgreichem Qualitäts-Gate — gelernten Wahrscheinlichkeiten versehen.

const learningDb = require('../../db/semantic-learning');
const { predictProbability } = require('./train');
const { currentModelKey, makeMetadata, validMetadata, clamp01, normalizeText, priorityFor } = require('./shared');

const _modelCache = new Map();
const MODEL_CACHE_MS = 2000;
function clearLearningCache() { _modelCache.clear(); }
function _activeModel(userEmail, task, modelKey) {
  const key = `${userEmail}|${task}|${modelKey}`;
  const cached = _modelCache.get(key);
  if (cached && cached.until >= Date.now()) return cached.model;
  const row = learningDb.getModel(userEmail, task, modelKey, { activeOnly: true });
  // Eine korrupte Modellzeile darf keinen semantischen Konsumenten des Kontos
  // lahmlegen: unlesbar = kein Modell (Cold Start). Der nächste Trainingslauf
  // überschreibt die Zeile ohnehin.
  let model = null;
  if (row) {
    try {
      model = {
        weights: JSON.parse(row.weights_json), means: JSON.parse(row.means_json),
        scales: JSON.parse(row.scales_json), bias: row.bias, threshold: row.threshold,
      };
    } catch { model = null; }
  }
  _modelCache.set(key, { until: Date.now() + MODEL_CACHE_MS, model });
  return model;
}

function _decorate(rows, { task, userEmail, model, labels }) {
  const threshold = model?.threshold ?? 0.5;
  return rows.map(r => {
    const learningScore = model ? predictProbability(model, r.meta.features) : null;
    const feedback = {
      ...r.meta,
      label: labels.get(`${r.meta.queryHash}:${r.meta.targetHash}`) || 0,
      priority: priorityFor({ rank: r.meta.features.rank, learningScore, threshold }),
    };
    return {
      ...r.row,
      learningScore,
      learningAccepted: learningScore == null ? null : learningScore >= threshold,
      feedback,
    };
  });
}

function attachStoredFeedback(rows, { task, userEmail, bookId, queryText, targetText, features }) {
  if (!userEmail || !rows.length) return rows;
  const modelKey = currentModelKey();
  const prepared = rows.map((row, ix) => ({
    row,
    meta: makeMetadata(task, {
      queryText: queryText(row, ix), targetText: targetText(row, ix), features: features(row, ix),
    }),
  }));
  const labels = learningDb.feedbackLabelMap(userEmail, task, modelKey, prepared.map(p => p.meta), bookId);
  return _decorate(prepared, { task, userEmail, modelKey, model: _activeModel(userEmail, task, modelKey), labels });
}

// Gespeicherte Redundanz-Läufe tragen ihre Kandidaten-Metadaten bereits. Beim
// erneuten Lesen werden nur das aktuelle Label und das aktive Modell derselben
// Modellversion angewandt — Rang, Kandidatenumfeld und Paaridentität bleiben die
// des Scans und driftieren nicht durch eine zweite, ärmere Dekoration ab.
function restoreSemanticFeedback(rows, { task, userEmail, bookId }) {
  if (!userEmail || !rows.length) return rows;
  const byModel = new Map();
  for (const row of rows) {
    const meta = row.feedback;
    if (!validMetadata(meta) || meta.task !== task) continue;
    if (!byModel.has(meta.modelKey)) byModel.set(meta.modelKey, []);
    byModel.get(meta.modelKey).push(meta);
  }
  const labels = new Map();
  for (const [modelKey, metas] of byModel) {
    const map = learningDb.feedbackLabelMap(userEmail, task, modelKey, metas, bookId);
    for (const [key, label] of map) labels.set(`${modelKey}:${key}`, label);
  }
  const currentKey = currentModelKey();
  return rows.map(row => {
    const meta = row.feedback;
    if (!validMetadata(meta) || meta.task !== task) return row;
    const model = _activeModel(userEmail, task, meta.modelKey);
    const threshold = model?.threshold ?? 0.5;
    const learningScore = model ? predictProbability(model, meta.features) : null;
    const label = labels.get(`${meta.modelKey}:${meta.queryHash}:${meta.targetHash}`) || 0;
    return {
      ...row,
      learningScore,
      learningAccepted: learningScore == null ? null : learningScore >= threshold,
      feedback: {
        ...meta, label,
        // Andere Modellversion = Cold Start: Bewertung bleibt sichtbar, ist aber
        // nicht mehr anwendbar (die Route lehnt sie ab) → Knöpfe ausblenden.
        stale: meta.modelKey !== currentKey,
        priority: priorityFor({ rank: meta.features.rank, learningScore, threshold }),
      },
    };
  });
}

// Optionale gelernte Nachordnung bleibt bei den Konsumenten wählbar; die
// Feature-Erzeugung und Feedback-Anreicherung ist für alle dieselbe.
function decorateSemanticHits(hits, opts = {}) {
  if (!opts.userEmail || !hits.length) return hits;
  const rawScore = value => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  // Eine Skala je Liste: Reranker-Werte (ggf. rohe Logits) nur, wenn jeder
  // Treffer einen trägt, sonst Cosinus bzw. Fusions-Score. Gemischt verzerrten
  // Abstände und die Trainings-Baseline (averagePrecision über baseScore).
  const hasNum = v => v != null && Number.isFinite(Number(v));
  const useRerank = hits.every(h => hasNum(h.rerankScore));
  const baseScores = hits.map(h => rawScore(useRerank ? h.rerankScore : (h.semScore ?? h.score ?? 0)));
  const sorted = [...baseScores].sort((a, b) => b - a);
  const top = sorted[0] ?? 0;
  const second = sorted.length > 1 ? sorted[1] : 0;
  const topMargin = Math.max(0, top - second);
  // Die Trefferreihenfolge ist nicht zwingend die Score-Reihenfolge (RRF,
  // unsortierte Kandidaten): der Abstand gehört dem Treffer mit dem Bestwert.
  const topIx = baseScores.indexOf(top);
  const words = normalizeText(opts.queryText || '').split(' ').filter(Boolean).length;
  const decorated = attachStoredFeedback(hits, {
    task: opts.task, userEmail: opts.userEmail, bookId: opts.bookId,
    queryText: () => opts.queryText || '',
    targetText: h => h.text || h.snippet || h.title || '',
    features: (h, ix) => {
      const custom = typeof opts.extra === 'function' ? opts.extra(h, ix, hits) : (opts.extra || {});
      return {
        baseScore: baseScores[ix], cos: clamp01(h.semScore), hasCos: h.semScore == null ? 0 : 1,
        rerank: rawScore(h.rerankScore), hasRerank: h.rerankScore == null ? 0 : 1,
        margin: ix === topIx ? topMargin : 0, gap: Math.max(0, top - baseScores[ix]),
        rank: hits.length > 1 ? ix / (hits.length - 1) : 0,
        count: clamp01(Math.log1p(hits.length) / Math.log(101)),
        page: h.kind === 'page' ? 1 : 0, scene: h.kind === 'scene' ? 1 : 0,
        research: h.kind === 'research' ? 1 : 0, figure: h.kind === 'figure' ? 1 : 0,
        queryLen: clamp01(Math.log1p(words) / Math.log(101)), ...custom,
      };
    },
  });
  if (!opts.rank || !decorated.some(h => h.learningScore != null)) return decorated;
  return decorated.sort((a, b) => (b.learningScore ?? -1) - (a.learningScore ?? -1)
    || (b.feedback.features.baseScore - a.feedback.features.baseScore));
}

function backfillStoredLearning(rows, { task, userEmail, bookId, queryText, extra = null }) {
  if (!userEmail || !rows.length) return rows;
  // Nur semantische Zeilen tragen Lernmetadaten; wörtliche (FTS/Trigger) nie.
  // Sie dürfen den Nachtrag darum nicht bei jedem Lesen erneut auslösen.
  const eligible = rows.map((row, ix) => ({ row, ix }))
    .filter(p => !p.row.source || p.row.source === 'semantic');
  if (!eligible.length || eligible.every(p => p.row.learning_json)) return rows;
  const input = eligible.map(({ row }) => ({
    ...row,
    entity_id: row.entity_id ?? row.page_id ?? row.scene_id,
    text: row.text || row.snippet || '',
    semScore: row.semScore ?? row.score ?? null,
    rerankScore: row.rerankScore ?? row.rerank ?? row.rerank_score ?? null,
  }));
  const decorated = decorateSemanticHits(input, { task, userEmail, bookId, queryText, extra });
  const byIx = new Map(decorated.map((h, ix) => [eligible[ix].ix, h]));
  return rows.map((row, ix) => byIx.has(ix)
    ? { ...row, learning_json: row.learning_json || JSON.stringify(learningPayload(byIx.get(ix))) }
    : row);
}

function learningPayload(hit) {
  if (!hit?.feedback) return null;
  return {
    ...hit.feedback,
    learningScore: hit.learningScore ?? null,
    learningAccepted: hit.learningAccepted ?? null,
  };
}

// Full-Replace-Fundstellen tragen learning_json aus learningPayload. Beim Lesen
// wird nur das aktuelle Label ergänzt; Score und ursprüngliche Features bleiben
// die des bewerteten Laufs (Modellversion steht im Metadaten-Key).
function restoreStoredLearning(rows, { task, userEmail, bookId }) {
  if (!userEmail) return rows.map(({ learning_json, ...r }) => r);
  const parsed = rows.map(row => {
    let learning = null;
    if (row.learning_json) { try { learning = JSON.parse(row.learning_json); } catch { /* ungültige Ableitung ignorieren */ } }
    return { row, learning };
  });
  const byModel = new Map();
  for (const p of parsed) {
    if (!p.learning?.modelKey) continue;
    if (!byModel.has(p.learning.modelKey)) byModel.set(p.learning.modelKey, []);
    byModel.get(p.learning.modelKey).push(p.learning);
  }
  const labels = new Map();
  for (const [modelKey, metas] of byModel) {
    const map = learningDb.feedbackLabelMap(userEmail, task, modelKey, metas, bookId);
    for (const [key, label] of map) labels.set(`${modelKey}:${key}`, label);
  }
  const currentKey = currentModelKey();
  return parsed.map(({ row, learning }) => {
    const { learning_json, ...clean } = row;
    if (!learning) return clean;
    const label = labels.get(`${learning.modelKey}:${learning.queryHash}:${learning.targetHash}`) || 0;
    return {
      ...clean,
      learningScore: learning.learningScore ?? null,
      learningAccepted: learning.learningAccepted ?? null,
      // Andere Modellversion = Cold Start: Bewertung bleibt sichtbar, ist aber
      // nicht mehr anwendbar (die Route lehnt sie ab) → Knöpfe ausblenden.
      feedback: { ...learning, label, stale: learning.modelKey !== currentKey },
    };
  });
}

module.exports = {
  attachStoredFeedback, decorateSemanticHits, restoreSemanticFeedback, clearLearningCache,
  learningPayload, backfillStoredLearning, restoreStoredLearning,
};
