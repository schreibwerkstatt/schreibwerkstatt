'use strict';
// Ausschnitt eines Treffer-Texts um die Stelle, die zur Anfrage passt, statt des
// Anfangs. Pure, ohne DB-/Netz-Abhängigkeit (tests/unit/snippet-window.test.mjs).
// Konsumenten: Buch-Chat-Werkzeug search_similar, Such-Karte (GET /search/semantic)
// und die Frisch-Abschnitte des klassischen Buch-Chats. Kommen
// mehrere Stellen in Frage, wählen Such-Karte und Fundstellen-Jobs
// (lib/anchor-snippet.js) nach Bedeutung: lib/snippet-rerank.js.

const { STOPWORDS } = require('./search/match-query');
const { sentenceStarts } = require('./embed-chunk');

// Wörter ohne Inhalt, die die Wortsuche nicht als Füllwort führt (dort wären sie
// ein Eingriff ins Ranking): «Streit zwischen Vater und Sohn» darf den Ausschnitt
// nicht an ein «zwischen» hängen.
const _EXTRA_FILLERS = new Set(['zwischen', 'gegen', 'ohne', 'durch', 'beim', 'seinem', 'seinen', 'seiner', 'between', 'about', 'without', 'into']);

// Inhaltswörter der Anfrage, auf 60 % (mindestens 5 Zeichen) gekürzt — grobes
// Stemming, damit „Abschied"/„Abschiede"/„abschieden" dasselbe Signal geben, ohne
// dass „beschaffen" (→ „bescha") auch „Bescheid" trifft.
function _queryStems(query) {
  return Array.from(new Set(
    String(query || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length >= 4 && !STOPWORDS.has(w) && !_EXTRA_FILLERS.has(w))
      .map(w => w.slice(0, Math.max(5, Math.floor(w.length * 0.6)))),
  ));
}

// Alle Fundstellen der Stämme, nach Position: [{ at, stem }].
function _matches(text, stems) {
  const lc = text.toLowerCase();
  const out = [];
  stems.forEach((s, stem) => {
    for (let at = lc.indexOf(s); at >= 0; at = lc.indexOf(s, at + s.length)) out.push({ at, len: s.length, stem });
  });
  return out.sort((a, b) => a.at - b.at);
}

// Fenster ab `start`: endet am letzten Satzende, das mindestens 60 % der Länge
// füllt, sonst an einer Wortgrenze.
function _windowAt(text, start, maxChars, starts) {
  let end = Math.min(text.length, start + maxChars);
  if (end < text.length) {
    const min = start + Math.floor(maxChars * 0.6);
    let sentenceEnd = -1;
    for (const s of starts) { if (s > end) break; if (s > min) sentenceEnd = s; }
    const sp = text.lastIndexOf(' ', end);
    if (sentenceEnd > 0) end = sentenceEnd;
    else if (sp > start && end - sp < 40) end = sp;
  }
  return { start, end };
}

function _cut(text, { start, end }) {
  const core = text.slice(start, end).trim();
  return { snippet: `${start > 0 ? '…' : ''}${core}${end < text.length ? '…' : ''}`, start, end };
}

// Fenster mit den meisten verschiedenen Anfrage-Wörtern, bestes zuerst; leer ohne
// Anfrage-Wort. Mehrere nur, wenn sie verschiedene Fundstellen zeigen.
function _wordWindows(t, query, maxChars) {
  const hits = _matches(t, _queryStems(query));
  if (!hits.length) return [];
  const starts = [0, ...sentenceStarts(t)];
  const candidates = [];
  // Satzanfänge, deren Fenster eine Fundstelle erreicht.
  for (const s of starts) if (hits.some(h => h.at >= s && h.at < s + maxChars)) candidates.push({ s, sentence: 1 });
  // Mitten im Satz: Fundstelle in der Fenstermitte, auf die nächste Wortgrenze vorgerückt.
  for (const h of hits) {
    const raw = Math.max(0, Math.min(t.length - maxChars, h.at - Math.floor(maxChars / 2)));
    const sp = raw > 0 ? t.indexOf(' ', raw) : -1;
    candidates.push({ s: sp >= 0 && sp < h.at ? sp + 1 : raw, sentence: 0 });
  }
  const rated = [];
  for (const c of candidates) {
    const w = _windowAt(t, c.s, maxChars, starts);
    const inside = hits.filter(h => h.at >= w.start && h.at + h.len <= w.end);
    if (!inside.length) continue;
    const distinct = new Set(inside.map(h => h.stem)).size;
    // Gleich viele Wörter: ganzer Satz vor Mitte, mehr Fundstellen, dann die
    // Fundstellen möglichst mittig (Kontext davor und danach).
    const mid = (inside[0].at + inside[inside.length - 1].at) / 2;
    rated.push({ w, inside, distinct, key: [distinct, c.sentence, inside.length, -Math.abs(mid - (w.start + w.end) / 2)] });
  }
  rated.sort((a, b) => _compareKeys(b.key, a.key));
  const picked = [];
  for (const r of rated) {
    if (r.distinct < rated[0].distinct) break;
    if (!picked.some(p => p.inside.some(h => r.inside.includes(h)))) picked.push(r);
  }
  return picked.map(r => ({ ..._cut(t, r.w), matched: r.distinct }));
}

function _compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/**
 * Ausschnitt eines Treffer-Chunks: passt der Chunk in `maxChars`, der ganze Chunk;
 * sonst das Fenster mit den meisten verschiedenen Anfrage-Wörtern. Es beginnt am
 * Satzanfang; nur wo ein Satz selbst länger ist als das Fenster, mitten im Satz —
 * das Wort steht immer im Ausschnitt. Ohne Anfrage-Wort: der Chunk-Anfang.
 * Pure, unit-getestet.
 * @returns {{ snippet: string, start: number, end: number }} start/end im Chunk
 */
function centeredSnippet(text, query, maxChars) {
  const t = String(text || '');
  if (t.length <= maxChars) return { snippet: t, start: 0, end: t.length };
  const [best] = _wordWindows(t, query, maxChars);
  if (best) return { snippet: best.snippet, start: best.start, end: best.end };
  return _cut(t, _windowAt(t, 0, maxChars, [0, ...sentenceStarts(t)]));
}

/**
 * Fenster, zwischen denen nur die Bedeutung entscheiden kann: die Stellen mit den
 * meisten Anfrage-Wörtern, ohne Anfrage-Wort die ganze Passage in Fenstern. Das
 * erste ist die Wahl von `centeredSnippet`; ein einziges = nichts zu entscheiden.
 */
function snippetCandidates(text, query, maxChars) {
  const t = String(text || '');
  if (t.length <= maxChars) return [{ snippet: t, start: 0, end: t.length }];
  const words = _wordWindows(t, query, maxChars);
  return words.length ? words : _allWindows(t, maxChars);
}

// Text in Fenster zu höchstens `maxChars` zerlegen, lückenlos, jedes ab einem
// Satzanfang (nach einem überlangen Satz ab einer Wortgrenze), mit etwa einem
// halben Fenster Überlappung.
function _allWindows(t, maxChars) {
  const starts = [0, ...sentenceStarts(t)];
  const out = [];
  let start = 0;
  while (start < t.length) {
    const w = _windowAt(t, start, maxChars, starts);
    out.push(_cut(t, w));
    if (w.end >= t.length) break;
    const next = starts.find(s => s >= start + maxChars / 2 && s <= w.end);
    const sp = t.indexOf(' ', w.end - 1);
    start = next || (sp >= 0 && sp <= w.end ? sp + 1 : w.end);
  }
  return out;
}

/** Ganze Passage in Fenstern, ohne die Anfrage-Wörter vorentscheiden zu lassen. */
function passageWindows(text, maxChars) {
  const t = String(text || '');
  return t.length <= maxChars ? [{ snippet: t, start: 0, end: t.length }] : _allWindows(t, maxChars);
}

module.exports = { centeredSnippet, snippetCandidates, passageWindows };
