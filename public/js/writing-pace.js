// Schreibtempo und Fertigstellungs-Prognose — ein Rechenkern fuer alle
// Oberflaechen (Schreibziel-Kachel der Buch-Uebersicht, «Bücher & Ziele» und
// Gesamt-Prognose in „Meine Statistik"). Pure, Alpine-/DOM-frei. Gegated:
// tests/unit/writing-pace-single-place.test.mjs.
//
// Regeln (docs/my-stats.md „Bücher & Ziele / Prognose"):
//   * Tempo = geschriebener Zuwachs zwischen dem Stand am Fensteranfang und dem
//     Live-Stand von heute, geteilt durch die Kalendertage dazwischen, gerundet
//     auf ganze Zeichen pro Tag — mit derselben Zahl, die angezeigt wird, rechnet
//     auch die Prognose.
//   * Importe zaehlen nicht (Import-Zaehler der Snapshots), Struktur-Spruenge
//     auch nicht.
//   * Eine Prognose jenseits von FORECAST_MAX_DAYS ist keine Aussage, sondern
//     „kein nennenswertes Tempo".
import { isoAddDays, isoDaysBetween } from './utils/iso-day.js';

export const PACE_WINDOW_DAYS = 30;

// Ab dieser Tagesrate (Zeichen/Tag, in beide Richtungen) gilt ein Abschnitt
// zwischen zwei Snapshots als Struktur-Sprung — Import, eingefuegtes Kapitel,
// Seiten in ein anderes Buch verschoben — und nicht als Schreibtempo. Rund
// 17 Normseiten am Tag schreibt niemand von Hand; ein einziger Import ueber
// 250'000 Zeichen machte aus dem Schnitt sonst „fertig in zwei Tagen".
export const JUMP_CHARS_PER_DAY = 30000;

// Mindest-Verlauf fuer das Urteil „kein Fortschritt". Darunter ist ein Schnitt
// von 0 keine Aussage (frisches Buch, Ziel eben gesetzt), sondern Datenmangel.
export const MIN_HISTORY_DAYS = 7;

// Prognose nur ausweisen, wenn sie nicht ins Absurde laeuft (~14 Jahre).
export const FORECAST_MAX_DAYS = 5000;

const num = (v) => Number(v) || 0;

/**
 * Tempo eines Buchs.
 * @param {Array} rows  book_stats_history-Rows EINES Buchs, aufsteigend nach
 *   recorded_at: { recorded_at, chars, imported_chars }.
 * @param {{ todayIso:string, liveChars?:number|null, days?:number }} opts
 *   `liveChars` null = unbekannt → juengster Snapshot; 0 ist ein bekannter Stand.
 * @returns {{ pace:number, historyDays:number, jumpsExcluded:number, current:number }}
 *   `pace` kann 0 oder negativ sein; `historyDays` = Tage Verlauf dahinter.
 */
export function writtenPace(rows, { todayIso, liveChars = null, days = PACE_WINDOW_DAYS }) {
  const dated = (rows || []).filter(s => s?.recorded_at && s.recorded_at <= todayIso);
  const last = dated[dated.length - 1];
  const current = liveChars != null ? Math.round(num(liveChars)) : num(last?.chars);
  if (!last) return { pace: 0, historyDays: 0, jumpsExcluded: 0, current };

  // Basis: letzter Snapshot am/vor dem Fensteranfang; ein juengeres Buch nimmt
  // seinen aeltesten (kuerzeres Fenster, `historyDays` sagt wie lang).
  const cutoff = isoAddDays(todayIso, -days);
  let base = 0;
  for (let i = 0; i < dated.length && dated[i].recorded_at <= cutoff; i++) base = i;
  const historyDays = isoDaysBetween(dated[base].recorded_at, todayIso);
  // Der einzige Stand ist von heute: ueber null Tage gibt es kein Tempo.
  if (historyDays < 1) return { pace: 0, historyDays: 0, jumpsExcluded: 0, current };

  // Abschnittsweise summieren (Basis → Snapshots → Live-Stand); Struktur-Spruenge
  // fallen heraus. Die Zeit, die sie umspannen, bleibt im Nenner: geschrieben
  // wurde in ihr ja trotzdem nicht. Der Live-Stand erbt den Import-Zaehler des
  // juengsten Snapshots.
  const points = dated.slice(base).map(s => ({ iso: s.recorded_at, chars: num(s.chars) - num(s.imported_chars) }));
  points.push({ iso: todayIso, chars: current - num(last.imported_chars) });
  let gained = 0, jumpsExcluded = 0;
  for (let i = 1; i < points.length; i++) {
    const delta = points[i].chars - points[i - 1].chars;
    const span = Math.max(1, isoDaysBetween(points[i - 1].iso, points[i].iso));
    if (Math.abs(delta) / span > JUMP_CHARS_PER_DAY) jumpsExcluded++;
    else gained += delta;
  }
  return { pace: Math.round(gained / historyDays), historyDays, jumpsExcluded, current };
}

/** Tage bis `remaining` geschrieben ist — null ohne (nennenswertes) Tempo. */
export function forecastDays(remaining, pace) {
  if (!(pace > 0)) return null;
  const n = Math.ceil(remaining / pace);
  return n <= FORECAST_MAX_DAYS ? n : null;
}

/**
 * Prognose aus Restumfang und Tempo.
 * `state`: 'reached' | 'ok' | 'short' (zu wenig Verlauf fuer ein Urteil) |
 *          'stalled' (kein Zuwachs) | 'slow' (jenseits FORECAST_MAX_DAYS).
 * `requiredPerDay`: noetiges Tempo bis zur Frist; am Fristtag selbst der ganze
 *   Rest, nach der Frist null.
 * `onTrack`: null ohne Frist oder ohne Urteil ('short').
 */
export function forecastFinish({ remaining, pace, historyDays = Infinity, todayIso, deadlineIso = null }) {
  if (!(remaining > 0)) {
    return { state: 'reached', days: 0, date: todayIso, requiredPerDay: null, onTrack: true };
  }
  const days = forecastDays(remaining, pace);
  const date = days != null ? isoAddDays(todayIso, days) : null;
  const state = date ? 'ok'
    : historyDays < MIN_HISTORY_DAYS ? 'short'
    : pace > 0 ? 'slow' : 'stalled';
  const left = deadlineIso ? isoDaysBetween(todayIso, deadlineIso) : null;
  return {
    state, days, date,
    requiredPerDay: left != null && left >= 0 ? Math.ceil(remaining / Math.max(1, left)) : null,
    onTrack: !deadlineIso || state === 'short' ? null : date != null && date <= deadlineIso,
  };
}

/** Spanne der Prognose aus den Tempi mehrerer Fenster — null, wenn sie nicht streut. */
export function forecastRange(remaining, paces, todayIso) {
  const all = (paces || []).map(p => forecastDays(remaining, p)).filter(d => d != null);
  const lo = Math.min(...all), hi = Math.max(...all);
  if (all.length < 2 || hi <= lo) return null;
  return { from: isoAddDays(todayIso, lo), to: isoAddDays(todayIso, hi) };
}
