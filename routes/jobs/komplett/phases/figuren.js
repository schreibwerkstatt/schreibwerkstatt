'use strict';
// Phase 2: Figuren konsolidieren + Soziogramm + Name→ID-Lookup.
const { saveFigurenToDb, updateFigurenSoziogramm } = require('../../../../db/schema');
const { planFigurenMatch, countActiveFigures, listFigureAliasesByFigure } = require('../../../../db/figures');
const { judgeEntityPairs } = require('../entity-reconcile');
const { recomputeBookFigureMentions } = require('../../../../lib/page-index');
const { i18nError, i18nErrText, updateJob } = require('../../shared');
const { buildFigNameLookup, consolidationFitsCap, skippedChapterIds } = require('../utils');
const {
  preMergeChapterFiguren, applySozialschichtModeVote, mergeDuplicateFiguren,
  validateBeziehungenDescriptions, backfillFiguren, dropPseudoFiguren, ensureUniqueFigIds, applyAliasClusters,
  annotateBeziehungenNames, rebindBeziehungenByName, dropCopiedRelations, preferBeziehungNames, verifySchluesselzitate,
} = require('../figuren-merge');
const { komplettMaxTokens } = require('./tokens');
const { runKonsolBatched, restoreOmittedFiguren, sampleNames, KONSOL_SINGLE_RESERVE } = require('./figuren-konsol');
const { providerClass, getContextConfigFor } = require('../../../../lib/ai');
const { COST_LABEL, costTier } = require('../cost-labels');
const { ankerHints, mergeHints } = require('../katalog-anker');
const { figureHintKey } = require('../../../../lib/entity-match');
const { PHASE_END } = require('../../../../lib/komplett-scope');
const { relationTypes } = require('../../../../lib/esm-bridge');

// Riegel gegen einen kollabierten Figuren-Katalog. Der Reconcile mustert jede nicht
// wiedergefundene Bestandsfigur aus (`onMissing: 'stale'`) — liefert die
// Konsolidierung bei einem gewachsenen Katalog (fast) nichts (leeres `figuren: []`,
// ein Modell, das nur die Hauptfiguren nennt), würde ein einziger Lauf den ganzen
// Katalog als «nicht mehr im Text» markieren und alle KI-Kontexte leeren. Ab
// KOLLAPS_MIN_BESTAND aktiven Figuren muss der Lauf mindestens KOLLAPS_MIN_ANTEIL
// davon (nach Merge + Nachtrag aus Szenen/Ereignissen) wiederbringen, sonst bricht
// der Job ab, bevor etwas geschrieben ist. Ein Buch, das wirklich so stark
// geschrumpft ist, räumt der Autor in der Danger-Zone auf (verwaiste löschen).
// Abbruch statt «Bestand bleibt» wie bei Orten/Songs (phases/orte.js): die Figuren-IDs
// dieses Laufs tragen alles danach — Szenen, Beziehungen, Ereignisse, Zeitstrahl. Liefe
// der Job mit dem alten Bestand weiter, hingen diese Schritte an Figuren, die der Lauf
// gar nicht kennt. Orte und Songs sind Blätter: ihr Bestand kann stehen bleiben.
const KOLLAPS_MIN_BESTAND = 5;
const KOLLAPS_MIN_ANTEIL = 0.3;
function assertFigurenNichtKollabiert(aktiv, neu) {
  if (aktiv >= KOLLAPS_MIN_BESTAND && neu < Math.ceil(aktiv * KOLLAPS_MIN_ANTEIL)) {
    throw i18nError('job.error.figurenKollaps', { neu, aktiv });
  }
}

/** Phase 2: Figuren konsolidieren + Soziogramm + Name→ID Lookup.
 *  Single-Pass-Optimierung: Wenn Phase 1 im Single-Pass-Modus lief (ein „Kapitel"
 *  namens Gesamtbuch), sind die Figuren bereits holistisch extrahiert – eine
 *  weitere KI-Konsolidierung fügt nichts hinzu und kostet ~8K Tokens extra.
 *  Stattdessen übernehmen wir die P1-Figuren direkt (IDs werden normalisiert). */
async function runPhase2(ctx, chapterFiguren, chapterAssignments, chapterSzenen) {
  const { jobId, bookIdInt, bookName, email, call, tok, log, prompts, sys, idMaps, effectiveProvider } = ctx;

  const isSinglePass = chapterFiguren.length === 1 && chapterFiguren[0].kapitel === 'Gesamtbuch';
  let figuren;
  // Alias-Cluster (F3, nur Multi-Pass): alias→kanonisch-Map hält Szenen/Events, die einen
  // Alias-Namen tragen, im Remap auflösbar. null = kein Aliasing gelaufen.
  let aliasMap = null;

  if (isSinglePass) {
    updateJob(jobId, { progress: PHASE_END.extract, statusText: 'job.phase.consolidatingFiguren' });
    const raw = chapterFiguren[0].figuren || [];
    figuren = raw.map((f, i) => ({ ...f, id: f.id || ('fig_' + (i + 1)) }));
    log.info(`Phase 2 übersprungen (Single-Pass, ${figuren.length} Figuren aus P1 übernommen) – spart einen KI-Call.`);
    updateJob(jobId, { progress: providerClass(effectiveProvider) === 'cloud' ? 40 : PHASE_END.figurenConsolidate });
  } else {
    updateJob(jobId, { progress: PHASE_END.extract, statusText: 'job.phase.consolidatingFiguren' });
    // Beziehungs-Ziele mit dem Namen anreichern, BEVOR irgendetwas gemergt wird: `figur_id`
    // ist chunk-lokal, und jeder Weg, der die Figuren danach neu durchnummeriert (Fallback
    // unten), verlöre sonst die Zuordnung an eine fremde Figur. Nutzt zugleich dem Prompt,
    // der chunk-fremde Ziele dann mit Namen statt mit einer rohen id zeigt. Begründung
    // ausführlich an der Funktion.
    const annotated = annotateBeziehungenNames(chapterFiguren);
    if (annotated > 0) log.info(`${annotated} Beziehungs-Ziele mit Namen angereichert (chunk-lokale fig_ids).`);
    // Welle 3 · Rollierender Dedup: Duplikate regelbasiert VOR dem KI-Call entfernen.
    // Spart Eingabetokens und verhindert, dass Phase 2 aus Bequemlichkeit doppelte Figuren durchlässt.
    const { chapterFiguren: preMerged, dupesRemoved } = preMergeChapterFiguren(chapterFiguren);
    if (dupesRemoved > 0) log.info(`Rollierender Pre-Merge – ${dupesRemoved} Figuren-Duplikate regelbasiert zusammengeführt.`);

    // ── Alias-Cluster (F3, nur Cloud-Klasse): Namensvarianten derselben Figur (Epitheta/Spitznamen/
    // Umbenennungen) VOR der Konsolidierung auf einen kanonischen Namen vereinheitlichen, damit
    // die Konsolidierung sie zusammenführt statt als Dubletten zu behalten. Smart-Tier (das
    // job-weite Komplett-Modell, kein extractTier-Override). Non-critical: bei Fehler bleibt
    // die Konsolidierung wie bisher. Nur sinnvoll ab genügend Kandidaten. */
    if (providerClass(effectiveProvider) === 'cloud') {
      const candidates = preMerged.flatMap(cf => (cf.figuren || []).map(f => ({
        name: f.name,
        beschreibung: (f.beschreibung || '').slice(0, 160),
        kapitel: cf.kapitel,
      }))).filter(c => c.name);
      if (candidates.length >= 3) {
        try {
          updateJob(jobId, { statusText: 'job.phase.aliasCluster' });
          const aliasRes = await call(jobId, tok,
            prompts.buildAliasClusterPrompt(bookName, candidates),
            sys.SYSTEM_FIGUREN_BLOCKS, 30, 30, undefined, 0.2, komplettMaxTokens(effectiveProvider), prompts.SCHEMA_FIGUREN_ALIAS_CLUSTER,
            costTier(COST_LABEL.figuren),
          );
          // Pflichtfeld: ohne `cluster`-Array hat das Modell nicht wie verlangt geantwortet
          // → Degradierung melden statt still «keine Aliasse» anzunehmen.
          if (!Array.isArray(aliasRes?.cluster)) throw i18nError('job.error.aliasClusterMissing');
          const { renamed, aliasMap: am } = applyAliasClusters(preMerged, aliasRes.cluster, log);
          if (renamed > 0) aliasMap = am;
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          log.warn(`Alias-Cluster übersprungen (${i18nErrText(e)}) – Konsolidierung unverändert.`);
          ctx.warnings?.push({ key: 'job.warn.aliasClusterDegraded' });
        }
      }
    }

    const figProgressEnd = providerClass(effectiveProvider) === 'cloud' ? 40 : 43;
    // Regelbasierter Ersatz für die KI-Konsolidierung. Zwei Aufrufer: der Preflight
    // (Output passt nicht ins Cap) und der Catch (Call gescheitert) — beide landen beim
    // selben Ergebnis, siehe Begründungen dort.
    const fallbackFiguren = () => {
      const list = preMerged.flatMap(c => c.figuren || []).map((f, i) => ({ ...f, id: 'fig_' + (i + 1) }));
      // Genau hier wird global neu nummeriert — also genau hier die Beziehungs-Ziele über die
      // zuvor angereicherten Namen neu binden. Ohne das zeigt jede chunk-lokale `figur_id` auf
      // die Figur, die zufällig denselben Index im globalen Array hat.
      rebindBeziehungenByName(list, log);
      return list;
    };
    const cap = komplettMaxTokens(effectiveProvider);
    const cpt = getContextConfigFor(effectiveProvider).charsPerToken;
    const isCloud = providerClass(effectiveProvider) === 'cloud';
    const konsolPrompt = prompts.buildFiguresBasisConsolidationPrompt(bookName, preMerged, sys.BUCH_KONTEXT || '');
    // Preflight: würde die Antwort das Cap sprengen, ist die Truncation sicher. Cloud-Klasse
    // denkt adaptiv, und das Reasoning zählt gegen dasselbe Cap — dort darf das JSON nur die
    // Hälfte belegen, sonst geht's in Teilen (./figuren-konsol.js). Lokal direkt in den
    // regelbasierten Fallback, statt den Cap erst leerzuschreiben (lokal zweistellige
    // Minuten für ein Ergebnis, das verworfen wird).
    const fit = consolidationFitsCap({
      promptText: konsolPrompt, dataText: JSON.stringify(preMerged.flatMap(c => c.figuren || [])),
      charsPerToken: cpt, cap, reserve: isCloud ? KONSOL_SINGLE_RESERVE : 0.9,
    });
    const degrade = (reason) => {
      const fallback = fallbackFiguren();
      log.warn(`Phase-2-Figuren-Konsolidierung übersprungen (${reason}) – Fallback auf ${fallback.length} pre-gemergte Figuren.`);
      ctx.warnings?.push({ key: 'job.warn.figurenKonsolidierungDegraded' });
      updateJob(jobId, { progress: figProgressEnd });
      return { figuren: fallback };
    };
    // Teil-Konsolidierung; scheitert sie ganz, bleibt der regelbasierte Fallback.
    const batched = async (why) => {
      log.info(`Phase-2-Figuren-Konsolidierung geteilt – ${why}.`);
      try {
        const res = await runKonsolBatched(ctx, preMerged, { cap, charsPerToken: cpt, fromPct: 30, toPct: figProgressEnd });
        if (res.degraded) ctx.warnings?.push({ key: 'job.warn.figurenKonsolidierungDegraded' });
        return { figuren: res.figuren, batched: true };
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        return degrade(i18nErrText(e));
      }
    };
    let figResult;
    if (!fit.fits && isCloud) {
      figResult = await batched(`erwarteter Output ~${fit.estOut} Tokens über ${Math.round(KONSOL_SINGLE_RESERVE * 100)} % des Caps ${fit.cap}`);
    } else if (!fit.fits) {
      figResult = degrade(`erwarteter Output ~${fit.estOut} Tokens über dem Cap ${fit.cap}, Truncation wäre sicher; `
        + 'Abhilfe: ai.<provider>.komplett.extract_max_tokens erhöhen oder das Buch in mehr Kapitel gliedern');
    } else {
      try {
        figResult = await call(jobId, tok,
          konsolPrompt,
          sys.SYSTEM_FIGUREN_BLOCKS, 30, figProgressEnd, undefined, 0.2, cap, prompts.SCHEMA_FIGUREN_KONSOL,
          costTier(COST_LABEL.figuren),
        );
        if (!Array.isArray(figResult?.figuren)) throw i18nError('job.error.figurenMissing');
        // Weggelassene Eingabefiguren zurückholen, mit frischer id hinter denen des Modells.
        const restored = restoreOmittedFiguren(preMerged, figResult.figuren);
        if (restored.length) {
          let maxIdx = 0;
          for (const f of figResult.figuren) {
            const m = /^fig_(\d+)$/.exec(f?.id || '');
            if (m) maxIdx = Math.max(maxIdx, parseInt(m[1], 10));
          }
          for (const f of figResult.figuren) if (!f.id) f.id = 'fig_' + (++maxIdx);
          log.info(`Phase-2-Figuren-Konsolidierung: ${restored.length} von der KI weggelassene Figur(en) aus der Eingabe übernommen: ${sampleNames(restored)}.`);
        }
        // Die ids bleiben die des Modells; nur Kanten, deren figur_id nicht zum
        // geschriebenen Zielnamen passt, werden über den Namen gebunden.
        preferBeziehungNames(figResult.figuren, log);
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        // Truncation trotz Preflight (das Reasoning lässt sich nicht vorab schätzen): in
        // Teilen nochmals, statt die ganze Zusammenführung zu verlieren.
        if (isCloud && e.message === 'job.error.aiTruncated') figResult = await batched('Einzel-Call truncierte');
        // Sonst (typisch: aiTruncated bei einem kleinen lokalen Modell) nicht den ganzen Job
        // – inkl. mehrstündiger Phase-1-Arbeit – verwerfen, sondern auf die pre-gemergten
        // Figuren zurückfallen. mergeDuplicateFiguren + backfill unten laufen ohnehin noch.
        else figResult = degrade(i18nErrText(e));
      }
    }
    // `f.id ||` erhält die im Fallback und in der Teil-Konsolidierung vergebenen ids (und
    // damit den dort gemachten Rebind); die Einzel-Konsolidierung bringt ihre eigene, in
    // sich konsistente ID-Welt mit; dort bindet nur preferBeziehungNames Kanten nach, deren
    // figur_id dem mitgeschriebenen Zielnamen widerspricht.
    figuren = figResult.figuren.map((f, i) => ({ ...f, id: f.id || ('fig_' + (i + 1)) }));
  }
  const { figuren: mergedFiguren, mergedCount, stage1Saved, stage2Saved, idRemap } = mergeDuplicateFiguren(figuren);
  if (mergedCount > 0) log.info(`${mergedCount} Figuren-Duplikate zusammengeführt (exakt: ${stage1Saved}, Teilname+Indizien bzw. Namensvetter-Rest: ${stage2Saved}).`);
  figuren = mergedFiguren;
  // Beziehungs-Beschreibungs-Rescue ist pure + billig und hilft jedem Provider:
  // auch Claude attribuiert gelegentlich eine Beschreibung der falschen Figur zu.
  const { moved, suspicious } = validateBeziehungenDescriptions(figuren);
  if (moved > 0 || suspicious > 0) log.info(`Beziehungs-Beschreibungen geprüft – ${moved} an die genannte Figur verschoben, ${suspicious} fraglich (unverändert gelassen).`);
  // Kopien an Namensvettern (gleiche Beschreibung, gleicher Typ, zwei Ziele): die
  // Konsolidierung trennt «Herr Koch» in zwei Figuren mit Zusatz, eine Kante trägt noch
  // den Rohnamen. Nach dem Merge, weil erst dann die ids final sind.
  const copiedDropped = dropCopiedRelations(figuren);
  if (copiedDropped > 0) log.info(`${copiedDropped} kopierte Beziehung(en) an Namensvettern entfernt.`);
  // Typ auf genau einen Listenwert: Modelle schreiben das «a|b»-Schema-Beispiel ab oder
  // erfinden Typen («tante»), die der Graph weder färbt noch übersetzt.
  const { normalizeRelationTypes } = await relationTypes();
  const bzTypFixed = figuren.reduce((n, f) => n + normalizeRelationTypes(f.beziehungen), 0);
  if (bzTypFixed > 0) log.info(`${bzTypFixed} Beziehungstypen auf die Typenliste abgebildet.`);
  // Sozialschicht-Mehrheitsvotum nur für lokale Modelle: die Cloud-Klasse läuft durch
  // den holistischen Soziogramm-Refine-Call und braucht das nicht.
  if (effectiveProvider && providerClass(effectiveProvider) !== 'cloud') {
    const schichtChanges = applySozialschichtModeVote(chapterFiguren, figuren);
    if (schichtChanges > 0) log.info(`Sozialschicht per Mehrheitsvotum korrigiert (${schichtChanges} Figuren).`);
  }
  // Schlüsselzitate nur, wenn sie wörtlich im Buch stehen (lib/quote-verify.js).
  const zitateDropped = verifySchluesselzitate(figuren, ctx.fullBookText);
  if (zitateDropped > 0) log.info(`${zitateDropped} Schlüsselzitat(e) verworfen (nicht wörtlich im Text).`);
  const backfilled = backfillFiguren(figuren, chapterSzenen, chapterAssignments, log, { bookText: ctx.fullBookText });
  if (backfilled > 0) log.info(`${backfilled} Figur(en) aus Szenen/Events nachgetragen (Phase-1-Recall-Lücke).`);
  // Nach dem Backfill: der trägt Namen aus Szenen/Events nach und brächte sonst eine
  // «(implizit)»-Figur zurück.
  const pseudo = dropPseudoFiguren(figuren);
  figuren = pseudo.figuren;
  if (pseudo.dropped > 0) log.info(`${pseudo.dropped} Pseudo-Figur(en) verworfen (allgemein/implizit/Metapher).`);
  const reassignedIds = ensureUniqueFigIds(figuren, log);
  if (reassignedIds > 0) log.warn(`${reassignedIds} kollidierende/leere Figuren-IDs neu vergeben (Schutz vor UNIQUE-Verletzung beim Speichern).`);
  // Reconcile statt Full-Replace: bestehende figures.id per Name/Indizien-Match
  // beibehalten, damit FK-Referenzen (Plot-Beats, Recherche, manuell editierte
  // Events …) die Re-Analyse überleben. Verschwundene Figuren werden stale-markiert,
  // nicht gelöscht.
  // Graubereich des Cross-Run-Matchings vom Judge beurteilen lassen, BEVOR gespeichert
  // wird: die Schreibfunktion darf keinen KI-Call machen, und ohne Urteil bliebe eine
  // Namensvariante als zweiter Eintrag stehen (und die alte Zeile als stale-Dublette).
  // Katalog-Anker zuerst (katalog-anker.js): was die Extraktion einer Bestandsfigur
  // zugeordnet hat, ist entschieden. Der Judge sieht nur noch den Rest-Graubereich.
  const anker = ctx.katalogAnker
    ? ankerHints(figuren, { prefix: 'K', validIds: ctx.katalogAnker.figIds, keyOf: figureHintKey })
    : { hint: new Map(), conflicts: 0 };
  if (anker.hint.size || anker.conflicts) {
    log.info(`Katalog-Anker Figuren: ${anker.hint.size} verankert${anker.conflicts ? `, ${anker.conflicts} doppelt beanspruchte Katalog-IDs der Regel überlassen` : ''}.`);
  }
  let figHint = anker.hint.size ? anker.hint : null;
  try {
    const plan = planFigurenMatch(bookIdInt, figuren, email, figHint);
    if (plan.unsure.length) {
      const judged = await judgeEntityPairs(ctx, 'figur', { incoming: figuren, existing: plan.existing, unsure: plan.unsure });
      if (judged?.size) figHint = mergeHints(anker.hint, judged);
    }
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    log.warn(`Figuren-Match-Judge übersprungen (${i18nErrText(e)}) – Matching bleibt regelbasiert.`);
  }
  const aktivVorher = countActiveFigures(bookIdInt, email);
  try {
    assertFigurenNichtKollabiert(aktivVorher, figuren.length);
  } catch (e) {
    log.error(`Figuren-Konsolidierung kollabiert: ${figuren.length} Figuren gegen ${aktivVorher} aktive im Katalog – Abbruch vor dem Speichern.`);
    throw e;
  }
  const { rowIdByFigId } = saveFigurenToDb(bookIdInt, figuren, email, idMaps, {
    reconcile: true, onMissing: 'stale',
    keepChapterIds: skippedChapterIds(ctx),
    matchHint: figHint && figHint.size ? figHint : null,
    // Teil-Lauf ohne «Beziehungen»: bestehende KI-Kanten (auch die kapitelübergreifenden
    // aus P3b) bleiben stehen, statt mit den Figuren neu aufgebaut zu werden.
    keepKiRelations: ctx.scope ? ctx.scope.beziehungen === false : false,
  });
  log.info(`${figuren.length} Figuren gespeichert (reconciled, id-stabil).`);
  // Vom Autor beim Zusammenführen bestätigte Namen (figure_aliases) der gematchten
  // Bestandsfiguren an die Namens-Auflösung der Szenen/Ereignisse hängen
  // (buildFigNameLookup liest `__aliasNamen` nachrangig zu Vollnamen).
  try {
    const aliasesByRow = listFigureAliasesByFigure(bookIdInt, email);
    if (aliasesByRow.size) {
      for (const f of figuren) {
        const al = aliasesByRow.get(rowIdByFigId?.[f.id]);
        if (al?.length) f.__aliasNamen = [...(f.__aliasNamen || []), ...al];
      }
    }
  } catch (e) {
    log.warn(`Figuren-Aliasse für den Remap nicht geladen: ${e.message}`);
  }
  try {
    const { figures: figCount, pagesProcessed } = recomputeBookFigureMentions(bookIdInt, email);
    log.info(`Figuren-Mentions aktualisiert (${figCount} Figuren × ${pagesProcessed} Seiten).`);
  } catch (e) {
    log.warn(`Figuren-Mentions-Neuberechnung fehlgeschlagen: ${e.message}`);
  }

  // Soziogramm: preliminary-Werte aus P2-Ergebnis als Fallback
  if (figuren.length >= 4) {
    let sozFiguren = figuren.map(f => ({ fig_id: f.id, sozialschicht: f.sozialschicht || 'andere' }));
    let sozBeziehungen = figuren.flatMap(f =>
      (f.beziehungen || [])
        .filter(bz => bz.machtverhaltnis && bz.figur_id)
        .map(bz => ({ from_fig_id: f.id, to_fig_id: bz.figur_id, machtverhaltnis: bz.machtverhaltnis }))
    );

    // Cloud-Klasse + Multi-Pass: holistische Soziogramm-Konsolidierung (sozialschicht + machtverhaltnis)
    // Bei Single-Pass hat das Modell das ganze Buch gesehen → preliminary-Werte sind bereits
    // holistisch, der Refine-Call fügt nichts hinzu und kostet ~3K Tokens extra.
    if (providerClass(effectiveProvider) === 'cloud' && !isSinglePass) {
      updateJob(jobId, { progress: 40, statusText: 'job.phase.refiningSoziogramm' });
      try {
        const sozResult = await call(jobId, tok,
          prompts.buildSoziogrammConsolidationPrompt(bookName, figuren, sys.BUCH_KONTEXT || ''),
          sys.SYSTEM_FIGUREN_BLOCKS, 40, 43, undefined, 0.2, komplettMaxTokens(effectiveProvider), prompts.SCHEMA_SOZIOGRAMM_KONSOL,
          costTier(COST_LABEL.figuren),
        );
        if (!Array.isArray(sozResult?.figuren)) throw i18nError('job.error.soziogrammMissing');
        const validIds = new Set(figuren.map(f => f.id));
        const prelimSchichtById = Object.fromEntries(sozFiguren.map(s => [s.fig_id, s.sozialschicht]));
        const prelimPairs = new Set(sozBeziehungen.map(bz => `${bz.from_fig_id}|${bz.to_fig_id}`));
        const schichtOverride = {};
        for (const f of sozResult.figuren) {
          if (f && validIds.has(f.id) && f.sozialschicht) schichtOverride[f.id] = f.sozialschicht;
        }
        sozFiguren = figuren.map(f => ({
          fig_id: f.id,
          sozialschicht: schichtOverride[f.id] || prelimSchichtById[f.id] || 'andere',
        }));
        const refinedBz = (sozResult?.beziehungen || [])
          .filter(bz => bz && validIds.has(bz.from_fig_id) && validIds.has(bz.to_fig_id)
            && bz.from_fig_id !== bz.to_fig_id
            && Number.isFinite(bz.machtverhaltnis)
            && prelimPairs.has(`${bz.from_fig_id}|${bz.to_fig_id}`));
        if (refinedBz.length > 0) sozBeziehungen = refinedBz;
        const changedSchichten = Object.keys(schichtOverride).filter(id => schichtOverride[id] !== prelimSchichtById[id]).length;
        log.info(`Soziogramm-Konsolidierung: ${changedSchichten} Schicht-Korrekturen, ${refinedBz.length}/${prelimPairs.size} Machtbeziehungen verfeinert.`);
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        log.warn(`Soziogramm-Konsolidierung fehlgeschlagen, nutze preliminary-Werte: ${e.message}`);
        ctx.warnings?.push({ key: 'job.warn.soziogrammDegraded' });
        updateJob(jobId, { progress: PHASE_END.figurenConsolidate });
      }
    }

    updateFigurenSoziogramm(bookIdInt, sozFiguren, sozBeziehungen, email);
    log.info(`Soziogramm: ${sozFiguren.length} Figuren, ${sozBeziehungen.length} Machtbeziehungen.`);
  }

  const figurenKompakt = figuren.map(f => ({ id: f.id, name: f.name, typ: f.typ || 'andere' }));
  const { figNameToId, figNameToIdLower } = buildFigNameLookup(figuren, chapterFiguren, chapterAssignments, chapterSzenen, log, jobId, aliasMap);

  return { figuren, figNameToId, figNameToIdLower, figurenKompakt, idRemap, isSinglePass };
}

module.exports = { runPhase2, assertFigurenNichtKollabiert, KOLLAPS_MIN_BESTAND, KOLLAPS_MIN_ANTEIL };
