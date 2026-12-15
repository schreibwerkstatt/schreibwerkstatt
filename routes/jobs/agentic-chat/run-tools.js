'use strict';
// Werkzeug-Runde des agentischen Chat-Loops (./loop.js): die tool_use-Blöcke einer
// Runde ausführen und als tool_result-Blöcke zurückgeben, mit den Deckeln pro Runde,
// der Prüfung gegen den angebotenen Werkzeugsatz und dem Werkzeug-Verlauf fürs UI.
//
// Jeder tool_use bekommt GENAU ein tool_result — auch die nicht ausgeführten
// (kaputte Argumente, nicht angeboten, Deckel pro Runde), sonst ist die Folgerunde
// ein 400.

const { _skipped } = require('./helpers');
const { truncateToolResult } = require('../chat-tools/truncate');

// Untergrenze für ein ausgeführtes Ergebnis, wenn parallele Aufrufe das Rundenbudget
// zusammen leicht überziehen: dieselbe Schwelle, unter der `refuse` gar nicht mehr
// ausführt — darunter wäre das Ergebnis nur noch eine Ellipse.
const MIN_RESULT_CHARS = 500;

// Eingabe eines Aufrufs, wie sie in context_info.tool_calls landet: lange Strings
// gekürzt, lange Listen gestutzt. Der Verlauf zeigt, WAS gefragt wurde — ein
// Modell, das eine ganze Seite als Suchmuster schickt, soll die Nachricht nicht
// auf Hunderte KB aufblähen. Die Sicht (`view`) entsteht vorher aus der vollen Eingabe.
const LOG_INPUT_STR_MAX = 500;
const LOG_INPUT_LIST_MAX = 50;
const LOG_INPUT_DEPTH = 4;
function capLogInput(v, depth = 0) {
  if (typeof v === 'string') return v.length > LOG_INPUT_STR_MAX ? `${v.slice(0, LOG_INPUT_STR_MAX)}…` : v;
  if (!v || typeof v !== 'object') return v;
  if (depth >= LOG_INPUT_DEPTH) return Array.isArray(v) ? `[${v.length}]` : '{…}';
  if (Array.isArray(v)) {
    const head = v.slice(0, LOG_INPUT_LIST_MAX).map(x => capLogInput(x, depth + 1));
    return v.length > LOG_INPUT_LIST_MAX ? [...head, `… +${v.length - LOG_INPUT_LIST_MAX}`] : head;
  }
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = capLogInput(x, depth + 1);
  return out;
}

// Stabiler i18n-Key für einen fehlgeschlagenen Aufruf ohne eigenen Key. Ein Handler,
// der schon einen `chat.toolError.*`-Fehler wirft (i18nError), behält ihn; alles
// andere (DB-Fehler, «Unbekanntes Werkzeug», Netz) zeigt das UI generisch — der
// Rohtext geht ans Modell und ins Log, nicht in den Verlauf.
function failureKey(err) {
  const msg = String(err?.message || '');
  if (/^chat\.toolError\.[\w.]+$/.test(msg)) return { errorKey: msg, errorParams: err.i18nParams || null };
  const code = typeof err?.code === 'string' || typeof err?.code === 'number' ? String(err.code).slice(0, 40) : '';
  return code
    ? { errorKey: 'chat.toolError.failedCode', errorParams: { code } }
    : { errorKey: 'chat.toolError.failed', errorParams: null };
}

/**
 * @param {object} p
 * @param {Function} p.executeTool   config.executeTool(name, input, ctx)
 * @param {object}   p.ctx
 * @param {Set<string>} p.offered    Namen aller Werkzeuge, die der Lauf dem Modell anbietet
 * @param {object}   p.caps          { maxToolsPerRound, roundResultCap, toolResultCaps, capFor,
 *                                     collectTools?, parallelTools? }
 *   collectTools:  Set — Werkzeuge, die nur sammeln (propose_*: kein I/O, winziges
 *                  Ergebnis). Sie zählen nicht gegen maxToolsPerRound: der Deckel
 *                  schützt das Fenster vor vielen Volltexten, Vorschläge deckelt der
 *                  Chat selbst (MAX_PROPOSALS) — und die Prompts verlangen sie gebündelt.
 *   parallelTools: Set — Werkzeuge mit Netz-I/O, deren Handler gleichzeitige Aufrufe
 *                  vertragen (Recherche-Chat: web_search, read_web_page). Folgen
 *                  mehrere davon direkt aufeinander, laufen sie gleichzeitig; Deckel,
 *                  Ergebnis-Reihenfolge und Verlauf bleiben wie seriell.
 * @param {Array}    p.toolLog
 * @param {Function} p.toolView      (name, input, out, ok) → Sicht | null
 * @param {object}   p.logger
 * @param {AbortSignal} [p.jobSignal]
 * @param {Function} p.publishLive
 * @param {object}   p.counters      { skipped, notOffered, failed } — fortgeschrieben
 */
function makeToolRunner({ executeTool, ctx, offered, caps, toolLog, toolView, logger, jobSignal, publishLive, counters }) {
  const { maxToolsPerRound, roundResultCap, toolResultCaps, capFor } = caps;
  const collectTools = caps.collectTools || new Set();
  const parallelTools = caps.parallelTools || new Set();

  const execute = async (tu) => {
    const t0 = Date.now();
    try {
      const out = await executeTool(tu.name, tu.input, ctx);
      return { out, ok: true, errMsg: null, thrown: null, durationMs: Date.now() - t0 };
    } catch (e) {
      // Nur der Abbruch des Jobs beendet den Lauf. Ein AbortError aus dem Werkzeug
      // selbst (Timeout beim Embedding/Rerank, lib/http-util.js#fetchWithTimeout)
      // ist ein Werkzeug-Fehler: das Modell bekommt ihn und antwortet weiter.
      if (jobSignal?.aborted) throw e?.name === 'AbortError' ? e : new DOMException('Aborted', 'AbortError');
      return { out: { error: e.message }, ok: false, errMsg: e.message, thrown: e, durationMs: Date.now() - t0 };
    }
  };

  return async function runTools(toolUses, iterNum) {
    const toolResults = [];
    let roundChars = 0;
    let executed = 0;

    // Warum ein Aufruf NICHT läuft (Fehler-Result fürs Modell) — oder null.
    // `remaining`: Rest des Rundenbudgets nach allem, was davor lief oder reserviert ist.
    const refuse = (tu, remaining) => {
      if (!offered.has(tu.name)) {
        // Nur was dieser Lauf anbietet, läuft — für jeden Chat an derselben Stelle.
        // Ein erfundener oder fremder Name (Werkzeug eines anderen Chats, Slim-Satz
        // ohne dieses Werkzeug, fehlender Endpunkt) erreicht keinen Handler.
        counters.notOffered++;
        return _skipped(`Werkzeug «${String(tu.name).slice(0, 80)}» wird in diesem Lauf nicht angeboten – Aufruf NICHT ausgeführt. Nutze nur die angebotenen Werkzeuge.`, 'chat.toolError.notOffered');
      }
      // Erst nach «angeboten»: ein erfundener Name mit kaputtem JSON soll nicht zur
      // Wiederholung mit gültigen Argumenten auffordern.
      if (tu.parseError) {
        return _skipped(`Werkzeug-Argumente waren kein gültiges JSON (${String(tu.parseError).slice(0, 120)}) – Aufruf NICHT ausgeführt. Wiederhole ihn mit gültigen Argumenten.`, 'chat.toolError.invalidArgs');
      }
      // Sammel-Werkzeuge (Vorschläge) haben winzige Ergebnisse und zählen nicht gegen
      // die Rundendeckel — auch nicht gegen das Ergebnis-Budget.
      if (collectTools.has(tu.name)) return null;
      if (executed >= maxToolsPerRound) {
        return _skipped(`Nicht ausgeführt: höchstens ${maxToolsPerRound} Werkzeug-Aufrufe pro Runde. Fordere ihn in der nächsten Runde erneut an, falls er noch nötig ist.`, 'chat.toolError.roundLimit', { max: maxToolsPerRound });
      }
      if (remaining < 500 || (Number(toolResultCaps[tu.name]) > 0 && remaining < capFor(tu.name))) {
        // Ein Werkzeug mit eigenem Deckel (Recherche-Chat: read_web_page) misst sein
        // Ergebnis auf genau diesen Deckel; passt der nicht mehr ins Rundenbudget,
        // läuft es in der nächsten Runde, statt hier hart geschnitten zu werden.
        return _skipped('Nicht ausgeführt: das Ergebnis-Budget dieser Runde ist ausgeschöpft. Fordere den Aufruf in der nächsten Runde erneut an, falls er noch nötig ist.', 'chat.toolError.roundBudget');
      }
      return null;
    };

    for (let i = 0; i < toolUses.length;) {
      if (jobSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
      // Block gleichzeitig laufender Aufrufe: direkt aufeinanderfolgende Werkzeuge
      // aus parallelTools. Zugelassen wird wie seriell, nur mit dem vollen Einzeldeckel
      // als Platzhalter für die noch unbekannte Ergebnisgrösse — dieselbe Entscheidung
      // also, wie wenn jeder Vorgänger seinen Deckel ausgeschöpft hätte.
      let j = i + 1;
      if (parallelTools.has(toolUses[i].name)) {
        while (j < toolUses.length && parallelTools.has(toolUses[j].name)) j++;
      }
      const batch = toolUses.slice(i, j);
      i = j;
      let reserved = 0;
      const plans = batch.map((tu) => {
        const remaining = roundResultCap - roundChars - reserved;
        const skip = refuse(tu, remaining);
        if (skip) return { tu, skip };
        if (!collectTools.has(tu.name)) executed++;
        if (batch.length > 1) reserved += Math.min(capFor(tu.name), Math.max(0, remaining));
        return { tu, run: true };
      });
      const runs = await Promise.all(plans.map(p => (p.run ? execute(p.tu) : null)));
      for (let k = 0; k < plans.length; k++) {
        const { tu, skip } = plans[k];
        const run = runs[k];
        record(tu, run || { out: skip, ok: true, errMsg: null, thrown: null, durationMs: 0 }, !run);
      }
    }
    publishLive();
    return toolResults;

    function record(tu, { out, ok, errMsg, thrown, durationMs }, skipped) {
      const remaining = roundResultCap - roundChars;
      if (skipped) counters.skipped++;
      // errorKey/errorParams sind fürs UI (Werkzeug-Liste), nicht fürs Modell.
      let errorKey = null, errorParams = null;
      if (out && typeof out === 'object' && !Array.isArray(out) && ('errorKey' in out || 'errorParams' in out)) {
        ({ errorKey = null, errorParams = null } = out);
        const { errorKey: _k, errorParams: _p, ...rest } = out;
        out = rest;
      }
      const content = JSON.stringify(out);
      const resultBytes = content.length;
      const isError = !!(out && typeof out === 'object' && out.error);
      // Abgewiesene Aufrufe und Fehler sind kurze Meldungen, die das Modell ganz lesen
      // muss («in der nächsten Runde erneut») — sie zählen nicht gegen den Rest des
      // Rundenbudgets, nur gegen den Einzeldeckel.
      const cap = (skipped || isError)
        ? capFor(tu.name)
        : Math.max(MIN_RESULT_CHARS, Math.min(capFor(tu.name), remaining));
      // Eine Seite mit `next_offset` (pageToCap) gilt in Log und Anzeige als gekürzt —
      // das Modell sah nicht alles, auch wenn es weiterblättern kann.
      const truncated = resultBytes > cap || !!(out && typeof out === 'object' && (out.truncated || out.next_offset != null));
      if (isError && ok) errMsg = String(out.error);
      const sent = resultBytes > cap ? _fitResult(out, content, cap) : content;
      roundChars += sent.length;
      const callOk = ok && !(out && out.error);
      // Jeder Fehlschlag trägt einen Key; ohne eigenen den generischen.
      if (!callOk && !errorKey) ({ errorKey, errorParams } = failureKey(thrown));
      if (!callOk && !skipped) counters.failed++;
      const view = toolView(tu.name, tu.input, out, callOk);
      toolLog.push({
        name: tu.name, input: capLogInput(tu.input), ok: callOk, durationMs, resultBytes, truncated, iter: iterNum,
        ...(view ? { view } : {}),
        ...(skipped ? { skipped: true } : {}),
        ...(errMsg ? { error: String(errMsg).slice(0, 300) } : {}),
        ...(errorKey ? { errorKey } : {}),
        ...(errorKey && errorParams ? { errorParams } : {}),
      });
      if (callOk) logger.info(`tool=${tu.name} dur=${durationMs}ms bytes=${resultBytes}${truncated ? ' truncated' : ''} iter=${iterNum}`);
      else logger.warn(`tool=${tu.name} dur=${durationMs}ms bytes=${resultBytes} iter=${iterNum} FAILED: ${errMsg}`);
      toolResults.push({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: sent,
        ...(out && out.error ? { is_error: true } : {}),
      });
    }
  };
}

// Ergebnis auf `cap` Zeichen: erst strukturiert (Arrays halbieren, Strings kürzen —
// Summen und `next_offset` bleiben, das JSON bleibt gültig), harter Schnitt nur, wenn
// das nicht reicht. Immer wohlgeformtes UTF-16: ein halbes Emoji am Schnitt
// serialisiert zu einem einsamen `\udXXX`, an dem Provider (LiteLLM/Python,
// Anthropic) den ganzen Request ablehnen.
function _fitResult(out, content, cap) {
  if (out && typeof out === 'object' && !Array.isArray(out)) {
    const s = JSON.stringify(truncateToolResult(out, cap));
    if (s.length <= cap) return s.toWellFormed();
  }
  let end = Math.max(0, cap);
  const c = content.charCodeAt(end - 1);
  if (c >= 0xD800 && c <= 0xDBFF) end--;
  return (content.slice(0, end) + '…').toWellFormed();
}

module.exports = { makeToolRunner, capLogInput, failureKey, LOG_INPUT_STR_MAX };
