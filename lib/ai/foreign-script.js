'use strict';
// Fremde Schriftzeichen in der Antwort lokaler Modelle. Qwen-Modelle driften gelegentlich
// mitten in einer deutschen oder englischen Antwort ins Chinesische (im Modellvergleich bei
// Qwen4 regelmässig, bei Qwen3.8 selten); das Ergebnis ist valides JSON mit unbrauchbarem
// Inhalt, kein Parse-Fehler — ohne diese Prüfung landet es im Katalog oder im Chat.
//
// Massstab ist der Prompt, nicht die Buchsprache: eine Schrift zählt nur, wenn sie im
// Input nicht vorkommt. So bleiben russische Namen in einem deutschen Roman oder ein
// japanisches Zitat im Recherche-Chat unberührt, und die Provider-Schicht braucht keine
// Buch-Einstellung. Griechisch fehlt bewusst (µ, α, β in Fach- und Sachtexten).
//
// Eingehängt in lib/ai/core.js für ollama und openai-compat (Claude driftet nicht):
// einmal wiederholen, bleibt die Schrift, die Antwort mit `foreignScript` markiert
// zurückgeben und warnen — der Aufrufer entscheidet, ein Abbruch hier nähme dem
// Komplett-Lauf nach 30 Minuten das ganze Ergebnis.

const logger = require('../../logger');

const SCRIPTS = [
  ['Han', /\p{Script=Han}/gu],
  ['Hiragana', /\p{Script=Hiragana}/gu],
  ['Katakana', /\p{Script=Katakana}/gu],
  ['Hangul', /\p{Script=Hangul}/gu],
  ['Cyrillic', /\p{Script=Cyrillic}/gu],
  ['Arabic', /\p{Script=Arabic}/gu],
  ['Hebrew', /\p{Script=Hebrew}/gu],
  ['Thai', /\p{Script=Thai}/gu],
  ['Devanagari', /\p{Script=Devanagari}/gu],
];
// Ein einzelnes Zeichen ist kein Drift (Sonderzeichen, Tippfehler im Quelltext).
const MIN_CHARS = 2;

/** Schriften, die in `output` mindestens MIN_CHARS-mal und in `input` gar nicht vorkommen. */
function foreignScripts(output, input) {
  const out = String(output || '');
  const inp = String(input || '');
  const hits = [];
  for (const [name, re] of SCRIPTS) {
    const n = (out.match(re) || []).length;
    if (n >= MIN_CHARS && !new RegExp(re.source, 'u').test(inp)) hits.push(name);
  }
  return hits;
}

// Prompt als ein String: System + alle Nachrichten (Strings oder Content-Blocks).
function _inputText(messages, systemPrompt) {
  const sys = Array.isArray(systemPrompt) ? systemPrompt.map(b => b?.text || '').join('\n') : String(systemPrompt || '');
  return `${sys}\n${JSON.stringify(messages || [])}`;
}

// Antwort als ein String: Text + Werkzeug-Argumente.
function _outputText(res) {
  const tools = Array.isArray(res?.toolUses) ? JSON.stringify(res.toolUses.map(t => t.input)) : '';
  return `${res?.text || ''}\n${tools}`;
}

const _sum = (a, b, k) => (Number(a?.[k]) || 0) + (Number(b?.[k]) || 0);

/** `call()` ausführen; enthält die Antwort eine Schrift, die im Prompt fehlt, einmal
 *  wiederholen. Tokens beider Versuche werden addiert (Ledger, Statusanzeige). */
async function withScriptGuard(call, { messages, systemPrompt, provider }) {
  const input = _inputText(messages, systemPrompt);
  const first = await call();
  const hits = foreignScripts(_outputText(first), input);
  if (!hits.length || first?.truncated) return first;
  logger.warn(`${provider}: fremde Schrift in der Antwort (${hits.join(', ')}) – Aufruf wird einmal wiederholt.`);
  const second = await call();
  const merged = {
    ...second,
    tokensIn: _sum(first, second, 'tokensIn'),
    tokensOut: _sum(first, second, 'tokensOut'),
    cacheReadIn: _sum(first, second, 'cacheReadIn'),
  };
  const still = foreignScripts(_outputText(second), input);
  if (still.length) {
    logger.warn(`${provider}: fremde Schrift auch im zweiten Versuch (${still.join(', ')}) – Antwort markiert weitergegeben.`);
    merged.foreignScript = still;
  }
  return merged;
}

module.exports = { foreignScripts, withScriptGuard };
