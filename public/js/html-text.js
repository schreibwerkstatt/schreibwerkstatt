// HTML→Plain-Text Normalisierung — die Basis für Server UND Frontend.
// lib/html-text.js lädt diese Datei per require() und ergänzt nur die
// Server-Extras (Msg-Threads, Tabellen-Zusammenfassung, KI-Tag-Strip); so
// zählen page_stats auf beiden Pfaden byte-gleich (CLAUDE.md „HTML→Text-
// Normalisierung: Frontend MUSS Server matchen"). Pur und parserfrei.
// Browser-Konsumenten: book/tree.js (_syncPageStatsAfterSave),
// page-revision-diff.js (Plain-Text-Fallback), diff/html-blocks.js.

import { NAMED_ENTITIES } from './html-entities.js';

function _decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, code) => {
    if (code[0] === '#') {
      const isHex = code[1] === 'x' || code[1] === 'X';
      const n = isHex ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n < 0 || n > 0x10FFFF) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    // Entity-Namen sind case-sensitiv (`&Uuml;` ≠ `&uuml;`) — kein Lowercasing.
    const cp = Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, code) ? NAMED_ENTITIES[code] : undefined;
    return cp !== undefined ? String.fromCodePoint(cp) : m;
  });
}

// Diagramm-Bloecke fallen VOR dem Tag-Strip komplett raus. Ihr Inhalt ist
// Quelltext einer Diagrammsprache, kein Prosatext: `flowchart TD` und
// `A[Ausgangslage] --> B` wuerden sonst als Woerter zaehlen, in die Satzlaengen
// der Stil-Metriken eingehen, im Wortschatz als Lieblingswoerter auftauchen und
// im Volltextindex Treffer erzeugen. Die Aussage des Diagramms steht im Bild,
// nicht in seiner Notation.
//
// Regex statt DOM-Parse, weil dieses Modul bewusst parserfrei ist (es laeuft im
// Browser wie im Server, ohne linkedom). Selektor-Aequivalent zu
// public/js/diagram/mermaid-html.js#DIAGRAM_SEL, gegated durch
// tests/unit/mermaid-drift.test.mjs.
const _DIAGRAM_BLOCK_RE = /<pre\b[^>]*\bclass\s*=\s*("[^"]*\bmermaid\b[^"]*"|'[^']*\bmermaid\b[^']*')[^>]*>[\s\S]*?<\/pre>/gi;

/** Diagramm-Bloecke aus HTML entfernen (Block → ein Space). Eigener Export:
 *  die Prompt-Variante (routes/jobs/shared/ai.js#htmlToTextForPrompt) braucht
 *  denselben Ausschnitt, haelt aber Absatzgrenzen als `\n\n`. */
export function stripDiagramBlocks(html) {
  return String(html || '').replace(_DIAGRAM_BLOCK_RE, ' ');
}

// Tabellen-Bloecke. ANDERS ALS DIAGRAMME sind sie NICHT generell ausgeschnitten
// — ihr Inhalt ist Text des Autors und zaehlt in `page_stats.chars/words`, steht
// im Volltextindex und im Revisions-Diff. Wer eine Tabelle schreibt, hat
// geschrieben.
//
// Ausgeschnitten wird nur fuer die Masse, die ueber SAETZE definiert sind
// (serverseitig):
//   - Wortschatz-Analyse (lib/lexicon/analyze.js): MATTR, MTLD, Yule K und die
//     Lieblingswoerter. Eine Spalte mit 40 Jahreszahlen ist kein Vokabular; sie
//     treibt die Hapax-Quote und liefert „2023" als Lieblingswort.
//   - Stil-Metriken (lib/page-index.js via routes/sync.js): Satzlaengen,
//     Satzanfaenge, Flesch/LIX. Eine Zelle ist kein Satz — „1.2 Mio" waere ein
//     Satz aus zwei Woertern ohne Verb und zieht den Rhythmus-Befund nach unten.
//
// Selektor-Aequivalent zu public/js/table/table-html.js#TABLE_SEL, gegated durch
// tests/unit/table-drift.test.mjs. Verschachtelte Tabellen gibt es nicht (der
// Markup-Vertrag erlaubt in einer Zelle nur Inline-Inhalt), darum genuegt der
// nicht-greedy Match.
// Exportiert für lib/html-text.js#summarizeTableBlocks (nur in replace(), das
// lastIndex selbst zurücksetzt).
export const TABLE_BLOCK_RE = /<table\b[^>]*>[\s\S]*?<\/table\s*>/gi;

/** Tabellen aus HTML entfernen (Block → ein Space). */
export function stripTableBlocks(html) {
  return String(html || '').replace(TABLE_BLOCK_RE, ' ');
}

export const decodeEntities = _decodeEntities;

export function htmlToPlainText(html) {
  return _decodeEntities(stripDiagramBlocks(html).replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
