// Tageswechsel bei offenem Tab. Der Heute-Ring und die Buchübersicht rechnen
// gegen den Snapshot des Vortags; den schreibt der Nachtlauf erst nach
// Mitternacht (lib/cron.js, 00:05). Ein über Nacht offener Tab zeigte sonst am
// Morgen die Zeichen von gestern als heute geschrieben.
import { EVT } from '../../events.js';
import { localIsoDate } from '../../utils.js';

const TICK_MS = 60_000;
// Erst wenn der Nachtlauf durch ist, zählt ein Stand als «von heute»: was kurz
// nach Mitternacht geladen wurde, kennt den Vortags-Snapshot noch nicht.
const NIGHT_RUN_MS = 10 * 60_000;

// Scheitert der Verlauf, bleibt er «von gestern»: der nächste Versuch wartet
// jedes Mal doppelt so lange, sonst lüde die Übersicht jede Minute neu.
const RETRY_MAX_MS = 60 * 60_000;
let _retry = { key: '', at: 0, wait: 0 };

/** Tag, dem ein jetzt geladener Snapshot-Verlauf angehört. */
export function progressDay(now = Date.now()) {
  return localIsoDate(new Date(now - NIGHT_RUN_MS));
}

/** Datum nachziehen und einen Verlauf vom Vortag neu laden. */
export function checkDayChange(app) {
  const progress = app.$store.progress;
  const today = localIsoDate();
  if (progress.today !== today) progress.today = today;
  const bookId = app.$store.nav.selectedBookId;
  if (!bookId || progress.dailyProgressBookId != bookId) return;
  if (!progress.dailyProgressDay || progress.dailyProgressDay === progressDay()) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (app.$store.session?.sessionExpired) return;
  const key = `${bookId}|${progressDay()}`;
  if (_retry.key !== key) _retry = { key, at: 0, wait: TICK_MS };
  if (Date.now() < _retry.at) return;
  _retry.wait = Math.min(_retry.wait * 2, RETRY_MAX_MS);
  _retry.at = Date.now() + _retry.wait;
  // Die offene Übersicht lädt denselben Verlauf mit, dazu ihre übrigen Kacheln.
  if (app.showBookOverviewCard) {
    window.dispatchEvent(new CustomEvent(EVT.CARD_REFRESH, { detail: { name: 'bookOverview', source: 'wake' } }));
  } else {
    app.loadDailyProgress(bookId);
  }
}

export function startDayWatch(app, signal) {
  const timer = setInterval(() => checkDayChange(app), TICK_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkDayChange(app);
  }, { signal });
  signal?.addEventListener('abort', () => clearInterval(timer), { once: true });
}
