// Darstellung eines Wort-Diffs — geteilt von allen Diff-Ansichten:
// Abschnitts-Historie, Fassungsvergleich und Fassungs-Leseansicht
// (page-revision-diff.js, HTML-String), Kommentar-Leisten («Stelle geändert»,
// Änderungsvorschläge über suggestion-diff.js, auch im Share-Reader),
// Konflikt-Auflösung aller drei Editoren (editor/shared/conflict-diff.js) und
// die Vorschlagskarten von Abschnitts-, Plot- und Ideen-Chat (Alpine-Templates).
//
// Ein Teile-Modell, eine Markierung: `{ t: 'eq'|'del'|'add', v, c }`, `c` ist
// die CSS-Klasse (components/diff-marks.css). Templates binden `:class="part.c"`
// und `x-text="part.v"`; HTML-Konsumenten nehmen partsToHtml (escaped).
//
// Pure — kein DOM, kein Alpine.

import { escHtml } from '../utils/escape.js';
import { wordDiff } from './word-diff.js';
import { readableParts } from './sentence-diff.js';

// Rand-Whitespace einer Änderung steht ausserhalb der Marke, sonst läuft
// Hinterlegung und Strich über die Lücke. Reine Satzzeichen (`"` → `«`)
// bekommen `diff-mark--punct` — ein Durchstreich-Strich auf halber Höhe liegt
// unter einem hochgestellten Anführungszeichen und liest sich als Abstand statt
// als Löschung; dort markiert die Hinterlegung allein.
function _mark(p, out) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(p.v);
  if (!m[2]) { out.push({ t: p.t, v: p.v, c: _cls(p.t, false) }); return; }
  if (m[1]) _eq(m[1], out);
  out.push({ t: p.t, v: m[2], c: _cls(p.t, !/[\p{L}\p{N}]/u.test(m[2])) });
  if (m[3]) _eq(m[3], out);
}

// Gleichtext an einen vorangehenden Gleichtext hängen statt ein neues Stück
// anzufangen (abgespaltener Rand-Whitespace, gefilterte Gegenseite).
function _eq(v, out) {
  const last = out[out.length - 1];
  if (last?.t === 'eq') last.v += v;
  else out.push({ t: 'eq', v, c: '' });
}

function _cls(t, punct) {
  const base = t === 'del' ? 'diff-del' : t === 'add' ? 'diff-add' : '';
  return punct && base ? `${base} diff-mark--punct` : base;
}

/**
 * Teile für eine Ansicht: `side` 'old' (eq + del), 'new' (eq + add) oder
 * 'both' (alles, Lesefluss). Erst filtern, dann markieren — sonst stünde der
 * Rand-Whitespace einer Löschung als Gleichtext in der Neu-Spalte.
 * @param {Array<{t:string,v:string}>|null} parts
 * @param {'old'|'new'|'both'} [side]
 * @returns {Array<{t:string,v:string,c:string}>|null}
 */
export function markParts(parts, side = 'both') {
  if (!parts) return null;
  const out = [];
  for (const p of parts) {
    if (side === 'old' && p.t === 'add') continue;
    if (side === 'new' && p.t === 'del') continue;
    if (p.t === 'eq') _eq(p.v, out);
    else _mark(p, out);
  }
  return out;
}

// Satzgrenze: hinter Satzzeichen (samt schliessender Anfuehrung/Klammer) und
// dem Whitespace danach. Split per Lookbehind — die Stuecke ergeben
// aneinandergehaengt wieder genau den Text.
const SENTENCE_SPLIT = /(?<=[.!?…]["'»«›‹”“’‘)\]]*\s+)/u;
// Deckel der Satz-Tabelle (wie MAX_CELLS in word-diff.js).
const MAX_SENTENCE_CELLS = 250000;

function _push(out, t, v) {
  if (!v) return;
  const last = out[out.length - 1];
  if (last && last.t === t) last.v += v;
  else out.push({ t, v });
}

function _chunkParts(a, b, diffLib) {
  const sub = wordDiff(a, b);
  if (sub) return sub;
  if (typeof diffLib?.diffWords === 'function') {
    return diffLib.diffWords(a, b).map(p => ({ t: p.added ? 'add' : p.removed ? 'del' : 'eq', v: p.value }));
  }
  return [{ t: 'del', v: a }, { t: 'add', v: b }];
}

// Absatz zu gross fuer die Wort-Tabelle: erst Saetze per LCS einander
// zuordnen, dann jede geaenderte Strecke Wort fuer Wort — dieselbe
// Tokenisierung wie bei kurzen Absaetzen. `null`, wenn auch die Satz-Tabelle
// zu gross waere.
function _sentenceWordDiff(a, b, diffLib) {
  const x = String(a ?? '').split(SENTENCE_SPLIT).filter(Boolean);
  const y = String(b ?? '').split(SENTENCE_SPLIT).filter(Boolean);
  const n = x.length;
  const m = y.length;
  if ((n + 1) * (m + 1) > MAX_SENTENCE_CELLS) return null;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  const out = [];
  let del = '';
  let add = '';
  const flush = () => {
    if (del || add) for (const p of _chunkParts(del, add, diffLib)) _push(out, p.t, p.v);
    del = '';
    add = '';
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { flush(); _push(out, 'eq', x[i]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) del += x[i++];
    else add += y[j++];
  }
  while (i < n) del += x[i++];
  while (j < m) add += y[j++];
  flush();
  return out;
}

/**
 * Wort-Diff zweier Klartexte als Teile. Ist ein Text fuer die LCS-Tabelle von
 * wordDiff zu gross, gleicht er erst Saetze ab und vergleicht nur die
 * geaenderten Saetze Wort fuer Wort. `diffLib` (jsdiff, optional) springt nur
 * ein, wo auch ein einzelner geaenderter Satzbereich zu gross ist; ohne diffLib
 * steht dieser Bereich dann als Ganzes geloescht/neu.
 */
export function wordParts(a, b, diffLib = null) {
  const parts = wordDiff(a, b);
  if (parts) return parts;
  const chunked = _sentenceWordDiff(a, b, diffLib);
  if (chunked) return chunked;
  if (typeof diffLib?.diffWords !== 'function') return null;
  return diffLib.diffWords(a, b).map(p => ({ t: p.added ? 'add' : p.removed ? 'del' : 'eq', v: p.value }));
}

/**
 * Markierte Teile beider Seiten im Lesefluss — für die Chat-/Profil-Vorschlags-
 * karten. Umgeschriebene Sätze stehen als Ganzes alt → neu (sentence-diff.js).
 */
export function diffParts(a, b) {
  return markParts(readableParts(wordDiff(a, b)), 'both');
}

/**
 * Markierte Teile → HTML. Änderungen als `<del>`/`<ins>`, Gleichtext als
 * `<span class="eqClass">` oder, ohne eqClass, als blosser Text.
 */
export function partsToHtml(parts, eqClass = '') {
  let html = '';
  for (const p of parts || []) {
    const v = escHtml(p.v);
    if (p.t === 'del') html += `<del class="${p.c}">${v}</del>`;
    else if (p.t === 'add') html += `<ins class="${p.c}">${v}</ins>`;
    else html += eqClass ? `<span class="${eqClass}">${v}</span>` : v;
  }
  return html;
}
