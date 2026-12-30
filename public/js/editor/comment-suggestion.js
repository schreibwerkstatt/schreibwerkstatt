// Änderungsvorschlag eines Reviewers (Share-Link, Review-Modus) in den
// Abschnitt übernehmen — pure Rechnung, kein Netz, kein Karten-State.
// Konsumenten: der geteilte Leisten-Kern (comment-rail-core.js) für beide
// Owner-Oberflächen (Notebook-Leseansicht + Bucheditor). Der Share-Reader
// übernimmt nie (Leser-Seite).
//
// Regeln (docs/share-link.md → „Änderungsvorschläge"):
//   - Ersetzt wird nur INNERHALB des verankerten Blocks (`data-bid`): ein
//     gleichlautender Satz in einem anderen Absatz bleibt unangetastet.
//   - Die markierte Stelle muss eindeutig sein: sie steht unverändert an den
//     Offsets des Ankers (comment-suggestion-offsets.js), oder sie kommt im
//     Block GENAU EINMAL vor. Kein Treffer (Text seither geändert) und mehrere
//     ohne passende Offsets (welcher war gemeint?) sind ein Abbruch, keine
//     Wahl — der Autor entscheidet dann von Hand. Ausnahme: fehlt die Stelle,
//     steht aber der Ersatztext als ganze Wortfolge genau einmal im Block
//     (kurze nur nahe am Anker), ist der Vorschlag schon übernommen
//     (`alreadyApplied`) — nur Status setzen.
//   - Leerer Ersatz = Streichung: die Stelle fällt samt einem Leerraum weg, ein
//     dadurch leerer Block ganz. Ist sie nicht mehr eindeutig auffindbar, gilt
//     sie als verändert, nicht automatisch als schon gestrichen.
//   - Eingesetzt wird Klartext (`replaceInHtml` maskiert), nie Markup aus dem
//     öffentlichen Reader; eine Stelle, die einen Quellen-Chip oder Querverweis
//     umschliesst, blockt `replaceInHtml` selbst.
//   - Word-Rückläufer (docs/word-review.md) kennen drei weitere Arten:
//     `insert_after`/`insert_before` (neue Absätze hinter/vor dem Block) und
//     `delete_block`.

import { countInHtml, replaceInHtml, escHtml } from '../utils.js';
import {
  quoteAtOffsets, replaceAtOffsets, replacementStands,
  replacementAtAnchor, spacingAnchor, trimAnchorEdges, changedOnlyAtAnchor, isShort, standsNear,
} from './comment-suggestion-offsets.js';

const normText = (t) => String(t || '').replace(/\s+/g, ' ').trim();

// Word-Rücklauf (docs/word-review.md), Art «neuer Absatz»: Absätze (durch
// Leerzeile getrennt) als Klartext-<p> hinter dem Ankerblock. Schon da, wenn
// die Folgeblöcke genau diese Texte tragen. data-bid vergibt der Speicherpfad
// — ein Absatz ohne ID direkt hinter dem Block ist darum einer, den ein
// früherer Vorschlag desselben ungespeicherten Durchgangs eingesetzt hat
// («Alle annehmen»): der nächste Vorschlag am selben Block setzt sich dahinter,
// sonst kämen mehrere Einfügungen in umgekehrter Reihenfolge an.
const inserted = (el) => el && el.tagName === 'P' && !el.hasAttribute('data-bid');
const linesAt = (start, lines) => {
  let next = start;
  return lines.every((line) => { const ok = next && normText(next.textContent) === normText(line); next = next?.nextElementSibling; return ok; });
};
// Geschützte Leerzeichen gehören zum Text («S. 12») und bleiben stehen.
const splitLines = (replacement) => String(replacement || '').split(/\n{2,}/)
  .map((line) => line.replace(/[^\S\u00a0\u202f]+/g, ' ').trim()).filter(Boolean);
const plainP = (block, line) => { const p = block.ownerDocument.createElement('p'); p.textContent = line; return p; };
function insertAfter(block, replacement, root) {
  const lines = splitLines(replacement);
  if (!lines.length) return { reason: 'blocked' };
  let anchor = block;
  while (inserted(anchor.nextElementSibling)) {
    if (linesAt(anchor.nextElementSibling, lines)) return { reason: 'alreadyApplied' };
    anchor = anchor.nextElementSibling;
  }
  if (linesAt(anchor.nextElementSibling, lines)) return { reason: 'alreadyApplied' };
  for (const line of lines) {
    const p = plainP(block, line);
    anchor.after(p);
    anchor = p;
  }
  return { html: root.innerHTML };
}

// Art «neuer Absatz davor» (Einfügung nach einem Kapitel-/Abschnittstitel):
// Klartext-<p> direkt vor dem Ankerblock. Jeder weitere Vorschlag desselben
// Durchgangs setzt sich ebenfalls direkt davor, also hinter die früher
// eingefügten — Anlage-Reihenfolge = Text-Reihenfolge. Schon da, wenn die
// Absätze unmittelbar vor dem Block oder in der Reihe ID-loser Absätze davor
// stehen.
function insertBefore(block, replacement, root) {
  const lines = splitLines(replacement);
  if (!lines.length) return { reason: 'blocked' };
  let el = block.previousElementSibling;
  for (let steps = 0; el && (steps < lines.length || inserted(el)); steps++, el = el.previousElementSibling) {
    if (linesAt(el, lines)) return { reason: 'alreadyApplied' };
  }
  for (const line of lines) block.before(plainP(block, line));
  return { html: root.innerHTML };
}

/**
 * @param {string} pageHtml  aktueller Abschnitt (frisch geladen)
 * @param {{ bid: string, quote: string, start?: number, end?: number, replacement: string, kind?: 'replace'|'insert_after'|'insert_before'|'delete_block' }} s
 * @returns {{ html: string, delta?: number } | { reason: 'blockGone'|'quoteGone'|'ambiguous'|'blocked'|'alreadyApplied' }}
 */
export function applySuggestionToHtml(pageHtml, { bid, quote, start = null, end = null, replacement, kind = 'replace' }) {
  // Inertes Dokument: kein Bild lädt, kein Handler läuft (anders als ein
  // <div> im Live-Dokument), und innerHTML spiegelt jede Änderung zurück.
  const doc = document.implementation.createHTMLDocument('');
  const root = doc.body;
  root.innerHTML = String(pageHtml || '');
  let block = null;
  try { block = root.querySelector(`[data-bid="${CSS.escape(String(bid || ''))}"]`); } catch { block = null; }
  // Absatz löschen: ist er schon weg, ist der Vorschlag übernommen (nicht, wenn sein
  // Text in einem anderen Absatz weitersteht, z. B. verschmolzen); sonst nur, wenn er
  // noch genau den markierten Text trägt.
  if (kind === 'delete_block') {
    if (!block) return { reason: normText(quote) && normText(root.textContent).includes(normText(quote)) ? 'blockGone' : 'alreadyApplied' };
    if (normText(block.textContent) !== normText(quote)) return { reason: 'quoteGone' };
    block.remove();
    return { html: root.innerHTML };
  }
  if (!block) return { reason: 'blockGone' };
  if (kind === 'insert_after') return insertAfter(block, replacement, root);
  if (kind === 'insert_before') return insertBefore(block, replacement, root);
  if (!String(quote || '').trim()) return { reason: 'quoteGone' };
  // Reine Leerraum-Korrektur («der  Hund» → «der Hund»): die Vergleiche unten
  // sehen über Leerraum hinweg und hielten sie für schon übernommen.
  const spacing = spacingAnchor(block.textContent, { quote: String(quote), start, end, replacement: String(replacement ?? '') });
  if (spacing) {
    const before = block.textContent.length;
    if (!replaceAtOffsets(block, spacing)) return { reason: 'blocked' };
    return { html: root.innerHTML, delta: block.textContent.length - before };
  }
  const anchor = trimAnchorEdges({ quote: String(quote), start, end, replacement: String(replacement ?? '') });
  const { quote: needle, replacement: repl } = anchor;
  const blockHtml = block.outerHTML;
  const n = countInHtml(blockHtml, needle);
  // Ersatztext steht schon genau einmal da (von Hand übernommen oder ein
  // früherer Versuch hat gespeichert, aber den Status nicht gesetzt): dann nur
  // den Entscheid festhalten, nichts ersetzen. Enthält der Ersatztext die Stelle
  // selbst («Mann» → «alte Mann»), steht sie danach weiter im Block — sie zählt
  // dann als übernommen, wenn jedes Vorkommen im eingesetzten Text liegt;
  // sonst setzte ein zweites «Übernehmen» den Ersatz noch einmal ein.
  const text = block.textContent;
  const exact = quoteAtOffsets(text, anchor);
  if (replacementAtAnchor(text, anchor, repl)) return { reason: 'alreadyApplied' };
  if (repl.trim() && countInHtml(blockHtml, repl) === 1 && replacementStands(text, repl, anchor.start)
      && n === countInHtml(escHtml(repl), needle)) return { reason: 'alreadyApplied' };
  if (n === 0 && !exact) {
    // Auch eine Streichung nur dann als erledigt gelten lassen, wenn ihr Ergebnis
    // nachweisbar ist — ein fehlendes Zitat in einem umgeschriebenen Absatz reicht nicht.
    return { reason: 'quoteGone' };
  }
  if (n > 1 && !exact) return { reason: 'ambiguous' };
  // Verschobener Anker: ein kurzes Wort anderswo im Absatz ist eher ein anderes
  // (die Stelle selbst ist dann schon weg) — nicht raten. Ersetzt wird es nur
  // nahe am Anker, gestrichen gar nicht.
  if (!exact && Number.isInteger(start) && isShort(needle)
      && (!repl.trim() || !standsNear(text, needle, anchor.start))) return { reason: 'quoteGone' };
  // Streichen und alles, was die Textsuche nicht eindeutig trifft, über die
  // Position; sonst die Textsuche (Wort-Diff, Anführungszeichen des Buchs).
  if (!repl.trim() || n !== 1) {
    const at = exact ? anchor : soleOccurrence(text, needle);
    if (!at || !replaceAtOffsets(block, { ...at, replacement: repl.trim() ? repl : '' })) return { reason: 'blocked' };
    const delta = block.textContent.length - text.length;
    if (!block.textContent.trim() && !block.querySelector('img')) block.remove();
    return { html: root.innerHTML, delta };
  }
  const next = replaceInHtml(blockHtml, needle, repl);
  const holder = doc.createElement('div');
  holder.innerHTML = next;
  const fresh = next === blockHtml ? null : holder.firstElementChild;
  // Die Textsuche sieht eine Stelle nicht, die über eine Formatgrenze im Wort
  // läuft, und trifft dann ein gleiches Wort weiter hinten: der Anker gilt.
  if (exact && !(fresh && changedOnlyAtAnchor(text, fresh.textContent, anchor))) {
    if (!replaceAtOffsets(block, anchor)) return { reason: 'blocked' };
    return { html: root.innerHTML, delta: block.textContent.length - text.length };
  }
  if (!fresh) return { reason: 'blocked' };
  block.replaceWith(fresh);
  return { html: root.innerHTML, delta: fresh.textContent.length - text.length };
}

// Einziges wörtliches Vorkommen der Stelle, deren Offsets sich verschoben haben.
function soleOccurrence(text, quote) {
  const at = text.indexOf(quote);
  return at >= 0 && text.indexOf(quote, at + 1) < 0 ? { quote, start: at } : null;
}

/**
 * Reihenfolge für das Anwenden mehrerer Vorschläge (comment-suggestion-bulk.js):
 * nach Anlage (ID). Bei Einfügungen am selben Block ist das die Reihenfolge im
 * Text — ein Word-Rücklauf legt seine Zeilen in Dokument-Reihenfolge an.
 */
export function sortSuggestionsForApply(list) {
  return [...(list || [])].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
}

/** i18n-Key der Abbruch-Meldung (`share.comments.suggestion.*`). */
export function suggestionReasonKey(reason) {
  return `share.comments.suggestion.${reason || 'failed'}`;
}
