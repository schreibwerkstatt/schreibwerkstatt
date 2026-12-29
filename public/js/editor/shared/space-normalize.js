// DOM-Seite der Leerzeichen-Regel (shared/space-rule.js). Gedichte bleiben aus:
// ein breiter Zwischenraum im Vers kann gewollt sein. <pre>, <code> und Nachrichten
// lässt schon der gemeinsame Block-Durchlauf stehen, rohe Umbrüche alter Importe
// die Regel selbst (`keepBreaks`: Zeilenrand).

import { editTextBlocks } from './dash-normalize.js';
import { spaceEdits } from '../../shared/space-rule.js';

const POEM_SEL = '.poem';

/** Sichtbare doppelte Leerzeichen in `rootEl` zusammenfassen; Rückgabe = Anzahl. */
export function normalizeSpaces(rootEl) {
  if (!rootEl) return 0;
  return editTextBlocks(rootEl, (text) => spaceEdits(text), { skip: POEM_SEL, keepBreaks: true });
}
