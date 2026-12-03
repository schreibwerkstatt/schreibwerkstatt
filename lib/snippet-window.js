'use strict';
// Ausschnitt eines Treffer-Texts um die Stelle, die zur Anfrage passt: das Fenster
// um den Satz mit den meisten Anfrage-Wörtern statt des Anfangs. Pure, ohne
// DB-/Netz-Abhängigkeit (unit-getestet in tests/unit/chat-rag-retrieval.test.js).
// Konsumenten: Buch-Chat-Werkzeug search_similar, Such-Karte (GET /search/semantic)
// und die Frisch-Abschnitte des klassischen Buch-Chats.

// Inhaltswörter der Anfrage, auf 5 Zeichen gekürzt — grobes Stemming, damit
// „Abschied"/„Abschiede"/„abschieden" dasselbe Signal geben.
function _queryStems(query) {
  return Array.from(new Set(
    String(query || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length >= 4)
      .map(w => w.slice(0, 5)),
  ));
}

/**
 * Ausschnitt eines Treffer-Chunks: passt der Chunk in `maxChars`, der ganze Chunk;
 * sonst ein Fenster um den Satz mit den meisten Anfrage-Stämmen (ohne Treffer: der
 * Chunk-Anfang — dort beginnt beim Chunking eine Satzgrenze). Pure, unit-getestet.
 * @returns {{ snippet: string, start: number, end: number }} start/end im Chunk
 */
function centeredSnippet(text, query, maxChars) {
  const t = String(text || '');
  if (t.length <= maxChars) return { snippet: t, start: 0, end: t.length };
  const stems = _queryStems(query);
  let best = null;
  if (stems.length) {
    const re = /[^.!?…]+[.!?…]*["»«“”']*\s*/gu;
    let m;
    while ((m = re.exec(t)) !== null) {
      if (!m[0]) { re.lastIndex++; continue; }
      const lc = m[0].toLowerCase();
      const score = stems.reduce((n, s) => n + (lc.includes(s) ? 1 : 0), 0);
      if (score > 0 && (!best || score > best.score)) best = { score, start: m.index, end: m.index + m[0].length };
    }
  }
  let start = 0;
  if (best) {
    const mid = Math.floor((best.start + best.end) / 2);
    start = Math.max(0, Math.min(t.length - maxChars, mid - Math.floor(maxChars / 2)));
    // Auf Wortgrenze vorrücken (nicht mitten im Wort beginnen).
    if (start > 0) {
      const sp = t.indexOf(' ', start);
      if (sp >= 0 && sp - start < 40) start = sp + 1;
    }
  }
  let end = Math.min(t.length, start + maxChars);
  if (end < t.length) {
    const sp = t.lastIndexOf(' ', end);
    if (sp > start && end - sp < 40) end = sp;
  }
  const core = t.slice(start, end).trim();
  return {
    snippet: `${start > 0 ? '…' : ''}${core}${end < t.length ? '…' : ''}`,
    start, end,
  };
}

module.exports = { centeredSnippet };
