// Kapitel-Tiles: Verteilung (Zeichen), Findings (Lektorat), Lektoratszeit.
// Alle drei nutzen dasselbe Diverging-Bar-Layout um den Median — die Mechanik
// (Median, Ausschlag-Skalierung, Extrem-Marker) liegt in ../cards/diverging.js, hier
// bleibt nur das Einsammeln der jeweiligen Kennzahl pro Wurzel-Kapitel.
//
// Gemeinsame Regel aller drei: Sub-Kapitel werden auf ihr Wurzel-Kapitel
// aggregiert (siehe _chapterRollup in ./load.js).
import { fmtExactDuration, charsToNormseiten } from '../utils.js';
import { divergingRows } from '../cards/diverging.js';
import { isChapterItem } from '../book/tree/chapter-items.js';

// Registry der beiden Tiles im Kapitel-Qualitäts-Partial. Beide rendern über
// dasselbe Fragment (partials/bookoverview-chapter-bars.html), das nur einen
// `kind`-String bekommt und für Daten + Beschriftung hierher zurückruft.
// Die Verteilungs-Tile ist bewusst NICHT dabei: sie ist klickbar pro Zeile und
// zeigt vier zusätzliche Meta-Spalten — gleiches Bar-Layout, anderes Tile.
const CHAPTER_BAR_KINDS = {
  findings: {
    compute: 'overviewChapterFindings',
    median: (ctx, row) => ctx._fmtPer1k(row.median) + ' ' + window.__app.t('overview.unit.per1k'),
    value: (ctx, row) => ctx._fmtPer1k(row.per1k) + ' ' + window.__app.t('overview.unit.per1k'),
    // Absolute Zahl als Nebeninfo am Wert.
    tip: (ctx, row) => ctx._fmtNum(row.count) + ' ' + window.__app.t('overview.unit.findings'),
  },
  lektoratTime: {
    compute: 'overviewChapterLektoratTime',
    // Lektoratszeit ist pro User erfasst (/history/lektorat-time liest nur die
    // eigene) — anders als die Findings, die alle Prüfungen des Buchs zählen.
    scopeKey: 'overview.scope.own',
    median: (_ctx, row) => row.medianLabel,
    value: (_ctx, row) => row.durationLabel,
  },
};

export const kapitelMethods = {
  // ── Dispatcher fürs geteilte Balken-Fragment ─────────────────────────────
  overviewChapterBars(kind) {
    const cfg = CHAPTER_BAR_KINDS[kind];
    return cfg ? this[cfg.compute]() : [];
  },

  // Median-Beschriftung (Tile-Kopf + Tick-Tooltip). Leer, solange zu wenige
  // Kapitel für einen aussagekräftigen Median vorliegen.
  overviewChapterBarMedian(kind) {
    const cfg = CHAPTER_BAR_KINDS[kind];
    const first = this.overviewChapterBars(kind)[0];
    if (!cfg || !first?.showMedian) return '';
    return cfg.median(this, first);
  },

  // Alle Masse eines Kapitels — in schmalen Kacheln sind Normseiten und Wörter
  // ausgeblendet (book-overview/kapitel.css).
  overviewChapterSizeTip(ch) {
    const t = window.__app.t.bind(window.__app);
    return [
      this._fmtNum(ch.chars) + ' ' + t('bookstats.unit.z'),
      this._fmtNormseiten(ch.chars) + ' ' + t('bookstats.unit.ns'),
      this._fmtNum(ch.words) + ' ' + t('bookstats.unit.w'),
    ].join(', ');
  },

  // Reichweite der Kennzahl („nur deine"), leer wenn buchweit.
  overviewChapterBarScope(kind) {
    const key = CHAPTER_BAR_KINDS[kind]?.scopeKey;
    return key ? window.__app.t(key) : '';
  },

  overviewChapterBarValue(kind, row) {
    const cfg = CHAPTER_BAR_KINDS[kind];
    return cfg ? cfg.value(this, row) : '';
  },

  overviewChapterBarTip(kind, row) {
    const cfg = CHAPTER_BAR_KINDS[kind];
    return cfg?.tip ? cfg.tip(this, row) : null;
  },

  // Befund-Dichte mit einer Nachkommastelle (0,4 /1k W ist eine Aussage).
  _fmtPer1k(v) {
    return this._numFmt({ minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(v) || 0);
  },

  // Buckets über alle Wurzel-Kapitel in Lese-Reihenfolge anlegen. `seed` liefert
  // die Zähl-Felder; `fill` bekommt die Bucket-Map und trägt die Rohdaten ein.
  _chapterBuckets(seed, fill) {
    const { roots } = this._chapterRollup();
    const buckets = new Map();
    // Anzeigename mit Kapitelnummer (app-ui.js#_kapitelLabel): Satz-Titel, die
    // gleich anfangen, bleiben auch gekürzt unterscheidbar.
    const label = (r) => window.__app?._kapitelLabel?.(r.id) || r.name;
    for (const r of roots) buckets.set(Number(r.id), { id: r.id, name: label(r), ...seed() });
    fill(buckets);
    const out = [];
    for (const r of roots) {
      const b = buckets.get(Number(r.id));
      if (b) out.push(b);
    }
    return out;
  },

  // Kapitel-Verteilung: Zeichen + Wörter + Seiten pro Top-Level-Kapitel.
  // Liest tree (Lese-Reihenfolge) und tokEsts (Live-Metriken pro Seite).
  // Sortierung: Lese-Reihenfolge der Roots — hier ist die Position im Buch
  // die Information, nicht das Ranking.
  overviewChapterDistribution() {
    const app = window.__app;
    if (!app) return [];
    const tree = Alpine.store('nav').tree || [];
    const tokEsts = app.tokEsts || {};
    return this._memo('chapterDist', [tree, tokEsts, this._chapterRollup()],
      () => this._computeChapterDistribution(tree, tokEsts));
  },

  // Jedes Kapitel der Verteilung hat genau einen Abschnitt — die Abschnitts-
  // Spalte sagt dann nichts. Zaehlt den Bucket (Kapitel samt Unterkapiteln).
  overviewChaptersAllSingle() {
    const dist = this.overviewChapterDistribution();
    return dist.length > 0 && dist.every(ch => ch.pages === 1);
  },

  _computeChapterDistribution(tree, tokEsts) {
    const { rootOf } = this._chapterRollup();
    const out = this._chapterBuckets(
      () => ({ pages: 0, words: 0, chars: 0 }),
      (buckets) => {
        for (const item of tree) {
          if (!isChapterItem(item)) continue;
          // rootOf → null für ausgeschlossene Kapitel samt Unterkapiteln.
          const root = rootOf(item.id);
          if (!root) continue;
          const b = buckets.get(Number(root.id));
          if (!b) continue;
          const pages = item.pages || [];
          b.pages += pages.length;
          for (const p of pages) {
            const est = tokEsts[p.id];
            if (!est) continue;
            b.words += Number(est.words) || 0;
            b.chars += Number(est.chars) || 0;
          }
        }
      },
    ).map(b => ({ ...b, normseiten: charsToNormseiten(b.chars) }));

    // Extrem-Marker erst ab zwei unterschiedlich langen Kapiteln: bei einem
    // Kapitel oder gleich langen Kapiteln ist keines „das längste".
    // Leere Kapitel (0 Zeichen) stehen in der Liste, zählen aber nicht in
    // Median und Extremen — angelegte, noch unbeschriebene Kapitel sind kein
    // Teil der Längenverteilung. Unter zwei beschriebenen Kapiteln gibt es keinen
    // Median: das einzige Kapitel wäre sein eigener („+0 %").
    return divergingRows(out, { valueOf: c => c.chars, minForMedian: 2, extremesNeedTwo: true, skipZero: true });
  },

  // Lektorat-Befunde pro Top-Level-Kapitel: aus overviewHeat.own (mode=open).
  // Median, Diverging-Bar und Sort basieren auf der DICHTE (Befunde je 1000
  // geprüfte Wörter) — die absolute Zahl wächst mit der Kapitellänge, das
  // längste Kapitel wäre sonst fast immer „das schlechteste". Die absolute Zahl
  // bleibt Nebeninfo (Tooltip). Nenner sind nur die GEPRÜFTEN Wörter
  // (`words_checked`), sonst verdünnte ein halb geprüftes Kapitel seine Dichte.
  // Ungeprüfte Kapitel (pages_checked = 0) erscheinen nicht: ohne Prüfung ist
  // „0 Befunde" keine Aussage über die Textqualität.
  // `own` trägt die EIGENEN Werte je Kapitel; `chapters`/`matrix` enthalten beim
  // Elternkapitel schon die Unterkapitel — darüber summiert zählten sie doppelt.
  overviewChapterFindings() {
    const heat = this.overviewHeat;
    if (!Array.isArray(heat?.own)) return [];
    const tree = Alpine.store('nav').tree || [];
    return this._memo('chapterFindings', [heat, tree, this._chapterRollup()], () => this._computeChapterFindings(heat));
  },

  _computeChapterFindings(heat) {
    const { rootOf } = this._chapterRollup();
    const out = this._chapterBuckets(
      () => ({ count: 0, words: 0, words_checked: 0, pages_total: 0, pages_checked: 0 }),
      (buckets) => {
        for (const ch of heat.own) {
          if (ch.chapter_id == null) continue;
          const root = rootOf(ch.chapter_id);
          if (!root) continue;
          const b = buckets.get(Number(root.id));
          if (!b) continue;
          for (const n of Object.values(ch.typen || {})) b.count += Number(n) || 0;
          b.words += Number(ch.words) || 0;
          b.words_checked += Number(ch.words_checked) || 0;
          b.pages_total += Number(ch.pages_total) || 0;
          b.pages_checked += Number(ch.pages_checked) || 0;
        }
      },
    )
      .filter(b => b.pages_checked > 0 && b.words_checked > 0)
      .map(b => ({ ...b, per1k: Math.round((b.count / b.words_checked) * 1000 * 10) / 10 }));

    return divergingRows(out, {
      valueOf: c => c.per1k,
      minForMedian: 3,
      extremesNeedTwo: true,
    }).sort((a, b) => b.per1k - a.per1k || b.count - a.count);
  },

  // Lektoratszeit pro Top-Level-Kapitel. /history/lektorat-time/:book_id liefert
  // per_chapter pro direktem chapter_id. Kapitel ohne erfasste Zeit erscheinen
  // nicht — analog zu ungeprüften Kapiteln in der Findings-Tile.
  // Sort: Sekunden desc.
  overviewChapterLektoratTime() {
    const tree = Alpine.store('nav').tree || [];
    const lt = this.overviewLektoratTime;
    return this._memo('chapterLektoratTime', [tree, lt, this._chapterRollup()], () => this._computeChapterLektoratTime(lt));
  },

  _computeChapterLektoratTime(lt) {
    const { rootOf, rootOfName } = this._chapterRollup();
    const out = this._chapterBuckets(
      () => ({ seconds: 0, pages_count: 0 }),
      (buckets) => {
        for (const row of (lt?.per_chapter || [])) {
          const sec = Number(row.seconds) || 0;
          if (sec <= 0) continue;
          // Name nur ohne ID (siehe _chapterRollup), sonst zählt die ID allein.
          const root = row.chapter_id != null ? rootOf(row.chapter_id) : rootOfName(row.chapter_name);
          if (!root) continue;
          const b = buckets.get(Number(root.id));
          if (!b) continue;
          b.seconds += sec;
          b.pages_count += Number(row.pages_count) || 0;
        }
      },
    ).filter(b => b.seconds > 0);

    return divergingRows(out, {
      valueOf: c => c.seconds,
      minForMedian: 3,
      roundMedian: true,
      extremesNeedTwo: true,
    })
      .map(c => ({ ...c, medianLabel: fmtExactDuration(c.median), durationLabel: fmtExactDuration(c.seconds) }))
      .sort((a, b) => b.seconds - a.seconds);
  },
};
