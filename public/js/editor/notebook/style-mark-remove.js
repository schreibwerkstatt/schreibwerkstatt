// «Entfernen» aus dem Stilmarkierungs-Tooltip (Notebook-Editor): löscht ein
// markiertes Wort samt einem Leerzeichen daneben. Die Rechnung ist pur
// (`removalEdit`), die DOM-Seite (`removeStyleMarkWord`) läuft über
// execCommand, damit Cmd/Ctrl+Z die Löschung zurücknimmt.

const SPACE = /[ \u00a0]/;
const LOWER_START = /^\p{Ll}/u;

/**
 * Welcher Ausschnitt eines Text-Knotens fällt, wenn das Wort [start, end)
 * entfernt wird, und was an seine Stelle tritt.
 *
 * - Folgt ein Leerzeichen, fällt es mit; sonst (Wort vor Satzzeichen oder am
 *   Knotenende) das Leerzeichen davor.
 * - Am Satzanfang (`sentenceStart`) übernimmt das Folgewort die
 *   Grossschreibung: dessen erster Buchstabe fällt mit und kommt gross wieder
 *   herein — ein Schritt, ein Undo.
 *
 * @returns {{ start:number, end:number, insert:string }}
 */
export function removalEdit(text, start, end, { sentenceStart = false } = {}) {
  let s = start, e = end;
  if (SPACE.test(text[e] || '')) e += 1;
  else if (s > 0 && SPACE.test(text[s - 1])) s -= 1;
  let insert = '';
  if (sentenceStart && e > end && LOWER_START.test(text.slice(e))) {
    const ch = String.fromCodePoint(text.codePointAt(e));
    insert = ch.toUpperCase();
    e += ch.length;
  }
  return { start: s, end: e, insert };
}

/**
 * Entfernt das Wort der Range im contenteditable. Nur für Ranges innerhalb
 * eines Text-Knotens (Wort-Marken sind das immer); sonst false.
 */
export function removeStyleMarkWord(range, { sentenceStart = false } = {}) {
  const node = range?.startContainer;
  if (!node || node !== range.endContainer || node.nodeType !== 3) return false;
  const { start, end, insert } = removalEdit(node.nodeValue || '', range.startOffset, range.endOffset, { sentenceStart });
  const sel = window.getSelection();
  if (!sel) return false;
  sel.setBaseAndExtent(node, start, node, end);
  return insert
    ? document.execCommand('insertText', false, insert)
    : document.execCommand('delete', false);
}
