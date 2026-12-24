// Bausteine aller Wort-Popover: Knopf, Schliessen-Knopf, Esc/Klick daneben.
// Geteilt vom Wort-Popover (word-popover.js: LanguageTool-Befund,
// Stilmarkierung) und vom Listen-Popover der Formularfelder
// (cards/editor-spellcheck/form-controller.js).
//
// JEDER `mousedown` auf einem Knopf ruft `preventDefault`: die Knoepfe sitzen
// bei Notebook/Focus INNERHALB des contenteditable-Subtrees bzw. neben einem
// fokussierten Formularfeld; ohne das naehme der Klick dem Editor die Selection
// weg, und die Ersetzung liefe ins Leere.

// Klick auf einen Popover-Knopf darf die Editor-Selection nicht verschieben.
export function keepSelection(el) {
  el.addEventListener('mousedown', (ev) => ev.preventDefault());
  return el;
}

export function button(className, text) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  return keepSelection(btn);
}

// Optionaler Text: liefert die Uebersetzung oder null, wenn der Host den Key
// nicht kennt (macOS-Client mit eigener i18n-Map faellt auf den rohen Key
// zurueck). Knoepfe mit optionalem Text erscheinen dort erst nach einem
// Client-Release, statt mit „spellcheck.popover.…" beschriftet zu sein.
export function optText(i18n, key) {
  const v = i18n(key);
  return v && v !== key ? v : null;
}

// Der Schliessen-Knopf zeigt das Glyph „×", nicht den uebersetzten Text: der
// macOS-Client speist die Popover-Strings aus seiner eigenen Bridge-i18n-Map
// und faellt bei unbekannten Keys auf den rohen Key zurueck. Die Uebersetzung
// traegt darum nur aria-label/Tooltip.
export function closeButton(i18n, onClose) {
  const label = i18n('spellcheck.popover.close');
  const btn = button('word-popover__close', '×');
  btn.setAttribute('aria-label', label);
  btn.setAttribute('data-tip', label);
  btn.addEventListener('click', () => onClose());
  return btn;
}

/**
 * Esc und Klick daneben schliessen. Beide Listener haengen am selben Signal
 * und enden mit dem Popover — kein Listener ueberlebt ihn bis zum naechsten
 * Klick irgendwo.
 *
 * Escape: Capture auf document, damit der Handler VOR den Editor-eigenen
 * Escape-Handlern laeuft — der Focus-Editor haengt seinen an `window` in der
 * Bubble-Phase (editor/focus/card.js) und ein umgebender <dialog> schloesse
 * sonst mit. stopPropagation neutralisiert sie fuer genau diesen Tastendruck:
 * erstes Escape schliesst nur den Popover, zweites verhaelt sich wieder normal.
 *
 * @param {{ signal: AbortSignal, isInside: (node) => boolean, onClose: () => void }} o
 */
export function installDismiss({ signal, isInside, onClose }) {
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();
    onClose();
  }, { capture: true, signal });
  // setTimeout: der aktuelle mousedown (der den Popover oeffnete) soll nicht
  // gleich wieder schliessen. Ein inzwischen abgebrochenes Signal macht
  // addEventListener zum No-Op.
  setTimeout(() => {
    document.addEventListener('mousedown', (ev) => {
      if (isInside(ev.target)) return;
      onClose();
    }, { capture: true, signal });
  }, 0);
}
