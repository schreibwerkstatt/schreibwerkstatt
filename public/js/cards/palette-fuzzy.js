// Fuzzy-Match für Command-Palette. Subsequence-Score (fzf-light).
// Unicode-tolerant via toLowerCase + NFD-Diacritic-Strip.
//
// match(query, target) → { score, indices } | null
//   score: kleiner ist besser. 0 ist exakter Präfix-Match.
//   indices: Array von Match-Positionen im (originalen) target-String.
//
// highlight(target, indices) → escaped HTML mit <mark>-Tags um Treffer.

import { escHtml } from '../utils.js';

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

export function fuzzyMatch(query, target) {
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
