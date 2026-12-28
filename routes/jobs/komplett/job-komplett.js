'use strict';
// Komplettanalyse-Kern-Job (Phasen P1–P8) + Nacht-Cron. Verify-Stufe,
// Anachronismus-Datenbasis und Per-Job-Claude-Overrides liegen in ./job-shared.
const logger = require('../../../logger');
const {
  db,
  saveCheckpoint, loadCheckpoint, deleteCheckpoint,
  backfillLocationChaptersFromScenes,
  rebuildFigureAppearances,
  getBookSettings,
} = require('../../../db/schema');

// F5: eigenständiger Checkpoint-Typ für den Konsolidierungs-Short-Circuit — getrennt vom
// Phase-1-Resume-Checkpoint ('komplett-analyse'), damit das Job-Ende-deleteCheckpoint ihn
// nicht mitlöscht. Persistiert über Läufe; self-invalidierend über die Sig.
const CONSOLIDATION_CP_TYPE = 'komplett-consolidation';
const appUsers = require('../../../db/app-users');
const bookAccess = require('../../../db/book-access');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, i18nErrText, contentHttpError,
  getPrompts, getBookPrompts,
  loadOrderedBookContents, idMapsFromContents, loadPageContents,
  BATCH_SIZE, jobAbortControllers,
  fmtTok, tps,
  createJob, enqueueJob, findActiveJobId,
  summarizeCostByPhase, formatCostByPhase,
} = require('../shared');
const { makeKomplettCall } = require('./call');
const { useSwissSpelling, swissSpellingDeep } = require('../../../lib/swiss-spelling');
const { prepareBookText } = require('./book-text');
const { providerClass, maxParallelCalls, resolveProvider } = require('../../../lib/ai');
const { aiSetting } = require('../../../lib/ai/profile');
const contentStore = require('../../../lib/content-store');
const appSettings = require('../../../lib/app-settings');
const { setContext } = require('../../../lib/log-context');
const { runNonCritical, buildBookPagesSig, makePhaseTimer,
  buildConsolidationSig, skippedChapterIds } = require('./utils');
const { loadAndValidateCheckpoint, restorePhase1FromCheckpoint } = require('./checkpoint');
const { remapSzenen, remapAssignments, saveSzenenAndEvents,
        planSzenenMatch, resolveSzenenForSave } = require('./remap');
const { judgeEntityPairs, isJudgeEnabled } = require('./entity-reconcile');
const { runBookRelationCheck } = require('../finetune-export/lib/relation-check-book');
const {
  runPhase1, runPhase2, runPhase3, runPhase3Songs, runPhase3b,
  buildPrelimFigurenKompakt, runPhase3OrteCall,
  runZeitstrahlPhase, runCoverageAudit,
} = require('./phases');
const { _komplettAiOverrides, resolveRemapNames, resolveRemapOrtNames, komplettTextOpts } = require('./job-shared');
const { loadOrteFromDb, countSongsInDb, countSzenenInDb, activeStepJob } = require('./scope');
const { normalizeKomplettScope, isFullKomplettScope, skippedKomplettSteps, KOMPLETT_STEPS, PHASE_END } = require('../../../lib/komplett-scope');
const { enqueuePruefJobs } = require('./pruef-jobs');
const { COST_LABEL, relabel } = require('./cost-labels');
const { persistWorldFacts } = require('./world-facts-save');
const { consolidationFlags } = require('./signatures');
const {
  buildExtractTier, resolveExtractLimits, resolveExtractFlags, extractCacheVersions,
} = require('./extract-plan');
const { loadKatalogAnker, sanitizeAnker } = require('./katalog-anker');

// Beziehungsprüfung über den fertigen Katalog (finetune-export/lib/relation-check.js):
// nur Hinweis, korrigiert wird nichts. Die Liste zeigt die Figuren-Karte.
async function _pushRelationWarnings(bookIdInt, email, warnings, log) {
  try {
    const rc = await runBookRelationCheck(bookIdInt, email);
    if (rc.conflicts.length) {
      log.info(`Beziehungsprüfung: ${rc.conflicts.length} Konflikte (${rc.mainCount} mit Hauptfiguren): `
        + rc.conflicts.map(c => `${c.rule}[${c.figures.join('/')}]`).join(', '));
      warnings.push({ key: 'job.warn.relationConflicts', params: { n: rc.conflicts.length, main: rc.mainCount } });
    }
  } catch (e) { log.warn(`Beziehungsprüfung nach Komplettanalyse fehlgeschlagen: ${e.message}`); }
}

// ── Job: Komplettanalyse ─────────────────────────────────────────────────────
// Pipeline (token-optimiert):
//   P1 (Vollextraktion: Figuren+Orte+Fakten+Szenen+Events, parallel/Kapitel, SYSTEM_KOMPLETT_EXTRAKTION)
//      → Schema im System-Prompt gecacht; Szenen/Events mit Klarnamen (kein ID-Lookup nötig)
//   P2/P3 (Claude Multi-Pass parallel, sonst sequentiell):
//      P2 (Figuren konsolidieren + Soziogramm) → figNameToId aufbauen
//      P3 (Orte konsolidieren, prelim figurenKompakt im Prompt, figuren_namen→fig_id post-hoc) → ortNameToId
//   P3b (Kapitelübergreifende Beziehungen, nur Multi-Pass, non-critical)
//   P5 Szenen remappen
//   P6 Zeitstrahl + P8 Kontinuität: parallel bei Claude (P8 ownt Progress-Bar), sonst sequentiell
// opts.scope: Lauf-Umfang (Teil-Lauf) — welche Schritte dieser Lauf neu berechnet.
// Katalog + Normalisierung: lib/komplett-scope.js. Fehlt er, läuft alles (Nacht-Cron).
// ACHTUNG Positions-Reihenfolge: `provider` (Slot 6) wird vom Nacht-Cron gesetzt —
// opts MUSS dahinter stehen, sonst landet das Options-Objekt im Provider-Slot.
async function runKomplettAnalyseJob(jobId, bookId, bookName, userEmail, provider = undefined, opts = {}) {
  // Lauf-Umfang: normalisiert, damit ein Aufrufer ohne `scope` (Nacht-Cron, Tests)
  // unverändert den vollständigen Lauf bekommt.
  const scope = normalizeKomplettScope(opts.scope);
  const fullScope = isFullKomplettScope(scope);
  // Nur die Katalog-Schritte entscheiden über den Konsolidierungs-Checkpoint (F5).
  const catalogScopeFull = KOMPLETT_STEPS.filter(st => st.group === 'katalog').every(st => scope[st.key] === true);
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const log = makeJobLogger(jobId);
  const pt = makePhaseTimer(log);
  // WICHTIG: effektiven (aufgelösten) Provider binden, nicht die rohe `provider`-Variable:
  // ohne expliziten Provider fiele aiCall auf 'claude' zurück und kappte das Output-Ceiling
  // auf ai.claude.max_tokens_out, während callAI den echten Provider anspricht (Truncation).
  const effectiveProvider = provider || resolveProvider({ userEmail });
  // Strategie-Entscheidungen dieser Pipeline haengen an der KLASSE, nicht am Namen
  // (SSoT: lib/ai/config.js#providerClass) — ein gehostetes Frontier-Modell ueber
  // openai-compat kann dasselbe wie Claude. Am Namen bleibt nur, was eine
  // Anthropic-API-Faehigkeit braucht (Tiered Routing, Prompt-Cache-Warmup,
  // phase1_concurrency, web_search-Faktencheck). Details: docs/ai-providers.md.
  const isCloudModel = providerClass(effectiveProvider) === 'cloud';
  const overrides = _komplettAiOverrides(effectiveProvider);
  if (overrides) {
    setContext(overrides);
    log.info(`Komplettanalyse-Override (${effectiveProvider}): ${JSON.stringify(overrides.aiJob)} `
      + `(global model=${appSettings.get(`ai.${effectiveProvider}.model`)}, ctx=${appSettings.get(`ai.${effectiveProvider}.context_window`)}, `
      + `out=${appSettings.get(`ai.${effectiveProvider}.max_tokens_out`)}, timeout=${appSettings.get(`ai.${effectiveProvider}.timeout_ms`)}).`);
  }
  // Tiered Routing (nur Claude): die mechanischen Extraktions-Calls laufen auf einem
  // EIGENEN Tier — anderes Modell UND andere Denk-Tiefe — als die Konsolidierung und das
  // Kontinuitäts-Urteil (die folgen dem job-weiten ALS-Modell/-Effort = Stufe von
  // `komplett-analyse` + ai.claude.effort.komplett; Extraktion = Stufe von
  // `komplett-extract` + ai.claude.effort.komplett.extract).
  //
  // Warum ein Tier-Objekt und kein setContext: Extraktions- und Konsolidierungs-Calls
  // laufen über `settledAll` parallel; ein ALS-Patch würde den Nachbar-Call mittreffen.
  // Das `label` klassifiziert die Kosten (job.result.costByPhase) und beeinflusst den
  // Request nicht. Beide Felder leer → Verhalten identisch zu vorher.
  const extractTier = buildExtractTier(effectiveProvider);
  // Gap-/Coverage-Pässe laufen auf DEMSELBEN Tier (Modell + Effort) wie die
  // Basis-Extraktion, werden aber getrennt bepreist: sie hängen an eigenen
  // Hebeln (completeness_passes, coverage_audit_chapters) und vervielfachen die
  // Call-Zahl der Phase. In einem gemeinsamen Bucket wäre nicht ablesbar,
  // welcher der beiden Hebel das Geld kostet.
  const gapTier = relabel(extractTier, COST_LABEL.extractGap);
  const coverageTier = relabel(extractTier, COST_LABEL.coverage);
  // Geteilter Buch-Präfix → kein Schema (Cache-Regel, siehe ./call.js).
  // Schweizer Schreibung der KI-Antworten: gesetzt, sobald der Buchtext geladen ist.
  const spelling = { swiss: false };
  const call = makeKomplettCall(effectiveProvider, { spelling });
  // Grenzen (gegen das Output-Cap der Pipeline) und Extraktions-Schwelle: ./extract-plan.js.
  const { singlePassLimit, inputBudget, perChunkLimit, extractCapChars, extractSinglePassLimit } =
    resolveExtractLimits(effectiveProvider);
  const prompts = await getPrompts(userEmail);
  const sys = await getBookPrompts(bookId, email);
  const tok = { in: 0, out: 0, ms: 0, inflight: new Map() };

  try {
    const skippedSteps = skippedKomplettSteps(scope);
    if (skippedSteps.length) log.info(`Teil-Lauf – abgewählte Schritte: ${skippedSteps.join(', ')}.`);
    const cp = loadAndValidateCheckpoint(bookIdInt, email, log, jobId);

    // ── Seiten laden ──────────────────────────────────────────────────────────
    // Umfang am Job: das Status-Panel blendet daran abgewählte Phasen aus — auch
    // nach einem Neuladen, wenn der Dialog-Zustand des Starts längst weg ist.
    updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 0, komplettScope: scope });
    const { chMap, chNameToId, pages } = await loadOrderedBookContents(bookId)
      .catch(e => { throw contentHttpError(e); });
    if (!pages.length) { completeJob(jobId, { empty: true }); return; }

    const pageContents = await loadPageContents(pages, chMap, 30, (i, total) => {
      updateJob(jobId, {
        progress: Math.round((i / total) * PHASE_END.loadPages),
        statusText: 'job.phase.readingPages',
        statusParams: { from: i + 1, to: Math.min(i + BATCH_SIZE, total), total },
      });
    }, jobAbortControllers.get(jobId)?.signal, komplettTextOpts(bookId, email));

    // Kapitel-scoped Page-Lookup gegen Namenskollisionen (derselbe Seitenname kann
    // in mehreren Kapiteln existieren) — SSoT shared/loader.js#idMapsFromContents,
    // derselbe Bau wie im Katalog-PUT (routes/figures.js).
    const idMaps = idMapsFromContents({ chNameToId, pages });
    // Kapitel-Umbenennung invalidiert den Multi-Pass-Delta-Cache über den Kapitelnamen
    // im Chunk-pages_sig (phases.js) — keine separate Invalidierungs-Funktion mehr nötig.

    // Buchtext-Aufbereitung + Gruppierung: SSoT ./book-text.js (geteilt mit Kontinuität und
    // Erzählprofil, damit alle denselben 1h-Buchblock senden). Mutiert pageContents, wirkt
    // also auch auf die Multi-Pass-Chunks. fullBookText: Phase 1 Single-Pass, P3b, Coverage.
    const { totalChars, groupOrder, groups, fullBookText } = prepareBookText(pageContents, { cloud: isCloudModel, log });
    // Single/Multi-Pass-Signal für die Frontend-Phasenanzeige: Im Single-Pass wird
    // Phase 3b übersprungen, die UI blendet den entsprechenden Eintrag aus. Kennzahl ist die
    // EXTRAKTIONS-Schwelle (sie bestimmt chapterFiguren.length > 1 → ob P2/P3/P3b laufen),
    // nicht die Kontinuitäts-Schwelle.
    {
      const { language, region } = getBookSettings(bookIdInt, email);
      spelling.swiss = useSwissSpelling({ language, region, text: fullBookText });
      if (spelling.swiss) log.info('Schweizer Buch ohne ß im Text – KI-Antworten werden auf ss umgeschrieben.');
    }
    const passMode = totalChars <= extractSinglePassLimit ? 'single' : 'multi';
    updateJob(jobId, { passMode });

    // Inhalt verändernde Einstellungen (completeness_passes, Szenen-Backfill) und die
    // Cache-Versionen daraus — was die Extraktions-Calls tatsächlich senden und wie sie
    // aufgelöst werden. Bestandteile und Begründung: ./extract-plan.js + docs/komplett.md.
    const { completenessPasses, sceneBackfillEnabled, sceneBackfillMinChars } = resolveExtractFlags(isCloudModel);
    const figureBatchSize = Math.max(1, parseInt(appSettings.get('ai.komplett.figure_batch_size'), 10) || 20);
    const { chunkCacheVersion, cacheVersion } = extractCacheVersions({
      effectiveProvider, extractTier, sys, prompts, extractCapChars,
      flags: { completenessPasses, sceneBackfillEnabled, sceneBackfillMinChars },
    });
    // Buch-weite Signatur (Seitenstand + Settings + Modell/Prompt-Version) – dieselbe
    // Gate wie der chapter_extract_cache. Validiert den Checkpoint-Resume.
    const bookPagesSig = buildBookPagesSig(pageContents, getBookSettings(bookIdInt, email), cacheVersion);

    // Sammelt non-critical-Degradierungen (Soziogramm, P3b, Kontinuität), die
    // sonst nur in schreibwerkstatt.log landen → ins Job-Result, damit der User
    // „erfolgreich, aber Teilphase übersprungen" von „alles ok" unterscheiden kann.
    const warnings = [];
    // Katalog-Anker (./katalog-anker.js): ab dem zweiten Lauf sieht die Extraktion den
    // Bestand mit stabilen IDs und ordnet selbst zu. Erster Lauf: null.
    const katalogAnker = loadKatalogAnker(bookIdInt, email);
    if (katalogAnker) log.info(`Katalog-Anker: ${katalogAnker.figIds.size} Figuren, ${katalogAnker.ortIds.size} Orte im Prompt.`);
    const ctx = {
      katalogAnker, katalogBlock: katalogAnker?.block || null, scope,
      jobId, bookIdInt, bookName, email, call, tok, log,
      effectiveProvider, singlePassLimit, inputBudget, extractSinglePassLimit, perChunkLimit,
      cacheVersion, chunkCacheVersion, bookPagesSig, prompts, sys,
      idMaps, pageContents, groups, groupOrder, totalChars, fullBookText, warnings, completenessPasses,
      extractTier, gapTier, coverageTier,
      sceneBackfillEnabled, sceneBackfillMinChars, figureBatchSize,
    };
    pt.mark('Laden');

    // ── Phase 1: Vollextraktion ───────────────────────────────────────────────
    // Checkpoint nur resumen, wenn Seitenstand + Modell/Prompt-Version unverändert.
    // Sonst liefert restorePhase1FromCheckpoint stale Extraktion (Edit nach Crash,
    // PROMPTS_VERSION-Bump) – der chapter_extract_cache wäre hier sig-invalidiert,
    // der Checkpoint umging das bisher komplett.
    const cpUsable = cp?.phase === 'p1_full_done' && cp.bookPagesSig === bookPagesSig;
    if (cp && !cpUsable) {
      log.info('Checkpoint verworfen (Seiten oder Modell/Prompt-Version geändert) – Phase 1 neu.');
      deleteCheckpoint('komplett-analyse', bookIdInt, email);
    }
    const p1 = cpUsable
      ? restorePhase1FromCheckpoint(cp, tok, log, jobId)
      : await runPhase1(ctx);
    const { chapterFiguren, chapterOrte, chapterSongs, chapterFakten, chapterSzenen, chapterAssignments } = p1;
    // Cache-HITs und Checkpoint stammen evtl. aus einem Lauf vor der Umschreibung.
    if (spelling.swiss) swissSpellingDeep(p1);
    // Erfundene Katalog-Anker vor jedem Dedup entfernen (./katalog-anker.js#sanitizeAnker).
    {
      let fig = 0, ort = 0;
      for (const c of chapterFiguren || []) fig += sanitizeAnker(c.figuren, { prefix: 'K', validIds: katalogAnker?.figIds });
      for (const c of chapterOrte || []) ort += sanitizeAnker(c.orte, { prefix: 'O', validIds: katalogAnker?.ortIds });
      if (fig || ort) log.info(`Katalog-Anker verworfen (unbekannte ID): ${fig} Figuren, ${ort} Orte.`);
    }
    pt.mark('P1 Extraktion');

    // ── F5: Konsolidierungs-Checkpoint (Short-Circuit von P2–P8) ─────────────
    // Der Delta-Cache macht Phase 1 bei unverändertem Seitenstand billig (Cache-HITs), aber
    // P2/P3/P6/P8 (die teuren Konsolidierungs-/Urteil-Calls) liefen bisher IMMER neu. Ist der
    // assemblierte Phase-1-Katalog + die konsolidierungs-relevanten Parameter unverändert, ist
    // der DB-Katalog bereits korrekt → P2–P8 überspringen. Reines Short-Circuit, kein
    // Merge-Eingriff (id-Stabilität unberührt). Die Sig ändert sich bei jeder Seiten-/Modell-/
    // Prompt-/Gap-/Alias-/Attr-Änderung automatisch (via cacheVersion bzw. Extraktions-Inhalt).
    // Modell + Effort der Konsolidierung nach Auflösung und ihre System-Blöcke
    // (./signatures.js). Der Entitäten-Judge verändert das Matching und damit den
    // Katalog — sein Toggle muss den Checkpoint ebenfalls invalidieren.
    const consolFlags = consolidationFlags({
      provider: effectiveProvider, sys, matchJudge: isJudgeEnabled(effectiveProvider),
    });
    // Konsolidierung hängt an allen Komplett-Prompts → zusätzlich der Gesamt-Hash.
    const consolidationSig = buildConsolidationSig(p1, `${cacheVersion}|${prompts.PROMPTS_VERSION || ''}`, consolFlags);
    const consolMarker = loadCheckpoint(CONSOLIDATION_CP_TYPE, bookIdInt, email);
    const figuresPresent = db.prepare(
      'SELECT COUNT(*) AS c FROM figures WHERE book_id = ? AND user_email IS ?'
    ).get(bookIdInt, email).c;
    if (consolMarker && consolMarker.sig === consolidationSig && figuresPresent > 0) {
      log.info('Konsolidierungs-Checkpoint HIT – Katalog unverändert, P2–P8 übersprungen.');
      deleteCheckpoint('komplett-analyse', bookIdInt, email);
      updateJob(jobId, { progress: 100, statusText: 'job.phase.consolidationCached' });
      // Auch ohne neue Konsolidierung: Beziehungen können seit dem letzten Lauf
      // von Hand geändert worden sein (Figuren-Karte).
      await _pushRelationWarnings(bookIdInt, email, warnings, log);
      completeJob(jobId, {
        figCount:    consolMarker.figCount ?? figuresPresent,
        orteCount:   consolMarker.orteCount ?? 0,
        songsCount:  consolMarker.songsCount ?? 0,
        szenenCount: consolMarker.szenenCount ?? 0,
        warnings,
        consolidationSkipped: true,
        tokensIn: tok.in, tokensOut: tok.out,
      }, tps(tok), `SKIP(P2–P8) fig=${consolMarker.figCount ?? figuresPresent}`);
      return;
    }

    // Welt-Fakten persistieren (Full-Replace) — abfragbar im Buch-Chat via list_world_facts.
    await persistWorldFacts(ctx, chapterFakten, idMaps.chNameToId);

    // ── Phase 2 + 3: Figuren + Orte konsolidieren ────────────────────────────
    // Multi-Pass: P2 (Figuren-AI) und P3 (Orte-AI) sind unabhängig und werden parallel
    // gefahren. P3 nutzt prelim figurenKompakt (Pre-P2-Merge) im Prompt; nach P2-Merge
    // werden die Orte-figuren_namen via figNameToId auf die finalen kanonischen fig_ids
    // aufgelöst — der Preis der Parallelisierung ist also eine etwas ältere Figurenliste
    // im Orte-Prompt.
    // Single-Pass: kein AI-Call in P2/P3 → Parallelisierung bringt nichts.
    // Das Gate ist die PARALLELITÄT DES ENDPUNKTS, nicht die Provider-Klasse: ein lokaler
    // Server mit `ai.openai-compat.max_parallel > 1` verträgt die zwei Calls genauso, und
    // bei einem lokalen Modell wiegt der gesparte Call ein Vielfaches der Cloud-Ersparnis.
    // Ollama liefert 1 (globaler Mutex) und bleibt damit seriell wie bisher.
    // Teil-Lauf: ohne Schritt «Orte» entfällt P3 samt Konsolidierungs-Call — die
    // Namens→Handle-Karten kommen dann aus dem bestehenden Katalog, damit die Szenen
    // ihre Ortszuordnung behalten (sonst dropped remapSzenen jede ort_id).
    const isMultiPassParallel = maxParallelCalls(effectiveProvider) > 1 && chapterFiguren.length > 1 && scope.orte;
    let figuren, figNameToId, figNameToIdLower, figurenKompakt, isSinglePass;
    let orte, ortNameToId, ortNameToIdLower;
    if (isMultiPassParallel) {
      const prelimFigKompakt = buildPrelimFigurenKompakt(chapterFiguren);
      const [p2Result, orteRaw] = await Promise.all([
        runPhase2(ctx, chapterFiguren, chapterAssignments, chapterSzenen),
        runPhase3OrteCall(ctx, chapterOrte, prelimFigKompakt),
      ]);
      ({ figuren, figNameToId, figNameToIdLower, figurenKompakt, isSinglePass } = p2Result);
      ({ orte, ortNameToId, ortNameToIdLower } =
        await runPhase3(ctx, chapterOrte, figurenKompakt, isSinglePass, figNameToId, figNameToIdLower, { prefetchedOrteRaw: orteRaw }));
    } else {
      ({ figuren, figNameToId, figNameToIdLower, figurenKompakt, isSinglePass } =
        await runPhase2(ctx, chapterFiguren, chapterAssignments, chapterSzenen));
      if (scope.orte) {
        ({ orte, ortNameToId, ortNameToIdLower } =
          await runPhase3(ctx, chapterOrte, figurenKompakt, isSinglePass, figNameToId, figNameToIdLower));
      } else {
        ({ orte, ortNameToId, ortNameToIdLower } = loadOrteFromDb(bookIdInt, email));
        log.info(`Orte auf Wunsch übersprungen – ${orte.length} Schauplätze aus dem Katalog übernommen.`);
        updateJob(jobId, { progress: PHASE_END.orteConsolidate });
      }
    }
    pt.mark('P2+P3 Konsolidierung');

    // ── Phase 3 Songs: Musikbibliothek konsolidieren ─────────────────────────
    let songsCount;
    if (scope.songs) {
      const r = await runPhase3Songs(ctx, chapterSongs || [], figurenKompakt, isSinglePass, figNameToId, figNameToIdLower);
      songsCount = r.songsCount ?? r.songs.length;
    } else {
      songsCount = countSongsInDb(bookIdInt, email);
      log.info(`Songs auf Wunsch übersprungen – bestehende Musikbibliothek (${songsCount}) bleibt.`);
      updateJob(jobId, { progress: PHASE_END.songsConsolidate });
    }

    // ── Phase 3b: Kapitelübergreifende Beziehungen (non-critical, nur Multi-Pass) ──
    if (scope.beziehungen && chapterFiguren.length > 1 && figuren.length >= 2) {
      await runNonCritical('Phase 3b kapitelübergreifende Beziehungen',
        () => runPhase3b(ctx, figuren), log,
        { warnings, warnKey: 'job.warn.crossChapterFailed' });
    }
    pt.mark('Songs+P3b');

    // ── Block 2: Szenen remappen → Zeitstrahl + Kontinuitätsprüfung ──────────
    // Claude: P6 (Zeitstrahl) und P8 (Kontinuität) sind unabhängig und laufen
    // parallel. P8 dominiert zeitlich (voller Buchtext bei Single-Pass, sonst
    // Fakten-Listen) und kontrolliert die Progress-Bar (82..97); P6 läuft
    // silent. Lokale Provider sequentiell (Mutex serialisiert ohnehin).
    updateJob(jobId, { progress: PHASE_END.chapterRelations, statusText: 'job.phase.processingScenes' });
    const locRows = db.prepare(
      'SELECT id, loc_id FROM locations WHERE book_id = ? AND user_email = ? ORDER BY sort_order'
    ).all(bookIdInt, email);
    const locIdToDbId = Object.fromEntries(locRows.map(r => [r.loc_id, r.id]));
    // Teil-Lauf: Szenen und Lebensereignisse sind zwei Schritte, die denselben
    // Schreibpfad teilen. Ist keiner von beiden gewählt, entfällt der ganze Block
    // inklusive Remap-Rescue und Szenen-Judge (beides KI-Calls) — der bestehende
    // Bestand bleibt dann unangetastet.
    const writeSzenen = scope.szenen;
    const writeEvents = scope.ereignisse;
    let szenenResult = { szenenCount: countSzenenInDb(bookIdInt, email), eventsCount: 0 };
    if (writeSzenen || writeEvents) {
      // Remap-Rescue (#8, nur Claude): unauflösbare Figuren- und Ort-Klarnamen aus Szenen/Events
      // dem Katalog zuordnen (mutiert figNameToIdLower/ortNameToIdLower in place), BEVOR
      // remapSzenen/remapAssignments sie droppen. Die beiden Calls sind unabhängig → parallel.
      // Non-fatal (AbortError propagiert); no-op wenn alle Namen bereits auflösbar sind.
      await Promise.all([
        resolveRemapNames(ctx, { chapterSzenen, chapterAssignments, figuren, figNameToId, figNameToIdLower }),
        writeSzenen
          ? resolveRemapOrtNames(ctx, { chapterSzenen, orte, ortNameToId, ortNameToIdLower })
          : 0,
      ]);
      const szenen = writeSzenen
        ? remapSzenen(chapterSzenen, figNameToId, figNameToIdLower, ortNameToId, ortNameToIdLower, idMaps.chNameToId, log, idMaps.pageNameToIdByChapter)
        : [];
      const assignments = writeEvents
        ? remapAssignments(chapterAssignments, figNameToId, figNameToIdLower, idMaps.chNameToId, log, jobId)
        : [];
      updateJob(jobId, { progress: 76, statusText: 'job.phase.savingScenes' });
      // Szenen: auflösen + Within-Run-Dedup EINMAL, damit Judge und Speichern auf
      // derselben Liste arbeiten (die Plan-Indizes zeigen sonst ins Leere). Danach den
      // Graubereich des Cross-Run-Matchings beurteilen lassen — Titel-Varianten derselben
      // Szene sind der häufigste stale-Dubletten-Grund.
      const szenenResolved = resolveSzenenForSave(szenen, idMaps);
      let szeneHint = null;
      try {
        const plan = planSzenenMatch(bookIdInt, email, szenenResolved.szenen, locIdToDbId);
        if (plan.unsure.length) {
          szeneHint = await judgeEntityPairs(ctx, 'szene', {
            incoming: szenenResolved.szenen, existing: plan.existing, unsure: plan.unsure,
          });
        }
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        log.warn(`Szenen-Match-Judge übersprungen (${i18nErrText(e)}) – Matching bleibt regelbasiert.`);
      }
      szenenResult = saveSzenenAndEvents(bookIdInt, email, szenen, assignments, locIdToDbId, idMaps, log, jobId,
        { resolved: szenenResolved, matchHint: szeneHint && szeneHint.size ? szeneHint : null,
          writeSzenen, writeEvents, keepChapterIds: skippedChapterIds(ctx) });
      if (!writeSzenen) szenenResult.szenenCount = countSzenenInDb(bookIdInt, email);
      backfillLocationChaptersFromScenes(bookIdInt, email);
    } else {
      log.info('Szenen und Lebensereignisse auf Wunsch übersprungen – bestehender Bestand bleibt.');
      // Die Orte hat P3 trotzdem neu geschrieben (haeufigkeit=1) — Haeufigkeit aus dem
      // bestehenden Szenen-Bestand wieder ableiten.
      backfillLocationChaptersFromScenes(bookIdInt, email);
      updateJob(jobId, { progress: 76 });
    }
    // Kapitel-Auftritte neu aufbauen — Full-Replace, JETZT liegen alle drei Quellen vor:
    // KI-`kapitel` aus Phase 2 (`figuren`) + die eben gespeicherten Szenen/Ereignisse.
    // Phase 2 schreibt den Index bewusst nicht (Begründung an rebuildFigureAppearances).
    // Non-fatal: bei Fehler bleibt der Stand des letzten vollständigen Laufs stehen.
    try {
      const { figuren: appFiguren, paare } = rebuildFigureAppearances(bookIdInt, email, figuren, idMaps);
      log.info(`Kapitel-Auftritte neu aufgebaut – ${paare} Paare für ${appFiguren} Figuren (figure_appearances).`);
    } catch (e) {
      log.warn(`Kapitel-Auftritts-Aufbau fehlgeschlagen: ${i18nErrText(e)}`);
    }
    pt.mark('P5 Szenen');

    // Zeitstrahl (P6) — die Phase kapselt ihre Fehler selbst. Die Kontinuitätsprüfung
    // (P8 samt Verify und Attribut-Detektor) und das Erzählprofil gehören NICHT mehr in
    // diesen Job: sie laufen als eigene Prüf-Jobs nach dem Katalog (./pruef-jobs.js).
    await runZeitstrahlPhase(ctx, { skip: !scope.ereignisse });
    pt.mark('P6 Zeitstrahl');

    // ── Coverage-Self-Audit (F2, non-critical, nur Claude): Extraktions-Recall messbar machen ──
    let coverage = null;
    if (isCloudModel && scope.coverage) {
      const orteNamen = db.prepare(
        'SELECT name FROM locations WHERE book_id = ? AND user_email IS ? AND stale = 0 ORDER BY sort_order'
      ).all(bookIdInt, email).map(o => o.name);
      coverage = await runNonCritical('Coverage-Self-Audit',
        () => runCoverageAudit(ctx, figuren.map(f => f.name), orteNamen, { singlePass: isSinglePass }), log);
      if (coverage && coverage.score != null) {
        const minScore = Number(appSettings.get('ai.komplett.coverage_min_score')) || 0.8;
        if (coverage.score < minScore) warnings.push({ key: 'job.warn.coverageLow', params: { score: coverage.score } });
      }
      pt.mark('Coverage-Audit');
    }

    deleteCheckpoint('komplett-analyse', bookIdInt, email);
    // F5: Konsolidierungs-Checkpoint schreiben — ein unveränderter Folgelauf überspringt
    // P2–P6. Byte-identische Extraktion → identische Sig → HIT; jede Änderung verschiebt die Sig.
    //
    // NICHT, wenn ein Katalog-Schritt abgewählt war: der Marker behauptet „P2–P6 sind für
    // diesen Stand erledigt". Sonst bliebe der nächste Voll-Lauf am Short-Circuit hängen und
    // holte die abgewählten Schritte nie nach. Die Prüf-Schritte zählen hier nicht — sie
    // laufen als eigene Jobs und hängen nicht an diesem Marker.
    if (!catalogScopeFull) {
      log.info('Konsolidierungs-Checkpoint übersprungen – Teil-Lauf (abgewählte Katalog-Schritte sind nicht gelaufen).');
    } else {
      saveCheckpoint(CONSOLIDATION_CP_TYPE, bookIdInt, email, {
        sig: consolidationSig,
        figCount: figuren.length, orteCount: orte.length,
        songsCount, szenenCount: szenenResult.szenenCount,
      });
    }
    // Prüfung nach dem Katalog: als eigene Jobs eingereiht, die den fertigen Katalog lesen.
    const pruefJobs = enqueuePruefJobs({ bookId: bookIdInt, bookName, userEmail: email, scope, provider: effectiveProvider });
    log.info(`Phasen-Timing: ${pt.summary()}`);
    // Kosten-Aufschlüsselung: das ai_cost_ledger hält nur eine Summe pro Job, hier
    // steht, WO sie entstand (Extraktions-Tier vs. Rest). Erst damit ist nachweisbar,
    // ob eine Tier-/Effort-Umstellung wirklich gespart hat — und der Coverage-Score
    // daneben zeigt, ob es Recall gekostet hat.
    const costByPhase = summarizeCostByPhase(tok);
    if (costByPhase) log.info(`Kosten: ${formatCostByPhase(costByPhase)} → $${costByPhase.totalUsd.toFixed(2)}`);
    await _pushRelationWarnings(bookIdInt, email, warnings, log);
    completeJob(jobId, {
      figCount:    figuren.length,
      orteCount:   orte.length,
      songsCount,
      szenenCount: szenenResult.szenenCount,
      warnings,
      ...(fullScope ? {} : { skippedSteps }),
      ...(coverage ? { coverage } : {}),
      ...(costByPhase ? { costByPhase } : {}),
      ...(Object.keys(pruefJobs).length ? { pruefJobs } : {}),
      tokensIn: tok.in, tokensOut: tok.out,
    }, tps(tok), `fig=${figuren.length} orte=${orte.length} songs=${songsCount} szenen=${szenenResult.szenenCount}${coverage?.score != null ? ` cov=${coverage.score}` : ''}${warnings.length ? ` warn=${warnings.length}` : ''}`);
    // Neue Szenen/Figuren/Orte/Fakten in den Embedding-Index holen (läuft schon
    // einer, hängt sich ein Folgelauf an). Non-fatal: die Analyse ist fertig.
    try { require('../embed-index').enqueueEmbedIndexJob(bookIdInt, null); }
    catch (e) { log.warn(`Embed-Index nach Komplettanalyse nicht eingereiht: ${e.message}`); }
  } catch (e) {
    if (e.name !== 'AbortError') {
      const cause = e.cause?.message || e.cause?.code || '';
      log.error(`Fehler: ${e.message}${cause ? ' (cause: ' + cause + ')' : ''}`);
    }
    failJob(jobId, e);
  }
}

// ── Nacht-Cron: Komplettanalyse für alle Bücher × alle User ──────────────────
async function runKomplettAnalyseAll() {
  // Provider je User über sein KI-Profil (Profil > global), Host ebenso über das
  // Profil-Overlay — der Job selbst löst den Provider am Start genauso auf.
  const hostOk = (email) => {
    const provider = resolveProvider({ userEmail: email });
    if (provider !== 'openai-compat' && provider !== 'ollama') return true;
    if (aiSetting(provider, 'host', { userEmail: email })) return true;
    logger.info(`Nacht-Analyse: ${email} übersprungen — ai.${provider}.host nicht konfiguriert.`);
    return false;
  };

  const activeUsers = appUsers.listUsers().filter(u => u.status === 'active' && hostOk(u.email));
  if (!activeUsers.length) {
    logger.warn('Nacht-Analyse übersprungen: keine aktiven User.');
    return;
  }

  const books = await contentStore.listBooks(null);
  if (!books.length) {
    logger.info('Nacht-Analyse: keine Bücher vorhanden.');
    return;
  }

  // Pro Buch nur User mit book_access enqueuen — Privacy-Boundary respektiert.
  const accessByBook = new Map();
  for (const u of activeUsers) {
    for (const row of bookAccess.listBookIdsForUser(u.email)) {
      if (!accessByBook.has(row.book_id)) accessByBook.set(row.book_id, []);
      accessByBook.get(row.book_id).push(u.email);
    }
  }

  logger.info(`Nacht-Analyse: ${books.length} Buch/Bücher, ${activeUsers.length} aktive User.`);
  let queued = 0;
  for (const book of books) {
    const emails = accessByBook.get(book.id) || [];
    for (const email of emails) {
      // Auch ein Standalone-Teil-Job blockiert: der Cron-Lauf ohne Umfang enthält alle Schritte.
      if (findActiveJobId('komplett-analyse', book.id, email) || activeStepJob(book.id, email)) {
        logger.info(`Nacht-Analyse: Buch ${book.id} / ${email} – Komplettanalyse oder Teil-Job läuft bereits – überspringe.`);
        continue;
      }
      const label = `Nacht: ${book.name}`;
      const jobId = createJob('komplett-analyse', book.id, email, label);
      enqueueJob(jobId, () => runKomplettAnalyseJob(jobId, book.id, book.name, email));
      queued++;
    }
  }
  logger.info(`Nacht-Analyse: ${queued} Job(s) in Warteschlange eingereiht.`);
}

module.exports = { runKomplettAnalyseJob, runKomplettAnalyseAll };
