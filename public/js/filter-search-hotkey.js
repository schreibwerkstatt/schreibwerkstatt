// ⌘/Strg+F = Suchfeld der offenen Karte (Filterleiste, Buchorganizer, Volltextsuche).
//
// Ein Listener für alle Karten: das Feld trägt `data-hotkey="filterSearch"`, was
// zugleich den Kürzel-Hinweis nach dem Mausklick speist. Pflicht für jedes
// `.filter-search-input`, gegated: tests/unit/filter-search-hotkey.test.mjs.
//
// Die Editoren haben eigene Suchleisten (editor-find-card.js, book-editor-card.js)
// und behalten das Kürzel, auch für die Panels neben dem Text. Steht der Fokus
// schon im Suchfeld oder ist keines sichtbar, öffnet die Suche des Browsers.
//
// Esc leert dasselbe Feld (auch die der Panels neben dem Editor); im leeren Feld
// gehört die Taste der Umgebung (Ablage schliessen, zurück in den Text).
import { hasCommandModifier, isFindShortcut, isImeComposing } from './utils/keys.js';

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

const WRAP = '.filter-search-wrap, .search-affix';
const clearButton = (el) => {
  const wrap = el.closest(WRAP);
  return wrap && (wrap.querySelector('.search-clear--icon') || wrap.parentElement.querySelector('.search-clear'));
};

/**
 * Esc im gefüllten Suchfeld. Der Klick aufs Lösch-X führt aus, was die Karte beim
 * Leeren sonst noch tut; das `input`-Event davor ersetzt ein verzögertes `x-model`,
 * das den getippten Text sonst nachträglich zurückschriebe.
 */
export function handleFilterSearchEscape(event) {
  if (event.key !== 'Escape' || event.shiftKey || hasCommandModifier(event)) return;
  if (event.defaultPrevented || isImeComposing(event)) return;
  const field = event.target;
  if (!field?.matches?.(`${FIELD}, input.filter-search-input`) || !field.value) return;
  const clear = clearButton(field);
  // Sammel-Eingabe der Mehrfachauswahl: gleiche Optik, aber keine Suche.
  if (!clear && !field.matches(FIELD)) return;
  event.preventDefault();
  event.stopPropagation();
  field.value = '';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  clear?.click();
}

export function installFilterSearchHotkey(app, signal) {
  window.addEventListener('keydown', (e) => handleFilterSearchHotkey(e, app), { signal });
  // Capture: vor den Esc-Handlern der Panels, in denen das Feld steht.
  window.addEventListener('keydown', handleFilterSearchEscape, { signal, capture: true });
}
