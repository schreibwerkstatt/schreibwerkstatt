// Stil-Heatmap: Anzeige des Kapitel-Rasters, das der Server liefert (kein KI-Call).
// Gerechnet wird in lib/stil-heatmap.js — hier entstehen nur noch Beschriftung,
// Farbskala und der Drilldown. Methoden werden in Alpine.data('stilCard')
// gespreadet; Root-Zugriffe via window.__app.
//
// Warum die Zell-Darstellung EINMAL pro Datenstand vorberechnet wird (`stilRows`)
// und nicht pro Zelle im Template: Alpine memoisiert Methodenaufrufe in Bindings
// nicht. Ein Aufruf in `:class`/`:style` laeuft bei jedem Render erneut — bei
// Kapiteln x 10 Metriken x 2 Bindings sind das tausende Durchlaeufe, und wenn
// darin die Min/Max-Skala ueber alle Kapitel steckt, wird daraus O(Kapitel^2).
// Das Template liest darum ausschliesslich fertige Eigenschaften.

import { escHtml, fetchJson, formatNumber, heatmapCellVars, HEATMAP_MIN_WORDS, localeTag, tzOpts } from '../utils.js';
import { isSelectedBook, loadToken } from '../cards/book-guard.js';
import {
  HEATMAP_UNCAT, heatmapChapterLabel, heatmapJumpToChapter, heatmapJumpToPage,
  rangesByDepth, scaleByDepth, treeRowHead, visibleTreeRows,
} from './heatmap-tree.js';
import { memoMethods } from '../cards/card-memo.js';
import { tFetchError } from '../i18n.js';

// Metrik-Schlüssel → i18n-Label. Reihenfolge = Spaltenreihenfolge in der Heatmap.
// sampleBucket: Eimer im Drilldown-Endpunkt (/history/style-samples) bzw.
// 'repetition' für die Top-Wörter. null → keine Drilldown-Beispiele.
const STIL_METRICS = [
  { key: 'filler_per1k',     label: 'stil.metric.filler',     decimals: 1, higherIsWorse: true,  sampleBucket: 'filler'     },
  { key: 'passive_per1k',    label: 'stil.metric.passive',    decimals: 1, higherIsWorse: true,  sampleBucket: 'passive'    },
  { key: 'adverb_per1k',     label: 'stil.metric.adverb',     decimals: 1, higherIsWorse: true,  sampleBucket: 'adverb'     },
  { key: 'avg_sentence_len', label: 'stil.metric.avgSentence', decimals: 1, higherIsWorse: null, sampleBucket: null         },
  { key: 'sentence_len_p90', label: 'stil.metric.sentP90',    decimals: 0, higherIsWorse: null,  sampleBucket: null         },
  { key: 'dialog_ratio',     label: 'stil.metric.dialog',     decimals: 1, higherIsWorse: null,  sampleBucket: null         },
  { key: 'repetition_score', label: 'stil.metric.repetition', decimals: 1, higherIsWorse: true,  sampleBucket: 'repetition' },
  { key: 'lix',              label: 'stil.metric.lix',        decimals: 1, higherIsWorse: true,  sampleBucket: null         },
  { key: 'flesch_de',        label: 'stil.metric.flesch',     decimals: 1, higherIsWorse: false, sampleBucket: null         },
  // Ich-Anteil im Erzähltext (lib/stil-heatmap.js#_firstPersonShare). Ohne
  // Wertung: weder Ich- noch Er-Erzählung ist „schlechter" — auffällig ist der
  // Sprung zwischen Kapiteln. `null` (zu wenig Pronomen) wird zu „–".
  { key: 'first_person_share', label: 'stil.metric.firstPerson', decimals: 0, higherIsWorse: null, sampleBucket: null      },
];

// Lookup statt linearem Scan — die Metrik-Definition wird pro Zelle gebraucht.
const STIL_METRIC_BY_KEY = new Map(STIL_METRICS.map(m => [m.key, m]));

/** Zelltyp (→ CSS-Klasse) für einen Wert. Getrennt vom Variablen-Style, damit
 *  keine Inline-Style-Strings im DOM landen. Varianten: 'neutral' (kein Tint),
 *  'primary' (primary-fade über --heatmap-t), 'tinted' (grün→rot über --heatmap-t). */
function _cellKind(value, def, range) {
  if (typeof value !== 'number' || !isFinite(value)) return 'neutral';
  if (!def || range.max === range.min) return 'neutral';
  return def.higherIsWorse === null ? 'primary' : 'tinted';
}

/** CSS-Custom-Properties für eine Zelle: 0..1 normalisiert, Richtung je nach
 *  higherIsWorse. null → neutrale Skala (blasser bis kräftiger Primary-Ton),
 *  true → hohe Werte rot, false → umgekehrt. */
function _cellVars(value, def, range) {
  if (typeof value !== 'number' || !isFinite(value)) return {};
  if (!def || range.max === range.min) return {};
  let t = (value - range.min) / (range.max - range.min);
  if (def.higherIsWorse === false) t = 1 - t;
  if (def.higherIsWorse === null) {
    const alpha = 0.18 + (0.82 * t);
    return { '--heatmap-t': Math.round(alpha * 100) + '%' };
  }
  return heatmapCellVars(t);
}

/** Baut die render-fertigen Zeilen aus den Kapitel-Zeilen des Servers (Baum
 *  `tree`, ältere Antworten: flaches `chapters`). Skala je Gliederungsebene
 *  (heatmap-tree.js#scaleByDepth), einmal pro Datenstand, nicht pro Zelle.
 *  Pure Funktion (kein `this`), damit sie ohne Alpine testbar ist.
 *  `expanded` ({ [key]: true }) liefert nur den Klapp-Zustand des Zeilenkopfs;
 *  welche Zeilen sichtbar sind, entscheidet visibleTreeRows. */
export function buildStilRows(chapters, uiLocale, expanded = {}) {
  const rows = [];
  if (!Array.isArray(chapters) || !chapters.length) return rows;

  // Kapitel unter HEATMAP_MIN_WORDS PROSA-Wörtern gehen nicht in die Skala ein und
  // bleiben ungefärbt ('lowdata') — eine Rate auf 80 Wörtern ist Zufall und drückte
  // sonst jedes andere Kapitel ans grüne Ende. Gemessen wird am Nenner der Raten
  // (`prose_words`, ohne Nachrichtenverlauf und Tabellen): ein reines Chat-Kapitel
  // hat 0 Füllwörter auf 0 Prosa, nicht auf 1200 Wörter.
  const scale = scaleByDepth(chapters, { weight: c => c.prose_words ?? c.words });
  const rangeOf = rangesByDepth(scale, chapters, STIL_METRICS.map(m => m.key), (c, k) => c[k]);

  for (const c of chapters) {
    const lowData = !scale.inScale.has(c);
    const cells = {};
    for (const m of STIL_METRICS) {
      const value = c[m.key];
      const range = rangeOf(c, m.key);
      const clickable = !!m.sampleBucket && (value || 0) > 0;
      // „≈": der Kapitel-P90 ist teilweise aus Seiten ohne Satzlängen-Sequenz
      // geschätzt (ältere Metrik-Version, siehe lib/stil-heatmap.js#_sentenceP90).
      const approx = m.key === 'sentence_len_p90' && c.sentence_len_p90_exact === false && value != null;
      cells[m.key] = {
        text: (approx ? '≈ ' : '') + formatNumber(value, uiLocale, m.decimals ?? 1),
        cls: `heatmap-cell--${lowData ? 'lowdata' : _cellKind(value, m, range)}${clickable ? ' heatmap-cell--clickable' : ''}`,
        vars: lowData ? {} : _cellVars(value, m, range),
        clickable,
        lowData,
        detailKey: `${c.key}:${m.key}`,
      };
    }
    rows.push({ ...c, ...treeRowHead(c, expanded), cells, wordsLabel: formatNumber(c.words || 0, uiLocale, 0) });
  }
  return rows;
}

export const stilMethods = {
  get stilMetricDefs() { return STIL_METRICS; },
  get stilMinWords() { return HEATMAP_MIN_WORDS; },

  // Memo-Helper (cards/card-memo.js); `_memos` wird beim Reset der Karte geleert.
  ...memoMethods,

  // Der Server entscheidet, ob nachgerechnet werden muss — er kennt
  // lib/page-index.js#METRICS_VERSION. Das Frontend hält bewusst keine Kopie
  // davon (an genau so einer Kopie ist diese Karte schon einmal gedriftet).
  _stilNeedsSync() {
    return this.stilData?.needsSync !== false;
  },

  stilHasData() {
    return (this.stilData?.chapters?.length || 0) > 0;
  },

  // Mindestens ein Kapitel-P90 ist geschätzt → Legenden-Hinweis zum „≈".
  stilHasApproxP90() {
    return (this.stilData?.chapters || []).some(c => c.sentence_len_p90_exact === false);
  },

  // Spalten-Tooltip; der Ich-Anteil nennt seine Mindestzahl, die der Server liefert.
  stilMetricTip(metricKey) {
    return window.__app.t('stil.tip.' + metricKey, { min: this.stilData?.perspectiveMinPronouns ?? '' });
  },

  // Querverweis auf die Wortschatz-Karte: die Wiederholungs-Spalte zählt nur
  // innerhalb einzelner Seiten, die buchweiten Lieblingswörter stehen dort.
  // Der generierte Toggle schliesst diese Karte (Exklusivität).
  stilOpenWortschatz() {
    this.closeStilDetail();
    window.__app.toggleWortschatzCard();
  },

  // Kapitelname der Zeile; `null` heisst „keinem Kapitel zugeordnet" — das Label
  // dafür ist UI-Text und kommt darum nicht aus der Antwort.
  // Mit `key` (Kapitel-ID der Zeile) steht die Kapitelnummer davor
  // (app-ui.js#_kapitelLabel), wie in allen Auswertungs-Labels.
  stilChapterName(name, key) {
    return heatmapChapterLabel(name, key, 'stil.unassigned');
  },

  // Render-fertige Zeilen inkl. Zell-Klassen und -Variablen, nur die sichtbaren
  // (Oberkapitel zugeklappt, bis man sie aufklappt). Memoized über Datenstand,
  // Anzeigesprache und Klapp-Zustand. Quelle ist der Kapitelbaum (`tree`);
  // eine Antwort ohne ihn (älterer Server) zeigt die flachen `chapters`.
  stilRows() {
    const source = this.stilData?.tree || this.stilData?.chapters || [];
    const locale = Alpine.store('shell').uiLocale;
    const expanded = this.stilExpanded;
    return this._memo('rows', [source, locale, expanded], () =>
      visibleTreeRows(buildStilRows(source, locale, expanded), expanded));
  },

  // Oberkapitel auf-/zuklappen (Fragment heatmap-tree-toggle.html). Neues Objekt
  // statt Mutation: der Memo vergleicht Referenzen.
  heatmapToggleRow(key) {
    const next = { ...this.stilExpanded };
    if (next[key]) delete next[key]; else next[key] = true;
    this.stilExpanded = next;
  },

  // Hat das Buch Unterkapitel? Dann halten Zeilen ohne Klapp-Knopf seine Breite frei.
  heatmapHasTree() {
    return (this.stilData?.tree || []).some(r => r.has_children);
  },

  // Laden und, wenn der Server veraltete Abschnitte meldet, gezielt nachrechnen
  // (lib/page-style-index.js). Beim Öffnen und beim Buchwechsel derselbe Weg.
  async loadStilCard(bookId) {
    const ok = await this.loadStilStats(bookId);
    if (ok && isSelectedBook(bookId) && this._stilNeedsSync()) await this.runStilSync({ full: false });
    return ok || !isSelectedBook(bookId);
  },

  // `true`, wenn die Daten des Buchs jetzt in der Karte stehen.
  async loadStilStats(bookId) {
    this.stilLoading = true;
    try {
      const data = await fetchJson('/history/style-stats/' + bookId);
      if (!isSelectedBook(bookId)) return false;
      this.stilData = data;
      // Ein früherer Ladefehler darf nach erfolgreichem Laden nicht stehen
      // bleiben; den Sync-Spinner räumt runStilSync selbst ab.
      if (!this.stilSyncing) this.stilStatus = '';
      // Gewähltes Kapitel der Satzanfänge nur behalten, wenn es noch Sätze hat —
      // sonst zeigte die Combobox ein Kapitel, dessen Liste es nicht mehr gibt.
      if (this.stilOpenerChapter && !(data.chapterOpeners || []).some(c => c.key === this.stilOpenerChapter)) {
        this.stilOpenerChapter = '';
      }
      this.activeStilDetailKey = null;
      this.stilDetail = null;
      return true;
    } catch (e) {
      if (!isSelectedBook(bookId)) return false;
      console.error('[loadStilStats]', e);
      this.stilStatus = window.__app.t('common.errorColon') + escHtml(tFetchError(e));
      return false;
    } finally {
      this.stilLoading = false;
    }
  },

  // `full`: «Neu berechnen» rechnet das ganze Buch (Voll-Sync). Ohne: nur die
  // Abschnitte, deren Stil-Werte nicht zum heutigen Text passen (`needsSync` beim
  // Öffnen) — nach einem Schreibtag eine Handvoll statt aller.
  async runStilSync({ full = true } = {}) {
    if (this.stilSyncing) return;
    this.stilSyncing = true;
    this.stilStatus = `<span class="spinner"></span>${window.__app.t('stil.computing')}`;
    const bookId = Alpine.store('nav').selectedBookId;
    try {
      await fetchJson((full ? '/sync/book/' : '/sync/style/') + bookId, { method: 'POST' });
      if (!isSelectedBook(bookId)) { this.stilStatus = ''; return; }
      // Schlägt das Neuladen fehl, steht sein Fehler im Status und bleibt dort.
      if (await this.loadStilStats(bookId)) this.stilStatus = '';
    } catch (e) {
      if (!isSelectedBook(bookId)) { this.stilStatus = ''; return; }
      this.stilStatus = window.__app.t('common.errorColon') + escHtml(tFetchError(e));
    } finally {
      this.stilSyncing = false;
    }
  },

  // Formatiert den lastUpdated-ISO-Timestamp lokalisiert (Datum + Uhrzeit ohne Sekunden).
  stilLastUpdatedLabel() {
    const iso = this.stilData?.lastUpdated;
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const tag = localeTag(Alpine.store('shell').uiLocale);
    const date = d.toLocaleDateString(tag, tzOpts({ year: 'numeric', month: '2-digit', day: '2-digit' }));
    const time = d.toLocaleTimeString(tag, tzOpts({ hour: '2-digit', minute: '2-digit' }));
    return window.__app.t('stil.lastUpdated', { date, time });
  },

  stilMetricLabel(metricKey) {
    const def = STIL_METRIC_BY_KEY.get(metricKey);
    return def ? window.__app.t(def.label) : metricKey;
  },

  // Drilldown. Die Beispielsätze liegen NICHT im Kapitel-Raster (sie sind der
  // grösste Posten der Rohdaten und werden immer nur für eine Zelle gebraucht) —
  // sie werden pro aufgeklappter Zelle nachgeladen.
  async toggleStilDetail(chapterKey, metricKey) {
    const def = STIL_METRIC_BY_KEY.get(metricKey);
    if (!def?.sampleBucket) return;
    const key = `${chapterKey}:${metricKey}`;
    if (this.activeStilDetailKey === key) {
      this.activeStilDetailKey = null;
      this.stilDetail = null;
      return;
    }
    this.activeStilDetailKey = key;
    this.stilDetail = null;
    this.stilDetailLoading = true;
    // Re-Entry-Guard: bei schnellen Klicks darf nur die zuletzt geöffnete Zelle
    // ihr Ergebnis setzen, sonst überholt eine ältere Antwort die neuere.
    // Zusätzlich verworfen nach Buchwechsel (book-guard.js#loadToken).
    const bookId = Alpine.store('nav').selectedBookId;
    const current = loadToken(this, '_stilDetailSeq', bookId);
    try {
      const qs = new URLSearchParams({ chapter: String(chapterKey), bucket: def.sampleBucket });
      const data = await fetchJson(`/history/style-samples/${bookId}?${qs}`);
      if (!current()) return;
      this.stilDetail = {
        key,
        metricKey,
        metricLabel: this.stilMetricLabel(metricKey),
        chapterName: this.stilChapterName(data.chapterName, chapterKey),
        entries: data.entries || [],
        error: '',
      };
    } catch (e) {
      if (!current()) return;
      console.error('[toggleStilDetail]', e);
      // Eigener Fehlerzustand: eine leere Liste hiesse „keine Treffer".
      this.stilDetail = {
        key, metricKey, metricLabel: this.stilMetricLabel(metricKey), chapterName: '', entries: [],
        error: window.__app.t('common.errorColon') + tFetchError(e),
      };
    } finally {
      if (current.latest()) this.stilDetailLoading = false;
    }
  },

  closeStilDetail() {
    this.activeStilDetailKey = null;
    this.stilDetail = null;
    this.stilDetailLoading = false;
    this._stilDetailSeq++;
  },

  async stilJumpToPage(pageId) {
    this.closeStilDetail();
    await heatmapJumpToPage(pageId, 'showStilCard');
  },

  // Gleiches Sprungziel wie jede Kapitel-Referenz (heatmap-tree.js).
  async stilJumpToChapter(chapterKey) {
    if (!chapterKey || chapterKey === HEATMAP_UNCAT) return;
    this.closeStilDetail();
    await heatmapJumpToChapter(chapterKey, 'showStilCard');
  },
};
