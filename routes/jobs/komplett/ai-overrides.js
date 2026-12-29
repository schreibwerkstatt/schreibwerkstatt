'use strict';
const appSettings = require('../../../lib/app-settings');
const { getContext } = require('../../../lib/log-context');

// ── Per-Job-Overrides für die Komplettanalyse-Familie ─────────────────────────
// Claude: Modell, Kontextfenster und Output-Cap kommen aus der Modellstufe des Jobs
// (routes/jobs/shared/model-tier.js, gebunden beim Job-Start; Default «stark» =
// globale Werte). Dazu kommen hier der Effort (`ai.claude.effort.komplett`) und der
// Hard-Timeout (`ai.claude.timeout_ms.komplett`), die an der Pipeline hängen, nicht
// am Modell.
// openai-compat: alles kommt aus der Modellstufe des Jobs — Modell, Fenster, Output-Cap,
// Timeout und Thinking (vorbelegt «max»: Thinking aus, 60 Min Timeout; lib/ai/job-tiers.js).
// Gemischt in den bestehenden Bag (lib/ai/config.js#jobOverride liest ihn für alle
// Calls dieses Jobs, ohne globale Calls zu beeinflussen).
//
// Per-Call-Timeout-Default, wenn die Analyse auf eigenem Modell läuft (Stufe mit
// Modell), aber kein expliziter Timeout (Claude: timeout_ms.komplett, openai-compat:
// Timeout der Stufe): 30 Min. Begründung: (a) die globalen 10 Min sind für
// Single-Pass-Calls über ein ganzes Buch zu knapp; (b) 30 Min < 1h-Prompt-Cache-TTL —
// aufeinanderfolgende Claude-Calls (P1…P8, alle auf demselben gecachten 1h-Buchtext-
// Block) stossen den Cache so stets vor Ablauf neu an.
const KOMPLETT_DEFAULT_TIMEOUT_MS = 1800000; // 30 min

// Provider mit eigenem Komplett-Override. Ollama fehlt bewusst: dort ist das Modell an
// das lokal geladene Gewicht gebunden, ein zweites Analyse-Modell danebenzustellen
// hiesse VRAM-Tausch mitten im Job.
const KOMPLETT_OVERRIDE_PROVIDERS = new Set(['claude', 'openai-compat']);

// Liefert `{ aiJob: <gemischter Bag> }` zum Setzen per setContext, oder null.
// `jobType`: Stufe, die ausserhalb der Queue nachgebunden wird (Prognose); im Job
// ist sie schon gebunden und der Aufruf idempotent.
function _komplettAiOverrides(effectiveProvider, jobType = null) {
  const p = effectiveProvider;
  if (!KOMPLETT_OVERRIDE_PROVIDERS.has(p)) return null;
  const fields = {};
  const { bindJobTier } = require('../shared/model-tier');
  bindJobTier(jobType || getContext().job || 'komplett-analyse', p);
  const tierBag = getContext().aiJob;
  const ownModel = !!(tierBag && tierBag.provider === p && tierBag.model);
  if (p === 'claude') {
    // Effort greift für ALLE Claude-Calls des Jobs (P1–P8 + Kontinuität); ungültige Werte
    // mappt _resolveClaudeEffort still auf null. Auf Nicht-Effort-Modellen (Sonnet 4.5/Haiku)
    // klemmt _claudeOutputConfigParams selbst (kein 400).
    const effort = String(appSettings.get('ai.claude.effort.komplett') || '').trim().toLowerCase();
    if (effort) fields.effort = effort;
  }
  const timeoutMs = p === 'claude' ? parseInt(appSettings.get('ai.claude.timeout_ms.komplett'), 10) || 0 : 0;
  if (timeoutMs > 0) {
    fields.timeoutMs = timeoutMs;
  } else if (ownModel && !(p === 'openai-compat' && tierBag.timeoutMs)) {
    // Ein Stufen-Timeout von openai-compat ist explizit und bleibt. Sonst nie unter einen
    // expliziten Stufen- bzw. globalen Wert senken.
    const tierTimeout = Number(tierBag.timeoutMs) || 0;
    const globalTimeoutMs = parseInt(appSettings.get(`ai.${p}.timeout_ms`), 10) || 600000;
    fields.timeoutMs = Math.max(KOMPLETT_DEFAULT_TIMEOUT_MS, tierTimeout || globalTimeoutMs);
  }
  const cur = getContext().aiJob;
  const base = cur && cur.provider === p ? cur : { provider: p };
  const bag = { ...base, ...fields };
  // Nur `provider` im Bag = nichts überschrieben → gar keinen Bag setzen.
  return Object.keys(bag).length > 1 ? { aiJob: bag } : null;
}

module.exports = {
  _komplettAiOverrides,
};
