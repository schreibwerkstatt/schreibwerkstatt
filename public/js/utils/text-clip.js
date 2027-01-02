// Fliesstext auf eine Höchstlänge kürzen: Leerraum zu einem Leerzeichen,
// getrimmt, bei Überlänge auf `max - 1` Zeichen plus «…» (Ergebnis ≤ max).
// `trimEnd: true` nimmt den Leerraum vor dem «…» weg («Wort …» → «Wort…»).
// Pure, ohne DOM — der Server lädt es über lib/esm-bridge.js#textClip.
//
// Konsumenten: Abschnitts-Chat-Prompt (prompts/page-chat.js), Chat-Verlaufsnotiz
// (lib/chat-history-note.js), Werkzeug-Anzeige der agentischen Chats
// (routes/jobs/agentic-chat/tool-view.js), SearXNG-Treffer (lib/websearch/searxng.js),
// Struktur-/Welt-Zusammenfassungen (lib/struktur-summary.js, lib/welt-summary.js),
// Druckreife-Check (lib/druckreife.js), Ideen-Kontext (lib/idea-context.js), Web-
// Werkzeuge (routes/jobs/research-web-tools.js), Plot-Prompt (prompts/plot-handwerk.js).

export function clipText(s, max, { trimEnd = false } = {}) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  // Ein Schnitt mitten im Emoji hinterliesse ein halbes Zeichen: ganz weglassen.
  const head = t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '');
  return `${trimEnd ? head.trimEnd() : head}…`;
}

// Name eines Abschnitts, Kapitels oder Buchs auf eine Zeile bringen: jeder
// Zeilenumbruch wird ein Leerzeichen. Ohne Umbruch bleibt der Name unveraendert.
// Konsumenten: Umbenennen im Browser, Schreibwege der Content-Store-Facade.
export function singleLineName(name) {
  const s = String(name ?? '');
  const parts = s.split(/[\n\r\v\f\u0085\u2028\u2029]+/);
  return parts.length < 2 ? s : parts.map(p => p.trim()).filter(Boolean).join(' ');
}
