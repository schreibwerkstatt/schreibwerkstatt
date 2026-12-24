// Drei-Wege-Merge INNERHALB eines Blocks (diff3 über Token) — Teil des
// Block-Merges (block-merge.js). Ändern beide Seiten denselben Absatz, aber an
// verschiedenen Stellen, mergt der Block still statt als Konflikt zu enden.
//
// Token: Tags und Entities atomar, der Text dazwischen über den einen
// Wort-Tokenizer der Diff-Ansichten (diff/word-diff.js#tokenize: Wörter,
// Whitespace-Läufe, einzelne Satzzeichen). Ausgerichtet wird je Seite per
// gewichteter LCS gegen die Basis (Wort/Tag wiegt mehr als alle Whitespace-
// Treffer zusammen, wie in word-diff.js). Ein Token der Basis, das in beiden
// Seiten unverändert steht, ist ein Ankerpunkt; zwischen zwei Ankern gewinnt die
// Seite, die geändert hat, und haben beide dasselbe geändert, gilt das.
//
// Konservativ — `null` (= Block-Konflikt) bei:
//  - beide Seiten ändern denselben Bereich zwischen zwei Ankern verschieden
//    (auch zwei Einfügungen an derselben Stelle);
//  - eine Änderung der einen und eine der anderen Seite sind nur durch
//    schwache Anker getrennt (Leerraum, Satzzeichen, Tags) — erst ein
//    unverändertes Wort trennt zwei Änderungen tragfähig (wie diff3, das
//    angrenzende Hunks als Konflikt wertet);
//  - die Eingabe ist zu gross für die quadratische Tabelle;
//  - das Ergebnis hat unausgeglichene Tags oder nicht mehr genau einen
//    äusseren Block-Tag.
// Pure und deterministisch (kein DOM).

import { tokenize as tokenizeText } from '../../diff/word-diff.js';

const MAX_CELLS = 250000;
const SPLIT_RE = /(<[^>]*>|&[#\w]+;)/;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

export function tokenizeHtml(html) {
  const out = [];
  for (const part of String(html || '').split(SPLIT_RE)) {
    if (!part) continue;
    if (part[0] === '<' || (part[0] === '&' && part.endsWith(';') && part.length > 2)) out.push(part);
    else out.push(...tokenizeText(part));
  }
  return out;
}

const _isWs = (t) => /^\s+$/.test(t);

// Gewichtete LCS: liefert für jeden Index von `a` den gematchten Index in `b`
// oder -1. null, wenn die Tabelle zu gross wird.
function _align(a, b) {
  const n = a.length;
  const m = b.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) return null;
  const HEAVY = n + m + 1;
  const w = (t) => (_isWs(t) ? 1 : HEAVY);
  // Float64 statt Uint32: HEAVY * Treffer kann 2^32 übersteigen.
  const L = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const skip = Math.max(L[i + 1][j], L[i][j + 1]);
      L[i][j] = a[i] === b[j] ? Math.max(L[i + 1][j + 1] + w(a[i]), skip) : skip;
    }
  }
  const match = new Array(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j] && L[i][j] === L[i + 1][j + 1] + w(a[i])) { match[i] = j; i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return match;
}

// Starker Anker: ein Wort (Buchstabe oder Ziffer), kein Tag, keine Entity.
const _isWord = (t) => t[0] !== '<' && t[0] !== '&' && /[\p{L}\p{N}]/u.test(t);

const _same = (x, y) => x.length === y.length && x.every((t, k) => t === y[k]);

// Tags ausgeglichen und genau ein äusserer Element-Tag um alles.
function _wellFormed(tokens) {
  const stack = [];
  let closedOuter = false;
  for (const t of tokens) {
    if (closedOuter && !_isWs(t)) return false;
    if (t[0] !== '<') { if (!stack.length && !_isWs(t)) return false; continue; }
    if (t.startsWith('<!--')) continue;
    const m = t.match(/^<\s*(\/)?\s*([a-zA-Z][\w-]*)/);
    if (!m) return false;
    const name = m[2].toLowerCase();
    if (m[1]) {
      if (stack.pop() !== name) return false;
      if (!stack.length) closedOuter = true;
    } else if (!VOID.has(name) && !/\/\s*>$/.test(t)) {
      if (!stack.length && closedOuter) return false;
      stack.push(name);
    } else if (!stack.length) {
      return false;
    }
  }
  return stack.length === 0 && closedOuter;
}

/**
 * diff3 eines Blocks. Liefert das gemergte HTML oder `null` (Konflikt).
 * Erwartet drei Varianten desselben Blocks (gleicher Tag).
 */
export function mergeInline(baseHtml, localHtml, remoteHtml) {
  const B = tokenizeHtml(baseHtml);
  const Lt = tokenizeHtml(localHtml);
  const R = tokenizeHtml(remoteHtml);
  const mL = _align(B, Lt);
  const mR = _align(B, R);
  if (!mL || !mR) return null;

  const out = [];
  let iB = 0, iL = 0, iR = 0;
  // Seite der letzten Änderung ('L' | 'R' | 'both') und ob seither ein starker
  // Anker stand: zwei Änderungen verschiedener Seiten ohne Wort dazwischen
  // gelten als dieselbe Stelle.
  let lastSide = null;
  let strongSince = false;
  for (;;) {
    if (iB < B.length && mL[iB] === iL && mR[iB] === iR) {
      if (_isWord(B[iB])) strongSince = true;
      out.push(B[iB]); iB++; iL++; iR++;
      continue;
    }
    let k = iB;
    while (k < B.length && !(mL[k] >= 0 && mR[k] >= 0)) k++;
    const endL = k < B.length ? mL[k] : Lt.length;
    const endR = k < B.length ? mR[k] : R.length;
    const cb = B.slice(iB, k);
    const cl = Lt.slice(iL, endL);
    const cr = R.slice(iR, endR);
    if (!cb.length && !cl.length && !cr.length) break;
    let side;
    if (_same(cl, cb)) { side = 'R'; out.push(...cr); }
    else if (_same(cr, cb)) { side = 'L'; out.push(...cl); }
    else if (_same(cl, cr)) { side = 'both'; out.push(...cl); }
    else return null;
    if (lastSide && !strongSince && side !== 'both' && lastSide !== 'both' && side !== lastSide) return null;
    lastSide = side;
    strongSince = false;
    iB = k; iL = endL; iR = endR;
  }
  return _wellFormed(out) ? out.join('') : null;
}
