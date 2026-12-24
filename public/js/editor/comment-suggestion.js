// Änderungsvorschlag eines Reviewers (Share-Link, Review-Modus) in den
// Abschnitt übernehmen — pure Rechnung, kein Netz, kein Karten-State.
// Konsumenten: der geteilte Leisten-Kern (comment-rail-core.js) für beide
// Owner-Oberflächen (Notebook-Leseansicht + Bucheditor). Der Share-Reader
// übernimmt nie (Leser-Seite).
//
// Regeln (docs/share-link.md → „Änderungsvorschläge"):
//   - Ersetzt wird nur INNERHALB des verankerten Blocks (`data-bid`): ein
//     gleichlautender Satz in einem anderen Absatz bleibt unangetastet.
//   - Die markierte Stelle muss im Block GENAU EINMAL vorkommen. Kein Treffer
//     (Text seither geändert) und mehrere Treffer (welcher war gemeint?) sind
//     ein Abbruch, keine Wahl — der Autor entscheidet dann von Hand. Ausnahme:
//     fehlt die Stelle, steht aber der Ersatztext genau einmal im Block, ist
//     der Vorschlag schon übernommen (`alreadyApplied`) — nur Status setzen.
//   - Eingesetzt wird Klartext (`replaceInHtml` maskiert), nie Markup aus dem
//     öffentlichen Reader; eine Stelle, die einen Quellen-Chip oder Querverweis
//     umschliesst, blockt `replaceInHtml` selbst.
//   - Word-Rückläufer (docs/word-review.md) kennen drei weitere Arten:
//     `insert_after`/`insert_before` (neue Absätze hinter/vor dem Block) und
//     `delete_block`.

import { countInHtml, replaceInHtml, escHtml } from '../utils.js';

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
  return lines.every((line) => { const ok = next && normText(next.textContent) === line; next = next?.nextElementSibling; return ok; });
};
const splitLines = (replacement) => String(replacement || '').split(/\n{2,}/).map(normText).filter(Boolean);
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
 * @param {{ bid: string, quote: string, replacement: string, kind?: 'replace'|'insert_after'|'insert_before'|'delete_block' }} s
 * @returns {{ html: string } | { reason: 'blockGone'|'quoteGone'|'ambiguous'|'blocked'|'alreadyApplied' }}
 */
export function applySuggestionToHtml(pageHtml, { bid, quote, replacement, kind = 'replace' }) {
  // Inertes Dokument: kein Bild lädt, kein Handler läuft (anders als ein
  // <div> im Live-Dokument), und innerHTML spiegelt jede Änderung zurück.
  const doc = document.implementation.createHTMLDocument('');
  const root = doc.body;
  root.innerHTML = String(pageHtml || '');
  let block = null;
  try { block = root.querySelector(`[data-bid="${CSS.escape(String(bid || ''))}"]`); } catch { block = null; }
  // Absatz löschen: ist er schon weg, ist der Vorschlag übernommen; sonst nur,
  // wenn er noch genau den markierten Text trägt.
  if (kind === 'delete_block') {
    if (!block) return { reason: 'alreadyApplied' };
    if (normText(block.textContent) !== normText(quote)) return { reason: 'quoteGone' };
    block.remove();
    return { html: root.innerHTML };
  }
  if (!block) return { reason: 'blockGone' };
  if (kind === 'insert_after') return insertAfter(block, replacement, root);
  if (kind === 'insert_before') return insertBefore(block, replacement, root);
  const needle = String(quote || '');
  if (!needle.trim()) return { reason: 'quoteGone' };
  const blockHtml = block.outerHTML;
  const n = countInHtml(blockHtml, needle);
  // Ersatztext steht schon genau einmal da (von Hand übernommen oder ein
  // früherer Versuch hat gespeichert, aber den Status nicht gesetzt): dann nur
  // den Entscheid festhalten, nichts ersetzen. Enthält der Ersatztext die Stelle
  // selbst («Mann» → «alte Mann»), steht sie danach weiter im Block — sie zählt
  // dann als übernommen, wenn jedes Vorkommen im eingesetzten Text liegt;
  // sonst setzte ein zweites «Übernehmen» den Ersatz noch einmal ein.
  const repl = String(replacement ?? '');
  if (repl.trim() && countInHtml(blockHtml, repl) === 1
      && n === countInHtml(escHtml(repl), needle)) return { reason: 'alreadyApplied' };
  if (n === 0) return { reason: 'quoteGone' };
  if (n > 1) return { reason: 'ambiguous' };
  const next = replaceInHtml(blockHtml, needle, String(replacement ?? ''));
  if (next === blockHtml) return { reason: 'blocked' };
  const holder = doc.createElement('div');
  holder.innerHTML = next;
  const fresh = holder.firstElementChild;
  if (!fresh) return { reason: 'blocked' };
  block.replaceWith(fresh);
  return { html: root.innerHTML };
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
