// Schreibstatistik-Tiles: Hero-Snapshot, Sparkline, 7-Tage-Bars, Heute-Ring,
// Streak-Heatmap. Visualisierungen als reines Inline-SVG (kein Chart.js) —
// Overview soll instant beim Buchwechsel sichtbar sein, ohne Lazy-Lib-Load.
//
// Memos, die lokalisierte Strings (Wochentage, Datums-Labels, Tooltips) mit
// backen, führen `this._uiLocale()` in ihren Deps — sonst bleiben die Labels
// nach einem Sprachwechsel auf der alten Sprache stehen. Memos, deren Ergebnis
// vom heutigen Datum abhängt, führen `this.overviewToday` (reaktiv, siehe
// book-overview-card.js) — sonst zeigt eine über Mitternacht offene Karte den
// Vortag als „heute".
//
// Kalendertage werden ausschliesslich als ISO-Strings gerechnet, verankert auf
// `overviewToday` (= localIsoDate(), appTimezone) — siehe utils/iso-day.js. Labels
// eines ISO-Tags formatiert `_isoDayLabel` (cards/tile-format.js) am UTC-Mittag mit `timeZone: 'UTC'`:
// so zeigt das Label genau den Kalendertag des Strings, egal in welcher Zone
// Browser und App stehen.
import { localIsoDate, completeLiveBookStats, resolveDailyGoal } from '../utils.js';
import { computeTodayRing, makeDayDelta, writtenChars } from '../today-ring.js';
import { buildStreakGrid } from '../streak-grid.js';
import { isoAddDays, isoLastDays } from '../utils/iso-day.js';
import { sparklineGeometry, trendColor } from '../cards/sparkline.js';
import { isChapterItem } from '../book/tree/chapter-items.js';

// Live-Stand eines Buchs ohne Abschnitte: bekannt und null.
const EMPTY_BOOK = Object.freeze({ chars: 0, words: 0, tok: 0 });

export const statsMethods = {
  // Heutiger Kalendertag (appTimezone). `overviewToday` ist das reaktive Feld
  // der Karte; ohne Karte (Unit-Tests) direkt aus localIsoDate().
  _todayIso() {
    return this.overviewToday || localIsoDate();
  },

  // Live-Stand des ganzen Buchs aus tokEsts — `null`, solange tokEsts nicht
  // JEDE Seite kennt (Buchwechsel, Hintergrund-Abgleich läuft). Alle Kacheln,
  // die „aktuell" rechnen, gehen hierdurch und fallen sonst auf den Snapshot.
  // Ein fertig geladenes Buch ohne Abschnitte hat den bekannten Stand 0 — kein
  // Rueckfall auf einen Snapshot, der aelter als das Loeschen ist.
  _liveTotals() {
    const tokEsts = window.__app?.tokEsts || {};
    const pages = Alpine.store('nav').pages || [];
    if (!pages.length) return this._treeLoaded() ? EMPTY_BOOK : null;
    return this._memo('liveTotals', [tokEsts, pages], () => completeLiveBookStats(tokEsts, pages));
  },

  // Baum des gewählten Buchs steht (nicht: lädt noch, oder Laden gescheitert).
  _treeLoaded() {
    const app = window.__app;
    return !app?.treeLoading
      && String(app?._treeBookId ?? '') === String(Alpine.store('nav').selectedBookId ?? '');
  },

  // Hero-Snapshot: live-aggregiert aus `tokEsts` (gleiche Quelle wie Seitenbaum-Σ),
  // damit Hero und Seitenbaum nach jedem Save sofort identisch sind. Cron-Snapshot
  // (book_stats_history) gilt, solange der Live-Stand unvollständig ist (Buch
  // eben gewechselt, Background-Estimate noch unterwegs) — dann trägt das
  // Ergebnis `fromSnapshot: true`, und der Hero nennt den Stand-Tag.
  // Sparkline + 7-Tage-Balken lesen weiterhin overviewStats direkt — die
  // brauchen den historischen Verlauf.
  overviewLatest() {
    const live = this._liveTotals();
    const pages = Alpine.store('nav').pages || [];
    const stats = this.overviewStats || [];
    // `tree` + Rollup gehören in die Deps, weil chapter_count daraus kommt: ein
    // Umhängen im Buchorganizer ändert den Tree in place, ohne dass `pages` neu
    // zugewiesen wird — der Rollup trägt die Baum-Revision.
    const tree = Alpine.store('nav').tree || [];
    const rollup = this._chapterRollup();
    return this._memo('latest', [stats, live, pages, tree, rollup], () => {
      const histLast = stats.length ? stats[stats.length - 1] : null;
      if (!live) return histLast ? { ...histLast, fromSnapshot: true } : null;
      const { chars, words, tok } = live;
      const page_count = pages.length;
      // chapter_count zählt nur Top-Level-Kapitel — Sub-Kapitel rollen auf Root.
      // Gliederung des ganzen Buchs: auch ausgeschlossene Kapitel (anyRootOf).
      const { anyRootOf } = rollup;
      const rootIds = new Set();
      for (const p of pages) {
        if (!p.chapter_id) continue;
        const root = anyRootOf(p.chapter_id);
        if (root) rootIds.add(Number(root.id));
      }
      // Auch Top-Level-Kapitel ohne Abschnitt zählen (frisch angelegt) — sie
      // stehen im Baum, über die Abschnitte fände man sie nicht.
      for (const it of tree) {
        if (isChapterItem(it) && it.parent_id == null) rootIds.add(Number(it.id));
      }
      const chapter_count = rootIds.size;
      return { ...(histLast || {}), chars, words, tok, page_count, chapter_count, fromSnapshot: false };
    });
  },

  // „Stand: <Tag>" unter dem Hero, wenn die Zahlen aus dem Snapshot kommen.
  // `recorded_at` ist ein Kalendertag (Cron-Bucket in appTimezone).
  overviewSnapshotAsOf() {
    const latest = this.overviewLatest();
    if (!latest?.fromSnapshot || !latest.recorded_at) return '';
    return this._isoDayLabel(latest.recorded_at);
  },

  // Tagesbilanz-Funktion des aktuellen Buchs. SSoT ist makeDayDelta in
  // [public/js/today-ring.js] — dieselbe Regel, aus der das Header-Popover
  // seine 7-Tage-Balken und seine Schreib-Serie zieht. Die Kachel und der
  // Header lesen ohnehin dieselbe /history/book-stats-Antwort; eine eigene
  // Delta-Regel hier hiesse, fuer denselben Tag zwei Zahlen zu zeigen.
  _dayDelta() {
    const a = this.overviewStats || [];
    const tokEsts = window.__app?.tokEsts || {};
    const pages = Alpine.store('nav').pages || [];
    const todayIso = this._todayIso();
    const newBook = this.overviewIsNewBook();
    const live = this._liveTotals();
    return this._memo('dayDelta', [a, live, pages, todayIso, newBook],
      () => makeDayDelta({ stats: a, tokEsts, pages, live, todayIso, newBookBaseline: newBook }));
  },

  // Letzte 7 Kalendertage. Pro Tag die Netto-Zeichenbilanz aus _dayDelta().
  // Anders als der Header-Balken (Ziel-Fortschritt) behaelt die Kachel das
  // VORZEICHEN: ein Tag, an dem mehr geloescht als geschrieben wurde, ist hier
  // eine Aussage und bekommt einen Balken nach unten.
  overviewLast7Days() {
    const dayDelta = this._dayDelta();
    return this._memo('last7Days', [dayDelta, this._uiLocale()], () => {
      return isoLastDays(this._todayIso(), 7).map(iso => ({
        iso,
        label: this._isoDayLabel(iso, { weekday: 'short' }),
        delta: dayDelta(iso) ?? 0,
      }));
    });
  },

  // Geometrie der 7-Tage-Balken: eine Nulllinie, Plus wächst nach oben, Minus
  // nach unten. Ohne Minus-Tag liegt die Nulllinie am Boden (volle Höhe für
  // Plus); sonst rückt sie im Verhältnis von grösstem Minus zu grösstem Plus nach
  // oben. Je Tag: `bottom`/`height` in Prozent der Spur.
  overviewLast7Bars() {
    const days = this.overviewLast7Days();
    return this._memo('last7Bars', [days], () => {
      const maxPos = Math.max(0, ...days.map(d => d.delta));
      const maxNeg = Math.max(0, ...days.map(d => -d.delta));
      const span = Math.max(1, maxPos + maxNeg);
      const zeroPct = (maxNeg / span) * 100;
      return {
        zeroPct,
        hasNeg: maxNeg > 0,
        days: days.map(d => {
          const h = (Math.abs(d.delta) / span) * 100;
          return { ...d, height: h, bottom: d.delta < 0 ? zeroPct - h : zeroPct };
        }),
      };
    });
  },

  overview7DayCharDelta() {
    const a = this.overviewStats;
    if (!a || a.length < 2) return null;
    const live = this._liveTotals();
    return this._memo('sevenDayDelta', [a, live, this._todayIso()], () => {
      // Latest = vollständiger Live-Stand, sonst letzter Snapshot (raw, kein
      // Math.max — sonst gewinnt der Snapshot bei Lösch-Edits und überzeichnet
      // die Netto-Bilanz). Konsistent zum Heute-Ring (today-ring.js).
      const latestSnapshot = a[a.length - 1];
      const latestChars = live ? live.chars : (Number(latestSnapshot.chars) || 0);
      const cutoff = isoAddDays(this._todayIso(), -7);
      // Ab dem LETZTEN Snapshot suchen: liegt er selbst vor dem Stichtag
      // (Snapshot-Lücke, Cron ausgefallen), ist er die Basis — der vorletzte
      // zöge Zuwachs von vor dem Fenster in die Summe. Der heutige Snapshot
      // liegt nie vor dem Stichtag und fällt so von selbst heraus.
      let earlier = null;
      for (let i = a.length - 1; i >= 0; i--) {
        if (a[i].recorded_at <= cutoff) { earlier = a[i]; break; }
      }
      if (!earlier) earlier = a[0];
      // Import-Zuwachs im Fenster zählt nicht als geschrieben (today-ring.js#writtenChars).
      const imported = (Number(latestSnapshot.imported_chars) || 0) - (Number(earlier.imported_chars) || 0);
      return latestChars - (Number(earlier.chars) || 0) - imported;
    });
  },

  // Zeichen-Verlauf der letzten 30 Tage: Geometrie aus cards/sparkline.js plus
  // { color, deltaAbs, baseChars }; { d: null } bei < 2 Punkten. Letzter Punkt =
  // vollständiger Live-Stand von heute, derselbe, den Hero und 7-Tage-Kachel zeigen.
  // `deltaAbs` = GESCHRIEBENER Zuwachs: Import-Zuwachs im Fenster zählt nicht
  // (today-ring.js#writtenChars); die Kurve selbst zeigt den echten Umfang.
  overviewSparkline() {
    const stats = this.overviewStats || [];
    const live = this._liveTotals();
    const today = this._todayIso();
    return this._memo('sparkline', [stats, live, this._uiLocale(), today], () => {
      // Anker = letzter Snapshot am oder vor dem Stichtag, der Stand am
      // Fensteranfang; ein jüngeres Buch beginnt mit seinem ältesten.
      const rows = stats.filter(s => s.recorded_at);
      const cutoff = isoAddDays(today, -30);
      let start = 0;
      for (let i = 0; i < rows.length && rows[i].recorded_at <= cutoff; i++) start = i;
      const slice = rows.slice(start)
        .map(s => ({ iso: s.recorded_at, chars: Number(s.chars) || 0, imported: Number(s.imported_chars) || 0 }));
      if (live && slice.length) {
        const last = slice[slice.length - 1];
        if (last.iso === today) last.chars = live.chars;
        else slice.push({ iso: today, chars: live.chars, imported: last.imported });
      }
      const unit = window.__app?.t?.('bookstats.unit.z') || 'Z';
      const geo = sparklineGeometry(slice.map(p => ({
        ...p, label: this._isoDayLabel(p.iso) + ': ' + this._fmtNum(p.chars) + ' ' + unit,
      })));
      if (!geo) return { d: null, deltaAbs: 0, baseChars: 0, points: [] };
      const first = slice[0];
      const last = slice[slice.length - 1];
      const deltaAbs = (last.chars - last.imported) - (first.chars - first.imported);
      return { ...geo, color: trendColor(deltaAbs), deltaAbs, baseChars: first.chars };
    });
  },

  // Beschriftung des Zuwachses unter der Kurve (auch aria-label der Kachel):
  // Prozent, solange sie etwas sagen, sonst absolute Zeichen bzw. «unverändert».
  overviewSparklineDeltaLabel() {
    const { deltaAbs, baseChars } = this.overviewSparkline();
    const pct = this._fmtDeltaPct(deltaAbs, baseChars);
    if (pct) return window.__app.t('overview.trendDelta', { pct });
    return (deltaAbs ? 'Δ ' : '') + this._fmtDeltaChars(deltaAbs);
  },

  // Streak-Heatmap: 52 Wochen × 7 Tage GitHub-Stil, ausgehend von HEUTE
  // (rechte untere Ecke = heute, links = vor 1 Jahr). Raster, Einfaerbung und
  // Serien-Zaehlung liegen in [public/js/streak-grid.js] — geteilt mit der
  // Schreibzeit-Heatmap in „Meine Statistik"; hier bleibt nur der Tageswert
  // (Zeichenbilanz) und der Zell-Tooltip.
  //
  // Der Tooltip wird hier einmal gebaut, nicht im Template: 364 Zellen ×
  // Formatter + t() pro Reactive-Tick waere die teuerste Schleife der Karte.
  // Er unterscheidet drei Lagen, und darum ist `null` als Tageswert nicht
  // dasselbe wie `0`: nichts geschrieben vs. gar keine Datenlage.
  overviewStreakHeatmap() {
    const dayDelta = this._dayDelta();
    return this._memo('streakHeatmap', [dayDelta, this._uiLocale()], () => {
      const t = window.__app?.t || ((k) => k);
      const numFmt = this._numFmt();
      return buildStreakGrid({
        valueForIso: dayDelta,
        locale: this._uiLocale(),
        decorate: (cell) => {
          if (cell.future) return { delta: null, tip: null };
          const delta = cell.value;
          const date = this._isoDayLabel(cell.iso);
          const tip = delta != null && delta > 0
            ? t('overview.streak.cellTip', { date, chars: numFmt.format(delta) })
            : delta != null
              ? t('overview.streak.cellTipNoChange', { date })
              : t('overview.streak.cellTipNone', { date });
          // `delta` bleibt als sprechender Alias am Zell-Objekt: die Kachel
          // spricht von Zeichen, nicht von einem generischen `value`.
          return { delta, tip };
        },
      });
    });
  },

  overviewStreakCellClass(cell) {
    return 'overview-streak-cell--lvl' + cell.level + (cell.future ? ' overview-streak-cell--future' : '');
  },
  overviewStreakAria() {
    const { t, tn } = window.__app;
    const s = this.overviewStreakHeatmap();
    return t('overview.streak.title') + ': ' + [
      tn('overview.streak.current', s.currentStreak),
      tn('overview.streak.longest', s.longestStreak),
      tn('overview.streak.totalActive', s.totalActiveDays),
    ].join(', ');
  },

  // Heute-Ring: Donut-Math für Tagesziel. Shared Compute mit dem Header-Donut
  // ueber [public/js/today-ring.js] — beide bleiben deckungsgleich. Memo
  // verhindert Re-Compute pro Render (Tile ruft die Methode 6× pro Render).
  overviewTodayRing() {
    const a = this.overviewStats || [];
    const tokEsts = window.__app?.tokEsts || {};
    const pages = Alpine.store('nav').pages || [];
    const todayIso = this._todayIso();
    // Goal: expliziter Buch-Wert (book_settings.daily_goal_chars), sonst
    // Default = eine Normseite/Tag (resolveDailyGoal). Auflösung hier statt im
    // Template, damit das Charts-Partial die Methode argumentlos aufrufen kann.
    const goal = Math.max(1, resolveDailyGoal(this.overviewDailyGoalChars));
    const newBook = this.overviewIsNewBook();
    const live = this._liveTotals();
    return this._memo('todayRing', [a, live, pages, todayIso, newBook, goal], () =>
      computeTodayRing({ stats: a, tokEsts, pages, live, todayIso, goalChars: goal, r: 28, newBookBaseline: newBook })
    );
  },

  // Näherungs-Hinweis der Heute-Kachel («≈ seit 20. Dez.») — dieselbe Regel wie
  // im Kopf (app-view/bookscope.js#headerRingSinceLabel). Leer ohne Näherung.
  overviewTodaySinceLabel() {
    const { approx, since } = this.overviewTodayRing();
    return approx ? window.__app.t('todayRing.since', { date: this._isoDayLabel(since) }) : '';
  },

  // Neues Buch: Verlauf erfolgreich geladen, aber noch kein einziger Snapshot
  // (der nächtliche Lauf war seit der Anlage noch nicht da). Dann zählt der
  // Heute-Ring den vollständigen Live-Stand gegen 0 — ab dem ersten Tag statt
  // erst nach dem ersten Snapshot. Ein gescheiterter Verlaufs-Load sieht
  // genauso leer aus und bleibt darum ausgenommen.
  overviewIsNewBook() {
    if (this.overviewLoading) return false;
    if ((this.overviewStats || []).length > 0) return false;
    if ((this.overviewLoadErrors || []).includes('stats')) return false;
    // Ohne Abschnitte gibt es nichts zu zählen (Stand 0 ist kein Schreibtag).
    if (!(Alpine.store('nav').pages || []).length) return false;
    return this._liveTotals() != null;
  },

  // Heute-Ring sichtbar: Verlauf vorhanden oder neues Buch mit vollständigem Live-Stand.
  // Kein Ring, wenn das Buch bewusst kein Tagesziel hat (daily_goal_chars = 0).
  overviewShowTodayRing() {
    if (resolveDailyGoal(this.overviewDailyGoalChars) === 0) return false;
    return (this.overviewStats || []).length > 0 || this.overviewIsNewBook();
  },
};
