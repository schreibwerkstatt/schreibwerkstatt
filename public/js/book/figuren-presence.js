// Figuren-Präsenz: deterministische Auftritts- und Bogen-Analyse (kein KI-Call).
// Rechnet client-seitig aus dem bereits geladenen Figuren-Katalog:
//   - Szenen-Katalog       [{ chapter_id, fig_ids, stale }]     → Szenen je Kapitel
//   - f.kapitel            [{ chapter_id, name, haeufigkeit }]  → Anwesenheit ohne Szene
//   - f.lebensereignisse   [{ subtyp, chapter_id, … }]          → Wendepunkt-Marker
//   - f.arc.wendepunkte                                         → deklarierter Bogen
// Speist die Präsenz-Heatmap (Figuren × Kapitel) als 4. Graph-Tab, den Pro-Figur-
// Streifen in den Figuren-Details und eine deterministische Befund-Liste
// (Abwesenheits-Lücke, später Auftritt, früher Abgang, flacher Bogen, Ko-Präsenz-
// Lücke). Methoden werden in Alpine.data('figurenCard') gespreadet; Root-Zugriffe
// via window.__app. Reine Compute-Funktionen exportiert → ohne Alpine testbar.

import { typRank } from './figur-typen.js';
import { isChapterItem } from './tree/chapter-items.js';

// Typen, für die dramaturgische Befunde (Lücke / später Auftritt / früher Abgang) zählen.
const CORE_TYPES = new Set(['hauptfigur', 'antagonist', 'mentor']);
const EDGE_FRACTION = 0.25; // erstes/letztes Viertel des Buchs = "spät/früh"
// Bis zu so vielen Kapiteln trägt die Matrix Kapitelnamen und Zahlen in den Zellen;
// darüber schmale Spalten mit Nummer, die Zahl steht im Tooltip.
const ROOMY_MAX_CHAPTERS = 10;

// Mindestlänge einer internen Abwesenheits-Kette, damit sie als Befund gilt.
function gapThreshold(n) { return Math.max(3, Math.round(n * 0.15)); }

// Episodik-Erkennung: Bei "eine Hauptfigur pro Kapitel" (Porträt-Anthologie) sind
// fast alle Kernfiguren Einzelkapitel-Figuren. Dann greifen die bogen-basierten
// Befunde nicht (Abwesenheit ist die Norm, kein Fehler) — stattdessen ist Wiederkehr
// über mehrere Kapitel das aussagekräftige Signal. Kohorte = Hauptfiguren (Fallback:
// Kern-Typen), damit Einzelauftritte von Rand-/Nebenfiguren in normalen Romanen die
// Erkennung nicht verfälschen.
function detectEpisodic(rows, n) {
  const mains = rows.filter(r => r.typ === 'hauptfigur');
  const cohort = mains.length >= 3 ? mains : rows.filter(r => CORE_TYPES.has(r.typ));
  if (n < 3 || cohort.length < 3) return false;
  const singleChapter = cohort.filter(r => r.firstIdx === r.lastIdx).length;
  return singleChapter / cohort.length >= 0.6;
}

// Szenen je Figur und Spalte. Dieselbe Zählung wie die Präsenz-Matrix der
// Buch-Übersicht (book-overview/figuren.js).
function countScenes(szenen, colOf, n) {
  const byFig = new Map();
  for (const s of (szenen || [])) {
    const c = s.stale ? undefined : colOf(s.chapter_id);
    if (c == null) continue;
    for (const id of new Set(s.fig_ids || [])) {
      if (!byFig.has(id)) byFig.set(id, new Array(n).fill(0));
      byFig.get(id)[c]++;
    }
  }
  return byFig;
}

// Kern-Aggregation. `figuren` = Katalog-Array, `chapterOrder` = Kapitel-Optionen
// [{ value: chapter_id, label }] in Lese-Reihenfolge (Spaltenachse). Spalten nach
// ID: gleichnamige Kapitel bleiben getrennt. Liefert Matrix + Zeilen-Kennzahlen +
// Befunde; `chapters` = Spalten-Labels, `chapterIds` = Spalten-IDs (Sprünge).
//
// Gezählt werden Szenen (`unit: 'szenen'`). `kapitel.haeufigkeit` ist eine KI-Angabe,
// die ohne Wert auf 1 fällt und Hauptfiguren damit unterzählt; sie gilt nur, solange
// das Buch keine Szenen mit Figuren hat (`unit: 'abschnitte'`). Ein gemeldetes Kapitel
// ohne eigene Szene bleibt Anwesenheit: `haeByCol` 1 (Färbung, Lücken), `countByCol` 0.
export function computePresence(figuren, chapterOrder, szenen = []) {
  const order = chapterOrder || [];
  const chapters = order.map(c => c.label);
  const chapterIds = order.map(c => c.value);
  // Spaltenkopf: echte Kapitelnummer im Buch (nicht der Spaltenindex), damit
  // «Spalte 12» auch Kapitel 12 ist; ohne Nummer der Index als Notbehelf.
  const chapterNums = order.map((c, i) => c.num || String(i + 1));
  const n = chapters.length;
  const idToCol = new Map();
  chapterIds.forEach((id, i) => idToCol.set(String(id), i));
  const colOf = (id) => (id != null ? idToCol.get(String(id)) : undefined);

  const src = (figuren || []).filter(f => !f.stale);
  const scenes = countScenes(szenen, colOf, n);
  const byScenes = scenes.size > 0;

  let maxCell = 0;
  const rows = [];
  for (const f of src) {
    const countByCol = byScenes ? (scenes.get(f.id) || new Array(n).fill(0)) : new Array(n).fill(0);
    const haeByCol = countByCol.slice();
    for (const k of (f.kapitel || [])) {
      const c = colOf(k.chapter_id);
      if (c == null) continue;
      if (byScenes) haeByCol[c] = Math.max(haeByCol[c], 1);
      else { countByCol[c] += (k.haeufigkeit || 1); haeByCol[c] = countByCol[c]; }
    }
    let total = 0, firstIdx = -1, lastIdx = -1;
    for (let i = 0; i < n; i++) {
      const h = haeByCol[i];
      if (h > 0) { total += countByCol[i]; if (firstIdx < 0) firstIdx = i; lastIdx = i; if (h > maxCell) maxCell = h; }
    }
    if (firstIdx < 0) continue; // Figuren ohne Auftritt gehören nicht in die Heatmap

    // Längste interne Abwesenheits-Kette (nur zwischen erstem und letztem Auftritt).
    let maxGap = null, run = 0, runStart = -1;
    for (let i = firstIdx; i <= lastIdx; i++) {
      if (haeByCol[i] === 0) { if (run === 0) runStart = i; run++; }
      else if (run > 0) { if (!maxGap || run > maxGap.len) maxGap = { len: run, fromIdx: runStart, toIdx: i - 1 }; run = 0; }
    }

    // Wendepunkt-Spalten aus verankerten Lebensereignissen (subtyp='wendepunkt').
    const wpCols = new Set();
    for (const e of (f.lebensereignisse || [])) {
      if (e.subtyp !== 'wendepunkt' || e.chapter_id == null) continue;
      const c = colOf(e.chapter_id);
      if (c != null) wpCols.add(c);
    }
    const declaredWendepunkte = Array.isArray(f.arc?.wendepunkte) ? f.arc.wendepunkte.length : 0;

    rows.push({
      id: f.id, name: f.name, typ: f.typ || 'andere',
      haeByCol, countByCol, total, firstIdx, lastIdx, maxGap,
      wpCols, declaredWendepunkte, wendepunktCount: wpCols.size,
      cols: haeByCol.reduce((acc, h, i) => { if (h > 0) acc.push(i); return acc; }, []),
    });
  }

  // Zeilen-Reihenfolge: Typ-Tier, danach Gesamtpräsenz absteigend.
  rows.sort((a, b) => typRank(a.typ) - typRank(b.typ) || (b.total - a.total));

  return {
    chapters, chapterIds, chapterNums, rows, maxCell,
    unit: byScenes ? 'szenen' : 'abschnitte',
    roomy: n <= ROOMY_MAX_CHAPTERS,
    hasGaps: rows.some(r => r.maxGap),
    hasWendepunkte: rows.some(r => r.wpCols.size > 0),
    episodic: detectEpisodic(rows, n),
    findings: computeFindings(rows, chapters),
  };
}

// Deterministische Befunde aus den Zeilen-Kennzahlen. Reihenfolge = Anzeige-
// Reihenfolge (Lücke → später Auftritt → früher Abgang → flacher Bogen →
// Ko-Präsenz-Lücke), gruppiert nach Figur.
export function computeFindings(rows, chapters) {
  const n = chapters.length;
  const gap = gapThreshold(n);
  const edge = Math.max(1, Math.round(n * EDGE_FRACTION));
  const out = [];

  // Episodisches Buch: Bogen-/Abwesenheits-Befunde entfallen (sie würden nur die
  // Anthologie-Struktur als Fehler melden). Stattdessen die Linse umdrehen und die
  // verbindenden Figuren zeigen — jene, die mehrere Kapitel überspannen.
  if (detectEpisodic(rows, n)) {
    for (const r of rows) {
      if (r.cols.length < 2) continue;
      out.push({ kind: 'recurring', typ: r.typ, figId: r.id, figName: r.name,
        count: r.cols.length, fromChapter: chapters[r.firstIdx], toChapter: chapters[r.lastIdx] });
    }
    out.sort((a, b) => b.count - a.count);
    return out;
  }

  for (const r of rows) {
    const core = CORE_TYPES.has(r.typ);
    // Auftritt über mehrere Kapitel? Eine Figur in genau einem Kapitel hat keinen
    // Bogen — sie tritt weder "spät ein" noch geht sie "früh ab" (das wäre in
    // episodischen Büchern/Anthologien die Norm, kein Befund).
    const spans = r.lastIdx > r.firstIdx;
    if (core && r.maxGap && r.maxGap.len >= gap) {
      out.push({ kind: 'gap', typ: r.typ, figId: r.id, figName: r.name, len: r.maxGap.len,
        fromChapter: chapters[r.maxGap.fromIdx], toChapter: chapters[r.maxGap.toIdx] });
    }
    if (core && spans && n >= 4 && r.firstIdx >= edge) {
      out.push({ kind: 'lateEntrance', typ: r.typ, figId: r.id, figName: r.name, chapter: chapters[r.firstIdx] });
    }
    if (core && spans && n >= 4 && (n - 1 - r.lastIdx) >= edge) {
      out.push({ kind: 'earlyExit', typ: r.typ, figId: r.id, figName: r.name, chapter: chapters[r.lastIdx] });
    }
    if ((r.typ === 'hauptfigur' || r.typ === 'antagonist') && r.declaredWendepunkte === 0 && r.wendepunktCount === 0) {
      out.push({ kind: 'flatArc', typ: r.typ, figId: r.id, figName: r.name });
    }
  }

  // Ko-Präsenz-Lücke: Hauptfigur teilt kein einziges Kapitel mit einem Antagonisten.
  // Nur sinnvoll, wenn beide über mehrere Kapitel präsent sind — bei Einzelkapitel-
  // Figuren ist "teilt kein Kapitel" trivial wahr und flutet die Liste.
  const antagCols = rows.filter(r => r.typ === 'antagonist' && r.lastIdx > r.firstIdx).map(r => ({ r, set: new Set(r.cols) }));
  for (const h of rows.filter(r => r.typ === 'hauptfigur' && r.lastIdx > r.firstIdx)) {
    for (const { r: a, set } of antagCols) {
      if (h.cols.some(c => set.has(c))) continue;
      out.push({ kind: 'coPresenceGap', figId: h.id, figName: h.name, otherId: a.id, otherName: a.name });
    }
  }
  return out;
}

export const presenceMethods = {
  // Memoisiert (ein _memo-Helper pro Modul, CLAUDE.md). Deps: Katalog + Kapitel-
  // achse — beide stabil, solange sich die Figuren nicht ändern.
  // Spaltenachse = der ganze Kapitelbaum in Lesereihenfolge (auch Kapitel ohne
  // Figurenauftritt und ausgeschlossene): eine Lücke in der Präsenz ist nur dann
  // eine, wenn das Kapitel ohne Figur als Spalte dasteht.
  figurenPresenceData() {
    const figuren = Alpine.store('catalog').figuren;
    const szenen = Alpine.store('catalog').szenen;
    const root = window.__app;
    const tree = Alpine.store('nav').tree;
    const chapterOrder = this._memo('presenceAxis', [tree, root._chapterLabelMap], () =>
      (tree || []).filter(i => isChapterItem(i))
        .map(c => ({ value: c.id, label: root._kapitelLabel(c.id), num: root._kapitelNummer(c.id) })));
    return this._memo('presence', [figuren, chapterOrder, szenen], () => computePresence(figuren, chapterOrder, szenen));
  },

  // Eine Figuren-Zeile (für den Pro-Figur-Streifen), aus der memoisierten Matrix.
  figurenPresenceRow(figId) {
    const data = this.figurenPresenceData();
    return this._memo('prow:' + figId, [data], () => data.rows.find(r => r.id === figId) || null);
  },

  // Zellfarbe: Präsenz-Intensität als Primary-Fade. Sockel 12 %, damit auch ein
  // einzelner Auftritt sichtbar bleibt; Skala relativ zum stärksten Kapitel, mit
  // Wurzel gedämpft wie in der Buch-Übersicht (book-overview/presence.js).
  figurenPresenceCellVars(hae, maxCell) {
    if (!hae || !maxCell) return {};
    const t = Math.min(1, 0.12 + 0.88 * Math.sqrt(hae / maxCell));
    return { '--heatmap-t': Math.round(t * 100) + '%' };
  },

  // Zahl in der Zelle (nur im breiten Raster). «–» = kommt vor, ohne eigene Szene.
  figurenPresenceCellText(row, ci) {
    if (!this.figurenPresenceData().roomy || !row.haeByCol[ci]) return '';
    return row.countByCol[ci] || '–';
  },

  figurenPresenceCellTip(row, ci) {
    const data = this.figurenPresenceData();
    const parts = [data.chapters[ci]];
    if (row.countByCol[ci]) {
      const count = row.countByCol[ci];
      parts.push(data.unit === 'szenen'
        ? window.__app.tn('figuren.presence.count.szenen', count)
        : window.__app.tn('figuren.presence.count.abschnitte', count));
    } else if (row.haeByCol[ci]) {
      parts.push(this._t('figuren.presence.withoutScene'));
    }
    if (row.wpCols.has(ci)) parts.push(this._t('figuren.presence.legend.wendepunkt'));
    return parts.join(', ');
  },

  // Zell-Klassen, geteilt von Matrix und Pro-Figur-Streifen.
  figurenPresenceCellClass(row, ci) {
    const present = row.haeByCol[ci] > 0;
    return {
      'heatmap-cell--primary': present,
      'heatmap-cell--empty': !present && ci >= row.firstIdx && ci <= row.lastIdx,
      'figur-presence-cell--wp': row.wpCols.has(ci),
    };
  },

  // Spaltenindex → Kapitel-ID (gleichnamige Kapitel springen ins richtige).
  figurenPresenceJumpToChapter(ci) {
    const id = this.figurenPresenceData().chapterIds[ci];
    if (id != null) window.__app.openChapterById(id);
  },

  // Befund-Zeile als lokalisierter Klartext (x-text-sicher, kein x-html).
  figurenPresenceFindingText(fd) {
    const t = (k, p) => this._t(k, p);
    switch (fd.kind) {
      case 'gap':          return t('figuren.presence.finding.gap', { name: fd.figName, len: fd.len, from: fd.fromChapter, to: fd.toChapter });
      case 'lateEntrance': return t('figuren.presence.finding.lateEntrance', { name: fd.figName, chapter: fd.chapter });
      case 'earlyExit':    return t('figuren.presence.finding.earlyExit', { name: fd.figName, chapter: fd.chapter });
      case 'flatArc':      return t('figuren.presence.finding.flatArc', { name: fd.figName });
      case 'coPresenceGap':return t('figuren.presence.finding.coPresenceGap', { name: fd.figName, other: fd.otherName });
      default:             return '';
    }
  },
};
