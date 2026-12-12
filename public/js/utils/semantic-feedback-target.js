// Pure Helfer der Treffer-Bewertung (x-semantic-feedback), ohne DOM.

// Gleiche bewertete Stelle? Lernmetadaten zweier Treffer zeigen auf dasselbe
// Paar (Modellversion, Anfrage, Ziel) — dieselbe Identität wie das Label in
// semantic_feedback.
export function sameFeedbackTarget(a, b) {
  if (!a || !b) return false;
  return a.modelKey === b.modelKey && a.queryHash === b.queryHash && a.targetHash === b.targetHash;
}
