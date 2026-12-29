'use strict';
// Verbrauch eines Claude-Calls, der mitten im Stream endet (Timeout, Abbruch,
// Stream-Fehler). Anthropic berechnet ihn: Input und Cache stehen in `message_start`,
// die Output-Zahl aber erst im letzten Event — das kommt dann nie. Der Provider hängt
// den Stand als `aiUsage` an den Fehler, der Aufrufer holt ihn mit `takeAiUsage` ab
// und bucht ihn wie einen fertigen Call (Ledger, Budget-Gate).
//
// Output ist eine Schätzung: das Grössere aus sichtbarem Text und Generierungszeit ×
// Rate. Ohne die Zeit fehlte das Denken, das unsichtbar streamt und bei einem Timeout
// fast der ganze Output ist. Das Zeitfenster endet am letzten Event (auch `ping`) —
// ein verstummter Stream erzeugt keine Kosten.

const { getContextConfigFor } = require('./config');

// Tokens/s inkl. Denken, Mittel aus job_runs.tokens_per_sec auf Prod (Dez. 2026).
const RATES = [['haiku', 240], ['sonnet', 160], ['fable', 100], ['mythos', 100]];
const DEFAULT_RATE = 115; // Opus

function estimateTokensOut({ model, chars = 0, ms = 0 }) {
  const rate = RATES.find(([family]) => String(model || '').includes(family))?.[1] || DEFAULT_RATE;
  const visible = chars / (getContextConfigFor('claude').charsPerToken || 3);
  return Math.round(Math.max(visible, (Math.max(0, ms) / 1000) * rate));
}

// Ein Abbruch-Grund ist EIN Objekt für alle Calls am selben Signal (parallele
// Calls eines Jobs) — daran darf kein Call seinen Verbrauch hängen. Eigene Kopie mit
// demselben Namen; ein String-`code` (Netz-Timeout, siehe failJob) bleibt.
function _ownError(err) {
  if (err instanceof Error && err.name !== 'AbortError' && err.name !== 'TimeoutError') return err;
  const own = new Error(err?.message || String(err), { cause: err });
  own.name = err?.name || 'Error';
  if (typeof err?.code === 'string') own.code = err.code;
  return own;
}

/** Reicht die Events von `stream` durch und merkt sich, was `acc` (claude.js#_makeUsageAcc)
 *  für die Buchung eines Abbruchs fehlt. Wirft der Stream, trägt der Fehler `aiUsage`;
 *  für Fehler, die der Konsument selbst wirft, gibt es `acc.withUsage(err)`. */
async function* trackUsage(stream, acc, model) {
  let chars = 0, tFirst = 0, tLast = 0;
  const searches = [];
  acc.withUsage = (err) => {
    if (!acc.tokensIn) return err; // vor message_start: kein Verbrauch bekannt
    const served = acc.servedModel || model;
    const ms = tLast - tFirst;
    const own = _ownError(err);
    own.aiUsage = {
      provider: 'claude', model: served, aborted: true, estimated: !acc.tokensOut,
      tokensIn: acc.tokensIn, tokensOut: acc.tokensOut || estimateTokensOut({ model: served, chars, ms }),
      cacheReadIn: acc.cacheReadIn, cacheCreationIn: acc.cacheCreationIn, cacheCreation1hIn: acc.cacheCreation1hIn,
      genDurationMs: ms > 0 ? ms : null, rawContentBlocks: searches,
    };
    return own;
  };
  try {
    for await (const ev of stream) {
      if (tFirst) tLast = Date.now();
      if (ev.type === 'content_block_start') {
        if (!tFirst) tFirst = tLast = Date.now();
        // Gestartete Websuchen kosten ihre Gebühr auch ohne fertige Antwort.
        if (ev.content_block?.type === 'server_tool_use' && ev.content_block.name === 'web_search') searches.push(ev.content_block);
      }
      if (ev.type === 'content_block_delta') chars += (ev.delta?.text || ev.delta?.partial_json || '').length;
      yield ev;
    }
  } catch (e) {
    throw acc.withUsage(e);
  }
}

/** Verbrauch eines geworfenen Calls oder null. Einmal abholbar: wandert der Fehler
 *  durch mehrere Schichten, bucht ihn nur die erste. */
function takeAiUsage(err) {
  const usage = err?.aiUsage || null;
  if (usage) delete err.aiUsage;
  return usage;
}

/** Führt `run` aus und gibt den Verbrauch eines geworfenen Calls an `book`. */
async function bookOnFailure(run, book) {
  try { return await run(); }
  catch (e) {
    const usage = takeAiUsage(e);
    if (usage) book(usage);
    throw e;
  }
}

module.exports = { trackUsage, takeAiUsage, bookOnFailure, estimateTokensOut };
