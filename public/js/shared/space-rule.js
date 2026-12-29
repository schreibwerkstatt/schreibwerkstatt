// Sichtbares doppeltes Leerzeichen → ein Leerzeichen. Pure, ohne DOM: geteilt vom
// Editor (editor/shared/space-normalize.js) und vom Lektorat-Job
// (lib/lektorat-spaces.js), damit der Server genau die Stellen nicht mehr meldet,
// die der Client beim Übernehmen selbst zusammenfasst.
//
// Sichtbar ist ein Lauf nur mit geschütztem Leerzeichen (U+00A0 neben einem Space,
// so speichert der Editor zweimal Leertaste); mehrere gewöhnliche rendern als eines.
// Ein einzelnes geschütztes («50 m») und Leerraum am Zeilenrand bleiben stehen.

const NBSP = ' ';
const RUN_RE = /[  ]{2,}/g;

/** Ersetzungen `{ from, to, text }` (Textreihenfolge). `plain`: auch Läufe aus
 *  gewöhnlichen Leerzeichen — für Zitate des Modells, das U+00A0 nicht mitschreibt. */
export function spaceEdits(text, { plain = false } = {}) {
  const out = [];
  if (!text) return out;
  for (const m of text.matchAll(RUN_RE)) {
    const from = m.index;
    const to = from + m[0].length;
    const a = text[from - 1];
    const b = text[to];
    if (!a || !b || a === '\n' || b === '\n') continue;
    if (!plain && !m[0].includes(NBSP)) continue;
    out.push({ from, to, text: ' ' });
  }
  return out;
}

/** `text` mit allen Ersetzungen. */
export function collapseSpaces(text, opts) {
  let out = '';
  let at = 0;
  for (const e of spaceEdits(text, opts)) {
    out += text.slice(at, e.from) + e.text;
    at = e.to;
  }
  return out + String(text ?? '').slice(at);
}
