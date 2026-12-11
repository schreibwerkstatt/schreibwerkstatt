'use strict';
// Geteilte Begriffe des semantischen Active Learning: Lernaufgaben, Feature-
// Version, stabile Hashes und validierte Metadaten. Kein Rohtext in der DB.

const crypto = require('crypto');
const embed = require('../embed');
const rerank = require('../rerank');

const FEATURE_VERSION = 1;
const TASKS = Object.freeze(['search', 'beat', 'motif', 'redundancy']);
const TASK_SET = new Set(TASKS);
// Eine gemeinsame, flache Vektorform. Nicht verwendete Merkmale sind 0; jedes
// Task-Modell lernt nur die für seine Fragestellung relevanten Gewichte.
const FEATURE_KEYS = Object.freeze([
  'baseScore', 'cos', 'hasCos', 'rerank', 'hasRerank', 'margin', 'gap', 'rank', 'count',
  'page', 'scene', 'research', 'figure', 'queryLen', 'description', 'chapterMatch',
  'figureScoped', 'modeLike', 'sameChapter', 'pageDistance', 'nameSimilarity',
  'lengthRatio', 'neighbor', 'trigger',
]);
const FEATURE_SET = new Set(FEATURE_KEYS);

function normalizeText(value) {
  return String(value == null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ');
}
function textHash(value) {
  return crypto.createHash('sha256').update(normalizeText(value), 'utf8').digest('hex');
}
function currentModelKey() {
  const model = embed.getConfig().model || 'unknown';
  const rr = rerank.isEnabled() ? rerank.getConfig().model || 'unknown' : 'off';
  return crypto.createHash('sha256').update(`v${FEATURE_VERSION}|${model}|${rr}`, 'utf8').digest('hex').slice(0, 32);
}

function clamp01(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}
function sanitizeFeatures(input) {
  const out = {};
  for (const key of FEATURE_KEYS) {
    const n = Number(input?.[key]);
    out[key] = Number.isFinite(n) ? Math.max(-20, Math.min(20, n)) : 0;
  }
  return out;
}
function makeMetadata(task, { queryText = '', targetText = '', features = {} } = {}) {
  if (!TASK_SET.has(task)) throw new Error(`Unknown semantic learning task: ${task}`);
  return {
    task,
    modelKey: currentModelKey(),
    queryHash: textHash(queryText),
    targetHash: textHash(Array.isArray(targetText) ? targetText.join('\u241f') : targetText),
    features: sanitizeFeatures(features),
  };
}

function validMetadata(meta) {
  return !!meta && TASK_SET.has(meta.task)
    && /^[a-f0-9]{32}$/.test(String(meta.modelKey || ''))
    && /^[a-f0-9]{64}$/.test(String(meta.queryHash || ''))
    && /^[a-f0-9]{64}$/.test(String(meta.targetHash || ''))
    && meta.features && typeof meta.features === 'object' && !Array.isArray(meta.features)
    && Object.keys(meta.features).every(k => FEATURE_SET.has(k)
      && Number.isFinite(Number(meta.features[k])) && Math.abs(Number(meta.features[k])) <= 20);
}

function priorityFor({ rank = 0, learningScore = null, threshold = 0.5 } = {}) {
  // Cold Start: ohne Modell gibt es keine Unsicherheit. Die Spitze einer Liste
  // ist fast immer relevant, das Ende fast nie — lernwertig ist die Mitte, wo die
  // Grenze der bisherigen Regel liegt. Spitzentreffer zu markieren lenkte die
  // ersten Labels auf die ohnehin sicheren Fälle.
  if (learningScore == null) return clamp01(1 - Math.abs(Number(rank) - 0.5) * 2);
  // Unsicherheit nahe der Entscheidungsgrenze ist für Active Learning am
  // informativsten. Ein zusätzlicher Rank-Term hält auch frühe Treffer sichtbar.
  const uncertainty = 1 - Math.min(1, Math.abs(learningScore - threshold) * 4);
  return clamp01(uncertainty * 0.8 + (1 - rank) * 0.2);
}

module.exports = {
  FEATURE_VERSION, FEATURE_KEYS, TASKS, TASK_SET,
  normalizeText, textHash, currentModelKey, clamp01, sanitizeFeatures,
  makeMetadata, validMetadata, priorityFor,
};
