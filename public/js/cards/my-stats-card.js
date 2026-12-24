// Alpine.data('myStatsCard') — Sub-Komponente „Meine Statistik": aggregierte
// Schreib-Kennzahlen + Entwicklungs-Chart ueber ALLE eigenen Buecher
// (role='owner'). User-bound, nicht buch-bound — `showMyStatsCard` +
// `toggleMyStatsCard` leben im Root (generiert aus EXCLUSIVE_CARDS). Daten:
// `GET /me/profile-stats` (Tiles) + `GET /me/profile-stats-history` (Chart).

import { localeTag, localIsoDate, dateTimeFormat, CHARS_PER_NORMSEITE } from '../utils.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { sameData } from '../utils/same-data.js';
import { computeWritingTimeGrid, computeStreakStats, secondsByDate, computeWeekdayPattern, computeDerived,
         computeMilestones, computeReadability, computeWeeklyDelta, computePerBookTime, computeEffortSplit,
         computeVolumeDelta, computeGoalAttainment, computeBookGoals, computeWeekdayGoalRate,
         filterByWindow, resolveWindow, importedTotals, autoGranularity, isoDaysBetween } from './my-stats-compute.js';
import { computeVolumeByCategory } from './my-stats-category.js';
import { myStatsTrendMethods } from './my-stats-trends-methods.js';
import { myStatsChartMethods } from './my-stats-chart-methods.js';
import { seriesColor } from './chart-style.js';
import { memoMethods } from './card-memo.js';
import { openBookSettingsTab } from '../book/book-settings/open-tab.js';
import { myStatsJobsState, myStatsJobsMethods } from './my-stats-jobs-methods.js';

// Meilenstein-Label-Keys pro Kategorie (Wert via {n} interpoliert).
const MILESTONE_LABELS = {
  chars:      'mystats.milestone.chars',
  words:      'mystats.milestone.words',
  activeDays: 'mystats.milestone.activeDays',
  books:      'mystats.milestone.books',
};

export function registerMyStatsCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('myStatsCard', () => ({
    ...myStatsTrendMethods,
    ...myStatsChartMethods,
    ...myStatsJobsMethods,
    ...myStatsJobsState(),
    myStatsData: null,
    myStatsHistory: [],
    myStatsWriting: [],
    myStatsLektorat: [],
    myStatsSessions: [],
    myStatsHoursByDay: [],   // /me/profile-stats-history `hours` (Tageszeit je App-Tag)
    myStatsSprints: [],      // /me/profile-stats-history `sprints` (Kachel Sprints)
    // Messsprache je Buch ({ book_id: 'de'|'en' }) — Lesbarkeit wird je Sprache gemittelt.
    myStatsLanguages: {},
    myStatsMetric: 'chars',
    myStatsStreakMode: 'activity', // 'activity' | 'goal' — Streak-Heatmap-Faerbung
    // Globaler Zeitraum-Filter (steuert die ganze Karte). Preset-Tage
    // (30/90/365, 0 = alles) ODER freie Von/Bis-ISO-Daten — Custom hat Vorrang.
    myStatsRangeDays: 0,
    myStatsFrom: '',
    myStatsTo: '',
    myStatsChartMode: 'total', // 'total' | 'byBook'
    myStatsChartGran: 'day',   // 'day' | 'week' | 'month' — Zeitachsen-Granularitaet
    myStatsCumulative: false,  // nur fuer Zeit-Metriken (kumulierte Schreib-/Lektoratszeit)
    myStatsLoading: false,
    myStatsError: '',
    // Leerzustand des Entwicklungs-Charts: '' | 'noData' (nichts im Zeitraum) |
    // 'noHistory' (noch kein Nacht-Snapshot) | 'loadError' (Verlauf nicht
    // ladbar). Gesetzt von renderMyStatsChart().
    myStatsChartEmpty: '',
    // /me/profile-stats-history fehlgeschlagen: der Chart zeigt einen Fehler
    // statt des Leerzustands „füllt sich nachts".
    myStatsHistoryError: false,
    _memos: {},
    _lifecycle: null,

    init() {
      // Buchübergreifend: kein Reset bei book:changed/view:reset, Refresh ohne Buch.
      this._lifecycle = setupCardLifecycle(this, {
        name: 'myStats',
        showFlag: 'showMyStatsCard',
        showNeedsBookId: false,
        onShow: () => Promise.all([this.loadMyStats(), this.loadMyJobStats()]),
        onHide: () => this._destroyChart(),
        refreshNeedsBookId: false,
        onCardRefresh: () => { this.loadMyStats(); this.loadMyJobStats(); },
        wake: () => { this.loadMyStats({ silent: true }); this.loadMyJobStats({ silent: true }); },
      });
    },

    destroy() {
      this._lifecycle?.destroy();
      this._destroyChart();
      this._disconnectMyStatsThemeObserver();
    },

    /** `silent`: Tab-Rueckkehr — Kacheln bleiben stehen, gleiche Daten aendern
     *  nichts; neue Daten zeichnen den Chart neu, ohne die gewaehlte
     *  Granularitaet zu ueberschreiben. Ein Fehler laesst den alten Stand stehen. */
    async loadMyStats({ silent = false } = {}) {
      if (silent) return this._syncMyStatsSilently();
      this.myStatsLoading = true;
      this.myStatsError = '';
      this._memos = {};
      try {
        const [statsR, histR] = await Promise.all([
          fetch('/me/profile-stats', { credentials: 'same-origin' }),
          fetch('/me/profile-stats-history', { credentials: 'same-origin' }),
        ]);
        if (!statsR.ok) throw new Error('HTTP ' + statsR.status);
        this.myStatsData = await statsR.json();
        this.myStatsHistoryError = !histR.ok;
        if (!histR.ok) console.error('[myStats load] Verlauf: HTTP ' + histR.status);
        const hist = histR.ok ? await histR.json() : {};
        this.myStatsHistory = Array.isArray(hist.history) ? hist.history : [];
        this.myStatsWriting = Array.isArray(hist.writing) ? hist.writing : [];
        this.myStatsLektorat = Array.isArray(hist.lektorat) ? hist.lektorat : [];
        this.myStatsSessions = Array.isArray(hist.sessions) ? hist.sessions : [];
        this.myStatsHoursByDay = Array.isArray(hist.hours) ? hist.hours : [];
        this.myStatsSprints = Array.isArray(hist.sprints) ? hist.sprints : [];
        this.myStatsLanguages = (hist.languages && typeof hist.languages === 'object') ? hist.languages : {};
      } catch (e) {
        console.error('[myStats load]', e);
        this.myStatsError = window.__app.t('mystats.loadError');
        this.myStatsData = null;
        this.myStatsHistory = [];
        this.myStatsWriting = [];
        this.myStatsLektorat = [];
        this.myStatsSessions = [];
        this.myStatsHoursByDay = [];
        this.myStatsSprints = [];
        this.myStatsLanguages = {};
      } finally {
        this.myStatsLoading = false;
      }
      this._applyAutoGran();
      // rAF in $nextTick: Canvas erst nach Layout-Pass vermessen (sonst 0×0).
      this.$nextTick(() => requestAnimationFrame(() => this.renderMyStatsChart()));
    },

    async _syncMyStatsSilently() {
      try {
        const [statsR, histR] = await Promise.all([
          fetch('/me/profile-stats', { credentials: 'same-origin' }),
          fetch('/me/profile-stats-history', { credentials: 'same-origin' }),
        ]);
        if (!statsR.ok || !histR.ok) return;
        const data = await statsR.json();
        const hist = await histR.json();
        const next = {
          myStatsData: data,
          myStatsHistory: Array.isArray(hist.history) ? hist.history : [],
          myStatsWriting: Array.isArray(hist.writing) ? hist.writing : [],
          myStatsLektorat: Array.isArray(hist.lektorat) ? hist.lektorat : [],
          myStatsSessions: Array.isArray(hist.sessions) ? hist.sessions : [],
          myStatsHoursByDay: Array.isArray(hist.hours) ? hist.hours : [],
          myStatsSprints: Array.isArray(hist.sprints) ? hist.sprints : [],
          myStatsLanguages: (hist.languages && typeof hist.languages === 'object') ? hist.languages : {},
        };
        const changed = Object.keys(next).filter(k => !sameData(next[k], this[k]));
        if (!changed.length) return;
        for (const k of changed) this[k] = next[k];
        this.myStatsHistoryError = false;
        this._memos = {};
        this.$nextTick(() => requestAnimationFrame(() => this.renderMyStatsChart()));
      } catch (e) {
        console.error('[myStats sync]', e);
      }
    },

    // Chart-Kachel steht, sobald es Inhalt gibt — auch ohne Historie (dann
    // erklaert der Leerzustand, dass sich der Verlauf nachts fuellt).
    get myStatsHasChart() { return this.myStatsHasContent; },

    // Eigene Buecher mit Inhalt oder erfasster Schreibzeit — Gate fuer die Kacheln.
    get myStatsHasContent() {
      const d = this.myStatsData;
      return !!d && ((Number(d.chars) || 0) > 0 || (Number(d.writing_seconds) || 0) > 0);
    },

    // Memo-Helper (cards/card-memo.js); Reset bei jedem Daten-Reload via this._memos = {} in loadMyStats().
    ...memoMethods,

    // ── Zeitraum-Filter (steuert die ganze Karte) ──────────────────────────
    // Aktives Fenster { active, from, to } — Regeln in resolveWindow
    // (my-stats-compute/series.js): Custom vor Preset, vertauschtes Von/Bis als
    // Bereich, Preset N Tage = genau N Tage inklusive heute.
    myStatsWindow() {
      return resolveWindow({ rangeDays: this.myStatsRangeDays, from: this.myStatsFrom,
                             to: this.myStatsTo, todayIso: localIsoDate() });
    },
    get myStatsWindowActive() { return this.myStatsWindow().active; },

    // Auf das Fenster gefilterte Zeitreihen (memoized; deps inkl. from/to).
    _winWriting() {
      const w = this.myStatsWindow();
      return this._memo('winWriting', [this.myStatsWriting, w.from, w.to], () =>
        filterByWindow(this.myStatsWriting, 'date', w.from, w.to));
    },
    _winLektorat() {
      const w = this.myStatsWindow();
      return this._memo('winLektorat', [this.myStatsLektorat, w.from, w.to], () =>
        filterByWindow(this.myStatsLektorat, 'date', w.from, w.to));
    },
    _sumSeconds(rows) {
      return (rows || []).reduce((s, r) => s + (Number(r.seconds) || 0), 0);
    },

    // Preset waehlen → Custom-Felder leeren. Custom setzen → Preset auf 0.
    myStatsSetPreset(days) {
      this.myStatsRangeDays = days;
      this.myStatsFrom = '';
      this.myStatsTo = '';
      this._onRangeChange();
    },
    _onRangeChange() {
      // Vertauschtes Von/Bis in den Feldern tauschen, damit Anzeige und Rechnung
      // denselben Bereich zeigen.
      if (this.myStatsFrom && this.myStatsTo && this.myStatsFrom > this.myStatsTo) {
        [this.myStatsFrom, this.myStatsTo] = [this.myStatsTo, this.myStatsFrom];
      }
      // Memos haengen an from/to → aktualisieren sich selbst; nur Chart neu zeichnen.
      this._applyAutoGran();
      this.$nextTick(() => requestAnimationFrame(() => this.renderMyStatsChart()));
    },

    // Zeitachsen-Granularitaet des Charts nach der Spanne des Zeitraums vorwaehlen
    // (autoGranularity). Ohne Von: ab dem aeltesten Datenpunkt. Die Buttons
    // ueberschreiben die Wahl bis zum naechsten Zeitraumwechsel.
    _applyAutoGran() {
      const w = this.myStatsWindow();
      const to = w.to || localIsoDate();
      let from = w.from;
      if (!from) {
        for (const r of this.myStatsHistory) if (!from || r.recorded_at < from) from = r.recorded_at;
        for (const r of this.myStatsWriting) if (!from || r.date < from) from = r.date;
      }
      this.myStatsChartGran = from ? autoGranularity(isoDaysBetween(from, to) + 1) : 'day';
    },

    // Im Zeitraum produzierter Netto-Umfang (Zeichen/Woerter/Abschnitte). Ohne
    // Filter: Live-Gesamtstand aus page_stats; mit Filter: Endstand (Live-Stand,
    // wenn das Fenster bis heute reicht) minus Snapshot-Basis vor dem Fenster.
    // `approximated`: fuer mind. ein Buch fehlt der Snapshot vor dem Fenster.
    myStatsVolume() {
      const w = this.myStatsWindow();
      if (!w.active) {
        const d = this.myStatsData || {};
        return { chars: d.chars || 0, words: d.words || 0, pages: d.pages || 0, approximated: false };
      }
      const detail = this.myStatsData?.books_detail;
      return this._memo('volume', [this.myStatsHistory, detail, w.from, w.to], () =>
        computeVolumeDelta(this.myStatsHistory, w.from, w.to, { booksDetail: detail }));
    },

    // ── Schreibrhythmus (aus der gefilterten writing-Zeitreihe) ────────────
    // Raster = letzte 52 Wochen (ungefiltert, eigenes Memo — ein Zeitraumwechsel
    // baut es nicht neu), Serien-Kennzahlen = Zeitfenster.
    myStatsStreak() {
      const grid = this._memo('streakGrid', [this.myStatsWriting], () =>
        computeWritingTimeGrid(this.myStatsWriting, new Date()));
      const win = this._winWriting();
      const stats = this._memo('streakStats', [win], () =>
        computeStreakStats(secondsByDate(win), localIsoDate()));
      return this._memo('streak', [grid, stats], () => ({
        ...grid,
        currentStreak: stats.currentStreak,
        longestStreak: stats.longestStreak,
        totalActiveDays: stats.activeDays,
      }));
    },
    // „Aktuelle Serie" zaehlt ab heute rueckwaerts — in einem Zeitraum, der vor
    // heute endet, waere sie immer 0. Dort ausgeblendet.
    get myStatsShowCurrentStreak() {
      const w = this.myStatsWindow();
      return !w.to || w.to >= localIsoDate();
    },
    myStatsWeekdays() {
      // Ø je Kalendertag des Wochentags im Zeitraum, frühestens ab dem ersten
      // Schreibtag der ganzen Reihe (nicht nur des Fensters: eine Pause am
      // Fensteranfang zählt als 0 min, die Zeit vor dem Schreibbeginn nicht).
      const win = this._winWriting();
      const w = this.myStatsWindow();
      const today = localIsoDate();
      const firstActiveIso = this._firstWritingDay();
      return this._memo('weekdays', [win, w.from, w.to, today, firstActiveIso], () =>
        computeWeekdayPattern(win, w.from, w.to, new Date(), { firstActiveIso }));
    },
    // Erster Schreibtag der ganzen Schreibzeit-Reihe (nicht nur des Fensters):
    // Nenner-Beginn für Wochentags-Muster und Ziel-Trefferquote.
    _firstWritingDay() {
      return this._memo('firstWritingDay', [this.myStatsWriting], () => {
        let first = null;
        for (const r of this.myStatsWriting || []) if ((r.seconds || 0) > 0 && (!first || r.date < first)) first = r.date;
        return first;
      });
    },
    // Tagesziel-Trefferquote je Wochentag im Zeitraum (null ohne Tagesziel),
    // Nenner frühestens ab dem ersten Schreibtag.
    myStatsWeekdayGoalRate() {
      const w = this.myStatsWindow();
      const goal = this.myStatsData?.daily_goal_minutes;
      const firstActiveIso = this._firstWritingDay();
      return this._memo('weekdayGoal', [this.myStatsWriting, goal, w.from, w.to, firstActiveIso], () =>
        computeWeekdayGoalRate(this.myStatsWriting, goal, w.from, w.to, new Date(), { firstActiveIso }));
    },
    // Tooltip eines Wochentags-Balkens: Minuten, mit Tagesziel auch die Quote.
    myStatsWeekdayTip(d, i) {
      const t = window.__app.t;
      const day = this.myStatsWeekdayLabels()[i];
      const base = t('mystats.weekdayTip', { day, time: this.myStatsMinFmt(d.minutes), total: this.myStatsMinFmt(d.totalMinutes) });
      const g = this.myStatsWeekdayGoalRate()?.[i];
      if (!g || g.pct == null) return base;
      return base + ', ' + t('mystats.weekdayGoalTip', { hits: g.hits, days: g.days, pct: g.pct });
    },
    myStatsDerived() {
      const win = this._winWriting();
      // Tempo = Zeichen pro Schreibstunde IM Zeitraum: Volumen-Delta / gefilterte Sekunden.
      // Ohne Zeitraum: Bestand minus Import-Zuwachs (ein Import ist kein Tempo).
      const data = this.myStatsWindowActive
        ? { chars: this.myStatsVolume().chars, writing_seconds: this._sumSeconds(win) }
        : this._myStatsNetData();
      return this._memo('derived', [data?.chars, data?.writing_seconds, win], () =>
        computeDerived(data, win));
    },
    _myStatsNetData() {
      const d = this.myStatsData;
      return this._memo('netData', [d, this.myStatsHistory], () => {
        if (!d) return d;
        return { ...d, chars: Math.max(0, (Number(d.chars) || 0) - importedTotals(this.myStatsHistory).chars) };
      });
    },

    // Signatur der Buchnamen (Root-Buchliste) — Memo-Dep fuer Ergebnisse mit
    // aufgeloesten Namen, damit ein Umbenennen bei offener Karte durchschlaegt.
    _myStatsNamesSig() {
      return (Alpine.store('nav').books || []).map(b => b.id + ':' + b.name).join('|');
    },

    // Meilensteine sind Lifetime-Achievements → immer ueber ALLE Daten, nie gefiltert.
    // `books` zaehlt dort nur Buecher mit Inhalt (books_detail).
    myStatsMilestones() {
      return this._memo('milestones', [this.myStatsData, this.myStatsWriting], () =>
        computeMilestones(this.myStatsData, computeDerived(this.myStatsData, this.myStatsWriting)));
    },

    get myStatsHasRhythm() {
      return (this.myStatsWriting || []).length > 0;
    },

    // Wochentags-Kurzlabels Mo..So (Locale-aware), memoized pro Locale.
    // Kalendertage, keine Zeitpunkte: UTC-Mittag in timeZone 'UTC' formatiert.
    myStatsWeekdayLabels() {
      const uiLocale = Alpine.store('shell').uiLocale;
      return this._memo('weekdayLabels', [uiLocale], () => {
        const fmt = dateTimeFormat(uiLocale, { weekday: 'short', timeZone: 'UTC' });
        const monRef = Date.UTC(2027, 0, 4, 12); // 2027-01-04 ist ein Montag
        return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(monRef + i * 86400000)));
      });
    },

    // ISO-Kalenderdatum lesbar formatieren (gecachter Formatter; UTC-Mittag in
    // timeZone 'UTC', damit keine Zeitzone das Datum verschiebt).
    myStatsDateLabel(iso) {
      if (!iso) return '';
      const [y, m, d] = iso.split('-').map(Number);
      const fmt = dateTimeFormat(Alpine.store('shell').uiLocale,
        { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      return fmt.format(new Date(Date.UTC(y, m - 1, d, 12)));
    },

    // Minuten kompakt: „2 h 10 min" / „45 min".
    myStatsMinFmt(min) {
      const total = Math.max(0, Math.round(Number(min) || 0));
      const h = Math.floor(total / 60), m = total % 60;
      const t = window.__app.t;
      return h > 0 ? t('mystats.hm', { h: this._myStatsFmt(h), m }) : t('mystats.m', { m });
    },

    myStatsMilestoneLabel(category, target) {
      return window.__app.tn(MILESTONE_LABELS[category] || 'mystats.milestone.chars', target);
    },

    // Geltungsbereich einer Kachel als Tag-Text:
    //   'window'   folgt dem Zeitraum-Filter („im Zeitraum" bzw. „gesamt")
    //   'lifetime' immer gesamt
    //   'grid'     Heatmap-Raster (letzte 52 Wochen)
    //   'current'  aktueller Stand (live)
    //   'today'    nur heute
    myStatsScope(kind) {
      const t = window.__app.t;
      if (kind === 'window') return this.myStatsWindowActive ? t('mystats.scope.window') : t('mystats.scope.lifetime');
      return t('mystats.scope.' + kind);
    },

    // ── Lesbarkeit (1), Aufwand (2), Pro-Buch-Zeit (3), Wochen-Delta (4) ────
    myStatsReadability() {
      return this._memo('readability', [this.myStatsHistory, this.myStatsLanguages],
        () => computeReadability(this.myStatsHistory, new Date(), this.myStatsLanguages));
    },
    myStatsWeekDelta() {
      const detail = this.myStatsData?.books_detail;
      return this._memo('weekDelta', [this.myStatsHistory, detail], () =>
        computeWeeklyDelta(this.myStatsHistory, new Date(), detail));
    },
    // Tooltip der Trendpfeile: welcher Stand der Vergleich ist.
    myStatsTrendTip(refIso) {
      return refIso ? window.__app.t('mystats.trendTip', { date: this.myStatsDateLabel(refIso) }) : '';
    },
    myStatsEffort() {
      if (!this.myStatsWindowActive) {
        return this._memo('effort', [this.myStatsData], () =>
          computeEffortSplit(this.myStatsData?.writing_seconds, this.myStatsData?.lektorat_seconds));
      }
      const win = this._winWriting(), winL = this._winLektorat();
      return this._memo('effortWin', [win, winL], () =>
        computeEffortSplit(this._sumSeconds(win), this._sumSeconds(winL)));
    },
    myStatsPerBookTime() {
      const win = this._winWriting();
      return this._memo('perBook', [win, this._myStatsNamesSig()], () =>
        computePerBookTime(win).map(r => ({ ...r, name: this._bookName(r.book_id) })));
    },

    // ── Lektorat-Qualitaet (Fundstellen-Dichte + 30-Tage-Trend) ─────────────
    // Server liefert vorab aggregiert (myStatsData.lektorat) — Lifetime-Befund,
    // kein Zeitraum-Filter (analog Lesbarkeit).
    myStatsQuality() { return this.myStatsData?.lektorat || null; },
    get myStatsHasQuality() { return !!this.myStatsData?.lektorat; },

    get myStatsHasReadability() { return this.myStatsReadability().hasData; },
    get myStatsHasPerBook() { return this.myStatsPerBookTime().length > 1; },

    // Tageszeit-Muster (myStatsHours, myStatsHoursCoverage): my-stats-trends-methods.js.
    get myStatsHasHours() { return this.myStatsHours().hasData || !!this.myStatsHoursCoverage(); },

    // Stundenlabel: nur jede dritte Stunde beschriften (0,3,…21) — sonst zu dicht.
    myStatsHourLabel(h) { return (h % 3 === 0) ? String(h) : ''; },
    // Tooltip: „07:00–08:00 · 25 min gesamt". Das „gesamt" ist Pflicht, nicht
    // Kosmetik: der Balken ist die Summe dieser Stunde über alle Tage (des
    // Zeitraums), sieht aber wie ein Tageswert aus. Ohne den Qualifier liest man
    // einen 10-h-Balken als „10 h an einem Tag geschrieben".
    myStatsHourTip(h, min) {
      const from = String(h).padStart(2, '0'), to = String((h + 1) % 24).padStart(2, '0');
      return window.__app.t('mystats.hourTip', { from, to, time: this.myStatsMinFmt(min) });
    },

    // ── Tagesziel (Minuten/Tag) ─────────────────────────────────────────────
    myStatsGoal() {
      return this._memo('goal',
        [this.myStatsWriting, this.myStatsData?.daily_goal_minutes, this.myStatsData?.today_writing_seconds],
        () => computeGoalAttainment(this.myStatsWriting, this.myStatsData?.daily_goal_minutes,
                                    this.myStatsData?.today_writing_seconds));
    },
    get myStatsHasGoal() { return this.myStatsGoal().active; },

    // ── Pro-Buch-Ziele: geschriebener Umfang + Gesamtziel-Erreichung ─────────
    // Lifetime-Bestand (kein Zeitraum-Filter): zeigt den aktuellen Stand pro
    // Buch gegen das gesetzte Gesamtziel, daher aus dem Live-books_detail.
    myStatsBookGoals() {
      return this._memo('bookGoals', [this.myStatsData?.books_detail, this.myStatsHistory, this._myStatsNamesSig()], () =>
        computeBookGoals(this.myStatsData?.books_detail, this.myStatsHistory)
          .map(r => ({ ...r, name: this._bookName(r.book_id) })));
    },
    get myStatsHasBookGoals() { return this.myStatsBookGoals().length > 0; },

    // Sprünge aus der Tabelle: Buchname → Übersicht des Buchs, Ziel-Zelle →
    // Reiter «Ziele» der Bucheinstellungen. Beide wechseln erst ins Buch.
    async myStatsOpenBookOverview(row) {
      const app = window.__app;
      if (!(await app._switchToBook(row.book_id))) return;
      if (!app.showBookOverviewCard) await app.toggleBookOverviewCard();
    },
    async myStatsOpenBookGoal(row) {
      if (!(await window.__app._switchToBook(row.book_id))) return;
      await openBookSettingsTab('goals');
    },

    // ── Umfang nach Kategorie ────────────────────────────────────────────────
    // Lifetime-Bestand pro Kategorie (Live-Umfang aus books_detail; kein
    // Zeitraum-Filter, analog Pro-Buch-Zielen). Sammel-Bucket „Ohne Kategorie"
    // bekommt das Default-Label, Gruppen ohne eigene Farbe eine Palettenfarbe.
    myStatsByCategory() {
      return this._memo('byCategory', [this.myStatsData?.books_detail, Alpine.store('shell').uiLocale], () =>
        computeVolumeByCategory(this.myStatsData?.books_detail).map((r, i) => ({
          ...r,
          name: r.categoryId == null ? window.__app.t('mystats.category.none') : r.name,
          color: r.color || seriesColor(i % 12),
        })));
    },
    // Mindestens zwei Gruppen ODER eine echte Kategorie → Aufschluesselung lohnt.
    get myStatsHasCategories() {
      const g = this.myStatsByCategory();
      return g.length > 1 || (g.length === 1 && g[0].categoryId != null);
    },

    // Frist lesbar (oder Gedankenstrich, wenn keine gesetzt).
    myStatsDeadlineLabel(iso) { return iso ? this.myStatsDateLabel(iso) : '–'; },

    // Status-Klartext pro Buch (erreicht / überfällig / Tage übrig / offen / kein Ziel).
    myStatsGoalStatusLabel(row) {
      const t = window.__app.t;
      if (row.status === 'reached') return t('mystats.bookGoals.reached');
      if (row.status === 'overdue') return t('mystats.bookGoals.overdue');
      if (row.status === 'due')     return window.__app.tn('mystats.bookGoals.due', row.daysRemaining);
      if (row.status === 'open')    return t('mystats.bookGoals.open');
      return t('mystats.bookGoals.none');
    },

    // Fertigstellungs-Prognose in Klartext: „fertig ~ 12. Aug 2026" bzw. bei
    // fehlendem/zu langsamem Tempo der Stillstand-Hinweis.
    // Mit Frist zusaetzlich „im Plan"/„hinter Plan" als Text (nicht nur Farbe).
    myStatsForecastLabel(row) {
      const t = window.__app.t;
      if (row.forecastStalled) return t('mystats.bookGoals.forecastStalled');
      if (!row.forecastDate) return '';
      const base = t('mystats.bookGoals.forecast', { date: this.myStatsDateLabel(row.forecastDate) });
      if (row.onTrack === true) return base + ', ' + t('mystats.bookGoals.onTrack');
      if (row.onTrack === false) return base + ', ' + t('mystats.bookGoals.behind');
      return base;
    },

    // Spanne der Prognose je nach Tempo-Fenster (7/30/90 Tage); leer ohne Streuung.
    myStatsForecastRangeLabel(range) {
      if (!range) return '';
      return window.__app.t('mystats.forecastRange', {
        from: this.myStatsDateLabel(range.from), to: this.myStatsDateLabel(range.to),
      });
    },

    // Das Tempo hinter der Prognose: „⌀ 1’200 Z/Tag, letzte 30 T".
    myStatsPaceLabel(row) {
      if (!row.paceDays || !(row.recentDailyChars > 0)) return '';
      return window.__app.tn('mystats.bookGoals.pace', row.paceDays,
        { chars: this._myStatsFmt(row.recentDailyChars), days: row.paceDays });
    },

    // Zahl mit einer Nachkommastelle (Lesbarkeitswerte), Locale-aware.
    myStatsDec(n) {
      if (n == null) return '–';
      const loc = localeTag(Alpine.store('shell').uiLocale);
      return Number(n).toLocaleString(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    },

    // Flesch-DE in Klartext-Band (4 Stufen).
    // Sprachpraefix einer Lesbarkeits-Kennzahl — nur bei mehrsprachigem Werk.
    myStatsLangPrefix(group) {
      if (!this.myStatsReadability().multiLanguage) return '';
      return window.__app.t('lang.' + group.language) + ': ';
    },

    myStatsFleschLabel(v) {
      if (v == null) return '';
      const key = v >= 70 ? 'easy' : v >= 50 ? 'medium' : v >= 30 ? 'hard' : 'veryHard';
      return window.__app.t('mystats.flesch.' + key);
    },

    // Trend-Richtung → Sprite-Icon (richtungsneutral, ohne Wertung).
    myStatsTrendIcon(dir) {
      return dir > 0 ? 'arrow-up' : dir < 0 ? 'arrow-down' : 'minus';
    },


    // Locale-aware Tausender-Trennung (Swiss: de-CH = Apostroph).
    _myStatsFmt(n) {
      const loc = localeTag(Alpine.store('shell').uiLocale);
      return Number(n || 0).toLocaleString(loc);
    },

    // Normseite (utils/format.js#CHARS_PER_NORMSEITE) — zeitraum-bewusst.
    myStatsNormpagesCount() {
      return Math.round((this.myStatsVolume().chars || 0) / CHARS_PER_NORMSEITE);
    },
    myStatsNormpages() {
      return this._myStatsFmt(this.myStatsNormpagesCount());
    },

    // Schreibzeit kompakt: „12 h 30 min" bzw. „45 min" — im Zeitraum bzw. gesamt.
    myStatsWritingTime() {
      const sec = this.myStatsWindowActive
        ? this._sumSeconds(this._winWriting())
        : (this.myStatsData?.writing_seconds || 0);
      const total = Math.max(0, Math.round(sec / 60));
      const h = Math.floor(total / 60);
      const m = total % 60;
      const t = window.__app.t;
      if (h > 0) return t('mystats.hm', { h: this._myStatsFmt(h), m });
      return t('mystats.m', { m });
    },

    get myStatsIsEmpty() {
      return !this.myStatsLoading && !this.myStatsError && !this.myStatsHasContent;
    },
  }));
}
