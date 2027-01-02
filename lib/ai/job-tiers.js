'use strict';
// Modellstufen der Jobs (Claude und openai-compat): welche Stufen es gibt und welcher
// Job mit welcher Stufe startet. Reine Daten, ohne Abhängigkeit — die Settings-Registry
// (lib/app-settings/keys/ai.js) erzeugt daraus je Provider und Job einen Schlüssel
// `ai.<provider>.tier.job.<typ>`, die Auflösung liegt in routes/jobs/shared/model-tier.js,
// das Admin-UI («Provider → Claude/OpenAI-kompatibel → Modellstufen») rendert die Liste
// nach `group`.
//
// Stufen: `strong` ist das Instanz-Modell (`ai.claude.model` samt globalem Fenster,
// Output-Cap und Timeout). `max`, `standard` und `light` tragen je Modell, Fenster,
// Output-Cap und Timeout (`ai.claude.{model,context_window,max_tokens_out,timeout_ms}.tier.<stufe>`).
// `max` ist für die teuersten Urteile gedacht (z.B. Fable) und mit keinem Job vorbelegt.
//
// Ein Job, der hier fehlt, läuft stark. Neuer KI-Job ⇒ Zeile hier (Label über
// JOB_TYPE_LABELS bzw. `admin.settings.jobTier.job.<typ>`). Vier Einträge sind keine
// Job-Typen (PER_CALL_TYPES): `research-triage`/`research-lookup` (Einstufung und Antwort
// kleiner Sachfragen im Recherche-Chat) und die Einzel-Calls innerhalb eines Jobs
// `komplett-extract` (mechanische Extraktions-Calls der Komplettanalyse) und
// `chat-title` (Titel-Einzeiler eines Chats).
//
// openai-compat: dieselben vier Stufen, «stark» = die globalen `ai.openai-compat.*`-Werte.
// Jede andere Stufe trägt die Felder aus OPENAI_COMPAT_TIER_FIELDS
// (`ai.openai-compat.<feld>.tier.<stufe>`, leer/0/«inherit» = globaler Wert) — neben Modell
// und Limits auch Thinking, Denk-Reserve, Denkbudget und Think-Temperatur, weil ein
// lokales Modell nicht über Effort, sondern über diese Felder denkt. Vorbelegung siehe
// openaiCompatDefaultTier. Diese vier fehlen dort: ein Modellwechsel mitten
// im Job hiesse auf einem lokalen Server Gewichte tauschen; sie laufen auf der Stufe
// ihres Jobs.

const TIERS = Object.freeze(['max', 'strong', 'standard', 'light']);

const JOB_TIER_GROUPS = Object.freeze(['lektorat', 'komplett', 'review', 'chats', 'werkstatt', 'katalog', 'recherche', 'werkzeuge']);

const JOB_TIER_CATALOG = Object.freeze([
  { type: 'check',                 group: 'lektorat',  tier: 'strong' },
  { type: 'batch-check',           group: 'lektorat',  tier: 'strong' },

  { type: 'komplett-analyse',      group: 'komplett',  tier: 'strong' },
  { type: 'komplett-delta',        group: 'komplett',  tier: 'strong' },
  { type: 'komplett-extract',      group: 'komplett',  tier: 'strong' },
  { type: 'kontinuitaet',          group: 'komplett',  tier: 'strong' },
  { type: 'kontinuitaet-recheck',  group: 'komplett',  tier: 'strong' },
  { type: 'erzaehlprofil',         group: 'komplett',  tier: 'strong' },
  { type: 'faktencheck',           group: 'komplett',  tier: 'strong' },

  { type: 'review',                group: 'review',    tier: 'strong' },
  { type: 'chapter-review',        group: 'review',    tier: 'strong' },
  { type: 'stilprofil',            group: 'review',    tier: 'strong' },
  { type: 'autorenprofil',         group: 'review',    tier: 'strong' },
  { type: 'expose',                group: 'review',    tier: 'strong' },
  // Brief aus fertigen Angaben (Exposé, Vita, Eckdaten), kein Manuskripttext.
  { type: 'cover-letter',          group: 'review',    tier: 'standard' },
  { type: 'headline-variants',     group: 'review',    tier: 'strong' },
  { type: 'struktur-check',        group: 'review',    tier: 'standard' },

  // Interaktiv, Wartezeit zählt; der User liest jede Antwort und übernimmt
  // Vorschläge einzeln. Stark, wo die Antwort am Text urteilt oder ins Werk
  // eingreift: der Abschnitts-Chat liefert Textersetzungen zur Lektoratskritik, der
  // Ideen-Chat setzt «erledigt» nur mit geprüftem Beleg, der Plot-Chat schlägt
  // Board-Änderungen vor, der Recherche-Chat pflegt das Archiv — im Replay echter
  // Prod-Chats übersah Sonnet dort Logikfehler, prüfte Ideen nicht am Text, las für den
  // Plot-Chat nicht nach und übersah bestehende Archiv-Einträge (keine Vorschläge).
  { type: 'chat',                  group: 'chats',     tier: 'strong' },
  { type: 'book-chat',             group: 'chats',     tier: 'standard' },
  { type: 'research-chat',         group: 'chats',     tier: 'strong' },
  { type: 'plot-chat',             group: 'chats',     tier: 'strong' },
  { type: 'ideen-chat',            group: 'chats',     tier: 'strong' },
  // Recherche-Chat, kleine Sachfrage (research-chat-triage.js): die Einstufung und die
  // Antwort darauf. Nachschlagen im Web, kein Urteil am Text.
  { type: 'research-triage',       group: 'chats',     tier: 'light' },
  { type: 'research-lookup',       group: 'chats',     tier: 'standard' },
  { type: 'chat-title',            group: 'chats',     tier: 'light' },

  { type: 'plot-brainstorm',       group: 'werkstatt', tier: 'strong' },
  { type: 'plot-consistency',      group: 'werkstatt', tier: 'strong' },
  { type: 'plot-abgleich',         group: 'werkstatt', tier: 'strong' },
  { type: 'werkstatt-brainstorm',  group: 'werkstatt', tier: 'strong' },
  { type: 'werkstatt-consistency', group: 'werkstatt', tier: 'strong' },
  { type: 'motif-brainstorm',      group: 'werkstatt', tier: 'strong' },
  { type: 'motif-consistency',     group: 'werkstatt', tier: 'strong' },
  { type: 'figur-innenleben',      group: 'katalog',   tier: 'strong' },

  // Standard: Zusammenfassen, Herausziehen, Abgleichen über viele Abschnitte ohne
  // literarisches Urteil. Leicht: kurze mechanische Calls mit nachgelagerter Prüfung.
  { type: 'rueckblick',            group: 'katalog',   tier: 'standard' },
  { type: 'figur-alter',           group: 'katalog',   tier: 'standard' },
  { type: 'book-map-label',        group: 'katalog',   tier: 'standard' },
  { type: 'figuren-naehe',         group: 'katalog',   tier: 'light' },
  { type: 'page-summaries',        group: 'katalog',   tier: 'light' },
  { type: 'stationen-vorschlag',   group: 'katalog',   tier: 'light' },
  { type: 'schulweg-vorschlag',    group: 'katalog',   tier: 'light' },
  { type: 'geocode-resolve',       group: 'katalog',   tier: 'light' },

  { type: 'research-crosscheck',   group: 'recherche', tier: 'standard' },
  { type: 'source-detect',         group: 'recherche', tier: 'standard' },
  { type: 'research-link',         group: 'recherche', tier: 'light' },
  { type: 'source-pdf-draft',      group: 'recherche', tier: 'light' },

  { type: 'synonym',               group: 'werkzeuge', tier: 'light' },
  { type: 'ideen-auto-check',      group: 'werkzeuge', tier: 'light' },
  { type: 'folder-import',         group: 'werkzeuge', tier: 'light' },
  { type: 'finetune-export',       group: 'werkzeuge', tier: 'light' },
]);

// Einzel-Calls innerhalb eines Jobs und Stufen einzelner Läufe (nur Claude).
const PER_CALL_TYPES = Object.freeze(['komplett-extract', 'chat-title', 'research-triage', 'research-lookup']);

// Vorbelegung openai-compat: alles «stark» (= wie ohne Stufen), nur die
// Komplettanalyse-Familie auf «max». Deren Stufe ist per Default ohne Thinking und mit
// 60 Min Timeout belegt (Registry): an zwei echten Büchern (Qwen3.8-27B, Single-Pass)
// wurde die Antwort mit Thinking ~50 % länger, riss am 32K-Deckel und füllte Orte/Fakten
// bis zum Schema-Maximum mit Kleinkram; ein lokales Modell (~20 tok/s) braucht für einen
// Extraktions-Pass leicht 30 Min.
function openaiCompatDefaultTier(entry) {
  return entry.group === 'komplett' ? 'max' : 'strong';
}

const OPENAI_COMPAT_TIER_CATALOG = Object.freeze(
  JOB_TIER_CATALOG.filter(j => !PER_CALL_TYPES.includes(j.type))
    .map(j => Object.freeze({ type: j.type, group: j.group, tier: openaiCompatDefaultTier(j) })),
);

// Felder einer openai-compat-Stufe — SSoT für Settings-Keys (`ai.openai-compat.<key>.tier.<stufe>`),
// Profil-Stufen (`ai_profiles.tiers_json`), Job-Bag (`bag`) und Admin-UI. `min`/`max`
// gelten für Instanz und Profil gleich; 0 bzw. leer heisst «globaler Wert».
const THINK_MODES = Object.freeze(['inherit', 'on', 'off']);
const OPENAI_COMPAT_TIER_FIELDS = Object.freeze([
  { key: 'model',             bag: 'model',            type: 'text' },
  { key: 'context_window',    bag: 'contextWindow',    type: 'int',  min: 0, max: 2000000 },
  { key: 'max_tokens_out',    bag: 'maxTokensOut',     type: 'int',  min: 0, max: 200000 },
  { key: 'timeout_ms',        bag: 'timeoutMs',        type: 'int',  min: 0, max: 3600000 },
  { key: 'think',             bag: 'think',            type: 'think' },
  { key: 'think_budget',      bag: 'thinkBudget',      type: 'int',  min: 0, max: 200000 },
  { key: 'reasoning_budget',  bag: 'reasoningBudget',  type: 'int',  min: 0, max: 200000 },
  { key: 'think_temperature', bag: 'thinkTemperature', type: 'real', min: 0, max: 2 },
].map(Object.freeze));

// Stufen mit eigenen Feldern («stark» = globale Werte).
const CONFIGURABLE_TIERS = Object.freeze(TIERS.filter(t => t !== 'strong'));

module.exports = {
  TIERS, CONFIGURABLE_TIERS, JOB_TIER_GROUPS, JOB_TIER_CATALOG, PER_CALL_TYPES,
  OPENAI_COMPAT_TIER_CATALOG, OPENAI_COMPAT_TIER_FIELDS, THINK_MODES,
};
