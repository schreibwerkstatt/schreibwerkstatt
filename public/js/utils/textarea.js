// Textarea-Höhe nach Inhalt. CSS `field-sizing: content` erledigt das selbst;
// wo es fehlt (Firefox, ältere WebKit), rechnet dieser Fallback die Höhe aus
// `scrollHeight` nach — sonst schnitte die Textarea mehrzeiligen Inhalt ab.
// Ein CSS-`max-height` am Feld deckelt auch den Fallback (Inhalt scrollt dann).
export function autosizeTextarea(el) {
  if (!el || globalThis.CSS?.supports?.('field-sizing', 'content')) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}

// Inline-Edit-Feld beim Einblenden: Höhe nach Inhalt, Fokus, Cursor ans
// Textende — wer auf «Bearbeiten» klickt, will weiterschreiben, nicht erst ins
// Feld klicken.
export function mountAutosizeTextarea(el) {
  if (!el) return;
  autosizeTextarea(el);
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
}

// Feste Auto-Grow-Höhe für Textareas, deren Optik `field-sizing` nicht trägt
// (span-artige Titelfelder mit Fokus-Polster). Rechnet den Rahmen dazu:
// `scrollHeight` zählt ihn nicht, `box-sizing: border-box` schon — ohne den
// Zuschlag fehlen dem Inhalt genau die Rahmenpixel. Neu messen, sobald sich das
// Polster ändert: beim Fokus/Blur (`:focus`-Padding) und nach dem Einwickeln
// durch den Rechtschreib-Controller (`.lt-field-wrap` reserviert rechts Platz
// für den Badge, der Text umbricht dann früher). Unsichtbare Felder liefern
// `scrollHeight` 0 und bleiben unangetastet.
export function fitTextareaHeight(el) {
  if (!el || (!el.offsetParent && el.style.position !== 'fixed')) return;
  el.style.height = 'auto';
  const h = el.scrollHeight;
  if (h > 0) el.style.height = (h + el.offsetHeight - el.clientHeight) + 'px';
}
