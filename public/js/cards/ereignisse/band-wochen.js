// Wochen-Skala des Zeitbands (Zoomstufe «Wochen»): jede Kalenderwoche ab Montag
// bekommt einen gleich breiten Platz. Rein und ohne DOM; Konsument: band.js.
//
// Vor der ersten Woche eines Monats liegt ein Platz für Ereignisse, von denen nur
// der Monat bekannt ist, vor dem Januar einer für nur jahrgenaue: sie in eine Woche
// zu stellen wäre eine falsche Angabe. Eine Woche gehört zum Monat ihres Montags.

const DAY_MS = 86400000;
const WEEK_LABEL_PX = 40; // darunter bleiben die Wochen neben dem Monatsnamen unbeschriftet

const _utc = (year, month, day) => {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  return Math.round(+d / DAY_MS);
};
// Laufende Woche seit 1970 (der 1.1.1970 war ein Donnerstag) und ihr Montag.
const _weekOf = (day) => Math.floor((day + 3) / 7);
const _monday = (week) => new Date((week * 7 - 3) * DAY_MS);

// Platznummer einer Woche: je begonnenem Monat und je begonnenem Jahr einer mehr.
function _weekSlot(week) {
  const d = _monday(week);
  const year = d.getUTCFullYear();
  return week + year * 12 + d.getUTCMonth() + year;
}
function _slotOf(year, month, day) {
  if (month != null && day != null) return _weekSlot(_weekOf(_utc(year, month, day)));
  // Erste Woche, deren Montag im Monat liegt; davor der Monats-, davor der Jahresplatz.
  const firstWeek = _weekOf(_utc(year, month ?? 1, 1) + 6);
  return _weekSlot(firstWeek) - (month == null ? 2 : 1);
}

// Erste Woche mit Platz >= slot (Platznummern steigen mit der Woche).
function _weekAtSlot(slot, lo, hi) {
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (_weekSlot(mid) < slot) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * → `{ x(year, month, day) → Prozent, n, byDay, ticks(vonPct, bisPct) }`.
 * `ticks` ist eine Funktion des Ausschnitts: über Jahrhunderte hätte die ganze
 * Achse Zehntausende Striche. Woche `{ year, month, day, label, x }` (Tag des
 * Montags), Monat `day: null`, Jahresplatz `month: null`.
 */
export function buildWeekScale(items, trackPx = 0) {
  let first = Infinity, last = -Infinity, minYear = Infinity, maxYear = -Infinity;
  for (const it of items) {
    const a = _slotOf(it.year, it.month, it.day);
    first = Math.min(first, a);
    minYear = Math.min(minYear, it.year);
    maxYear = Math.max(maxYear, it.year, it.endYear ?? it.year);
    last = Math.max(last, a, it.endYear != null ? _slotOf(it.endYear, it.endMonth, it.endDay) : a);
  }
  const n = last - first + 1;
  const xOf = (slot) => ((slot - first + 0.5) / n) * 100;
  const roomy = trackPx / n >= WEEK_LABEL_PX;
  const ticks = (fromPct = 0, toPct = 100) => {
    const from = Math.max(first, first + Math.floor((fromPct / 100) * n));
    const to = Math.min(last, first + Math.ceil((toPct / 100) * n));
    const out = [];
    const push = (slot, tick) => { if (slot >= from && slot <= to) out.push({ ...tick, x: xOf(slot) }); };
    for (let w = _weekAtSlot(from, _weekOf(_utc(minYear - 1, 12, 1)), _weekOf(_utc(maxYear + 1, 2, 1))); ; w++) {
      const slot = _weekSlot(w);
      const step = slot - _weekSlot(w - 1);
      const d = _monday(w);
      const year = d.getUTCFullYear(), month = d.getUTCMonth() + 1;
      if (step > 2) push(slot - 2, { year, month: null, day: null, withYear: false });
      if (step > 1) push(slot - 1, { year, month, day: null, withYear: month > 1 });
      if (slot > to) break;
      // Neben dem Monatsnamen ist auf schmalen Plätzen kein Raum für eine Zahl.
      push(slot, { year, month, day: d.getUTCDate(), label: roomy || (step === 1 && _weekSlot(w + 1) - slot === 1), withYear: false });
    }
    return out;
  };
  return { x: (year, month, day) => xOf(_slotOf(year, month, day)), n, byDay: true, ticks };
}
