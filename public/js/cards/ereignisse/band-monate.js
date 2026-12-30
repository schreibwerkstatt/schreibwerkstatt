// Monats-Skala des Zeitbands. Spielt ein Buch in einem Sommer, läge auf der
// Jahresachse alles in einer einzigen Säule. Dann bekommt jeder Monat einen
// gleich breiten Platz. Rein und ohne DOM; Konsument: band.js#layoutBandItems.
//
// Je Jahr dreizehn Plätze: Platz 0 für Ereignisse, von denen nur das Jahr bekannt
// ist (sie in den Januar zu stellen wäre eine falsche Angabe), dann die Monate 1–12.

const SLOTS_PER_YEAR = 13;
const MIN_SLOT_PX = 14;   // Punkt-Marker (11px) + Luft
const LABEL_PX = 46;      // Platz einer Monats-Beschriftung
const YEAR_LABEL_PX = 66; // Platz für Monat mit Jahr («Aug 2005»)
const FALLBACK_SLOTS = 3 * SLOTS_PER_YEAR; // Breite noch nicht gemessen
const FALLBACK_LABELS = 16;
const STEPS = [1, 2, 3, 6, 12];

const slotOf = (year, month) => year * SLOTS_PER_YEAR + (month ?? 0);

function _ticks(first, last, x, bandWidthPx, allYears) {
  const maxLabels = bandWidthPx > 0 ? Math.max(1, Math.floor(bandWidthPx / LABEL_PX)) : FALLBACK_LABELS;
  const step = STEPS.find(s => (last - first + 1) / s <= maxLabels) || 12;
  const ticks = [];
  for (let slot = first; slot <= last; slot++) {
    const year = Math.floor(slot / SLOTS_PER_YEAR);
    const month = slot - year * SLOTS_PER_YEAR;
    if (month === 0) ticks.push({ year, month: null, withYear: false, x: x(year, null) });
    // Der erste Tick steht immer und nennt das Jahr mit. Bei weitem Abstand entfällt
    // der Januar: er stünde direkt neben der Jahreszahl.
    else if (slot === first || ((month - 1) % step === 0 && (step === 1 || month > 1))) {
      ticks.push({ year, month, withYear: allYears || slot === first, x: x(year, month) });
    }
  }
  return ticks;
}

/**
 * Monats-Skala für die Achsen-Items (buildTimelineItems) oder null, wenn die
 * Jahresachse besser passt: weniger als zwei Monate belegt, weniger als ein
 * Drittel der Ereignisse mit Monat, oder zu viele Monate für die Breite.
 * → `{ x(year, month) → Prozent, ticks: [{ year, month|null, withYear, x }] }`
 */
export function monthScale(items, bandWidthPx = 0) {
  const list = items || [];
  const dated = list.filter(it => it.month != null);
  if (new Set(dated.map(it => slotOf(it.year, it.month))).size < 2 || dated.length * 3 < list.length) return null;
  const scale = buildMonthScale(list, bandWidthPx);
  return (bandWidthPx > 0 ? scale.n * MIN_SLOT_PX > bandWidthPx : scale.n > FALLBACK_SLOTS) ? null : scale;
}

/**
 * Dieselbe Skala ohne die Frage, ob sie passt: für die Zoomstufe «Monate», deren
 * Spur so breit ist, wie sie sein muss. `zoomed`: nach dem Scrollen steht das Jahr
 * nicht mehr im Bild, darum nennt es dort jeder Monat, sobald der Platz reicht.
 * `n` = Zahl der Plätze.
 */
export function buildMonthScale(items, bandWidthPx = 0, { zoomed = false } = {}) {
  let first = Infinity, last = -Infinity;
  for (const it of items) {
    const a = slotOf(it.year, it.month);
    const b = it.endYear != null ? slotOf(it.endYear, it.endMonth) : a;
    first = Math.min(first, a);
    last = Math.max(last, a, b);
  }
  const n = last - first + 1;
  const x = (year, month) => ((slotOf(year, month) - first + 0.5) / n) * 100;
  return { x, n, ticks: _ticks(first, last, x, bandWidthPx, zoomed && bandWidthPx / n >= YEAR_LABEL_PX) };
}
