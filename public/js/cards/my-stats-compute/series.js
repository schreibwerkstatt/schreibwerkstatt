// Zeitreihen- und Snapshot-Helfer fuer „Meine Statistik" (Facade:
// cards/my-stats-compute.js). Pure Funktionen, Alpine-/DOM-frei.
//
// Alle Datumsrechnungen laufen auf ISO-Tagesstrings (YYYY-MM-DD) per UTC —
// nie auf Uhrzeiten der Browser-TZ, die von der App-Zeitzone abweichen kann.

import { isoAddDays, isoDaysBetween, isoWeekdayMon } from '../../utils/iso-day.js';

// Kalendertag-Arithmetik: SSoT utils/iso-day.js, hier fuer die Compute-Module
// und die Facade re-exportiert.
export { isoAddDays, isoDaysBetween, isoWeekdayMon };

// Tages-ISO → Bucket-Schluessel je Granularitaet. Der Schluessel ist selbst ein
// sortierbares ISO-Datum (Monday-of-week bzw. Monatserster), damit X-Achse +
// Label-Formatierung dieselbe Datumslogik wie der Tagesfall nutzen koennen.
//   'day'   → das Datum selbst
//   'week'  → Montag der Kalenderwoche
//   'month' → erster Tag des Monats
export function bucketizeIso(iso, gran) {
  if (gran === 'month') return iso.slice(0, 7) + '-01';
  if (gran === 'week') return isoAddDays(iso, -isoWeekdayMon(iso));
  return iso;
}

// Lueckenlose Bucket-Folge von `fromIso` bis `toIso` (inklusive) — die X-Achse
// einer Delta-Reihe (Schreibzeit), auf der ein Tag ohne Wert eine 0 ist und
// keine Luecke, die die Achse zusammenschiebt.
export function bucketRange(fromIso, toIso, gran) {
  if (!fromIso || !toIso || fromIso > toIso) return [];
  const out = [];
  let cur = bucketizeIso(fromIso, gran);
  const end = bucketizeIso(toIso, gran);
  while (cur <= end) {
    out.push(cur);
    if (gran === 'month') {
      const [y, m] = cur.split('-').map(Number);
      cur = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    } else {
      cur = isoAddDays(cur, gran === 'week' ? 7 : 1);
    }
  }
  return out;
}

// Zeitreihe { date, value } auf Buckets verdichten. mode='sum' summiert die
// Werte je Bucket (Tages-Deltas wie Schreibminuten), mode='last' nimmt den Wert
// des juengsten Tages je Bucket (kumulative Snapshot-Groessen wie Zeichen).
// Liefert eine nach Bucket sortierte [{ bucket, value }]-Liste.
export function aggregateByBucket(points, gran, mode) {
  if (gran === 'day') {
    return points.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map(p => ({ bucket: p.date, value: p.value }));
  }
  const buckets = new Map(); // bucket → { sum, lastDate, lastVal }
  for (const p of points) {
    const key = bucketizeIso(p.date, gran);
    const cur = buckets.get(key);
    if (!cur) {
      buckets.set(key, { sum: p.value, lastDate: p.date, lastVal: p.value });
    } else {
      cur.sum += p.value;
      if (p.date >= cur.lastDate) { cur.lastDate = p.date; cur.lastVal = p.value; }
    }
  }
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([bucket, v]) => ({ bucket, value: mode === 'last' ? v.lastVal : v.sum }));
}

// Rows auf ein Zeitfenster [from, to] (inklusive, ISO-Strings) einschraenken.
// from/to je null = unbegrenzt. dateField ist der Feldname mit dem Tagesdatum
// (writing/lektorat: 'date', book_stats_history: 'recorded_at').
export function filterByWindow(rows, dateField, from, to) {
  return (rows || []).filter(r => {
    const d = r[dateField];
    if (!d) return false;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });
}

// Schreib-Sekunden pro Tag ueber alle Buecher summieren → Map(date → seconds).
export function secondsByDate(writingRows) {
  const m = new Map();
  for (const r of (writingRows || [])) {
    const d = r.date;
    if (!d) continue;
    m.set(d, (m.get(d) || 0) + (Number(r.seconds) || 0));
  }
  return m;
}

// ── Snapshot-Helfer (book_stats_history) ────────────────────────────────────
// Letzter Snapshot je Buch (max recorded_at).
export function latestSnapshotPerBook(historyRows) {
  const m = new Map();
  for (const r of (historyRows || [])) {
    const prev = m.get(r.book_id);
    if (!prev || r.recorded_at > prev.recorded_at) m.set(r.book_id, r);
  }
  return m;
}

// Aeltester Snapshot je Buch (min recorded_at).
export function earliestSnapshotPerBook(historyRows) {
  const m = new Map();
  for (const r of (historyRows || [])) {
    const prev = m.get(r.book_id);
    if (!prev || r.recorded_at < prev.recorded_at) m.set(r.book_id, r);
  }
  return m;
}

// Letzter Snapshot je Buch mit recorded_at <= cutoff (ISO YYYY-MM-DD) — der
// juengste vorhandene, nicht einer exakt am Stichtag (Wochenenden, Luecken und
// die ausgeduennte Monats-Historie aelter als ein Jahr).
export function snapshotPerBookOnOrBefore(historyRows, cutoffIso) {
  const m = new Map();
  for (const r of (historyRows || [])) {
    if (r.recorded_at > cutoffIso) continue;
    const prev = m.get(r.book_id);
    if (!prev || r.recorded_at > prev.recorded_at) m.set(r.book_id, r);
  }
  return m;
}

// Erster Snapshot je Buch mit recorded_at >= fromIso (und <= toIso, falls gesetzt).
export function firstSnapshotPerBookInWindow(historyRows, fromIso, toIso = null) {
  const m = new Map();
  for (const r of (historyRows || [])) {
    if (r.recorded_at < fromIso) continue;
    if (toIso && r.recorded_at > toIso) continue;
    const prev = m.get(r.book_id);
    if (!prev || r.recorded_at < prev.recorded_at) m.set(r.book_id, r);
  }
  return m;
}

// Aktives Zeitfenster der Karte { active, from, to } (ISO, inklusive; null =
// unbegrenzt). Freies Von/Bis hat Vorrang vor dem Tages-Preset; ein
// vertauschtes Von/Bis gilt als Bereich (kleineres Datum = Von). Preset N Tage
// = genau N Kalendertage inklusive heute (heute − (N−1) … heute).
export function resolveWindow({ rangeDays = 0, from = '', to = '', todayIso }) {
  if (from || to) {
    let f = from || null, t = to || null;
    if (f && t && f > t) [f, t] = [t, f];
    return { active: true, from: f, to: t };
  }
  if (rangeDays > 0) return { active: true, from: isoAddDays(todayIso, -(rangeDays - 1)), to: todayIso };
  return { active: false, from: null, to: null };
}

// Summe je Snapshot-Tag ueber ALLE Buecher, die bis dahin einen Stand haben —
// ein Buch ohne Zeile an diesem Tag zaehlt mit seinem letzten bekannten Stand
// (ausgefallener Nacht-Sync, Teil-Sync von heute, unterschiedliche Monatsend-
// Tage in der ausgeduennten Historie). Ohne das summierte jeder Tag nur die
// Buecher mit Zeile, und die Linie braeche um den Bestand des fehlenden ein.
// Rows: { book_id, date, value }; liefert [{ date, value }] chronologisch.
export function carryForwardTotals(rows) {
  const byDate = new Map(); // date → [{ book_id, value }]
  for (const r of (rows || [])) {
    if (!r.date) continue;
    if (!byDate.has(r.date)) byDate.set(r.date, []);
    byDate.get(r.date).push(r);
  }
  const last = new Map(); // book_id → value
  let total = 0;
  const out = [];
  for (const date of [...byDate.keys()].sort()) {
    for (const r of byDate.get(date)) {
      const v = Number(r.value) || 0;
      total += v - (last.get(r.book_id) || 0);
      last.set(r.book_id, v);
    }
    out.push({ date, value: total });
  }
  return out;
}

// Spannen-Grenzen (Tage) der Zeitachsen-Vorwahl: bis ~ein Quartal je Tag, bis
// zwei Jahre je Woche, darueber je Monat — die Historie aelter als ein Jahr ist
// ohnehin nur monatlich und stuende auf einer Tagesachse wie einzelne Tage da.
export const AUTO_GRAN_DAY_MAX = 90;
export const AUTO_GRAN_WEEK_MAX = 730;
export function autoGranularity(spanDays) {
  const d = Number(spanDays) || 0;
  if (d <= AUTO_GRAN_DAY_MAX) return 'day';
  if (d <= AUTO_GRAN_WEEK_MAX) return 'week';
  return 'month';
}

// Snapshot-Historie plus ein Live-Punkt fuer heute: der Nacht-Snapshot von
// heute existiert noch nicht, die Inhalts-Linie endete sonst gestern. Je Buch
// aus `booksDetail` (Live-Stand page_stats) eine Zeile mit `recorded_at = today`;
// Felder ohne Live-Wert (Wortformen, Kapitel, Lesbarkeit, Import-Zaehler)
// traegt sie aus dem juengsten Snapshot des Buchs weiter — eine schon
// vorhandene heutige Zeile (Import-Sync) eingeschlossen, sie ist der frischeste
// Stand dieser Felder. Zeichen/Woerter/Abschnitte ersetzt der Live-Stand.
// Buecher ohne Inhalt und ohne Snapshot bleiben draussen.
export function withLiveToday(historyRows, booksDetail, todayIso) {
  const rows = Array.isArray(historyRows) ? historyRows : [];
  if (!Array.isArray(booksDetail) || !booksDetail.length || !todayIso) return rows;
  const latest = latestSnapshotPerBook(rows.filter(r => r.recorded_at <= todayIso));
  const live = [];
  for (const b of booksDetail) {
    const prev = latest.get(b.book_id);
    const chars = Number(b.chars) || 0;
    if (!prev && chars <= 0) continue;
    live.push({ ...(prev || {}), book_id: b.book_id, recorded_at: todayIso,
      chars, words: Number(b.words) || 0, page_count: Number(b.pages) || 0, live: true });
  }
  if (!live.length) return rows;
  const liveIds = new Set(live.map(r => r.book_id));
  return [...rows.filter(r => !(r.recorded_at === todayIso && liveIds.has(r.book_id))), ...live];
}

// Nur Zeilen, in denen die Kennzahl erfasst ist: NULL heisst «an diesem Tag nicht
// gemessen» (Wortformen vor dem ersten Wortschatz-Scan), nicht 0 — als 0
// gezeichnet stuerzte die Kurve ab und schnellte am ersten Messtag hoch.
// `normseiten` rechnet aus den Zeichen.
export function rowsWithMetric(rows, metric) {
  const field = metric === 'normseiten' ? 'chars' : metric;
  return (rows || []).filter(r => r[field] != null);
}
