// Alpine.store('sprint') — Schreibsprint im Header. Liegt im Store (nicht in
// einer Karte), weil der Knopf im Root-Header rendert und ein laufender Sprint
// jeden Kartenwechsel und Buchwechsel überlebt — es gibt keine Karte, die ihn
// hosten könnte (gleiche Begründung wie Alpine.store('progress')).
//
// Felder:
//   running     — laufender Sprint { bookId (String), user, startedAt (ISO),
//                 plannedSeconds|null, goalChars|null, charsStart, ownChars } oder
//                 null. `charsStart` = Live-Summe beim Start, `ownChars` = Delta der
//                 eigenen Saves seither. Überlebt einen Reload über localStorage
//                 (`sw_sprint`) und gleicht sich über das `storage`-Ereignis
//                 zwischen Tabs ab.
//   popoverOpen — Popover am Header-Knopf.
//   mode        — 'time' | 'chars' (Formular der nächsten Runde).
//   minutes / goalChars — Zielwerte des Formulars.
//   result      — Bilanz des zuletzt beendeten Sprints (sprint.js#sprintResult + saved).
//   pending     — Body des beendeten, noch nicht gespeicherten Sprints («Erneut speichern»).
//   saving      — POST /me/sprints läuft.
// Rechnung: public/js/sprint.js. Komponente: cards/header-sprint.js.

import { parseStoredSprint, addSprintChars, SPRINT_DEFAULT_MINUTES } from '../sprint.js';

const STORAGE_KEY = 'sw_sprint';

function _readRunning() {
  try { return parseStoredSprint(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}

export function persistRunningSprint(running) {
  try {
    if (running) localStorage.setItem(STORAGE_KEY, JSON.stringify(running));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* privater Modus: Sprint lebt nur bis zum Reload */ }
}

/** Eigener Save (book/tree/stats.js#_syncPageStatsAfterSave): Zeichen-Delta
 *  dem laufenden Sprint gutschreiben, wenn der Save im Sprint-Buch lag. Basis
 *  ist der neueste Stand in localStorage — ein zweiter Tab desselben Sprints
 *  kann inzwischen eigene Zeichen gutgeschrieben haben. */
export function noteOwnSprintChars(bookId, delta) {
  const s = window.Alpine?.store?.('sprint');
  const cur = s?.running;
  if (!cur) return;
  const latest = _readRunning();
  const base = latest && latest.startedAt === cur.startedAt ? latest : cur;
  const next = addSprintChars(base, bookId, delta);
  if (!next) return;
  s.running = next;
  persistRunningSprint(next);
}

export function registerSprintStore() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.store('sprint', {
    running: _readRunning(),
    popoverOpen: false,
    mode: 'time',
    minutes: SPRINT_DEFAULT_MINUTES,
    goalChars: 1000,
    result: null,
    // Body des zuletzt beendeten, noch nicht gespeicherten Sprints («Erneut speichern»).
    pending: null,
    saving: false,
    error: '',
  });
  // Mehrere Tabs teilen einen Sprint: startet, beendet oder zählt ein anderer
  // Tab, übernimmt dieser den Stand (sonst speicherten beide Tabs denselben
  // Sprint beim Ablauf). `key === null`: localStorage.clear().
  window.addEventListener?.('storage', (e) => {
    if (e.key !== STORAGE_KEY && e.key !== null) return;
    window.Alpine.store('sprint').running = parseStoredSprint(e.key === null ? null : e.newValue);
  });
}
