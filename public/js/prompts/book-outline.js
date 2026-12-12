// Gliederungs-Block des klassischen Buch-Chats: Kapitel jeder Tiefe und ihre
// Abschnitte in Lesereihenfolge, eingerückt nach Ebene. Steht im buch-stabilen
// System-Block 1 (gecacht) — die Textauszüge in Block 2 wechseln pro Frage und
// sagen allein nicht, wo im Buch sie stehen.
// `outline` = Knoten aus lib/content-store/outline.js#buildOutline
// ({ type:'chapter'|'page', name, depth, chapter_id? }).

const HEAD = '=== GLIEDERUNG DES BUCHS (Lesereihenfolge; ▸ Kapitel, eingerückt = Unterkapitel, · Abschnitt) ===';
const SUMMARY_NOTE = '(«Inhalt:» = Inhaltsangabe des Abschnitts — Verdichtung, kein Beleg; zitiere nur aus den Textauszügen. «(veraltet)» = seither geändert.)';

function _summarySuffix(summaries, pageId) {
  const s = summaries?.get(pageId);
  if (!s?.inhalt) return '';
  const text = String(s.inhalt).replace(/\s+/g, ' ').trim();
  return ` — Inhalt: ${s.stale ? '(veraltet) ' : ''}${text}`;
}

function _lines(outline, withPages, summaries = null) {
  const out = [];
  const pageCount = new Map();
  if (!withPages) {
    for (const n of outline) if (n.type === 'page' && n.chapter_id != null) pageCount.set(n.chapter_id, (pageCount.get(n.chapter_id) || 0) + 1);
  }
  for (const n of outline) {
    if (n.type === 'chapter') {
      const cnt = withPages ? '' : ` (${pageCount.get(n.id) || 0} Abschnitte)`;
      out.push(`${'  '.repeat(n.depth - 1)}▸ ${n.name}${cnt}`);
    } else if (withPages || n.chapter_id == null) {
      out.push(`${'  '.repeat(n.depth)}· ${n.name}${_summarySuffix(summaries, n.id)}`);
    }
  }
  return out;
}

/**
 * Text des Gliederungs-Blocks oder null (leeres Buch). Mit `summaries` (Map page_id →
 * { inhalt, stale }, docs/inhaltsangaben.md) trägt jeder Abschnitt seine
 * Inhaltsangabe, solange alles in `maxChars` passt; sonst fallen zuerst die Angaben,
 * dann die Abschnittsnamen innerhalb der Kapitel weg (Kapitel tragen dann ihre
 * Abschnittszahl); reicht auch das nicht, wird hinten gekürzt und das ausgewiesen.
 */
export function buildGliederungBlock(outline, { maxChars = 8000, summaries = null } = {}) {
  const nodes = Array.isArray(outline) ? outline : [];
  if (!nodes.length) return null;
  if (summaries?.size) {
    const withSum = [HEAD, SUMMARY_NOTE, ..._lines(nodes, true, summaries)].join('\n');
    if (withSum.length <= maxChars) return withSum;
  }
  let body = _lines(nodes, true);
  let note = null;
  if ([HEAD, ...body].join('\n').length > maxChars) {
    body = _lines(nodes, false);
    note = '(Abschnittsnamen innerhalb der Kapitel ausgelassen — Buch zu gross.)';
  }
  let text = [HEAD, ...(note ? [note] : []), ...body].join('\n');
  if (text.length > maxChars) {
    const cut = text.lastIndexOf('\n', maxChars - 60);
    text = text.slice(0, cut > 0 ? cut : maxChars - 60) + '\n… (Gliederung gekürzt)';
  }
  return text;
}
