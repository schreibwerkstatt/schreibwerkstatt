'use strict';
// Abschluss eines Katalog-Laufs: was Volllauf (./job-komplett.js) und Delta-Lauf
// (./delta/job.js) nach dem letzten Schritt gleich tun. Reiht die Prüfungen ein, darum nie
// aus einer Prüfung aufrufen. Der Start steht in ./lauf-start.js.
const { completeJob, i18nErrText, tps, summarizeCostByPhase, formatCostByPhase } = require('../shared');
const { linkFirstMentions } = require('../../../db/first-mentions');
const { enqueuePruefJobs } = require('./pruef-jobs');
const { runBookRelationCheck } = require('../finetune-export/lib/relation-check-book');

// Beziehungsprüfung über den fertigen Katalog (finetune-export/lib/relation-check.js):
// nur Hinweis, korrigiert wird nichts. Die Liste zeigt die Figuren-Karte.
async function pushRelationWarnings(bookIdInt, email, warnings, log) {
  try {
    const rc = await runBookRelationCheck(bookIdInt, email);
    if (rc.conflicts.length) {
      log.info(`Beziehungsprüfung: ${rc.conflicts.length} Konflikte (${rc.mainCount} mit Hauptfiguren): `
        + rc.conflicts.map(c => `${c.rule}[${c.figures.join('/')}]`).join(', '));
      warnings.push({ key: 'job.warn.relationConflicts', params: { n: rc.conflicts.length, main: rc.mainCount } });
    }
  } catch (e) { log.warn(`Beziehungsprüfung nach dem Katalog-Lauf fehlgeschlagen: ${e.message}`); }
}

// Szenen, Ereignisse und Erwähnungen stehen: die «erste Erwähnung» bekommt ihren Abschnitt.
// Ableitung – ein Fehler hält den Lauf nicht auf, der nächtliche Sync holt sie nach.
async function _linkErsteErwaehnungen(bookId, log) {
  try {
    const n = await linkFirstMentions(bookId);
    log.info(`Erste Erwähnung neu verknüpft: ${n.figure} Figuren, ${n.location} Schauplätze, ${n.song} Songs.`);
  } catch (e) { log.warn(`Erste Erwähnungen nicht verknüpft: ${e.message}`); }
}

/** Erste Erwähnungen, Prüf-Jobs, Zeiten und Kosten, Beziehungsprüfung, Job-Ergebnis, Suchindex.
 *  @param {object} o.result   Felder des Laufs im Job-Ergebnis
 *  @param {string} o.summary  Kurzform für die «Fertig»-Logzeile */
async function finishLauf({ log, pt, tok, provider }, { jobId, bookId, bookName, email, scope, warnings, result, summary }) {
  await _linkErsteErwaehnungen(bookId, log);
  // Prüfung nach dem Katalog: als eigene Jobs eingereiht, die den fertigen Katalog lesen.
  const pruefJobs = enqueuePruefJobs({ bookId, bookName, userEmail: email, scope, provider });
  log.info(`Phasen-Timing: ${pt.summary()}`);
  // Das ai_cost_ledger hält nur eine Summe pro Job, hier steht, WO sie entstand
  // (Extraktions-Tier vs. Rest): erst damit ist nachweisbar, ob eine Tier-/Effort-Umstellung spart.
  const costByPhase = summarizeCostByPhase(tok);
  if (costByPhase) log.info(`Kosten: ${formatCostByPhase(costByPhase)} → $${costByPhase.totalUsd.toFixed(2)}`);
  await pushRelationWarnings(bookId, email, warnings, log);
  completeJob(jobId, {
    ...result, warnings,
    ...(costByPhase ? { costByPhase } : {}),
    ...(Object.keys(pruefJobs).length ? { pruefJobs } : {}),
    tokensIn: tok.in, tokensOut: tok.out,
  }, tps(tok), `${summary}${warnings.length ? ` warn=${warnings.length}` : ''}`);
  // Neues in den Embedding-Index holen (läuft schon einer, hängt sich ein Folgelauf an).
  // Non-fatal: die Analyse ist fertig.
  try { require('../embed-index').enqueueEmbedIndexJob(bookId, null); }
  catch (e) { log.warn(`Embed-Index nach dem Katalog-Lauf nicht eingereiht: ${i18nErrText(e)}`); }
}

module.exports = { finishLauf };
