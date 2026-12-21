'use strict';
// Ist für diesen User überhaupt ein KI-Zugang eingerichtet?
//
// Für Läufe, die niemand ausdrücklich angestossen hat (Auto-Erledigt-Check der
// Ideen, nächtliche Inhaltsangaben): ohne Zugang scheitert jeder Call am Provider
// (Claude ohne Key → 401 `job.error.aiAuthFailed`), und das im Hintergrund, wo
// niemand die Meldung sieht — es bleibt nur Rauschen im Fehler-Tracking. Ein vom
// User gestarteter Job fragt hier NICHT: dort ist die Fehlermeldung die Auskunft.
//
// Prüfbar ist nur Claude (ohne Key geht nichts). Ollama und openai-compat haben
// einen Default-Host; ob der antwortet, zeigt erst der Call — sie gelten als
// eingerichtet.

const { resolveProvider } = require('./config');
const { aiApiKey } = require('./profile');

/** @param {{ userEmail?: string|null }} [opts] */
function aiConfigured(opts = {}) {
  const provider = resolveProvider(opts);
  if (provider === 'claude') return !!aiApiKey('claude', opts);
  return true;
}

module.exports = { aiConfigured };
