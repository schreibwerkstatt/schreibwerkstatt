// Ablage → Eingabefeld (docs/ablage.md «Überall: Knopf im App-Kopf»): merkt sich
// das zuletzt benutzte mehrzeilige Textfeld (Chat, Notiz, Fundstück), damit
// «Einfügen» aus dem Panel dort landet, obwohl der Klick ins Panel den Fokus
// nimmt. Ein Klick in einen Editor hebt das auf: dann ist der Text das Ziel.

import { stashText } from './ablage-text.js';

// Felder der Ablage selbst (Notiz) sind nie Ziel.
const PANEL_SEL = '.card--ablage';

let _field = null;
// Zählt jeden Feldwechsel: identifiziert das Ziel über einen Fetch hinweg.
let _seq = 0;

const _isTarget = (el) => el?.tagName === 'TEXTAREA' && !el.closest(PANEL_SEL);

export function noteFocus(el) {
  const next = _isTarget(el) ? el : (el?.isContentEditable ? null : _field);
  if (next === _field) return;
  _field = next;
  _seq++;
}

/** Einmalig beim Registrieren der Ablage: das Panel lädt erst beim ersten Öffnen,
 *  das Feld davor soll trotzdem bekannt sein. */
export function installInsertField() {
  if (typeof document === 'undefined') return;
  document.addEventListener('focusin', (e) => noteFocus(e.target));
}

/** Zuletzt benutztes Feld, solange es sichtbar ist, sonst null. */
export function insertField() {
  return _field?.isConnected && _field.getClientRects().length ? _field : null;
}

export const insertFieldId = () => _seq;

/** Klartext der Passage an der Schreibmarke des Felds (eine Zeile je Absatz).
 *  `insertText` hält den Undo-Verlauf des Felds und löst `input` aus. */
export function insertIntoField(field, html) {
  const text = stashText(html);
  if (!field || !text) return false;
  field.focus({ preventScroll: true });
  if (!document.execCommand('insertText', false, text)) {
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  field.scrollIntoView?.({ block: 'nearest' });
  return true;
}
