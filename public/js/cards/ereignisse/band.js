// Geometrie-Schicht des Jahres-Bands: uebersetzt die (gefilterte) Event-Liste in
// Achsen-Items, packt sie in Spuren und berechnet die Achsen-Ticks. Reine
// Funktionen ohne Alpine und ohne DOM — direkt testbar
// (tests/unit/ereignisse-card-filter.test.mjs). Die Karte
// (../ereignisse-card.js) importiert und re-exportiert sie.
import { validYear, validMonth, validDay, hasEventYear, eventDate } from './date.js';
import { POINT_SUBTYPES } from './subtyp.js';
import { monthScale, buildMonthScale } from './band-monate.js';
import { buildWeekScale } from './band-wochen.js';

// Pure: übersetzt die (gefilterte) Event-Liste in normalisierte Achsen-Items für
// das Jahres-Band. Nur datierte Events (datum_year gesetzt) landen auf der Achse
// — story_tag/undatiert bleiben nur in der Liste. id = Listen-Index (Brücke zu
// [data-ev-index] für Klick→Scroll). Spannen (datum_ende_year) werden zu Range-
// Items. subtyp trägt die Farbcodierung der Liste auf die Achse. Speist
// layoutBandItems; extrahiert für Tests (ereignisse-card-filter.test.mjs).
export function buildTimelineItems(events) {
  const items = [];
  (events || []).forEach((ev, i) => {
    if (!hasEventYear(ev)) return;
    const start = eventDate(validYear(ev.datum_year), validMonth(ev.datum_month), validDay(ev.datum_day));
    const item = {
      id: i,
      start,
      year: validYear(ev.datum_year), month: validMonth(ev.datum_month), day: validDay(ev.datum_day),
      extern: ev.typ === 'extern',
      subtyp: ev.subtyp || 'sonstiges',
      content: ev.ereignis || '',
    };
    if (validYear(ev.datum_ende_year) !== null && !POINT_SUBTYPES.has(item.subtyp)) {
      const end = eventDate(validYear(ev.datum_ende_year), validMonth(ev.datum_ende_month), validDay(ev.datum_ende_day));
      if (end > start) {
        item.end = end; item.type = 'range';
        item.endYear = validYear(ev.datum_ende_year); item.endMonth = validMonth(ev.datum_ende_month);
        item.endDay = validDay(ev.datum_ende_day);
      }
      else item.type = 'point';
    } else {
      item.type = 'point';
    }
    items.push(item);
  });
  return items;
}

// Pure: früheste Start- und späteste End-/Start-Zeit (ms) der datierten
// Timeline-Items. Basis für die Sprung-Buttons (moveTo). null bei leerer Liste.
// Extrahiert für Tests (ereignisse-card-filter.test.mjs).
export function timelineBounds(items) {
  const list = items || [];
  let min = Infinity, max = -Infinity;
  for (const it of list) {
    const s = +new Date(it.start);
    const e = it.end != null ? +new Date(it.end) : s;
    if (s < min) min = s;
    if (e > max) max = e;
  }
  return Number.isFinite(min) ? { min, max } : null;
}

const YEAR_TICK_PX = 60; // Abstand der Jahreszahlen auf einer gezoomten Spur

// Jahr → ms (Jan 1, lokale Mitternacht). Gleiche Basis wie _eventDate, damit
// Achsen-Ticks und Marker auf derselben Skala sitzen.
function _yearToMs(year) {
  const d = new Date(0);
  d.setFullYear(year, 0, 1);
  d.setHours(0, 0, 0, 0);
  return +d;
}

function _unitScale(unit, items, trackPx) {
  if (unit === 'week') return buildWeekScale(items, trackPx);
  return unit === 'month' ? buildMonthScale(items, trackPx, { zoomed: true }) : null;
}

// Zeitangabe eines „+N"-Markers, so genau wie seine Säule: Jahr, Monat oder — eine
// Woche hat keinen eigenen Namen — das Datum des Ereignisses.
function _columnDate(it, scale) {
  const year = new Date(it.start).getFullYear();
  if (!scale) return { year };
  return scale.byDay ? { year, month: it.month, day: it.day } : { year, month: it.month };
}

// Pure: ordnet datierte Timeline-Items (aus buildTimelineItems) in eine
// Säulen-Dichte an und berechnet ihre x-Position als Prozent entlang [min..max].
// Statt greedy über die Breite zu streuen (zerstreutes „Konfetti") werden
// Punkt-Events nach x-Spalte gebündelt und vom Baseline (Spur 0, unten) nach
// oben gestapelt: hohe Säule = ereignisreiches Jahr, lesbar wie ein farbiges
// Histogramm. `lane` zählt von der Baseline aufwärts; CSS verankert unten.
//
// Spannen (datum_ende) liegen als horizontale Balken auf den untersten Spuren
// (unter sich greedy gepackt); Punkte stapeln darüber (baseLane = #Spannen-Spuren).
// Spannen bekommen höchstens ein Drittel der Spuren (`maxRangeLanes`): ohne Deckel
// frässen viele gleichzeitige Spannen (Ausbildungen, Beziehungen mehrerer Figuren)
// den Punkten die Säulen weg, bis jedes Jahr nur noch aus einem „+N" besteht.
// Mehr gleichzeitige Spannen teilen sich die oberste Spannen-Spur. Kein Marker
// liegt je über `maxLanes` — das Band zeichnet nur so viele Spuren.
//
// Höhe gedeckelt bei maxLanes: in dichten Jahren (z.B. viele Geburten) würde
// striktes Einzeln-Stapeln zweistellige Spurenzahlen erzwingen. Läuft eine Säule
// über, ersetzt EIN „+N"-Marker (kind:'more') die oberste Zelle der Säule statt
// als Extra-Blase zu kollidieren — die Achse bleibt flach. Kein stilles
// Wegschneiden: jedes überzählige Event zählt in count. Jeder „+N"-Marker trägt
// seine Jahre (`yearFrom`/`yearTo`); ein Klick zoomt Band und Liste auf genau
// diesen Zeitraum (Jahres-Filter der Karte).
//
// `lane`/`x`/`widthPct` werden vom Template in CSS-Custom-Props übersetzt.
// Extrahiert für Tests (ereignisse-card-filter.test.mjs).
//
// `bandWidthPx` = real gerenderte Track-Breite (vom ResizeObserver der Karte):
// nötig, weil die „+N"-Chips Text tragen und damit breiter sind als ein
// Punkt-Marker. In dichten Spannen (viele Jahre → schmale Spalten) bleiben die
// Chip-Boxen benachbarter Säulen sonst nicht auf Distanz und ihre Zahlen
// überlappen sich („+10-10"). Mit bekannter Pixelbreite lässt sich die Chip-
// Breite in Prozent umrechnen und kollidierende Chips werden links→rechts zu
// einem Sammel-Chip verschmolzen (Counts addiert, Jahre zur Spanne vereinigt).
// `bandWidthPx = 0` (Tests, erster Paint vor der Messung) ⇒ kein Merge.
//
// Spielt das Buch in wenigen Jahren, bekommt jeder Monat seine Säule statt jedes
// Jahr (band-monate.js#monthScale); `from`/`to` eines „+N"-Markers nennen dann
// neben dem Jahr den Monat, und `ticks` trägt die Monats-Beschriftung (sonst null).
//
// `unit` ('year'|'month'|'week') erzwingt die Einheit einer Säule (Zoomstufe,
// band-zoom.js); ohne Angabe entscheidet die Breite. `xById`: x-Position jedes
// Ereignisses, auch der in einem „+N" gebündelten (Sprung und Zoom-Anker).
export function layoutBandItems(items, { unit = null, minSlotPct = 1.4, maxLanes = 12, maxRangeLanes = Math.max(1, Math.floor(maxLanes / 3)), bandWidthPx = 0 } = {}) {
  const bounds = timelineBounds(items);
  if (!bounds) return { lanes: 0, markers: [], bounds: null, ticks: null, xById: new Map() };
  const spanMs = Math.max(1, bounds.max - bounds.min);
  // Liegt alles in einem Kalenderjahr (typisch nach dem Jahres-Zoom), stünde die
  // eine Säule sonst am linken Rand — sie kommt in die Mitte, wie der Tick.
  const oneYear = new Date(bounds.min).getFullYear() === new Date(bounds.max).getFullYear();
  const toPct = (ms) => ((ms - bounds.min) / spanMs) * 100;
  // Nach Start sortieren (defensiv) + Original-id für Klick→Liste behalten.
  const sorted = [...(items || [])].sort((a, b) => (+new Date(a.start)) - (+new Date(b.start)));
  const ranges = sorted.filter(it => it.type === 'range' && it.end != null);
  const points = sorted.filter(it => !(it.type === 'range' && it.end != null));
  const scale = unit ? _unitScale(unit, items, bandWidthPx) : monthScale(items, bandWidthPx);
  const xById = new Map();
  let markers = [];
  let usedLanes = 0;

  // 1) Spannen: greedy unter sich lane-packen → liegen als Balken auf den
  //    untersten Spuren. Punkte stapeln darüber.
  const rangeLaneEnd = [];
  for (const it of ranges) {
    const x = scale ? scale.x(it.year, it.month, it.day) : toPct(+new Date(it.start));
    xById.set(it.id, x);
    const xEnd = scale ? scale.x(it.endYear, it.endMonth, it.endDay) : toPct(+new Date(it.end));
    const slotEnd = Math.max(xEnd, x + minSlotPct);
    let lane = 0;
    while (lane < rangeLaneEnd.length && rangeLaneEnd[lane] > x + 0.0001) lane++;
    if (lane >= maxRangeLanes) lane = maxRangeLanes - 1; // mehr Spannen teilen die oberste Spannen-Spur
    rangeLaneEnd[lane] = slotEnd;
    if (lane + 1 > usedLanes) usedLanes = lane + 1;
    markers.push({
      kind: 'event', id: it.id, x, lane, isRange: true,
      widthPct: Math.max(xEnd - x, minSlotPct),
      subtyp: it.subtyp || 'sonstiges', extern: !!it.extern, content: it.content || '',
    });
  }
  const baseLane = Math.min(rangeLaneEnd.length, maxRangeLanes); // Punkte beginnen über den Spannen
  const capacity = Math.max(1, maxLanes - baseLane);              // Punkt-Spuren pro Säule

  // 2) Punkte je Kalenderjahr zu einer Säule bündeln (nicht nach x-Spalte —
  //    sonst spalten sich Monate desselben Jahres in Nachbar-Säulchen auf).
  //    Repräsentant-x = erstes (frühestes) Event des Jahres, damit Einzel-Events
  //    ihre exakte Position (inkl. Boundary 0%/100%) behalten.
  const cols = new Map();
  for (const it of points) {
    const start = new Date(it.start);
    const year = start.getFullYear();
    const colKey = scale ? scale.x(it.year, it.month, it.day) : year;
    let col = cols.get(colKey);
    if (!col) {
      const x = scale ? colKey : (oneYear ? 50 : toPct(+start));
      col = { x, items: [] };
      cols.set(colKey, col);
    }
    col.items.push(it);
    xById.set(it.id, col.x);
  }

  for (const col of cols.values()) {
    const list = col.items;                      // bereits nach start sortiert
    const overflow = list.length > capacity;
    const showN = overflow ? capacity - 1 : list.length; // Platz für +N-Zelle
    for (let i = 0; i < showN; i++) {
      const it = list[i];
      const lane = baseLane + i;
      if (lane + 1 > usedLanes) usedLanes = lane + 1;
      markers.push({
        kind: 'event', id: it.id, x: col.x, lane, isRange: false, widthPct: 0,
        subtyp: it.subtyp || 'sonstiges', extern: !!it.extern, content: it.content || '',
      });
    }
    if (overflow) {
      const lane = baseLane + capacity - 1;      // oberste Zelle der Säule
      if (lane + 1 > usedLanes) usedLanes = lane + 1;
      const from = _columnDate(list[0], scale), to = _columnDate(list[list.length - 1], scale);
      markers.push({ kind: 'more', id: list[showN].id, x: col.x, lane, count: list.length - showN, from, to, yearFrom: from.year, yearTo: to.year });
    }
  }

  // 3) „+N"-Chips kollisionsfrei machen: bei bekannter Pixelbreite benachbarte
  //    Chips, deren Text-Boxen überlappen würden, links→rechts verschmelzen
  //    (Count addiert, Lane = oberste der Gruppe, x = Mitte, Jahre vereinigt).
  //    Kollisionsprüfung ist *paarweise* zwischen benachbarten Original-Chips
  //    (Anker = x + Eigenbreite des letzten Mitglieds), NICHT gegen die wachsende
  //    Gruppen-Summe — ein bereits dicker Chip zieht sonst auch entfernte Nachbarn
  //    an. Liegen die Chips aber Jahr an Jahr enger als ihre Eigenbreite, kettet
  //    auch die paarweise Prüfung die ganze Strecke zu einem Chip zusammen. Das
  //    ist gewollt lesbar statt überlappend; der Inhalt bleibt erreichbar, weil
  //    der Klick auf die vereinigten Jahre zoomt.
  if (bandWidthPx > 0) {
    const more = markers.filter(m => m.kind === 'more').sort((a, b) => a.x - b.x);
    if (more.length > 1) {
      const halfPct = (count) => {
        // grobe Chip-Breite: min-width + Padding + ~Zeichenbreite des Labels.
        const px = Math.max(11, 14 + 6.5 * String('+' + count).length);
        return (px / 2) / bandWidthPx * 100;
      };
      const gapPct = 3 / bandWidthPx * 100;       // Mindestabstand zwischen Chips
      const groups = [];
      let cur = null;
      for (const m of more) {
        // Überlappt m mit dem zuletzt einsortierten Chip (dessen Eigenbreite)?
        if (cur && (m.x - cur.lastX) < halfPct(cur.lastCount) + halfPct(m.count) + gapPct) {
          cur.count += m.count;
          cur.xRight = m.x;
          cur.lastX = m.x;
          cur.lastCount = m.count;
          cur.lane = Math.max(cur.lane, m.lane);
          cur.to = m.to; // nach x sortiert, also immer der spätere
          cur.yearFrom = Math.min(cur.yearFrom, m.yearFrom);
          cur.yearTo = Math.max(cur.yearTo, m.yearTo);
          continue;
        }
        cur = { kind: 'more', id: m.id, xLeft: m.x, xRight: m.x, lastX: m.x, lastCount: m.count, lane: m.lane, count: m.count, from: m.from, to: m.to, yearFrom: m.yearFrom, yearTo: m.yearTo };
        groups.push(cur);
      }
      const mergedMore = groups.map(g => ({
        kind: 'more', id: g.id, x: (g.xLeft + g.xRight) / 2, lane: g.lane, count: g.count,
        from: g.from, to: g.to, yearFrom: g.yearFrom, yearTo: g.yearTo,
      }));
      markers = markers.filter(m => m.kind !== 'more').concat(mergedMore);
    }
  }

  return { lanes: Math.min(usedLanes, maxLanes), markers, bounds, ticks: scale?.ticks || null, xById };
}

// Pure: "nette" Jahres-Ticks für die Achsenbeschriftung. Schrittweite aus einer
// festen Leiter (1/2/5/10/…) so gewählt, dass ~targetTicks Beschriftungen
// entstehen. Liefert [{ year, x }] (x = Prozent). Extrahiert für Tests.
export function bandAxisTicks(bounds, { targetTicks = 6 } = {}) {
  if (!bounds) return [];
  const y0 = new Date(bounds.min).getFullYear();
  const y1 = new Date(bounds.max).getFullYear();
  if (y0 === y1) return [{ year: y0, x: 50 }]; // ein Jahr: Tick unter der mittigen Säule
  const yearsSpan = Math.max(1, y1 - y0);
  const ladder = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];
  const step = ladder.find(s => yearsSpan / s <= targetTicks) || ladder[ladder.length - 1];
  const spanMs = Math.max(1, bounds.max - bounds.min);
  const start = Math.ceil(y0 / step) * step;
  const ticks = [];
  for (let y = start; y <= y1; y += step) {
    ticks.push({ year: y, x: ((_yearToMs(y) - bounds.min) / spanMs) * 100 });
  }
  if (!ticks.length) ticks.push({ year: y0, x: 0 }); // sehr kurze Spanne → Start-Jahr
  return ticks;
}

// Pure: komplettes Anzeige-Modell des Jahres-Bands aus der (gefilterten) Event-
// Liste. itemCount = Anzahl datierter Items (achsen-fähig; undatierte bleiben nur
// in der Liste), lanes/markers fürs Layout, ticks für die Achse (Liste oder, bei
// Wochen, Funktion eines Ausschnitts: band-zoom.js#bandWindow). Extrahiert für
// Tests; in der Karte via _memo('band') über die gefilterte Liste gecacht.
// `unit` + `viewPx` (sichtbare Breite) setzt eine Zoomstufe; `bandWidthPx` ist dann
// die Breite der ganzen Spur.
export function buildBandModel(events, bandWidthPx = 0, { unit = null, viewPx = bandWidthPx } = {}) {
  const items = buildTimelineItems(events);
  const wide = unit && viewPx > 0 ? bandWidthPx / viewPx : 1;
  const { lanes, markers, bounds, ticks, xById } = layoutBandItems(items, { bandWidthPx, unit, minSlotPct: 1.4 / wide });
  const axis = ticks || bandAxisTicks(bounds, unit ? { targetTicks: Math.max(1, Math.floor(bandWidthPx / YEAR_TICK_PX)) } : {});
  return { itemCount: items.length, lanes, markers, ticks: axis, bounds, xById };
}
