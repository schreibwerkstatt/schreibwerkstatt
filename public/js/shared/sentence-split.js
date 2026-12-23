// Satz- und Wortzerlegung der Stil-Metriken (lib/page-index.js#computeStyleStats)
// und der Live-Stilmarkierungen im Notebook-Editor — das eine Original für
// Browser und Server (lib/sentence-split.js lädt diese Datei per require()).
// Eigenes Modul, weil die Regeln — Abkürzungen, Ordinalzahlen, Dialog-Einschübe —
// ein eigenes Thema sind. Änderung hier ⇒ METRICS_VERSION in page-index.js
// erhöhen, sonst bleiben alte Werte in page_stats stehen.

import { TOKEN_RE } from './token-re.js';

// Abkürzungen, deren Punkt keinen Satz beendet (kleingeschrieben, ohne Punkt).
// Einbuchstabige Kürzel („z. B.", „d. h.", Initialen) fängt die Längenregel in
// sentenceRanges ab und brauchen keinen Eintrag.
const _ABBREVIATIONS = new Set([
  'usw', 'bzw', 'ca', 'dr', 'prof', 'hr', 'fr', 'frl', 'nr', 'st', 'vgl', 'evtl',
  'ggf', 'inkl', 'exkl', 'bspw', 'sog', 'mio', 'mrd', 'abs', 'art', 'jh', 'jhd',
  'chr', 'etc', 'max', 'min', 'tel', 'str', 'bzgl', 'zzgl', 'gegr', 'geb', 'gest',
  'mr', 'mrs', 'ms', 'jr', 'sr', 'vs', 'co', 'hl', 'ff', 'insb', 'allg', 'ggü',
]);
// Satzende: Terminator (auch „…"), optional schliessende Anführungszeichen/
// Klammern, danach Leerraum oder Textende.
const _SENTENCE_END_RE = /[.!?…]+["'»«“”„‘’‹›)\]]*(?=\s|$)/g;

// Satzgrenzen inkl. Offsets: [[start, end], …] in Leserichtung. EINE Zerlegung
// für Satzlängen, Satzanfänge, LIX/Flesch, die Drilldown-Beispiele und die
// Live-Stilmarkierung «lange Sätze».
// Ein Zeilenumbruch (`\n`) beendet immer einen Satz: der Stil-Index trennt
// Blöcke so (lib/html-text.js#htmlToBlockLines), und eine Überschrift ohne
// Punkt ist mit dem Absatz darunter kein gemeinsamer Satz.
// Kein Satzende ist:
//   - ein einzelner Punkt nach einer Abkürzung, einem Einzelbuchstaben oder einer
//     Zahl („z. B.", „Dr. Meier", „am 3. Mai")
//   - ein Terminator, nach dem es kleingeschrieben weitergeht — Dialog-Einschub
//     („Komm!", rief er.), Auslassung mitten im Satz („Er … ging"), Abkürzung
//     ausserhalb der Liste.
// Ein blosser Split an [.!?] machte aus jedem dieser Fälle zwei Kurzsätze und
// drückte Satzlänge, P90 und LIX systematisch nach unten.
function sentenceRanges(text) {
  const ranges = [];
  if (!text) return ranges;
  let from = 0;
  while (from <= text.length) {
    let to = text.indexOf('\n', from);
    if (to < 0) to = text.length;
    _lineSentenceRanges(text, from, to, ranges);
    from = to + 1;
  }
  return ranges;
}

function _lineSentenceRanges(full, from, to, ranges) {
  if (to <= from) return;
  const text = full.slice(from, to);
  let start = 0;
  let m;
  _SENTENCE_END_RE.lastIndex = 0;
  while ((m = _SENTENCE_END_RE.exec(text)) !== null) {
    const end = m.index + m[0].length;
    if (m[0][0] === '.' && m[0][1] !== '.') {
      const prev = /([\p{L}\d]+)$/u.exec(text.slice(Math.max(start, m.index - 24), m.index));
      const w = prev ? prev[1] : '';
      if (w && (/^\d+$/.test(w) || w.length === 1 || _ABBREVIATIONS.has(w.toLowerCase()))) continue;
    }
    const next = /^\s*(\S)/.exec(text.slice(end, end + 8));
    if (next && /\p{Ll}/u.test(next[1])) continue;
    if (/[\p{L}\d]/u.test(text.slice(start, end))) ranges.push([from + start, from + end]);
    start = end;
  }
  if (start < text.length && /[\p{L}\d]/u.test(text.slice(start))) ranges.push([from + start, from + text.length]);
}

// Wörter der Stil-Metriken: dieselbe Wortgrenze wie der Wortschatz
// (public/js/shared/token-re.js#TOKEN_RE) — Buchstaben in allen Schriften (é, à, ø),
// Kontraktionen mit innerem Apostroph als EIN Wort („don't", „geht's"). Eigenes
// RegExp-Objekt, weil der Scan über `lastIndex` läuft und den Zustand nicht mit
// dem Wortschatz teilen darf.
const STYLE_WORD_RE = new RegExp(TOKEN_RE.source, 'gu');

const _TYPO_APOSTROPHE_RE = /[’ʼ]/g;
const _ANY_APOSTROPHE_RE = /['’ʼ]/g;

/** Vergleichsform eines Stil-Worts: klein, typografischer Apostroph auf `'` gefaltet
 *  — Stopp-, Füllwortlisten und Satzanfänge führen „don't" gerade. */
function styleWordKey(raw) {
  return raw.toLowerCase().replace(_TYPO_APOSTROPHE_RE, "'");
}

/** Buchstabenzahl eines Stil-Worts ohne Apostroph (LIX: „couldn't" hat sieben). */
function styleWordLength(raw) {
  return raw.replace(_ANY_APOSTROPHE_RE, '').length;
}

export { sentenceRanges, STYLE_WORD_RE, styleWordKey, styleWordLength };
