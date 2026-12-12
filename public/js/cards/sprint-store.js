// Alpine.store('sprint') — Schreibsprint im Header. Liegt im Store (nicht in
// einer Karte), weil der Knopf im Root-Header rendert und ein laufender Sprint
// jeden Kartenwechsel und Buchwechsel überlebt — es gibt keine Karte, die ihn
// hosten könnte (gleiche Begründung wie Alpine.store('progress')).
//
// Felder:
//   running     — laufender Sprint { bookId, startedAt (ISO), plannedSeconds|null,
//                 goalChars|null, charsStart, lastChars } oder null. Überlebt einen
//                 Reload über localStorage (`sw_sprint`); `lastChars` ist die letzte
//                 gemessene Live-Summe des Sprint-Buchs (Endstand, falls der User
//                 beim Ablauf in einem anderen Buch ist).
//   popoverOpen — Popover am Header-Knopf.
//   mode        — 'time' | 'chars' (Formular der nächsten Runde).
//   minutes / goalChars — Zielwerte des Formulars.
//   result      — Bilanz des zuletzt beendeten Sprints (sprint.js#sprintResult + saved).
//   saving      — POST /me/sprints läuft.
// Rechnung: public/js/sprint.js. Komponente: cards/header-sprint.js.

const STORAGE_KEY = 'sw_sprint';

function _readRunning() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || !Number.isInteger(s.bookId) || !Number.isFinite(Date.parse(s.startedAt))
        || !Number.isFinite(s.charsStart)) return null;
    return s;
  } catch { return null; }
}

export function persistRunningSprint(running) {
  try {
    if (running) localStorage.setItem(STORAGE_KEY, JSON.stringify(running));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* privater Modus: Sprint lebt nur bis zum Reload */ }
}

export function registerSprintStore() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.store('sprint', {
    running: _readRunning(),
    popoverOpen: false,
    mode: 'time',
    minutes: 25,
    goalChars: 1000,
    result: null,
    saving: false,
    error: '',
  });
}
