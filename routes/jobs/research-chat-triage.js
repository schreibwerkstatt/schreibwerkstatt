'use strict';
// Recherche-Chat, Suchweg Anthropic: kleine Sachfragen («welchen Stil hat das Haus?»)
// laufen auf einer günstigeren Modellstufe mit wenigen Suchen, alles andere unverändert.
// Ein kurzer Call auf der leichten Stufe (`research-triage`) stuft die Frage ein; die
// Stufe der Antwort ist `research-lookup` (beide lib/ai/job-tiers.js).
//
// Im Zweifel voll: ein Fehler, eine lange Frage oder eine unklare Antwort kostet nur die
// Ersparnis, nie die Qualität. Nur auf dem Suchweg Anthropic — auf SearXNG kosten Suchen
// nichts, und ein eigener Endpunkt hat keine Stufen.

const ai = require('../../lib/ai');
const { getPromptsForProvider } = require('../../lib/prompts-loader');
const { recordChatLedgerEntry } = require('../../db/cost-ledger');
const { takeAiUsage } = require('../../lib/ai/partial-usage');
const { bindJobOverride } = require('../../lib/ai/config');
const { webSearchMode } = require('../../lib/websearch');
const { usesOwnEndpoint } = require('../../lib/ai/profile');
const { jobTierSpec, tierModel } = require('./shared/model-tier');

const LOOKUP_MAX_SEARCHES = 4;
const TRIAGE_TIMEOUT_MS = 10_000;
// Deckt auch das Denken der leichten Stufe; die Antwort selbst sind wenige Tokens.
const TRIAGE_MAX_TOKENS = 1024;
const LONG_QUESTION = 400;
const PREV_MAX = 500;

function _text(content) {
  if (typeof content === 'string') return content;
  return (Array.isArray(content) ? content : []).map(b => b?.text || '').join(' ');
}

// Frage samt vorigem Wortwechsel — «und das andere?» ist ohne ihn nicht einstufbar.
function _triageInput(message, history) {
  const lines = history.slice(-2)
    .map(h => `${h.role === 'user' ? 'Vorige Frage' : 'Vorige Antwort (Schluss)'}: ${_text(h.content).trim().slice(-PREV_MAX)}`);
  return [...lines, `AKTUELLE FRAGE: ${message.trim()}`].join('\n\n');
}

/**
 * Stuft die Frage ein und bindet für eine kleine Sachfrage die Stufe `research-lookup`.
 * @returns {Promise<{ lookup: true, maxWebSearches: number } | null>} null = volle Recherche
 */
async function routeResearchQuestion({ jobId, session, userEmail, provider, message, history = [], logger, signal }) {
  const question = String(message || '').trim();
  if (provider !== 'claude' || webSearchMode(userEmail) !== 'anthropic' || usesOwnEndpoint()) return null;
  if (!question || question.length > LONG_QUESTION) return null;
  const book = (res, suffix = '') => res && recordChatLedgerEntry({
    jobId: `triage:${jobId}${suffix}`, userEmail, kind: session.kind || 'research', bookId: session.book_id,
    provider: res.provider || provider, model: res.model || null,
    tokensIn: res.tokensIn, tokensOut: res.tokensOut,
    cacheReadIn: res.cacheReadIn, cacheCreationIn: res.cacheCreationIn, cacheCreation1hIn: res.cacheCreation1hIn,
  });
  try {
    const { buildResearchTriagePrompt, SCHEMA_RESEARCH_TRIAGE } = await getPromptsForProvider(provider);
    const timeout = AbortSignal.timeout(TRIAGE_TIMEOUT_MS);
    const res = await ai.callAI(_triageInput(question, history), buildResearchTriagePrompt(), null, TRIAGE_MAX_TOKENS,
      signal ? AbortSignal.any([signal, timeout]) : timeout, provider, SCHEMA_RESEARCH_TRIAGE, tierModel('research-triage', provider) || undefined);
    book(res);
    if (res.truncated) throw new Error('Antwort abgeschnitten');
    const art = ai.parseJSON(res.text)?.art;
    if (art !== 'klein' && art !== 'breit') throw new Error(`unerwartete Einstufung «${art}»`);
    if (art === 'breit') { logger.info('Einstufung: breit – volle Recherche.'); return null; }
  } catch (e) {
    book(takeAiUsage(e), ':abbruch');
    logger.warn(`Einstufung der Frage fehlgeschlagen (${e.message}) – volle Recherche.`);
    return null;
  }
  // Ersetzt die Stufe des Recherche-Chats im Job-Bag; ohne eigenes Modell bleibt sie.
  const spec = jobTierSpec('research-lookup', provider);
  const bag = spec ? bindJobOverride(provider, spec) : null;
  logger.info(`Einstufung: kleine Sachfrage – höchstens ${LOOKUP_MAX_SEARCHES} Web-Suchen, Modell ${bag?.model || 'unverändert'}.`);
  return { lookup: true, maxWebSearches: LOOKUP_MAX_SEARCHES };
}

module.exports = { routeResearchQuestion, LOOKUP_MAX_SEARCHES, _triageInput };
