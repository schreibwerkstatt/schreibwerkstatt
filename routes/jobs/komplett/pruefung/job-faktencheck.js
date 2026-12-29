'use strict';
// Weltfakten-Realitätscheck (eigenständiger Job): prüft die extrahierten Welt-Fakten
// eines Buchs gegen die REALE Faktenlage — mit einer Websuche als Grundlage (nicht
// Modellgedächtnis): Anthropics serverseitiges `web_search` oder SearXNG über
// Function-Tools (./factcheck-web.js), je nach lib/websearch#webSearchMode. Anders als der Anachronismus-Check (nur
// Zeitpunkt) urteilt er über die inhaltliche Korrektheit einer Tatsachenbehauptung.
//
// Bewusst getrennt vom Kontinuitäts-Job: (a) teuer (eine Web-Suche je Kandidat) → opt-in
// pro Klick statt in jeder Komplettanalyse; (b) gated auf book_settings.weltfakten_real_pruefen
// (bei bewusst fiktiven Welten sinnlos) UND ai.komplett.factcheck (Instanz-Kill-Switch);
// (c) braucht einen Suchweg (lib/factcheck-gate.js: Kill-Switch + webSearchStatus).
//
// Rein rückwärtsgewandt: liest world_facts/chapters/figures, schreibt NIE Buchtext.
// Befunde landen als typ='faktenfehler' in continuity_issues (mit Beleg-URL in `quelle`)
// und erscheinen so in der bestehenden Kontinuitäts-Karte.
const {
  db,
  getBookSettings, saveFaktencheckIssues,
  listWorldFacts, getFactVerdicts, saveFactVerdicts, worldFactKey, faktenfehlerIssues,
} = require('../../../../db/schema');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, i18nErrText,
  getPrompts, _modelName,
  jobAbortControllers, settledAll, tps,
  recordCallCost, summarizeCostByPhase, formatCostByPhase,
} = require('../../shared');
const { callAIWithTools, parseJSON, getContextConfigFor, resolveProvider, maxParallelCalls } = require('../../../../lib/ai');
const { bookOnFailure } = require('../../../../lib/ai/partial-usage');
// Spät gebunden für den Lauf (ai.callAIWithTools statt der destrukturierten Kopie):
// der Integrationstest ersetzt den Provider-Call am Modul-Export.
const ai = require('../../../../lib/ai');
const { factcheckGate, factCheckCategories } = require('../../../../lib/factcheck-gate');
const { webSearchMode } = require('../../../../lib/websearch');
const { judgeWithSearxng, makeEvidence } = require('./factcheck-web');
const appSettings = require('../../../../lib/app-settings');
const { setContext } = require('../../../../lib/log-context');
const { makePhaseTimer } = require('../phasen-timer');
const { COST_LABEL, costTier } = require('../cost-labels');
const { _komplettAiOverrides } = require('../ai-overrides');
const { chapterIdsByName } = require('../../../../db/content-names');
const retrieval = require('../../../../lib/semantic-retrieval');

// Modellname für den Cost-Ledger / Check-Zeile (parallel zu _checkModelName in pruefung/kontinuitaet-save.js).
function _factcheckModelName(provider) {
  if (provider === 'ollama') return appSettings.get('ai.ollama.model') || 'llama3.2';
  if (provider === 'openai-compat') return appSettings.get('ai.openai-compat.model') || 'llama3.2';
  // Claude: Modell der Stufe des laufenden Jobs (Job-Bag), sonst das Instanz-Modell.
  return _modelName('claude');
}

// Anthropics serverseitiges Web-Such-Tool (dieselbe Version wie im Recherche-Chat).
// max_uses moderat je Kandidat — meist reicht 1–2 Suchen, um ein Datum/eine Angabe zu belegen.
const WEB_SEARCH_TOOL = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };

const _FACTCHECK_CANDIDATE_CAP = 20;
// Parallele Judge-Calls: eigener, niedriger Deckel statt phase1_concurrency (bis 16) —
// jeder Call kann mehrere Web-Suchen auslösen.
const _FACTCHECK_MAX_CONCURRENCY = 4;
const _URTEILE = new Set(['korrekt', 'falsch', 'unklar']);
// Server-Tool-Turns, die die API pausiert (langlaufende Suche) → begrenzte Fortsetzung.
const _MAX_JUDGE_TURNS = 3;

/** Globale Erzählzeit-Spanne (aus dem konsolidierten Zeitstrahl, Fallback figure_events) —
 *  optionaler Kontext-Hinweis für den Judge (Wissensstand der Erzählzeit). null, wenn keine
 *  sicher datierten Ereignisse vorliegen. Unabhängig von zeitlinie_real (nur ein Hinweis). */
function _narrativeYearSpan(bookIdInt, email) {
  const hasZeitstrahl = !!db.prepare(
    'SELECT 1 FROM zeitstrahl_events WHERE book_id = ? AND user_email IS ? LIMIT 1'
  ).get(bookIdInt, email);
  const row = hasZeitstrahl
    ? db.prepare(`SELECT MIN(datum_year) AS minY, MAX(COALESCE(datum_ende_year, datum_year)) AS maxY
                    FROM zeitstrahl_events WHERE book_id = ? AND user_email IS ? AND datum_unsicher = 0 AND datum_year IS NOT NULL`).get(bookIdInt, email)
    : db.prepare(`SELECT MIN(fe.datum_year) AS minY, MAX(COALESCE(fe.datum_ende_year, fe.datum_year)) AS maxY
                    FROM figure_events fe JOIN figures f ON f.id = fe.figure_id
                   WHERE f.book_id = ? AND f.user_email IS ? AND fe.datum_unsicher = 0 AND fe.datum_year IS NOT NULL`).get(bookIdInt, email);
  if (!row || row.minY == null) return null;
  return row.minY === row.maxY ? String(row.minY) : `${row.minY}–${row.maxY}`;
}

/** Deterministische Kandidatenliste (KEIN KI-Call). Leer, wenn das Opt-in-Flag aus ist —
 *  dann entfällt der ganze Job.
 *
 *  - Eine Aussage = ein Kandidat (normalisierter Aussage-Schlüssel, db/world-facts.js#factKey),
 *    Kapitel aller Fundstellen vereinigt.
 *  - Bereits als «korrekt»/«falsch» geurteilte Aussagen (world_fact_verdicts) werden nicht
 *    erneut geprüft; «unklar» kommt nach den ungeprüften dran, älteste zuerst. So prüft ein
 *    zweiter Lauf die nächsten Fakten statt dieselben.
 *  - Auf _FACTCHECK_CANDIDATE_CAP gedeckelt (Web-Suche ist teuer).
 *
 *  - `factId`: nur diese eine Aussage, auch wenn sie schon ein Urteil trägt («neu prüfen»
 *    in der Welt-Karte). Liegt sie ausserhalb der prüfbaren Kategorien, bleibt die Liste leer.
 *
 *  @returns {{ candidates, total, pending, facts }} total = prüfbare Aussagen, pending = davon
 *           noch ohne festes Urteil, facts = Map key → { kapitel[] } aller prüfbaren Aussagen. */
function buildFactCheckCandidates(bookIdInt, email, { factId = null } = {}) {
  const settings = getBookSettings(bookIdInt, email);
  if (!settings?.weltfakten_real_pruefen) return { candidates: [], total: 0, pending: 0, facts: new Map() };
  const kategorien = factCheckCategories(settings);
  const byKey = new Map();
  for (const f of listWorldFacts(bookIdInt, email, { kategorien })) {
    if (!String(f.fakt || '').trim()) continue;
    const key = worldFactKey(f.subjekt, f.fakt);
    let e = byKey.get(key);
    if (!e) {
      e = { id: f.id, ids: [], key, kategorie: f.kategorie, subjekt: f.subjekt || '', fakt: f.fakt || '', kapitel: [] };
      byKey.set(key, e);
    }
    e.ids.push(f.id);
    for (const k of f.kapitel || []) if (!e.kapitel.includes(k)) e.kapitel.push(k);
  }
  if (factId != null) {
    const one = [...byKey.values()].find(c => c.ids.includes(factId));
    if (!one) return { candidates: [], total: byKey.size, pending: 0, facts: new Map() };
    return { candidates: [one], total: byKey.size, pending: 1, facts: new Map([[one.key, one]]) };
  }
  const verdicts = getFactVerdicts(bookIdInt, email);
  const all = [...byKey.values()];
  const fresh = all.filter(c => !verdicts.has(c.key));
  const unklar = all.filter(c => verdicts.get(c.key)?.urteil === 'unklar')
    .sort((a, b) => String(verdicts.get(a.key).checked_at).localeCompare(String(verdicts.get(b.key).checked_at)));
  const pendingList = [...fresh, ...unklar];
  return {
    candidates: pendingList.slice(0, _FACTCHECK_CANDIDATE_CAP),
    total: all.length,
    pending: pendingList.length,
    facts: byKey,
  };
}

/** Prüft ein geparstes Judge-Urteil. Wirft bei unbrauchbarem Urteil — ein kaputtes
 *  Urteil ist ein ungeprüfter Fakt (zählt in factcheckJudgeFailed), kein «korrekter». */
function _validVerdict(v) {
  if (!v || typeof v !== 'object' || !_URTEILE.has(v.urteil)) throw i18nError('job.error.factcheckVerdictInvalid');
  return v;
}

// Anthropic-Server-Suche einer Runde: Anzahl Suchen (server_tool_use 'web_search' —
// jede kostet eine Suchgebühr) und die Treffer-URLs (web_search_tool_result). Fehler-
// Results tragen `content` als Objekt statt Array.
function _serverSearchBlocks(r) {
  let searches = 0;
  const urls = [];
  for (const b of r?.rawContentBlocks || []) {
    if (b?.type === 'server_tool_use' && b.name === 'web_search') searches++;
    if (b?.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const x of b.content) if (x?.type === 'web_search_result' && x.url) urls.push(x.url);
    }
  }
  return { searches, urls };
}

// Eine Runde verbuchen: Token-Summe, Cache-Zähler, Web-Suchen, Generierungszeit und
// Kosten-Bucket (`tier.label` → tok.byPhase → job.result.costByPhase), wie aiCall es tut.
// Werkzeug-Calls laufen nur über callAIWithTools, nicht über aiCall — darum bucht der
// Judge selbst, und zwar auch am Job-Record (`tok.jobId`): endJobRun schreibt dessen
// Summen ins Ledger; ohne updateJob stünde der Lauf dort mit 0 Token. Vor jedem
// truncated-Guard: auch ein abgeschnittener Call wird berechnet.
function _bookRound(tok, tier, provider, r) {
  const { searches } = _serverSearchBlocks(r);
  tok.in += r.tokensIn || 0;
  tok.out += r.tokensOut || 0;
  tok.cacheRead = (tok.cacheRead || 0) + (r.cacheReadIn || 0);
  tok.cacheCreate = (tok.cacheCreate || 0) + (r.cacheCreationIn || 0);
  tok.cacheCreate1h = (tok.cacheCreate1h || 0) + (r.cacheCreation1hIn || 0);
  tok.webSearches = (tok.webSearches || 0) + searches;
  if (r.genDurationMs != null) tok.ms = (tok.ms || 0) + r.genDurationMs;
  recordCallCost(tok, tier, provider, {
    tokensIn: r.tokensIn || 0, tokensOut: r.tokensOut || 0,
    cacheReadIn: r.cacheReadIn || 0, cacheCreationIn: r.cacheCreationIn || 0,
    cacheCreation1hIn: r.cacheCreation1hIn || 0, genDurationMs: r.genDurationMs,
    webSearches: searches,
  });
  if (tok.jobId) {
    updateJob(tok.jobId, {
      tokensIn: tok.in, tokensOut: tok.out,
      cacheReadIn: tok.cacheRead, cacheCreationIn: tok.cacheCreate, cacheCreation1hIn: tok.cacheCreate1h,
      webSearches: tok.webSearches,
    });
  }
}

// Ein Judge-Call mit Web-Suche. Gibt den finalen Text zurück (JSON, ggf. mit Zitat-Prosa
// davor → parseJSON-Fallback). Ein am max_tokens-Deckel abgeschnittenes Urteil wirft,
// BEVOR geparst wird: parseJSON repariert tolerant und machte aus dem Rumpf sonst ein
// scheinbar vollständiges Urteil.
//   Suchweg 'anthropic' (Default): Server-Tool web_search; Server-Tool-Turns können
//     pausieren (`pause_turn`) → begrenzt fortsetzen. Treffer-URLs landen in
//     `web.evidence` (falls übergeben) — dieselbe Beleg-Härtung wie auf dem SearXNG-Weg.
//   Suchweg 'searxng' (`web` = { mode, provider, tools, evidence, language }): Function-
//     Tools über ./factcheck-web.js mit dem effektiven Provider.
async function _judgeOneFact(tok, userPrompt, systemPrompt, signal, callTools = callAIWithTools,
  tier = costTier(COST_LABEL.factcheck), web = null) {
  // Abgebrochener Call: bezahlt, also gebucht (lib/ai/partial-usage.js).
  const callBooked = (...args) => bookOnFailure(() => callTools(...args), (u) => _bookRound(tok, tier, u.provider || 'claude', u));
  if (web?.mode === 'searxng') {
    return judgeWithSearxng({
      messages0: [{ role: 'user', content: userPrompt }],
      system: systemPrompt, tools: web.tools, provider: web.provider, callTools: callBooked,
      onCall: (r) => _bookRound(tok, tier, web.provider, r),
      evidence: web.evidence, language: web.language, signal,
      maxTokensOut: getContextConfigFor(web.provider).maxTokensOut,
    });
  }
  let messages = [{ role: 'user', content: userPrompt }];
  let text = '';
  for (let turn = 0; turn < _MAX_JUDGE_TURNS; turn++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const r = await callBooked(messages, systemPrompt, [WEB_SEARCH_TOOL], null, null, signal, 'claude');
    _bookRound(tok, tier, 'claude', r);
    if (web?.evidence) for (const u of _serverSearchBlocks(r).urls) web.evidence.add(u);
    if (r.truncated || r.stopReason === 'max_tokens') {
      const tokIn = r.tokensIn || 0;
      const tokOut = r.tokensOut || 0;
      throw i18nError('job.error.aiTruncated', {
        max: getContextConfigFor('claude').maxTokensOut, tokIn, tokOut, total: tokIn + tokOut,
      });
    }
    if (r.text) text = r.text;
    if (r.stopReason === 'pause_turn') {
      // Letzte erlaubte Runde noch pausiert: es gibt kein Urteil, nur Such-Zwischenstand.
      if (turn === _MAX_JUDGE_TURNS - 1) throw i18nError('job.error.factcheckVerdictInvalid');
      messages.push({ role: 'assistant', content: r.rawContentBlocks });
      continue;
    }
    break;
  }
  return text;
}

// ── Recherche-Board als Erstbeleg ────────────────────────────────────────────
// Was der Autor selbst recherchiert hat, ist für „stimmt das?" der nächste Beleg:
// je Fakt die semantisch nächsten Recherche-Passagen (Notizen, Fakten, Zitate,
// PDF-Volltext) — nur oberhalb der Cosinus-Schwelle `embed.min_score`, sonst
// sähe der Judge einen unverwandten Schnipsel als „Beleg". Der Judge darf die
// Web-Suche überspringen, wenn die Recherche die Frage schon beantwortet.
// Best-effort: ohne fertigen Index oder bei Backend-Fehler bleibt es bei der
// Web-Suche allein.
const _RESEARCH_TOP_K = 3;
// Archivierte/verworfene Fundstücke liegen weiter im Index und fallen erst hier
// heraus: die Suche zieht darum das Dreifache, gefiltert wird vor dem Schnitt —
// sonst verdrängten drei verworfene Stücke jeden gültigen Beleg.
const _RESEARCH_FETCH_K = _RESEARCH_TOP_K * 3;
const _RESEARCH_PASSAGE_MAX = 1200;
const _stmtResearchMeta = db.prepare(`
  SELECT ri.id, ri.title, ri.source,
         (SELECT u.url FROM research_item_urls u WHERE u.item_id = ri.id ORDER BY u.position, u.id LIMIT 1) AS first_url
    FROM research_items ri
   WHERE ri.id = ? AND ri.book_id = ? AND ri.archived = 0 AND ri.status <> 'verworfen'
`);
function _researchMinScore() {
  const v = Number(appSettings.get('embed.min_score'));
  return Number.isFinite(v) && v > 0 ? v : 0;
}
async function _researchEvidence(bookIdInt, cand, signal) {
  const q = `${cand.subjekt ? `${cand.subjekt}: ` : ''}${cand.fakt}`.trim();
  if (!q) return [];
  let hits;
  try {
    hits = await retrieval.semanticQuery(bookIdInt, q, { kinds: ['research'], topK: _RESEARCH_FETCH_K, signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return [];
  }
  const floor = _researchMinScore();
  const out = [];
  for (const h of hits || []) {
    if (h.kind !== 'research' || h.semScore == null || h.semScore < floor) continue;
    const meta = _stmtResearchMeta.get(parseInt(h.entity_id), bookIdInt);
    const text = String(h.text || '').replace(/\s+/g, ' ').trim().slice(0, _RESEARCH_PASSAGE_MAX);
    if (!meta || !text) continue;
    const url = [meta.first_url, meta.source].map(x => String(x || '').trim()).find(x => /^https?:\/\//i.test(x)) || null;
    out.push({ titel: meta.title || '', quelle: meta.source || '', url, text });
    if (out.length >= _RESEARCH_TOP_K) break;
  }
  return out;
}

async function runFaktencheckJob(jobId, bookId, bookName, userEmail, provider = undefined, { factId = null } = {}) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const log = makeJobLogger(jobId);
  const pt = makePhaseTimer(log);
  const effectiveProvider = provider || resolveProvider({ userEmail });
  const overrides = _komplettAiOverrides(effectiveProvider);
  if (overrides) setContext(overrides);

  try {
    // Dieselbe Prüfung blockt schon POST /jobs/faktencheck; hier nochmals, weil
    // Setting/Provider zwischen POST und Queue-Start wechseln können.
    const block = factcheckGate(userEmail);
    if (block) throw i18nError(block.i18nKey);
    const mode = webSearchMode(userEmail);
    const searxng = mode === 'searxng';
    const prompts = await getPrompts(userEmail);
    // Judge nutzt einen schlanken statischen System-Prompt (der Fakt steht vollständig
    // im User-Prompt) — bewusst NICHT der teure SYSTEM_KONTINUITAET_BLOCKS mit
    // eingebettetem Buchtext.
    const systemPrompt = prompts.SYSTEM_FAKTENCHECK;

    updateJob(jobId, { statusText: 'job.phase.factcheckCandidates', progress: 5 });
    const { candidates, total, pending, facts } = buildFactCheckCandidates(bookIdInt, email, { factId });
    const warnings = [];
    if (pending > candidates.length) {
      warnings.push({ key: 'job.warn.factcheckCapped', params: { checked: candidates.length, total: pending } });
      log.info(`Faktencheck: ${candidates.length}/${pending} offene Welt-Fakten geprüft (Cap ${_FACTCHECK_CANDIDATE_CAP}, ${total} prüfbar).`);
    }
    if (!facts.size) {
      completeJob(jobId, { count: 0, checked: 0, issues: [], warnings, tokensIn: 0, tokensOut: 0 }, null, '0 Kandidaten');
      return;
    }
    // Kapitel-Namen → chapter_id für saveFaktencheckIssues (Faktenfehler tragen keine Figuren).
    const chNameToId = chapterIdsByName(bookIdInt);

    const signal = jobAbortControllers.get(jobId)?.signal;
    const researchOn = retrieval.indexReady(bookIdInt);
    let researchUsed = 0;
    const tok = { in: 0, out: 0, ms: 0, inflight: new Map(), jobId };
    // Concurrency-Cap + Warmup wie die Verify-Stufe: Web-Such-Calls sind teuer und einzeln
    // langsam; ein paar parallel, aber kein TPM-Burst über Dutzende Fakten. Ein anderer
    // Provider zusätzlich unter seinem eigenen Parallel-Deckel (sonst täuscht der
    // Fortschritt vier laufende Calls vor, die in der Semaphore warten).
    const concurrency = effectiveProvider === 'claude'
      ? Math.min(_FACTCHECK_MAX_CONCURRENCY, Math.max(1, parseInt(appSettings.get('ai.claude.phase1_concurrency'), 10) || 4))
      : Math.min(_FACTCHECK_MAX_CONCURRENCY, maxParallelCalls(effectiveProvider, { userEmail }));
    const searchLanguage = searxng ? (getBookSettings(bookIdInt, email)?.language || '') : '';
    log.info(`Faktencheck: Suchweg=${mode}, Provider=${effectiveProvider}, ${concurrency} parallel.`);
    const spanne = candidates.length ? _narrativeYearSpan(bookIdInt, email) : null;
    updateJob(jobId, { statusText: 'job.phase.factcheckJudge', progress: 10 });
    let done = 0;
    const settled = await settledAll(candidates.map((cand) => async () => {
      const recherche = researchOn ? await _researchEvidence(bookIdInt, cand, signal) : [];
      if (recherche.length) researchUsed++;
      // Gesehene URLs dieses Fakts (Treffer, gelesene Seite, Recherche-Belege) — beide Suchwege.
      const evidence = makeEvidence();
      for (const r of recherche) if (r.url) evidence.add(r.url);
      const text = await _judgeOneFact(tok,
        prompts.buildWeltfaktRealityJudgePrompt(bookName, cand, { spanne, recherche, webSearchMode: mode }),
        systemPrompt, signal, ai.callAIWithTools, undefined,
        searxng ? { mode, provider: effectiveProvider, tools: prompts.FACTCHECK_WEB_TOOLS, evidence, language: searchLanguage } : { mode, evidence });
      done++;
      updateJob(jobId, { progress: Math.min(92, 10 + Math.round((done / candidates.length) * 80)) });
      let v;
      try { v = _validVerdict(parseJSON(text)); }
      catch (e) { log.warn(`Faktencheck-Urteil unbrauchbar (Fakt #${cand.id}): ${i18nErrText(e)}`); throw e; }
      // «falsch» zählt nur MIT belegender Quelle — sonst als «unklar» gespeichert, damit
      // ein späterer Lauf es erneut versucht.
      const quelle = String(v.quelle || '').trim();
      let urteil = v.urteil;
      if (urteil === 'falsch' && !/^https?:\/\//i.test(quelle)) {
        log.info(`Faktencheck: «falsch» ohne belastbare Quelle → unklar (Fakt #${cand.id}).`);
        urteil = 'unklar';
      }
      // Die Quelle muss eine URL sein, die das Modell zu diesem Fakt gesehen hat (Such-
      // treffer, gelesene Seite, Recherche-Beleg). Eine aus dem Gedächtnis ergänzte URL belegt nichts.
      if (urteil === 'falsch' && !evidence.has(quelle)) {
        log.info(`Faktencheck: «falsch» mit ungesehener Quelle → unklar (Fakt #${cand.id}).`);
        urteil = 'unklar';
      }
      // Beleg speichern bei «falsch» (oben schon geprüft) und bei «korrekt» — dort nur eine
      // gesehene http(s)-URL; eine ungesehene lässt das Urteil stehen (korrekt ist kein
      // Befund), aber ohne Beleg. «unklar» trägt nie eine Quelle.
      const beleg = urteil === 'falsch'
        || (urteil === 'korrekt' && /^https?:\/\//i.test(quelle) && evidence.has(quelle));
      return {
        key: cand.key,
        urteil,
        schwere: ['kritisch', 'mittel', 'niedrig'].includes(v.schwere) ? v.schwere : 'mittel',
        beschreibung: String(v.beschreibung || '').trim(),
        empfehlung: String(v.empfehlung || '').trim(),
        quelle: beleg ? quelle : null,
      };
    }), { concurrency, warmup: true });
    // AbortError gezielt re-raisen (settledAll fängt Rejects ab).
    const aborted = settled.find(r => r.status === 'rejected' && r.reason?.name === 'AbortError');
    if (aborted) throw aborted.reason;
    // Verworfene Urteile (abgeschnitten, Provider-Fehler) sind ungeprüfte Fakten, keine
    // „korrekten" — der Lauf sagt, wie viele es waren, statt sie still zu schlucken.
    const failed = settled.filter(r => r.status === 'rejected');
    if (failed.length) {
      warnings.push({ key: 'job.warn.factcheckJudgeFailed', params: { count: failed.length, checked: candidates.length } });
      log.warn(`Faktencheck: ${failed.length}/${candidates.length} Urteile verworfen (${i18nErrText(failed[0].reason) || failed[0].reason}).`);
    }
    const judged = settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
    saveFactVerdicts(bookIdInt, email, judged);
    pt.mark('Judge');

    // Befunde = ALLE als falsch belegten Aussagen, die im aktuellen Index noch stehen —
    // auch die aus früheren Läufen (Urteils-Cache). Der Faktencheck ersetzt die
    // faktenfehler-Zeilen des neuesten Checks; ohne das Nachziehen verschwänden die
    // früher gefundenen, sobald ein Lauf nur die nächsten 20 prüft.
    const probleme = faktenfehlerIssues(bookIdInt, email);

    // An den neuesten Kontinuitäts-Check anhängen (idempotent, ersetzt frühere faktenfehler);
    // die zuvor gefundenen Kontinuitäts-Befunde bleiben unberührt und weiter sichtbar.
    const summaryFallback = probleme.length ? '__i18n:kontinuitaet.faktencheck.summaryFound__' : '__i18n:kontinuitaet.faktencheck.summaryClean__';
    const { normalizedIssues } = saveFaktencheckIssues(
      bookIdInt, email, _factcheckModelName(effectiveProvider), probleme, {}, chNameToId, summaryFallback);
    log.info(`Faktencheck gespeichert (${normalizedIssues.length} Faktenfehler; ${judged.length} von ${candidates.length} Kandidaten geurteilt, ${researchUsed} mit Recherche-Beleg).`);
    log.info(`Phasen-Timing: ${pt.summary()}`);
    const costByPhase = summarizeCostByPhase(tok);
    if (costByPhase) log.info(`Kosten: ${formatCostByPhase(costByPhase)} → $${costByPhase.totalUsd.toFixed(2)}`);
    completeJob(jobId, {
      count: normalizedIssues.length,
      checked: judged.length,
      candidates: candidates.length,
      // «unklar» bleibt offen (kommt beim nächsten Lauf wieder dran) — nur feste Urteile schliessen.
      remaining: Math.max(0, pending - judged.filter(v => v.urteil !== 'unklar').length),
      webSearches: tok.webSearches || 0,
      ...(factId != null ? { factId } : {}),
      total,
      researchEvidence: researchUsed,
      issues: normalizedIssues,
      warnings,
      ...(costByPhase ? { costByPhase } : {}),
      tokensIn: tok.in, tokensOut: tok.out,
    }, tps(tok), `${normalizedIssues.length} Faktenfehler / ${candidates.length} geprüft${warnings.length ? ` warn=${warnings.length}` : ''}`);
  } catch (e) {
    if (e.name !== 'AbortError') log.error(`Faktencheck-Fehler: ${e.message}`);
    failJob(jobId, e);
  }
}

module.exports = { runFaktencheckJob, buildFactCheckCandidates, _judgeOneFact, _researchEvidence, _FACTCHECK_CANDIDATE_CAP };
