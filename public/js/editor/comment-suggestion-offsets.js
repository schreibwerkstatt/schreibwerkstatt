// Änderungsvorschlag an den Offsets seines Ankers einsetzen — Teil von
// comment-suggestion.js, pure DOM-Rechnung auf einem inerten Block.
//
// Steht das Zitat noch genau an `anchor_start/end`, ist die gemeinte Stelle
// eindeutig, auch wenn der Text im Block mehrfach vorkommt oder über einen
// Zeilenumbruch bzw. eine Formatgrenze mitten im Wort läuft (dort findet die
// Textsuche nichts). Es ist dieselbe Stelle, die share-anchor.js#locateRange in
// der Leiste markiert. Geändert wird nur der Teil zwischen dem gemeinsamen
// Anfang und Ende von Zitat und Ersatz — was gleich bleibt, behält Auszeichnung,
// Umbrüche und Quellen-Chips.

import { CITE_SEL } from '../sources/cite-html.js';
import { XREF_SEL } from '../xrefs/xref-html.js';

const WORD = /[\p{L}\p{N}]/u;
const ATOMIC_SEL = `${CITE_SEL}, ${XREF_SEL}`;
const KEEP_EMPTY_SEL = 'td, th, caption, figcaption';

/** Steht das Zitat unverändert an den Offsets des Ankers? */
export function quoteAtOffsets(text, { quote, start, end }) {
  return !!quote && Number.isInteger(start) && Number.isInteger(end) && end > start && text.slice(start, end) === quote;
}

/** Kommt `needle` als ganzes Wort bzw. ganze Wortfolge an `at` in `text` vor? */
function wholeWordAt(text, needle, at) {
  const last = at + needle.length;
  const cut = (a, b) => !!a && !!b && WORD.test(a) && WORD.test(b);
  return !cut(text[at - 1], needle[0]) && !cut(needle[needle.length - 1], text[last]);
}

// So weit darf ein kurzer Ersatz vom Anker entfernt stehen, um als «schon
// übernommen» zu gelten: «an» kommt in jedem Absatz irgendwo vor, ein langer
// Satz nur dort, wo er eingesetzt wurde.
const SHORT = 20;
const NEAR = 40;
/** Kurze Stelle: ein anderes Vorkommen im Absatz ist wahrscheinlich ein anderes Wort. */
export const isShort = (s) => s.length < SHORT;

/** Steht der Ersatz schon genau an der Stelle des Ankers? Dort sucht ein zweites
 *  «Übernehmen» sonst das nächste Vorkommen des Zitats. Ist der Ersatz nur der
 *  Anfang des Zitats («Haus, Hof» → «Haus»), steht er dort auch vorher. */
export function replacementAtAnchor(text, { quote, start, end }, replacement) {
  if (!replacement.trim() || !Number.isInteger(start) || text.slice(start, start + replacement.length) !== replacement) return false;
  if (quoteAtOffsets(text, { quote, start, end }) && quote.startsWith(replacement)) return false;
  return wholeWordAt(text, replacement, start);
}

/** Steht `needle` höchstens NEAR Zeichen von `start` entfernt? (Leerraum zählt einfach.) */
export function standsNear(text, needle, start) {
  const squash = (s) => s.replace(/\s+/g, ' ');
  const t = squash(text);
  const n = squash(needle);
  for (let i = t.indexOf(n); i >= 0; i = t.indexOf(n, i + 1)) if (Math.abs(i - start) <= NEAR) return true;
  return false;
}

/** Ändert der Vorschlag am Anker nur Leerraum? Nicht, wenn er dabei den Rand der
 *  Markierung weglässt und dadurch zwei Wörter verklebte (spacingAnchor). */
export function spacingOnly(text, { quote, start, end, replacement }) {
  if (quote === replacement || !replacement.trim() || !quoteAtOffsets(text, { quote, start, end })) return false;
  if (quote.replace(/\s+/g, '') !== replacement.replace(/\s+/g, '')) return false;
  const glued = (edge, repl, outside) => /\s/.test(edge) && !/\s/.test(repl) && !!outside && !/\s/.test(outside);
  return !glued(quote[0], replacement[0], text[start - 1]) && !glued(quote.at(-1), replacement.at(-1), text[end]);
}

/** Leerraum am Rand der Markierung (Doppelklick unter Windows) gehört nicht zur
 *  Stelle: Anker und Ersatz ohne ihn, der Text behält seinen. */
export function trimAnchorEdges({ quote, start, end, replacement }) {
  const lead = quote.length - quote.trimStart().length;
  const trail = quote.length - quote.trimEnd().length;
  let repl = replacement;
  if (lead) repl = repl.trimStart();
  if (trail) repl = repl.trimEnd();
  return {
    quote: quote.trim(),
    start: Number.isInteger(start) ? start + lead : start,
    end: Number.isInteger(end) ? end - trail : end,
    replacement: repl,
  };
}

/** Anker einer reinen Leerraum-Korrektur, sonst null: mit dem Rand der Markierung, wo er
 *  mitgemeint ist («der  Hund»), sonst ohne («so dass » → «sodass»). Hat sich die Stelle
 *  verschoben, zählt das eine wörtliche Vorkommen, ein kurzes nur nahe am Anker. */
export function spacingAnchor(text, anchor) {
  for (const a of [anchor, trimAnchorEdges(anchor)]) {
    if (!a.quote) continue;
    let at = a;
    if (!quoteAtOffsets(text, a)) {
      const i = text.indexOf(a.quote);
      if (i < 0 || text.indexOf(a.quote, i + 1) >= 0) continue;
      if (Number.isInteger(a.start) && isShort(a.quote) && !standsNear(text, a.quote, a.start)) continue;
      at = { ...a, start: i, end: i + a.quote.length };
    }
    if (spacingOnly(text, at)) return at;
  }
  return null;
}

/** Ist ausserhalb des Ankers alles gleich geblieben? */
export function changedOnlyAtAnchor(before, after, { start, end }) {
  const tail = before.slice(end);
  return after.slice(0, start) === before.slice(0, start)
    && after.length >= start + tail.length && after.slice(after.length - tail.length) === tail;
}

/** Steht der Ersatztext als ganze Wortfolge (und, wenn kurz, nahe am Anker) im Block? */
export function replacementStands(text, replacement, start) {
  const squash = (s) => String(s || '').replace(/\s+/g, ' ');
  const t = squash(text);
  const needle = squash(replacement).trim();
  if (!needle) return false;
  for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + 1)) {
    if (!wholeWordAt(t, needle, i)) continue;
    if (needle.length >= SHORT || !Number.isInteger(start) || Math.abs(i - start) <= NEAR) return true;
  }
  return false;
}

// Bereich [from, to) des Zitats, der sich wirklich ändert, und der Text dafür.
function changedSpan(quote, replacement) {
  const max = Math.min(quote.length, replacement.length);
  let pre = 0;
  while (pre < max && quote[pre] === replacement[pre]) pre++;
  let post = 0;
  while (post < max - pre && quote[quote.length - 1 - post] === replacement[replacement.length - 1 - post]) post++;
  // Kein Schnitt mitten in ein Surrogatpaar (Emoji).
  const low = (c) => c >= 0xdc00 && c <= 0xdfff;
  if (pre > 0 && (low(quote.charCodeAt(pre)) || low(replacement.charCodeAt(pre)))) pre--;
  if (post > 0 && low(quote.charCodeAt(quote.length - post))) post--;
  return { from: pre, to: quote.length - post, text: replacement.slice(pre, replacement.length - post) };
}

// Beim Streichen fällt ein Leerraum mit weg, sonst blieben zwei hintereinander
// bzw. einer vor dem Satzzeichen oder am Blockrand stehen.
function widenDeletion(text, a, b) {
  const space = (c) => c === ' ' || c === ' ';
  const before = text[a - 1];
  const after = text[b];
  if (space(after) && (a === 0 || space(before))) return [a, b + 1];
  if (space(before) && (after === undefined || /[.,;:!?…)»“]/.test(after))) return [a - 1, b];
  return [a, b];
}

function textNodes(root) {
  const out = [];
  let at = 0;
  const walk = (el) => {
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { out.push({ node: n, at, end: at + n.nodeValue.length }); at += n.nodeValue.length; }
      else if (n.nodeType === 1) { out.push({ el: n, at }); walk(n); }
    }
  };
  walk(root);
  return out;
}

/**
 * Setzt `replacement` an den Offsets ein (verändert `block`). Aufrufer hat mit
 * `quoteAtOffsets` geprüft. Liefert true, oder false, wenn die Änderung einen
 * Quellen-Chip, Querverweis oder ein Bild träfe — dann ist nichts verändert.
 */
export function replaceAtOffsets(block, { quote, start, replacement }) {
  const text = block.textContent;
  const span = changedSpan(quote, replacement);
  let a = start + span.from;
  let b = start + span.to;
  if (a === b && !span.text) return false;
  if (!span.text) [a, b] = widenDeletion(text, a, b);

  const parts = textNodes(block);
  const touched = parts.filter(p => p.node && p.at < b && p.end > a);
  const atomic = (n) => !!n.parentNode?.closest?.(ATOMIC_SEL);
  // Reine Einfügung: an den Text davor anhängen, sonst vor den dahinter.
  const host = touched[0]
    || parts.filter(p => p.node && !atomic(p.node) && p.at <= a && p.end >= a)[0];
  if (!host || touched.some(p => atomic(p.node))) return false;
  const inside = parts.filter(p => p.el && p.at > a && p.at < b && !p.el.childNodes.length);
  if (inside.some(p => p.el.tagName !== 'BR')) return false;

  for (const p of inside) p.el.remove();
  for (const p of parts) {
    if (!p.node || (p !== host && !touched.includes(p))) continue;
    const v = p.node.nodeValue;
    const lo = Math.max(0, a - p.at);
    const hi = Math.max(lo, Math.min(v.length, b - p.at));
    p.node.nodeValue = v.slice(0, lo) + (p === host ? span.text : '') + v.slice(hi);
  }
  // Leer gewordene Auszeichnung (<em></em>) fällt mit weg, eine Tabellenzelle
  // oder Legende bleibt (sonst verrutschen die Spalten).
  for (const p of touched) {
    let el = p.node.parentNode;
    while (el && el !== block && !el.matches(KEEP_EMPTY_SEL) && !el.textContent && !el.querySelector('img, br')) {
      const up = el.parentNode;
      el.remove();
      el = up;
    }
  }
  return true;
}
