// Pure Helfer der Treffer-Bewertung (x-semantic-feedback), ohne DOM.

// Gleiche bewertete Stelle? Lernmetadaten zweier Treffer zeigen auf dasselbe
// Paar (Modellversion, Anfrage, Ziel) — dieselbe Identität wie das Label in
// semantic_feedback.
export function sameFeedbackTarget(a, b) {
  if (!a || !b) return false;
  return a.modelKey === b.modelKey && a.queryHash === b.queryHash && a.targetHash === b.targetHash;
}

// Lernstand aus der Feedback-Antwort (routes/semantic-learning.js#_progress) →
// Hinweis { key, params } oder null. Nur solange kein Modell greift und eine
// Schwelle fehlt: sind beide erreicht, entscheidet das Qualitäts-Gate, und das
// erklärt der Admin-Tab «Semantik». minQueries 0 = Aufgabe ohne Anfragen-Grenze.
export function learningProgressHint(progress) {
  if (!progress || progress.active) return null;
  const { labels, minLabels, queries, minQueries } = progress;
  const needLabels = labels < minLabels;
  const needQueries = minQueries > 0 && queries < minQueries;
  if (!needLabels && !needQueries) return null;
  if (!(minQueries > 0)) return { key: 'semanticFeedback.progressLabels', params: { labels, minLabels } };
  return { key: 'semanticFeedback.progress', params: { labels, minLabels, queries, minQueries } };
}
