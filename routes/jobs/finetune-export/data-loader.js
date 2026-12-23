'use strict';

const { loadFinetuneSourceRows } = require('../../../db/finetune-source');
const { isSlugName, slugDisplayName } = require('./lib/names');
const { summaryMap } = require('../../../db/page-summaries');

// Slug-förmige Namen (`cat_lady_40`) bekommen die Schreibweise aus dem Buch —
// wörtlich, wenn das Buch sie so schreibt (Chat-Nicknames), sonst als
// Wortfolge. Kennt das Buch den Namen nicht, fällt die Entität weg: eine
// Figur, die nur unter einer Kennung bekannt ist, lernt das Modell besser gar
// nicht. `dropped` sammelt die Kennungen fürs Log.
function cleanNames(rows, bookText, dropped) {
  const out = [];
  for (const r of rows) {
    if (isSlugName(r.name)) {
      const shown = slugDisplayName(r.name, bookText);
      if (!shown) { dropped.push(r.name); continue; }
      r.name = shown;
    }
    if (r.kurzname && isSlugName(r.kurzname)) r.kurzname = null;
    out.push(r);
  }
  return out;
}

// Lädt alle DB-Tabellen für den Finetune-Export und baut die Maps
// (Lookups, Reverse-Indizes), die alle Sample-Module verwenden.
//
// Erwartet bereits geladene `pageContents` aus dem Orchestrator (kommt aus
// loadPageContents — wird vor Phase „loadMetadata" gestartet, weil das
// Page-Loading dominanten Zeitanteil hat und die Metadaten-Loads ohne
// pageContents nicht sinnvoll sind).
//
// Returnt ein flaches Objekt mit allen Datenstrukturen, das später in den
// ctx-Object gemerged wird.
function loadFinetuneData({ bookIdInt, userEmail, pageContents, langIsEn }) {
  const bookText = pageContents.map(p => p.text || '').join('\n\n');
  const droppedSlugNames = [];
  // Nur aktive Figuren, Orte und Szenen samt Kanten (db/finetune-source.js).
  const rows = loadFinetuneSourceRows(bookIdInt, userEmail);
  const figRows = cleanNames(rows.figRows, bookText, droppedSlugNames);
  const figById = new Map(figRows.map(f => [f.fig_id, f]));
  const figNamesSorted = [...new Set(
    figRows.flatMap(f => [f.name, f.kurzname].filter(n => n && String(n).trim().length >= 2))
  )].sort((a, b) => b.length - a.length);

  const locRows = cleanNames(rows.locRows, bookText, droppedSlugNames);
  const locById = new Map(locRows.map(l => [l.loc_id, l]));

  // ── Relationen zwischen Figuren/Orten/Kapiteln/Szenen ─────────────────
  // Alle als Maps für O(1)-Lookup. Werden im authorChat- und scene-Block
  // verwendet, um reiche, kontextualisierte Antworten aufzubauen.
  const chaptersByLocPk = new Map();
  for (const r of rows.locChaptersRows) {
    if (!chaptersByLocPk.has(r.location_id)) chaptersByLocPk.set(r.location_id, []);
    chaptersByLocPk.get(r.location_id).push(r.chapter_name);
  }
  const figsByLocPk = new Map();
  for (const r of rows.locFigRows) {
    if (!figsByLocPk.has(r.location_id)) figsByLocPk.set(r.location_id, []);
    figsByLocPk.get(r.location_id).push(r.fig_id);
  }
  const locPkByLocId = new Map(locRows.map(l => [l.loc_id, l.pk]));
  const sceneLocRows = rows.sceneLocRows;
  const scenesByLocPk = new Map();
  for (const r of sceneLocRows) {
    const locPk = locPkByLocId.get(r.loc_id);
    if (locPk == null) continue;
    if (!scenesByLocPk.has(locPk)) scenesByLocPk.set(locPk, []);
    scenesByLocPk.get(locPk).push(r.scene_id);
  }

  // Figuren-Auftritte (Kapitel-Liste pro Figur)
  const appearancesByFigPk = new Map();
  for (const r of rows.figAppRows) {
    if (!appearancesByFigPk.has(r.figure_id)) appearancesByFigPk.set(r.figure_id, []);
    appearancesByFigPk.get(r.figure_id).push(r.chapter_name);
  }

  // Besetzung und Schauplätze je Kapitel-ID (häufigste zuerst, Reihenfolge der
  // Abfrage): samples/scene.js#chapterCast ordnet so per ID zu — gleichnamige
  // Kapitel («Prolog» unter zwei Teilen) bleiben getrennt.
  const namesByChapterId = (rowList, idKey, nameByPk) => {
    const m = new Map();
    for (const r of rowList) {
      const name = nameByPk.get(r[idKey]);
      if (r.chapter_id == null || !name) continue;
      if (!m.has(r.chapter_id)) m.set(r.chapter_id, []);
      if (!m.get(r.chapter_id).includes(name)) m.get(r.chapter_id).push(name);
    }
    return m;
  };
  const figNamesByChapterId = namesByChapterId(rows.figAppRows, 'figure_id', new Map(figRows.map(f => [f.pk, f.name])));
  const locNamesByChapterId = namesByChapterId(rows.locChaptersRows, 'location_id', new Map(locRows.map(l => [l.pk, l.name])));

  // Figuren-Lebensereignisse
  const eventsByFigPk = new Map();
  for (const r of rows.figEvtRows) {
    if (!eventsByFigPk.has(r.figure_id)) eventsByFigPk.set(r.figure_id, []);
    eventsByFigPk.get(r.figure_id).push(r);
  }

  // Figur-Beziehungen (beide Richtungen, Paare dedupen die Sampler per Smaller-First)
  const figRelRows = rows.figRelRows;

  // Kapitel-Extract-Cache (Mig 75): chapter-level + book-level (single-pass).
  // Fakten-Array ist die grösste Quelle feiner Buchwelt-Behauptungen (pro
  // Kapitel bis 50 Einträge mit subjekt/fakt/seite).
  const extractCacheRows = rows.extractCacheRows;

  // Dialog-Sammlung pro Figur (wird im dialog-Block gefüllt; hier als
  // Vorbelegung, damit der authorChat-Block die Ergebnisse wiederverwenden
  // kann, auch wenn dialog selbst nicht aktiviert ist). Strukturierte
  // Einträge { quote, chapter, page } für Reverse-Lookup-Samples.
  const dialogsByFigure = new Map(); // name (lowercase) → [{quote,chapter,page}]

  // Seiten-Index nach Titel (für grounded Samples + Fakten-Auflösung).
  const pageByTitle = new Map();
  for (const p of pageContents) pageByTitle.set(p.title, p);

  // ── Kapitel-Strukturen (Ordering + Aggregat-Text) ─────────────────────
  // Kapitel-Reihenfolge bestimmt sich aus der Dokument-Reihenfolge (erste
  // Seite des Kapitels in pageContents = Kapitel-Index). Für Bücher ohne
  // ungruppierte Seiten praktisch immer korrekt.
  const chapterFirstPageIdx = new Map();
  pageContents.forEach((p, i) => {
    const k = p.chapter_id ?? 0;
    if (!chapterFirstPageIdx.has(k)) chapterFirstPageIdx.set(k, i);
  });
  const chapterOrder = [...chapterFirstPageIdx.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([k]) => k);
  const chapterKeys = chapterOrder; // 0 = ungrouped
  const pagesByChapter = new Map();
  for (const p of pageContents) {
    const k = p.chapter_id ?? 0;
    if (!pagesByChapter.has(k)) pagesByChapter.set(k, []);
    pagesByChapter.get(k).push(p);
  }
  const chapterFullTextByKey = new Map();
  const chapterNameByKey = new Map();
  for (const k of chapterKeys) {
    const pages = pagesByChapter.get(k) || [];
    chapterFullTextByKey.set(k, pages.map(p => p.text).join('\n\n'));
    chapterNameByKey.set(k, pages[0]?.chapter || (k === 0 ? (langIsEn ? 'Unassigned sections' : 'Sonstige Abschnitte') : `Kapitel ${k}`));
  }

  const sceneRows = rows.sceneRows;
  const sceneFigRows = rows.sceneFigRows;
  const figsByScene = new Map();
  for (const r of sceneFigRows) {
    if (!figsByScene.has(r.scene_id)) figsByScene.set(r.scene_id, []);
    figsByScene.get(r.scene_id).push(r.fig_id);
  }
  const locsByScene = new Map();
  for (const r of sceneLocRows) {
    if (!locsByScene.has(r.scene_id)) locsByScene.set(r.scene_id, []);
    locsByScene.get(r.scene_id).push(r.loc_id);
  }
  const pageTextById = new Map(pageContents.map(p => [p.id, p.text]));
  const pageChapterById = new Map(pageContents.map(p => [p.id, p.chapter || '']));

  return {
    droppedSlugNames,
    figRows, figById, figNamesSorted,
    locRows, locById, locPkByLocId,
    chaptersByLocPk, figsByLocPk, scenesByLocPk, sceneLocRows,
    appearancesByFigPk, eventsByFigPk, figNamesByChapterId, locNamesByChapterId,
    figRelRows,
    extractCacheRows,
    dialogsByFigure,
    pageByTitle,
    chapterKeys, pagesByChapter, chapterFullTextByKey, chapterNameByKey,
    sceneRows, figsByScene, locsByScene,
    pageTextById, pageChapterById,
    // Inhaltsangaben je Abschnitt (docs/inhaltsangaben.md): page_id → { inhalt, stale, verbatim? }.
    summaryById: summaryMap(bookIdInt),
  };
}

module.exports = { loadFinetuneData };
