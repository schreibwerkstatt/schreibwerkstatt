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
//
// Grenzen, Inhaltsregel, Klartext und Struktur-Check teilt der Browser mit dem
// Server: ablage-text.js.

import { clipboardHtml, selectionBox, EDITOR_CLIP_TYPE } from '../editor/shared/paste.js';
import { sanitizePasteHtml } from '../utils/html.js';
import { passageHasContent, stashText } from './ablage-text.js';

/** Auswahl (Range) → `{ html, text }` der abzulegenden Passage, oder null,
 *  wenn sie nichts trägt (dieselbe Regel wie der Server, ablage-text.js). */
export function passageFromRange(range) {
  if (!range || range.collapsed) return null;
  const html = clipboardHtml(selectionBox(range).innerHTML, { structure: true });
  if (!html || !passageHasContent(html)) return null;
  return { html, text: range.toString() };
}

/** HTML einer Ansicht (Chat-Antwort, Revision, Fassung) → Passage, oder null.
 *  Quellenziffern der Recherche-Antwort fallen weg; aus einem Vergleich bleibt der
 *  alte Stand (Neues weg, Gelöschtes ohne Markierung). */
export function passageFromView(html) {
  if (!html) return null;
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body><div>${html}</div></body></html>`, 'text/html');
  const root = doc.body.firstElementChild;
  root.querySelectorAll('sup.chat-cite, ins.diff-add').forEach((el) => el.remove());
  root.querySelectorAll('del.diff-del').forEach((el) => el.replaceWith(...el.childNodes));
  const out = sanitizePasteHtml(clipboardHtml(root.innerHTML, { structure: true }), { tables: true, structure: true }).trim();
  return passageHasContent(out) ? out : null;
}

const squash = (s) => s.replace(/\s+/g, '');

/** Bereich der Markierung in `host`, oder null. Ein Dreifachklick auf den letzten
 *  Absatz endet am Anfang des nächsten Elements: trägt der Überhang keinen Text,
 *  zählt die Markierung bis zum Ende von `host`. */
export function selectionRangeIn(host) {
  const sel = document.getSelection();
  const range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
  if (!range || !host?.contains(range.startContainer)) return null;
  if (host.contains(range.endContainer)) return range;
  const own = range.cloneRange();
  own.setEnd(host, host.childNodes.length);
  return squash(own.toString()) === squash(sel.toString()) ? own : null;
}

/** Markierung in `host` als Passage, sonst null (dann gilt der ganze Inhalt). */
export function passageFromSelectionIn(host) {
  const range = selectionRangeIn(host);
  return range && passageFromView(selectionBox(range).innerHTML);
}

/** Steht im (Live-)Bereich noch genau die abgelegte Passage? Nur dann darf sie
 *  nach dem Request gelöscht werden: ein eingefallener Bereich träfe sonst den
 *  Nachbarabsatz, und reine Struktur (Bild, Trennlinie) hat keinen Text, an dem
 *  man eine Änderung erkennt. */
export function rangeStillHolds(range, passage) {
  if (!range || range.collapsed || range.toString() !== passage.text) return false;
  return passageFromRange(range)?.html === passage.html;
}

/** Synthetisches Paste-Event für die Einfüge-Pfade der Editoren
 *  (Notebook `_onEditPaste`, Bucheditor `onBlockClipboard(…, 'paste')`).
 *  `text/plain` trägt den ganzen Klartext, eine Zeile je Block — der Notebook-
 *  Pfad fügt ihn in Legende, Checkbox- oder Verlaufszeile zeilenweise ein.
 *  `currentTarget`: der Editor-Container (Bucheditor liest daraus `block.html`). */
export function pasteEventFor(html, currentTarget = null) {
  const data = { [EDITOR_CLIP_TYPE]: html, 'text/html': html, 'text/plain': stashText(html) };
  const clipboardData = {
    types: Object.keys(data),
    files: [],
    items: [],
    getData: (type) => data[type] || '',
  };
  return { type: 'paste', clipboardData, currentTarget, preventDefault() {}, stopPropagation() {} };
}
