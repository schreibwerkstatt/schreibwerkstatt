// Ablage: Regeln für eine abgelegte Passage, die Server UND Browser teilen
// (docs/ablage.md). Pur und parserfrei — der Server lädt die Datei über die
// Fassade lib/ablage-text.js, der Browser direkt. Eine Regel, ein Ort:
//   - Grösse je Passage (STASH_MAX_HTML) und Länge der Notiz (STASH_NOTE_MAX)
//   - wann eine Passage etwas trägt (passageHasContent): Text oder sichtbare Struktur
//   - Klartext, Anriss und Zeichenzahl für die Liste (stashText/stashPreview/stashCharCount)
//   - was die Liste neben dem Text zeigt: Bilder, Legenden, Tabellen, Diagramme (stashParts)
//   - ob nur der Notebook-Editor sie einfügen kann (stashNeedsNotebook)
// Die Liste (GET /stash/:book_id) trägt nur Anriss und Kennzahlen; das HTML
// holt der Client erst beim Einfügen.

import { htmlToPlainText, stripDiagramBlocks, classTags } from '../html-text.js';
import { TODO_LIST_CLASS } from '../editor/shared/todo-html.js';
import { DIAGRAM_CLASS } from '../diagram/mermaid-html.js';
import { MSG_THREAD_CLASS } from '../messages/msg-html.js';
import { IMG_PLACEHOLDER_CLASS } from '../figure/img-placeholder-html.js';

// Obergrenze je Passage (Zeichen bereinigtes HTML): ein grosser Abschnitt passt
// hinein, eine ganze Buchkopie nicht.
export const STASH_MAX_HTML = 200000;

// Obergrenze der Notiz (Zeichen).
export const STASH_NOTE_MAX = 2000;

// Länge des Anrisses in der Liste (Zeichen Klartext).
export const STASH_PREVIEW_CHARS = 280;

// Struktur, die ohne Text etwas zeigt.
const VISIBLE_LEAF_RE = /<(img|hr|table|pre|figure)\b/i;

/** Trägt die Passage etwas — Text oder sichtbare Struktur? */
export function passageHasContent(html) {
  const s = String(html || '');
  if (VISIBLE_LEAF_RE.test(s)) return true;
  return htmlToPlainText(s).replace(/\u00a0/g, ' ').trim() !== '';
}

// Blockende: hier beginnt im Anriss eine neue Zeile.
const BLOCK_END_RE = /<\/(?:p|h[1-6]|li|blockquote|div|pre|figure|figcaption|tr|ul|ol|table|section)\s*>|<br\s*\/?>/gi;

// Inline-Auszeichnung: fällt ohne Leerzeichen weg («<strong>gut</strong>.» → «gut.»).
const INLINE_TAG_RE = /<\/?(?:a|b|strong|i|em|u|s|sub|sup|span|mark|code|small|q|cite|abbr)\b[^>]*>/gi;

/** Klartext der Passage, eine Zeile je Block (Diagramm-Quelltext fällt weg). */
export function stashText(html) {
  return stripDiagramBlocks(String(html || '')).split(BLOCK_END_RE)
    .map((part) => htmlToPlainText(part.replace(INLINE_TAG_RE, '')).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

// Bilder der App; fremde Adressen lädt die Liste nicht, sie zählen nur.
const APP_IMG_RE = /\bsrc="(\/content\/page-image\/\d+)"/i;
const ALT_RE = /\balt="([^"]*)"/i;
const DIAGRAM_VALUE_RE = new RegExp(`\\b${DIAGRAM_CLASS}\\b`, 'i');

// So viele Vorschaubilder zeigt ein Eintrag höchstens, den Rest als «+n».
export const STASH_THUMBS_MAX = 3;

/** Abbildungen (`<figure>` mit Bild) vom übrigen HTML trennen: `{ body, figures }`. */
function _splitFigures(html) {
  const s = String(html || '');
  const open = /<figure\b/gi;
  const close = /<\/figure\s*>/gi;
  const figures = [];
  let body = '';
  let last = 0;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    close.lastIndex = m.index;
    const c = close.exec(s);
    if (!c) break;
    const block = s.slice(m.index, close.lastIndex);
    if (/<img\b/i.test(block)) {
      figures.push(block);
      body += s.slice(last, m.index) + '<br>';
      last = close.lastIndex;
    }
    open.lastIndex = close.lastIndex;
  }
  return { body: body + s.slice(last), figures };
}

/** Klartext ohne die Legenden der Abbildungen; die stehen in der Liste beim Bild. */
export function stashBodyText(html) {
  return stashText(_splitFigures(html).body);
}

/** Was die Liste neben dem Text zeigt: die ersten Bilder, ihre Legenden und Anzahlen. */
export function stashParts(html) {
  const s = String(html || '');
  const imgs = s.slice(0, s.lastIndexOf('>') + 1).match(/<img\b[^>]*>/gi) || [];
  return {
    images: imgs.map((tag) => ({ src: APP_IMG_RE.exec(tag)?.[1], alt: htmlToPlainText(ALT_RE.exec(tag)?.[1] || '') }))
      .filter((i) => i.src).slice(0, STASH_THUMBS_MAX),
    image_count: imgs.length,
    captions: stashPreview(_splitFigures(s).figures.map((f) => stashText(f).replace(/\n/g, ', ')).filter(Boolean).join(' / ')),
    table_count: (s.match(/<table\b/gi) || []).length,
    diagram_count: classTags(s, 'pre', DIAGRAM_VALUE_RE).length,
  };
}

/** Anriss: gekürzt am Wortende. */
export function stashPreview(text, max = STASH_PREVIEW_CHARS) {
  const t = String(text || '');
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + ' …' : t;
}

/** Zeichen Klartext (Anzeige «n Zeichen»), Zeilen wie Leerzeichen gezählt. */
export function stashCharCount(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().length;
}

const _classRe = (tag, cls) => new RegExp(`<${tag}\\b[^>]*\\bclass="(?:[^"]*\\s)?${cls}(?:\\s[^"]*)?"`, 'i');
const NOTEBOOK_ONLY_RES = [
  /<(figure|img|table)\b/i,
  _classRe('p', IMG_PLACEHOLDER_CLASS),
  _classRe('pre', DIAGRAM_CLASS),
  _classRe('ul', TODO_LIST_CLASS),
  _classRe('div', MSG_THREAD_CLASS),
];

/** Trägt die Passage Struktur, die nur der Notebook-Editor einfügen kann?
 *  Der Bucheditor nimmt beim Einfügen nur Fliesstext, Auszeichnung, Belege und
 *  Querverweise an — Abbildung, Bildplatzhalter, Tabelle, Diagramm, Checkbox-Liste
 *  und Nachrichtenverlauf gingen
 *  dort still verloren. */
export function stashNeedsNotebook(html) {
  const s = String(html || '');
  return NOTEBOOK_ONLY_RES.some((re) => re.test(s));
}
