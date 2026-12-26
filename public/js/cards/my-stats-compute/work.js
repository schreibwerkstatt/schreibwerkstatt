// Textarbeit fuer „Meine Statistik": Schreibtempo, haeufigste Fehlertypen,
// Neu/gestrichen und Schreibort. Facade: cards/my-stats-compute.js.
// Regeln: docs/my-stats.md.

import { tempoRows } from '../../book/bookstats-avg.js';
import { isoAddDays, isoDaysBetween, filterByWindow } from './series.js';

const num = (v) => Number(v) || 0;

/**
 * Schreibtempo (Zeichen pro Stunde) ueber alle Buecher: Σ Zuwachs / Σ Stunden
 * der Tage, an denen beides gemessen ist — dieselbe Tagesregel wie in der
 * Buchentwicklung (`tempoRows`). Bestand geteilt durch Schreibzeit waere falsch:
 * Text von vor der Zeiterfassung stuende ohne Zeit im Zaehler.
 * Nur Tage mit eigener Schreibzeit; `others` (Zeit der Mitautoren) steht mit im
 * Nenner, weil der Zuwachs buchweit ist.
 */
export function computeWritingPace(historyRows, writingRows, { others = [], from = null, to = null } = {}) {
  const snaps = new Map(), time = new Map();
  for (const r of historyRows || []) {
    if (!snaps.has(r.book_id)) snaps.set(r.book_id, []);
    snaps.get(r.book_id).push(r);
  }
  for (const r of filterByWindow(writingRows, 'date', from, to)) {
    if (num(r.seconds) <= 0) continue;
    if (!time.has(r.book_id)) time.set(r.book_id, new Map());
    const m = time.get(r.book_id);
    m.set(r.date, (m.get(r.date) || 0) + num(r.seconds));
  }
  for (const r of others || []) {
    const m = time.get(r.book_id);
    if (m?.has(r.date)) m.set(r.date, m.get(r.date) + num(r.seconds));
  }
  let chars = 0, hours = 0;
  for (const [id, days] of time) {
    const rows = (snaps.get(id) || []).slice().sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : 1));
    for (const t of tempoRows(rows, [...days].map(([date, seconds]) => ({ date, seconds })))) {
      if (t.cph == null) continue;
      chars += t.cph * t.hours;
      hours += t.hours;
    }
  }
  return hours > 0 ? Math.round(chars / hours) : 0;
}

// Trend der Fehlertypen ohne Zeitraum: letzte 90 Tage gegen die 90 davor.
export const ERROR_TREND_DAYS = 90;
// Weniger gepruefte Woerter tragen keinen Vergleich.
const ERROR_TREND_MIN_WORDS = 1000;
const ERROR_TREND_RATIO = 0.2;

/**
 * Haeufigste Fehlertypen im Zeitraum. Rows je (Tag, Typ) aus lib/lektorat-profile.js.
 * `acceptedPct`: Anteil uebernommen an den entschiedenen (null = keine). Trend:
 * Fundstellen der Erstpruefungen je 1000 Woerter gegen die gleich lange Zeit davor
 * (−1 = seltener); null, wenn eine Seite zu wenig Text hat.
 */
export function computeErrorTypes(rows, wordRows, win, todayIso) {
  const by = new Map();
  const inWin = filterByWindow(rows, 'date', win.from, win.to);
  for (const r of inWin) {
    const t = by.get(r.typ) || { typ: r.typ, found: 0, decided: 0, accepted: 0 };
    t.found += num(r.found); t.decided += num(r.decided); t.accepted += num(r.accepted);
    by.set(r.typ, t);
  }
  const curTo = win.active && win.to && win.to < todayIso ? win.to : todayIso;
  const curFrom = win.active && win.from ? win.from : isoAddDays(curTo, -(ERROR_TREND_DAYS - 1));
  const prevTo = isoAddDays(curFrom, -1);
  const prevFrom = isoAddDays(prevTo, -isoDaysBetween(curFrom, curTo));
  const words = (f, t) => filterByWindow(wordRows, 'date', f, t).reduce((s, r) => s + num(r.words), 0);
  const wCur = words(curFrom, curTo), wPrev = words(prevFrom, prevTo);
  const comparable = wCur >= ERROR_TREND_MIN_WORDS && wPrev >= ERROR_TREND_MIN_WORDS;
  const perK = (typ, f, t, w) => (filterByWindow(rows, 'date', f, t)
    .reduce((s, r) => s + (r.typ === typ ? num(r.first) : 0), 0) / w) * 1000;
  const list = [...by.values()].filter(t => t.found > 0).sort((a, b) => b.found - a.found || (a.typ < b.typ ? -1 : 1));
  const max = list[0]?.found || 1;
  return {
    hasData: list.length > 0,
    total: list.reduce((s, t) => s + t.found, 0),
    prevFrom, prevTo,
    rows: list.map((t) => {
      const rate = comparable ? perK(t.typ, curFrom, curTo, wCur) : null;
      const prevRate = comparable ? perK(t.typ, prevFrom, prevTo, wPrev) : null;
      const trend = !comparable ? null
        : rate > prevRate * (1 + ERROR_TREND_RATIO) ? 1 : rate < prevRate * (1 - ERROR_TREND_RATIO) ? -1 : 0;
      return {
        typ: t.typ, found: t.found,
        pct: Math.round((t.found / max) * 100),
        acceptedPct: t.decided > 0 ? Math.round((t.accepted / t.decided) * 100) : null,
        rate, prevRate, trend,
      };
    }),
  };
}

// Quelle einer Revision → Schreibort. Uebernommene KI-Vorschlaege und geloeste
// Konflikte entstehen im Notebook-Editor.
const PLACE_OF_SOURCE = { focus: 'focus', book: 'book', macapp: 'macapp', androidapp: 'androidapp' };

/**
 * Geschriebene und gestrichene Zeichen im Zeitraum plus Anteil je Schreibort.
 * Rows { date, source, mobile, added, removed } aus writing_activity. Anteile
 * zaehlen bewegte Zeichen (neu + gestrichen): auch Ueberarbeiten ist Arbeit am Ort.
 */
export function computeActivity(rows, win) {
  let added = 0, removed = 0, mobile = 0;
  const places = new Map();
  for (const r of filterByWindow(rows, 'date', win.from, win.to)) {
    const moved = num(r.added) + num(r.removed);
    added += num(r.added);
    removed += num(r.removed);
    if (r.mobile) mobile += moved;
    const key = PLACE_OF_SOURCE[r.source] || 'notebook';
    places.set(key, (places.get(key) || 0) + moved);
  }
  const total = added + removed;
  const pct = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);
  return {
    hasData: total > 0,
    added, removed, net: added - removed,
    removedPct: pct(removed),
    mobilePct: pct(mobile),
    places: [...places].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
      .map(([key, n]) => ({ key, moved: n, share: pct(n) })),
  };
}
