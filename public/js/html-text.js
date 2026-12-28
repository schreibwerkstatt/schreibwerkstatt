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

// ── Lineare Läufe über Markup ───────────────────────────────────────────────
// Ein Muster wie `<[^>]+>` läuft von JEDEM `<` bis zum nächsten `>`; fehlt es, bis
// ans Textende — bei 100 000 `<` am Stück quadratisch, und so lange steht der
// Server für alle (lib/CLAUDE.md «Server nie blockieren»). Hinter dem letzten
// möglichen Schluss kann nichts mehr treffen: dort endet der Lauf, der Rest bleibt
// unverändert. Das Ergebnis ist dasselbe wie ohne Schnitt.

/** Teil von `s` bis einschliesslich des letzten Treffers von `closeRe` (global). */
export function upToLast(s, closeRe) {
  const re = new RegExp(closeRe.source, closeRe.flags);
  let end = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) end = m.index + m[0].length;
  return s.slice(0, end);
}

/** `s.replace(re, fn)` für ein Muster, das mit einem Treffer von `closeRe` endet. */
export function replaceUpToLast(s, re, closeRe, fn) {
  const head = upToLast(s, closeRe);
  return head ? head.replace(re, fn) + s.slice(head.length) : s;
}

/** `s.replace(re, fn)` für ein Tag-Muster (endet mit `>`). */
export function replaceTags(s, re, fn) {
  const cut = s.lastIndexOf('>') + 1;
  return cut ? s.slice(0, cut).replace(re, fn) + s.slice(cut) : s;
}

/** Öffnende `<tag …>`, deren class-Wert `valueRe` trifft: `[{ start, end }]`.
 *  Gleichwertig zu `<tag\b[^>]*\bclass\s*=\s*("…"|'…')[^>]*>` (mit `bare` auch
 *  ohne Anführungszeichen), aber in einem Durchgang: Tag-Anfänge vor demselben `>`
 *  sehen dieselben class-Attribute, also genügt der erste. */
export function classTags(s, tag, valueRe, { bare = false } = {}) {
  const out = [];
  const open = new RegExp(`<${tag}\\b`, 'gi');
  const attr = /\bclass\s*=\s*(["']?)/gi;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    const gt = s.indexOf('>', open.lastIndex);
    if (gt < 0) break;
    const head = s.slice(open.lastIndex, gt);
    let end = -1;
    attr.lastIndex = 0;
    for (let a = attr.exec(head); a; a = attr.exec(head)) {
      const from = open.lastIndex + a.index + a[0].length;
      let close = from;
      if (a[1]) {
        close = s.indexOf(a[1], from);
        if (close < 0 || !valueRe.test(s.slice(from, close))) continue;
      } else if (!bare || !valueRe.test((/^[^\s"'>]*/.exec(s.slice(from, gt)) || [''])[0])) continue;
      const tagEnd = s.indexOf('>', close);
      if (tagEnd >= 0) end = tagEnd + 1;
    }
    if (end > 0) out.push({ start: m.index, end });
    open.lastIndex = Math.max(gt + 1, end);
  }
  return out;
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
const _DIAGRAM_CLASS_RE = /\bmermaid\b/i;

/** Diagramm-Bloecke aus HTML entfernen (Block → ein Space). Eigener Export:
 *  die Prompt-Variante (routes/jobs/shared/ai.js#htmlToTextForPrompt) braucht
 *  denselben Ausschnitt, haelt aber Absatzgrenzen als `\n\n`. */
export function stripDiagramBlocks(html) {
  const s = String(html || '');
  const tags = classTags(s, 'pre', _DIAGRAM_CLASS_RE);
  if (!tags.length) return s;
  const close = /<\/pre>/gi;
  let out = '';
  let last = 0;
  for (const t of tags) {
    if (t.start < last) continue;
    close.lastIndex = t.end;
    const c = close.exec(s);
    if (!c) break;
    out += s.slice(last, t.start) + ' ';
    last = c.index + c[0].length;
  }
  return out + s.slice(last);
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
const TABLE_BLOCK_RE = /<table\b[^>]*>[\s\S]*?<\/table\s*>/gi;
const _TABLE_CLOSE_RE = /<\/table\s*>/gi;

/** Jeden Tabellen-Block durch `fn(block)` ersetzen. Exportiert für
 *  lib/html-text.js#summarizeTableBlocks. */
export function replaceTableBlocks(html, fn) {
  return replaceUpToLast(String(html || ''), TABLE_BLOCK_RE, _TABLE_CLOSE_RE, fn);
}

/** Tabellen aus HTML entfernen (Block → ein Space). */
export function stripTableBlocks(html) {
  return replaceTableBlocks(html, () => ' ');
}

export const decodeEntities = _decodeEntities;

export function htmlToPlainText(html) {
  return _decodeEntities(replaceTags(stripDiagramBlocks(html), /<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
