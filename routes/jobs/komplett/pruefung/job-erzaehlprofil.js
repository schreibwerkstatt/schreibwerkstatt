'use strict';
// Standalone-Erzählprofil-Job: rechnet nur die Phase «Erzählprofil» neu, ohne die
// volle Extraktions-Pipeline (P1–P6). Baut denselben Kontext wie job-komplett auf
// und ruft die geteilte Phase runErzaehlprofil auf. Die Erzähler-Kandidaten kommen aus
// dem bereits vorhandenen Figuren-Katalog (die Phase mappt nur Erzähler → figure_id,
// sie erzeugt keine Figuren). Als eigenständiger Job ist ein Fehler hier terminal.
const { db } = require('../../../../db/schema');
const { parseJsonArray } = require('../../../../db/figures/queries');
const {
  updateJob, completeJob, contentHttpError,
  getPrompts, getBookPrompts,
  loadOrderedBookContents, loadPageContents,
  chunkLimitsFor, BATCH_SIZE, tps, summarizeCostByPhase,
} = require('../../shared');
const { startLauf, setSpelling, failLauf } = require('../lauf-start');
const { effectiveCallSig } = require('../signatures');
const { markAnalysed } = require('../../../../db/analysis-stand');
const { runErzaehlprofil } = require('./erzaehlprofil');
const { komplettTextOpts, prepareBookText } = require('../book-text');
const { providerClass } = require('../../../../lib/ai');

/** Nicht-veraltete Katalogfiguren als Erzähler-Kandidaten, in der Form, die
 *  namen.js#buildFigNameLookup liest (id = TEXT-fig_id; Kurzname + weitere Namen,
 *  damit «Lilli» auf «Liliane» auflöst). saveChapterNarrativeProfiles übersetzt die
 *  fig_id anschliessend nach figures.id. */
function loadNarratorCandidates(bookId, userEmail) {
  const rows = db.prepare(
    'SELECT fig_id, name, kurzname, weitere_namen, geschlecht FROM figures WHERE book_id = ? AND user_email IS ? AND stale = 0 ORDER BY sort_order'
  ).all(parseInt(bookId), userEmail || null);
  const parseNames = (raw) => parseJsonArray(raw).filter(x => typeof x === 'string' && x.trim());
  return rows.map(r => ({ id: r.fig_id, name: r.name, kurzname: r.kurzname || null, geschlecht: r.geschlecht || null, weitere_namen: parseNames(r.weitere_namen) }));
}

async function runErzaehlprofilJob(jobId, bookId, bookName, userEmail, provider = undefined) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  // Geteilter Buch-Präfix → kein Schema (Cache-Regel, siehe ../call.js).
  const lauf = startLauf({ jobId, userEmail, provider, name: 'Erzählprofil' });
  const { log, pt, provider: effectiveProvider, call, tok, signal } = lauf;
  const { singlePass: singlePassLimit, inputBudget } = chunkLimitsFor(effectiveProvider);
  const prompts = await getPrompts(userEmail);
  const sys = await getBookPrompts(bookId, email);

  try {
    updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 0 });
    const { chMap, chNameToId, pages } = await loadOrderedBookContents(bookId)
      .catch(e => { throw contentHttpError(e); });
    if (!pages.length) { completeJob(jobId, { empty: true }); return; }

    const figuren = loadNarratorCandidates(bookIdInt, email);

    const pageContents = await loadPageContents(pages, chMap, 30, (i, total) => {
      updateJob(jobId, {
        progress: Math.round((i / total) * 50),
        statusText: 'job.phase.readingPages',
        statusParams: { from: i + 1, to: Math.min(i + BATCH_SIZE, total), total },
      });
    }, signal, komplettTextOpts(bookId, email));

    // Buchtext-Aufbereitung: SSoT ../book-text.js (byte-identisch zur Komplettanalyse → Cache-Read).
    const { totalChars, groupOrder, groups, fullBookText } = prepareBookText(pageContents, { cloud: providerClass(effectiveProvider) === 'cloud', log });
    setSpelling(lauf, bookIdInt, email, fullBookText);
    pt.mark('Laden');

    // Teil-Degradierungen der Phase (übersprungene Kapitel) → Job-Result.
    const warnings = [];
    const ctx = {
      jobId, bookIdInt, bookName, email, call, tok, log, effectiveProvider,
      singlePassLimit, inputBudget, totalChars, fullBookText, pageContents, groups, groupOrder,
      idMaps: { chNameToId }, prompts, sys, warnings,
    };
    const saved = await runErzaehlprofil(ctx, { figuren, fromPct: 55, toPct: 98 });
    pt.mark('Erzählprofil');
    log.info(`Phasen-Timing: ${pt.summary()}`);
    if (!saved) { completeJob(jobId, { empty: true, warnings }, tps(tok), 'keine Kapitel'); return; }
    // Eine Warnung heisst: Kapitel ausgefallen. Dann bleibt der bisherige Stand.
    if (!warnings.length) markAnalysed(bookIdInt, email, ['erzaehlprofil'], { model: effectiveCallSig(effectiveProvider).model, delta: false });
    const costByPhase = summarizeCostByPhase(tok);
    completeJob(jobId, {
      count: saved, warnings, tokensIn: tok.in, tokensOut: tok.out,
      ...(costByPhase ? { costByPhase } : {}),
    }, tps(tok), `${saved} Kapitel${warnings.length ? ` warn=${warnings.length}` : ''}`);
  } catch (e) { failLauf(jobId, log, e); }
}

module.exports = { runErzaehlprofilJob, loadNarratorCandidates };
