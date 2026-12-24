// Diary-Kalender: Rückblick «An diesem Tag» und Zeitraum-Suche (KI-frei, rein
// lesend) samt Datums-Labels. Teil von book/diary-calendar.js (Facade).

import { formatIsoDay } from '../../utils.js';
import { _computeAnniversary, _computeRange, _ensureCache } from './pure.js';

export const diaryReviewMethods = {
  // Bezugstag = heute als `MM-DD`, TZ-aware (app.timezone), nicht Browser-TZ.
  diaryAnniversaryToday() {
    return this._diaryToday().slice(5);
  },

  // [{ key, year, yearsAgo, weekday, preview, page }] absteigend nach Jahr.
  // Cache an pagesRef + Bezugstag gekoppelt (Invalidierung in diaryCalendarPagesMap).
  diaryAnniversaryEntries() {
    const cache = _ensureCache(this);
    const mmdd = this.diaryAnniversaryToday();
    if (cache.pagesRef === this.$store.nav.pages && cache.anniversary && cache.anniversaryKey === mmdd) {
      return cache.anniversary;
    }
    const lists = this.diaryCalendarDayLists();
    const todayYear = parseInt(this._diaryToday().slice(0, 4), 10);
    const list = _computeAnniversary(lists, mmdd, todayYear).map(e => ({
      ...e,
      weekday: this._diaryWeekdayLabel(e.key),
      preview: e.page?.preview_text || '',
    }));
    cache.anniversary = list;
    cache.anniversaryKey = mmdd;
    return list;
  },

  // [{ key, dateLabel, weekday, preview, page }] absteigend nach Datum.
  // Cache an pagesRef + Von/Bis-Bereich gekoppelt.
  diaryRangeEntries() {
    const cache = _ensureCache(this);
    const ck = `${this.diaryRangeFrom}|${this.diaryRangeTo}`;
    if (cache.pagesRef === this.$store.nav.pages && cache.range && cache.rangeKey === ck) {
      return cache.range;
    }
    const lists = this.diaryCalendarDayLists();
    const list = _computeRange(lists, this.diaryRangeFrom, this.diaryRangeTo).map(e => ({
      ...e,
      dateLabel: this._diaryDateLabel(e.key),
      weekday: this._diaryWeekdayLabel(e.key),
      preview: e.page?.preview_text || '',
    }));
    cache.range = list;
    cache.rangeKey = ck;
    return list;
  },

  // Wochentag (lang) eines `YYYY-MM-DD` — Kalendertag-Label (utils/date.js#formatIsoDay).
  _diaryWeekdayLabel(dateIso) {
    return formatIsoDay(dateIso, this.$store.shell.uiLocale, { weekday: 'long' });
  },

  // Volles Datum (z.B. „3. Juni 2025") eines `YYYY-MM-DD`.
  _diaryDateLabel(dateIso) {
    return formatIsoDay(dateIso, this.$store.shell.uiLocale, { day: 'numeric', month: 'long', year: 'numeric' });
  },

  diaryAnniversaryYearsAgoLabel(yearsAgo) {
    return this.tn('diary.anniversary.yearsAgo', yearsAgo);
  },

  // Aufklapp-Zustand des „An diesem Tag"-Panels pro Buch (+ User) im
  // localStorage. Default `true` (offen) für Bücher ohne gespeicherte Wahl.
  // `_loadDiaryAnniversaryOpen` ruft tree.js#loadPages bei jedem Buchwechsel.
  _diaryAnniversaryStorageKey(bookId) {
    if (!bookId) return '';
    return `sw:diaryAnniversaryOpen:${this.$store.session.currentUser?.email || ''}:${bookId}`;
  },
  _loadDiaryAnniversaryOpen() {
    try {
      const key = this._diaryAnniversaryStorageKey(this.$store.nav.selectedBookId);
      if (!key) return true;
      const raw = localStorage.getItem(key);
      return raw === null ? true : raw === '1';
    } catch { return true; }
  },
  toggleDiaryAnniversaryOpen() {
    this.diaryAnniversaryOpen = !this.diaryAnniversaryOpen;
    try {
      const key = this._diaryAnniversaryStorageKey(this.$store.nav.selectedBookId);
      if (key) localStorage.setItem(key, this.diaryAnniversaryOpen ? '1' : '0');
    } catch { /* quota / disabled storage — ignore */ }
  },
};
