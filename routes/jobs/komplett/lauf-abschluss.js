'use strict';
// Abschluss eines Katalog-Laufs: was Volllauf (./job-komplett.js) und Delta-Lauf
// (./delta/job.js) nach dem letzten Schritt gleich tun. Reiht die Prüfungen ein, darum nie
// aus einer Prüfung aufrufen. Der Start steht in ./lauf-start.js.
const { completeJob, i18nErrText, tps, summarizeCostByPhase, formatCostByPhase } = require('../shared');
const { linkFirstMentions } = require('../../../db/first-mentions');
const { refreshFigureMentions } = require('../../../lib/figure-mentions');
const { markAnalysed } = require('../../../db/analysis-stand');
const { effectiveCallSig } = require('./signatures');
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

// Szenen, Ereignisse und Kapitel der Figuren stehen. Erst jetzt lassen sich die Nennungen
// richtig zählen (ausserhalb ihrer Kapitel zählt eine Figur strenger), danach bekommt die
// «erste Erwähnung» ihren Abschnitt.
// Ableitung – ein Fehler hält den Lauf nicht auf, der nächtliche Sync holt sie nach.
async function _linkErsteErwaehnungen(bookId, email, log) {
  try {
    const { ersteErwaehnungen } = await refreshFigureMentions(bookId, email);
    const n = ersteErwaehnungen ?? await linkFirstMentions(bookId);
    log.info(`Erste Erwähnung neu verknüpft: ${n.figure} Figuren, ${n.location} Schauplätze, ${n.song} Songs.`);
  } catch (e) { log.warn(`Erste Erwähnungen nicht verknüpft: ${e.message}`); }
}

// Schritt ausgefallen, der Bestand eines früheren Laufs blieb stehen: sein Stand auch.
const BESTAND_BLIEB = { 'job.warn.orteKollaps': 'orte', 'job.warn.songsKollaps': 'songs', 'job.warn.timelineFailed': 'ereignisse' };

/** Bereiche des Katalogs, die dieser Lauf vollständig ausgewertet hat. Fiel in der
 *  Extraktion etwas aus, keiner: dieselbe Regel wie beim Textstand (./textstand.js).
 *  @param scope    Umfang (lib/komplett-scope.js); Figuren und Fakten laufen immer
 *  @param ausfall  ./ausfall.js#KEIN_AUSFALL
 *  @param warnings Warnungen des Laufs (BESTAND_BLIEB) */
function katalogBereiche(scope, ausfall, warnings = []) {
  if (ausfall?.teilweise) return [];
  const blieb = new Set(warnings.map(w => BESTAND_BLIEB[w?.key]));
  return ['figuren', 'fakten', ...['orte', 'szenen', 'ereignisse', 'songs'].filter(k => scope[k])].filter(k => !blieb.has(k));
}

// Nachholbare Ausfälle (ausfall.js#warnDegraded) der abwählbaren Schritte. Die der Figuren
// fehlen: sie laufen in jedem Umfang.
const SCHRITT_VON = {
  ...BESTAND_BLIEB, 'job.warn.orteKonsolidierungDegraded': 'orte', 'job.warn.songsKonsolidierungDegraded': 'songs',
  'job.warn.crossChapterFailed': 'beziehungen',
};
/** Offene Schritte eines früheren Laufs, die ein Teil-Lauf nicht nachgeholt hat. */
const offenAusserhalb = (offen, scope) => offen.filter(k => SCHRITT_VON[k] && !scope[SCHRITT_VON[k]]);

// «Stand» der Karten. Nicht-fatal: der Katalog ist gespeichert.
function _merkeAnalyseStand({ log, provider }, bookId, email, { bereiche, delta, ohneKi }) {
  try {
    markAnalysed(bookId, email, bereiche, ohneKi ? {} : { model: effectiveCallSig(provider).model, delta });
    if (!bereiche.length) log.info('Analyse-Stand bleibt: nicht alle Abschnitte ausgewertet.');
  } catch (e) { log.warn(`Analyse-Stand nicht gespeichert: ${e.message}`); }
}

/** Erste Erwähnungen, Prüf-Jobs, Zeiten und Kosten, Beziehungsprüfung, Job-Ergebnis, Suchindex.
 *  @param {object} o.result   Felder des Laufs im Job-Ergebnis
 *  @param {object} o.stand    { bereiche, delta, ohneKi } → «Stand» der Karten; `ohneKi`:
 *                             nichts war zu tun, Modell und Laufart bleiben
 *  @param {string} o.summary  Kurzform für die «Fertig»-Logzeile */
async function finishLauf({ log, pt, tok, provider }, { jobId, bookId, bookName, email, scope, warnings, result, stand, summary }) {
  _merkeAnalyseStand({ log, provider }, bookId, email, stand);
  await _linkErsteErwaehnungen(bookId, email, log);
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

module.exports = { finishLauf, katalogBereiche, offenAusserhalb };
