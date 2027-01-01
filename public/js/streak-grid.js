// Geteilte Mechanik der GitHub-Stil-Streak-Heatmap (52 Wochen × 7 Tage).
// Konsumenten:
//   - Buch-Uebersicht: geschriebene Zeichen pro Tag (book-overview/stats.js)
//   - „Meine Statistik": Schreibsekunden pro Tag (cards/my-stats-compute.js)
//
// Beide zeigten dasselbe Raster mit derselben Wochentags-Ausrichtung, demselben
// Quartil-Bucketing und derselben Serien-Zaehlung — sie unterschieden sich
// einzig im Wert pro Tag. Genau der ist hier ein Callback; alles andere lebt
// nur noch hier.
//
// Pure Funktion (Alpine-/DOM-frei) → direkt unit-testbar, siehe
// tests/unit/streak-grid.test.mjs.
import { dateTimeFormat, localIsoDate } from './utils.js';
import { isoAddDays } from './utils/iso-day.js';
import { quartileLevelFor } from './book/ymheatmap.js';

export const STREAK_WEEKS = 52;

// Spalten, die eine Monatsbeschriftung nach rechts mindestens braucht.
const MONTH_LABEL_COLS = 3;

/**
 * Monatsachse des Rasters: je Wochenspalte das Datum, dessen Monat darüber
 * steht, sonst null. Beschriftet wird die Spalte mit dem Monatsersten; die
 * erste Spalte zusätzlich, wenn bis zum nächsten Monat genug Platz ist. Am
 * rechten Rand fehlt der Platz, dort bleibt die Spalte leer.
 * @param {Array} weeks  `weeks` aus buildStreakGrid
 * @returns {(string|null)[]}
 */
export function streakMonthStarts(weeks) {
  const firsts = weeks.map((week, i) => (i > weeks.length - MONTH_LABEL_COLS
    ? null
    : week.find(c => c?.iso?.endsWith('-01'))?.iso ?? null));
  if (firsts.length && !firsts.slice(0, MONTH_LABEL_COLS).some(Boolean)) firsts[0] = weeks[0][0]?.iso ?? null;
  return firsts;
}

// Achsen-Beschriftung in der UI-Sprache: Monatskürzel je Wochenspalte ('' ohne)
// und die sieben Zeilen Mo..So, davon nur jede zweite (Mo/Mi/Fr) — alle sieben
// wären enger als die Zellen hoch sind. Kalendertage, darum UTC-Mittag in 'UTC'.
function _axisLabels(weeks, locale) {
  const month = dateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
  const day = dateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const monday = Date.UTC(2027, 0, 4, 12); // 2027-01-04 ist ein Montag
  return {
    monthLabels: streakMonthStarts(weeks).map(iso => (iso ? month.format(new Date(iso + 'T12:00:00Z')) : '')),
    dayLabels: Array.from({ length: 7 }, (_, i) => (i % 2 === 0 && i < 6 ? day.format(new Date(monday + i * 86400000)) : '')),
  };
}

/**
 * Streak-Raster + Serien-Kennzahlen aus einer Tageswert-Funktion bauen.
 *
 * Das Raster laeuft auf HEUTE zu: die rechte Spalte ist die laufende Woche,
 * Zeile 0 ist Montag. Zellen hinter heute sind `future` (leer gerendert, nie
 * eingefaerbt), Zellen ohne Datenlage bekommen `value: null` — das ist bewusst
 * von `0` unterschieden, denn „nichts geschrieben" und „nichts gemessen"
 * duerfen nicht gleich aussehen.
 *
 * Einfaerbung: Quartile ueber die POSITIVEN Tageswerte (geteilte Mechanik mit
 * der Jahr×Monat-Heatmap, siehe book/ymheatmap.js#quartileLevelFor).
 *
 * Serie: aufeinanderfolgende Tage mit Wert > 0. Ein heute noch leerer Tag
 * bricht die laufende Serie NICHT — der Tag ist noch nicht vorbei.
 *
 * @param {object} opts
 * @param {(iso: string) => number|null} opts.valueForIso  Tageswert.
 * @param {Date}   [opts.todayLocal]   Referenz-„heute" (Tests).
 * @param {number} [opts.weeks]        Spaltenzahl.
 * @param {(cell) => object} [opts.decorate]  Zusatzfelder pro Zelle
 *   (Tooltip, fachliche Aliase). Bekommt die Basiszelle inkl. `future`.
 * @param {string} [opts.locale]       UI-Sprache der Achsen-Beschriftung.
 * @returns {{weeks: Array, weeksCount: number, monthLabels: string[], dayLabels: string[], currentStreak: number,
 *            longestStreak: number, totalActiveDays: number}}
 */
export function buildStreakGrid({
  valueForIso,
  todayLocal = new Date(),
  weeks = STREAK_WEEKS,
  decorate = null,
  locale = 'de',
} = {}) {
  // Heute = App-TZ-Datum; Wochentag und alle Tagesschritte per ISO-/UTC-
  // Arithmetik. Kein getDay()/setHours() der Browser-TZ: steht der Browser in
  // einer anderen Zone als die App, laege das Raster sonst einen Tag daneben.
  const isoToday = localIsoDate(new Date(todayLocal));
  const [ty, tm, td] = isoToday.split('-').map(Number);
  const dowMon = (new Date(Date.UTC(ty, tm - 1, td)).getUTCDay() + 6) % 7; // Mo=0 ... So=6
  const startOffset = (weeks - 1) * 7 + dowMon;

  // Tageswerte EINMAL ziehen — Raster und Serien-Zaehlung lesen dieselbe Reihe
  // statt jede fuer sich zu rechnen (das war die dritte Kopie der Regel).
  const series = []; // chronologisch, aeltester zuerst
  const valueByIso = new Map();
  for (let off = startOffset; off >= 0; off--) {
    // Heute einmal bestimmt, danach reine Kalenderarithmetik: ein
    // localIsoDaysAgo je Tag riefe ~730-mal toLocaleDateString mit Zeitzone.
    const iso = isoAddDays(isoToday, -off);
    const value = valueForIso(iso);
    valueByIso.set(iso, value);
    series.push({ iso, value });
  }

  const active = (v) => v != null && v > 0;
  const levelFor = quartileLevelFor(series.filter(x => active(x.value)).map(x => x.value));

  const makeCell = (base) => (decorate ? { ...base, ...decorate(base) } : base);

  const grid = [];
  for (let w = 0; w < weeks; w++) grid.push([null, null, null, null, null, null, null]);
  for (let i = 0; i < weeks * 7; i++) {
    const col = Math.floor(i / 7);
    const row = i % 7;
    const offsetDays = ((weeks - 1) - col) * 7 + (dowMon - row);
    if (offsetDays < 0) {
      grid[col][row] = makeCell({ iso: null, value: null, level: 0, future: true });
      continue;
    }
    const iso = isoAddDays(isoToday, -offsetDays);
    const value = valueByIso.has(iso) ? valueByIso.get(iso) : null;
    grid[col][row] = makeCell({ iso, value, level: levelFor(value), future: false });
  }

  let longest = 0, run = 0;
  for (const x of series) {
    if (active(x.value)) { run++; if (run > longest) longest = run; }
    else run = 0;
  }

  let current = 0;
  for (let i = series.length - 1; i >= 0; i--) {
    const x = series[i];
    // Heute noch offen (kein Wert / 0) bricht die Serie nicht.
    if (i === series.length - 1 && x.iso === isoToday && !active(x.value)) continue;
    if (active(x.value)) current++;
    else break;
  }

  return {
    weeks: grid,
    weeksCount: weeks,
    ..._axisLabels(grid, locale),
    currentStreak: current,
    longestStreak: longest,
    totalActiveDays: series.filter(x => active(x.value)).length,
  };
}
