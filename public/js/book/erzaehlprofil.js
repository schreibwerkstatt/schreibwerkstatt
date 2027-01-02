// Erzählprofil-Methoden (in Alpine.data('erzaehlprofilCard') gespreadet).
// Zwei Quellen in einer GET-Antwort (_loadErzaehlprofil): die Erzählform je Kapitel aus
// dem Prüf-Job «Erzählprofil» (samt Abweichung von der Form des Buchs) und das Raster je
// Abschnitt (`raster`, lib/narrative-grid.js), das keinen Lauf braucht.
// Rein lesend, nie generativ im Buchtext.

import { fetchJson, formatNumber } from '../utils.js';
import { clearLoadFailed, isSelectedBook } from '../cards/book-guard.js';
import { compareText } from '../i18n.js';
import { formatEventDateParts } from '../cards/ereignisse/date.js';
import { visibleTreeRows, treeRowHead, heatmapChapterLabel, HEATMAP_UNCAT } from './heatmap-tree.js';
import { nameKey } from '../shared/fold-sharp-s.js';

// Bis zu so vielen Abschnitten steht das Raster beim Öffnen aufgeklappt.
export const GRID_OPEN_MAX_PAGES = 150;

/** Handlungszeit einer Rasterzeile in der Datums-Schreibweise der Ereignisse. */
export function gridZeitLabel(z, t) {
  if (!z) return '–';
  const spanne = z.bis !== z.von || z.bisMonat !== z.vonMonat;
  return formatEventDateParts({
    datum_year: z.von, datum_month: z.vonMonat,
    datum_ende_year: spanne ? z.bis : null, datum_ende_month: spanne ? z.bisMonat : null,
  }, t);
}

const _POV_KEYS = ['ich', 'du', 'er_sie_personal', 'er_sie_auktorial', 'wir', 'gemischt'];
const _TEMPUS_KEYS = ['praeteritum', 'praesens', 'gemischt'];

export const erzaehlprofilMethods = {
  async _loadErzaehlprofil() {
    const bookId = Alpine.store('nav').selectedBookId;
    try {
      const data = await fetchJson('/jobs/erzaehlprofil/' + bookId);
      if (!isSelectedBook(bookId)) return;
      clearLoadFailed(this);
      this.erzaehlprofilResult = data;
      this.erzaehlprofilExpanded ??= this._erzaehlprofilDefaultExpanded();
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      console.error('[_loadErzaehlprofil]', e);
      return false;
    }
  },

  erzaehlprofilChapters() {
    return this.erzaehlprofilResult?.chapters || [];
  },

  erzaehlprofilHasData() {
    return this.erzaehlprofilChapters().length > 0;
  },

  // Kapitel mit Text, die (noch) kein Profil haben — Anstoss zum Neuberechnen.
  erzaehlprofilMissingChapters() {
    return this.erzaehlprofilResult?.missingChapters || [];
  },

  // Label-Helfer (i18n mit Fallback auf den Rohwert für unbekannte Keys).
  erzaehlprofilPovLabel(key) {
    if (!key) return '';
    const t = window.__app.t('erzaehlprofil.pov.' + key);
    return t === 'erzaehlprofil.pov.' + key ? key : t;
  },
  erzaehlprofilTempusLabel(key) {
    if (!key) return '';
    const t = window.__app.t('erzaehlprofil.tempus.' + key);
    return t === 'erzaehlprofil.tempus.' + key ? key : t;
  },

  // Kapitel, die von der Erzählform des Buchs abweichen, getrennt nach
  // Perspektive und Erzählzeit (`key` = Zähl-Text). Danach als Hinweis die Kapitel,
  // in denen sie wechselt.
  erzaehlprofilDeviationGroups() {
    const chapters = this.erzaehlprofilChapters();
    return [
      { key: 'erzaehlprofil.deviationPov', chapters: chapters.filter(c => c.pov_abweichung) },
      { key: 'erzaehlprofil.deviationTempus', chapters: chapters.filter(c => c.tempus_abweichung) },
      { key: 'erzaehlprofil.mixedPov', hinweis: true, chapters: chapters.filter(c => c.pov_gemischt) },
      { key: 'erzaehlprofil.mixedTempus', hinweis: true, chapters: chapters.filter(c => c.tempus_gemischt) },
    ].filter(g => g.chapters.length);
  },

  // Erzähler-/Fokusfiguren übers Buch aggregiert: je Figur Anzahl Kapitel + Liste,
  // sortiert nach Häufigkeit. Bei Multi-POV-Romanen die zentrale Kennzahl («aus wessen
  // Sicht wird wie oft erzählt»). `fig_id` = Katalog-Kennung für die Entitäts-Referenz.
  erzaehlprofilFigurenVerteilung() {
    const byKey = new Map();
    for (const ch of this.erzaehlprofilChapters()) {
      const name = (ch.erzaehler_figur || '').trim();
      if (!name) continue;
      const key = ch.erzaehler_figur_id != null ? 'id:' + ch.erzaehler_figur_id : 'n:' + nameKey(name);
      if (!byKey.has(key)) byKey.set(key, { name, fig_id: ch.erzaehler_fig_id ?? null, count: 0, kapitel: [] });
      const e = byKey.get(key);
      e.count++;
      if (ch.kapitel && !e.kapitel.includes(ch.kapitel)) e.kapitel.push(ch.kapitel);
    }
    return [...byKey.values()].sort((a, b) => b.count - a.count || compareText(a.name, b.name));
  },

  // Erzählform des Buchs: die deklarierte, sonst die überwiegende (`basis`, Server).
  erzaehlprofilFormLabel() {
    const b = this.erzaehlprofilResult?.basis || {};
    return [this.erzaehlprofilPovLabel(b.erzaehlperspektive), this.erzaehlprofilTempusLabel(b.erzaehlzeit)].filter(Boolean).join(', ');
  },
  // Woher sie kommt bzw. ob der Text sie einhält. Die Ausnahmen stehen darunter.
  erzaehlprofilFormNote() {
    const app = window.__app;
    const n = this.erzaehlprofilChapters().length;
    if (!n) return app.t('erzaehlprofil.formUnchecked');
    return this.erzaehlprofilDeviationGroups().length
      ? app.tn('erzaehlprofil.formChecked', n) : app.tn('erzaehlprofil.formAll', n);
  },

  // ── Raster ─────────────────────────────────────────────────────────────────
  _erzaehlprofilGridRows() { return this.erzaehlprofilResult?.raster?.rows || []; },
  erzaehlprofilHasGrid() { return this._erzaehlprofilGridRows().length > 0; },
  // Spalten «Zeit» und «Figur» stehen erst, wenn der Katalog sie füllt.
  erzaehlprofilHasColumn(feld) { return this._erzaehlprofilGridRows().some(r => r[feld]); },
  erzaehlprofilHasCatalog() { return this.erzaehlprofilHasColumn('zeit') || this.erzaehlprofilHasColumn('figur'); },

  _erzaehlprofilDefaultExpanded() {
    if ((this.erzaehlprofilResult?.raster?.pageCount || 0) > GRID_OPEN_MAX_PAGES) return {};
    return Object.fromEntries(this._erzaehlprofilGridRows().filter(r => r.has_children).map(r => [r.key, true]));
  },
  // Klapp-Knopf im Zeilenkopf (Fragment heatmap-tree-toggle.html).
  heatmapToggleRow(key) {
    const next = { ...this.erzaehlprofilExpanded };
    if (next[key]) delete next[key]; else next[key] = true;
    this.erzaehlprofilExpanded = next;
  },
  heatmapHasTree() { return this._erzaehlprofilGridRows().some(r => r.has_children); },

  // Render-fertige, sichtbare Zeilen.
  erzaehlprofilRows() {
    const app = window.__app;
    const locale = app.$store.shell.uiLocale;
    const t = (k, p) => app.t(k, p);
    return visibleTreeRows(this._erzaehlprofilGridRows(), this.erzaehlprofilExpanded).map(r => {
      const label = r.kind === 'kapitel' ? heatmapChapterLabel(r.name, r.chapter_id ?? HEATMAP_UNCAT, 'stil.unassigned') : r.name;
      return {
        key: r.key, ...treeRowHead(r, this.erzaehlprofilExpanded), label,
        // Eine Zeile mit genau einem Abschnitt führt direkt in den Text.
        ref: r.page_id != null ? { type: 'seite', id: r.page_id, name: label, label }
          : r.chapter_id != null ? { type: 'kapitel', id: r.chapter_id, name: label } : null,
        wordsLabel: formatNumber(r.words, locale, 0),
        zeitLabel: gridZeitLabel(r.zeit, t),
        zeitTip: r.zeit?.neben?.length ? t('erzaehlprofil.timeAlso', { years: r.zeit.neben.join(', ') }) : null,
        figur: r.figur, figurAnders: r.figurAnders,
        dialogLabel: r.dialog == null ? '–' : `${Math.round(r.dialog * 100)} %`,
        dialogVars: { '--heatmap-t': `${Math.round((r.dialog || 0) * 100)}%` },
        ich: r.ich,
        imKapitel: r.kind === 'seite',
      };
    });
  },

  // Strecken eines Kapitels, in denen sich der Erzähler nicht als «ich» meldet.
  erzaehlprofilLuecken() { return this.erzaehlprofilResult?.raster?.luecken || []; },
  erzaehlprofilLueckeText(l) {
    const app = window.__app;
    return app.t('erzaehlprofil.gap', {
      chapter: heatmapChapterLabel(l.kapitel, l.chapter_id, 'stil.unassigned'), to: l.bis,
      n: l.n, words: formatNumber(l.words, app.$store.shell.uiLocale, 0),
    });
  },
  // «Als Idee festhalten» (book/idee-capture.js): am ersten Abschnitt der Strecke.
  erzaehlprofilIdeeSpec(l) {
    return { kind: 'narrative_profile', text: `${window.__app.t('erzaehlprofil.gapsTitle')}: «${l.von}» ${this.erzaehlprofilLueckeText(l)}`, pageId: l.vonPageId };
  },
};

export { _POV_KEYS, _TEMPUS_KEYS };
