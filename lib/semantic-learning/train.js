'use strict';
// Deterministische, dependency-freie Kalibrierung pro Konto + Lernaufgabe +
// Embedding-/Rerank-Modellversion. Kein Training der Embeddings selbst.

const { FEATURE_KEYS, sanitizeFeatures } = require('./shared');

const MIN_LABELS = 20;
const MIN_PER_CLASS = 5;
const FOLDS = 5;
const MIN_PRECISION = 0.9;

function _rows(examples) {
  return (examples || []).map((r, ix) => {
    const raw = r.features ?? r.features_json ?? {};
    let features = raw;
    if (typeof raw === 'string') { try { features = JSON.parse(raw); } catch { features = {}; } }
    return { id: r.id ?? ix, label: Number(r.label), features: sanitizeFeatures(features) };
  }).filter(r => r.label === 1 || r.label === -1);
}
function _sigmoid(z) {
  if (z >= 0) { const e = Math.exp(-z); return 1 / (1 + e); }
  const e = Math.exp(z); return e / (1 + e);
}
const _yield = () => new Promise(resolve => setImmediate(resolve));
function _throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const err = new Error('aborted');
  err.name = 'AbortError';
  throw err;
}

async function _fit(examples, { signal } = {}) {
  const n = examples.length;
  const means = FEATURE_KEYS.map(k => examples.reduce((s, r) => s + r.features[k], 0) / n);
  const scales = FEATURE_KEYS.map((k, i) => {
    const variance = examples.reduce((s, r) => s + (r.features[k] - means[i]) ** 2, 0) / n;
    return Math.max(0.05, Math.sqrt(variance));
  });
  const x = examples.map(r => FEATURE_KEYS.map((k, i) => (r.features[k] - means[i]) / scales[i]));
  const y = examples.map(r => r.label === 1 ? 1 : 0);
  const weights = FEATURE_KEYS.map(() => 0);
  let bias = 0;
  const l2 = 0.03;
  for (let iter = 0; iter < 450; iter++) {
    _throwIfAborted(signal);
    const gw = FEATURE_KEYS.map((_, j) => l2 * weights[j]);
    let gb = 0;
    for (let row = 0; row < n; row++) {
      let z = bias;
      for (let j = 0; j < weights.length; j++) z += weights[j] * x[row][j];
      const err = _sigmoid(z) - y[row];
      gb += err;
      for (let j = 0; j < weights.length; j++) gw[j] += err * x[row][j];
    }
    const rate = 0.35 / (1 + iter * 0.003);
    for (let j = 0; j < weights.length; j++) weights[j] -= rate * gw[j] / n;
    bias -= rate * gb / n;
    if (iter % 20 === 19) await _yield();
  }
  return { weights, means, scales, bias };
}
function predictProbability(model, input) {
  if (!model || !Array.isArray(model.weights) || model.weights.length !== FEATURE_KEYS.length) return null;
  const features = sanitizeFeatures(input);
  let z = Number(model.bias) || 0;
  for (let i = 0; i < FEATURE_KEYS.length; i++) {
    const mean = Number(model.means?.[i]) || 0;
    const scale = Math.max(0.000001, Number(model.scales?.[i]) || 1);
    z += (Number(model.weights[i]) || 0) * (features[FEATURE_KEYS[i]] - mean) / scale;
  }
  return _sigmoid(z);
}

function averagePrecision(scored) {
  const positives = scored.filter(r => r.label === 1).length;
  if (!positives) return 0;
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  let tp = 0, fp = 0, previousRecall = 0, sum = 0;
  // Alle Gleichstände gemeinsam auswerten: AP darf nicht davon abhängen,
  // ob ein positives oder negatives Beispiel zufällig zuerst im Array steht.
  for (let i = 0; i < sorted.length;) {
    const score = sorted[i].score;
    let groupPos = 0, groupNeg = 0;
    while (i < sorted.length && sorted[i].score === score) {
      if (sorted[i].label === 1) groupPos++; else groupNeg++;
      i++;
    }
    tp += groupPos;
    fp += groupNeg;
    const recall = tp / positives;
    sum += (recall - previousRecall) * (tp / (tp + fp));
    previousRecall = recall;
  }
  return sum;
}
function bestThreshold(scored, minPrecision = 0) {
  const thresholds = [...new Set(scored.map(r => r.score))].sort((a, b) => b - a);
  let best = null;
  for (const threshold of thresholds) {
    let tp = 0, fp = 0, fn = 0;
    for (const r of scored) {
      if (r.score >= threshold && r.label === 1) tp++;
      else if (r.score >= threshold) fp++;
      else if (r.label === 1) fn++;
    }
    const precision = tp + fp ? tp / (tp + fp) : 1;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
    if (precision + 1e-12 < minPrecision) continue;
    const candidate = { threshold, precision, recall, f1, tp, fp, fn };
    if (!best || candidate.f1 > best.f1 + 1e-12
      || (Math.abs(candidate.f1 - best.f1) < 1e-12 && candidate.recall > best.recall)) best = candidate;
  }
  return best || { threshold: 0.5, precision: 0, recall: 0, f1: 0, tp: 0, fp: 0, fn: 0 };
}

async function _outOfFold(examples, { signal } = {}) {
  const foldOf = new Map();
  for (const label of [1, -1]) {
    examples.filter(r => r.label === label).sort((a, b) => a.id - b.id)
      .forEach((r, ix) => foldOf.set(r, ix % FOLDS));
  }
  const predicted = [];
  for (let fold = 0; fold < FOLDS; fold++) {
    const train = examples.filter(r => foldOf.get(r) !== fold);
    const test = examples.filter(r => foldOf.get(r) === fold);
    if (!test.length) continue;
    if (!train.some(r => r.label === 1) || !train.some(r => r.label === -1)) return null;
    const model = await _fit(train, { signal });
    for (const r of test) predicted.push({ ...r, score: predictProbability(model, r.features) });
  }
  return predicted;
}

async function trainSemanticModel(input, { signal } = {}) {
  const examples = _rows(input);
  const positives = examples.filter(r => r.label === 1).length;
  const negatives = examples.length - positives;
  const baseMetrics = { labels: examples.length, positives, negatives, minLabels: MIN_LABELS, minPerClass: MIN_PER_CLASS };
  if (examples.length < MIN_LABELS || positives < MIN_PER_CLASS || negatives < MIN_PER_CLASS) {
    return { active: false, threshold: 0.5, weights: [], means: [], scales: [], bias: 0,
      metrics: { ...baseMetrics, reason: 'insufficient_labels' } };
  }
  const oof = await _outOfFold(examples, { signal });
  if (!oof || oof.length !== examples.length) {
    return { active: false, threshold: 0.5, weights: [], means: [], scales: [], bias: 0,
      metrics: { ...baseMetrics, reason: 'validation_impossible' } };
  }
  const modelScored = oof.map(r => ({ label: r.label, score: r.score }));
  const baseScored = oof.map(r => ({ label: r.label, score: r.features.baseScore }));
  const modelAP = averagePrecision(modelScored);
  const baselineAP = averagePrecision(baseScored);
  const chosen = bestThreshold(modelScored, MIN_PRECISION);
  const baseline = bestThreshold(baseScored);
  const improved = chosen.f1 >= baseline.f1 + 0.02
    || (modelAP >= baselineAP + 0.02 && chosen.f1 >= baseline.f1);
  const active = improved && chosen.tp > 0 && chosen.precision >= MIN_PRECISION;
  const fitted = await _fit(examples, { signal });
  return {
    ...fitted,
    active,
    threshold: chosen.threshold,
    metrics: {
      ...baseMetrics,
      reason: active ? 'validated' : 'not_better_than_baseline',
      modelAP, baselineAP,
      modelPrecision: chosen.precision, modelRecall: chosen.recall, modelF1: chosen.f1,
      baselinePrecision: baseline.precision, baselineRecall: baseline.recall, baselineF1: baseline.f1,
      minPrecision: MIN_PRECISION,
    },
  };
}

module.exports = {
  MIN_LABELS, MIN_PER_CLASS, MIN_PRECISION,
  trainSemanticModel, predictProbability, averagePrecision, bestThreshold,
};
