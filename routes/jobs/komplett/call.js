'use strict';
// KI-Call-Wrapper der Komplettanalyse (Kern-Pipeline, Standalone-Kontinuität,
// Standalone-Erzählprofil): bindet den effektiven Provider. Die Cache-Regel für den
// geteilten 1h-Buch-Präfix (kein Structured-Output-Schema) setzt der Claude-Provider
// selbst durch (lib/ai/claude.js#_isSharedPrefixSystem) — andere Provider brauchen das
// Schema als Grammar.
//
// Schweizer Buch (`spelling.swiss`, gesetzt vom Job nach dem Laden des Buchtexts über
// lib/swiss-spelling.js#useSwissSpelling): jede Antwort ohne ß. Die Modelle schreiben es
// trotz Schweizer Sprachnorm im Prompt in Beschreibungen und Kommentare.
const shared = require('../shared');
const { swissSpellingDeep } = require('../../../lib/swiss-spelling');

/** Signatur wie aiCall ohne Provider-Slot: (jobId, tok, prompt, system, fromPct, toPct,
 *  expectedChars, outputRatio, maxTokens, schema, tier). */
function makeKomplettCall(provider, { spelling = null } = {}) {
  return async (jobId, tok, prompt, system, fromPct, toPct, expectedChars, outputRatio, maxTokens, schema, tier) => {
    const res = await shared.aiCall(jobId, tok, prompt, system, fromPct, toPct, expectedChars, outputRatio, maxTokens, provider, schema, tier);
    return spelling?.swiss ? swissSpellingDeep(res) : res;
  };
}

module.exports = { makeKomplettCall };
