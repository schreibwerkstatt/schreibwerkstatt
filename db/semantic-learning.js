'use strict';
// Persistenz für das generelle semantische Active Learning. Nur Metadaten und
// numerische Features, keine Suchfragen oder Manuskripttexte.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { requireUserEmail } = require('./write-helpers');
require('./migrations');

const MAX_TRAINING_LABELS = 2000;

function recordFeedback(row) {
  const userEmail = requireUserEmail(row.userEmail);
  const origin = row.origin || 'explicit';
  const bookId = row.bookId || null;
  // book_id ist im Unique-Key nullbar: SQLite behandelt NULLs dort als
  // verschieden, ON CONFLICT greift also nie. Solche Zeilen entstehen nur durch
  // Buchlöschung (FK SET NULL) und werden nie wieder gelesen — vor dem Insert
  // ersetzen statt bei jeder Neubewertung ein Duplikat anzuhäufen.
  if (bookId == null) {
    db.prepare(`DELETE FROM semantic_feedback
      WHERE user_email = ? AND book_id IS NULL AND task = ? AND model_key = ? AND query_hash = ? AND target_hash = ?`)
      .run(userEmail, row.task, row.modelKey, row.queryHash, row.targetHash);
  }
  db.prepare(`
    INSERT INTO semantic_feedback
      (user_email, book_id, task, model_key, query_hash, target_hash, label, origin, features_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL}, ${NOW_ISO_SQL})
    ON CONFLICT(user_email, book_id, task, model_key, query_hash, target_hash) DO UPDATE SET
      label = excluded.label, origin = excluded.origin,
      features_json = excluded.features_json, updated_at = excluded.updated_at
    -- Ein Ausblenden überschreibt keine bewusste Bewertung: sonst nähme das
    -- spätere «wieder anzeigen» (löscht nur origin='dismissal') sie mit.
    WHERE excluded.origin <> 'dismissal' OR semantic_feedback.origin = 'dismissal'
  `).run(
    userEmail, bookId, row.task, row.modelKey, row.queryHash, row.targetHash,
    row.label, origin, JSON.stringify(row.features || {}),
  );
}

function deleteFeedback(row) {
  const origin = row.origin || null;
  return db.prepare(`DELETE FROM semantic_feedback
    WHERE user_email = ? AND book_id IS ? AND task = ? AND model_key = ? AND query_hash = ? AND target_hash = ?
      AND (? IS NULL OR origin = ?)`)
    .run(requireUserEmail(row.userEmail), row.bookId || null, row.task, row.modelKey,
      row.queryHash, row.targetHash, origin, origin).changes;
}

function feedbackLabelMap(userEmail, task, modelKey, pairs, bookId = null) {
  requireUserEmail(userEmail);
  const map = new Map();
  const unique = [...new Map((pairs || []).map(p => [`${p.queryHash}:${p.targetHash}`, p])).values()];
  for (let off = 0; off < unique.length; off += 100) {
    const part = unique.slice(off, off + 100);
    if (!part.length) continue;
    const where = part.map(() => '(query_hash = ? AND target_hash = ?)').join(' OR ');
    const args = [userEmail, bookId || null, task, modelKey, ...part.flatMap(p => [p.queryHash, p.targetHash])];
    const rows = db.prepare(`SELECT query_hash, target_hash, label FROM semantic_feedback
      WHERE user_email = ? AND book_id IS ? AND task = ? AND model_key = ? AND (${where})`).all(...args);
    for (const r of rows) map.set(`${r.query_hash}:${r.target_hash}`, r.label);
  }
  return map;
}

function clearFeedbackForBookTask(userEmail, bookId, task, { origin = null } = {}) {
  return db.prepare(`DELETE FROM semantic_feedback
    WHERE user_email = ? AND book_id = ? AND task = ? AND (? IS NULL OR origin = ?)`)
    .run(requireUserEmail(userEmail), bookId, task, origin, origin).changes;
}

function listTrainingRows(userEmail, task, modelKey) {
  // Aktuellste Labels zuerst deckeln, dann zeitlich aufsteigend trainieren.
  // So bleibt die Arbeit pro Lauf begrenzt, ohne ältere Bewertungen löschen zu
  // müssen; Status und spätere Neuaufträge behalten alle Zeilen.
  return db.prepare(`SELECT id, label, query_hash, features_json, updated_at FROM semantic_feedback
    WHERE user_email = ? AND task = ? AND model_key = ?
    ORDER BY updated_at DESC, id DESC LIMIT ?`)
    .all(requireUserEmail(userEmail), task, modelKey, MAX_TRAINING_LABELS).reverse();
}

function listFeedbackModelKeys(userEmail, bookId) {
  return db.prepare(`SELECT DISTINCT model_key FROM semantic_feedback
    WHERE user_email = ? AND book_id = ? ORDER BY model_key`)
    .all(requireUserEmail(userEmail), bookId).map(row => row.model_key);
}

function saveModel(row) {
  db.prepare(`
    INSERT INTO semantic_learning_models
      (user_email, task, model_key, active, weights_json, means_json, scales_json,
       bias, threshold, metrics_json, trained_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
    ON CONFLICT(user_email, task, model_key) DO UPDATE SET
      active = excluded.active, weights_json = excluded.weights_json,
      means_json = excluded.means_json, scales_json = excluded.scales_json,
      bias = excluded.bias, threshold = excluded.threshold,
      metrics_json = excluded.metrics_json, trained_at = excluded.trained_at
  `).run(
    requireUserEmail(row.userEmail), row.task, row.modelKey, row.active ? 1 : 0,
    JSON.stringify(row.weights || []), JSON.stringify(row.means || []),
    JSON.stringify(row.scales || []), row.bias || 0, row.threshold ?? 0.5,
    JSON.stringify(row.metrics || {}),
  );
}

function getModel(userEmail, task, modelKey, { activeOnly = false } = {}) {
  return db.prepare(`SELECT * FROM semantic_learning_models
    WHERE user_email = ? AND task = ? AND model_key = ?${activeOnly ? ' AND active = 1' : ''}`)
    .get(requireUserEmail(userEmail), task, modelKey) || null;
}

// Konten, deren Modelle für `modelKey` nicht zum gespeicherten Feedback passen:
// neuere Labels als der letzte Lauf, eine andere Labelzahl (gelöscht) oder ein
// aktives Modell ohne verbliebene Labels. Speist das Nachholen nach Neustart —
// der Entprell-Timer lebt nur im Speicher.
function listStaleTrainingAccounts(modelKey) {
  const rows = db.prepare(`
    SELECT f.user_email, f.task, COUNT(*) AS n, MAX(f.updated_at) AS last,
           m.trained_at, m.metrics_json
      FROM semantic_feedback f
      LEFT JOIN semantic_learning_models m
        ON m.user_email = f.user_email AND m.task = f.task AND m.model_key = f.model_key
     WHERE f.model_key = ?
     GROUP BY f.user_email, f.task, m.trained_at, m.metrics_json
  `).all(modelKey);
  const stale = new Set();
  for (const r of rows) {
    let labels = null;
    try { labels = JSON.parse(r.metrics_json || 'null')?.labels ?? null; } catch { labels = null; }
    if (!r.trained_at || r.last > r.trained_at || labels !== Math.min(r.n, MAX_TRAINING_LABELS)) {
      stale.add(r.user_email);
    }
  }
  const orphaned = db.prepare(`
    SELECT DISTINCT m.user_email FROM semantic_learning_models m
     WHERE m.model_key = ? AND m.active = 1
       AND NOT EXISTS (SELECT 1 FROM semantic_feedback f
                        WHERE f.user_email = m.user_email AND f.task = m.task AND f.model_key = m.model_key)
  `).all(modelKey);
  for (const r of orphaned) stale.add(r.user_email);
  return [...stale];
}

function learningStatus(userEmail, modelKey) {
  requireUserEmail(userEmail);
  return db.prepare(`
    SELECT f.task, COUNT(f.id) AS labels,
           SUM(CASE WHEN f.label = 1 THEN 1 ELSE 0 END) AS positives,
           SUM(CASE WHEN f.label = -1 THEN 1 ELSE 0 END) AS negatives,
           m.active, m.threshold, m.metrics_json, m.trained_at
      FROM semantic_feedback f
      LEFT JOIN semantic_learning_models m
        ON m.user_email = f.user_email AND m.task = f.task AND m.model_key = f.model_key
     WHERE f.user_email = ? AND f.model_key = ?
     GROUP BY f.task, m.active, m.threshold, m.metrics_json, m.trained_at
     ORDER BY f.task
  `).all(userEmail, modelKey).map(r => ({
    task: r.task, labels: r.labels, positives: r.positives, negatives: r.negatives,
    active: r.active === 1, threshold: r.threshold,
    metrics: r.metrics_json ? JSON.parse(r.metrics_json) : null, trainedAt: r.trained_at,
  }));
}

// Lernstand aller Konten mit Bewertungen unter dieser Modellversion — nur für
// den Admin-Tab Semantik (routes/admin-semantic-learning.js). Gleiche Zeilenform
// wie learningStatus, plus Konto und Anzeigename.
function learningStatusAll(modelKey) {
  return db.prepare(`
    SELECT f.user_email, u.display_name, f.task, COUNT(f.id) AS labels,
           SUM(CASE WHEN f.label = 1 THEN 1 ELSE 0 END) AS positives,
           SUM(CASE WHEN f.label = -1 THEN 1 ELSE 0 END) AS negatives,
           m.active, m.threshold, m.metrics_json, m.trained_at
      FROM semantic_feedback f
      LEFT JOIN app_users u ON u.email = f.user_email
      LEFT JOIN semantic_learning_models m
        ON m.user_email = f.user_email AND m.task = f.task AND m.model_key = f.model_key
     WHERE f.model_key = ?
     GROUP BY f.user_email, u.display_name, f.task, m.active, m.threshold, m.metrics_json, m.trained_at
     ORDER BY f.user_email, f.task
  `).all(modelKey).map(r => ({
    userEmail: r.user_email, displayName: r.display_name || null,
    task: r.task, labels: r.labels, positives: r.positives, negatives: r.negatives,
    active: r.active === 1, threshold: r.threshold,
    metrics: r.metrics_json ? JSON.parse(r.metrics_json) : null, trainedAt: r.trained_at,
  }));
}

// Lernstand EINER Aufgabe fürs Feedback-Echo (PUT/DELETE /semantic-learning):
// Labels, verschiedene Anfragen und ob ein aktives Modell greift.
function taskProgress(userEmail, task, modelKey) {
  requireUserEmail(userEmail);
  const r = db.prepare(`
    SELECT COUNT(*) AS labels, COUNT(DISTINCT query_hash) AS queries
      FROM semantic_feedback WHERE user_email = ? AND task = ? AND model_key = ?
  `).get(userEmail, task, modelKey);
  const model = getModel(userEmail, task, modelKey, { activeOnly: true });
  return { labels: r.labels, queries: r.queries, active: !!model };
}

module.exports = {
  taskProgress,
  MAX_TRAINING_LABELS,
  recordFeedback, deleteFeedback, clearFeedbackForBookTask, feedbackLabelMap, listTrainingRows,
  listFeedbackModelKeys, saveModel, getModel, learningStatus, learningStatusAll, listStaleTrainingAccounts,
};
