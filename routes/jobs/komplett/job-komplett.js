'use strict';
// Komplettanalyse-Kern-Job (Volllauf, Katalog, Phasen P1–P6). Der Ablauf steht in
// runKomplettAnalyseJob am Dateiende, jeder Schritt ist eine Funktion darüber. Den Start
// (./lauf-start.js) und den Abschluss (./lauf-abschluss.js) teilt er mit dem Delta-Lauf, die
// Prüfung danach reiht ./pruef-jobs.js ein.
const {
  db,
  saveCheckpoint, loadCheckpoint, checkpointTime, deleteCheckpoint,
  backfillLocationChaptersFromScenes,
  rebuildFigureAppearances,
  getBookSettings,
} = require('../../../db/schema');
const { CONSOLIDATION_CP_TYPE } = require('../../../db/komplett-page-state');
const { timelineDue, openCatalogSteps } = require('../../../db/komplett-zeitstrahl-stand');
const {
  updateJob, completeJob, i18nErrText, contentHttpError,
  getPrompts, getBookPrompts,
  loadOrderedBookContents, idMapsFromContents, loadPageContents,
  BATCH_SIZE,
} = require('../shared');
const { swissSpellingDeep } = require('../../../lib/swiss-spelling');
const searchIndex = require('../../../lib/search');
const { komplettTextOpts, prepareBookText } = require('./book-text');
const { providerClass, maxParallelCalls } = require('../../../lib/ai');
const appSettings = require('../../../lib/app-settings');
const { runNonCritical, warnDegraded, skippedChapterIds, KEIN_AUSFALL } = require('./ausfall');
const { buildBookPagesSig, buildConsolidationSig } = require('./buch-signatur');
const { loadAndValidateCheckpoint, restorePhase1FromCheckpoint } = require('./checkpoint');
const { remapSzenen, remapAssignments } = require('./remap');
const { saveSzenenAndEvents, planSzenenMatch, resolveSzenenForSave } = require('./szenen-save');
const { matchHintFor, isJudgeEnabled } = require('./entity-reconcile');
const { trenneNamensvettern } = require('./namensvettern');
const {
  runPhase1, runPhase2, runPhase3, runPhase3Songs, runPhase3b,
  buildPrelimFigurenKompakt, runPhase3OrteCall,
  runZeitstrahlPhase, runCoverageAudit,
} = require('./phases');
const { startLauf, setSpelling, failLauf } = require('./lauf-start');
const { finishLauf, katalogBereiche, offenAusserhalb } = require('./lauf-abschluss');
const { offenePruefungen } = require('./pruef-jobs');
const { resolveRemapNames, resolveRemapOrtNames } = require('./namen-rescue');
const { loadOrteFromDb, countSongsInDb, countSzenenInDb } = require('./scope');
const { normalizeKomplettScope, isFullKomplettScope, skippedKomplettSteps, KOMPLETT_STEPS, PHASE_END } = require('../../../lib/komplett-scope');
const { COST_LABEL, relabel } = require('./cost-labels');
const { persistWorldFacts } = require('./world-facts-save');
const { MIN_PAGE_CHARS, snapshotTextState, persistTextState } = require('./textstand');
const { consolidationFlags } = require('./signatures');
const {
  buildExtractTier, resolveExtractLimits, resolveExtractFlags, extractCacheVersions,
} = require('./extract-plan');
const { loadKatalogAnker, loadSzenenAnker, sanitizeAnker } = require('./katalog-anker');

/** Abschnitte laden, Buchtext aufbereiten und gruppieren. null = das Buch hat keinen Text. */
async function _ladeBuch({ jobId, bookId, bookIdInt, email, lauf, scope, isCloudModel, extractSinglePassLimit }) {
  const { log, signal } = lauf;
  updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 0, komplettScope: scope });
  const { chMap, chNameToId, pages } = await loadOrderedBookContents(bookId)
    .catch(e => { throw contentHttpError(e); });
  if (!pages.length) return null;

  const pageContents = await loadPageContents(pages, chMap, MIN_PAGE_CHARS, (i, total) => {
    updateJob(jobId, {
      progress: Math.round((i / total) * PHASE_END.loadPages),
      statusText: 'job.phase.readingPages',
      statusParams: { from: i + 1, to: Math.min(i + BATCH_SIZE, total), total },
    });
  }, signal, komplettTextOpts(bookId, email));
  // Vor prepareBookText (bereinigt den Text in place): ./textstand.js.
  const textState = snapshotTextState(pageContents);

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
  setSpelling(lauf, bookIdInt, email, fullBookText);
  // Single/Multi-Pass-Signal für die Frontend-Phasenanzeige: Im Single-Pass wird
  // Phase 3b übersprungen, die UI blendet den entsprechenden Eintrag aus. Kennzahl ist die
  // EXTRAKTIONS-Schwelle (sie bestimmt chapterFiguren.length > 1 → ob P2/P3/P3b laufen),
  // nicht die Kontinuitäts-Schwelle.
  const passMode = totalChars <= extractSinglePassLimit ? 'single' : 'multi';
  updateJob(jobId, { passMode });
  return { textState, idMaps, pageContents, totalChars, groupOrder, groups, fullBookText };
}

/** Cache-Versionen, Katalog-Anker und Grenzen: der `ctx`, den jede Phase bekommt. */
function _baueKontext({ jobId, bookIdInt, bookName, email, lauf, scope, isCloudModel, tiers, limits, prompts, sys, buch }) {
  const { log, provider: effectiveProvider, call, tok } = lauf;
  const { extractTier, gapTier, coverageTier } = tiers;
  const { singlePassLimit, inputBudget, perChunkLimit, extractCapChars, extractSinglePassLimit } = limits;
  const { textState, idMaps, pageContents, totalChars, groupOrder, groups, fullBookText } = buch;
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
  // Ausgefallene Schritte, die ein weiterer Lauf nachholen kann (ausfall.js#warnDegraded).
  const katalogOffen = new Set();
  // Katalog-Anker (./katalog-anker.js): ab dem zweiten Lauf sieht die Extraktion den
  // Bestand mit stabilen IDs und ordnet selbst zu. Erster Lauf: null.
  const katalogAnker = loadKatalogAnker(bookIdInt, email);
  if (katalogAnker) {
    const { imPrompt, figIds, ortIds } = katalogAnker;
    log.info(`Katalog-Anker: ${imPrompt.figuren} von ${figIds.size} Figuren, ${imPrompt.orte} von ${ortIds.size} Orten im Prompt.`);
  }
  // Lokale Modelle bekommen keine Szenen-Liste (prompts/…/messages.js#buildSzenenBestandBlock).
  const szenenAnker = isCloudModel ? loadSzenenAnker(bookIdInt, email) : null;
  if (szenenAnker) log.info(`Katalog-Anker: ${szenenAnker.szenen.length} aktive Szenen, je Call jene seiner Abschnitte.`);
  return {
    katalogAnker, katalogBlock: katalogAnker?.block || null, szenenAnker, scope, textState,
    jobId, bookIdInt, bookName, email, call, tok, log,
    effectiveProvider, singlePassLimit, inputBudget, extractSinglePassLimit, perChunkLimit,
    cacheVersion, chunkCacheVersion, bookPagesSig, prompts, sys,
    idMaps, pageContents, groups, groupOrder, totalChars, fullBookText, warnings, katalogOffen, completenessPasses,
    extractTier, gapTier, coverageTier,
    sceneBackfillEnabled, sceneBackfillMinChars, figureBatchSize,
    // Ergebnis von Phase 1, angehängt sobald sie durch ist (_extrahiere).
    ausfall: KEIN_AUSFALL,
  };
}

/** Phase 1, frisch oder aus dem Checkpoint, mit bereinigten Katalog-Ankern. */
async function _extrahiere(ctx, cp, spelling) {
  const { jobId, bookIdInt, email, tok, log, bookPagesSig, katalogAnker, szenenAnker } = ctx;
  // Checkpoint nur resumen, wenn Seitenstand + Modell/Prompt-Version unverändert.
  // Sonst liefert restorePhase1FromCheckpoint stale Extraktion (Edit nach Crash,
  // PROMPTS_VERSION-Bump) – der chapter_extract_cache wäre hier sig-invalidiert,
  // der Checkpoint umging das bisher komplett.
  const cpUsable = cp?.phase === 'p1_full_done' && cp.bookPagesSig === bookPagesSig;
  if (cp && !cpUsable) {
    log.info('Checkpoint verworfen (Seiten oder Modell/Prompt-Version geändert) – Phase 1 neu.');
    deleteCheckpoint('komplett-analyse', bookIdInt, email);
  }
  // Einen Checkpoint gibt es nur nach einer vollständigen Phase 1.
  const { chapters: p1, ausfall } = cpUsable
    ? { chapters: restorePhase1FromCheckpoint(cp, tok, log, jobId), ausfall: KEIN_AUSFALL }
    : await runPhase1(ctx);
  ctx.ausfall = ausfall;
  const { chapterFiguren, chapterOrte, chapterSongs, chapterFakten, chapterSzenen, chapterAssignments } = p1;
  // Cache-HITs und Checkpoint stammen evtl. aus einem Lauf vor der Umschreibung.
  if (spelling.swiss) swissSpellingDeep(p1);
  // Erfundene Katalog-Anker vor jedem Dedup entfernen (./katalog-anker.js#sanitizeAnker).
  {
    let fig = 0, ort = 0, sz = 0;
    for (const c of chapterFiguren || []) fig += sanitizeAnker(c.figuren, { prefix: 'K', validIds: katalogAnker?.figIds });
    for (const c of chapterOrte || []) ort += sanitizeAnker(c.orte, { prefix: 'O', validIds: katalogAnker?.ortIds });
    for (const c of chapterSzenen || []) sz += sanitizeAnker(c.szenen, { prefix: 'S', validIds: szenenAnker?.ids });
    if (fig || ort || sz) log.info(`Katalog-Anker verworfen (unbekannte ID): ${fig} Figuren, ${ort} Orte, ${sz} Szenen.`);
  }
  return p1;
}

/** Hat sich seit der letzten vollständigen Konsolidierung etwas geändert? */
function _konsolidierungsStand(ctx, p1) {
  const { bookIdInt, email, effectiveProvider, sys, prompts, cacheVersion } = ctx;
  // ── F5: Konsolidierungs-Checkpoint (Short-Circuit von P2–P6) ─────────────
  // Der Delta-Cache macht Phase 1 bei unverändertem Seitenstand billig (Cache-HITs). Sind der
  // assemblierte Phase-1-Katalog und die konsolidierungs-relevanten Parameter unverändert, ist
  // der DB-Katalog bereits korrekt → P2–P6 überspringen. Reines Short-Circuit, kein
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
  return {
    sig: consolidationSig, marker: consolMarker, figuresPresent,
    unveraendert: !!consolMarker && consolMarker.sig === consolidationSig && figuresPresent > 0,
  };
}

/** Abschluss, wenn der Katalog schon zur Extraktion passt: nur Textstand und Zeitstrahl. */
async function _schliesseUnveraendertAb(ctx, lauf, { marker: consolMarker, figuresPresent }) {
  const { jobId, bookIdInt, bookName, email, log, scope, warnings } = ctx;
  log.info('Konsolidierungs-Checkpoint HIT – Katalog unverändert, P2–P6 übersprungen.');
  deleteCheckpoint('komplett-analyse', bookIdInt, email);
  persistTextState(ctx);
  // Der Zeitstrahl hat einen eigenen Stand: roh gespeichert oder seither geänderte Ereignisse.
  if (scope.ereignisse && timelineDue(bookIdInt, email)) await runZeitstrahlPhase(ctx);
  updateJob(jobId, { progress: 100, statusText: 'job.phase.consolidationCached' });
  await finishLauf(lauf, {
    jobId, bookId: bookIdInt, bookName, email, warnings,
    scope: offenePruefungen(scope, {
      bookId: bookIdInt, userEmail: email, katalogStand: checkpointTime(CONSOLIDATION_CP_TYPE, bookIdInt, email),
    }),
    result: {
      figCount:    consolMarker.figCount ?? figuresPresent,
      orteCount:   consolMarker.orteCount ?? 0,
      songsCount:  consolMarker.songsCount ?? 0,
      szenenCount: consolMarker.szenenCount ?? 0,
      consolidationSkipped: true,
    },
    stand: { bereiche: katalogBereiche(scope, ctx.ausfall, warnings), ohneKi: true },
    summary: `SKIP(P2–P6) fig=${consolMarker.figCount ?? figuresPresent}`,
  });
}

/** Phase 2 + 3: Figuren und Schauplätze konsolidieren und speichern, samt Namens-Karten. */
async function _figurenUndOrte(ctx, p1) {
  const { jobId, bookIdInt, email, log, scope, effectiveProvider } = ctx;
  // Vor P2 und P3: beide lesen die Figurennamen aus p1.
  await trenneNamensvettern(ctx, p1);
  const { chapterFiguren, chapterOrte, chapterSzenen, chapterAssignments } = p1;
  // ── Phase 2 + 3: Figuren + Orte konsolidieren ────────────────────────────
  // Multi-Pass: P2 (Figuren-AI) und P3 (Orte-AI) sind unabhängig und werden parallel
  // gefahren. P3 nutzt prelim figurenKompakt (Pre-P2-Merge) im Prompt; nach P2-Merge
  // werden die Orte-figuren_namen via figNamen auf die finalen kanonischen fig_ids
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
  let figuren, figNamen, figurenKompakt, isSinglePass;
  let orte, ortNamen;
  if (isMultiPassParallel) {
    const prelimFigKompakt = buildPrelimFigurenKompakt(chapterFiguren);
    const [p2Result, orteRaw] = await Promise.all([
      runPhase2(ctx, chapterFiguren, chapterAssignments, chapterSzenen),
      runPhase3OrteCall(ctx, chapterOrte, prelimFigKompakt),
    ]);
    ({ figuren, figNamen, figurenKompakt, isSinglePass } = p2Result);
    ({ orte, ortNamen } =
      await runPhase3(ctx, chapterOrte, figurenKompakt, isSinglePass, figNamen, { prefetchedOrteRaw: orteRaw }));
  } else {
    ({ figuren, figNamen, figurenKompakt, isSinglePass } =
      await runPhase2(ctx, chapterFiguren, chapterAssignments, chapterSzenen));
    if (scope.orte) {
      ({ orte, ortNamen } =
        await runPhase3(ctx, chapterOrte, figurenKompakt, isSinglePass, figNamen));
    } else {
      ({ orte, ortNamen } = loadOrteFromDb(bookIdInt, email));
      log.info(`Orte auf Wunsch übersprungen – ${orte.length} Schauplätze aus dem Katalog übernommen.`);
      updateJob(jobId, { progress: PHASE_END.orteConsolidate });
    }
  }
  return { figuren, figNamen, figurenKompakt, isSinglePass, orte, ortNamen };
}

/** Phase 3 Songs. Gibt die Zahl der Songs im Katalog zurück. */
async function _songs(ctx, { chapterSongs }, { figurenKompakt, isSinglePass, figNamen }) {
  const { jobId, bookIdInt, email, log, scope } = ctx;
  // ── Phase 3 Songs: Musikbibliothek konsolidieren ─────────────────────────
  if (scope.songs) {
    const r = await runPhase3Songs(ctx, chapterSongs || [], figurenKompakt, isSinglePass, figNamen);
    return r.songsCount ?? r.songs.length;
  }
  const songsCount = countSongsInDb(bookIdInt, email);
  log.info(`Songs auf Wunsch übersprungen – bestehende Musikbibliothek (${songsCount}) bleibt.`);
  updateJob(jobId, { progress: PHASE_END.songsConsolidate });
  return songsCount;
}

/** Phase 5: Szenen und Lebensereignisse speichern, danach Suchindex und Kapitel-Auftritte.
 *  Gibt die Zahl der Szenen zurück. */
async function _szenenUndEreignisse(ctx, { chapterSzenen, chapterAssignments }, katalog) {
  const { jobId, bookIdInt, email, log, scope, idMaps, szenenAnker } = ctx;
  const { figuren, figNamen, orte, ortNamen } = katalog;
  // ── Phase 5: Szenen und Ereignisse remappen ──────────────────────────────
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
    // dem Katalog zuordnen (ergänzt figNamen/ortNamen), BEVOR
    // remapSzenen/remapAssignments sie droppen. Die beiden Calls sind unabhängig → parallel.
    // Non-fatal (AbortError propagiert); no-op wenn alle Namen bereits auflösbar sind.
    await Promise.all([
      resolveRemapNames(ctx, { chapterSzenen, chapterAssignments, figuren, figNamen }),
      writeSzenen
        ? resolveRemapOrtNames(ctx, { chapterSzenen, orte, ortNamen })
        : 0,
    ]);
    const szenen = writeSzenen
      ? remapSzenen(chapterSzenen, { figNamen, ortNamen }, idMaps, log)
      : [];
    const assignments = writeEvents
      ? remapAssignments(chapterAssignments, figNamen, idMaps, log)
      : [];
    updateJob(jobId, { progress: 76, statusText: 'job.phase.savingScenes' });
    // Szenen: auflösen + Within-Run-Dedup EINMAL, damit Judge und Speichern auf
    // derselben Liste arbeiten (die Plan-Indizes zeigen sonst ins Leere). Danach die
    // Zuordnung zum Bestand: Anker der Extraktion, für den Rest das Urteil.
    const szenenResolved = resolveSzenenForSave(szenen, idMaps);
    const matchHint = writeSzenen ? await matchHintFor(ctx, 'szene', {
      incoming: szenenResolved.szenen, validIds: szenenAnker?.ids,
      plan: (hint) => planSzenenMatch(bookIdInt, email, szenenResolved.szenen, locIdToDbId, hint),
    }) : null;
    szenenResult = saveSzenenAndEvents(bookIdInt, email, szenen, assignments, locIdToDbId, idMaps, log, jobId,
      { resolved: szenenResolved, matchHint,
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
  // Suchindex: Figuren und Schauplätze hat dieser Lauf in jedem Umfang neu geschrieben.
  await searchIndex.refreshKindsForBook(bookIdInt, ['figure', 'location', ...(writeSzenen ? ['scene'] : [])]);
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
  return szenenResult.szenenCount;
}

/** Stichprobe nach übersehenen Figuren und Orten; null = nicht gelaufen. */
async function _coverage(ctx, { figuren, isSinglePass }, { isCloudModel, pt }) {
  const { bookIdInt, email, log, scope, warnings } = ctx;
  // ── Coverage-Self-Audit (F2, non-critical, nur Claude): Extraktions-Recall messbar machen ──
  if (!isCloudModel || !scope.coverage) return null;
  const orteNamen = db.prepare(
    'SELECT name FROM locations WHERE book_id = ? AND user_email IS ? AND stale = 0 ORDER BY sort_order'
  ).all(bookIdInt, email).map(o => o.name);
  const coverage = await runNonCritical('Coverage-Self-Audit',
    () => runCoverageAudit(ctx, figuren.map(f => f.name), orteNamen, { singlePass: isSinglePass }), log);
  if (coverage && coverage.score != null) {
    const minScore = Number(appSettings.get('ai.komplett.coverage_min_score')) || 0.8;
    if (coverage.score < minScore) warnings.push({ key: 'job.warn.coverageLow', params: { score: coverage.score } });
  }
  pt.mark('Coverage-Audit');
  return coverage;
}

/** Checkpoints am Ende: Phase 1 verwerfen, Konsolidierung und Textstand festhalten. */
function _merkeStand(ctx, sig, { figuren, orte }, { catalogScopeFull, songsCount, szenenCount }) {
  const { bookIdInt, email, log, scope, katalogOffen } = ctx;
  deleteCheckpoint('komplett-analyse', bookIdInt, email);
  // F5: Konsolidierungs-Checkpoint schreiben — ein unveränderter Folgelauf überspringt
  // P2–P6. Byte-identische Extraktion → identische Sig → HIT; jede Änderung verschiebt die Sig.
  //
  // NICHT, wenn ein Katalog-Schritt abgewählt war: der Marker behauptet „P2–P6 sind für
  // diesen Stand erledigt". Sonst bliebe der nächste Voll-Lauf am Short-Circuit hängen und
  // holte die abgewählten Schritte nie nach. Ein älterer Marker fällt mit: er passte wieder,
  // sobald der Text zurückgedreht ist, obwohl dieser Lauf den Katalog seither umgeschrieben
  // hat. Die Prüf-Schritte zählen hier nicht — sie laufen als eigene Jobs.
  // Ein ausgefallener Schritt speichert den Marker ohne Sig: er trifft nie, der nächste
  // Lauf holt den Schritt nach, und die Indikation im Dialog kennt den Grund. Das gilt auch
  // für einen Teil-Lauf, samt den offenen Schritten früherer Läufe, die er nicht nachgeholt
  // hat; `teil` hält ihn aus der Vergleichsbasis (db/komplett-page-state.js).
  if (!catalogScopeFull) {
    const offen = [...new Set([...offenAusserhalb(openCatalogSteps(bookIdInt, email), scope), ...katalogOffen])];
    if (offen.length) saveCheckpoint(CONSOLIDATION_CP_TYPE, bookIdInt, email, { sig: null, offen, teil: true });
    else deleteCheckpoint(CONSOLIDATION_CP_TYPE, bookIdInt, email);
    log.info(`Konsolidierungs-Checkpoint verworfen – Teil-Lauf (abgewählte Katalog-Schritte sind nicht gelaufen)${offen.length ? `; offen bleibt: ${offen.join(', ')}` : ''}.`);
  } else {
    const offen = [...katalogOffen];
    if (offen.length) log.warn(`Konsolidierungs-Checkpoint bleibt offen – der nächste Lauf holt nach: ${offen.join(', ')}.`);
    saveCheckpoint(CONSOLIDATION_CP_TYPE, bookIdInt, email, {
      sig: offen.length ? null : sig, ...(offen.length ? { offen } : {}),
      figCount: figuren.length, orteCount: orte.length,
      songsCount, szenenCount,
    });
    persistTextState(ctx);
  }
}

// ── Job: Komplettanalyse ─────────────────────────────────────────────────────
// Pipeline (token-optimiert):
//   P1 (Vollextraktion: Figuren+Orte+Fakten+Szenen+Events, parallel/Kapitel, SYSTEM_KOMPLETT_EXTRAKTION)
//      → Schema im System-Prompt gecacht; Szenen/Events mit Klarnamen (kein ID-Lookup nötig)
//   P2/P3 (Claude Multi-Pass parallel, sonst sequentiell):
//      P2 (Figuren konsolidieren + Soziogramm) → figNamen aufbauen
//      P3 (Orte konsolidieren, prelim figurenKompakt im Prompt, figuren_namen→fig_id post-hoc) → ortNamen
//   P3b (Kapitelübergreifende Beziehungen, nur Multi-Pass, non-critical)
//   P5 Szenen und Ereignisse remappen und speichern
//   P6 Zeitstrahl
//   danach als eigene Jobs: Kontinuität, Erzählprofil und weitere Prüfungen (./pruef-jobs.js)
// opts.scope: Lauf-Umfang (Teil-Lauf) — welche Schritte dieser Lauf neu berechnet.
// Katalog + Normalisierung: lib/komplett-scope.js. Fehlt er, läuft alles.
// ACHTUNG Positions-Reihenfolge: `provider` steht in Slot 6 —
// opts MUSS dahinter stehen, sonst landet das Options-Objekt im Provider-Slot.
async function runKomplettAnalyseJob(jobId, bookId, bookName, userEmail, provider = undefined, opts = {}) {
  // Lauf-Umfang: normalisiert, damit ein Aufrufer ohne `scope` (Tests)
  // unverändert den vollständigen Lauf bekommt.
  const scope = normalizeKomplettScope(opts.scope);
  const fullScope = isFullKomplettScope(scope);
  // Nur die Katalog-Schritte entscheiden über den Konsolidierungs-Checkpoint (F5).
  const catalogScopeFull = KOMPLETT_STEPS.filter(st => st.group === 'katalog').every(st => scope[st.key] === true);
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const lauf = startLauf({ jobId, userEmail, provider, name: 'Komplettanalyse' });
  const { log, pt, provider: effectiveProvider, spelling } = lauf;
  // Strategie-Entscheidungen dieser Pipeline haengen an der KLASSE, nicht am Namen
  // (SSoT: lib/ai/config.js#providerClass) — ein gehostetes Frontier-Modell ueber
  // openai-compat kann dasselbe wie Claude. Am Namen bleibt nur, was eine
  // Anthropic-API-Faehigkeit braucht (Tiered Routing, Prompt-Cache-Warmup,
  // phase1_concurrency, web_search-Faktencheck). Details: docs/ai-providers.md.
  const isCloudModel = providerClass(effectiveProvider) === 'cloud';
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
  // Grenzen (gegen das Output-Cap der Pipeline) und Extraktions-Schwelle: ./extract-plan.js.
  const limits = resolveExtractLimits(effectiveProvider);
  const prompts = await getPrompts(userEmail);
  const sys = await getBookPrompts(bookId, email);

  try {
    const skippedSteps = skippedKomplettSteps(scope);
    if (skippedSteps.length) log.info(`Teil-Lauf – abgewählte Schritte: ${skippedSteps.join(', ')}.`);
    const cp = loadAndValidateCheckpoint(bookIdInt, email, log, jobId);

    const buch = await _ladeBuch({ jobId, bookId, bookIdInt, email, lauf, scope, isCloudModel, extractSinglePassLimit: limits.extractSinglePassLimit });
    if (!buch) { completeJob(jobId, { empty: true }); return; }
    const ctx = _baueKontext({
      jobId, bookIdInt, bookName, email, lauf, scope, isCloudModel, limits, prompts, sys, buch,
      tiers: { extractTier, gapTier, coverageTier },
    });
    const { warnings } = ctx;
    pt.mark('Laden');

    const p1 = await _extrahiere(ctx, cp, spelling);
    pt.mark('P1 Extraktion');

    const stand = _konsolidierungsStand(ctx, p1);
    if (stand.unveraendert) { await _schliesseUnveraendertAb(ctx, lauf, stand); return; }

    // Welt-Fakten persistieren (Full-Replace) — abfragbar im Buch-Chat via list_world_facts.
    await persistWorldFacts(ctx, p1.chapterFakten, ctx.idMaps.chNameToId);

    const katalog = await _figurenUndOrte(ctx, p1);
    const { figuren, orte } = katalog;
    pt.mark('P2+P3 Konsolidierung');

    const songsCount = await _songs(ctx, p1, katalog);
    // ── Phase 3b: Kapitelübergreifende Beziehungen (non-critical, nur Multi-Pass) ──
    if (scope.beziehungen && p1.chapterFiguren.length > 1 && figuren.length >= 2) {
      await runNonCritical('Phase 3b kapitelübergreifende Beziehungen',
        () => runPhase3b(ctx, figuren), log,
        { onFail: () => warnDegraded(ctx, 'job.warn.crossChapterFailed') });
    }
    pt.mark('Songs+P3b');

    const szenenCount = await _szenenUndEreignisse(ctx, p1, katalog);
    pt.mark('P5 Szenen');

    // Zeitstrahl (P6) — die Phase kapselt ihre Fehler selbst. Die Kontinuitätsprüfung
    // (P8 samt Verify und Attribut-Detektor) und das Erzählprofil gehören NICHT mehr in
    // diesen Job: sie laufen als eigene Prüf-Jobs nach dem Katalog (./pruef-jobs.js).
    await runZeitstrahlPhase(ctx, { skip: !scope.ereignisse });
    pt.mark('P6 Zeitstrahl');

    const coverage = await _coverage(ctx, katalog, { isCloudModel, pt });
    _merkeStand(ctx, stand.sig, katalog, { catalogScopeFull, songsCount, szenenCount });
    // Der Coverage-Score steht neben den Kosten: er zeigt, ob eine Einsparung Recall gekostet hat.
    await finishLauf(lauf, {
      jobId, bookId: bookIdInt, bookName, email, scope, warnings,
      result: {
        figCount: figuren.length, orteCount: orte.length, songsCount, szenenCount,
        ...(fullScope ? {} : { skippedSteps }),
        ...(coverage ? { coverage } : {}),
      },
      stand: { bereiche: katalogBereiche(scope, ctx.ausfall, warnings), delta: false },
      summary: `fig=${figuren.length} orte=${orte.length} songs=${songsCount} szenen=${szenenCount}${coverage?.score != null ? ` cov=${coverage.score}` : ''}`,
    });
  } catch (e) { failLauf(jobId, log, e); }
}

module.exports = { runKomplettAnalyseJob };
