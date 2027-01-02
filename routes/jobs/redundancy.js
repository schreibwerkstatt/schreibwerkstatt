'use strict';
// Redundanz-Radar-Job: findet buchweite Doppelungen, indem er alle Seiten-Chunks
// des Embedding-Index paarweise per Cosinus vergleicht (lib/redundancy.js). Rein
// rückwärtsgewandt — liest den bestehenden semantic_chunks-Index, ruft KEIN
// Embedding-/KI-Backend und schreibt NIE in den Buchtext. Setzt einen VOLLSTÄNDIGEN
// Semantik-Index voraus (embed-index-Job, `indexReady`): ein halber Index (Erstlauf
// unterbrochen, Modellwechsel) ergäbe ein Teil-Ergebnis, das als „keine Doppelungen"
// den letzten gültigen Lauf überschriebe — darum bricht der Job dann ab und lässt
// redundancy_runs unangetastet.
//
// Der O(n²)-Scan läuft blockweise mit Yield an den Event-Loop, damit er den
// Single-Process-Server auch bei grossen Büchern nicht einfriert. Das Ergebnis
// landet zusätzlich in redundancy_runs (letzter Lauf pro Buch und User); vom
// User ignorierte Paare (redundancy_dismissals) fallen schon im Scan heraus.
// Lese-/Ignorier-Routen: routes/redundancy.js. Doku: docs/redundanz.md.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, jsonBody, startBookJob, createJob, enqueueJob, findActiveJobId, setJobModel, EMBED_PROVIDER, jobAbortSignal } = require('./shared');
const logger = require('../../logger');
const embed = require('../../lib/embed');
const retrieval = require('../../lib/semantic-retrieval');
const appSettings = require('../../lib/app-settings');
const { redundancyPageOrder } = require('../../lib/redundancy-order');
const semanticChunks = require('../../db/semantic-chunks');
const redundancyDb = require('../../db/redundancy');
const { hasBookRole } = require('../../db/book-access');
const { contentSig: _contentSig, isRunStale } = require('../../lib/redundancy-staleness');
const { decorateRedundancyPairs } = require('../../lib/semantic-learning/redundancy');
const {
  FIGURE_DUPE_THRESHOLD, preparePaced, scanBlock, pairsBefore, nextBlockEnd, finalizePairs, findFigureDuplicates,
  pageStampsSteps, changedPages, poolFromBest, seedFromPool, scanChangedBlock, splitLearnedPairs,
} = require('../../lib/redundancy');
const { throwIfAborted } = require('../../lib/abort.js');
const { runStepsPaced, yieldToLoop } = require('../../lib/yield-loop');

const redundancyRouter = express.Router();

// Nur Seiten vergleichen (Prosa-Doppelungen). Szenen/Figuren sind kurze Meta-
// Steckbriefe, deren Ähnlichkeit erwartbar/rauschig ist.
const KINDS = ['page'];
// Schwelle-Bandbreite (bge-m3-Cosinus): darunter/darüber sinnlos → geclampt.
// Dieselben Grenzen validiert die App-Setting-Registry (redundancy.threshold_*).
const MIN_THRESHOLD = 0.70;
const MAX_THRESHOLD = 0.97;
// Obergrenze verglichener Chunks. Schützt vor pathologisch grossen Büchern; wird
// sie überschritten, verarbeiten wir die ersten MAX_CHUNKS in Buchreihenfolge und
// melden es ehrlich (result.truncatedChunks), statt still Befunde zu verschlucken.
// Gemessen auf Prod (Dez. 2026): 12500 Chunks ≈ 55 s; die Laufzeit wächst
// quadratisch, 30000 also ≈ 5 min Vollscan, Speicher-Spitze ≈ 250 MB. Der
// Nacht-Lauf rechnet meist inkrementell und bleibt weit darunter.
const MAX_CHUNKS = 30000;
// Gerechnet wird immer mit der untersten Schwelle (Band «locker»); die Karte
// filtert die Bänder darüber selbst. Gespeichert werden die TOP_K ähnlichsten
// sichtbaren Paare.
const TOP_K = 200;
// So viele Paare durchlaufen das Lernmodell, bevor auf TOP_K gekürzt wird: ein
// abgelehntes Paar macht Platz für das nächste, statt die Liste zu verkürzen.
const LEARNING_CANDIDATES = 3 * TOP_K;
// Kompakter Pool aller Paare über der Schwelle für den inkrementellen Nacht-Lauf.
// Läuft er über, rechnet der nächste Lauf voll.
const POOL_MAX = 5000;
// Spätestens nach so vielen Tagen rechnet der Nacht-Lauf wieder voll — begrenzt,
// was sich an Rundungs- oder Sonderfällen über inkrementelle Läufe ansammeln kann.
const FULL_EVERY_MS = 7 * 24 * 3600 * 1000;
// Paare pro Scan-Block, danach einmal an den Event-Loop zurückgeben. Bei
// ~1000 Dimensionen sind das einige zehn Millisekunden pro Block.
const PAIR_BUDGET = 40000;
const FIGURE_TOP_K = 40;

// Darf dieser Lauf inkrementell rechnen? null = nein, voll rechnen. Inkrementell
// nur, wenn der letzte Lauf unter identischen Bedingungen entstand und nichts
// verloren gehen kann: gleiches Modell, gleiche Schwelle, gleicher Nachbar-
// Schalter, nichts gekappt, kein seither zurückgenommenes Ignorieren (diese Paare
// stehen nicht im Pool), höchstens die Hälfte der Chunks geändert (darüber ist
// der Vollscan billiger) und der letzte Vollscan jünger als FULL_EVERY_MS.
function _incrementalPlan(last, { model, threshold, skipAdjacent, truncatedChunks, stamps, dismissed, metas }) {
  const scan = last?._scan;
  if (!scan?.pool || !scan.pageStamps || scan.poolTruncated) return null;
  if (last.model !== model || Number(last.threshold) !== threshold) return null;
  if ((last.skipAdjacent !== false) !== skipAdjacent) return null;
  if (last.truncatedChunks || truncatedChunks) return null;
  const fullAt = Date.parse(scan.fullAt || '');
  if (!Number.isFinite(fullAt) || Date.now() - fullAt > FULL_EVERY_MS) return null;
  for (const k of scan.dismissed || []) if (!dismissed.page.has(k)) return null;
  const drop = changedPages(scan.pageStamps, stamps);
  const isChanged = new Uint8Array(metas.length);
  const changedIdx = [];
  metas.forEach((m, i) => { if (drop.has(Number(m.entity_id))) { isChanged[i] = 1; changedIdx.push(i); } });
  if (changedIdx.length * 2 > metas.length) return null;
  return { drop, isChanged, changedIdx, fullAt: scan.fullAt };
}

// Seiten des Buchs in Lesereihenfolge (Content-Store, book_order-SSoT):
// page_id → { pos, chapterId }. Nur was hier steht, nimmt am Vergleich teil —
// Chunks gelöschter oder in ein anderes Buch verschobener Seiten halten ihre
// Vektoren bis zum nächsten Reindex und dürfen nicht als Befund auftauchen.
// opts.incremental (nur Nacht-Lauf): wenn möglich nur geänderte Abschnitte
// gegen alle vergleichen (_incrementalPlan), sonst voll.
async function runRedundancyJob(jobId, bookId, opts, userEmail) {
  const { threshold, skipAdjacent, incremental = false } = opts;
  const logger = makeJobLogger(jobId);
  try {
    if (!embed.isEnabled()) throw i18nError('job.error.embedDisabled');
    if (!retrieval.indexReady(bookId)) throw i18nError('job.error.redundancyNoIndex');
    const { model } = embed.getConfig();
    setJobModel(jobId, EMBED_PROVIDER, model);

    updateJob(jobId, { statusText: 'job.phase.redundancyLoad', progress: 5 });
    const contentSig = await _contentSig(bookId, userEmail);
    const order = await redundancyPageOrder(bookId, userEmail);
    const chunks = (await semanticChunks.loadChunksForPairing(bookId, model, KINDS))
      .filter(c => order.has(Number(c.entity_id)))
      .sort((x, y) => (order.get(Number(x.entity_id)).pos - order.get(Number(y.entity_id)).pos) || (x.chunk_ix - y.chunk_ix));

    // Erst filtern (zu kurz / Nullvektor), dann kappen: sonst belegten
    // unvergleichbare Chunks Plätze unter dem Cap.
    let { vecs, metas } = await preparePaced(chunks);
    let truncatedChunks = 0;
    if (vecs.length > MAX_CHUNKS) {
      truncatedChunks = vecs.length - MAX_CHUNKS;
      vecs = vecs.slice(0, MAX_CHUNKS);
      metas = metas.slice(0, MAX_CHUNKS);
      logger.warn(`Redundanz ${bookId}: ${truncatedChunks + MAX_CHUNKS} Chunks > Cap ${MAX_CHUNKS} → ${truncatedChunks} übersprungen.`);
    }
    const n = vecs.length;

    const dismissed = redundancyDb.dismissalSets(bookId, userEmail);
    // Direkt aufeinanderfolgende Seiten im selben Kapitel (eine Szene über zwei
    // Seiten) ranken naturgemäss hoch und verdrängen echte Doppelungen aus der
    // Top-Liste — auf Wunsch kein Befund.
    const skipPair = (a, b) => {
      if (dismissed.page.has(a + ':' + b)) return true;
      if (!skipAdjacent) return false;
      const pa = order.get(Number(a));
      const pb = order.get(Number(b));
      return Math.abs(pa.pos - pb.pos) === 1 && pa.chapterId === pb.chapterId;
    };

    const stamps = await runStepsPaced(pageStampsSteps(metas, order));
    const last = incremental ? redundancyDb.getLastRun(bookId, userEmail) : null;
    const plan = last
      ? _incrementalPlan(last, { model, threshold, skipAdjacent, truncatedChunks, stamps, dismissed, metas })
      : null;

    const best = new Map();
    let comparedPairs = 0;
    const signal = () => jobAbortSignal(jobId);
    if (plan) {
      const seeded = seedFromPool(last._scan.pool, metas, plan.drop, best, { skipPair });
      const rows = plan.changedIdx.length;
      logger.info(`Redundanz ${bookId}: inkrementell, ${plan.drop.size} Abschnitt(e) / ${rows} von ${n} Chunks neu, ${seeded} Paar(e) übernommen, Schwelle ${threshold}, Nachbarn ${skipAdjacent ? 'aus' : 'an'}.`);
      const perBlock = Math.max(1, Math.floor(PAIR_BUDGET / Math.max(n, 1)));
      for (let c = 0; c < rows;) {
        throwIfAborted(signal());
        const end = Math.min(rows, c + perBlock);
        comparedPairs += scanChangedBlock(vecs, metas, plan.changedIdx, plan.isChanged, c, end, threshold, best, { skipPair });
        updateJob(jobId, {
          statusText: 'job.phase.redundancyScan',
          statusParams: { done: end, total: rows },
          progress: 10 + Math.round((end / rows) * 85),
        });
        c = end;
        await yieldToLoop();
      }
    } else {
      logger.info(`Redundanz ${bookId}: Vollscan, ${n} vergleichbare Seiten-Chunks, Schwelle ${threshold}, Nachbarn ${skipAdjacent ? 'aus' : 'an'}.`);
      const totalPairs = Math.max(pairsBefore(n, n), 1);
      for (let i = 0; i < n;) {
        throwIfAborted(signal());
        const end = nextBlockEnd(n, i, PAIR_BUDGET);
        comparedPairs += scanBlock(vecs, metas, i, end, threshold, best, { skipPair });
        updateJob(jobId, {
          statusText: 'job.phase.redundancyScan',
          statusParams: { done: end, total: n },
          progress: 10 + Math.round((pairsBefore(n, end) / totalPairs) * 85),
        });
        i = end;
        await yieldToLoop();
      }
    }
    const { pool, truncated: poolTruncated } = poolFromBest(best, POOL_MAX);
    await yieldToLoop();

    // Das Lernmodell sieht mehr Kandidaten, als die Liste zeigt: abgelehnte Paare
    // fallen heraus, das nächste rückt nach. Abgelehnte bleiben als hiddenPairs
    // im Ergebnis: die Karte zeigt sie auf Wunsch, damit der User falsch Negative
    // des Modells mit 👍 korrigieren kann.
    const { pairs: candidates, totalFound } = finalizePairs(best, metas, { topK: LEARNING_CANDIDATES });
    const learnedPages = decorateRedundancyPairs(candidates, { kind: 'page', bookId, userEmail, order });
    const { pairs, hiddenPairs, hiddenCount: learningFiltered } = splitLearnedPairs(learnedPages, TOP_K);
    // totalFound zählt, was die Liste zeigen könnte; das Ausgeblendete steht daneben.
    const visibleFound = Math.max(0, totalFound - learningFiltered);

    // Figuren-Dubletten (billiger Zusatz-Abschnitt: ein Vektor pro Figur). Rein
    // rückwärtsgewandt — Signal an den Autor, kein Auto-Merge. Non-fatal: ein
    // Fehler hier verwirft nie das Seiten-Ergebnis.
    updateJob(jobId, { statusText: 'job.phase.redundancyFigures', progress: 97 });
    let figures = { pairs: [], totalFound: 0, truncated: false, figuresCompared: 0, threshold: FIGURE_DUPE_THRESHOLD };
    let learningFilteredFigures = 0;
    await yieldToLoop();
    try {
      const figVecs = semanticChunks.loadFigureVectorsForPairing(bookId, userEmail, model);
      const figRes = figVecs.length >= 2
        ? findFigureDuplicates(figVecs, {
          topK: FIGURE_TOP_K, skipPair: (a, b) => dismissed.figure.has(a + ':' + b),
        })
        : { pairs: [], totalFound: 0, truncated: false };
      const learnedFigures = decorateRedundancyPairs(figRes.pairs || [], { kind: 'figure', bookId, userEmail });
      const split = splitLearnedPairs(learnedFigures, FIGURE_TOP_K);
      const acceptedFigures = split.pairs;
      const hiddenFigures = split.hiddenPairs;
      learningFilteredFigures = split.hiddenCount;
      figures = {
        ...figRes, pairs: acceptedFigures, hiddenPairs: hiddenFigures,
        totalFound: Math.max(0, (figRes.totalFound || 0) - learningFilteredFigures),
        figuresCompared: figVecs.length, threshold: FIGURE_DUPE_THRESHOLD,
      };
    } catch (e) {
      logger.warn(`Figuren-Dubletten übersprungen (${bookId}): ${e.message}`);
    }

    await yieldToLoop();
    const now = new Date().toISOString();
    const result = {
      model, threshold, skipAdjacent, comparedChunks: n, comparedPairs,
      mode: plan ? 'incremental' : 'full',
      totalFound: visibleFound, truncated: visibleFound > pairs.length, truncatedChunks,
      pairs, hiddenPairs, figures, learningFiltered, learningFilteredFigures,
      // Index-Stand, gegen den gerechnet wurde: die Karte vergleicht ihn mit
      // dem aktuellen und weist auf ein veraltetes Ergebnis hin.
      indexedAt: semanticChunks.lastIndexedAt(bookId, model),
      contentSig,
      createdAt: now,
    };
    // Letztes Ergebnis behalten, damit die Karte beim nächsten Öffnen nicht leer
    // steht. `_scan` trägt die Grundlage des nächsten inkrementellen Laufs; es
    // bleibt in der DB und geht weder an den Poller noch über GET hinaus.
    // Non-fatal: das Ergebnis geht trotzdem an den wartenden Poller.
    try {
      redundancyDb.saveRun(bookId, userEmail, threshold, {
        ...result,
        _scan: { pageStamps: stamps, pool, poolTruncated, dismissed: [...dismissed.page], fullAt: plan ? plan.fullAt : now },
      });
    } catch (e) {
      logger.warn(`Redundanz-Ergebnis nicht gespeichert (${bookId}): ${e.message}`);
    }

    updateJob(jobId, { progress: 98 });
    completeJob(jobId, result, null, `${result.mode}, ${result.totalFound} Passagen-Paar(e) · ${figures.totalFound} Figuren-Paar(e)`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Redundanz-Radar Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// Unterste Schwelle eines Laufs. Ohne Angabe die Schwelle des Bands «locker»
// (redundancy.threshold_loose): die Karte filtert die strengeren Bänder selbst.
function _scanFloor(raw) {
  const t = raw == null || raw === '' ? NaN : Number(raw);
  const fallback = Number(appSettings.get('redundancy.threshold_loose'));
  const v = Number.isFinite(t) ? t : (Number.isFinite(fallback) ? fallback : 0.76);
  return Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, v));
}

// Nacht-Lauf (lib/cron.js, hinter dem Embedding-Reindex): hält den gespeicherten
// Lauf aktuell, damit Karte und Buch-/Ideen-Chat (list_redundancies) nicht auf
// einem alten Stand sitzen. Scopes: jeder bestehende Lauf (mit dessen Nachbar-
// Schalter) + der Besitzer jedes Buchs (Erstlauf). Gerechnet wird mit der
// Schwelle des Bands «locker»; ein Lauf mit anderer Schwelle gilt als veraltet.
// Übersprungen wird, was sich seit dem letzten Lauf nicht geändert hat
// (lib/redundancy-staleness.js) oder keinen vollständigen Index hat — der Job bräche
// dann ohnehin ab. Wo möglich inkrementell (_incrementalPlan). Kein KI- und kein
// Embedding-Call, nur CPU.
async function scanAllBooks() {
  if (!embed.isEnabled()) return { enqueued: 0, skipped: 0, disabled: true };
  const { model } = embed.getConfig();
  const floor = _scanFloor();
  let enqueued = 0, unchanged = 0, skipped = 0;
  for (const { book_id: bookId, user_email: userEmail } of redundancyDb.listNightlyScopes()) {
    // Zugriff entzogen → kein Lauf (gleiche Mindestrolle wie der manuelle Start).
    if (!hasBookRole(bookId, userEmail, 'lektor')) { skipped++; continue; }
    if (!retrieval.indexReady(bookId) || findActiveJobId('redundancy', bookId, userEmail)) { skipped++; continue; }
    const last = redundancyDb.getLastRun(bookId, userEmail);
    const sameFloor = !!last && Number(last.threshold) === floor;
    if (last?.contentSig && sameFloor && !await isRunStale(bookId, userEmail, last, model)) { unchanged++; continue; }
    const opts = {
      threshold: floor,
      skipAdjacent: last ? last.skipAdjacent !== false : true,
      incremental: true,
    };
    const jobId = createJob('redundancy', bookId, userEmail, 'job.label.redundancy', null, bookId);
    enqueueJob(jobId, () => runRedundancyJob(jobId, bookId, opts, userEmail));
    enqueued++;
  }
  logger.info(`Redundanz-Radar (Cron): ${enqueued} Lauf/Läufe eingereiht, ${unchanged} unverändert, ${skipped} übersprungen (kein Index / läuft bereits / kein Zugriff).`);
  return { enqueued, unchanged, skipped };
}

redundancyRouter.post('/redundancy', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'redundancy', minRole: 'lektor', label: 'job.label.redundancy',
  precheck: () => (embed.isEnabled() ? null : 'EMBED_DISABLED'),
  run: (jobId, { bookId, userEmail }) => runRedundancyJob(jobId, bookId, {
    threshold: _scanFloor(req.body?.threshold),
    skipAdjacent: req.body?.skip_adjacent !== false,
  }, userEmail),
}));

module.exports = { redundancyRouter, runRedundancyJob, scanAllBooks, MIN_THRESHOLD, MAX_THRESHOLD };
