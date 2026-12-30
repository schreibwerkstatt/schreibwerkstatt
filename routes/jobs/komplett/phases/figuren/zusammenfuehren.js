'use strict';
// Phase 2, Schritt «Zusammenführen»: aus den Figuren der Kapitel eine Liste. Single-Pass
// übernimmt die der Extraktion, sonst konsolidiert die KI (in einem Call oder in Teilen,
// ../figuren-konsol.js); scheitert sie, gilt die regelbasierte Vorab-Zusammenführung.
const { i18nError, i18nErrText, updateJob } = require('../../../shared');
const { hoechsteNummer } = require('../../namens-karte');
const { consolidationFitsCap } = require('../../output-budget');
const { warnDegraded } = require('../../ausfall');
const {
  preMergeChapterFiguren, applyAliasClusters, annotateBeziehungenNames, rebindBeziehungenByName,
  preferBeziehungNames, logAbgelehnteBeziehungen, weggelasseneBeziehungen,
} = require('../../figuren-merge');
const { komplettMaxTokens } = require('../tokens');
const { runKonsolBatched, restoreOmittedFiguren, sampleNames, KONSOL_SINGLE_RESERVE } = require('../figuren-konsol');
const { providerClass, getContextConfigFor } = require('../../../../../lib/ai');
const { COST_LABEL, costTier } = require('../../cost-labels');
const { PHASE_END } = require('../../../../../lib/komplett-scope');

/** Single-Pass: das Modell hat das ganze Buch gesehen, eine KI-Konsolidierung fügte nichts
 *  hinzu und kostete ~8K Tokens. Nur die IDs werden normalisiert. */
function _uebernehmeSinglePass(ctx, chapterFiguren) {
  const { jobId, log, effectiveProvider } = ctx;
  updateJob(jobId, { progress: PHASE_END.extract, statusText: 'job.phase.consolidatingFiguren' });
  const raw = chapterFiguren[0].figuren || [];
  const figuren = raw.map((f, i) => ({ ...f, id: f.id || ('fig_' + (i + 1)) }));
  log.info(`Phase 2 übersprungen (Single-Pass, ${figuren.length} Figuren aus P1 übernommen) – spart einen KI-Call.`);
  updateJob(jobId, { progress: providerClass(effectiveProvider) === 'cloud' ? 40 : PHASE_END.figurenConsolidate });
  return { figuren, aliasMap: null };
}

/** Alias-Cluster (F3, nur Cloud-Klasse): Namensvarianten derselben Figur (Epitheta, Spitznamen,
 *  Umbenennungen) VOR der Konsolidierung auf einen kanonischen Namen vereinheitlichen, damit
 *  die Konsolidierung sie zusammenführt statt als Dubletten zu behalten. Smart-Tier (das
 *  job-weite Komplett-Modell, kein extractTier-Override). Nicht kritisch: scheitert der Call,
 *  bleiben die Namen, wie sie sind. Nur sinnvoll ab genügend Kandidaten. Vorab getrennte
 *  Namensvettern stehen nicht zur Wahl: der Pass hielte den Zusatz für eine Schreibvariante.
 *  @returns {Promise<object|null>} alias → kanonischer Name: hält Szenen und Ereignisse mit
 *  einem Alias-Namen im Remap auflösbar. null = kein Aliasing gelaufen. */
async function _vereinheitlicheAliasse(ctx, preMerged) {
  const { jobId, bookName, call, tok, log, prompts, sys, effectiveProvider } = ctx;
  if (providerClass(effectiveProvider) !== 'cloud') return null;
  const candidates = preMerged.flatMap(cf => (cf.figuren || []).filter(f => !f.__namensvetter).map(f => ({
    name: f.name,
    beschreibung: (f.beschreibung || '').slice(0, 160),
    kapitel: cf.kapitel,
  }))).filter(c => c.name);
  if (candidates.length < 3) return null;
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
    return renamed > 0 ? am : null;
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    log.warn(`Alias-Cluster übersprungen (${i18nErrText(e)}) – Konsolidierung unverändert.`);
    warnDegraded(ctx, 'job.warn.aliasClusterDegraded');
    return null;
  }
}

/** Multi-Pass: vorab regelbasiert, dann durch die KI. */
async function _konsolidiere(ctx, chapterFiguren) {
  const { jobId, bookName, call, tok, log, prompts, sys, effectiveProvider } = ctx;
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
  const { chapterFiguren: preMerged, dupesRemoved, abgelehnteBeziehungen } = preMergeChapterFiguren(chapterFiguren);
  if (dupesRemoved > 0) log.info(`Rollierender Pre-Merge – ${dupesRemoved} Figuren-Duplikate regelbasiert zusammengeführt.`);
  logAbgelehnteBeziehungen(log, 'Phase 2 (Vorab-Zusammenführen)', abgelehnteBeziehungen);

  const aliasMap = await _vereinheitlicheAliasse(ctx, preMerged);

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
  const degrade = (reason, { nachholbar = true } = {}) => {
    const fallback = fallbackFiguren();
    log.warn(`Phase-2-Figuren-Konsolidierung übersprungen (${reason}) – Fallback auf ${fallback.length} pre-gemergte Figuren.`);
    warnDegraded(ctx, 'job.warn.figurenKonsolidierungDegraded', { nachholbar });
    updateJob(jobId, { progress: figProgressEnd });
    return { figuren: fallback };
  };
  // Teil-Konsolidierung; scheitert sie ganz, bleibt der regelbasierte Fallback.
  const batched = async (why) => {
    log.info(`Phase-2-Figuren-Konsolidierung geteilt – ${why}.`);
    try {
      const res = await runKonsolBatched(ctx, preMerged, { cap, charsPerToken: cpt, fromPct: 30, toPct: figProgressEnd });
      if (res.degraded) warnDegraded(ctx, 'job.warn.figurenKonsolidierungDegraded');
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
      + 'Abhilfe: ai.<provider>.komplett.extract_max_tokens erhöhen oder das Buch in mehr Kapitel gliedern', { nachholbar: false });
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
        let maxIdx = hoechsteNummer(figResult.figuren, 'fig');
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
  const figuren = figResult.figuren.map((f, i) => ({ ...f, id: f.id || ('fig_' + (i + 1)) }));
  const { weggelassen, unklar } = weggelasseneBeziehungen(preMerged, figuren);
  logAbgelehnteBeziehungen(log, 'Phase 2 (KI-Konsolidierung)', weggelassen);
  if (unklar) log.info(`Phase 2 (KI-Konsolidierung): ${unklar} Beziehungen der Extraktion nicht verglichen (Figur umbenannt, entfernt oder mehrdeutig).`);
  return { figuren, aliasMap };
}

/** @returns {Promise<{ figuren: object[], aliasMap: object|null }>} */
async function fuehreFigurenZusammen(ctx, chapterFiguren, { isSinglePass }) {
  return isSinglePass ? _uebernehmeSinglePass(ctx, chapterFiguren) : _konsolidiere(ctx, chapterFiguren);
}

module.exports = { fuehreFigurenZusammen };
