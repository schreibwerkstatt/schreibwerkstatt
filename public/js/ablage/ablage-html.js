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

import { clipboardHtml, EDITOR_CLIP_TYPE } from '../editor/shared/paste.js';
import { passageHasContent, stashText } from './ablage-text.js';

/** Auswahl (Range) → `{ html, text }` der abzulegenden Passage, oder null,
 *  wenn sie nichts trägt (dieselbe Regel wie der Server, ablage-text.js). */
export function passageFromRange(range) {
  if (!range || range.collapsed) return null;
  const box = document.createElement('div');
  box.appendChild(range.cloneContents());
  const html = clipboardHtml(box.innerHTML, { structure: true });
  if (!html || !passageHasContent(html)) return null;
  return { html, text: range.toString() };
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
