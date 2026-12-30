// Figuren-Präsenz: deterministische Auftritts- und Bogen-Analyse (kein KI-Call).
// Rechnet client-seitig aus dem bereits geladenen Figuren-Katalog:
//   - Szenen-Katalog       [{ chapter_id, fig_ids, stale }]     → Szenen je Kapitel
//   - f.kapitel            [{ chapter_id, name, haeufigkeit }]  → Anwesenheit ohne Szene
//   - f.lebensereignisse   [{ subtyp, chapter_id, … }]          → Wendepunkt-Marker
//   - f.arc.wendepunkte                                         → deklarierter Bogen
//   - f.beziehungen        [{ figur_id, typ }]                  → Paare ohne gemeinsame Szene
// Speist die Präsenz-Heatmap (Figuren × Kapitel) als 4. Graph-Tab, den Pro-Figur-
// Streifen in den Figuren-Details und eine deterministische Befund-Liste
// (Abwesenheits-Lücke, später Auftritt, früher Abgang, flacher Bogen, Ko-Präsenz-
// Lücke, Beziehung ohne gemeinsame Szene). Methoden werden in Alpine.data('figurenCard') gespreadet; Root-Zugriffe
// via window.__app. Reine Compute-Funktionen exportiert → ohne Alpine testbar.

import { typRank } from './figur-typen.js';
import { kapitelAchse } from './kapitel-achse.js';

export { chapterIsEmpty } from './kapitel-achse.js';

// Typen, für die dramaturgische Befunde (Lücke / später Auftritt / früher Abgang) zählen.
const CORE_TYPES = new Set(['hauptfigur', 'antagonist', 'mentor']);
const EDGE_FRACTION = 0.25; // erstes/letztes Viertel des Buchs = "spät/früh"
// Bis zu so vielen Kapiteln trägt die Matrix Kapitelnamen und Zahlen in den Zellen;
// darüber schmale Spalten mit Nummer, die Zahl steht im Tooltip.
const ROOMY_MAX_CHAPTERS = 10;

// Beziehung ohne gemeinsame Szene: beide Figuren in mindestens so vielen Kapiteln.
const SCENE_GAP_MIN_CHAPTERS = 3;
const SCENE_GAP_MAX = 15;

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

// Paare mit erfasster Beziehung, die nie eine Szene teilen: die Beziehung ist behauptet,
// aber nie gezeigt. Verglichen werden alle gültigen Szenen, auch solche ohne Kapitel. Eine
// Figur ganz ohne Szene meldet nichts (dort fehlen die Szenen, nicht die Begegnung).
// Präsenteste Paare zuerst.
function findSceneGaps(rows, figuren, szenen) {
  const rowById = new Map(rows.filter(r => r.total > 0 && r.cols.length >= SCENE_GAP_MIN_CHAPTERS).map(r => [r.id, r]));
  const partners = new Map();
  for (const s of (szenen || [])) {
    if (s.stale) continue;
    for (const id of (s.fig_ids || [])) {
      if (!partners.has(id)) partners.set(id, new Set());
      for (const other of s.fig_ids) partners.get(id).add(other);
    }
  }
  const seen = new Map(); // Figur → schon gemeldete Gegenüber (Beziehungen stehen oft beidseitig)
  const out = [];
  for (const f of figuren) {
    const a = rowById.get(f.id);
    if (!a) continue;
    for (const bz of (f.beziehungen || [])) {
      const b = rowById.get(bz.figur_id);
      if (!b || b === a || seen.get(b.id)?.has(a.id) || seen.get(a.id)?.has(b.id)) continue;
      if (partners.get(a.id)?.has(b.id)) continue;
      if (!seen.has(a.id)) seen.set(a.id, new Set());
      seen.get(a.id).add(b.id);
      out.push({ weight: a.cols.length + b.cols.length,
        finding: { kind: 'sceneGap', figId: a.id, figName: a.name, otherId: b.id, otherName: b.name, relTyp: bz.typ } });
    }
  }
  return out.sort((x, y) => y.weight - x.weight).slice(0, SCENE_GAP_MAX).map(x => x.finding);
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
//
// Ein leeres Kapitel (`empty` an der Kapitel-Option) bleibt Spalte, zählt aber nicht als
// Abwesenheit: wo nichts geschrieben ist, kann niemand fehlen (`emptyCols`).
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
  const present = [];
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
    present.push({ f, countByCol, haeByCol, total, firstIdx, lastIdx });
  }

  // Trägt ein leeres Kapitel (noch) Auftritte, etwa aus der Zeit vor dem Löschen des
  // Texts, gilt es als geschrieben: die Matrix zeigt dort ja jemanden.
  const emptyCols = order.map((c, i) => !!c.empty && !present.some(p => p.haeByCol[i] > 0));

  const rows = [];
  for (const { f, countByCol, haeByCol, total, firstIdx, lastIdx } of present) {
    // Längste interne Abwesenheits-Kette (nur zwischen erstem und letztem Auftritt).
    // Leere Kapitel zählen nicht mit und unterbrechen die Kette nicht.
    let maxGap = null, run = 0, runStart = -1, runEnd = -1;
    for (let i = firstIdx; i <= lastIdx; i++) {
      if (emptyCols[i]) continue;
      if (haeByCol[i] === 0) { if (run === 0) runStart = i; runEnd = i; run++; }
      else if (run > 0) { if (!maxGap || run > maxGap.len) maxGap = { len: run, fromIdx: runStart, toIdx: runEnd }; run = 0; }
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

  const episodic = detectEpisodic(rows, emptyCols.filter(e => !e).length);
  const findings = computeFindings(rows, chapters, emptyCols);
  if (byScenes && !episodic) {
    // Teilt ein Paar nicht einmal ein Kapitel, steht es schon als Ko-Präsenz-Lücke da.
    const gemeldet = findings.filter(x => x.kind === 'coPresenceGap');
    const doppelt = (g) => gemeldet.some(x => (x.figId === g.figId && x.otherId === g.otherId)
      || (x.figId === g.otherId && x.otherId === g.figId));
    findings.push(...findSceneGaps(rows, src, szenen).filter(g => !doppelt(g)));
  }

  return {
    chapters, chapterIds, chapterNums, emptyCols, rows, maxCell,
    unit: byScenes ? 'szenen' : 'abschnitte',
    roomy: n <= ROOMY_MAX_CHAPTERS,
    hasGaps: rows.some(r => r.maxGap),
    hasWendepunkte: rows.some(r => r.wpCols.size > 0),
    episodic, findings,
  };
}

// Deterministische Befunde aus den Zeilen-Kennzahlen. Reihenfolge = Anzeige-
// Reihenfolge (Lücke → später Auftritt → früher Abgang → flacher Bogen →
// Ko-Präsenz-Lücke), gruppiert nach Figur. Gerechnet wird über die geschriebenen
// Kapitel: Buchlänge, Anfangs- und Schlussabstand ohne die leeren (`emptyCols`).
export function computeFindings(rows, chapters, emptyCols = []) {
  const written = chapters.map((_, i) => i).filter(i => !emptyCols[i]);
  const n = written.length;
  const before = (idx) => written.filter(i => i < idx).length;
  const after = (idx) => written.filter(i => i > idx).length;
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
    if (core && spans && n >= 4 && before(r.firstIdx) >= edge) {
      out.push({ kind: 'lateEntrance', typ: r.typ, figId: r.id, figName: r.name, chapter: chapters[r.firstIdx] });
    }
    if (core && spans && n >= 4 && after(r.lastIdx) >= edge) {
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
  // eine, wenn das Kapitel ohne Figur als Spalte dasteht. Ungeschriebene Kapitel sind
  // als `empty` markiert, darum hängt die Achse auch am Umfang der Abschnitte.
  figurenPresenceData() {
    const figuren = Alpine.store('catalog').figuren;
    const szenen = Alpine.store('catalog').szenen;
    const chapterOrder = kapitelAchse(this);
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
      'heatmap-cell--empty': !present && ci >= row.firstIdx && ci <= row.lastIdx
        && !this.figurenPresenceData().emptyCols[ci],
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
      case 'sceneGap':     return t('figuren.presence.finding.sceneGap', { name: fd.figName, other: fd.otherName, typ: t('figuren.bz.' + fd.relTyp) });
      default:             return '';
    }
  },
};
