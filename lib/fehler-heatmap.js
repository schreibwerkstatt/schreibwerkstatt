'use strict';
// Pure Aggregation der Fehler-Heatmap: Fehler-Typen × Kapitel aus den
// Lektorats-Laeufen eines Buchs. Bewusst ohne DB- und ohne HTTP-Bezug — die
// Zeilen liefert [db/lektorat-heatmap.js](../db/lektorat-heatmap.js), die
// Route in [routes/history/heatmap.js](../routes/history/heatmap.js) reicht
// sie nur durch. So ist die Aggregation ohne Express + SQLite testbar
// (Gegenstueck: lib/page-index.js).
//
// Drei Modi (open | applied | all) entscheiden, WAS als Fehler zaehlt. Die
// Regel dazu steht in [lib/lektorat-findings.js](./lektorat-findings.js) —
// derselbe Kern rechnet die Fassungs-Kennzahl des Fehlerdichte-Trends
// (lib/lektorat-metrics.js), damit Heatmap und Trend nie auseinanderlaufen.
//
// Die Dichte `per1k` rechnet gegen `words_checked` (Woerter der GEPRUEFTEN
// Seiten), nicht gegen `words` (alle Seiten des Kapitels). Sonst waere die Rate
// bei Teilabdeckung systematisch zu niedrig — ungeprueft ist nicht fehlerfrei,
// und ein halb geprueftes Kapitel saehe halb so dicht aus wie es ist. `words`
// bleibt daneben stehen: es ist der Umfang des Kapitels, keine Bezugsgroesse.
// `words_checked` zaehlt die Wortzahl, die der Lauf gesehen hat
// (`page_checks.words`, lektorat-metrics.js#checkedWords) — die Befunde gehoeren
// zu diesem Stand, nicht zum heutigen Umfang. `words_covered` ist der HEUTIGE
// Umfang der gepruefen Seiten und Basis des Abdeckungsgrads (Anteil an `words`).
//
// `per1k` geht ungerundet raus: die Farbskala vergleicht Kapitel untereinander,
// und bei seltenen Typen (unter 0,05 pro 1000 Woerter) machte eine Rundung auf
// eine Nachkommastelle verschiedene Kapitel gleich. Gerundet wird in der Anzeige.

const { pageFindings } = require('./lektorat-findings');
const { checkedWords } = require('./lektorat-metrics');
const { buildChapterRollup } = require('./chapter-rollup');

const MODES = ['open', 'applied', 'all'];
const UNCAT = '__uncat__';
// Pro Typ und Seite hoechstens so viele Beispiel-Findings ins Detail-Panel.
const MAX_SAMPLES = 3;

// Einen Modus-String auf einen erlaubten Wert normalisieren.
function normalizeMode(raw) {
  return MODES.includes(raw) ? raw : 'open';
}

// page_id -> Checks mit Annahmen (Reihenfolge der DB: aelteste zuerst).
function _appliedRowsByPage(appliedRows) {
  const out = new Map();
  for (const row of appliedRows) {
    let arr = out.get(row.page_id);
    if (!arr) { arr = []; out.set(row.page_id, arr); }
    arr.push(row);
  }
  return out;
}

// Typ-Zaehler + Beispiel-Findings einer einzelnen Seite.
function _perPage(effective) {
  const counts = {};
  const samples = {};
  for (const e of effective) {
    const typ = e?.typ;
    if (!typ) continue;
    counts[typ] = (counts[typ] || 0) + 1;
    if (!samples[typ]) samples[typ] = [];
    if (samples[typ].length < MAX_SAMPLES) {
      samples[typ].push({
        original: e.original || '',
        korrektur: e.korrektur || '',
        erklaerung: e.erklaerung || '',
        // Rohtyp: die Spalte «Sonstige» buendelt Typen, die keine eigene Spalte
        // haben, und nennt ihn im Detail-Panel.
        typ,
        // Regelbefund: fester Satz, im Frontend in der UI-Sprache (findingErklaerung).
        ...(e.erklaerung_key ? { erklaerung_key: e.erklaerung_key } : {}),
      });
    }
  }
  return { counts, samples };
}

/** Baut die Heatmap-Antwort aus rohen Zeilen.
 *
 *  @param pages       [{ page_id, page_name, chapter_id, chapter_name, position, words }]
 *  @param checks      juengster Check pro Seite:
 *                     [{ id, page_id, checked_at, errors_json, applied_errors_json, words? }]
 *  @param appliedRows alle Checks mit Annahmen, aelteste zuerst:
 *                     [{ id, page_id, checked_at, saved_at, applied_errors_json }]
 *  @param chapters    alle Kapitel des Buchs [{ chapter_id, chapter_name,
 *                     parent_chapter_id, position }] — ergibt die Gliederung;
 *                     leer = flach (eine Zeile je Kapitel mit Abschnitten).
 *  @param mode        'open' | 'applied' | 'all'
 *  @returns { mode, chapters, matrix, totals, details }
 *
 *  `chapters` sind die Zeilen als Kapitelbaum (lib/chapter-rollup.js): ein
 *  Oberkapitel verdichtet seinen Teilbaum — auch ohne eigene Abschnitte —, mit
 *  `depth`, `parent_key`, `has_children`. `totals` zählt jeden Befund einmal,
 *  aus den Kapiteln selbst, nicht aus den Baum-Zeilen.
 */
function buildFehlerHeatmap({ pages = [], checks = [], appliedRows = [], chapters: chapterList = [], mode } = {}) {
  const effMode = normalizeMode(mode);
  const checkByPage = new Map(checks.map(c => [c.page_id, c]));
  const appliedByPage = _appliedRowsByPage(appliedRows);

  // Gruppierung nach Kapitel. chapter_id kann null sein → UNCAT.
  const chapters = new Map();
  for (const p of pages) {
    const key = p.chapter_id ?? UNCAT;
    if (!chapters.has(key)) {
      chapters.set(key, {
        chapter_id: p.chapter_id ?? null,
        chapter_name: p.chapter_name || null,
        position: p.position ?? null,
        pages_total: 0,
        pages_checked: 0,
        words: 0,
        words_checked: 0,
        words_covered: 0,
        typen: {},   // { typ: { count, pages: Set<page_id> } }
        details: {}, // { typ: [{ page_id, page_name, count, samples }] }
      });
    }
    const ch = chapters.get(key);
    ch.pages_total++;
    ch.words += Number(p.words) || 0;

    const check = checkByPage.get(p.page_id);
    if (!check) continue;
    ch.pages_checked++;
    ch.words_checked += checkedWords(check, p.words);
    ch.words_covered += Number(p.words) || 0;

    const effective = pageFindings(check, appliedByPage.get(p.page_id) || [])[effMode];
    const { counts, samples } = _perPage(effective);

    for (const typ of Object.keys(counts)) {
      if (!ch.typen[typ]) ch.typen[typ] = { count: 0, pages: new Set() };
      ch.typen[typ].count += counts[typ];
      ch.typen[typ].pages.add(p.page_id);
      if (!ch.details[typ]) ch.details[typ] = [];
      ch.details[typ].push({
        page_id: p.page_id,
        page_name: p.page_name || String(p.page_id),
        count: counts[typ],
        samples: samples[typ] || [],
      });
    }
  }

  // Lesereihenfolge des Buchs = `chapters.position` (0-basiert, lueckenlos,
  // Depth-First — materialisiert von db/book-order.js). NICHT `chapter_id`: das
  // ist Anlage-Reihenfolge und weicht ab, sobald im Buchorganizer umsortiert
  // oder ein Kapitel nachtraeglich eingeschoben wurde. Kapitel ohne position
  // (nie durch book-order gelaufen) haengen hinten und fallen auf die ID
  // zurueck; unkategorisiert ganz am Ende.
  const chaptersArr = [...chapters.values()].sort((a, b) => {
    if (a.chapter_id == null || b.chapter_id == null) {
      return (a.chapter_id == null ? 1 : 0) - (b.chapter_id == null ? 1 : 0);
    }
    const ap = a.position ?? Infinity;
    const bp = b.position ?? Infinity;
    if (ap !== bp) return ap - bp;
    return a.chapter_id - b.chapter_id;
  });

  // Buch-Summen je Typ aus den Kapiteln selbst — die Baum-Zeilen enthalten
  // jeden Befund einmal je Ebene.
  const totals = {};
  for (const ch of chaptersArr) {
    for (const [typ, v] of Object.entries(ch.typen)) totals[typ] = (totals[typ] || 0) + v.count;
  }

  // Baum-Zeilen: je Kapitel mit Daten im Teilbaum eine, in Lesereihenfolge.
  const byKey = new Map(chaptersArr.map(ch => [String(ch.chapter_id ?? UNCAT), ch]));
  const dataKeys = chaptersArr.filter(ch => ch.chapter_id != null).map(ch => String(ch.chapter_id));
  const nodes = buildChapterRollup(chapterList, dataKeys).map(n => ({
    ...n, merged: _mergeChapters(n, n.keys.map(k => byKey.get(k)).filter(Boolean)),
  }));
  const uncat = byKey.get(UNCAT);
  if (uncat) {
    nodes.push({ key: UNCAT, depth: 1, parent_key: null, has_children: false, merged: uncat });
  }

  const matrix = {};
  const details = {};
  for (const n of nodes) {
    const ch = n.merged;
    matrix[n.key] = {};
    for (const [typ, v] of Object.entries(ch.typen)) {
      const per1k = ch.words_checked > 0 ? (v.count / ch.words_checked) * 1000 : 0;
      matrix[n.key][typ] = { count: v.count, per1k, pages: v.pages.size };
    }
    for (const [typ, arr] of Object.entries(ch.details)) {
      details[`${n.key}:${typ}`] = [...arr].sort((a, b) => b.count - a.count);
    }
  }

  return {
    mode: effMode,
    chapters: nodes.map(n => ({
      chapter_id: n.merged.chapter_id,
      chapter_name: n.merged.chapter_name,
      depth: n.depth,
      parent_key: n.parent_key,
      has_children: n.has_children,
      pages_total: n.merged.pages_total,
      pages_checked: n.merged.pages_checked,
      words: n.merged.words,
      words_checked: n.merged.words_checked,
      words_covered: n.merged.words_covered,
    })),
    matrix,
    totals,
    details,
  };
}

// Verdichtet die Kapitel eines Teilbaums zu einer Zeile. Ein Kapitel allein
// (Blatt, flache Heatmap) bleibt unverändert; Name und ID kommen aus der Gliederung.
function _mergeChapters(node, parts) {
  if (parts.length === 1 && parts[0].chapter_id === node.chapter_id) {
    return { ...parts[0], chapter_name: node.name ?? parts[0].chapter_name };
  }
  const out = {
    chapter_id: node.chapter_id, chapter_name: node.name, position: null,
    pages_total: 0, pages_checked: 0, words: 0, words_checked: 0, words_covered: 0,
    typen: {}, details: {},
  };
  for (const ch of parts) {
    out.pages_total += ch.pages_total;
    out.pages_checked += ch.pages_checked;
    out.words += ch.words;
    out.words_checked += ch.words_checked;
    out.words_covered += ch.words_covered;
    for (const [typ, v] of Object.entries(ch.typen)) {
      if (!out.typen[typ]) out.typen[typ] = { count: 0, pages: new Set() };
      out.typen[typ].count += v.count;
      for (const pid of v.pages) out.typen[typ].pages.add(pid);
    }
    for (const [typ, arr] of Object.entries(ch.details)) {
      out.details[typ] = [...(out.details[typ] || []), ...arr];
    }
  }
  return out;
}

module.exports = { buildFehlerHeatmap, normalizeMode, MODES };
