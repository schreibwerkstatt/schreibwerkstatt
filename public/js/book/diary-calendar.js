// Diary-Calendar: Sidebar-Alternative für Bücher mit buchtyp='tagebuch'.
// Aggregiert `pages` mit `YYYY-MM-DD`-Namen (diary-date.js) zu Monats-Grid;
// Klick auf einen Tag mit Eintrag ruft `selectPage(page)`, auf einen leeren Tag
// bis heute legt er den Eintrag an. Eingebunden ins Root via spread in tree.js.
//
// Performance: `diaryCalendarPagesMap` läuft einmal pro Load + Cache-Invalidation
// in `loadPages`. Bei 2'400 Diary-Pages ist der Build ~3 ms (Regex-Match pro
// Page), wir wollen aber nicht pro Render rebuilden.
//
// Facade: Anlage in diary-calendar/create.js, Rückblick + Zeitraum in
// diary-calendar/review.js, reine Helfer in diary-calendar/pure.js.

import { dateTimeFormat, localIsoDate } from '../utils.js';
import { diaryDayKey } from './diary-date.js';
import {
  _computeSortedEntries, _computeStartMonth, _ensureCache, _shiftIso,
} from './diary-calendar/pure.js';
import { diaryCreateMethods } from './diary-calendar/create.js';
import { diaryReviewMethods } from './diary-calendar/review.js';

export {
  _computeAnniversary, _computeRange, _computeStartMonth, _computeSortedEntries,
} from './diary-calendar/pure.js';

// Minuten-Uhr für `diaryTodayIso`: einmal je App-Instanz.
const _todayClocks = new WeakSet();

export const diaryCalendarMethods = {
  ...diaryCreateMethods,
  ...diaryReviewMethods,

  // Map<'YYYY-MM-DD', page>. Cache invalidiert bei pages-Replacement.
  diaryCalendarPagesMap() {
    const cache = _ensureCache(this);
    if (cache.pagesRef === this.$store.nav.pages && cache.map) return cache.map;
    const m = new Map();
    const lists = new Map();
    for (const p of (this.$store.nav.pages || [])) {
      const key = diaryDayKey(p.name);
      if (!key) continue;
      if (!m.has(key)) { m.set(key, p); lists.set(key, [p]); }
      else lists.get(key).push(p);
    }
    cache.pagesRef = this.$store.nav.pages;
    cache.map = m;
    cache.lists = lists;
    cache.months = null;
    cache.sorted = null;
    cache.anniversary = null;
    cache.range = null;
    return m;
  },

  // Map<'YYYY-MM-DD', page[]>: alle Abschnitte eines Tages in Baumreihenfolge.
  diaryCalendarDayLists() {
    this.diaryCalendarPagesMap();
    return _ensureCache(this).lists;
  },

  // [{ key:'YYYY-MM', year, month, count }] absteigend sortiert; `count` zählt
  // Einträge, nicht Tage (zwei Abschnitte am selben Tag sind zwei Einträge).
  diaryCalendarMonths() {
    const cache = _ensureCache(this);
    // pagesRef-Check muss hier eigenständig laufen — Template ruft
    // `diaryCalendarMonths` (via Label/Combobox) vor `diaryCalendarMonthGrid`,
    // ohne pagesRef-Check würde nach Buchwechsel die alte `cache.months`-Liste
    // zurückkommen (Label + Sprung-Combobox zeigen sonst altes Buch bis ein
    // weiterer Reactive-Trigger feuert).
    if (cache.pagesRef === this.$store.nav.pages && cache.months) return cache.months;
    const lists = this.diaryCalendarDayLists();
    const counts = new Map();
    for (const [key, pages] of lists.entries()) {
      const k = key.slice(0, 7);
      counts.set(k, (counts.get(k) || 0) + pages.length);
    }
    const list = [...counts.entries()]
      .map(([k, count]) => {
        const [y, mo] = k.split('-');
        return { key: k, year: parseInt(y, 10), month: parseInt(mo, 10), count };
      })
      .sort((a, b) => b.key.localeCompare(a.key));
    cache.months = list;
    return list;
  },

  // {year, month} — explizite User-Wahl, sonst der aktuelle Monat, solange er
  // Einträge hat; sonst der jüngste Monat mit Einträgen bis heute (ein ruhendes
  // Tagebuch öffnet nicht auf einem leeren Raster). «Heute eintragen» springt
  // nach der Anlage selbst in den aktuellen Monat.
  diaryCalendarCurrentMonth() {
    if (this.diaryCalendarYearMonth) return this.diaryCalendarYearMonth;
    // „Heute" in der App-Zeitzone — dieselbe Quelle wie isToday im Grid.
    const todayIso = this._diaryToday();
    const now = { year: parseInt(todayIso.slice(0, 4), 10), month: parseInt(todayIso.slice(5, 7), 10) };
    const latest = _computeStartMonth(this.diaryCalendarMonths(), todayIso.slice(0, 7));
    return latest || now;
  },

  // «Heute» (YYYY-MM-DD, App-Zeitzone). Liest den reaktiven `diaryTodayIso`,
  // damit das Raster um Mitternacht neu rechnet; vor dem ersten Uhr-Tick die
  // Uhrzeit direkt.
  _diaryToday() {
    return this.diaryTodayIso || localIsoDate();
  },

  // Startet die Minuten-Uhr für `diaryTodayIso` (x-init der Kalender-Sidebar).
  // Zusätzlich beim Zurückkehren in den Tab: ein schlafender Rechner verpasst
  // die Intervall-Ticks.
  _diaryStartTodayClock() {
    const tick = () => {
      const iso = localIsoDate();
      if (this.diaryTodayIso !== iso) this.diaryTodayIso = iso;
    };
    tick();
    const key = globalThis.Alpine?.raw ? globalThis.Alpine.raw(this) : this;
    if (_todayClocks.has(key)) return;
    _todayClocks.add(key);
    setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  },

  // 6x7-Grid, jeweils { date:'YYYY-MM-DD', dayNum, inMonth, hasPage, page,
  // pages, count, isToday, canCreate }. `page` ist der erste Eintrag des Tages,
  // `pages` alle. Monday als Wochenanfang (Swiss).
  diaryCalendarMonthGrid() {
    const { year, month } = this.diaryCalendarCurrentMonth();
    const first = new Date(Date.UTC(year, month - 1, 1));
    const dayOfWeek = (first.getUTCDay() + 6) % 7;
    const lists = this.diaryCalendarDayLists();
    const todayIso = this._diaryToday();
    const editable = !!this.canEdit?.();
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const off = i - dayOfWeek;
      const d = new Date(Date.UTC(year, month - 1, 1 + off));
      const ds = d.toISOString().slice(0, 10);
      const pages = lists.get(ds) || [];
      const page = pages[0] || null;
      cells.push({
        date: ds,
        dayNum: d.getUTCDate(),
        inMonth: d.getUTCMonth() === month - 1,
        hasPage: !!page,
        page,
        pages,
        count: pages.length,
        isToday: ds === todayIso,
        // Leerer Tag bis heute: Klick legt den Eintrag an (Nachtrag).
        canCreate: !page && editable && ds <= todayIso,
      });
    }
    // Ein Tab-Halt fürs ganze Raster (Pfeiltasten führen weiter): offener
    // Eintrag › heute › erster bedienbarer Tag des Monats.
    const usable = cells.filter(c => c.hasPage || c.canCreate);
    const curId = this.currentPage?.id;
    const stop = (curId != null && usable.find(c => c.pages.some(p => p.id === curId)))
      || usable.find(c => c.isToday) || usable.find(c => c.inMonth) || usable[0];
    if (stop) stop.tabStop = true;
    return cells;
  },

  // Monatsname lokalisiert (Februar / February).
  diaryCalendarMonthLabel() {
    const { year, month } = this.diaryCalendarCurrentMonth();
    return this._formatYearMonth(year, month);
  },

  diaryCalendarLabelForMonth(monthEntry) {
    return this._formatYearMonth(monthEntry.year, monthEntry.month);
  },

  // Kalender-Arithmetik läuft in UTC (Date.UTC); formatiert wird darum ebenfalls
  // in UTC — sonst rutscht der Tag westlich von UTC auf den Vortag.
  _formatYearMonth(year, month) {
    const dt = new Date(Date.UTC(year, month - 1, 15));
    return dateTimeFormat(this.$store.shell.uiLocale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(dt);
  },

  // Wochentags-Header lokalisiert (Mo Di Mi … / Mon Tue Wed …).
  diaryCalendarWeekdayLabels() {
    const fmt = dateTimeFormat(this.$store.shell.uiLocale, { weekday: 'short', timeZone: 'UTC' });
    const labels = [];
    // 2024-01-01 ist ein Montag; davon ausgehend 7 Tage.
    for (let i = 0; i < 7; i++) {
      labels.push(fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
    }
    return labels;
  },

  diaryCalendarStep(delta) {
    const cur = this.diaryCalendarCurrentMonth();
    let m = cur.month + delta;
    let y = cur.year;
    while (m < 1) { m += 12; y -= 1; }
    while (m > 12) { m -= 12; y += 1; }
    this.diaryCalendarYearMonth = { year: y, month: m };
  },

  // Springt zum Monat mit Schlüssel `YYYY-MM`. Aus Combobox-Auswahl.
  diaryCalendarJumpTo(monthKey) {
    if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return;
    const [y, m] = monthKey.split('-');
    this.diaryCalendarYearMonth = { year: parseInt(y, 10), month: parseInt(m, 10) };
  },

  // Zeigt das Raster einen anderen Monat als den heutigen? (Sprung-Knopf «Heute»)
  diaryCalendarAwayFromToday() {
    const { year, month } = this.diaryCalendarCurrentMonth();
    return `${year}-${String(month).padStart(2, '0')}` !== this._diaryToday().slice(0, 7);
  },

  diaryCalendarGoToday() {
    const iso = this._diaryToday();
    this.diaryCalendarYearMonth = { year: parseInt(iso.slice(0, 4), 10), month: parseInt(iso.slice(5, 7), 10) };
  },

  // Klick auf einen Tag: erster Eintrag; ist schon einer des Tages offen, der
  // nächste (zyklisch) — so bleibt jeder Abschnitt des Tages erreichbar.
  selectDiaryCalendarDay(cell) {
    const pages = cell?.pages?.length ? cell.pages : (cell?.page ? [cell.page] : []);
    if (pages.length) {
      const cur = pages.findIndex(p => p.id === this.currentPage?.id);
      this.selectPage(pages[(cur + 1) % pages.length]);
      return;
    }
    if (cell?.canCreate) this._createDiaryEntry(cell.date);
  },

  diaryCalendarDayIsActive(cell) {
    const id = this.currentPage?.id;
    return id != null && (cell?.pages || []).some(p => p.id === id);
  },

  // Tooltip und Vorlese-Name eines Tages: Datum ausgeschrieben plus Zustand.
  diaryCalendarDayLabel(cell) {
    const date = this._diaryDateLabel(cell.date);
    if (cell.count > 1) return this.tn('calendar.dayEntries', cell.count, { date });
    if (cell.hasPage) {
      const preview = (cell.page.preview_text || '').trim();
      return preview ? `${date}: ${preview.length > 80 ? preview.slice(0, 80) + '…' : preview}` : date;
    }
    if (cell.canCreate) return this.t('calendar.createDayTip', { date });
    return date;
  },

  // Pfeiltasten im Raster: ±1 Tag / ±1 Woche, Bild↑/↓ ±1 Monat. Übersprungen
  // werden Tage ohne Aktion (disabled, nicht fokussierbar); am Rasterrand
  // blättert der Monat mit.
  diaryCalendarKeydown(ev) {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const date = ev.target?.closest?.('[data-date]')?.dataset?.date;
    if (!date) return;
    if (ev.key === 'PageUp' || ev.key === 'PageDown') {
      ev.preventDefault();
      this.diaryCalendarStep(ev.key === 'PageUp' ? -1 : 1);
      return;
    }
    const step = steps[ev.key];
    if (!step) return;
    ev.preventDefault();
    const grid = ev.currentTarget;
    const dir = Math.sign(step);
    const enabled = (iso) => {
      const btn = grid.querySelector(`[data-date="${iso}"]`);
      return btn && !btn.disabled ? btn : null;
    };
    // Erst das direkte Ziel (auch eine Woche weiter), dann tagweise in
    // Pfeilrichtung bis zum nächsten bedienbaren Tag; höchstens ein Jahr weit.
    let target = _shiftIso(date, step);
    for (let i = 0; i < 366; i++, target = _shiftIso(target, dir)) {
      const btn = enabled(target);
      if (btn) { btn.focus(); return; }
      if (!grid.querySelector(`[data-date="${target}"]`)) break;
    }
    if (!grid.querySelector(`[data-date="${target}"]`)) {
      // Ausserhalb des Rasters: Monat des Ziels zeigen, danach dort fokussieren.
      this.diaryCalendarYearMonth = { year: parseInt(target.slice(0, 4), 10), month: parseInt(target.slice(5, 7), 10) };
      this.$nextTick?.(() => {
        let t = target;
        for (let i = 0; i < 42; i++, t = _shiftIso(t, dir)) {
          const btn = enabled(t);
          if (btn) { btn.focus(); return; }
        }
      });
    }
  },

  // Sortiert ALLE datierten Diary-Pages chronologisch (älteste zuerst). Zwei
  // Abschnitte am selben Tag stehen beide drin (Reihenfolge wie im Baum) — sonst
  // hätte der zweite keine Vor/Zurück-Navigation. Cache wie pagesMap.
  _diarySortedPages() {
    const cache = _ensureCache(this);
    this.diaryCalendarPagesMap();
    if (cache.sorted) return cache.sorted;
    cache.sorted = _computeSortedEntries(this.$store.nav.pages || []);
    return cache.sorted;
  },

  diaryPrevPage() {
    return this._diaryNeighbor(-1);
  },
  diaryNextPage() {
    return this._diaryNeighbor(1);
  },
  _diaryNeighbor(delta) {
    if (!this.currentPage) return null;
    const sorted = this._diarySortedPages();
    if (!sorted.length) return null;
    const idx = sorted.findIndex(p => p.id === this.currentPage.id);
    if (idx === -1) return null;
    const target = sorted[idx + delta];
    return target || null;
  },
  diaryGo(delta) {
    const target = this._diaryNeighbor(delta);
    if (target) this.selectPage(target);
  },

  // Sidebar-Mode-Toggle. Default ist 'tree' aus app-state; bei tagebuch
  // setzt Tree-Code beim Buchwechsel auf 'calendar' (in tree.js loadPages).
  toggleSidebarMode() {
    this.sidebarMode = this.sidebarMode === 'calendar' ? 'tree' : 'calendar';
  },

};
