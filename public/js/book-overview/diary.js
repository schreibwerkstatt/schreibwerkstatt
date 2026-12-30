// Tagebuch-Tiles der Buch-Overview (nur bei buchtyp 'tagebuch'): Lücken &
// Konsistenz, Wochentag-Rhythmus, Rückblick-Heatmap. Alles rückwärtsgewandt/
// auswertend (kein generatives Schreiben). Die ersten beiden Tiles rechnen rein
// clientseitig aus `Alpine.store('nav').pages` (Seitenname = ISO-Datum) + `tokEsts`;
// die Heatmap liest die serverseitig aggregierte `overviewRueckblickCoverage`.
//
// Compute-Bodies sind als pure `_computeXxx` extrahiert (Alpine-frei testbar);
// die memoizierten Wrapper nutzen den gemeinsamen `this._memo` aus load.js.
import { buildYmHeatRows, ymHeatCellClass } from '../book/ymheatmap.js';
import { isoAddDays as _addDays, isoDaysBetween as _dayDiff, isoWeekday } from '../utils/iso-day.js';
import { diaryDayKey } from '../book/diary-date.js';
import { parseServerTs } from '../utils/date.js';
function _prevMonthKey(monthKey) {
  let [y, m] = monthKey.split('-').map(Number);
  m -= 1;
  if (m < 1) { m = 12; y -= 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export const diaryMethods = {
  // Sortierte ISO-Daten aller datierten Abschnitte — ein Datum je Eintrag, ein
  // Tag mit mehreren Abschnitten steht mehrfach darin (docs/tagebuch-rueckblick.md).
  _diaryEntryDates(pages) {
    return (pages || []).map(p => diaryDayKey(p?.name)).filter(Boolean).sort();
  },

  diaryHasEntries() {
    const pages = Alpine.store('nav').pages || [];
    return this._memo('diaryHasEntries', [pages], () => this._diaryEntryDates(pages).length > 0);
  },

  // ── Lücken & Konsistenz ────────────────────────────────────────────────────
  // `entryDates`: ein Datum je Eintrag (sortiert). Die Monatszahlen zählen Einträge,
  // Lücken und Serie rechnen in Tagen — und nur bis heute: ein vorausdatierter
  // Abschnitt ist weder der letzte Eintrag noch das Ende einer Lücke.
  _computeDiaryGapsConsistency(entryDates, todayIso) {
    const dates = [...new Set(entryDates)].filter(d => d <= todayIso);
    const daysSinceLast = dates.length ? _dayDiff(dates[dates.length - 1], todayIso) : null;

    // Lücke = Tage OHNE Eintrag zwischen zwei Einträgen (Folgetage: 0).
    let longestGap = 0;
    for (let i = 1; i < dates.length; i++) {
      const g = _dayDiff(dates[i - 1], dates[i]) - 1;
      if (g > longestGap) longestGap = g;
    }

    // Aktuelle Serie: konsekutive Tage mit Eintrag, endend heute oder gestern
    // (heute ohne Eintrag bricht nicht — der Tag ist noch nicht vorbei).
    const set = new Set(dates);
    let cursor = todayIso;
    if (!set.has(cursor)) cursor = _addDays(todayIso, -1);
    let currentStreak = 0;
    while (set.has(cursor)) {
      currentStreak++;
      cursor = _addDays(cursor, -1);
    }

    const curMonth = todayIso.slice(0, 7);
    const prevMonth = _prevMonthKey(curMonth);
    let entriesThisMonth = 0, entriesPrevMonth = 0;
    for (const ds of entryDates) {
      const mk = ds.slice(0, 7);
      if (mk === curMonth) entriesThisMonth++;
      else if (mk === prevMonth) entriesPrevMonth++;
    }
    return { daysSinceLast, longestGap, currentStreak, entriesThisMonth, entriesPrevMonth };
  },

  diaryGapsConsistency() {
    const pages = Alpine.store('nav').pages || [];
    return this._memo('diaryGaps', [pages, this._todayIso()], () =>
      this._computeDiaryGapsConsistency(this._diaryEntryDates(pages), this._todayIso()));
  },

  // ── Wochentag-Rhythmus ─────────────────────────────────────────────────────
  // entries: [{ iso, chars }]. weekStartMon: Mo-first (de) vs Sun-first (en).
  // Liefert geordnete Buckets [{ jsDay, count, chars, pct }] (jsDay: 0=So..6=Sa).
  // `chars` eines Eintrags null = Umfang noch unbekannt (Statistik lädt nach) →
  // die Summe des Wochentags ist es auch, statt einer zu kleinen Zahl.
  _computeDiaryWeekdayRhythm(entries, weekStartMon = true) {
    const counts = new Array(7).fill(0);
    const chars = new Array(7).fill(0);
    for (const e of (entries || [])) {
      const jsDay = isoWeekday(e.iso);
      if (!Number.isInteger(jsDay)) continue;
      counts[jsDay]++;
      chars[jsDay] = e.chars == null || chars[jsDay] == null ? null : chars[jsDay] + Number(e.chars);
    }
    const order = weekStartMon ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];
    const maxCount = Math.max(1, ...counts);
    return order.map(jsDay => ({
      jsDay,
      count: counts[jsDay],
      chars: chars[jsDay],
      pct: Math.round((counts[jsDay] / maxCount) * 100),
    }));
  },

  diaryWeekdayRhythm() {
    const app = window.__app;
    const pages = Alpine.store('nav').pages || [];
    const tokEsts = app?.tokEsts || {};
    return this._memo('diaryWeekday', [pages, tokEsts, this._uiLocale()], () => {
      const entries = [];
      for (const p of pages) {
        const iso = diaryDayKey(p?.name);
        if (!iso) continue;
        entries.push({ iso, chars: tokEsts[p.id]?.chars ?? null });
      }
      const en = this._uiLocale() === 'en';
      const rows = this._computeDiaryWeekdayRhythm(entries, !en);
      // 2024-01-01 ist ein Montag — daraus jsDay → Label-Map ableiten.
      // Kalendertag-Label über _isoDayLabel (UTC-Mittag + timeZone UTC).
      const labelByDay = {};
      for (let i = 0; i < 7; i++) {
        const iso = _addDays('2024-01-01', i);
        labelByDay[isoWeekday(iso)] = this._isoDayLabel(iso, { weekday: 'short' });
      }
      return rows.map(r => ({ ...r, weekday: labelByDay[r.jsDay] }));
    });
  },

  diaryWeekdayTip(d) {
    const app = window.__app;
    return d.chars == null ? app.tn('rueckblick.entries', d.count)
      : app.tn('overview.diary.weekdayTip', d.count, { chars: this._fmtNum(d.chars) });
  },

  // ── Rückblick-Heatmap ──────────────────────────────────────────────────────
  // coverage: { months: { 'YYYY-MM': { entries, rueckblick } }, years: {...},
  //             minYear, maxYear }. Quartil-Bucketing (Level 1..4) über die
  //             positiven Monats-Eintragszahlen — analog overviewStreakHeatmap.
  _computeRueckblickHeatmap(coverage) {
    return buildYmHeatRows(coverage);
  },

  overviewRueckblickHeatmap() {
    const cov = this.overviewRueckblickCoverage;
    return this._memo('rueckblickHeatmap', [cov, this.overviewToday], () => this._computeRueckblickHeatmap(cov));
  },

  // Leertext nur, wenn die Abdeckung geladen ist. Während des Ladens steht hier
  // nichts, nach einem Fehlschlag der Fehlerhinweis (der Banner oben nennt ihn).
  rueckblickHeatmapEmptyText() {
    if (this.overviewRueckblickHeatmap().years.length) return '';
    const failed = ['rueckblick', 'overview'].some(k => (this.overviewLoadErrors || []).includes(k));
    if (failed && !this.overviewRueckblickCoverage) return window.__app.t('overview.rueckblickHeatmap.loadError');
    return this.overviewRueckblickCoverage ? window.__app.t('overview.rueckblickHeatmap.empty') : '';
  },

  // 12 lokalisierte Kurz-Monatsnamen (Spaltenköpfe + Tooltip-Zeitraum).
  rueckblickMonthLabels() {
    return this._memo('rbMonthLabels', [this._uiLocale()], () => {
      const fmt = this._dateFmt({ month: 'short' });
      const out = [];
      for (let m = 0; m < 12; m++) out.push(fmt.format(new Date(Date.UTC(2024, m, 15, 12))));
      return out;
    });
  },

  rueckblickCreatedLabel(iso) {
    if (!iso) return '';
    try {
      return this._dateFmt({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(parseServerTs(iso));
    } catch { return ''; }
  },

  // Klassen einer Heatmap-Zelle — dieselben Marker wie der Kalender der
  // Rückblick-Karte (components/year-month-heatmap.css), ohne Auswahl.
  rueckblickCellClass(cell) {
    return ymHeatCellClass(cell);
  },

  // «18 von 203 Monaten mit Rückblick»
  rueckblickSummary() {
    const h = this.overviewRueckblickHeatmap();
    return window.__app.t('rueckblick.cal.summary', { done: h.monthsWithRueckblick, total: h.monthsWithEntries });
  },

  // Tooltip einer Heatmap-Zelle (Monat oder Jahres-Spalte): Zeitraum,
  // Eintragszahl, Rückblick-Status.
  rueckblickCellTip(cell) {
    const app = window.__app;
    const period = cell.isYear
      ? `${app.t('rueckblick.grain.year')} ${cell.key}`
      : `${this.rueckblickMonthLabels()[cell.monthIdx - 1]} ${cell.key.slice(0, 4)}`;
    const entriesPart = window.__app.tn('overview.rueckblickHeatmap.tooltip.entries', cell.entries);
    const rbPart = cell.hasRueckblick
      ? app.t('overview.rueckblickHeatmap.tooltip.hasRueckblick', { date: this.rueckblickCreatedLabel(cell.createdAt) })
      : app.t('overview.rueckblickHeatmap.tooltip.noRueckblick');
    const stalePart = cell.stale ? `, ${app.t('rueckblick.cal.legendStale')}` : '';
    return `${period}: ${entriesPart}, ${rbPart}${stalePart}`;
  },
};
