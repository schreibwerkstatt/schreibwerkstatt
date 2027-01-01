// ⌘/Strg+F = Suchfeld der offenen Karte (Filterleiste, Buchorganizer, Volltextsuche).
//
// Ein Listener für alle Karten: das Feld trägt `data-hotkey="filterSearch"`, was
// zugleich den Kürzel-Hinweis nach dem Mausklick speist. Pflicht für jedes
// `.filter-search-input`, gegated: tests/unit/filter-search-hotkey.test.mjs.
//
// Die Editoren haben eigene Suchleisten (editor-find-card.js, book-editor-card.js)
// und behalten das Kürzel, auch für die Panels neben dem Text. Steht der Fokus
// schon im Suchfeld oder ist keines sichtbar, öffnet die Suche des Browsers.
import { isFindShortcut } from './utils/keys.js';

const FIELD = 'input[data-hotkey="filterSearch"]';
const usable = (el) => !el.disabled && el.getClientRects().length > 0;

/**
 * Sichtbares Suchfeld, das dem Fokus am nächsten liegt (Bibliotheks-Picker der
 * Quellen, Chat neben einem Board), sonst das erste der Karte.
 */
export function findFilterSearch(doc = document) {
  for (let scope = doc.activeElement || doc.body; scope; scope = scope.parentElement) {
    if (scope.matches(FIELD) && usable(scope)) return scope;
    const hit = [...scope.querySelectorAll(FIELD)].find(usable);
    if (hit) return hit;
  }
  return null;
}

export function handleFilterSearchHotkey(event, app, doc = document) {
  if (!isFindShortcut(event) || event.defaultPrevented) return;
  if (app.showEditorCard || app.showBookEditorCard || app.focusActive) return;
  if (doc.querySelector('dialog[open]')) return;
  const field = findFilterSearch(doc);
  if (!field) return;
  if (field === doc.activeElement) {
    // Gehaltene Taste: kein zweiter Druck, die Browser-Suche bleibt zu.
    if (event.repeat) event.preventDefault();
    return;
  }
  event.preventDefault();
  field.focus();
  field.select();
}

export function installFilterSearchHotkey(app, signal) {
  window.addEventListener('keydown', (e) => handleFilterSearchHotkey(e, app), { signal });
}
