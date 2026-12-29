'use strict';
// Rahmen eines Katalog-Laufs: was Volllauf (./job-komplett.js) und Delta-Lauf (./job-delta.js)
// vor dem ersten und nach dem letzten Schritt gleich tun. Dazwischen haben sie nichts gemeinsam.
const {
  makeJobLogger, completeJob, failJob, i18nErrText, jobAbortControllers, tps,
  summarizeCostByPhase, formatCostByPhase,
} = require('../shared');
const appSettings = require('../../../lib/app-settings');
const { resolveProvider } = require('../../../lib/ai');
const { getBookSettings } = require('../../../db/schema');
const { linkFirstMentions } = require('../../../db/first-mentions');
const { setContext } = require('../../../lib/log-context');
const { useSwissSpelling } = require('../../../lib/swiss-spelling');
const { makeKomplettCall } = require('./call');
const { _komplettAiOverrides } = require('./job-shared');
const { makePhaseTimer } = require('./utils');
const { enqueuePruefJobs } = require('./pruef-jobs');
const { runBookRelationCheck } = require('../finetune-export/lib/relation-check-book');

/** Logger, Provider, Job-Overrides, Call-Wrapper, Token-Zähler.
 *  Der aufgelöste Provider ist Pflicht, nicht die rohe Vorgabe: ohne ihn fiele aiCall auf
 *  'claude' zurück und kappte das Output-Ceiling auf ai.claude.max_tokens_out, während callAI
 *  den echten Provider anspricht (Truncation). */
function startLauf({ jobId, userEmail, provider: vorgabe, name }) {
  const log = makeJobLogger(jobId);
  const pt = makePhaseTimer(log);
  const provider = vorgabe || resolveProvider({ userEmail });
  const overrides = _komplettAiOverrides(provider);
  if (overrides) {
    setContext(overrides);
    const g = (key) => appSettings.get(`ai.${provider}.${key}`);
    log.info(`${name}-Override (${provider}): ${JSON.stringify(overrides.aiJob)} (global model=${g('model')}, `
      + `ctx=${g('context_window')}, out=${g('max_tokens_out')}, timeout=${g('timeout_ms')}).`);
  }
  // Schweizer Schreibung der KI-Antworten: gesetzt, sobald der Buchtext geladen ist (setSpelling).
  const spelling = { swiss: false };
  return {
    log, pt, provider, spelling,
    call: makeKomplettCall(provider, { spelling }),
    tok: { in: 0, out: 0, ms: 0, inflight: new Map() },
    signal: jobAbortControllers.get(jobId)?.signal,
  };
}

function setSpelling({ spelling, log }, bookId, email, text) {
  const { language, region } = getBookSettings(bookId, email);
  spelling.swiss = useSwissSpelling({ language, region, text });
  if (spelling.swiss) log.info('Schweizer Buch ohne ß im Text – KI-Antworten werden auf ss umgeschrieben.');
}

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

function failLauf(jobId, log, e) {
  if (e.name !== 'AbortError') {
    const cause = e.cause?.message || e.cause?.code || '';
    log.error(`Fehler: ${e.message}${cause ? ` (cause: ${cause})` : ''}`);
  }
  failJob(jobId, e);
}

module.exports = { startLauf, setSpelling, finishLauf, failLauf };
