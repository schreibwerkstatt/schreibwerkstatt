// Gemeinsamer Kern der Kapitel-Heatmaps (Stil-Heatmap, Fehler-Heatmap): die
// Zeilen sind ein Kapitelbaum (Server: lib/chapter-rollup.js — ein Oberkapitel
// verdichtet seinen Teilbaum), dieses Modul entscheidet Sichtbarkeit beim
// Auf-/Zuklappen, die Farbskala je Gliederungsebene, Beschriftung und Sprung.
// Pure bis auf `heatmapChapterLabel`/`heatmapJumpToChapter` (lesen window.__app).
//
// Farbskala je Ebene: ein Oberkapitel trägt die Summe seiner Unterkapitel und
// stünde im selben Vergleich immer am Rand. Zeilen derselben Tiefe sind
// vergleichbar — Jahre mit Jahren, Monate mit Monaten.

import { HEATMAP_MIN_WORDS, minMaxBy } from '../utils.js';

export const HEATMAP_UNCAT = '__uncat__';

/** Zeilen, deren Vorfahren alle aufgeklappt sind. `expanded`: { [key]: true }.
 *  Zeilen ohne `parent_key` (Tiefe 1, ältere Antworten) sind immer sichtbar. */
export function visibleTreeRows(rows, expanded) {
  const list = Array.isArray(rows) ? rows : [];
  const open = expanded || {};
  const byKey = new Map(list.map(r => [r.key, r]));
  const visible = (r) => {
    let p = r.parent_key;
    const seen = new Set();
    while (p != null && !seen.has(p)) {
      if (!open[p]) return false;
      seen.add(p);
      p = byKey.get(p)?.parent_key ?? null;
    }
    return true;
  };
  return list.filter(visible);
}

/** Skala je Gliederungsebene.
 *  `eligible(row)`: darf die Zeile überhaupt gefärbt werden (Fehler-Heatmap: geprüft)?
 *  `weight(row)`: Wortmenge für die Mindestmenge (HEATMAP_MIN_WORDS); Zeilen darunter
 *  färben nicht und bestimmen die Skala nicht mit — erreichen auf einer Ebene weniger
 *  als zwei die Schwelle, gilt sie dort nicht, sonst hätte die Ebene keine Farbe.
 *  @returns { inScale: Set<row>, groupOf: (row) => row[] } */
export function scaleByDepth(rows, { eligible = () => true, weight = () => 0 } = {}) {
  const byDepth = new Map();
  for (const r of rows || []) {
    if (!eligible(r)) continue;
    const d = r.depth || 1;
    if (!byDepth.has(d)) byDepth.set(d, []);
    byDepth.get(d).push(r);
  }
  const groups = new Map();
  const inScale = new Set();
  for (const [d, cands] of byDepth) {
    const enough = cands.filter(r => (weight(r) || 0) >= HEATMAP_MIN_WORDS);
    const set = enough.length >= 2 ? enough : cands;
    groups.set(d, set);
    for (const r of set) inScale.add(r);
  }
  return { inScale, groupOf: (r) => groups.get(r.depth || 1) || [] };
}

/** Min/Max je Ebene und Metrik, einmal pro Datenstand gerechnet.
 *  @returns (row, metricKey) => { min, max } */
export function rangesByDepth(scale, rows, metricKeys, valueOf) {
  const cache = new Map();
  return (row, key) => {
    const d = row.depth || 1;
    const k = `${d}:${key}`;
    if (!cache.has(k)) cache.set(k, minMaxBy(scale.groupOf(row), r => valueOf(r, key)));
    return cache.get(k);
  };
}

/** Darstellung des Zeilenkopfs: Einrückung als CSS-Variable (keine Inline-Styles
 *  im Markup), Klapp-Zustand. */
export function treeRowHead(row, expanded) {
  const depth = Math.max(1, Number(row.depth) || 1);
  return {
    depth,
    indentVars: { '--heatmap-depth': String(depth - 1) },
    hasChildren: !!row.has_children,
    open: !!(expanded || {})[row.key],
  };
}

/** Zeilen-Beschriftung: Kapitelnummer vor dem Namen wie in allen Auswertungen
 *  (app-ui.js#_kapitelLabel); ohne Kapitel der UI-Text `unassignedKey`. */
export function heatmapChapterLabel(name, key, unassignedKey) {
  const app = window.__app;
  if (key == null || key === HEATMAP_UNCAT) return app.t(unassignedKey);
  return app._kapitelLabel?.(key) || name || app.t(unassignedKey);
}

/** Sprung in ein Kapitel: dasselbe Ziel wie jede Kapitel-Referenz
 *  (kapitel-review.js#openChapterById — Kapitelbewertung, sonst erster Abschnitt,
 *  auch in Unterkapiteln). `showFlag` schliesst die Karte. */
export async function heatmapJumpToChapter(key, showFlag) {
  if (key == null || key === HEATMAP_UNCAT) return;
  window.__app[showFlag] = false;
  await window.__app.openChapterById(Number(key));
}

/** Sprung in einen Abschnitt; `true`, wenn die Auswahl dort gelandet ist. */
export async function heatmapJumpToPage(pageId, showFlag) {
  const root = window.__app;
  const page = (Alpine.store('nav').pages || []).find(p => String(p.id) === String(pageId));
  if (!page) return false;
  root[showFlag] = false;
  await root.selectPage(page);
  return String(root.currentPage?.id) === String(page.id);
}
