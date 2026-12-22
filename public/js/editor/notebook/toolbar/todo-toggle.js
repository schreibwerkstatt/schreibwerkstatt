// Haken einer Checkbox-Zeile im Edit-Container umschalten — ein Ort für den
// Klick (cards/editor-toolbar-card.js) und das Kürzel Cmd/Strg+Umschalt+Enter
// (keydown-enter.js#_kbTodoToggle).
//
// Der Haken lebt als ATTRIBUT (`checked`), nur das serialisiert in die
// Persistenz (editor/shared/todo-html.js). contenteditable schluckt den
// nativen Toggle, die Property folgt dem Attribut.
//
// Im Notebook ein eigener Undo-Schritt (`historyStep`): ohne ihn bündelte der
// Tipp-Debounce den Haken mit dem Getippten davor oder danach, und Cmd+Z nähme
// beides zurück. Im Fokusmodus ist `historyStep` ein No-op — dort hängt die
// Historie am `input`-Pfad des Containers, das Verhalten bleibt unverändert.

import { historyStep } from './_shared.js';

// Setzt alle `boxes` auf `checked` (Attribut) und markiert den Edit dirty.
export function setTodoBoxes(boxes, checked, app = window.__app) {
  if (!boxes.length) return;
  historyStep(app);
  for (const box of boxes) {
    if (checked) box.setAttribute('checked', '');
    else box.removeAttribute('checked');
  }
  app?._markEditDirty?.();
}

// Eine Box umschalten (Klick).
export function toggleTodoBox(box, app = window.__app) {
  setTodoBoxes([box], !box.hasAttribute('checked'), app);
}
