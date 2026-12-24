'use strict';
// Tolerantes Lesen gespeicherter JSON-Spalten (`*_json`, Listen in TEXT-Spalten).
// Eine leere oder kaputte Spalte ist beim Lesen kein Fehler, sondern ein
// fehlender Wert: der Aufrufer bekommt den Fallback und rendert «nichts» statt
// eines Absturzes. Für KI-Antworten gilt das NICHT — die laufen über
// `parseJSON` (lib/ai/parse.js) und werfen.

/** JSON-Text → Wert; null/''/kaputt → `fallback`. */
function parseJsonCol(raw, fallback = null) {
  if (raw == null || raw === '') return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

/** JSON-Text → Array; alles andere (auch ein gültiges Nicht-Array) → []. */
function parseJsonArray(raw) {
  const v = parseJsonCol(raw);
  return Array.isArray(v) ? v : [];
}

module.exports = { parseJsonCol, parseJsonArray };
