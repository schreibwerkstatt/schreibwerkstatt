// Facade: re-exports aller Prompt-Submodule unter prompts/.
// Externer Zugriff (Frontend + Server) erfolgt ausschliesslich über diese Datei.
//
// configurePrompts() orchestriert die Reihenfolge:
//   1. _setIsLocal(provider) – Schemas und _jsonOnly() müssen den Flag kennen, bevor sie greifen
//   2. _rebuildLektoratSchema / _rebuildKomplettSchemas – Schemas neu mit aktuellem _isLocal
//   3. configureLocales(cfg) – baut SYSTEM_* via buildSystemKomplett* (ruft _jsonOnly intern)

import { _setIsLocal } from './prompts/state.js';
import { _rebuildLektoratSchema } from './prompts/lektorat.js';
import { _rebuildKomplettSchemas } from './prompts/komplett.js';
import {
  configureLocales, _setPromptsContentHash, _allLocalePromptsSnapshot,
  _setKomplettExtractHash, _localePromptsSnapshot,
} from './prompts/core.js';
import * as lektoratNs from './prompts/lektorat.js';
import * as lektoratTypenNs from './prompts/lektorat-typen.js';
import * as textsortenNs from './prompts/textsorten.js';
import * as reviewNs from './prompts/review.js';
import * as reviewTypenNs from './prompts/review-typen.js';
import * as komplettNs from './prompts/komplett.js';
import * as synonymNs from './prompts/synonym.js';
import * as tagebuchNs from './prompts/tagebuch.js';
import * as motivNs from './prompts/motiv.js';

// FNV-1a 32-bit über einen String → base36. Deterministisch, dependency-frei,
// in Browser + Node identisch. Zweck ist Cache-Busting, nicht Kryptografie:
// eine seltene Kollision verpasst nur eine Invalidierung (gleiche Risikoklasse
// wie der frühere manuelle Bump), während jede reale Änderung den Hash bewegt.
function _hashContent(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0).toString(36) + str.length.toString(36));
}

// Kanonischer Inhalt für den Versions-Hash: alle Locale-Prompts (alle Sprachen,
// SYSTEM_*-Cores inkl. eingebettetem Komplett-Schema) + die cache-gateten Schemas,
// die NICHT im Prompt-Text eingebettet sind (Lektorat/Review/Synonym).
//
// PFLICHT: hier müssen ALLE Schemas stehen, die als Grammar an einen Call gehen, dessen
// Ergebnis PERSISTENT gecacht wird (chapter_extract_cache/book_extract_cache: Phase-1-
// Extraktion inkl. Multi-Pass-Split-Pässe FIGUREN_PASS/ORTE_PASS; chapter_review_cache etc.).
// Eine isolierte Änderung NUR an einem hier fehlenden Schema würde den persistenten Cache
// nicht invalidieren → stale Extraktion. Konsolidierungs-/Kontinuitäts-Schemas (Zeitstrahl/
// Orte-Konsol/Songs/Soziogramm/Kontinuität-Check) sind bewusst NICHT gelistet: ihre Outputs
// werden pro Lauf frisch berechnet, nie persistent gecacht. Wer das ändert (eine Konsolidierung
// cachen), muss deren Schema + Regeltext hier nachziehen.
function _promptsContentHash() {
  const schemaPart = JSON.stringify([
    lektoratNs.SCHEMA_LEKTORAT,
    reviewNs.SCHEMA_REVIEW, reviewNs.SCHEMA_CHAPTER_ANALYSIS, reviewNs.SCHEMA_CHAPTER_REVIEW,
    komplettNs.SCHEMA_KOMPLETT_EXTRAKTION, komplettNs.SCHEMA_KOMPLETT_FIGUREN_STAMM,
    komplettNs.SCHEMA_KOMPLETT_FIGUREN_PASS,
    komplettNs.SCHEMA_KOMPLETT_ORTE_PASS, komplettNs.SCHEMA_KOMPLETT_FAKTEN_PASS,
    komplettNs.SCHEMA_KOMPLETT_EVENTS,
    komplettNs.SCHEMA_BEZIEHUNGEN,
    komplettNs.SCHEMA_FIGUREN_KONSOL, komplettNs.SCHEMA_KONTINUITAET_PROBLEME,
    // Erzählprofil: über den Konsolidierungs-Checkpoint (F5) effektiv gecacht — Schema-
    // Änderung muss die Cache-Version bumpen, sonst überspringt ein Folgelauf die Phase.
    komplettNs.SCHEMA_ERZAEHLPROFIL,
    // Autoren-Befund läuft in derselben Phase; Prompt-/Schema-Wechsel soll die
    // Erzählprofil-Phase über den Konsolidierungs-Checkpoint (F5) re-triggern.
    // Entitäten-Paar-Urteil: entscheidet den Graubereich des Matchings und damit den
    // Katalog-Inhalt — über den Konsolidierungs-Checkpoint (F5) effektiv gecacht,
    // Schema-Wechsel muss die Cache-Version bumpen.
    komplettNs.SCHEMA_ENTITY_MATCH,
    synonymNs.SCHEMA_SYNONYM,
    tagebuchNs.SCHEMA_RUECKBLICK,
    tagebuchNs.SCHEMA_RUECKBLICK_SYNTH,
    // Motiv-Brainstorm: seit dem Delta-Cache (motif_brainstorm_cache) persistent
    // gecacht — Schema-Änderung muss die Cache-Version (PROMPTS_VERSION) bumpen.
    motivNs.SCHEMA_MOTIV_BRAINSTORM,
  ]);
  // Lektorat-Typ-Profile: die Prompt-BODYS hängen an Call-Argumenten (buchtyp) und
  // fliessen darum nicht in den Locale-Snapshot. Ohne diese Signatur würde eine
  // Profil-Änderung den `lektorat_cache` eines wissenschaftlichen Buchs nicht
  // invalidieren – das Buch behielte seine narrativ geprägten Alt-Findings.
  // Textsorten-Katalog: dieselbe Lage — die Soll-Regeln und die Meinungs-Flagge
  // gehen nur über Call-Argumente in Lektorat- und Struktur-Prompt. Ohne die
  // Signatur behielte ein Beitrag nach einer Regel-Änderung seine Alt-Findings.
  // Bewertungsprofile: ebenso — Achsen, Notenanker und Schema hängen am buchtyp
  // des Calls. Ohne die Signatur behielte ein Sachbuch nach einer Achsen-Änderung
  // seinen Alt-Stand aus `book_review_cache` / `chapter_review_cache` /
  // `chapter_macro_review_cache`; die statischen SCHEMA_* oben decken nur das
  // narrative Profil ab.
  // Motiv-Brainstorm: der Prompt-Wortlaut (System + Builder-Gerüst) gehört in die
  // Signatur — motif_brainstorm_cache hält Modell-Ausgaben persistent, eine
  // Prompt-Änderung muss sie invalidieren, nicht erst die nächste Textänderung.
  const motivSig = motivNs.buildMotivSystemPrompt() + motivNs.buildMotivBrainstormPrompt('', [], [], '');
  return _hashContent(_allLocalePromptsSnapshot() + schemaPart
    + lektoratTypenNs.PROFIL_SIGNATUR + textsortenNs.TEXTSORTEN_SIGNATUR
    + reviewTypenNs.REVIEW_PROFIL_SIGNATUR + motivSig);
}

// Teil-Hash nur über das, was die Phase-1-Extraktion der Komplettanalyse erzeugt:
// die Extraktions-System-Prompts (alle Locales) + ihre Schemas. Speist
// KOMPLETT_EXTRACT_VERSION (siehe prompts/core.js). PFLICHT: ein neuer Phase-1-Pass
// mit eigenem SYSTEM_*-Prompt oder Schema gehört hier hinein, sonst invalidiert eine
// Änderung daran den Extraktions-Cache nicht. Die User-Prompt-Builder
// (prompts/komplett/extraktion/messages.js) stehen — wie beim Gesamt-Hash — nicht
// darin; eine inhaltliche Änderung dort braucht einen Basis-Bump.
const _KOMPLETT_EXTRACT_SYSTEM_KEYS = [
  'SYSTEM_KOMPLETT_EXTRAKTION', 'SYSTEM_KOMPLETT_FIGUREN_PASS', 'SYSTEM_KOMPLETT_FIGUREN_STAMM',
  'SYSTEM_KOMPLETT_ORTE_PASS', 'SYSTEM_KOMPLETT_FAKTEN_PASS', 'SYSTEM_KOMPLETT_EVENTS_PASS',
  'SYSTEM_FIGUREN',
];
function _komplettExtractHash() {
  return _hashContent(_localePromptsSnapshot(_KOMPLETT_EXTRACT_SYSTEM_KEYS) + JSON.stringify([
    komplettNs.SCHEMA_KOMPLETT_EXTRAKTION, komplettNs.SCHEMA_KOMPLETT_FIGUREN_STAMM,
    komplettNs.SCHEMA_KOMPLETT_FIGUREN_PASS,
    komplettNs.SCHEMA_KOMPLETT_ORTE_PASS, komplettNs.SCHEMA_KOMPLETT_FAKTEN_PASS,
    komplettNs.SCHEMA_KOMPLETT_EVENTS, komplettNs.SCHEMA_BEZIEHUNGEN,
    komplettNs.SCHEMA_COVERAGE_AUDIT,
  ]));
}

/**
 * Pflichtaufruf beim App-Start. Wirft bei fehlender Config.
 * @param {Object} cfg        promptConfig-Objekt (aus prompt-config.json bzw. /config)
 * @param {string} [provider] 'claude' | 'ollama' | 'openai-compat' – Default: 'claude'.
 *   Bei 'ollama'/'openai-compat' werden die Prompts abgespeckt.
 */
export function configurePrompts(cfg, provider = 'claude') {
  if (!cfg) throw new Error('prompt-config.json fehlt oder ist ungültig – Prompts können nicht konfiguriert werden.');
  _setIsLocal(provider === 'ollama' || provider === 'openai-compat');
  _rebuildLektoratSchema();
  _rebuildKomplettSchemas();
  configureLocales(cfg);
  // Nach dem Bau aller Prompts + Schemas: PROMPTS_VERSION mit Content-Hash versehen,
  // damit Wortlaut-/Schema-/Config-Drift den persistenten Cache automatisch invalidiert.
  _setPromptsContentHash(_promptsContentHash());
  _setKomplettExtractHash(_komplettExtractHash());
}

export {
  PROMPTS_VERSION,
  KOMPLETT_EXTRACT_VERSION,
  ERKLAERUNG_RULE,
  KORREKTUR_REGELN,
  STOPWORDS,
  SYSTEM_LEKTORAT,
  SYSTEM_BUCHBEWERTUNG,
  SYSTEM_KAPITELANALYSE,
  SYSTEM_KAPITELREVIEW,
  SYSTEM_FIGUREN,
  SYSTEM_SYNONYM,
  SYSTEM_CHAT,
  SYSTEM_BOOK_CHAT,
  SYSTEM_ORTE,
  SYSTEM_KONTINUITAET,
  SYSTEM_ZEITSTRAHL,
  SYSTEM_KOMPLETT_EXTRAKTION,
  SYSTEM_KOMPLETT_FIGUREN_PASS,
  SYSTEM_KOMPLETT_ORTE_PASS,
  SYSTEM_KOMPLETT_FAKTEN_PASS,
  getLocalePromptsForBook,
  getResearchPromptContext,
  getBuchtypReviewSchwerpunkt,
} from './prompts/core.js';

export {
  buildLektoratPrompt,
  buildStilLektoratPrompt,
  buildLektoratSchema,
  SCHEMA_LEKTORAT,
} from './prompts/lektorat.js';

export {
  buildObjektivLektoratPrompt,
  buildObjektivLektoratSchema,
} from './prompts/lektorat-objektiv.js';

// Bewertungs-Pass (szenen/stilanalyse/fazit) für Abschnitte, die in Stücken geprüft werden.
export {
  buildBewertungLektoratPrompt,
  buildBewertungLektoratSchema,
} from './prompts/lektorat-bewertung.js';

// «Bisher im Buch» des Lektorats: Signatur-Eingabe für den Lektorat-Cache (Server).
export { bisherSignatur } from './prompts/lektorat-kontext.js';

// Fehlertyp-Profile pro Buchtyp – SSoT auch für die Server-Seite (Validierung des
// AI-Outputs in routes/jobs/lektorat-page.js).
export {
  lektoratProfil,
  lektoratTypen,
  lektoratObjektivTypen,
  ALLE_LEKTORAT_TYPEN,
  STILISTISCHE_TYPEN,
  TYP_PRIORITAET,
} from './prompts/lektorat-typen.js';

// Journalistische Textsorten – SSoT für Lektorat-Zuschnitt, Struktur-Check und
// die Validierung in routes/booksettings.js bzw. routes/textsorte.js.
export {
  TEXTSORTEN,
  TEXTSORTE_KEYS,
  DEFAULT_TEXTSORTE,
  textsorte,
  istMeinungsform,
  textsorteLabel,
  textsorteRegelnListe,
  // Vokabular des Struktur-Befunds — Schema, Job-Validierung, Verdichtung und
  // Karte lesen dieselben Listen (SSoT-Begründung in prompts/textsorten.js).
  STRUKTUR_STATUS,
  STRUKTUR_STATUS_FALLBACK,
  STRUKTUR_STATUS_OFFEN,
  STRUKTUR_STATUS_RANG,
  STRUKTUR_URTEILE,
  STRUKTUR_URTEIL_RANG,
  W_FRAGEN,
  isStrukturStatus,
  isStrukturUrteil,
  isWFrage,
  STRUKTUR_VOKABULAR_SIGNATUR,
} from './prompts/textsorten.js';

export {
  buildStrukturCheckPrompt,
  buildStrukturSchema,
} from './prompts/struktur.js';

export {
  buildHeadlineVariantsPrompt,
  buildHeadlineVariantsSchema,
} from './prompts/headline.js';

export {
  buildKontinuitaetRecheckPrompt,
  buildKontinuitaetRecheckSchema,
  RECHECK_URTEILE,
} from './prompts/kontinuitaet-recheck.js';

export {
  buildBookReviewSinglePassPrompt,
  buildChapterAnalysisPrompt,
  buildChapterReviewPrompt,
  buildChapterReviewMultiPassPrompt,
  buildBookReviewMultiPassPrompt,
  buildReviewSchema,
  buildChapterReviewSchema,
  buildChapterAnalysisSchema,
  SCHEMA_REVIEW,
  SCHEMA_CHAPTER_ANALYSIS,
  SCHEMA_CHAPTER_REVIEW,
} from './prompts/review.js';

// Bewertungsprofile pro Buchtyp – SSoT auch für die Server-Seite (das Profil
// wandert ins Ergebnis-JSON) und für den Renderer (Achsen-Reihenfolge).
export {
  reviewProfil,
  bookReviewAxes,
  chapterReviewAxes,
  empfehlungKategorien,
  ALLE_BOOK_AXES,
  ALLE_CHAPTER_AXES,
  ALLE_KATEGORIEN,
} from './prompts/review-typen.js';

export {
  figurenBasisRules,
  buildFiguresBasisConsolidationPrompt,
  buildKapiteluebergreifendeBeziehungenPrompt,
  buildFigurenBeziehungenExtraktionPrompt,
  buildSoziogrammConsolidationPrompt,
  buildAliasClusterPrompt,
  buildSystemKomplett,
  buildSystemKomplettFiguren,
  buildSystemKomplettFigurenStamm,
  buildSystemKomplettOrteSzenen,
  buildSystemKomplettFakten,
  buildSystemKomplettEvents,
  buildExtraktionKomplettChapterPrompt,
  buildExtraktionFigurenPassPrompt,
  buildExtraktionFigurenStammPrompt,
  buildExtraktionOrtePassPrompt,
  buildExtraktionFaktenPassPrompt,
  buildExtraktionEventsPassPrompt,
  buildFigurenStammGapPrompt,
  buildOrteGapPrompt,
  buildFaktenGapPrompt,
  buildSzenenGapPrompt,
  buildChunkGapPrompt,
  buildKomplettDeltaPrompt,
  buildDeltaDublettenPrompt,
  buildDeltaBestandBlock,
  DELTA_FIGUR_FELDER,
  DELTA_ORT_FELDER,
  buildZeitstrahlConsolidationPrompt,
  buildLocationsConsolidationPrompt,
  buildSongsConsolidationPrompt,
  buildKontinuitaetChapterFactsPrompt,
  buildKontinuitaetCheckPrompt,
  buildKontinuitaetVerifyPrompt,
  buildKontinuitaetSinglePassPrompt,
  SCHEMA_KOMPLETT_EXTRAKTION,
  SCHEMA_KOMPLETT_FIGUREN_PASS,
  SCHEMA_KOMPLETT_FIGUREN_STAMM,
  SCHEMA_KOMPLETT_ORTE_PASS,
  SCHEMA_KOMPLETT_FAKTEN_PASS,
  SCHEMA_KOMPLETT_EVENTS,
  SCHEMA_KOMPLETT_DELTA,
  SCHEMA_FIGUREN_KONSOL,
  SCHEMA_BEZIEHUNGEN,
  SCHEMA_ORTE_KONSOL,
  SCHEMA_SONGS_KONSOL,
  SCHEMA_SOZIOGRAMM_KONSOL,
  SCHEMA_ZEITSTRAHL,
  SCHEMA_KONTINUITAET_FAKTEN,
  SCHEMA_KONTINUITAET_PROBLEME,
  SCHEMA_KONTINUITAET_VERIFY,
  SCHEMA_COVERAGE_AUDIT,
  SCHEMA_FIGUREN_ALIAS_CLUSTER,
  SCHEMA_ATTR_CONTRADICTION,
  SCHEMA_ENTITY_MATCH,
  SCHEMA_FAKT_REALITY,
  SCHEMA_NAME_RESOLUTION,
  buildCoverageAuditPrompt,
  buildTargetedFigurenPrompt,
  buildTargetedOrtePrompt,
  buildTargetedSzenenPrompt,
  buildNameResolutionPrompt,
  buildAttributeContradictionJudgePrompt,
  buildEntityMatchJudgePrompt,
  buildNamesakeJudgePrompt,
  buildWeltfaktRealityJudgePrompt,
  SYSTEM_FAKTENCHECK,
  FACTCHECK_WEB_TOOLS,
  buildErzaehlprofilSinglePassPrompt,
  buildErzaehlprofilChapterPrompt,
  SCHEMA_ERZAEHLPROFIL,
  SCHEMA_ERZAEHLPROFIL_CHAPTER,
} from './prompts/komplett.js';

export {
  buildChatSystemPrompt,
  buildBookChatSystemPrompt,
  buildBookChatAgentSystemPrompt,
  buildBookChatPreContext,
  buildChatTitlePrompt,
  BOOK_CHAT_FORCE_FINAL_INSTRUCTION,
  BOOK_CHAT_BUDGET_FINAL_INSTRUCTION,
  SCHEMA_BOOK_CHAT,
  SCHEMA_CHAT_TITLE,
} from './prompts/chat.js';

export { SCHEMA_CHAT, historyTrimNote, formatPageChange, buildPageChatBookContext, normalizeTitle, pageChatFigurenNachtrag } from './prompts/page-chat.js';
export { buildPendingTurn } from './prompts/chat-pending-turn.js';
export { proposalFollowupInstruction } from './prompts/chat-tool-rules.js';
export {
  pageLogikOutputTools, buildPageLogikSystemPrompt, buildPageLogikPreamble, PAGE_LOGIK_FORCE_FINAL_INSTRUCTION,
} from './prompts/page-logik.js';

// Buch-Chat-only: Gliederungs-Block (klassisch) + Aussenwelt-Regel.
export { buildGliederungBlock } from './prompts/book-outline.js';
export { BOOK_CHAT_OUTPUT_TOOLS, bookChatOutputTools, buildBookChatOutsideWorldRule, BOOK_CHAT_IDEEN_CHAT_RULE } from './prompts/book-chat-output.js';
export { PROPOSE_RECHERCHE_TOOL } from './prompts/chat-recherche.js';

// Gemeinsamer Werkzeug-Katalog der agentischen Chats (Buch, Plot, Ideen, Recherche).
export {
  CHAT_TOOLS, RETIRED_CHAT_TOOL_NAMES, CHAT_TOOL_ACCESS, CHAT_KINDS,
  chatToolNames, buildChatToolset, renderChatTools, toolMentions,
} from './prompts/chat-tools/index.js';
export { buildErzaehlweiseLine } from './prompts/chat-pre-context.js';
// Handlungsverlauf aus den Inhaltsangaben je Abschnitt — alle Chats + Exposé.
export { buildHandlungsverlaufLines, buildNachbarVerlaufLines, formatHandlungsverlauf, handlungsverlaufNachbarn } from './prompts/handlungsverlauf.js';

export {
  buildSynonymPrompt,
  prepareSynonymSatz,
  SCHEMA_SYNONYM,
  SYNONYM_PROMPT_REV,
} from './prompts/synonym.js';

export {
  buildStilprofilPrompt,
  SCHEMA_STILPROFIL,
} from './prompts/stilprofil.js';
export {
  buildBookMapAxisSystem,
  buildBookMapAxisPrompt,
  SCHEMA_BOOK_MAP_AXES,
} from './prompts/buchlandkarte.js';
export {
  buildAutorenprofilPrompt,
  SCHEMA_AUTORENPROFIL,
  AUTORENPROFIL_METRIC_LABELS,
  AUTORENPROFIL_LANGUAGE_LABELS,
} from './prompts/autorenprofil.js';

export {
  buildInhaltsangabePrompt,
  SCHEMA_INHALTSANGABE,
  INHALTSANGABE_MAX_WORDS,
} from './prompts/inhaltsangabe.js';

export {
  buildRueckblickPrompt,
  buildRueckblickReducePrompt,
  RUECKBLICK_PROMPT_REV,
  SCHEMA_RUECKBLICK,
  SCHEMA_RUECKBLICK_SYNTH,
} from './prompts/tagebuch.js';

export {
  buildBrainstormPrompt,
  buildConsistencyPrompt,
  SCHEMA_BRAINSTORM,
  SCHEMA_CONSISTENCY,
  CONSISTENCY_AKTION_ENUM,
  WERKSTATT_SEVERITY_ENUM,
} from './prompts/figur-werkstatt.js';

export {
  buildPlotSystemPrompt,
  buildPlotBrainstormPrompt,
  buildPlotConsistencyPrompt,
  SCHEMA_PLOT_BRAINSTORM,
  SCHEMA_PLOT_CONSISTENCY,
  buildPlotConsistencySchema,
  PLOT_SEVERITY_ENUM,
  PLOT_KONFLIKT_TYP_ENUM,
  PLOT_AKTION_REL_TYPES,
  ideenMarker,
  beatAnchorMarker,
} from './prompts/plot.js';

export {
  buildPlotAbgleichSystemPrompt,
  buildPlotOrtenPrompt,
  SCHEMA_PLOT_ORTEN,
  buildPlotAbgleichPrompt,
  SCHEMA_PLOT_ABGLEICH,
  buildPlotBuendelnPrompt,
  SCHEMA_PLOT_BUENDELN,
} from './prompts/plot-abgleich.js';

export {
  buildPlotChatSystemPrompt,
  buildPlotProposalMemoryBlock,
  PLOT_CHAT_PROPOSE_TOOLS,
  PLOT_CHAT_FORCE_FINAL_INSTRUCTION,
  SCHEMA_PLOT_CHAT_CLASSIC,
} from './prompts/plot-chat.js';

export { buildEarlierDiscardedBlock } from './prompts/proposal-memory.js';

export {
  buildIdeenChatSystemPrompt,
  buildIdeenProposalMemoryBlock,
  IDEEN_CHAT_PROPOSE_TOOLS,
  IDEEN_CHAT_FORCE_FINAL_INSTRUCTION,
  SCHEMA_IDEEN_CHAT_CLASSIC,
} from './prompts/ideen-chat.js';

export {
  buildIdeenAutoCheckSystemPrompt,
  buildIdeenAutoCheckPrompt,
  SCHEMA_IDEEN_AUTO_CHECK,
} from './prompts/ideen-auto-check.js';

export {
  buildMotivSystemPrompt,
  buildMotivConsistencySystemPrompt,
  buildMotivBrainstormPrompt,
  SCHEMA_MOTIV_BRAINSTORM,
  buildMotivConsistencyPrompt,
  SCHEMA_MOTIV_CONSISTENCY,
  MOTIV_SEVERITY,
} from './prompts/motiv.js';

export {
  buildFigurAlterSystemPrompt,
  buildFigurAlterPrompt,
  SCHEMA_FIGUR_ALTER,
  FIGUR_ALTER_ARTEN,
} from './prompts/figur-alter.js';

export {
  buildFigurInnenlebenSystemPrompt,
  buildFigurInnenlebenPrompt,
  SCHEMA_FIGUR_INNENLEBEN,
} from './prompts/figur-innenleben.js';

export {
  buildSchulwegSystemPrompt,
  buildSchulwegPrompt,
  buildSchulwegSchema,
} from './prompts/schulweg.js';

export {
  buildNaeheSystemPrompt,
  buildNaehePrompt,
  buildNaeheSchema,
} from './prompts/figuren-naehe.js';

export {
  buildStationenSystemPrompt,
  buildStationenPrompt,
  buildStationenSchema,
} from './prompts/stationen.js';

export {
  buildSourceDetectSystemPrompt,
  buildSourceDetectPrompt,
  SCHEMA_SOURCE_DETECT,
  SOURCE_DETECT_TYPES,
  buildSourcePdfSystemPrompt,
  buildSourcePdfPrompt,
  SCHEMA_SOURCE_PDF,
} from './prompts/sources.js';

export {
  buildDateDetectSystem,
  buildDateDetectPrompt,
  SCHEMA_DATE_DETECT,
} from './prompts/import.js';

export {
  buildSystemGeocodeResolve,
  buildGeocodeResolvePrompt,
  SCHEMA_GEOCODE_RESOLVE,
} from './prompts/geocode.js';

export {
  buildSystemResearchLink,
  buildResearchLinkPrompt,
  SCHEMA_RESEARCH_LINK,
  buildResearchChatAgentSystemPrompt,
  buildResearchProposalMemoryBlock,
  buildResearchWritingContextBlock,
  buildSystemResearchCrosscheck,
  buildResearchCrosscheckPrompt,
  SCHEMA_RESEARCH_CROSSCHECK,
  RESEARCH_CHAT_TOOLS,
  RESEARCH_WEB_FUNCTION_TOOLS,
  buildResearchChatTools,
  RESEARCH_CHAT_FORCE_FINAL_INSTRUCTION,
  RESEARCH_CHAT_FORCE_FINAL_INSTRUCTION_SEARXNG,
  researchSearchStatusNote,
} from './prompts/recherche.js';
export { buildMentionedEntitiesBlock } from './prompts/recherche-world.js';
export { buildResearchTriagePrompt, SCHEMA_RESEARCH_TRIAGE } from './prompts/recherche-triage.js';

export {
  buildFinetuneAugmentSystem,
  buildFinetuneReversePromptsPrompt,
  buildFinetuneFactQAPrompt,
  buildFinetuneVoiceRewritePrompt,
  buildFinetuneParaphrasePrompt,
  buildFinetuneWhyQuestionsPrompt,
  SCHEMA_FT_REVERSE_PROMPTS,
  SCHEMA_FT_FACT_QA,
  SCHEMA_FT_VOICE_REWRITE,
  SCHEMA_FT_PARAPHRASE,
} from './prompts/finetune.js';

export {
  buildFinetunePersonaPrompt,
  buildFinetuneDeutungPrompt,
  SCHEMA_FT_PERSONA,
  SCHEMA_FT_DEUTUNG,
} from './prompts/finetune-reader.js';

export {
  exposeProfil,
  EXPOSE_HIDDEN_BUCHTYPEN,
  buildExposeSystem,
  buildExposeSynopsisPrompt,
  buildExposeCondensePrompt,
  SCHEMA_EXPOSE_SYNOPSIS,
  buildExposePrompt,
  buildExposeSchema,
  EXPOSE_FIELDS,
} from './prompts/expose.js';

export {
  buildAnschreibenSystem,
  buildAnschreibenPrompt,
  SCHEMA_ANSCHREIBEN,
} from './prompts/anschreiben.js';
