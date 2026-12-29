'use strict';
// Antworttext einer Provider-Antwort, in der serverseitige Werkzeuge (Anthropic-
// `web_search`) gelaufen sind. Suchen und Antwort stehen dann in EINER Antwort: vor
// jeder Suche schreibt das Modell seinen Zwischenstand-Satz, erst nach der letzten die
// Antwort. `textParts` (lib/ai/claude-tool-blocks.js) liefert den Text je Abschnitt
// zwischen den Werkzeugen, samt den URLs der API-Belege.

const { ROUND_NOTE_MAX } = require('./tool-view');

const _joined = (part) => part.map(s => s.text).join('');

// Belege als cite-Marker: dasselbe Format, das das Modell in final_answer schreibt und
// das Frontend auflöst (public/js/chat/research-chat-render.js). Die Zahl ist die
// 1-basierte Position des Treffers.
function _withMarkers(part, positions, cited) {
  return part.map(({ text, urls }) => {
    const known = [...new Set(urls)].filter(u => positions.has(u));
    for (const u of known) if (!cited.includes(u)) cited.push(u);
    const core = text.trim();
    if (!known.length || !core || /<\/?cite\b/i.test(core)) return text;
    const at = text.indexOf(core);
    return `${text.slice(0, at)}<cite index="${known.map(u => positions.get(u)).join(',')}">${core}</cite>${text.slice(at + core.length)}`;
  }).join('');
}

/**
 * @param {{ text?: string, textParts?: Array<Array<{ text: string, urls: string[] }>> }} result  Provider-Antwort
 * @param {Array<{ url: string }>} webResults  Trefferdokumente des Laufs in Auftrittsreihenfolge
 * @returns {{ text: string, narration: string, citedUrls: string[], unfinished: boolean }}
 *   narration: Zwischenstände vor den Suchen. Ein längerer Abschnitt davor ist kein
 *   Zwischenstand, sondern Antwort, und bleibt im Text.
 *   unfinished: nach der letzten Suche kam nichts mehr, es gibt nur Zwischenstände.
 */
function splitServerProse(result, webResults = []) {
  const parts = result?.textParts;
  if (!Array.isArray(parts) || !parts.length) return { text: result?.text || '', narration: '', citedUrls: [], unfinished: false };
  const positions = new Map();
  webResults.forEach((r, i) => { if (r?.url && !positions.has(r.url)) positions.set(r.url, i + 1); });
  const notes = [];
  const answer = [];
  const citedUrls = [];
  parts.forEach((part, i) => {
    const plain = _joined(part).trim();
    if (!plain) return;
    if (i < parts.length - 1 && plain.length <= ROUND_NOTE_MAX) notes.push(plain);
    else answer.push(_withMarkers(part, positions, citedUrls).trim());
  });
  return { text: answer.join('\n\n'), narration: notes.join(' '), citedUrls, unfinished: !answer.length && notes.length > 0 };
}

module.exports = { splitServerProse };
