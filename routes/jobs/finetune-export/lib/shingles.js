'use strict';

// Wortfolgen (Shingles) als Zahlen: Split (lib/split.js), Absatz-Budget
// (lib/paragraph-budget.js) und Val-Überlappung vergleichen n-Wort-Folgen über
// zehntausende Samples. Als Strings (slice + join je Position) blockierte das
// den Event-Loop mehrere Sekunden; hier wird jedes Wort einmal auf eine Zahl
// abgebildet und jede Folge zu einem 53-Bit-Hash gefaltet (Map mit Zahl-
// Schlüsseln). Eine Hash-Kollision hiesse einen Scheintreffer — bei 2^53
// Werten und einigen hunderttausend Folgen pro Index praktisch ausgeschlossen;
// die exakten Prüfungen (Prompt/Antwort wörtlich) bleiben Strings.

const WORD_SPLIT = /[^\p{L}\p{N}]+/u;
const words = (s) => String(s || '').toLowerCase().split(WORD_SPLIT).filter(Boolean);

// Wort → Zahl. `add=false`: unbekannte Wörter werden -1 (eine Folge mit einem
// Wort, das im Index nie vorkommt, kann dort nicht stehen).
function makeVocab() {
  const map = new Map();
  return {
    lookup: (w) => { const id = map.get(w); return id === undefined ? -1 : id; },
    ids(ws, add) {
      const out = new Int32Array(ws.length);
      for (let i = 0; i < ws.length; i++) {
        let id = map.get(ws[i]);
        if (id === undefined) {
          if (add) { id = map.size; map.set(ws[i], id); } else id = -1;
        }
        out[i] = id;
      }
      return out;
    },
  };
}

function hashWindow(ids, start, n) {
  let h1 = 0x811c9dc5 | 0, h2 = 0x2545f491 | 0;
  for (let k = start; k < start + n; k++) {
    h1 = Math.imul(h1 ^ ids[k], 0x9e3779b1); h1 ^= h1 >>> 15;
    h2 = Math.imul(h2 ^ ids[k], 0x85ebca77); h2 ^= h2 >>> 13;
  }
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 0x1fffff);
}

// Ruft `fn(hash, start)` für jede n-Wort-Folge ohne unbekanntes Wort.
function forEachShingle(ids, n, fn) {
  let lastUnknown = -1;
  for (let i = 0; i < ids.length; i++) {
    if (ids[i] < 0) lastUnknown = i;
    const start = i - n + 1;
    if (start < 0 || lastUnknown >= start) continue;
    fn(hashWindow(ids, start, n), start);
  }
}

module.exports = { words, makeVocab, forEachShingle, hashWindow };
