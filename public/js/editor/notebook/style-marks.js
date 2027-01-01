// Live-Stilmarkierungen im Notebook-Editor: DOM-Seite. Die Erkennung ist pur
// und liegt in shared/style-analysis.js (eine Quelle mit der Stil-Heatmap);
// hier wird nur der sichtbare Text eingesammelt und markiert.
//
// Markiert wird über die CSS Custom Highlight API wie bei den Figuren-
// Highlights (entities.js): kein DOM-Eingriff, darum nie im gespeicherten HTML,
// im Entwurf, im Undo-Stack, im LanguageTool-Text oder in den Zählern.
//
// NUR DAS SICHTBARE BAND: gesammelt und markiert werden die Top-Level-Blöcke,
// die das Sichtfenster (plus je eine Fensterhöhe Vorrat) schneiden, dazu Nachbarblöcke als
// Kontext für das Wiederholungsfenster. Die Suche nach dem Band ist eine
// Binärsuche über die Top-Level-Kinder des Editors. Der Aufwand je Durchlauf
// hängt so am Bildschirmausschnitt, nicht an der Länge des Abschnitts
// (Anforderung: 34K-Abschnitte tippen flüssig).
//
// Ebenen: Stilmarken haben Priorität −20 (Wort) bzw. −22 (langer Satz), liegen
// also unter LanguageTool (0), Lektorat-Live (0) und Figuren/Orten (−10). Wo
// LanguageTool oder Lektorat-Live ein Wort schon markieren, entfällt die
// Wort-Stilmarke ganz (`_foreignRanges`).
//
// Text je Block wie lib/html-text.js#htmlToBlockLines: ein Block (bzw. eine
// <br>-Zeile) je Zeile, `\n` dazwischen. Bewusst ausgelassen: Tabellen,
// Nachrichtenverläufe, Diagramme (Server schneidet sie für die Satzmetriken
// ebenso aus) sowie Beleg- und Querverweis-Chips (atomar, kein Fliesstext).

import { analyzeStyleText, STYLE_KINDS } from '../../shared/style-analysis.js';
import { STYLE_WORD_RE } from '../../shared/sentence-split.js';
import { highlightRegistry, registerHighlight } from '../shared/highlights.js';
import { locateOffsets } from '../../shared/dom-text.js';
import { HL_KEYS as LT_HL_KEYS } from '../../cards/editor-spellcheck/categories.js';
import { CITE_SEL } from '../../sources/cite-html.js';
import { XREF_SEL } from '../../xrefs/xref-html.js';
import { DIAGRAM_SEL } from '../../diagram/mermaid-html.js';
import { TABLE_SEL } from '../../table/table-html.js';
import { MSG_THREAD_SEL } from '../../messages/msg-html.js';
import { WORD_POPOVER_SEL } from '../../word-popover/word-popover.js';

/** Highlight-Name je Kategorie (CSS: css/editor/notebook/style-marks.css). */
export const STYLE_HL = Object.freeze(Object.fromEntries(STYLE_KINDS.map(k => [k, 'style-' + k])));
// Entfernte Wiederholung (Abstand über REP_NEAR, `hit.near === false`): eigene,
// blasse Ebene — das Auge soll an den nahen Paaren hängen bleiben.
export const STYLE_HL_REPEAT_FAR = 'style-repeat-far';
// Gegenstück einer Wiederholung, solange ihr Popover offen ist.
export const STYLE_HL_REPEAT_OTHER = 'style-repeat-other';

// Wort-Kategorien in Vorrang-Reihenfolge: steht ein Wort in mehreren (Füllwort
// und Adverb), zeigt es nur die erste.
const WORD_KINDS = ['filler', 'repeat', 'weak'];
const PRIO_WORD = -20;
const PRIO_LONG = -22;
const PRIO_OTHER = -19;

// Block-Einteilung wie entities.js/htmlToBlockLines.
export const BLOCK_SEL = 'p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,dl,dt,dd,blockquote,pre,figure,figcaption,table,caption,tr,td,th';
// WORD_POPOVER_SEL: offener LanguageTool-/Stil-Popover ist eine Insel im Editor, kein Text.
export const SKIP_SEL = [TABLE_SEL, MSG_THREAD_SEL, DIAGRAM_SEL, CITE_SEL, XREF_SEL, WORD_POPOVER_SEL].join(',');

// Mindest-Vorrat über und unter dem Fenster; sonst eine Fensterhöhe. Der Vorrat
// muss beim Scrollen reichen, bis `styleBandLeft` das Band nachführt.
const BAND_MARGIN_MIN_PX = 200;
// Kontext für das Wiederholungsfenster: Nachbarblöcke, bis so viele Zeichen je
// Seite beisammen sind (≈ Fenster × Wortlänge), höchstens CONTEXT_MAX_BLOCKS.
const CONTEXT_CHARS_PER_WORD = 8;
const CONTEXT_MAX_BLOCKS = 12;

// Lektorat-Live-Highlights (editor/lektorat-live.js, stabilisiert — dort nichts
// ändern) heissen `lektorat-live-<klasse>`; `-active` ist nur der Hover-Zustand.
const LEKTORAT_HL_PREFIX = 'lektorat-live-';
const LEKTORAT_HL_SKIP = 'lektorat-live-active';

let _hl = null;
let _hlFar = null;
let _hlOther = null;

function _ensureHighlights() {
  if (!highlightRegistry()) return false;
  if (!_hl) {
    _hl = {};
    for (const k of STYLE_KINDS) _hl[k] = registerHighlight(STYLE_HL[k], { priority: k === 'long' ? PRIO_LONG : PRIO_WORD });
    _hlFar = registerHighlight(STYLE_HL_REPEAT_FAR, { priority: PRIO_WORD });
    _hlOther = registerHighlight(STYLE_HL_REPEAT_OTHER, { priority: PRIO_OTHER });
  }
  return true;
}

/** Highlight, in dem eine Marke steht. */
function _hlOf(kind, hit) {
  return kind === 'repeat' && hit?.near === false ? _hlFar : _hl[kind];
}

/** Alle Stilmarken entfernen. */
export function clearStyleMarks() {
  if (!_hl) return;
  for (const k of STYLE_KINDS) _hl[k]?.clear();
  _hlFar?.clear();
}

/** Gegenstück einer Wiederholungs-Marke hervorheben (`null` = keines). Eigene
 *  Ebene: eine Neuberechnung bei offenem Popover lässt sie stehen. */
export function showStyleMarkOther(mark) {
  _hlOther?.clear();
  if (mark?.other) _hlOther?.add(mark.other);
}

/** Dieselbe Textstelle? Nach einer Neuberechnung ist die Marke ein neues Objekt. */
export function sameStyleMark(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  const x = a.range, y = b.range;
  return x.startContainer === y.startContainer && x.startOffset === y.startOffset
    && x.endContainer === y.endContainer && x.endOffset === y.endOffset;
}

// ── Band ────────────────────────────────────────────────────────────────────

/** Sichtfenster des Editors in Client-Koordinaten (scrollt der Editor nicht
 *  selbst, ist es der Viewport — Muster format-marks.js). */
function _visibleWindow(editEl) {
  const r = editEl.getBoundingClientRect();
  const scrolls = editEl.scrollHeight > editEl.clientHeight + 1;
  const top = scrolls ? r.top : Math.max(r.top, 0);
  const bottom = scrolls ? r.bottom : Math.min(r.bottom, window.innerHeight);
  const margin = Math.max(bottom - top, BAND_MARGIN_MIN_PX);
  return { top: top - margin, bottom: bottom + margin };
}

/** Lage des Inhalts im Fenster: ändert sich mit jedem Scroll, der den Text
 *  bewegt (Editor selbst oder ein Vorfahr), nicht mit fremden Scrollflächen. */
export function styleContentTop(editEl) {
  return editEl.getBoundingClientRect().top - editEl.scrollTop;
}

/** Ist der Text seit dem Durchlauf bei `contentTop` um mehr als eine halbe
 *  Fensterhöhe gewandert? Dann neu markieren — die andere Hälfte des Vorrats
 *  deckt den Weg bis dahin (dieselbe Schwelle wie shared/visible-marks.js). */
export function styleBandLeft(editEl, contentTop) {
  const visible = Math.min(editEl.clientHeight, window.innerHeight);
  return Math.abs(styleContentTop(editEl) - contentTop) >= visible / 2;
}

/** Erstes Kind-Index, dessen Unterkante ≥ y (Kinder in Leserichtung). */
function _firstBelow(kids, y) {
  let lo = 0, hi = kids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kids[mid].getBoundingClientRect().bottom < y) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Top-Level-Blöcke im Band: { from, to } (to exklusiv) über `editEl.children`. */
export function bandBlockRange(editEl) {
  const kids = editEl.children;
  if (!kids.length) return { from: 0, to: 0 };
  const win = _visibleWindow(editEl);
  const from = _firstBelow(kids, win.top);
  let to = from;
  while (to < kids.length && kids[to].getBoundingClientRect().top <= win.bottom) to++;
  return { from, to };
}

// ── Text einsammeln ─────────────────────────────────────────────────────────

// Ausgelassene Blöcke, die der Leser trotzdem liest: ihre Wörter zählen beim
// Abstand einer Wiederholung mit (`gaps`), sonst wären zwei Stellen vor und nach
// einem langen Verlauf «nah».
const GAP_SEL = [TABLE_SEL, MSG_THREAD_SEL].join(',');

function _wordCount(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let words = 0;
  let n;
  while ((n = walker.nextNode())) words += (n.nodeValue.match(STYLE_WORD_RE) || []).length;
  return words;
}

/**
 * Text-Läufe der Elemente `els` (Top-Level-Blöcke in Leserichtung).
 * @returns {{ nodes: Text[], starts: number[], text: string, blocks: Array<{el: Element, start: number, end: number}>, gaps: Array<{at: number, words: number}> }}
 *   `text` mit `\n` zwischen Blöcken und an <br>; `blocks` = Text-Bereich je Block;
 *   `gaps` = ausgelassene Verläufe und Tabellen auf oberster Ebene.
 */
export function collectStyleRuns(els) {
  const nodes = [];
  const starts = [];
  const parts = [];
  const blocks = [];
  const gaps = [];
  let acc = 0;
  let prevBlock = null;
  let sawBreak = false;
  let cur = null;
  const accept = (n) => (n.nodeType === 1 && n.matches(SKIP_SEL)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
  for (const top of els) {
    if (top.nodeType !== 1) continue;
    if (top.matches(SKIP_SEL)) {
      if (top.matches(GAP_SEL)) gaps.push({ at: acc, words: _wordCount(top) });
      continue;
    }
    const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: accept });
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === 1) {
        if (n.tagName === 'BR') sawBreak = true;
        continue;
      }
      const v = n.nodeValue;
      if (!v) continue;
      const block = n.parentElement?.closest(BLOCK_SEL) || top;
      if (nodes.length > 0 && (sawBreak || block !== prevBlock)) {
        parts.push('\n');
        acc += 1;
      }
      if (block !== prevBlock) {
        if (cur) cur.end = acc - (nodes.length > 0 ? 1 : 0);
        cur = { el: block, start: acc, end: acc };
        blocks.push(cur);
      }
      sawBreak = false;
      prevBlock = block;
      nodes.push(n);
      starts.push(acc);
      // Zeilenumbrüche im Quelltext eines Absatzes sind Leerraum, kein Satzende
      // (Server: htmlToPlainText kollabiert sie) — längenerhaltend ersetzen.
      parts.push(v.indexOf('\n') >= 0 ? v.replace(/\n/g, ' ') : v);
      acc += v.length;
    }
  }
  if (cur) cur.end = acc;
  return { nodes, starts, text: parts.join(''), blocks, gaps };
}

// ── Fremde Ebenen ───────────────────────────────────────────────────────────

/** Ranges von LanguageTool und Lektorat-Live, die das Band schneiden. */
function _foreignRanges(bandRange) {
  const reg = highlightRegistry();
  if (!reg) return [];
  const names = new Set(LT_HL_KEYS);
  reg.forEach((_, name) => {
    if (name.startsWith(LEKTORAT_HL_PREFIX) && name !== LEKTORAT_HL_SKIP) names.add(name);
  });
  const out = [];
  for (const name of names) {
    const hl = reg.get(name);
    if (!hl) continue;
    for (const r of hl) {
      if (!(r instanceof Range) || r.collapsed || !r.startContainer.isConnected) continue;
      try { if (bandRange.intersectsNode(r.startContainer)) out.push(r); } catch { /* fremdes Dokument */ }
    }
  }
  return out;
}

/** Überlappen sich zwei Ranges (gemeinsame Zeichen)? */
function _overlaps(a, b) {
  try {
    return a.compareBoundaryPoints(Range.END_TO_START, b) < 0
      && a.compareBoundaryPoints(Range.START_TO_END, b) > 0;
  } catch { return false; }
}

/** Ranges sortierter, überlappungsfreier Text-Ausschnitte (null = nicht ortbar). */
function _rangesOf(runs, list) {
  return locateOffsets(runs.nodes, runs.starts, list).map((p) => {
    if (!p) return null;
    try {
      const range = document.createRange();
      range.setStart(p.startNode, p.startOffset);
      range.setEnd(p.endNode, p.endOffset);
      return range;
    } catch { return null; }
  });
}

/** Gegenstücke der Wiederholungen: Text-Offset → Range (je Stelle eine). */
function _otherRanges(runs, hits) {
  const spots = new Map(hits.map(h => [h.otherStart, { start: h.otherStart, end: h.otherEnd }]));
  const list = [...spots.values()].sort((a, b) => a.start - b.start);
  const ranges = _rangesOf(runs, list);
  return new Map(list.map((s, i) => [s.start, ranges[i]]));
}

// ── Markieren ───────────────────────────────────────────────────────────────

function _analyze({ text, gaps }, { prefs, language, extraStopwords, ignoreKeys = null, repetitionKey = null }) {
  return analyzeStyleText(text, {
    language, cats: prefs.cats, sentenceMax: prefs.sentenceMax, repWindow: prefs.repWindow,
    skipDialog: prefs.skipDialog, extraStopwords, ignoreKeys, repetitionKey, gaps,
  });
}

/** Treffer als Marken (Range, Block, Gegenstück), ein Wort nur in einer Kategorie. */
function _buildMarks(runs, hits) {
  // Ein Wort, eine Kategorie (Vorrang WORD_KINDS).
  const taken = new Set();
  const chosen = [];
  for (const kind of [...WORD_KINDS, 'long']) {
    for (const h of hits) {
      if (h.kind !== kind) continue;
      const key = h.start + ':' + h.end;
      if (kind !== 'long') { if (taken.has(key)) continue; taken.add(key); }
      chosen.push(h);
    }
  }

  const blockOfOffset = (off) => {
    for (const b of runs.blocks) if (off >= b.start && off <= b.end) return b.el;
    return null;
  };
  const marks = [];
  // locateOffsets braucht sortierte, überlappungsfreie Treffer — je Kategorie
  // und Regel ist das gegeben (in `weak` kann ein EN-Passiv «was quickly sold»
  // das Adverb «quickly» enthalten, darum Adverb und Passiv getrennt orten).
  const groups = [];
  for (const kind of STYLE_KINDS) {
    if (kind === 'weak') groups.push([kind, 'adverb'], [kind, 'passive']);
    else groups.push([kind, undefined]);
  }
  for (const [kind, rule] of groups) {
    const list = chosen.filter(h => h.kind === kind && h.rule === rule).sort((a, b) => a.start - b.start);
    if (!list.length) continue;
    const ranges = _rangesOf(runs, list);
    const others = kind === 'repeat' ? _otherRanges(runs, list) : null;
    for (let i = 0; i < list.length; i++) {
      const range = ranges[i];
      if (!range) continue;
      const mark = { kind, range, hit: list[i], block: blockOfOffset(list[i].start) };
      const other = others?.get(list[i].otherStart);
      if (other) mark.other = other;
      marks.push(mark);
    }
  }
  return marks;
}

/** Marken des GANZEN Abschnitts, ohne etwas zu zeichnen (Zähler und Durchgang
 *  im «Stil»-Menü, style-walk.js). `opts` wie renderStyleMarks. Wörter, die auch
 *  LanguageTool oder das Lektorat markieren, zählen mit: deren Marken stehen nur
 *  im Sichtband, die Zahl hinge sonst vom Scrollstand ab. */
export function collectStyleMarks(editEl, opts) {
  const runs = collectStyleRuns(editEl.children);
  return runs.text ? _buildMarks(runs, _analyze(runs, opts)) : [];
}

/**
 * Band einsammeln, analysieren, markieren.
 * @param {Element} editEl  Notebook-Edit-Container.
 * @param {object} opts  { prefs (normalisiert), language, extraStopwords: Set,
 *   ignoreKeys: Set (je Buch ignorierte Grundformen, optional),
 *   repetitionKey (Grundform-Schlüssel, optional), draw: bool }
 * @returns {{ marks: Array<{kind, range, hit, block, other?: Range}>, blocks: Array<{el, text}> }}
 *   `draw: false` sammelt nur die Blöcke (Abnehmer ohne Markierung).
 */
export function renderStyleMarks(editEl, { prefs, language, extraStopwords, ignoreKeys = null, repetitionKey = null, draw = true } = {}) {
  clearStyleMarks();
  if (!editEl) return { marks: [], blocks: [] };
  const kids = editEl.children;
  const { from, to } = bandBlockRange(editEl);
  const want = (prefs?.repWindow || 0) * CONTEXT_CHARS_PER_WORD;
  // Kontext davor/danach für das Wiederholungsfenster.
  let ctxFrom = from, ctxTo = to;
  if (draw && prefs?.cats?.repeat !== false) {
    for (let chars = 0; ctxFrom > 0 && chars < want && from - ctxFrom < CONTEXT_MAX_BLOCKS;) chars += (kids[--ctxFrom].textContent || '').length;
    for (let chars = 0; ctxTo < kids.length && chars < want && ctxTo - to < CONTEXT_MAX_BLOCKS;) chars += (kids[ctxTo++].textContent || '').length;
  }
  const runs = collectStyleRuns(Array.prototype.slice.call(kids, ctxFrom, ctxTo));
  const bandEls = new Set(Array.prototype.slice.call(kids, from, to));
  const inBand = (b) => { for (let e = b.el; e && e !== editEl; e = e.parentElement) if (bandEls.has(e)) return true; return false; };
  const bandBlocks = runs.blocks.filter(inBand);
  const blocks = bandBlocks.map(b => ({ el: b.el, text: runs.text.slice(b.start, b.end) }));
  if (!draw || !runs.text || !_ensureHighlights()) return { marks: [], blocks };

  const bandStart = bandBlocks.length ? bandBlocks[0].start : 0;
  const bandEnd = bandBlocks.length ? bandBlocks[bandBlocks.length - 1].end : 0;
  const hits = _analyze(runs, { prefs, language, extraStopwords, ignoreKeys, repetitionKey })
    .filter(h => h.end > bandStart && h.start < bandEnd);

  let bandRange = null;
  if (bandBlocks.length) {
    bandRange = document.createRange();
    bandRange.setStartBefore(bandBlocks[0].el);
    bandRange.setEndAfter(bandBlocks[bandBlocks.length - 1].el);
  }
  const foreign = bandRange ? _foreignRanges(bandRange) : [];

  // Wo LanguageTool oder Lektorat-Live ein Wort markieren, entfällt die Wort-Marke.
  const marks = _buildMarks(runs, hits).filter(m => m.kind === 'long' || !foreign.some(f => _overlaps(m.range, f)));
  for (const m of marks) _hlOf(m.kind, m.hit).add(m.range);
  return { marks, blocks };
}

/** Sofort beim Tippen: nur die Wort-Marken entfernen, die den Caret berühren
 *  (das Wort, das gerade entsteht oder schrumpft). Alle übrigen Marken sind
 *  lebende Ranges und rücken mit der Eingabe mit; die entprellte Neuberechnung
 *  ersetzt sie danach. Lange Sätze bleiben stehen — der Satz mit dem Caret
 *  wäre sonst bei jedem Tastendruck weg. Liefert die übrigen Marken. */
export function pruneStyleMarksAtCaret(marks) {
  if (!marks?.length || !_hl) return marks || [];
  const sel = window.getSelection?.();
  if (!sel?.rangeCount) return marks;
  const node = sel.focusNode;
  const off = sel.focusOffset;
  // Abstand in Zeichen zwischen zwei Punkten = 0? Der Caret kann als Element-
  // Position (<p>, Offset = Kindzahl) neben dem Textknoten stehen.
  // Läuft je Taste über alle Marken: liegt schon im Start- oder End-Textknoten
  // Text dazwischen, entscheidet das ohne `toString()` über die ganze Strecke.
  const gap = document.createRange();
  const adjacent = (sn, so, en, eo) => {
    if (sn === en) { if (sn.nodeType === 3) return so === eo; }
    else if ((sn.nodeType === 3 && so < sn.length) || (en.nodeType === 3 && eo > 0)) return false;
    gap.setStart(sn, so);
    gap.setEnd(en, eo);
    return gap.toString() === '';
  };
  const keep = [];
  for (const m of marks) {
    let touches = false;
    if (m.kind !== 'long') {
      try {
        const r = m.range;
        const pos = r.comparePoint(node, off);
        // Rand zählt mit: Tippen direkt hinter «wirklich» macht «wirklichx».
        touches = r.collapsed || pos === 0
          || (pos > 0 && adjacent(r.endContainer, r.endOffset, node, off))
          || (pos < 0 && adjacent(node, off, r.startContainer, r.startOffset));
      } catch { touches = true; }
    }
    if (touches) _hlOf(m.kind, m.hit)?.delete(m.range);
    else keep.push(m);
  }
  return keep;
}

/** Wort-Marke unter einem Punkt (Client-Koordinaten). Lange Sätze zählen nicht:
 *  sie gehen über mehrere Zeilen, dort setzt ein Klick den Caret. */
export function findStyleMarkAtPoint(marks, x, y) {
  for (const m of marks || []) {
    if (m.kind === 'long') continue;
    const rects = m.range?.getClientRects?.();
    if (!rects) continue;
    for (const r of rects) {
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { mark: m, rect: r };
    }
  }
  return null;
}

/** Marke an der Caret-Position (Tastatur-Weg zum Tooltip). */
export function findStyleMarkAtCaret(marks) {
  const sel = window.getSelection?.();
  if (!sel || !sel.rangeCount) return null;
  const caret = sel.getRangeAt(0);
  let longHit = null;
  for (const m of marks || []) {
    try {
      if (!m.range.isPointInRange(caret.startContainer, caret.startOffset)) continue;
    } catch { continue; }
    const rect = m.range.getClientRects()[0] || m.range.getBoundingClientRect();
    if (m.kind !== 'long') return { mark: m, rect };
    longHit ??= { mark: m, rect };
  }
  return longHit;
}
