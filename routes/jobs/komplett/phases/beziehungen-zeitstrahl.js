'use strict';
// Phase 3b: kapitelübergreifende Beziehungen (Multi-Pass) · Phase 6: Zeitstrahl.
const { addFigurenBeziehungen, saveZeitstrahlEvents } = require('../../../../db/schema');
const { listFigureEventsForTimeline } = require('../../../../db/zeitstrahl');
const { timelineInput, closeTimeline, timelineAnswer } = require('../../../../db/komplett-zeitstrahl-stand');
const { i18nError, i18nErrText, updateJob, toSystemBlocks, fitsSinglePass, systemChars } = require('../../shared');
const { formatKapitel } = require('../../shared/book-text-format');
const { consolidationFitsCap, warnDegraded } = require('../utils');
const { bookSystemBlock: buildBookBlock } = require('../book-text');
const { komplettMaxTokens } = require('./tokens');
const { providerClass, getContextConfigFor } = require('../../../../lib/ai');
const appSettings = require('../../../../lib/app-settings');
const { COST_LABEL, costTier } = require('../cost-labels');
const { PHASE_END } = require('../../../../lib/komplett-scope');
const { eventModel, relationTypes } = require('../../../../lib/esm-bridge');
const { structuredDatum } = require('../../../../db/event-datum');
const { groupFigureEvents, withRefIds, attachRefIds } = require('../zeitstrahl-refs');
const { callSig } = require('../signatures');
const { logAbgelehnteBeziehungen } = require('../figuren-merge');

// Obergrenze für den Co-Occurrence-Auszug, wenn das Buch NICHT als gecachter Block
// mitgeht: der Auszug steht ungecacht im User-Turn. Mit der Single-Pass-Grenze als
// Deckel war das bei grossen Casts fast das ganze Buch pro Lauf (~1,5 Mio Zeichen).
const P3B_EXCERPT_MAX_CHARS = 200000;

/**
 * Phase 3b: Kapitelübergreifende Beziehungen (nur Multi-Pass).
 * Single-Pass: Phase 1 hat den vollständigen Text gesehen → Beziehungen bereits erfasst.
 * Multi-Pass: Kapitel wurden isoliert analysiert → Beziehungen zwischen Figuren
 * verschiedener Kapitel hier nachträglich identifiziert.
 */
async function runPhase3b(ctx, figuren) {
  const { jobId, log, sys, prompts, singlePassLimit, inputBudget, bookName, fullBookText, pageContents, effectiveProvider } = ctx;

  updateJob(jobId, { progress: PHASE_END.songsConsolidate, statusText: 'job.phase.crossChapterRelations' });

  // Passt das ganze Buch ins Fenster (Cloud; Extraktion nur per extract_single_pass_cap
  // in Chunks gezwungen), geht es als derselbe 1h-Buchblock mit wie in den Prüf-Jobs — P3b
  // schreibt ihn, Erzählprofil und Kontinuität lesen ihn (gleiches Tier, kein Schema). Billiger als ein
  // ungecachter Auszug und vollständiger.
  if (providerClass(effectiveProvider) === 'cloud' && fullBookText) {
    const system = [buildBookBlock(bookName, pageContents.length, fullBookText), ...toSystemBlocks(sys.SYSTEM_FIGUREN_BLOCKS, '1h')];
    const promptChars = prompts.buildKapiteluebergreifendeBeziehungenPrompt(bookName, figuren, null).length + systemChars(system);
    if (fitsSinglePass(effectiveProvider, { singlePass: singlePassLimit, inputBudget }, { textChars: fullBookText.length, promptChars })) {
      log.info(`Phase 3b – ganzes Buch (${fullBookText.length} Zeichen, Prompt ${promptChars} von ${inputBudget}) als gecachter Buchblock.`);
      return _runPhase3bCall(ctx, figuren, null, system);
    }
    log.info(`Phase 3b – Buch passt nicht am Stück (${fullBookText.length} Zeichen, Prompt ${promptChars} von ${inputBudget}) – Auszug.`);
  }
  const excerptMax = Math.min(singlePassLimit, P3B_EXCERPT_MAX_CHARS);

  // Welle 3 · Co-Occurrence-basierter Textauswahl: Statt fullBookText zu trunkieren
  // (was bei lokalen Modellen bis zu 2/3 des Buchs verwirft), zielen wir auf
  // die Seiten ab, wo mindestens zwei Figuren aus verschiedenen Kapiteln gemeinsam
  // vorkommen. Das liefert dichtere Evidenz bei viel kleinerem Token-Budget.
  let textForPrompt = null;

  try {
    const { computeFigureMentions } = require('../../../../lib/page-index');
    const figInput = figuren.map(f => ({ id: f.id, name: f.name, kurzname: f.kurzname || '', weitere_namen: f.weitere_namen }));
    const figPages = new Map();
    for (let pi = 0; pi < pageContents.length; pi++) {
      const mentions = computeFigureMentions(pageContents[pi].text, figInput);
      for (const m of mentions) {
        if (!figPages.has(m.figure_id)) figPages.set(m.figure_id, new Set());
        figPages.get(m.figure_id).add(pi);
      }
      // Event-Loop freigeben: bei grossen Büchern (Multi-Pass-Fall, viele Seiten × Figuren)
      // ist dieser synchrone Scan sonst sekundenlang blockierend für den Job-Worker.
      if (pi % 50 === 49) await new Promise(r => setImmediate(r));
    }
    const figToHome = Object.fromEntries(figuren.map(f => [f.id, (f.kapitel || [])[0]?.name || null]));
    const existingPairs = new Set();
    for (const f of figuren) {
      for (const b of (f.beziehungen || [])) {
        const [a, c] = f.id < b.figur_id ? [f.id, b.figur_id] : [b.figur_id, f.id];
        existingPairs.add(`${a}|${c}`);
      }
    }
    const candidatePageIdx = new Set();
    const figIds = figuren.map(f => f.id);
    for (let i = 0; i < figIds.length; i++) {
      for (let j = i + 1; j < figIds.length; j++) {
        const a = figIds[i], b = figIds[j];
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (existingPairs.has(key)) continue;
        if (figToHome[a] && figToHome[b] && figToHome[a] === figToHome[b]) continue;
        const pa = figPages.get(a), pb = figPages.get(b);
        if (!pa || !pb) continue;
        // Schnittmenge über das KLEINERE Set iterieren (O(min) statt O(|pa|)).
        const [small, big] = pa.size <= pb.size ? [pa, pb] : [pb, pa];
        for (const pi of small) if (big.has(pi)) candidatePageIdx.add(pi);
      }
      // O(F²)-Paarschleife in Mikro-Batches: Worker-Event-Loop nicht sekundenlang blockieren.
      if (i % 25 === 24) await new Promise(r => setImmediate(r));
    }
    if (candidatePageIdx.size > 0) {
      const sortedIdx = [...candidatePageIdx].sort((x, y) => x - y);
      const parts = [];
      let total = 0;
      for (const pi of sortedIdx) {
        const p = pageContents[pi];
        const chunk = formatKapitel(p.chapter || 'Sonstige', [p]);
        if (total + chunk.length > excerptMax) break;
        parts.push(chunk);
        total += chunk.length;
      }
      if (parts.length > 0) {
        textForPrompt = parts.join('\n\n');
        log.info(`Phase 3b Co-Occurrence – ${parts.length} Seiten (${total} Zeichen) aus ${candidatePageIdx.size} Kandidaten.`);
      }
    }
  } catch (e) {
    log.warn(`Phase 3b Co-Occurrence-Auswahl fehlgeschlagen, Fallback auf Trunkierung: ${i18nErrText(e)}`);
  }

  if (!textForPrompt) {
    textForPrompt = fullBookText.length <= excerptMax ? fullBookText : fullBookText.slice(0, excerptMax);
  }
  return _runPhase3bCall(ctx, figuren, textForPrompt, sys.SYSTEM_FIGUREN_BLOCKS);
}

async function _runPhase3bCall(ctx, figuren, textForPrompt, system) {
  const { jobId, bookIdInt, email, call, tok, log, prompts, bookName, effectiveProvider } = ctx;
  const bzResult = await call(jobId, tok,
    prompts.buildKapiteluebergreifendeBeziehungenPrompt(bookName, figuren, textForPrompt),
    system, 56, 58, undefined, 0.2, komplettMaxTokens(effectiveProvider), prompts.SCHEMA_BEZIEHUNGEN,
    costTier(COST_LABEL.figuren),
  );
  // Pflichtfeld: ein leeres Array ist gültig («keine neuen Beziehungen»), ein fehlendes
  // nicht — der Aufrufer (runNonCritical) meldet das als Degradierung.
  if (!Array.isArray(bzResult?.beziehungen)) throw i18nError('job.error.beziehungenMissing');
  const newBz = bzResult.beziehungen;
  (await relationTypes()).normalizeRelationTypes(newBz);
  const abgelehnt = newBz.length ? addFigurenBeziehungen(bookIdInt, newBz, email, ctx.idMaps) : [];
  log.info(`Phase 3b – ${newBz.length} kapitelübergreifende Beziehungen, ${newBz.length - abgelehnt.length} gespeichert.`);
  logAbgelehnteBeziehungen(log, 'Phase 3b', abgelehnt, figuren);
}

/** P6: Zeitstrahl aus gespeicherten Events konsolidieren. */
async function runZeitstrahl(ctx) {
  const { jobId, bookIdInt, email, call, tok, log, prompts, sys, idMaps, effectiveProvider } = ctx;
  updateJob(jobId, { progress: PHASE_END.szenenEvents, statusText: 'job.phase.consolidatingTimeline' });
  const rawEvtRows = listFigureEventsForTimeline(bookIdInt, email);
  const eingabe = timelineInput(rawEvtRows);
  if (!rawEvtRows.length) {
    saveZeitstrahlEvents(bookIdInt, email, []);
    closeTimeline(bookIdInt, email, { eingabe });
    log.info('Keine Lebensereignisse – Zeitstrahl ohne KI-Einträge.');
    return;
  }

  // Vorgruppierung nach demselben Vergleichsschlüssel wie der Figuren-Fallback der
  // Karte und der Abgleich gegen gepflegte Zeilen (eventGroupKey). Die Kapitel-/
  // Abschnitts-IDs der Gruppen liegen in `groups.refs`, nicht in den Events — die
  // gehen unverändert in den Konsolidierungs-Prompt.
  const { eventGroupKey: groupKey, compareEvents } = await eventModel();
  const groups = groupFigureEvents(rawEvtRows, groupKey);
  // Der Stand folgt erst auf das Speichern: scheitert es, bleibt der Zeitstrahl offen.
  const save = (events, stand = {}) => {
    saveZeitstrahlEvents(bookIdInt, email, events, idMaps.chNameToId, idMaps.pageNameToIdByChapter, { groupKey });
    closeTimeline(bookIdInt, email, { eingabe, ...stand });
  };

  // Strukturierte Sortierung — Events ohne Jahr ans Ende; dieselbe Ordnung wie
  // die Karte (compareEvents spiegelt das ORDER BY der Zeitstrahl-Route).
  const zeitstrahlEvents = [...groups.events].sort(compareEvents);

  // Bei wenigen pre-gegroupeten Events bringt die KI-Konsolidierung fast nichts
  // (Dedup-Chance klein, kanonische Formulierung marginal) – direkt speichern spart
  // einen KI-Call (~2K Input + 3K Output).
  // Obergrenze für die lokale Klasse: die Konsolidierung ist rein kosmetisch (Dedup +
  // kanonische Formulierung), ihr Output wächst aber linear mit der Ereigniszahl. Bei
  // 20-30 tok/s kostet sie ab ein paar hundert Ereignissen zweistellige Minuten für
  // einen Gewinn, den der Fallback-Pfad (pre-gruppierte Events direkt persistieren) fast
  // vollständig mitliefert — und je grösser die Liste, desto wahrscheinlicher reisst sie
  // ohnehin am Output-Cap. Die Cloud-Klasse läuft weiter ohne Deckel (dort ist der Call
  // schnell, parallel zu P8 und günstig). 0 = kein Deckel.
  const localEventCap = providerClass(effectiveProvider) !== 'cloud'
    ? Math.max(0, parseInt(appSettings.get('ai.komplett.timeline_consolidate_max'), 10) || 0)
    : 0;
  const tooMany = localEventCap > 0 && zeitstrahlEvents.length > localEventCap;
  if (zeitstrahlEvents.length < 5 || tooMany) {
    save(withRefIds(zeitstrahlEvents, groups.refs));
    if (tooMany) {
      log.info(`${zeitstrahlEvents.length} Zeitstrahl-Ereignisse direkt gespeichert `
        + `(über dem Deckel ai.komplett.timeline_consolidate_max=${localEventCap} für lokale Modelle) `
        + '– spart einen langen KI-Call, die Ereignisse sind vollständig.');
      ctx.warnings?.push({ key: 'job.warn.timelineConsolidationSkipped', params: { count: zeitstrahlEvents.length } });
    } else {
      log.info(`${zeitstrahlEvents.length} Zeitstrahl-Ereignisse direkt gespeichert (unter Konsolidierungs-Schwelle) – spart einen KI-Call.`);
    }
    updateJob(jobId, { progress: 82 });
    return;
  }

  // Preflight wie Phase 2 (alle Provider): die Antwort schreibt jedes Ereignis neu aus,
  // wächst also linear mit dem Input. Sprengt sie das Cap sicher, ist die Truncation
  // bezahlt und der Fallback unten trotzdem fällig — dann gleich direkt speichern.
  const ztPrompt = prompts.buildZeitstrahlConsolidationPrompt(zeitstrahlEvents);
  const ztCap = komplettMaxTokens(effectiveProvider);
  const ztFit = consolidationFitsCap({
    promptText: ztPrompt, dataText: JSON.stringify(zeitstrahlEvents),
    charsPerToken: getContextConfigFor(effectiveProvider).charsPerToken, cap: ztCap,
  });
  if (!ztFit.fits) {
    save(withRefIds(zeitstrahlEvents, groups.refs));
    log.warn(`${zeitstrahlEvents.length} Zeitstrahl-Ereignisse direkt gespeichert – erwarteter Output `
      + `~${ztFit.estOut} Tokens über dem Cap ${ztFit.cap} (Truncation wäre sicher).`);
    ctx.warnings?.push({ key: 'job.warn.timelineConsolidationTooLarge', params: { count: zeitstrahlEvents.length } });
    updateJob(jobId, { progress: 82 });
    return;
  }

  const ztSig = callSig({ provider: effectiveProvider, tier: costTier(COST_LABEL.zeitstrahl), parts: [ztPrompt, sys.SYSTEM_ZEITSTRAHL_BLOCKS, prompts.SCHEMA_ZEITSTRAHL] });
  const bekannt = timelineAnswer(bookIdInt, email, ztSig);
  let ztResult = bekannt && { ereignisse: bekannt };
  if (bekannt) log.info(`Zeitstrahl: gleiche Ereignisse wie beim letzten Aufbau (${zeitstrahlEvents.length}) – gespeicherte Antwort, kein KI-Call.`);
  try {
    ztResult ??= await call(jobId, tok,
      ztPrompt,
      sys.SYSTEM_ZEITSTRAHL_BLOCKS,
      78, 82,
      undefined, 0.2, ztCap, prompts.SCHEMA_ZEITSTRAHL, costTier(COST_LABEL.zeitstrahl),
    );
    // Pflichtfeld: fehlt `ereignisse`, hat das Modell nicht wie verlangt geantwortet —
    // in den Fallback unten (pre-gruppierte Events), statt still nichts zu speichern.
    if (!Array.isArray(ztResult?.ereignisse)) throw i18nError('job.error.zeitstrahlMissing');
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    // Die Konsolidierung ist rein kosmetisch (Dedup + kanonische Formulierung) – die
    // Events sind in `zeitstrahlEvents` bereits gruppiert und vollständig. Ein Fehler hier
    // (typisch: aiTruncated bei vielen Events + kleinem lokalem Output-Cap, Parse-Fehler,
    // erschöpfter Retry) darf den gesamten Katalog NICHT verwerfen – Figuren/Orte/Szenen
    // sind längst gespeichert. Fallback: pre-gruppierte Events direkt persistieren.
    log.warn(`Zeitstrahl-Konsolidierung fehlgeschlagen, speichere ${zeitstrahlEvents.length} pre-gruppierte Events direkt: ${i18nErrText(e)}`);
    // Degradierung user-sichtbar machen (wie Soziogramm/Orte/Songs/P3b/P8) — sonst sieht
    // der User nur „done" und kann holistisch-konsolidiert nicht von roh-durchgereicht
    // unterscheiden. Kein Datenverlust (Events bleiben gruppiert + persistiert).
    ctx.warnings?.push({ key: 'job.warn.zeitstrahlDegraded' });
    save(withRefIds(zeitstrahlEvents, groups.refs), { roh: true });
    updateJob(jobId, { progress: 82 });
    return;
  }
  // Die Antwort nennt Kapitel/Abschnitte nur beim Namen — IDs aus den Vorgruppen
  // zurückführen, wo der Name eindeutig ist (zeitstrahl-refs.js#attachRefIds).
  save(attachRefIds(ztResult.ereignisse, groups, groupKey, structuredDatum), { call: ztSig, antwort: ztResult.ereignisse });
  log.info(`${ztResult.ereignisse.length} Zeitstrahl-Ereignisse gespeichert (aus ${zeitstrahlEvents.length} vorgruppierten).`);
  updateJob(jobId, { progress: 82 });
}

/** P6 als Endphase der Komplettanalyse: ein Fehler im Zeitstrahl (Konsolidierungs-Call
 *  oder DB-Save) darf den bereits gültig gespeicherten Katalog nicht über failJob kippen —
 *  Warnung statt Abbruch. AbortError (User-Abbruch) schlägt durch. `skip` (Teil-Lauf ohne
 *  «Ereignisse»): bestehende `zeitstrahl_events` bleiben stehen, der Aufruf entfällt. */
async function runZeitstrahlPhase(ctx, { skip = false } = {}) {
  if (skip) {
    ctx.log.info('Zeitstrahl (P6) auf Wunsch übersprungen – bestehender Zeitstrahl bleibt.');
    updateJob(ctx.jobId, { progress: PHASE_END.timeline });
    return;
  }
  try { await runZeitstrahl(ctx); }
  catch (e) {
    if (e.name === 'AbortError') throw e;
    ctx.log.warn(`Zeitstrahl-Phase fehlgeschlagen (Katalog bleibt erhalten): ${i18nErrText(e)}`);
    warnDegraded(ctx, 'job.warn.timelineFailed');
  }
  updateJob(ctx.jobId, { progress: PHASE_END.timeline });
}

module.exports = { runPhase3b, runZeitstrahl, runZeitstrahlPhase };
