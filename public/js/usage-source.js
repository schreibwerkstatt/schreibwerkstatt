// Quelle einer Karten-Öffnung (`card.open`, Spalte `source`) aus der letzten
// Geste: ein Capture-Listener merkt sich Ort und Zeitpunkt des letzten Klicks
// bzw. Tastenkürzels, features-usage.js#_trackFeatureUsage holt sie ab, wenn
// kurz danach eine Karte aufgeht. Bewusst nicht an jeder Aufrufstelle markiert:
// Karten öffnen aus Dutzenden Stellen (Seitenbaum, Kopfzeile, Avatar-Menü,
// Widgets der Buch-Übersicht, Querverweise aus anderen Karten, Kürzel) — eine
// vergessene Stelle bliebe still ohne Quelle. Die Palette markiert zusätzlich
// selbst (markNextUsageSource), die Markierung geht vor.
//
// Werte (Allowlist: lib/usage-events.js#SOURCES):
//   palette  — Klick in der Command-Palette
//   sidebar  — Seitenbaum (samt Kartenknöpfen im Kopf)
//   tools    — Werkzeug-Kachel der Buch-Übersicht (bookoverview-tools.html)
//   tile     — übriges Widget der Buch-Übersicht
//   header   — Kopfzeile inkl. Avatar-Menü, Buchwahl, Heute-Ring, Sprint
//   card     — Querverweis aus einer anderen Karte
//   shortcut — Tastenkürzel (Chord oder Taste ausserhalb eines Textfelds)
//   other    — Klick anderswo (z. B. ein nach <body> teleportiertes Popover)
//   auto     — keine Geste kurz davor (Deeplink, Wiederherstellen, Automatik)

import { isTextEntry } from './utils/scroll-when-ready.js';

// Zeitfenster zwischen Geste und Öffnung. Grosszügig, weil manche Karten erst
// nach einem Ladevorgang aufgehen; die Geste wird beim Abholen verbraucht,
// damit eine spätere automatische Öffnung sie nicht erbt.
export const GESTURE_WINDOW_MS = 4000;

// Reihenfolge zählt: der erste passende Container gewinnt (die Buch-Übersicht
// ist selbst eine `.card`).
const CLICK_SOURCES = [
  ['.palette-overlay', 'palette'],
  ['.layout-sidebar', 'sidebar'],
  ['.overview-tools', 'tools'],
  ['.card--bookoverview', 'tile'],
  ['.site-header-row, .site-header', 'header'],
  ['.card', 'card'],
];

export function classifyClickSource(target) {
  const el = target && typeof target.closest === 'function' ? target : target?.parentElement;
  if (!el || typeof el.closest !== 'function') return 'other';
  for (const [sel, source] of CLICK_SOURCES) {
    if (el.closest(sel)) return source;
  }
  return 'other';
}

// Zählt der Tastendruck als Kürzel? Chords immer, sonst nur ausserhalb von
// Textfeldern (`/`, `?`, `E`). Enter/Leertaste auf einem Knopf lösen danach
// ein `click` aus, das die Quelle mit dem Ort des Knopfs überschreibt.
export function isShortcutKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return true;
  return !isTextEntry(event.target);
}

let _last = null;

export function noteGesture(source, at = Date.now()) {
  _last = { source, at };
}

export function takeGestureSource(now = Date.now()) {
  const g = _last;
  _last = null;
  if (!g || now - g.at > GESTURE_WINDOW_MS) return 'auto';
  return g.source;
}

/** Wie eine Leiste aufging (`panel.open`, `via`). Verbraucht die Geste nicht: die
 *  Karten-Öffnung holt sie selbst ab. */
export function gestureVia(now = Date.now()) {
  if (!_last || now - _last.at > GESTURE_WINDOW_MS) return 'auto';
  return ['palette', 'shortcut', 'auto'].includes(_last.source) ? _last.source : 'click';
}

let _installed = false;
export function installUsageSourceTracking(win = window) {
  if (_installed || !win?.addEventListener) return;
  _installed = true;
  win.addEventListener('click', (e) => noteGesture(classifyClickSource(e.target)), true);
  win.addEventListener('keydown', (e) => {
    if (e.repeat || !isShortcutKey(e)) return;
    noteGesture('shortcut');
  }, true);
}
