'use strict';
// Abschluss des agentischen Loops (./loop.js) samt Werkzeug-Aufrufen, die das
// Modell als Text ausgeschrieben hat (`<invoke name="propose_recherche">…`) statt als
// tool_use-Block. Der Provider meldet dann eine normale Textantwort: ohne diese
// Schicht stünde das Markup in der gespeicherten Antwort und der Vorschlag wäre weg.
// Zweite Form: ein echtes final_answer, in dessen Feld `antwort` das Ende des Aufrufs
// mitgeschrieben ist (`…</antwort></invoke>`).

const { _proseFinal } = require('./history');

const WRAP_RE = /<\/?(?:antml:)?function_calls>/g;
const INVOKE_RE = /<(?:antml:)?invoke\s+name="([^"]+)"\s*>([\s\S]*?)(?:<\/(?:antml:)?invoke>|(?=<(?:antml:)?invoke\s)|$)/g;
const PARAM_RE = /<(?:antml:)?parameter\s+name="([^"]+)"[^>]*>([\s\S]*?)(?:<\/(?:antml:)?parameter>|(?=<(?:antml:)?parameter\s)|$)/g;

// Beginn eines Markup-Rests bzw. die Tags, aus denen er neben Parametern besteht.
const TAIL_START_RE = /<\/(?:antml:)?(?:antwort|parameter|invoke|function_calls)>|<(?:antml:)?parameter\s+name="/;
const CLOSER_RE = /<\/(?:antml:)?(?:antwort|parameter|invoke|function_calls)>/g;

// Im Text ist jeder Wert eine Zeichenkette; den Typ kennt nur das Schema. Ein nicht
// lesbarer Wert wird zum parseError — der Aufruf läuft dann nicht (./run-tools.js).
function _parseCall(name, body, tool, n) {
  const input = {};
  let parseError = null;
  for (const [, key, raw] of body.matchAll(PARAM_RE)) {
    const type = tool.input_schema?.properties?.[key]?.type;
    const value = raw.trim();
    if (!type || [].concat(type).includes('string')) { input[key] = value; continue; }
    try { input[key] = JSON.parse(value); } catch (e) { parseError = `${key}: ${e.message}`; }
  }
  return { id: `leaked_${n}`, name, input, ...(parseError ? { parseError } : {}) };
}

/** Ausgeschriebene Aufrufe angebotener Werkzeuge aus `text` lösen → { text, calls }.
 *  Ein nicht angebotener Name ist kein Aufruf und bleibt als Text stehen. */
function extractLeakedCalls(text, tools) {
  const src = String(text || '');
  const byName = new Map((tools || []).filter(t => t?.name).map(t => [t.name, t]));
  const calls = [];
  const rest = src.replace(INVOKE_RE, (all, name, body) => {
    if (!byName.has(name)) return all;
    calls.push(_parseCall(name, body, byName.get(name), calls.length + 1));
    return '';
  });
  if (!calls.length) return { text: src, calls };
  return { text: rest.replace(WRAP_RE, '').replace(/\n{3,}/g, '\n\n').trim(), calls };
}

/** Markup-Rest am Ende des Antworttexts abtrennen → { text, input }: `input` trägt die
 *  Felder, die statt als Argument im Text gelandet sind (z.B. `zitate`). Steht hinter
 *  dem ersten Tag noch anderer Text, ist es Inhalt und bleibt unverändert. */
function splitAnswerTail(text, finalTool) {
  const start = text.search(TAIL_START_RE);
  if (start < 0) return { text, input: {} };
  const tail = text.slice(start);
  if (tail.replace(PARAM_RE, '').replace(CLOSER_RE, '').trim()) return { text, input: {} };
  return { text: text.slice(0, start).trimEnd(), input: _parseCall('final_answer', tail, finalTool || {}, 0).input };
}

// Ab dieser Länge ist Text neben einem Vorschlag die Antwort und kein Zwischenstand
// (der ist auf 20 Wörter begrenzt: public/js/prompts/chat-round-note.js).
const BESIDE_ANSWER_MIN_CHARS = 600;

/**
 * Abschluss-Helfer des Loops: `consumeFinal(finalUse, iterNum)` wertet ein final_answer
 * aus (Antworttext vorher von Markup befreit), `proseFinal` einen Prosa-Abschluss.
 *
 * Prosa-Abschluss auswerten → { finalText, stopReason }; finalText null = keine Antwort.
 * Sammel-Werkzeuge (propose_*) laufen nachträglich, ein ausgeschriebenes final_answer
 * ist die Antwort. Ein anderes Werkzeug heisst: das Modell wollte weiterarbeiten, sein
 * Text ist Zwischenstand → Synthese. Im Synthese-Turn (`last`) gibt es keinen weiteren
 * Turn, dort bleibt der Text die Antwort.
 *
 * `besideFinal(toolUses, toolResults, text, iterNum)`: Runde nur aus gelungenen Sammel-
 * Werkzeugen, daneben ausführlicher Text → der Text ist die Antwort (Ergebnis wie
 * proseFinal), sonst null. Nur mit prep.answerBesideCollect. Ein abgelehnter Vorschlag
 * führt in die nächste Runde: das Modell soll ihn korrigieren können.
 */
function makeFinalizer({ tools, collectTools, runTools, consumeFinalAnswer, skipLog, logger, answerBesideCollect = false }) {
  const finalTool = (tools || []).find(t => t?.name === 'final_answer');

  // Ausgeschriebene Aufrufe eines Textes: Sammel-Werkzeuge laufen, der Rest wird
  // im Verlauf als übersprungen vermerkt und zurückgegeben.
  const settleCalls = async (calls, iterNum) => {
    logger.warn(`Werkzeug-Aufruf(e) als Text statt als tool_use: ${calls.map(c => c.name).join(', ')} – aus der Antwort gelöst.`);
    const collect = calls.filter(c => collectTools.has(c.name));
    if (collect.length) await runTools(collect, iterNum);
    const others = calls.filter(c => c.name !== 'final_answer' && !collectTools.has(c.name));
    for (const c of others) skipLog(c, iterNum, 'chat.toolError.finalRound');
    return others;
  };

  async function consumeFinal(finalUse, iterNum) {
    const raw = finalUse.input?.antwort;
    if (typeof raw !== 'string') return consumeFinalAnswer(finalUse, iterNum);
    const { text, calls } = extractLeakedCalls(raw, tools);
    if (calls.length) await settleCalls(calls, iterNum);
    const { text: antwort, input } = splitAnswerTail(text, finalTool);
    if (antwort === raw) return consumeFinalAnswer(finalUse, iterNum);
    if (antwort !== text) logger.warn(`final_answer: Aufruf-Markup am Ende der Antwort entfernt (${text.length - antwort.length} Zeichen).`);
    return consumeFinalAnswer({ ...finalUse, input: { ...input, ...finalUse.input, antwort } }, iterNum);
  }

  async function proseFinal(rawText, iterNum, { last = false } = {}) {
    const { text, calls } = extractLeakedCalls(rawText, tools);
    if (!calls.length) return { finalText: _proseFinal(rawText), stopReason: 'prose' };
    const others = await settleCalls(calls, iterNum);
    const finalUse = calls.find(c => c.name === 'final_answer' && !c.parseError);
    if (finalUse) return { finalText: await consumeFinal(finalUse, iterNum), stopReason: 'final_answer' };
    if (others.length && !last) return { finalText: null, stopReason: 'empty_tool_turn' };
    return { finalText: _proseFinal(text), stopReason: 'prose' };
  }

  async function besideFinal(toolUses, toolResults, text, iterNum) {
    if (!answerBesideCollect || text.length < BESIDE_ANSWER_MIN_CHARS) return null;
    if (!toolUses.every(tu => collectTools.has(tu.name)) || toolResults.some(r => r.is_error)) return null;
    // Ein ausgeschriebenes anderes Werkzeug heisst: das Modell arbeitet weiter. Vor
    // proseFinal prüfen, das führte die ausgeschriebenen Vorschläge sonst schon aus.
    const { calls } = extractLeakedCalls(text, tools);
    if (calls.some(c => c.name !== 'final_answer' && !collectTools.has(c.name))) return null;
    const done = await proseFinal(text, iterNum);
    if (done.finalText == null) return null;
    logger.info(`Antwort stand als Text neben ${toolUses.length} Vorschlag/Vorschlägen (${text.length} Zeichen) – übernommen, keine weitere Runde.`);
    return done;
  }

  return { consumeFinal, proseFinal, besideFinal };
}

module.exports = { extractLeakedCalls, makeFinalizer };
