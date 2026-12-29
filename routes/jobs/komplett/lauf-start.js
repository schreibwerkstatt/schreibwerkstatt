'use strict';
// Start und Fehlerweg eines Laufs über das Buch: Volllauf (./job-komplett.js), Delta-Lauf
// (./delta/job.js), Kontinuität und Erzählprofil (./pruefung/). Den Abschluss eines
// Katalog-Laufs macht ./lauf-abschluss.js; die Prüfungen schliessen selbst ab.
const { makeJobLogger, failJob, jobAbortControllers } = require('../shared');
const appSettings = require('../../../lib/app-settings');
const { resolveProvider } = require('../../../lib/ai');
const { getBookSettings } = require('../../../db/schema');
const { setContext } = require('../../../lib/log-context');
const { useSwissSpelling } = require('../../../lib/swiss-spelling');
const { makeKomplettCall } = require('./call');
const { _komplettAiOverrides } = require('./ai-overrides');
const { makePhaseTimer } = require('./phasen-timer');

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
    // inflight: parallele Calls streamen gleichzeitig; ohne die Map überschrieben sich ihre
    // Zwischenstände in der Live-Anzeige.
    tok: { in: 0, out: 0, ms: 0, inflight: new Map() },
    signal: jobAbortControllers.get(jobId)?.signal,
  };
}

function setSpelling({ spelling, log }, bookId, email, text) {
  const { language, region } = getBookSettings(bookId, email);
  spelling.swiss = useSwissSpelling({ language, region, text });
  if (spelling.swiss) log.info('Schweizer Buch ohne ß im Text – KI-Antworten werden auf ss umgeschrieben.');
}

function failLauf(jobId, log, e) {
  if (e.name !== 'AbortError') {
    const cause = e.cause?.message || e.cause?.code || '';
    log.error(`Fehler: ${e.message}${cause ? ` (cause: ${cause})` : ''}`);
  }
  failJob(jobId, e);
}

module.exports = { startLauf, setSpelling, failLauf };
