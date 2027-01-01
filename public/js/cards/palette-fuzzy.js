// Fuzzy-Match für Command-Palette. Subsequence-Score (fzf-light).
// Unicode-tolerant via toLowerCase + NFD-Diacritic-Strip.
//
// match(query, target) → { score, indices } | null
//   score: kleiner ist besser. 0 ist exakter Präfix-Match.
//   indices: Array von Match-Positionen im (originalen) target-String.
//
// highlight(target, indices) → escaped HTML mit <mark>-Tags um Treffer.

import { escHtml } from '../utils/escape.js';

const COMBINING = /\p{M}/gu;

function normalize(s) {
  return s.normalize('NFD').replace(COMBINING, '').toLowerCase();
}

// Wie normalize, plus Rückabbildung jeder Position auf ihren Index im
// Original. normalize kann die Länge ändern (zerlegte Umlaute aus NFD-Quellen
// schrumpfen, 'İ' wird zu zwei Zeichen) — die Highlight-Indices müssen aber
// auf den angezeigten String zeigen.
function normalizeMapped(s) {
  let text = '';
  const map = [];
  for (let i = 0; i < s.length;) {
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const norm = normalize(ch);
    for (let k = 0; k < norm.length; k++) map.push(i);
    text += norm;
    i += ch.length;
  }
  return { text, map };
}

const WORD_BOUNDARY = /[\s\-_/.,:;()[\]{}]/;

// Buchstabenfolge in Eingabe-Reihenfolge; bei mehreren Wörtern
// gewinnt die Wortsuche, wenn sie besser passt («meier urs» → «Urs Meier»).
export function fuzzyMatch(query, target) {
  const seq = sequenceMatch(query, target);
  const words = wordsMatch(queryWords(query), [target]);
  if (!words) return seq;
  return !seq || words.score < seq.score ? { score: words.score, indices: words.indices } : seq;
}

export function queryWords(query) {
  return (query || '').trim().split(/\s+/).filter(Boolean);
}

// Mehrere Wörter in beliebiger Reihenfolge: jedes muss am Wortanfang eines der
// Felder stehen. Feld 0 ist das Label — nur dessen Positionen gehen in
// `indices`; Treffer in weiteren Feldern kosten `penalty`. null unter zwei
// Wörtern oder sobald eines fehlt.
export function wordsMatch(words, fields, penalty = 0) {
  if (words.length < 2) return null;
  let score = 0;
  let inLabel = 0;
  const indices = new Set();
  for (const w of words) {
    let best = null;
    fields.forEach((f, i) => {
      if (!hasWordPrefix(w, f)) return;
      const m = sequenceMatch(w, f);
      const s = m.score + (i ? penalty : 0);
      if (!best || s < best.score) best = { score: s, indices: i ? [] : m.indices, label: !i };
    });
    if (!best) return null;
    score += best.score;
    if (best.label) inLabel++;
    for (const i of best.indices) indices.add(i);
  }
  return { score, indices: [...indices].sort((a, b) => a - b), inLabel };
}

function sequenceMatch(query, target) {
  if (!query) return { score: 0, indices: [] };
  if (!target) return null;
  // Leerzeichen trennen nur Wörter der Eingabe, sie müssen nicht wörtlich im
  // Ziel stehen: «plot w» findet «Plot-Werkstatt», «figuren » noch «Figuren».
  // Der Wortgrenzen-Bonus unten belohnt den Wortanfang trotzdem.
  const q = normalize(query).replace(/\s+/g, '');
  const { text: t, map } = normalizeMapped(target);
  if (!q.length) return { score: 0, indices: [] };

  // Greedy-Scan ab Startposition `start`. Greedy ist nach dem ersten Match ok —
  // problematisch ist nur die Wahl des ersten q[0]: ein früheres q[0] mitten im
  // Wort verbaut die spätere Word-Boundary + Consecutive-Kette. Darum probieren
  // wir alle q[0]-Positionen und nehmen das beste Ergebnis.
  function scanFrom(start) {
    const indices = [];
    let qi = 0;
    let prevMatch = -2;
    let score = 0;
    let firstMatch = -1;
    for (let ti = start; ti < t.length && qi < q.length; ti++) {
      if (t[ti] !== q[qi]) continue;
      indices.push(ti);
      if (firstMatch < 0) firstMatch = ti;
      if (prevMatch === ti - 1) score -= 5;
      else score += (ti - prevMatch - 1);
      const before = ti === 0 ? '' : t[ti - 1];
      if (ti === 0 || WORD_BOUNDARY.test(before)) score -= 3;
      prevMatch = ti;
      qi++;
    }
    if (qi < q.length) return null;
    score += firstMatch * 0.5;
    score += t.length * 0.05;
    return { score, indices };
  }

  let best = null;
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== q[0]) continue;
    const r = scanFrom(i);
    if (!r) break; // ab hier keine vollständige Sequenz mehr möglich
    if (!best || r.score < best.score) best = r;
  }
  if (!best) return null;
  return { score: best.score, indices: [...new Set(best.indices.map(i => map[i]))] };
}

// Güte eines Treffers im Text: 'exact' (ganzer Text), 'word' (ganzes Wort bzw.
// ganze Wortfolge), 'prefix' (Wortanfang), 'inner' (zusammenhängend mitten im
// Wort) oder null (höchstens verstreute Buchstaben).
export function matchKind(query, target) {
  if (!query || !target) return null;
  const q = normalize(query).trim();
  const t = normalize(target).trim();
  if (!q) return null;
  if (t === q) return 'exact';
  let kind = null;
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + 1)) {
    if (i > 0 && !WORD_BOUNDARY.test(t[i - 1])) { kind ||= 'inner'; continue; }
    const end = i + q.length;
    if (end === t.length || WORD_BOUNDARY.test(t[end])) return 'word';
    kind = 'prefix';
  }
  return kind;
}

// Tippfehler-Treffer, erst ab TYPO_MIN_LENGTH Zeichen und nur als Rückfall,
// wenn sonst nichts passt: Eingabe gegen den Anfang jedes Wortes (Trennzeichen
// zählen nicht), ein Fehler erlaubt, ab TYPO_TWO_LENGTH zwei. Der erste
// Buchstabe muss stimmen — sonst passt eine kurze Eingabe auf fast jedes Wort.
export const TYPO_MIN_LENGTH = 5;
const TYPO_TWO_LENGTH = 8;
const SEPARATORS = new RegExp(WORD_BOUNDARY.source, 'g');

export function typoMatch(query, target) {
  if (!query || !target) return null;
  const q = normalize(query).replace(SEPARATORS, '');
  if (q.length < TYPO_MIN_LENGTH) return null;
  const max = q.length >= TYPO_TWO_LENGTH ? 2 : 1;
  const t = normalize(target);
  let best = Infinity;
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== q[0] || (i > 0 && !WORD_BOUNDARY.test(t[i - 1]))) continue;
    const tail = t.slice(i).replace(SEPARATORS, '').slice(0, q.length + max);
    if (tail.length >= q.length - max) best = Math.min(best, prefixDistance(q, tail));
  }
  return best <= max ? { score: best * 10 + t.length * 0.05, indices: [] } : null;
}

// Kleinster Abstand (Einfügen, Löschen, Ersetzen, Nachbarn vertauschen)
// zwischen `q` und irgendeinem Anfang von `t`.
function prefixDistance(q, t) {
  let prev2 = null;
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= q.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      const same = q[i - 1] === t[j - 1];
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && q[i - 1] === t[j - 2] && q[i - 2] === t[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
    }
    prev2 = prev;
    prev = cur;
  }
  return Math.min(...prev);
}

// Steht die Query zusammenhängend an einem Wortanfang des Targets? Gate für
// Sekundärtexte (Beschreibung, Gruppe, Aliasse): eine Fuzzy-Subsequenz ist in
// einer langen Beschreibung fast immer erfüllt — "rot" träfe so ein Viertel
// aller Karten, ohne dass eines der Wörter mit "rot" beginnt.
export function hasWordPrefix(query, target) {
  if (!query || !target) return false;
  const q = normalize(query).trim();
  const t = normalize(target);
  if (!q) return false;
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + 1)) {
    if (i === 0 || WORD_BOUNDARY.test(t[i - 1])) return true;
  }
  return false;
}

// Zeichen, die zum vorigen gehören: kombinierende Akzente (zerlegte Umlaute)
// und die zweite Hälfte eines Surrogat-Paars. Ein <mark> dazwischen risse sie
// auseinander.
const TAIL = /[\p{M}\uDC00-\uDFFF]/u;

export function highlight(target, indices) {
  if (!indices || !indices.length) return escHtml(target);
  let out = '';
  let last = 0;
  const idxSet = new Set(indices);
  for (let i = 0; i < target.length; i++) {
    if (!idxSet.has(i)) continue;
    if (i > last) out += escHtml(target.slice(last, i));
    let j = i;
    while (j < target.length && (idxSet.has(j) || (j > i && TAIL.test(target[j])))) j++;
    out += '<mark class="palette-mark">' + escHtml(target.slice(i, j)) + '</mark>';
    last = j;
    i = j - 1;
  }
  if (last < target.length) out += escHtml(target.slice(last));
  return out;
}
