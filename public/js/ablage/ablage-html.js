// Ablage: Passage-HTML zwischen Editor und Server (docs/ablage.md).
//
// Abgelegt wird die editor-eigene Clipboard-Fassung (shared/paste.js
// #clipboardHtml mit `structure`): ohne `data-bid`, Lektorat-/Chat-Marken,
// Inline-`style` und Laufzeit-Attribute; Quellenangaben, Querverweise,
// Checkbox-Listen, Abbildungen und Diagramm-Quelltext bleiben im SSoT-Markup.
// Wiedereingefügt wird über denselben Weg wie ein Einfügen aus der
// Zwischenablage (`pasteEventFor`) — damit gelten dessen Regeln unverändert:
// eigener Undo-Schritt, Löschen einer Auswahl an Blockgrenzen, atomare Blöcke,
// neue Block-IDs beim nächsten Save, eigene Bildkopien (images/adopt).

import { clipboardHtml, EDITOR_CLIP_TYPE } from '../editor/shared/paste.js';
import { TODO_LIST_SEL } from '../editor/shared/todo-html.js';
import { TABLE_SEL } from '../table/table-html.js';
import { DIAGRAM_SEL } from '../diagram/mermaid-html.js';

// Spiegel von db/book-stash.js#STASH_MAX_HTML (gegated: tests/unit/ablage.test.mjs);
// Vorab-Prüfung vor dem POST in ablage-list.js#postStash.
export const STASH_MAX_HTML = 200000;

// Inline-Elemente oberster Ebene: gehören zur Zeile des umgebenden Texts.
const INLINE_TAGS = new Set(['A', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'SUB', 'SUP', 'SPAN', 'MARK', 'CODE', 'BR', 'SMALL', 'Q', 'CITE']);

// Länge der Vorschau in der Leiste (Zeichen Klartext).
export const STASH_PREVIEW_CHARS = 280;

/** Auswahl (Range) → `{ html, text }` der abzulegenden Passage, oder null,
 *  wenn sie nichts Sichtbares trägt (dieselbe Regel wie Kopieren). */
export function passageFromRange(range) {
  if (!range || range.collapsed) return null;
  const box = document.createElement('div');
  box.appendChild(range.cloneContents());
  const text = range.toString();
  if (!text.trim() && !box.querySelector('img, hr, table, pre')) return null;
  const html = clipboardHtml(box.innerHTML, { structure: true });
  return html ? { html, text } : null;
}

/** Klartext einer abgelegten Passage für die Leiste: Absätze durch Zeilen-
 *  umbruch getrennt, gekürzt. Gerendert wird er per `x-text` (kein x-html). */
export function stashPreviewText(html, max = STASH_PREVIEW_CHARS) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  // Ein Block je Zeile; Text und Inline-Auszeichnung dazwischen (Markierung
  // innerhalb eines Absatzes) bilden zusammen eine Zeile.
  const parts = [];
  let run = '';
  const flush = () => { const t = run.replace(/\s+/g, ' ').trim(); if (t) parts.push(t); run = ''; };
  for (const n of doc.body.childNodes) {
    if (n.nodeType === 1 && !INLINE_TAGS.has(n.tagName)) { flush(); run = n.textContent || ''; flush(); }
    else run += n.textContent || '';
  }
  flush();
  const text = parts.join('\n');
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, '') + ' …' : text;
}

/** Zeichen Klartext (Anzeige «n Zeichen»). */
export function stashCharCount(html) {
  if (!html) return 0;
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim().length;
}

/** Trägt die Passage Struktur, die nur der Notebook-Editor einfügen kann?
 *  Der Bucheditor nimmt beim Einfügen nur Fliesstext, Auszeichnung, Belege und
 *  Querverweise an (shared/paste.js ohne `tables`) — Abbildung, Tabelle,
 *  Diagramm und Checkbox-Liste gingen dort still verloren. */
export function stashNeedsNotebook(html) {
  if (!html) return false;
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  return !!doc.body.querySelector(`figure, img, ${TABLE_SEL}, ${DIAGRAM_SEL}, ${TODO_LIST_SEL}`);
}

/** Synthetisches Paste-Event für die Einfüge-Pfade der Editoren
 *  (Notebook `_onEditPaste`, Bucheditor `onBlockClipboard(…, 'paste')`).
 *  `text/plain` trägt den ganzen Klartext, eine Zeile je Block — der Notebook-
 *  Pfad fügt ihn in Legende, Checkbox- oder Verlaufszeile zeilenweise ein.
 *  `currentTarget`: der Editor-Container (Bucheditor liest daraus `block.html`). */
export function pasteEventFor(html, currentTarget = null) {
  const text = stashPreviewText(html, Infinity);
  const data = { [EDITOR_CLIP_TYPE]: html, 'text/html': html, 'text/plain': text };
  const clipboardData = {
    types: Object.keys(data),
    files: [],
    items: [],
    getData: (type) => data[type] || '',
  };
  return { type: 'paste', clipboardData, currentTarget, preventDefault() {}, stopPropagation() {} };
}
