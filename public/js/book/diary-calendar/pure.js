// Diary-Kalender: reine Helfer (ohne Alpine) und der Memo-Cache am Root.
// Teil von book/diary-calendar.js (Facade).

import { diaryDayKey } from '../diary-date.js';

const _CACHE_KEY = '_diaryCalendarCache';

// Werte einer Tages-Map: ein Abschnitt (diaryCalendarPagesMap) oder alle des
// Tages (diaryCalendarDayLists). Die Listen-Funktionen nehmen beide Formen.
const _asList = (v) => (Array.isArray(v) ? v : [v]);

// Pure: alle Einträge mit gleichem `MM-DD` und Jahr < `todayYear`, absteigend
// nach Jahr, gleicher Tag in Baumreihenfolge. `map` ist Map<'YYYY-MM-DD', page | page[]>.
// Exakt-Matching auf `MM-DD` (29.02. matcht nur echte 29.02.-Einträge).
export function _computeAnniversary(map, todayMMDD, todayYear) {
  const out = [];
  for (const [key, v] of map.entries()) {
    if (key.slice(5) !== todayMMDD) continue;
    const year = parseInt(key.slice(0, 4), 10);
    if (year >= todayYear) continue;
    for (const page of _asList(v)) out.push({ key, year, yearsAgo: todayYear - year, page });
  }
  // Array.sort ist stabil: Einträge desselben Tages behalten ihre Reihenfolge.
  out.sort((a, b) => b.year - a.year);
  return out;
}

// Pure: alle Einträge im inklusiven Bereich [from, to] (ISO-Strings, sortierbar),
// absteigend nach Datum. Bei from > to werden die Grenzen getauscht; eine leere
// Grenze ist offen («ab 1.3.» / «bis 1.3.»), beide leer → keine Suche.
export function _computeRange(map, from, to) {
  if (!from && !to) return [];
  let lo = from || '', hi = to || '9999-12-31';
  if (from && to && lo > hi) { lo = to; hi = from; }
  const out = [];
  for (const [key, v] of map.entries()) {
    if (key >= lo && key <= hi) for (const page of _asList(v)) out.push({ key, page });
  }
  out.sort((a, b) => b.key.localeCompare(a.key));
  return out;
}

// Pure: Startmonat des Kalenders ohne User-Wahl. `months` absteigend wie
// diaryCalendarMonths(); `todayMonthKey` = 'YYYY-MM'. Liefert den jüngsten Monat
// mit Einträgen, der nicht in der Zukunft liegt, oder null.
export function _computeStartMonth(months, todayMonthKey) {
  const hit = (months || []).find(m => m.key <= todayMonthKey);
  return hit ? { year: hit.year, month: hit.month } : null;
}

// Pure: alle Pages mit Tagesdatum chronologisch, gleicher Tag in Eingangsreihenfolge.
export function _computeSortedEntries(pages) {
  return pages
    .map((page, i) => ({ page, i, key: diaryDayKey(page?.name) }))
    .filter(e => e.key)
    .sort((a, b) => a.key.localeCompare(b.key) || a.i - b.i)
    .map(e => e.page);
}

// Pure: `YYYY-MM-DD` um `days` Tage verschoben (UTC-Arithmetik, DST-frei).
export function _shiftIso(iso, days) {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + days));
  return d.toISOString().slice(0, 10);
}

// Pure: Datum um `delta` Monate verschoben, Tag aufs Monatsende gekappt (31.1. → 28.2.).
export function _shiftIsoMonth(iso, delta) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + delta;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(+iso.slice(8, 10), last))).toISOString().slice(0, 10);
}

export function _ensureCache(app) {
  if (!app[_CACHE_KEY]) app[_CACHE_KEY] = { pagesRef: null, map: null, lists: null, months: null, createChain: null };
  return app[_CACHE_KEY];
}
