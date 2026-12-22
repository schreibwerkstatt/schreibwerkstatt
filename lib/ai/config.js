'use strict';
// KI-Konfiguration & Auflösung: Provider-Resolution (global/per-User/ALS-Override),
// Token-Budget-Konstanten (boot-frozen + Validierung), Per-Provider-Temperatur/
// Think/Repeat-Penalty, Claude-Modell-Parameter (Sampling/Thinking/Effort/Caps).

const appSettings = require('../app-settings');
const cpt = require('./chars-per-token');
const logger = require('../../logger');
const { getContext, setContext } = require('../log-context');
const { aiSetting, profileProvider, usesOwnEndpoint } = require('./profile');
const { _claudeSupportsDynamicWebSearch, _claudeSupportsToolRemoval } = require('./claude-features');

const VALID_PROVIDERS = new Set(['claude', 'ollama', 'openai-compat']);

// Per-User-Provider-Resolution. Reihenfolge:
//   1. Provider des zugewiesenen KI-Profils (app_users.ai_profile_id)
//   2. app_settings.ai.provider
//   3. Hardcoded 'claude'
// userEmail wird ueblicherweise via ALS-Context aus dem Job/Request gezogen
// (siehe routes/jobs/shared/queue.js#runWithContext). Das Profil traegt neben dem
// Provider auch dessen Parameter (Modell, Host, Kontextfenster …) — die loest
// `aiSetting` aus ./profile auf, ueberall dort, wo frueher direkt
// `appSettings.get('ai.<provider>.<key>')` stand.
function _globalProvider() {
  const v = String(appSettings.get('ai.provider') || 'claude').toLowerCase();
  return VALID_PROVIDERS.has(v) ? v : 'claude';
}

function resolveProvider({ userEmail } = {}) {
  const email = userEmail || getContext().user || null;
  const fromProfile = profileProvider({ userEmail: email });
  if (fromProfile && VALID_PROVIDERS.has(fromProfile)) return fromProfile;
  return _globalProvider();
}

// Provider-KLASSE: 'cloud' = Frontier-Modell (volle Prompts inkl. JSON_ONLY,
// fokussierte Lektorat-Teilpässe, parallele Calls), 'local' = schwaches/lokales
// Modell (Slim-Prompts, Kombi-Call, serielle Verarbeitung, reduzierte Kontextblöcke).
// SSoT für die Klassen-Entscheidung — Konsumenten: lib/prompts-loader.js
// (Prompt-Variante), routes/jobs/lektorat-page.js (Kontextblöcke + Split),
// routes/jobs/shared/ai.js#settledAll (Serialisierung).
// openai-compat ist per Default 'local' (llama.cpp/vLLM & Co); der Schalter
// `cloud` stuft gehostete Frontier-APIs (z.B. Kimi/Moonshot, OpenAI) auf 'cloud'
// hoch — pro Profil, sonst global (`ai.openai-compat.cloud`). Per-Call gelesen →
// eine Aenderung greift ohne Restart.
// Bewusst KEIN Ersatz fuer `=== 'claude'`-Gates: Claude-API-Faehigkeiten (Prompt-Caching
// inkl. Warmup, Tool-Use, Tiered Routing, phase1_concurrency, Web-Search-Faktencheck)
// haengen weiter am Provider-NAMEN. Alles, was nur ein faehiges Modell braucht —
// Kontinuitaet, Erzaehlprofil, Verify-Filter, Remap-Rescue —, haengt an der Klasse.
function providerClass(provider, opts) {
  const p = VALID_PROVIDERS.has(provider) ? provider : 'claude';
  if (p === 'claude') return 'cloud';
  if (p === 'openai-compat' && aiSetting('openai-compat', 'cloud', opts) === true) return 'cloud';
  return 'local';
}

// Wie viele Calls verträgt dieser Provider gleichzeitig? SSoT für Phasen, die zwei
// unabhängige Calls parallel fahren wollen (z.B. Komplettanalyse P2 Figuren ∥ P3 Orte).
//   claude        — kein providerseitiges Gate hier; die Concurrency bestimmt der
//                   Aufrufer (z.B. `ai.claude.phase1_concurrency` gegen das TPM-Limit).
//   openai-compat — Semaphore mit `ai.openai-compat.max_parallel` (lib/ai/shared.js).
//                   1 = strikt seriell.
//   ollama        — 1: ein globaler Mutex serialisiert dort ALLE Calls (VRAM-Schutz),
//                   parallel angestossene Calls warten nur in der Queue.
// KEIN Ersatz für die Provider-KLASSE: «verträgt parallele Calls» ist eine Aussage über
// den Endpunkt, «ist ein fähiges Modell» eine über die Qualität. Wer parallelisiert, weil
// es schneller ist, fragt hier; wer eine Strategie wählt, fragt `providerClass`.
function maxParallelCalls(provider, opts) {
  const p = VALID_PROVIDERS.has(provider) ? provider : 'claude';
  if (p === 'ollama') return 1;
  if (p === 'openai-compat') {
    return Math.max(1, parseInt(aiSetting('openai-compat', 'max_parallel', opts), 10) || 1);
  }
  return Infinity;
}

// Kann dieser Provider Werkzeuge (Tool-Use / Function-Calling)? SSoT für die
// Pfadwahl des agentischen Buch-Chats (routes/jobs/chat/book-chat.js) UND für den
// Dispatch in ./core.js — beide müssen dieselbe Frage stellen, sonst landet ein
// User im agentischen Pfad, in dem der Call dann wirft.
//   claude        — native tool_use-Blocks.
//   openai-compat — Function-Calling, übersetzt in ./tool-translate.js. Abschaltbar
//                   über `ai.openai-compat.tools` (Endpunkte/Modelle ohne
//                   Tool-Protokoll; der Buch-Chat fällt dann auf den klassischen Pfad).
//   ollama        — kein Pfad implementiert (/api/chat kann `tools`, aber in einem
//                   eigenen Wire-Format; bis dahin klassischer Buch-Chat).
// KEIN Ersatz für die Provider-KLASSE: «kann Werkzeuge» ist eine API-Fähigkeit,
// «ist ein fähiges Modell» eine Qualitätsaussage. Recherche-Chat und Faktencheck
// fragen das über lib/websearch#webSearchStatus: ohne Werkzeuge keine Websuche.
function providerSupportsTools(provider, opts) {
  const p = VALID_PROVIDERS.has(provider) ? provider : 'claude';
  if (p === 'claude') return true;
  if (p === 'openai-compat') return appSettings.get('ai.openai-compat.tools') !== false;
  return false;
}

// Klasse des Providers, den DIESER User effektiv fährt. Der Normalfall an
// Aufrufstellen, die eine Strategie waehlen (Prompt-Variante, Lektorat-Split,
// Parallelitaet): sie interessiert der User, nicht die globale Einstellung.
function effectiveProviderClass(opts) {
  const email = opts && 'userEmail' in opts ? opts.userEmail : undefined;
  const provider = resolveProvider(email === undefined ? {} : { userEmail: email });
  return providerClass(provider, opts);
}

// Durchschnittliche Zeichen pro Token – bestimmt die Umrechnung zwischen Text-Länge
// und Token-Budget. Tokenizer-abhängig: Claude komprimiert deutschen Text effizient
// (~3 chars/token); moderne SentencePiece-Tokenizer von Mistral/Llama liegen bei
// ~4 chars/token auf deutschem Fliesstext (gemessen an Mistral-Small3.2). Falscher
// Wert → Input-Budget grob unter-/überschätzt → entweder 400-Fehler vom Provider
// oder massiv unterausgelasteter Kontext. Admin-Setting `ai.chars_per_token` für
// Modelle mit abweichendem Tokenizer.
// Boot-frozen: Anzeige-Rate und Boot-Budget (INPUT_BUDGET_CHARS) lesen den Wert beim
// Modul-Load. Admin-PUT erfordert App-Restart.
// Der Admin-Wert gilt, wenn gesetzt — sonst entscheidet der Provider, DESSEN
// Tokenizer gerade gefragt ist. `ai.chars_per_token` ist ein einziger globaler
// Key, die Tokenizer dahinter unterscheiden sich aber um ~40 %: ohne die
// Per-Provider-Defaults rechnet im Mischbetrieb (KI-Profile: ein User auf
// Claude, der naechste auf llama.cpp) der eine Provider mit der Rate des
// anderen — auf der gefaehrlichen Seite heisst das ein um ein Drittel zu
// grosses Zeichen-Budget und damit Kontext-Overflow mitten im Job.
const _PROVIDER = String(appSettings.get('ai.provider') || 'claude').toLowerCase();
const _CHARS_PER_TOKEN_EXPLICIT = appSettings.has('ai.chars_per_token')
  ? (Number(appSettings.get('ai.chars_per_token')) || null)
  : null;
// Regel und Messwerte: ./chars-per-token.js (geteilt mit der tok-Migration).
function _charsPerTokenFor(provider) {
  return cpt.providerCharsPerToken(provider, _CHARS_PER_TOKEN_EXPLICIT);
}
function _claudeCharsPerToken(model) {
  return cpt.claudeCharsPerToken(model, _CHARS_PER_TOKEN_EXPLICIT);
}

// Globales Claude-Modell, boot-frozen (Budget-Ableitungen unten).
const _BOOT_CLAUDE_MODEL = String(appSettings.get('ai.claude.model') || 'claude-sonnet-5-5');

// Boot-Rate des GLOBALEN Providers. Sie ist die Anzeige-Rate (page_stats.tok,
// /config → Frontend, Live-Token-Zähler): eine Zahl pro Instanz, weil `page_stats`
// buchweit persistiert wird und nicht pro User verschiedene Umfänge zeigen darf.
// Für Claude die Rate SEINES Modells (wie getContextConfigFor) — sonst zeigte die
// Instanz mit Opus 5.x ein Drittel zu wenig Tokens an.
const CHARS_PER_TOKEN = cpt.instanceCharsPerToken(_PROVIDER, _BOOT_CLAUDE_MODEL, _CHARS_PER_TOKEN_EXPLICIT);

// Maximale Output-Tokens und Kontextfenster (Input + Output) des globalen Claude-
// Modells, boot-frozen. 0/leer in den Settings = aus dem Modell abgeleitet
// (_claudeModelMaxOut / _claudeModelContext) — der Admin setzt die Werte nur noch,
// wenn er bewusst vom Modell-Limit abweichen will.
const MAX_TOKENS_OUT = Number(appSettings.get('ai.claude.max_tokens_out')) || _claudeModelMaxOut(_BOOT_CLAUDE_MODEL);
const MODEL_CONTEXT = Number(appSettings.get('ai.claude.context_window')) || _claudeModelContext(_BOOT_CLAUDE_MODEL);

// Sicherheitspuffer für Tokenisierungs-Unsicherheit und System-Prompt-Overhead,
// den CHARS_PER_TOKEN nicht exakt trifft. PROPORTIONAL zum Fenster, weil der Fehler
// der Char→Token-Heuristik mit der Prompt-Länge mitwächst: bei 72 000 geschätzten
// Input-Tokens deckt ein absoluter Puffer von 2000 weniger als 3 % Schätzabweichung
// ab — auf deutschem Fliesstext liegt CHARS_PER_TOKEN je nach Tokenizer aber leicht
// um 5 % daneben, und das sind dort 3600 Tokens. 3 % des Fensters skalieren mit.
// Untergrenze 2000: bei einem 8K-Fenster wären 3 % (240 Tokens) wirkungslos.
// Fenster-Default je Provider, wenn in app_settings keiner steht. Steht hier oben, weil
// schon der Boot-Konsistenz-Check ihn braucht; `getContextConfigFor` weiter unten liest
// dieselbe Tabelle. Fuer Ollama/openai-compat 32 000 (typisch fuer 32K-Modelle) — der
// Admin setzt via `ai.<provider>.context_window` hoeher.
const PROVIDER_CONTEXT_DEFAULTS = { claude: 200000, ollama: 32000, 'openai-compat': 32000 };

const CONTEXT_SAFETY_MIN = 2000;
const CONTEXT_SAFETY_FRACTION = 0.03;
function contextSafetyMargin(contextWindow) {
  const ctx = Number(contextWindow) || 0;
  return Math.max(CONTEXT_SAFETY_MIN, Math.round(ctx * CONTEXT_SAFETY_FRACTION));
}

// Hard-Check: max_tokens_out muss genug Platz für Input lassen — pro Provider.
// Sonst kollabieren abgeleitete Budgets auf ihre Mindestwerte, und lokale Provider
// (llama.cpp/Ollama) schicken max_tokens > num_ctx → 400-Fehler.
for (const p of ['claude', 'ollama', 'openai-compat']) {
  const ctx = Number(appSettings.get(`ai.${p}.context_window`));
  const out = Number(appSettings.get(`ai.${p}.max_tokens_out`));
  if (!ctx || !out) continue;
  const margin = contextSafetyMargin(ctx);
  if (out + margin >= ctx) {
    throw new Error(
      `Fehlkonfiguration: ai.${p}.max_tokens_out (${out}) + Sicherheitspuffer (${margin}) ` +
      `>= ai.${p}.context_window (${ctx}). max_tokens_out ist der Output-Cap und muss deutlich kleiner ` +
      `sein als das gesamte Kontextfenster context_window (Input + Output). Beispiel für Mistral-Small3.2: ` +
      `context_window=128000, max_tokens_out=16000.`
    );
  }
}

// Stufen-Konsistenz (openai-compat): der obige Loop deckt nur die globalen Keys ab. Ein
// gesetzter Output-Cap einer Modellstufe (`ai.openai-compat.max_tokens_out.tier.<stufe>`)
// muss genug Platz fürs Input lassen — gegen das Fenster der Stufe bzw. das globale.
// Ohne diesen Check kollabiert eine inkonsistente Stufe das Input-Budget still auf den
// 2000-Token-Floor, und die Extraktion sieht nur einen Bruchteil des Buchs. Claude-Stufen
// klemmen ihren Output selbst aufs Modell-Limit (routes/jobs/shared/model-tier.js);
// Profil-Stufen prüft die Route beim Speichern.
{
  const p = 'openai-compat';
  const { CONFIGURABLE_TIERS } = require('./job-tiers');
  for (const tier of CONFIGURABLE_TIERS) {
    const kOut = parseInt(appSettings.get(`ai.${p}.max_tokens_out.tier.${tier}`), 10) || 0;
    if (!kOut) continue;
    const kCtx = (parseInt(appSettings.get(`ai.${p}.context_window.tier.${tier}`), 10) || 0)
      || Number(appSettings.get(`ai.${p}.context_window`))
      || PROVIDER_CONTEXT_DEFAULTS[p];
    const kMargin = contextSafetyMargin(kCtx);
    if (kOut + kMargin >= kCtx) {
      throw new Error(
        `Fehlkonfiguration: ai.${p}.max_tokens_out.tier.${tier} (${kOut}) + Sicherheitspuffer ` +
        `(${kMargin}) >= effektives Kontextfenster der Stufe (${kCtx}). Setze ` +
        `ai.${p}.context_window.tier.${tier} höher oder max_tokens_out.tier.${tier} tiefer.`
      );
    }
  }
}

const INPUT_BUDGET_TOKENS = MODEL_CONTEXT - MAX_TOKENS_OUT - contextSafetyMargin(MODEL_CONTEXT);
// INPUT_BUDGET_TOKENS ist das Budget des globalen Claude-Modells (Fenster/Output oben) —
// also auch in Zeichen mit dessen Rate, nicht mit der des globalen Providers.
const _BOOT_CLAUDE_CPT    = _claudeCharsPerToken(_BOOT_CLAUDE_MODEL);
const INPUT_BUDGET_CHARS  = Math.floor(INPUT_BUDGET_TOKENS * _BOOT_CLAUDE_CPT);

logger.info(`AI-Budget: claude=${_BOOT_CLAUDE_MODEL} context=${MODEL_CONTEXT} out=${MAX_TOKENS_OUT} margin=${contextSafetyMargin(MODEL_CONTEXT)} inputBudget=${INPUT_BUDGET_TOKENS} tok (~${INPUT_BUDGET_CHARS} chars, ${_BOOT_CLAUDE_CPT} chars/tok) · Anzeige-Rate ${_PROVIDER}=${CHARS_PER_TOKEN}`);

// Default-Temperaturen für lokale Provider – shared mit routes/proxies.js, damit
// Job-Pfad und Editor-Proxy-Pfad bei fehlender Env denselben Wert sehen.
const DEFAULT_OLLAMA_TEMP = 0.2;
const DEFAULT_OPENAI_COMPAT_TEMP = 0.1;

function ollamaTemp(override) {
  if (override != null && Number.isFinite(override)) return override;
  const v = Number(aiSetting('ollama', 'temperature'));
  return Number.isFinite(v) ? v : DEFAULT_OLLAMA_TEMP;
}
function openaiCompatTemp(override) {
  if (override != null && Number.isFinite(override)) return override;
  const v = Number(aiSetting('openai-compat', 'temperature'));
  return Number.isFinite(v) ? v : DEFAULT_OPENAI_COMPAT_TEMP;
}

// Anti-Loop: repeat_penalty pro lokalem Provider aus app_settings (1.0 = aus).
// Bricht Wiederholungsschleifen bei grammar-constrained JSON-Decoding.
function ollamaRepeatPenalty() {
  const v = Number(aiSetting('ollama', 'repeat_penalty'));
  return Number.isFinite(v) && v >= 1 ? v : 1.15;
}
function openaiCompatRepeatPenalty() {
  const v = Number(aiSetting('openai-compat', 'repeat_penalty'));
  return Number.isFinite(v) && v >= 1 ? v : 1.15;
}

// Reasoning/„Thinking" pro lokalem Provider. false = unterdrücken (spart Output-
// Tokens für die <think>-Spur, die wir ohnehin verwerfen), true = Modell denken
// lassen. Per-Call gelesen → Admin-Änderung greift ohne Server-Restart.
function ollamaThink() {
  // Job-Bag vor Setting: der Chat-Titel schaltet Thinking für seinen Call ab
  // (routes/jobs/chat-title.js).
  const o = jobOverride('ollama', 'think');
  if (typeof o === 'boolean') return o;
  return aiSetting('ollama', 'think') === true;
}
// Job-Bag vor Profil/Instanz: die Modellstufe des Jobs (`ai.openai-compat.think.tier.<stufe>`,
// routes/jobs/shared/model-tier.js) schaltet Thinking getrennt vom globalen Wert — so
// denkt die Komplettanalyse (Stufe «max», Default «off») nicht, während Chats und
// Lektorat auf «stark» dem globalen Schalter folgen.
function openaiCompatThink() {
  const o = jobOverride('openai-compat', 'think');
  if (typeof o === 'boolean') return o;
  return aiSetting('openai-compat', 'think') === true;
}

// Sampling eines denkenden Modells (Qwen3, DeepSeek-R1 & Co). Deren Hersteller raten
// von niedriger Temperatur ab — die Denkspur läuft dann in Endlosschleifen — und
// empfehlen top_p 0.95 ohne Repeat-Penalty. Bewusst nur OpenAI-Standardfelder: ein
// `top_k` (Qwen: 20) lehnt echtes OpenAI mit 400 ab, ohne es greift der Server-
// Default (llama.cpp: 40). Ohne Thinking bleiben Temperatur und repeat_penalty wie
// konfiguriert: die Penalty bricht dort die Schleifen der grammar-constrained
// Extraktion (Komplettanalyse).
const THINK_TOP_P = 0.95;
function openaiCompatSampling(temperatureOverride) {
  if (openaiCompatThink()) {
    const v = Number(jobOverride('openai-compat', 'thinkTemperature') ?? aiSetting('openai-compat', 'think_temperature'));
    return { temperature: Number.isFinite(v) ? v : 0.6, top_p: THINK_TOP_P };
  }
  return { temperature: openaiCompatTemp(temperatureOverride), repeat_penalty: openaiCompatRepeatPenalty() };
}

// Denk-Reserve: Reasoning-Tokens zählen in `max_tokens`. Ein Job mit eigenem kleinem
// Output-Deckel (Synonyme 2000, Chat-Titel 120 …) verlöre sonst die Antwort an die
// Denkspur und endete als `truncated`. Darum bekommt jeder gedeckelte Call die
// Reserve obendrauf — gedeckelt durch den Provider-Cap. 0 ohne Thinking. Mindestens
// so gross wie ein Denkbudget des Jobs, sonst fräße die Denkspur den Deckel. Stufe
// (Bag `thinkBudget`) vor Profil/Instanz.
function openaiCompatThinkBudget() {
  if (!openaiCompatThink()) return 0;
  const v = parseInt(jobOverride('openai-compat', 'thinkBudget') ?? aiSetting('openai-compat', 'think_budget'), 10);
  return Math.max(Number.isFinite(v) && v >= 0 ? v : 8192, openaiCompatReasoningBudget());
}
// Denkbudget dieses Aufrufs: Stufe des Jobs (Bag `reasoningBudget`), sonst der globale
// Wert der Stufe «stark» (`ai.openai-compat.reasoning_budget`); 0 = nichts senden.
function openaiCompatReasoningBudget() {
  if (!openaiCompatThink()) return 0;
  const v = parseInt(jobOverride('openai-compat', 'reasoningBudget') ?? aiSetting('openai-compat', 'reasoning_budget'), 10);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// Chat-Temperatur je lokalem Provider (`ai.<provider>.chat_temperature`), nur mit DB-Row;
// nur die Chats geben sie mit — Analysen bleiben deterministisch. Claude: null.
function chatTemperature(provider = resolveProvider()) {
  if (provider !== 'ollama' && provider !== 'openai-compat') return null;
  const key = `ai.${provider}.chat_temperature`;
  if (!appSettings.has(key)) return null;
  const n = Number(appSettings.get(key));
  return Number.isFinite(n) ? n : null;
}

// ── Per-Call-Auflösung (global ODER Per-Job-Override via ALS-Context) ────────
// Ein Job kann Modell, Kontextfenster, Output-Cap, Timeout und Effort eigenständig
// setzen. Modell/Fenster/Output/Timeout kommen aus der Modellstufe des Jobs
// (routes/jobs/shared/model-tier.js, gebunden beim Job-Start in der Queue), bei
// openai-compat dazu Thinking, Denk-Reserve, Denkbudget und Think-Temperatur. Effort und
// Komplett-Timeout (Claude) legen die Job-Module dazu.
// modelOverride bei `_resolveClaudeModel`: optionaler per-Call-Modellname (Stufe eines
// Einzel-Calls im Job: Extraktions-Calls der Komplettanalyse, Chat-Titel). Präzedenz:
// per-Call > Per-Job-ALS-Override > Profil > globales Setting. Parallel-safe, weil als
// Argument durchgereicht (kein ALS-Mutieren zwischen nebenläufigen Calls). Das PROFIL
// steht zwischen ALS-Override und globalem Setting: der Per-Job-Override ist die
// speziellere Aussage und gewinnt, das Profil schlaegt aber die Instanz-Einstellung.
//
// Per-Job-Override-Bag im ALS-Context: `{ provider, model, contextWindow, maxTokensOut,
// timeoutMs, effort }`, bei openai-compat zusätzlich `{ think, thinkBudget,
// reasoningBudget, thinkTemperature }`, gesetzt über `bindJobOverride` (mischt in den
// bestehenden Bag).
//
// Der Bag traegt seinen `provider` MIT, und gelesen wird er nur, wenn der Anfrager
// derselbe ist. Sonst bekaeme ein Call gegen einen anderen Provider die Parameter
// eines fremden Modells — dieselbe Falle, gegen die auch das Profil-Overlay in
// ./profile abgesichert ist (ein Claude-Modellname als `model` an einen llama.cpp-Server).
// Leerstring/0/null zaehlen als „nicht gesetzt", damit ein leeres Admin-Feld auf den
// globalen Wert zurueckfaellt statt ihn zu loeschen.
// Faehrt der User einen EIGENEN Endpunkt (lib/ai/profile.js#usesOwnEndpoint), gilt vom
// Bag nur der Timeout: Modell, Fenster, Output-Cap und Effort beschreiben die Modelle
// der Instanz — an den Endpunkt des Users geschickt, waeren sie dort ein fremder
// Modellname. Ein eigener Claude-Zugang tauscht nur den Key, der Bag gilt voll.
function jobOverride(provider, field) {
  const bag = getContext().aiJob;
  if (!bag || bag.provider !== provider) return undefined;
  if (field !== 'timeoutMs' && usesOwnEndpoint()) return undefined;
  const v = bag[field];
  return (v === null || v === undefined || v === '') ? undefined : v;
}

// Felder in den Job-Bag mischen statt ihn zu ersetzen: die Modellstufe bindet die
// Queue beim Job-Start (routes/jobs/shared/queue.js), Job-Module legen danach ihren
// Effort, Timeout o. ä. dazu. Ein Bag eines anderen Providers wird ersetzt (seine
// Felder beschreiben ein fremdes Modell). Undefined/leere Felder bleiben weg.
// Rückgabe: der neue Bag.
function bindJobOverride(provider, fields) {
  const cur = getContext().aiJob;
  const base = cur && cur.provider === provider ? cur : { provider };
  const next = { ...base };
  for (const [k, v] of Object.entries(fields || {})) {
    if (v === undefined || v === null || v === '') continue;
    next[k] = v;
  }
  setContext({ aiJob: next });
  return next;
}

function _resolveClaudeModel(modelOverride) {
  if (modelOverride && usesOwnEndpoint()) modelOverride = undefined;
  return modelOverride || jobOverride('claude', 'model') || aiSetting('claude', 'model') || 'claude-sonnet-5-5';
}
// Kontextfenster / Output-Cap: Job-Bag > Profil/Instanz-Setting (> 0) > aus dem
// EFFEKTIVEN Modell abgeleitet. Abgeleitet am Per-Call-Modell (Job-Override), nicht am
// globalen — sonst rechnete ein Opus-Lektorat bei global Sonnet mit Sonnet-Limits.
function _resolveClaudeContextWindow() {
  return Number(jobOverride('claude', 'contextWindow')) || Number(aiSetting('claude', 'context_window'))
    || _claudeModelContext(_resolveClaudeModel());
}
function _resolveClaudeMaxOut() {
  return Number(jobOverride('claude', 'maxTokensOut')) || Number(aiSetting('claude', 'max_tokens_out'))
    || _claudeModelMaxOut(_resolveClaudeModel());
}

// Kontextfenster pro Claude-Modell, wenn der Admin keins setzt. Die moderne Generation
// (Opus 4.7+, Sonnet 5+, Fable/Mythos) trägt 1M als Default und Maximum; ältere Modelle
// bleiben bei 200K — dort ist 1M ein Beta mit Long-Context-Aufpreis, das nur bewusst
// per Setting eingeschaltet werden soll.
function _claudeModelContext(model) {
  return _isModernClaudeGen(model) ? 1000000 : 200000;
}

// Hartes Output-Token-Ceiling pro Claude-Modell: die API lehnt höhere `max_tokens` mit
// HTTP 400 (invalid_request_error) ab — und 400 ist NICHT in RETRY_STATUS, killt also den
// gesamten Job non-retryable. Eine Fehlkonfiguration (z.B. max_tokens_out.komplett=150000 für
// Opus, das nur 128000 erlaubt) wird hier still aufs Modell-Limit geklemmt statt zum Job-Kill
// zu führen. Konservativ am Modellstring (greift auch bei Suffix-Varianten wie "…[1m]"):
// Opus 4.x/5+, Sonnet 5+ und Fable/Mythos 5+ = 128000, alle übrigen = 64000.
// Ein zu TIEFER Wert hier kostet nur Output-Headroom (Truncation-Risiko bei sehr grossen
// Antworten), ein zu HOHER killt den Job mit non-retryable HTTP 400 — darum bleiben
// Sonnet 4.6/4.5 und Haiku bewusst bei 64000, auch wenn die Modelle mehr könnten.
function _claudeModelMaxOut(model) {
  const m = String(model || '');
  const wide = /claude-opus-(?:4(?!\d)|[5-9]|\d\d)/.test(m)
    || /claude-sonnet-(?:[5-9]|\d\d)\b/.test(m)
    || /claude-(?:fable|mythos)-(?:[5-9]|\d\d)/.test(m);
  return wide ? 128000 : 64000;
}

// „Moderne" Claude-Generation: Sampling-Parameter (temperature/top_p/top_k) ENTFERNT
// (gesetzter Wert → HTTP 400), Thinking adaptiv (kein budget_tokens), neuer Tokenizer.
// Deckt Opus 4.7/4.8/4.9…, Sonnet 5+, Haiku 5+ und Fable/Mythos 5+ ab. Opus/Sonnet 4.6 und älter
// bleiben klassisch (temperature erlaubt, kein thinking-Feld). Am Modellstring, damit ein
// Modellwechsel (global oder per-Job via ALS) automatisch das richtige Verhalten wählt;
// trifft auch Suffix-Varianten (z.B. "claude-opus-4-8[1m]").
// WICHTIG: Sonnet 5 lehnt Sampling-Parameter ebenfalls ab — die frühere reine Opus-4.7+-
// Regex hätte einen künftigen `ai.claude.model = claude-sonnet-5` mit temperature:0.2
// bestückt und JEDEN Call mit non-retryable HTTP 400 gekillt.
// WICHTIG: Opus 5 lehnt Sampling-Parameter ebenfalls ab — die frühere Regex traf nur
// `claude-opus-4-…` und hätte ein `ai.claude.model = claude-opus-5` als „klassisch"
// eingestuft, mit temperature:0.2 bestückt und JEDEN Call non-retryable gekillt.
function _isModernClaudeGen(model) {
  return cpt.isModernClaudeGen(model);
}
function _claudeAcceptsTemperature(model) {
  return !_isModernClaudeGen(model);
}
function _claudeSamplingParams(model) {
  return _claudeAcceptsTemperature(model) ? { temperature: 0.2 } : {};
}

// Structured Outputs (output_config.format = json_schema) — GA auf Fable/Mythos 5,
// Opus 4.7/4.8, Sonnet 5, Haiku 4.5 sowie Legacy Opus 4.5/4.1. Für Sonnet 4.6/4.5 und
// älter NICHT bestätigt → dort NICHT senden (sonst 400). Konservative Allowlist; der
// Provider (claude.js) hat zusätzlich ein 400-Fallback-Netz, das output_config.format
// bei Ablehnung einmalig weglässt. Am Modellstring (Suffix-tolerant).
function _claudeSupportsStructuredOutputs(model) {
  const m = String(model || '');
  return _isModernClaudeGen(m)
    || /claude-opus-4-(?:1|5)\b/.test(m)   // Opus 4.1 / 4.5 (Legacy, unterstützt)
    || /claude-haiku-4-5/.test(m);         // Haiku 4.5
}

// Adaptive Thinking pro Claude-Modell. Opus 4.7+ schreiben bei DEAKTIVIERTEM Thinking
// (= kein `thinking`-Feld) zunehmend Reasoning-Prosa in den sichtbaren Output. Bei den
// JSON-Only-Pipelines (Komplettanalyse/Kontinuität/Lektorat) bläht das die Antwort auf,
// bis sie ans max_tokens-Ceiling stösst (`stop_reason: max_tokens` → truncated → Wurf
// gemäss JSON-Only-Invariante) oder das JSON mit Prosa verunreinigt — Symptom: „kein
// Output". Adaptive Thinking verlagert das Reasoning in Thinking-Blöcke (`display`
// defaultet auf 'omitted'), der sichtbare Text-Stream bleibt reines JSON. `budget_tokens`
// ist auf Opus 4.7+ entfernt (400), adaptive hat keinen Budget-Parameter. Greift am
// Modellstring (gleiche Generationen-Erkennung wie _claudeAcceptsTemperature) → ein
// Modellwechsel via ALS-Override schaltet es automatisch passend. Sonnet 4.6 / Opus 4.6
// haben diese Regression nicht und bleiben unverändert (kein thinking-Feld).
function _claudeUsesAdaptiveThinking(model) {
  return _isModernClaudeGen(model);
}
function _claudeThinkingParams(model) {
  return _claudeUsesAdaptiveThinking(model) ? { thinking: { type: 'adaptive' } } : {};
}
// Tool-Pfad (agentische Chats, Faktencheck): Thinking mit `display: 'summarized'`.
// Ab Opus 5.5 kommen die Zwischennotizen des Modells («ich prüfe jetzt …») als
// Thinking-Blöcke statt als Text — unter dem Default 'omitted' leer, die Statuszeile
// bliebe stumm. 'summarized' liefert sie als lesbare Zusammenfassung, ohne Beta und
// auf jedem adaptiven Modell gültig (auch auf einem Refusal-Fallback-Ziel). Denken
// und Abrechnung ändert die Anzeige-Option nicht.
function _claudeToolThinkingParams(model) {
  return _claudeUsesAdaptiveThinking(model) ? { thinking: { type: 'adaptive', display: 'summarized' } } : {};
}

// Serverseitiger Refusal-Fallback (`fallbacks: "default"`, Beta
// server-side-fallback-2026-07-01): lehnt ein Sicherheits-Klassifikator die Anfrage
// ab, rechnet die API sie im selben Call auf dem empfohlenen Modell der Kategorie
// neu. Angeboten für Opus 5.6, Opus 5.5, Opus 5, Fable 5.2, Fable 5.1, Sonnet 5.6 und
// Sonnet 5.5; andere Modelle bekommen das Feld nicht (400). Hinter der Version darf ein Datums-Snapshot
// (-YYYYMMDD) oder ein Suffix ([1m], -v1:0) folgen, aber keine weitere Versionsziffer
// — sonst träfe `claude-sonnet-5-5` auch ein künftiges 5.5.1 oder 5.55.
function _claudeSupportsRefusalFallback(model) {
  return /claude-(?:opus-5(?:-[56])?|fable-5-[12]|sonnet-5-[56])(?!\d|-\d(?!\d{7}(?!\d)))/
    .test(String(model || ''));
}

// Fähigkeitsfrage des agentischen Loops (routes/jobs/agentic-chat/loop.js, Synthese-
// Turn): kann der effektive Provider samt EFFEKTIVEM Modell (Job-Bag > Profil >
// Setting) ein Werkzeug per `tool_removal` zurückziehen? Nur Claude.
function providerSupportsToolRemoval(provider) {
  return provider === 'claude' && _claudeSupportsToolRemoval(_resolveClaudeModel());
}

// Effort-Parameter (`output_config.effort`) steuert Denk-Tiefe + Token-Spend auf
// Opus 4.5+ und Sonnet 4.6. Wird ausschliesslich per ALS-Override (`aiJob.effort`) oder
// Per-Call-Tier gesetzt – von Komplettanalyse (effort.komplett*), Buch-Chat
// (effort.bookchat), den übrigen Chats (effort.{research,plot,ideen,page}chat),
// Lektorat (effort.lektorat) und Buch-/Kapitelbewertung
// (effort.review), die letzten beiden nur bei adaptivem Denken.
// Kein globaler ai.claude.effort-Read: ohne Override wird kein Feld gesendet, und es
// gilt der Modell-Default — 'high', auf Opus 5.5 aber 'medium'.
const _CLAUDE_EFFORT_VALUES = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
// `override` (Per-Call-Tier, siehe normalizeTier in ./shared) schlägt den ALS-Wert.
// Parallel-safe: das Tier reist als Argument mit, statt den geteilten ALS-Store zu
// patchen — sonst würde ein Extraktions-Call mit eigenem Effort die parallel
// laufenden Konsolidierungs-Calls mitverstellen.
function _resolveClaudeEffort(override) {
  const raw = override != null && String(override).trim() !== '' ? override : jobOverride('claude', 'effort');
  const s = raw != null ? String(raw).trim().toLowerCase() : '';
  return _CLAUDE_EFFORT_VALUES.has(s) ? s : null;
}
// effort 400t auf Sonnet 4.5 / Haiku 4.5. Die 5er-Serie (Opus 5, Sonnet 5, Fable/Mythos 5)
// unterstützt die volle Leiter low…max; bei den 4.x-Modellen ist `max` Opus-tier-only und
// `xhigh` Opus-4.7+-only. Tier-Mismatch wird auf 'high' geklemmt statt zu werfen (analog
// _claudeAcceptsTemperature).
function _claudeAcceptsEffort(model) {
  const m = String(model || '');
  return /claude-opus-4-(?:[5-9]|\d\d(?!\d))/.test(m)
    || /claude-sonnet-4-(?:[6-9]|\d\d(?!\d))/.test(m)
    || _isModernClaudeGen(m);           // deckt Opus 5+, Sonnet 5+, Fable/Mythos 5+ ab
}
// Die Leiter ist feiner als „Opus vs. Sonnet": `max` kam mit Opus 4.6 UND Sonnet 4.6
// (Opus 4.5 kennt nur low/medium/high), `xhigh` erst mit Opus 4.7. Die 5er-Serie
// unterstützt beide. Ein nicht unterstützter Wert wird auf 'high' geklemmt statt gesendet.
function _claudeOutputConfigParams(model, effortOverride) {
  let effort = _resolveClaudeEffort(effortOverride);
  if (!effort || !_claudeAcceptsEffort(model)) return {};
  const m = String(model || '');
  const isGen5 = /claude-(?:opus|sonnet|haiku)-(?:[5-9]|\d\d)/.test(m)
    || /claude-(?:fable|mythos)-(?:[5-9]|\d\d)/.test(m);
  const allowsMax   = isGen5 || /claude-opus-4-(?:[6-9]|\d\d(?!\d))/.test(m) || /claude-sonnet-4-(?:[6-9]|\d\d(?!\d))/.test(m);
  const allowsXhigh = isGen5 || /claude-opus-4-(?:[789]|\d\d(?!\d))/.test(m);
  if (effort === 'max' && !allowsMax) effort = 'high';
  if (effort === 'xhigh' && !allowsXhigh) effort = 'high';
  return { output_config: { effort } };
}

// Per-Provider Context-Config. Boot-Konstanten (`INPUT_BUDGET_TOKENS` etc.)
// bleiben fuer Backwards-Compat — sie repraesentieren den Globalwert beim Server-Start.
// Code-Pfade mit auflusbarem userEmail nutzen `getContextConfigFor(provider)`, um
// das per-Provider-Limit zu lesen. Fehlt fuer Ollama/Llama ein eigenes context_window
// in app_settings, faellt es auf 32 000 (typisch fuer 32K-Modelle) zurueck — der
// Admin kann via `ai.ollama.context_window` / `ai.openai-compat.context_window` hoeher setzen.
function getContextConfigFor(provider) {
  const p = VALID_PROVIDERS.has(provider) ? provider : 'claude';
  // Claude liest via Resolver (ALS-Per-Job-Override → global), damit die
  // Komplettanalyse mit eigenem Kontextfenster/Output-Cap rechnet, ohne die
  // globalen (z.B. Sonnet-) Calls zu beeinflussen.
  let ctx, maxOut, cpt;
  if (p === 'claude') {
    ctx = _resolveClaudeContextWindow();
    maxOut = _resolveClaudeMaxOut();
    // Tokenizer-Rate am effektiven (Per-Job-Override → globalen) Claude-Modell: so rechnet
    // die Opus-4.8-Komplettanalyse mit 2.5, während globale Sonnet-4.6-Calls bei 3 bleiben.
    cpt = _claudeCharsPerToken(_resolveClaudeModel());
  } else {
    // Gleiche Reihenfolge wie bei Claude: Modellstufe des Jobs (Bag) schlaegt das Profil,
    // das Profil die Instanz-Einstellung. Ohne den Bag-Read faehrt ein gehostetes
    // Frontier-Modell ueber openai-compat die Analyse mit dem globalen Alltags-Fenster —
    // genau der Wert, der fuer Lektorat/Chat gesetzt ist.
    ctx = Number(jobOverride(p, 'contextWindow')) || Number(aiSetting(p, 'context_window')) || PROVIDER_CONTEXT_DEFAULTS[p];
    maxOut = Number(jobOverride(p, 'maxTokensOut')) || Number(aiSetting(p, 'max_tokens_out')) || MAX_TOKENS_OUT;
    cpt = _charsPerTokenFor(p);
  }
  const safety = contextSafetyMargin(ctx);
  // Ein Profil kann eine Kombination tragen, die der Boot-Check (er prueft nur die
  // globalen Keys) nie gesehen hat. Statt das Input-Budget still auf den Floor
  // kollabieren zu lassen, wird es hier gemeldet — die Route validiert beim
  // Speichern, das hier ist das Netz fuer Zeilen, die anders hineingekommen sind.
  if (maxOut + safety >= ctx) {
    logger.warn(`AI-Profil-Konflikt (${p}): max_tokens_out=${maxOut} + Puffer=${safety} >= context_window=${ctx}. `
      + 'Das Input-Budget faellt auf den Mindestwert — Profil korrigieren.');
  }
  const inputBudgetTokens = Math.max(2000, ctx - maxOut - safety);
  return {
    provider: p,
    contextWindow: ctx,
    maxTokensOut: maxOut,
    charsPerToken: cpt,
    // Der Preflight-Guard (assertPromptFitsContext in ./shared) rechnet den Puffer
    // NICHT selbst nach — sonst driftet er von der Budget-Ableitung hier weg.
    safetyMargin: safety,
    inputBudgetTokens,
    inputBudgetChars: inputBudgetTokens * cpt,
  };
}

module.exports = {
  VALID_PROVIDERS, resolveProvider, providerClass, effectiveProviderClass, providerSupportsTools,
  maxParallelCalls,
  CHARS_PER_TOKEN, MAX_TOKENS_OUT, MODEL_CONTEXT, contextSafetyMargin,
  INPUT_BUDGET_TOKENS, INPUT_BUDGET_CHARS,
  DEFAULT_OLLAMA_TEMP, DEFAULT_OPENAI_COMPAT_TEMP,
  ollamaTemp, openaiCompatTemp, ollamaRepeatPenalty, openaiCompatRepeatPenalty,
  ollamaThink, openaiCompatThink, openaiCompatSampling, openaiCompatThinkBudget, openaiCompatReasoningBudget, chatTemperature,
  getContextConfigFor, jobOverride, bindJobOverride,
  _resolveClaudeModel, _resolveClaudeContextWindow, _resolveClaudeMaxOut, _claudeModelMaxOut, _claudeModelContext,
  _claudeSamplingParams, _claudeThinkingParams, _claudeToolThinkingParams, _claudeOutputConfigParams,
  _claudeSupportsRefusalFallback, _claudeSupportsDynamicWebSearch, _claudeSupportsToolRemoval, providerSupportsToolRemoval,
  _claudeAcceptsTemperature, _claudeUsesAdaptiveThinking, _claudeAcceptsEffort,
  _isModernClaudeGen, _claudeSupportsStructuredOutputs, _claudeCharsPerToken,
};
