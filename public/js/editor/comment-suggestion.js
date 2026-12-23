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
//   - Word-Rückläufer (docs/word-review.md) kennen zwei weitere Arten:
//     `insert_after` (neue Absätze hinter dem Block) und `delete_block`.

import { countInHtml, replaceInHtml, escHtml } from '../utils.js';

const normText = (t) => String(t || '').replace(/\s+/g, ' ').trim();

// Word-Rücklauf (docs/word-review.md), Art «neuer Absatz»: Absätze (durch
// Leerzeile getrennt) als Klartext-<p> hinter dem Ankerblock. Schon da, wenn
// die Folgeblöcke genau diese Texte tragen. data-bid vergibt der Speicherpfad.
function insertAfter(block, replacement, root) {
  const lines = String(replacement || '').split(/\n{2,}/).map(normText).filter(Boolean);
  if (!lines.length) return { reason: 'blocked' };
  let next = block.nextElementSibling;
  if (lines.every((line) => { const ok = next && normText(next.textContent) === line; next = next?.nextElementSibling; return ok; })) {
    return { reason: 'alreadyApplied' };
  }
  let anchor = block;
  for (const line of lines) {
    const p = block.ownerDocument.createElement('p');
    p.textContent = line;
    anchor.after(p);
    anchor = p;
  }
  return { html: root.innerHTML };
}

/**
 * @param {string} pageHtml  aktueller Abschnitt (frisch geladen)
 * @param {{ bid: string, quote: string, replacement: string, kind?: 'replace'|'insert_after'|'delete_block' }} s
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

/** i18n-Key der Abbruch-Meldung (`share.comments.suggestion.*`). */
export function suggestionReasonKey(reason) {
  return `share.comments.suggestion.${reason || 'failed'}`;
}
