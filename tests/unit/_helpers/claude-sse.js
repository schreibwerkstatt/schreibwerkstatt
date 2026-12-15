'use strict';
// Gemockter Anthropic-SSE-Stream fuer Tests von lib/ai/claude.js (Text- und
// Werkzeug-Pfad). Baut Stream-Events und faengt den Request ab.
//
//   const { sse, start, stop, blockStart, delta, blockStop, runClaudeSse } = require('./_helpers/claude-sse');
//   const { req, result } = await runClaudeSse(events, () => _callClaude(MSG, 'sys', null, null, null));
//
// `req` ist der zuletzt gesendete Request ({ body, beta }). Der Aufruf laeuft
// im aiJob-Kontext des Modells (bestimmt Fallback-/Thinking-Freigaben).
// Die Datei laedt lib/ erst beim Aufruf: Tests setzen ihre Wegwerf-DB vorher.

const path = require('path');

const LOG_CONTEXT = path.resolve(__dirname, '..', '..', '..', 'lib', 'log-context.js');

function sse(events) {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const start = (model = 'claude-opus-5-5') => ({ type: 'message_start', message: { model, usage: { input_tokens: 10 } } });
const stop = (reason, details = null) => ({ type: 'message_delta', delta: { stop_reason: reason, ...(details ? { stop_details: details } : {}) }, usage: { output_tokens: 5 } });
const blockStart = (index, content_block) => ({ type: 'content_block_start', index, content_block });
const delta = (index, d) => ({ type: 'content_block_delta', index, delta: d });
const textDelta = (index, text) => delta(index, { type: 'text_delta', text });
const blockStop = (index) => ({ type: 'content_block_stop', index });
/** Regulaere Antwort: ein Textblock, end_turn. */
const endTurn = (text) => [start(), blockStart(0, { type: 'text', text: '' }), textDelta(0, text), blockStop(0), stop('end_turn')];

/**
 * Fuehrt `call` mit gemocktem fetch aus, das `events` als SSE liefert.
 * @returns {Promise<{ req: { body: object, beta: string } | null, result: any }>}
 */
async function runClaudeSse(events, call, { model = 'claude-opus-5-5' } = {}) {
  const { runWithContext } = require(LOG_CONTEXT);
  const realFetch = globalThis.fetch;
  let req = null;
  globalThis.fetch = async (_url, opts) => {
    req = { body: JSON.parse(opts.body), beta: opts.headers['anthropic-beta'] };
    return sse(events);
  };
  try {
    const result = await runWithContext({ aiJob: { provider: 'claude', model } }, call);
    return { req, result };
  } finally {
    globalThis.fetch = realFetch;
  }
}

module.exports = { sse, start, stop, blockStart, delta, textDelta, blockStop, endTurn, runClaudeSse };
