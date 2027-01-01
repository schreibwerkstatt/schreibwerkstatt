// Fehler-Heatmap: aggregiert Fehlertypen × Kapitel aus jüngstem page_check pro Seite.
// Daten kommen live aus /history/fehler-heatmap/:book_id — kein KI-Call, keine Sync-Phase.
// Methoden werden in Alpine.data('fehlerHeatmapCard') gespreadet; Root-Zugriffe via window.__app.
//
// Die Zell-Darstellung entsteht EINMAL pro Datenstand (`buildFehlerRows`), nicht
// pro Zelle im Template — Muster public/js/book/stil-heatmap.js#buildStilRows.
// Alpine memoisiert Methodenaufrufe in Bindings nicht; 26 Typen x Kapitel x
// mehrere Bindings mit einer Min/Max-Skala darin waren O(Kapitel²) pro Render.
//
// Farbe = DICHTE (Befunde pro 1000 geprüfte Wörter), Zahl = Anzahl. Nach der
// Anzahl gefärbt wäre jedes lange Kapitel in jeder Spalte rot — die Farbe zeigte
// dann den Kapitelumfang, nicht die Fehlerlage.

import { escHtml, fetchJson, formatNumber, heatmapCellVars, HEATMAP_MIN_WORDS } from '../utils.js';
import { clearLoadFailed, loadToken } from '../cards/book-guard.js';
import { tFetchError } from '../i18n.js';
import { highlightOccurrenceOnPage } from './passage-highlight.js';
import { memoMethods } from '../cards/card-memo.js';
import { fehlerTrendMethods } from './fehler-heatmap/trend.js';
import {
  heatmapChapterLabel, heatmapJumpToChapter, heatmapJumpToPage,
  rangesByDepth, scaleByDepth, treeRowHead, visibleTreeRows,
} from './heatmap-tree.js';


// Fehlerdichte-Trend (Chart.js) liegt in fehler-heatmap/trend.js; die Karte
// importiert Aufräumen und Nenner über diese Facade.
export { _destroyFehlerTrendChart, _disconnectFehlerTrendThemeObserver, fehlerTrendDenominator } from './fehler-heatmap/trend.js';

// Cluster-Gruppierung der Typen-Spalten. Reihenfolge in den Cluster-Arrays = Spalten-Reihenfolge.
// Muss alle Typen aus ALLE_LEKTORAT_TYPEN (public/js/prompts/lektorat-typen.js) abdecken —
// die Heatmap zeigt alle Spalten, unabhängig vom Buchtyp des Buchs: bei einem Roman
// bleiben die Fach-Spalten leer, bei einer wissenschaftlichen Arbeit die Erzähl-Spalten.
// Vollständigkeit gegated durch tests/unit/lektorat-typen-drift.test.mjs.
const FEHLER_CLUSTERS = [
  { key: 'sprache',    typen: ['rechtschreibung', 'grammatik', 'konjunktiv', 'dialogformat'] },
  { key: 'wort',       typen: ['wiederholung', 'schwaches_verb', 'fuellwort', 'filterwort'] },
  { key: 'stil',       typen: ['stil', 'satzbau', 'pleonasmus', 'klischee', 'ki_geruch', 'passiv'] },
  { key: 'erzaehlung', typen: ['show_vs_tell', 'perspektivbruch', 'tempuswechsel', 'soziolekt'] },
  { key: 'fach',       typen: ['unbelegt', 'begriffsinkonsistenz', 'autorenform', 'hedging'] },
  { key: 'journal',    typen: ['zuschreibung', 'wertung', 'amtsdeutsch'] },
  { key: 'welt',       typen: ['namenskonsistenz', 'figurenmerkmal', 'schauplatzmerkmal', 'anrede', 'weltfakt'] },
];
const FEHLER_TYPEN = FEHLER_CLUSTERS.flatMap(c => c.typen);

// Spalte «Sonstige»: bündelt Befund-Typen ohne eigene Spalte (umbenannt,
// entfernt, aus einem Import). Erscheint nur, wenn es solche Befunde gibt —
// sonst verschwänden sie still, während Trend und Summen sie mitzählen.
export const FEHLER_OTHER = 'sonstige';
const FEHLER_CLUSTERS_WITH_OTHER = [...FEHLER_CLUSTERS, { key: 'other', typen: [FEHLER_OTHER] }];
const KNOWN_TYPEN = new Set(FEHLER_TYPEN);

// Spalten-Indizes der jeweils ersten Spalte eines Clusters (fuer Trennlinien).
// Das erste Cluster startet bei 0 und faellt raus — links aussen keine Linie.
// Set statt Array, weil das Template einmal PRO ZELLE fragt.
function _clusterStarts(clusters) {
  return new Set(clusters.reduce((acc, c) => {
    acc.push(acc.at(-1) + c.typen.length);
    return acc;
  }, [0]).slice(0, -1).slice(1));
}

/** Sichtbare Spalten aus den Buch-Summen der geladenen Antwort. Pure.
 *  - «Sonstige» nur, wenn es solche Befunde gibt (withOtherBucket).
 *  - `hideEmpty`: Typen ohne einen Befund im Buch (im gewählten Modus) fallen
 *    weg — ein Roman zeigt sonst die leeren Fach- und Journalismus-Spalten. Hat
 *    das Buch gar keinen Befund, bleiben alle stehen (sonst eine Tabelle ohne Spalten).
 *  Liefert die Spalten (`typen`), ihre Cluster und die Cluster-Starts (Trennlinien). */
export function fehlerColumns(data, { hideEmpty = false } = {}) {
  const totals = data?.totals || {};
  const base = (totals[FEHLER_OTHER] || 0) > 0 ? FEHLER_CLUSTERS_WITH_OTHER : FEHLER_CLUSTERS;
  let clusters = base;
  if (hideEmpty) {
    const filtered = base
      .map(c => ({ ...c, typen: c.typen.filter(t => (totals[t] || 0) > 0) }))
      .filter(c => c.typen.length);
    if (filtered.length) clusters = filtered;
  }
  return { typen: clusters.flatMap(c => c.typen), clusters, starts: _clusterStarts(clusters) };
}

/** Sichtbare Zeilen: Unterkapitel nur unter aufgeklappten Oberkapiteln,
 *  ungeprüfte Kapitel nur, wenn sie nicht ausgeblendet sind. Pure. */
export function fehlerVisibleRows(rows, expanded, hideUnchecked) {
  const shown = visibleTreeRows(rows, expanded);
  return hideUnchecked ? shown.filter(r => r.chapter.pages_checked > 0) : shown;
}

// Ansichts-Schalter (view-menu), im Browser gemerkt. Grundansicht: Typen ohne
// Befund aus, ungeprüfte Kapitel sichtbar (Abdeckung bleibt erkennbar).
const VIEW_KEY = 'fehlerHeatmap.view';
export const FEHLER_VIEW_DEFAULTS = Object.freeze({ hideEmptyCols: true, hideUnchecked: false });
function _loadView() {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_KEY) || 'null');
    return { ...FEHLER_VIEW_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  } catch { return { ...FEHLER_VIEW_DEFAULTS }; }
}

/** Faltet Typen ohne eigene Spalte in den Bucket `FEHLER_OTHER` (Matrix, Summen,
 *  Detail-Liste). Pure; liefert die Antwort unverändert zurück, wenn es keine
 *  solchen Typen gibt. Dichten addieren sich (gleicher Nenner je Kapitel), die
 *  Abschnittszahl kommt aus den Detail-Listen (eindeutige page_id). */
export function withOtherBucket(data, known = KNOWN_TYPEN) {
  if (!data?.matrix) return data;
  const isOther = (typ) => typ !== FEHLER_OTHER && !known.has(typ);
  if (!Object.keys(data.totals || {}).some(isOther)) return data;

  const matrix = {};
  const details = { ...(data.details || {}) };
  for (const [key, row] of Object.entries(data.matrix)) {
    const out = {};
    let count = 0, per1k = 0;
    const pages = new Map(); // page_id -> Detail-Eintrag (zusammengeführt)
    for (const [typ, cell] of Object.entries(row)) {
      if (!isOther(typ)) { out[typ] = cell; continue; }
      count += cell.count || 0;
      per1k += cell.per1k || 0;
      for (const d of details[`${key}:${typ}`] || []) {
        const prev = pages.get(d.page_id);
        if (prev) {
          prev.count += d.count;
          prev.samples = [...prev.samples, ...(d.samples || [])];
        } else {
          pages.set(d.page_id, { ...d, samples: [...(d.samples || [])] });
        }
      }
      delete details[`${key}:${typ}`];
    }
    if (count > 0) {
      out[FEHLER_OTHER] = { count, per1k, pages: pages.size };
      details[`${key}:${FEHLER_OTHER}`] = [...pages.values()].sort((a, b) => b.count - a.count);
    }
    matrix[key] = out;
  }
  const totals = {};
  for (const [typ, n] of Object.entries(data.totals || {})) {
    const k = isOther(typ) ? FEHLER_OTHER : typ;
    totals[k] = (totals[k] || 0) + n;
  }
  return { ...data, matrix, totals, details };
}

const MODES = ['open', 'applied', 'all'];
const UNCAT = '__uncat__';

/** Anfangszustand der Ansicht (gemerkt im Browser), für den Karten-State. */
export function fehlerInitialView() { return _loadView(); }

/** Zeilen-Schlüssel eines Kapitels — derselbe wie in `matrix`/`details` der Antwort. */
export function fehlerChapterKey(ch) {
  return ch.chapter_id == null ? UNCAT : String(ch.chapter_id);
}

function _coveragePct(ch) {
  return ch.pages_total ? Math.round((ch.pages_checked / ch.pages_total) * 100) : 0;
}

// Abdeckung nach Umfang (0..1): heutige Wörter der geprüften Abschnitte am
// Kapitelumfang. Steuert die Blässe — ein ungeprüfter Kurz-Abschnitt neben
// einem langen geprüften soll die Farbe nicht halbieren. Ohne `words_covered`
// (ältere Antwort) oder ohne Umfang: Anteil der Abschnitte.
function _coverageWords(ch) {
  if (typeof ch.words_covered === 'number' && ch.words > 0) return Math.min(1, ch.words_covered / ch.words);
  return ch.pages_total ? ch.pages_checked / ch.pages_total : 0;
}

/** Baut die render-fertigen Zeilen aus der Server-Antwort. Pure (kein `this`),
 *  damit ohne Alpine testbar.
 *
 *  Zellregeln:
 *   - Kapitel ohne geprüfte Seite → 'empty' (schraffiert), keine Zahl.
 *   - Geprüft ohne Befund → Dichte 0: geht in die Skala ein und färbt grün. Sonst
 *     stünde das beste Kapitel neutral da und das mit einem Befund grün.
 *   - Unter HEATMAP_MIN_WORDS geprüften Wörtern → 'lowdata': Zahl ja, Farbe nein,
 *     und kein Einfluss auf die Skala. Erreichen weniger als zwei Kapitel die
 *     Schwelle (kurzes Buch), gilt sie nicht — sonst hätte es gar keine Farbe.
 *   - Teilweise geprüft → Farbe blasser (`--heatmap-opacity`, wirkt nur auf den
 *     Hintergrund, nicht auf die Zahl), nach Anteil der geprüften WÖRTER.
 *
 *  Gliederung: die Zeilen sind ein Kapitelbaum (lib/fehler-heatmap.js —
 *  ein Oberkapitel verdichtet seinen Teilbaum). Die Tiefe kommt aus der Antwort
 *  (`depth`), sonst aus `depthOf(chapter_id)`, sonst 1; die Skala gilt je
 *  Gliederungsebene (heatmap-tree.js#scaleByDepth) — Mindestmenge und
 *  «weniger als zwei Kapitel» ebenso je Ebene. `expanded` liefert nur den
 *  Klapp-Zustand des Zeilenkopfs; welche Zeilen sichtbar sind, entscheidet
 *  fehlerVisibleRows. */
export function buildFehlerRows(data, typen, uiLocale, depthOf = null, expanded = {}) {
  const chapters = data?.chapters || [];
  if (!chapters.length) return [];
  const matrix = data.matrix || {};

  const withDepth = chapters.map(ch => {
    const depth = ch.depth != null ? ch.depth
      : (ch.chapter_id != null && depthOf ? Math.max(1, Number(depthOf(ch.chapter_id)) || 1) : 1);
    return { ch, depth };
  });
  const scaleRows = withDepth.map(({ ch, depth }) => ({ ...ch, depth, _ch: ch }));
  const scale = scaleByDepth(scaleRows, {
    eligible: r => r.pages_checked > 0,
    weight: r => r.words_checked,
  });
  const inScale = new Set([...scale.inScale].map(r => r._ch));
  const rangeOf = rangesByDepth(scale, scaleRows, typen,
    (r, typ) => matrix[fehlerChapterKey(r)]?.[typ]?.per1k ?? 0);

  return scaleRows.map((sr) => {
    const ch = sr._ch;
    const key = fehlerChapterKey(ch);
    const coveragePct = _coveragePct(ch);
    const isChecked = ch.pages_checked > 0;
    const lowData = isChecked && !inScale.has(ch);
    const cov = _coverageWords(ch);
    const opacity = cov < 1 ? 0.5 + (cov / 2) : 1;
    const cells = {};
    for (const typ of typen) {
      const cell = matrix[key]?.[typ];
      const count = cell?.count || 0;
      const per1k = cell?.per1k ?? 0;
      let kind = 'empty';
      let vars = {};
      if (isChecked) {
        const range = rangeOf(sr, typ);
        if (lowData) kind = 'lowdata';
        else if (range.max === range.min) kind = 'neutral';
        else {
          kind = 'tinted';
          vars = heatmapCellVars((per1k - range.min) / (range.max - range.min), opacity);
        }
      }
      const clickable = count > 0;
      cells[typ] = {
        text: count > 0 ? formatNumber(count, uiLocale, 0) : '–',
        cls: `heatmap-cell--${kind}${clickable ? ' heatmap-cell--clickable' : ''}`,
        vars,
        clickable,
        detailKey: `${key}:${typ}`,
        // Tooltip-Parameter; der Text selbst ist UI-String und entsteht im Template.
        tip: !isChecked ? null : {
          count,
          pages: cell?.pages || 0,
          checkedPages: ch.pages_checked,
          per1k: formatNumber(per1k, uiLocale, 1),
          lowData,
        },
      };
    }
    // Kopf: Tiefe, Einrückung als CSS-Variable (keine Inline-Styles), Klapp-Zustand.
    const head = treeRowHead({ key, depth: sr.depth, has_children: ch.has_children }, expanded);
    return {
      key,
      parent_key: ch.parent_key ?? null,
      chapter: ch,
      ...head,
      coveragePct,
      wordsLabel: formatNumber(ch.words || 0, uiLocale, 0),
      cells,
    };
  });
}

/** Summenzeile „ganzes Buch" je Typ: Anzahl + Dichte gegen alle geprüften Wörter. */
export function buildFehlerTotals(data, typen, uiLocale) {
  // Nur die Wurzeln des Kapitelbaums: ein Oberkapitel trägt die Wörter seiner
  // Unterkapitel schon, über alle Ebenen summiert zählten sie doppelt.
  const wordsChecked = (data?.chapters || [])
    .filter(ch => ch.parent_key == null)
    .reduce((s, ch) => s + (ch.words_checked || 0), 0);
  const out = {};
  for (const typ of typen) {
    const count = data?.totals?.[typ] || 0;
    const per1k = wordsChecked > 0 ? Math.round((count / wordsChecked) * 1000 * 10) / 10 : 0;
    out[typ] = {
      text: count > 0 ? formatNumber(count, uiLocale, 0) : '–',
      count,
      per1k: formatNumber(per1k, uiLocale, 1),
    };
  }
  return { cells: out, wordsChecked, wordsCheckedLabel: formatNumber(wordsChecked, uiLocale, 0) };
}

export const fehlerHeatmapMethods = {
  // Spalten + Cluster als STATE, kein Getter: die Methoden werden per Spread in
  // Alpine.data kopiert, und der Spread wertet Getter einmal aus — ein
  // datenabhängiger Getter fröre auf dem Stand ohne Daten ein. Mit Spalte
  // «Sonstige» nur, wenn die geladene Antwort solche Befunde trägt
  // (_applyFehlerColumns im Lade-Pfad). Konstante Arrays, keine Kopie pro Render.
  fehlerHeatmapTypen: FEHLER_TYPEN,
  fehlerHeatmapClusters: FEHLER_CLUSTERS,
  fehlerHeatmapClusterStarts: _clusterStarts(FEHLER_CLUSTERS),
  get fehlerHeatmapOther() { return FEHLER_OTHER; },
  // Sichtbare Spalten aus der geladenen Antwort und dem Ansichts-Schalter
  // «Fehlertypen ohne Befund ausblenden» (fehlerColumns).
  _applyFehlerColumns(data) {
    const cols = fehlerColumns(data, { hideEmpty: !!this.fehlerView?.hideEmptyCols });
    this.fehlerHeatmapTypen = cols.typen;
    this.fehlerHeatmapClusters = cols.clusters;
    this.fehlerHeatmapClusterStarts = cols.starts;
  },
  get fehlerHeatmapMinWords() { return HEATMAP_MIN_WORDS; },
  // Beginnt an dieser Spalte ein neues Cluster? (→ Trennlinie)
  fehlerHeatmapIsClusterStart(idx) { return this.fehlerHeatmapClusterStarts.has(idx); },

  // Ansichts-Menü (view-menu.html, Vertrag in public/js/view-menu.js).
  viewMenuSpec() {
    const t = (k, p) => window.__app.t(k, p);
    const v = this.fehlerView;
    return {
      tip: t('fehlerHeatmap.view.tip'),
      items: [
        { kind: 'toggle', key: 'hideEmptyCols', base: FEHLER_VIEW_DEFAULTS.hideEmptyCols, on: v.hideEmptyCols,
          label: t('fehlerHeatmap.view.hideEmptyCols'), toggle: () => this.fehlerToggleView('hideEmptyCols') },
        { kind: 'toggle', key: 'hideUnchecked', base: FEHLER_VIEW_DEFAULTS.hideUnchecked, on: v.hideUnchecked,
          label: t('fehlerHeatmap.view.hideUnchecked'), toggle: () => this.fehlerToggleView('hideUnchecked') },
      ],
    };
  },

  fehlerToggleView(key) {
    this.fehlerView = { ...this.fehlerView, [key]: !this.fehlerView[key] };
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(this.fehlerView)); } catch { /* privater Modus */ }
    if (key === 'hideEmptyCols') {
      this.activeFehlerDetailKey = null;
      this._applyFehlerColumns(this.fehlerHeatmapData);
    }
  },

  // Oberkapitel auf-/zuklappen (Fragment heatmap-tree-toggle.html). Neues Objekt
  // statt Mutation: der Memo vergleicht Referenzen.
  heatmapToggleRow(key) {
    const next = { ...this.fehlerExpanded };
    if (next[key]) delete next[key]; else next[key] = true;
    this.fehlerExpanded = next;
  },

  // Hat das Buch Unterkapitel? Dann halten Zeilen ohne Klapp-Knopf seine Breite frei.
  heatmapHasTree() {
    return (this.fehlerHeatmapData?.chapters || []).some(c => c.has_children);
  },

  // Memo-Helper (cards/card-memo.js); Reset über this._memos = {} im Lade-Pfad.
  ...memoMethods,

  async loadFehlerHeatmap() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) return;
    // Nur die jüngste Anfrage darf schreiben: Modus-Wechsel und Buchwechsel
    // können eine ältere, langsamere Antwort überholen lassen.
    const current = loadToken(this, '_fehlerHeatmapSeq', bookId);
    this.fehlerHeatmapLoading = true;
    this.fehlerHeatmapStatus = '';
    this._memos = {};
    try {
      const mode = MODES.includes(this.fehlerHeatmapMode) ? this.fehlerHeatmapMode : 'open';
      const data = await fetchJson(`/history/fehler-heatmap/${bookId}?mode=${mode}`);
      if (!current()) return;
      clearLoadFailed(this);
      const shaped = withOtherBucket(data);
      this._applyFehlerColumns(shaped);
      this.fehlerHeatmapData = shaped;
    } catch (e) {
      if (!current()) return;
      console.error('[loadFehlerHeatmap]', e);
      this.fehlerHeatmapStatus = window.__app.t('common.errorColon') + escHtml(tFetchError(e));
      return false;
    } finally {
      if (current.latest()) this.fehlerHeatmapLoading = false;
    }
  },

  async setFehlerHeatmapMode(mode) {
    if (!MODES.includes(mode)) return;
    if (this.fehlerHeatmapMode === mode) return;
    this.fehlerHeatmapMode = mode;
    this.activeFehlerDetailKey = null;
    await this.loadFehlerHeatmap();
    // Trend-Daten tragen alle drei Modi — kein Refetch, nur neu zeichnen.
    this.renderFehlerTrendChart();
  },

  // Fehlerdichte-Trend über die Fassungen (fehler-heatmap/trend.js).
  ...fehlerTrendMethods,

  // Kapitelnummer vor dem Namen wie in allen Auswertungen (heatmap-tree.js).
  fehlerHeatmapChapterName(ch) {
    return heatmapChapterLabel(ch.chapter_name, ch.chapter_id == null ? null : String(ch.chapter_id), 'fehlerHeatmap.unassigned');
  },

  // Render-fertige, sichtbare Zeilen (buildFehlerRows + fehlerVisibleRows).
  // Memoized über Datenstand, Anzeigesprache, Spalten, Klapp-Zustand und
  // Ansicht — ein neuer Ladevorgang tauscht die Datenreferenz.
  fehlerHeatmapRows() {
    const data = this.fehlerHeatmapData;
    const locale = Alpine.store('shell').uiLocale;
    const typen = this.fehlerHeatmapTypen;
    const expanded = this.fehlerExpanded;
    const hideUnchecked = !!this.fehlerView?.hideUnchecked;
    return this._memo('rows', [data, locale, typen, expanded, hideUnchecked], () =>
      fehlerVisibleRows(buildFehlerRows(data, typen, locale, null, expanded), expanded, hideUnchecked));
  },

  // Alle Kapitel ausgeblendet (nur ungeprüfte, Schalter an)? → Hinweis statt leerer Tabelle.
  fehlerHeatmapAllHidden() {
    return (this.fehlerHeatmapData?.chapters?.length || 0) > 0 && this.fehlerHeatmapRows().length === 0;
  },

  fehlerHeatmapTotals() {
    const data = this.fehlerHeatmapData;
    const locale = Alpine.store('shell').uiLocale;
    const typen = this.fehlerHeatmapTypen;
    return this._memo('totals', [data, locale, typen], () => buildFehlerTotals(data, typen, locale));
  },

  // Tooltip einer Zelle aus den vorbereiteten Parametern (Text = UI-String).
  fehlerHeatmapCellTooltip(cell) {
    const tip = cell?.tip;
    if (!tip) return window.__app.t('fehlerHeatmap.cellTooltipUnchecked');
    const t = window.__app.t;
    const base = tip.count > 0
      ? t('fehlerHeatmap.cellTooltip', { count: tip.count, pages: tip.pages, per1k: tip.per1k })
      : t('fehlerHeatmap.cellTooltipZero', { pages: tip.checkedPages });
    return tip.lowData ? `${base}, ${t('heatmap.lowData', { n: HEATMAP_MIN_WORDS })}` : base;
  },

  fehlerHeatmapTotalTooltip(total) {
    return window.__app.t('fehlerHeatmap.totalTooltip', { count: total.count, per1k: total.per1k });
  },

  toggleFehlerHeatmapDetail(cell) {
    if (!cell?.clickable) return;
    this.activeFehlerDetailKey = (this.activeFehlerDetailKey === cell.detailKey) ? null : cell.detailKey;
  },

  fehlerHeatmapActiveDetail() {
    const key = this.activeFehlerDetailKey;
    if (!key) return null;
    const sep = key.lastIndexOf(':');
    const chapterKey = key.slice(0, sep);
    const typ = key.slice(sep + 1);
    const pages = this.fehlerHeatmapData?.details?.[key] || [];
    const chapter = (this.fehlerHeatmapData?.chapters || []).find(c => fehlerChapterKey(c) === chapterKey);
    return {
      key,
      chapterKey,
      typ,
      chapterName: chapter ? this.fehlerHeatmapChapterName(chapter) : '',
      pages,
    };
  },

  // Sprung in den Abschnitt; mit `snippet` (Original eines Befunds) an diese
  // Stelle statt an den Anfang. Öffnet den jüngsten eigenen Lektorat-Eintrag,
  // damit die Befunde markiert sind — aber nur, wenn die Auswahl wirklich auf
  // diesem Abschnitt gelandet ist: ein überholtes selectPage liesse sonst den
  // Verlauf des vorigen Abschnitts stehen.
  async fehlerHeatmapJumpToPage(pageId, snippet = '') {
    const root = window.__app;
    this.activeFehlerDetailKey = null;
    if (!(await heatmapJumpToPage(pageId, 'showFehlerHeatmapCard'))) return;
    const latest = (root.pageHistory || [])[0];
    if (latest && root.activeHistoryEntryId !== latest.id) {
      await root.loadHistoryEntry(latest);
    }
    if (snippet) highlightOccurrenceOnPage(snippet, { pageId: Number(pageId) });
  },

  // Gleiches Sprungziel wie jede Kapitel-Referenz (heatmap-tree.js).
  async fehlerHeatmapJumpToChapter(ch) {
    if (!ch || ch.chapter_id == null) return;
    this.activeFehlerDetailKey = null;
    await heatmapJumpToChapter(ch.chapter_id, 'showFehlerHeatmapCard');
  },
};
