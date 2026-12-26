// Save-Form des Standalone-Focus-Editors: was `savePage` bekommt und wogegen
// `replaceContent` prüft, ob seit dem letzten Stand weitergeschrieben wurde.

import { isNoChange } from '../shared/save-pipeline.js';
import { stripLektoratMarks } from '../shared/html-clean.js';
import { syncLiveBlockIds } from '../shared/block-ids.js';
import { isEmptyParagraph } from '../shared/auto-slot.js';

// IDs im Live-DOM in Ordnung bringen. Der leere Schreib-Slot am Ende ist kein
// Inhalt (die Save-Form strippt ihn) und bleibt ohne ID.
function syncIds(content, referenceHtml) {
  const last = content.lastElementChild;
  const slot = last && !last.hasAttribute('data-bid') && isEmptyParagraph(last) ? last : null;
  syncLiveBlockIds(content, referenceHtml);
  slot?.removeAttribute('data-bid');
}

// HTML des Editors in Save-Form, oder null, wenn es inhaltsgleich zu
// `referenceHtml` ist. stripLektoratMarks wie im Notebook-Editor (saveEdit):
// transientes Fokus-Markup (`focus-paragraph-active`, leerer Schluss-<p>) raus,
// bevor verglichen + persistiert wird.
//
// Bei einer Änderung kommen vorher die Block-IDs in Ordnung (shared/block-ids.js):
// die Engine klont `data-bid` beim Enter, und der Merge hielte pro ID nur einen
// der Absätze. Erst NACH dem ersten Vergleich — in einer unveränderten Seite mit
// fehlenden IDs wäre sonst jede neu vergebene eine Änderung, und blosses Öffnen
// speicherte. Der zweite Vergleich fängt den Stand, der sich nur in den IDs
// unterschied (Undo + Redo über einen Save hinweg).
export function changedHtml(content, referenceHtml) {
  const html = stripLektoratMarks(content.innerHTML);
  if (isNoChange(html, referenceHtml)) return null;
  syncIds(content, referenceHtml);
  const synced = stripLektoratMarks(content.innerHTML);
  return isNoChange(synced, referenceHtml) ? null : synced;
}
