'use strict';
// Modellstufen der Jobs, für Claude und openai-compat. Jeder Job läuft auf einer von vier
// Stufen (lib/ai/job-tiers.js: max, strong, standard, light); welche, stellt der Admin pro
// Provider und Job ein (`ai.<provider>.tier.job.<typ>`, Default aus dem Katalog des
// Providers). Ein Job, der im Katalog fehlt, läuft stark.
//
// «stark» ist das Instanz-Modell mit den globalen Werten — dafür braucht es keinen
// Job-Bag. Die übrigen Stufen werden als Job-Bag gebunden: einmal beim Job-Start in der
// Queue (queue.js), damit JEDER Job seiner Stufe folgt, ohne dass das Job-Modul daran
// denken muss. Job-Module legen danach ihre eigenen Felder per bindJobOverride dazu
// (mischen, nie ersetzen).
//
// Claude: Stufe = Modell, Fenster, Output-Cap, Timeout (`ai.claude.*.tier.<stufe>`); ohne
// Modell läuft die Stufe wie «stark». Ein eigener Claude-Zugang tauscht nur den Key.
// openai-compat: Stufe = die Felder aus OPENAI_COMPAT_TIER_FIELDS
// (`ai.openai-compat.<feld>.tier.<stufe>`), jedes einzeln leer/0/«inherit» = globaler Wert.
// Ein KI-Profil kann je Stufe eigene Werte tragen (`ai_profiles.tiers_json`): ohne eigenen
// Host über den Instanz-Stufen, mit eigenem Host OHNE sie — dort beschreiben die
// Instanz-Stufen Modelle eines anderen Servers.
//
// Nie bei eigenem Endpunkt (dort zählt das Modell des Users, wie bei jedem
// Instanz-Override). Das Modell gehört in die cacheVersion des Jobs — `_modelName` liest
// es aus dem Bag.

const appSettings = require('../../../lib/app-settings');
const { aiSetting, activeProfile, usesOwnEndpoint } = require('../../../lib/ai/profile');
const {
  bindJobOverride, contextSafetyMargin, _claudeModelContext, _claudeModelMaxOut,
} = require('../../../lib/ai/config');
const {
  TIERS, JOB_TIER_CATALOG, OPENAI_COMPAT_TIER_CATALOG, OPENAI_COMPAT_TIER_FIELDS,
} = require('../../../lib/ai/job-tiers');
const { getContext } = require('../../../lib/log-context');
const { _modelName } = require('./model');
const logger = require('../../../logger');

const TIER_PROVIDERS = Object.freeze(['claude', 'openai-compat']);
const _defaults = (catalog) => Object.freeze(Object.fromEntries(catalog.map(j => [j.type, j.tier])));
const DEFAULT_TIERS_BY_PROVIDER = Object.freeze({
  claude: _defaults(JOB_TIER_CATALOG),
  'openai-compat': _defaults(OPENAI_COMPAT_TIER_CATALOG),
});
// Claude-Vorbelegung (Altname, gelesen von Tests und Prognosen).
const DEFAULT_TIERS = DEFAULT_TIERS_BY_PROVIDER.claude;

function jobTier(jobType, provider = 'claude') {
  const defaults = DEFAULT_TIERS_BY_PROVIDER[provider];
  if (!defaults || !Object.prototype.hasOwnProperty.call(defaults, jobType)) return 'strong';
  const v = appSettings.get(`ai.${provider}.tier.job.${jobType}`);
  return TIERS.includes(v) ? v : defaults[jobType];
}

// Modell der Stufe «stark»: Profil > Instanz. Bewusst nicht `_modelName`, das im Job den
// Bag einer anderen Stufe läse.
function _strongModel(provider, opts) {
  if (provider === 'openai-compat') return aiSetting('openai-compat', 'model', opts) || 'llama3.2';
  return aiSetting('claude', 'model', opts) || 'claude-sonnet-5-5';
}

// ── Claude ───────────────────────────────────────────────────────────────────
// Konfiguration einer Stufe als Bag-Felder, oder null = läuft wie «stark» (Stufe
// «stark» selbst oder eine Stufe ohne Modell). Fenster und Output ohne eigenen Wert
// kommen aus dem Modell der Stufe, nicht vom globalen Wert — der beschreibt das
// starke Modell. Der Output wird aufs Modell-Limit geklemmt (sonst HTTP 400).
function _claudeTierSpec(tier) {
  const model = String(appSettings.get(`ai.claude.model.tier.${tier}`) || '').trim();
  if (!model) return null;
  const num = (field) => parseInt(appSettings.get(`ai.claude.${field}.tier.${tier}`), 10) || 0;
  const modelMaxOut = _claudeModelMaxOut(model);
  const contextWindow = num('context_window') || _claudeModelContext(model);
  const maxTokensOut = Math.min(num('max_tokens_out') || modelMaxOut, modelMaxOut);
  if (maxTokensOut + contextSafetyMargin(contextWindow) >= contextWindow) {
    logger.warn(`Modellstufe ${tier}: max_tokens_out=${maxTokensOut} lässt im Fenster ${contextWindow} keinen Platz fürs Input.`);
  }
  const spec = { model, contextWindow, maxTokensOut };
  const timeoutMs = num('timeout_ms');
  if (timeoutMs) spec.timeoutMs = timeoutMs;
  return spec;
}

// ── openai-compat ────────────────────────────────────────────────────────────
// Ein Feldwert als Bag-Wert, oder undefined = «globaler Wert».
function _ocBagValue(field, raw) {
  if (raw === null || raw === undefined) return undefined;
  if (field.type === 'text') {
    const s = String(raw).trim();
    return s || undefined;
  }
  if (field.type === 'think') {
    if (raw === 'on' || raw === true) return true;
    if (raw === 'off' || raw === false) return false;
    return undefined;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

// Rohwerte der Stufe: Profil-Stufe über Instanz-Stufe. Ein Profil mit eigenem Host
// sieht die Instanz-Stufen nicht.
function _ocTierRaw(tier, opts) {
  const prof = activeProfile(opts);
  const own = prof && prof.provider === 'openai-compat' && !prof.owner_email ? prof : null;
  const profTier = own?.tiers?.[tier] || {};
  const withInstance = !own?.host;
  const raw = {};
  for (const f of OPENAI_COMPAT_TIER_FIELDS) {
    const pv = profTier[f.key];
    if (pv !== undefined && pv !== null && pv !== '' && pv !== 'inherit') raw[f.key] = pv;
    else if (withInstance) raw[f.key] = appSettings.get(`ai.openai-compat.${f.key}.tier.${tier}`);
  }
  return raw;
}

function _ocTierSpec(tier, opts) {
  const raw = _ocTierRaw(tier, opts);
  const spec = {};
  for (const f of OPENAI_COMPAT_TIER_FIELDS) {
    const v = _ocBagValue(f, raw[f.key]);
    if (v !== undefined) spec[f.bag] = v;
  }
  if (!Object.keys(spec).length) return null;
  const ctx = spec.contextWindow || Number(aiSetting('openai-compat', 'context_window', opts)) || 0;
  const out = spec.maxTokensOut || Number(aiSetting('openai-compat', 'max_tokens_out', opts)) || 0;
  if (ctx && out && out + contextSafetyMargin(ctx) >= ctx) {
    logger.warn(`Modellstufe ${tier} (openai-compat): max_tokens_out=${out} lässt im Fenster ${ctx} keinen Platz fürs Input.`);
  }
  return spec;
}

// Bag-Felder einer Stufe, oder null = läuft wie «stark».
function tierSpec(tier, provider = 'claude', opts) {
  if (tier === 'strong' || !TIERS.includes(tier)) return null;
  if (provider === 'claude') return _claudeTierSpec(tier);
  if (provider === 'openai-compat') return _ocTierSpec(tier, opts);
  return null;
}

// Bag-Felder der Stufe eines Jobs für einen Provider, oder null (Provider ohne Stufen,
// eigener Endpunkt, Stufe läuft wie «stark»). `opts` ({ userEmail }) ausserhalb des
// Job-Kontexts.
function jobTierSpec(jobType, provider, opts) {
  if (!TIER_PROVIDERS.includes(provider) || usesOwnEndpoint(opts)) return null;
  return tierSpec(jobTier(jobType, provider), provider, opts);
}

// Modell eines Job-Typs bzw. Einzel-Calls ohne Nebenwirkung (Job-Anlage für
// job_runs.model, Per-Call-Modell von Extraktion und Chat-Titel). Ein Einzel-Call, der im
// Katalog des Providers fehlt (openai-compat), läuft mit dem Modell seines Jobs.
function tierModel(jobType, provider, opts) {
  if (!TIER_PROVIDERS.includes(provider)) return _modelName(provider, opts);
  if (provider === 'openai-compat' && !Object.prototype.hasOwnProperty.call(DEFAULT_TIERS_BY_PROVIDER[provider], jobType)) {
    return _modelName(provider, opts);
  }
  if (usesOwnEndpoint(opts)) return _strongModel(provider, opts);
  return jobTierSpec(jobType, provider, opts)?.model || _strongModel(provider, opts);
}

// Stufe des Jobs als Bag binden, gemischt in einen schon gebundenen Bag (der gewinnt:
// er ist entweder dieselbe Stufe oder eine spätere Job-Einstellung). Ruft die Queue
// beim Start jedes Jobs; ausserhalb der Queue (Prognose der Komplettanalyse) ruft es
// der Aufrufer selbst. Rückgabe: true, wenn ein Bag gebunden wurde.
function bindJobTier(jobType, provider, log = null) {
  const spec = jobTierSpec(jobType, provider);
  if (!spec) return false;
  const cur = getContext().aiJob;
  const own = cur && cur.provider === provider ? cur : {};
  const missing = Object.fromEntries(Object.entries(spec).filter(([k]) => own[k] == null || own[k] === ''));
  const bag = bindJobOverride(provider, missing);
  log?.info(`Modellstufe ${jobTier(jobType, provider)}: ${JSON.stringify(bag)}.`);
  return true;
}

// Für Job-Module: Stufe sicherstellen (idempotent zur Bindung in der Queue), optional
// weitere Bag-Felder dazulegen (`extra`, z.B. Effort) und das laufende Modell liefern —
// für cacheVersion und Log. Bei Providern ohne Stufen bleibt der Bag unberührt.
function applyTierAiOverrides(_jobId, jobType, provider, log, { extra } = {}) {
  if (!TIER_PROVIDERS.includes(provider)) return _modelName(provider);
  bindJobTier(jobType, provider);
  if (extra && Object.keys(extra).length) bindJobOverride(provider, extra);
  const model = _modelName(provider);
  log?.info(`Modellstufe ${jobTier(jobType, provider)}: ${model}.`);
  return model;
}

module.exports = {
  TIER_PROVIDERS, DEFAULT_TIERS, DEFAULT_TIERS_BY_PROVIDER,
  jobTier, tierSpec, jobTierSpec, tierModel, bindJobTier, applyTierAiOverrides,
};
