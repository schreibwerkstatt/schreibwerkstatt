// Entity-Linking (Notebook-Editor): Figuren-/Orte-Highlights + Szenen-/Ereignisse-
// Panel der aktuellen Seite. Strikt rueckwaerts: keine KI, nur sichtbar machen
// was die Komplettanalyse bereits extrahiert hat.
//
// Pure-Funktionen (ohne DOM) sind unit-getestet:
//   - buildRanges(text, entities)  → Range-Deskriptoren mit Wortgrenzen
//   - selectScenesForView(scenes, pageId, chapterId)
//   - selectEventsForView(events, pageId, chapterId)
// DOM-Bindings (applyHighlights/clearHighlights) leben darunter und nutzen die
// CSS-Custom-Highlight-API analog zu editor/find.js — keine DOM-Mutation.

import { isWholeName, isNamePart, figureNameParts, figureForenamePhrase } from '../../shared/figure-name-parts.js';
import { isDescribedFigure, isRealRufname } from '../../shared/figure-described.js';
import { figurAnzeigeName } from '../../book/figur-name.js';
import { highlightRegistry, registerHighlight } from '../shared/highlights.js';
import { createVisibleMarks } from '../shared/visible-marks.js';

// Wortzeichen: Unicode-Buchstaben (\p{L}) + Marks (\p{M}) + Ziffern (\p{N})
// + Apostroph/Bindestrich, damit Namen wie "O'Brien" / "Anna-Lena" als
// Einheit zaehlen. Wortgrenzen-Pruefung ist symmetrisch (vorher + nachher).
const WORD_CHAR_RE = /[\p{L}\p{M}\p{N}'’\-]/u;

export function isWordChar(ch) {
  return !!ch && WORD_CHAR_RE.test(ch);
}

/** Steht `name` als ganzes Wort in `text`? Dieselbe Wortgrenzen-Regel wie die
 *  Highlights (buildRanges), damit der Referenz-Slot eine Figur nur dort
 *  „im Abschnitt" nennt, wo der Editor sie auch markiert — „Anna" nicht in
 *  „Annahme". Case-insensitiv. */
export function containsWholeWord(text, name) {
  return containsWholeWordLower(text ? String(text).toLowerCase() : '', name);
}

/** Wie containsWholeWord, aber `lowText` ist schon kleingeschrieben. Für viele
 *  Namen gegen denselben Text: das Kleinschreiben einer langen Seite je Name
 *  kostete im Referenz-Slot den Grossteil der Filterzeit. */
export function containsWholeWordLower(lowText, name) {
  const lowName = String(name || '').trim().toLowerCase();
  if (!lowText || !lowName) return false;
  let from = 0;
  for (;;) {
    const idx = lowText.indexOf(lowName, from);
    if (idx < 0) return false;
    if (!isWordChar(lowText[idx - 1]) && !isWordChar(lowText[idx + lowName.length])) return true;
    from = idx + 1;
  }
}

/** Kleinschreibung, die die Laenge erhaelt: Treffer-Offsets im gefalteten
 *  Text gelten 1:1 im Original. `toLowerCase` macht aus manchen Zeichen
 *  mehrere (İ → i̇) — dahinter verrutschten sonst alle Treffer. Solche Zeichen
 *  bleiben unverfaltet (Name und Text falten gleich, matchen also weiter). */
export function foldCase(s) {
  const low = s.toLowerCase();
  if (low.length === s.length) return low;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const l = s[i].toLowerCase();
    out += l.length === 1 ? l : s[i];
  }
  return out;
}

/** Liefert Range-Deskriptoren fuer Vorkommen der Entitaeten im Text.
 *  Eingabe: { text: string, entities: [{ id, name, kind }] } — `kind` in
 *  'figure' | 'location'. Ausgabe: Array von { start, end, kind, id, name }
 *  sortiert nach start, ohne Overlap. Kollisionsregel: Figur > Ort am
 *  selben Offset (gleicher Name als Figur und Ort → Figur gewinnt).
 *  Match: case-insensitiv, ganze Woerter, Unicode-aware. */
export function buildRanges(text, entities) {
  if (!text || !Array.isArray(entities) || entities.length === 0) return [];
  const lowText = foldCase(text);
  const hits = [];
  for (const e of entities) {
    const name = (e?.name || '').trim();
    if (!name) continue;
    const lowName = foldCase(name);
    let from = 0;
    while (from <= lowText.length - lowName.length) {
      const idx = lowText.indexOf(lowName, from);
      if (idx < 0) break;
      const before = idx > 0 ? text[idx - 1] : '';
      const after  = text[idx + name.length] || '';
      if (!isWordChar(before) && !isWordChar(after)) {
        hits.push({ start: idx, end: idx + name.length, kind: e.kind, id: e.id, name });
      }
      from = idx + Math.max(1, name.length);
    }
  }
  // Sortiere nach start, dann nach kind-Prio (figure < location → figure
  // gewinnt bei gleichem start). Filtere Overlaps (laengster bzw. erster).
  hits.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.kind !== b.kind) return a.kind === 'figure' ? -1 : 1;
    return b.end - b.start - (a.end - a.start);
  });
  const out = [];
  let lastEnd = -1;
  for (const h of hits) {
    if (h.start < lastEnd) continue; // Overlap → ueberspringe
    out.push(h);
    lastEnd = h.end;
  }
  return out;
}

/** Filtert Szenen fuer das Seiten-Panel. Drei Toepfe, weil eine Szene auf drei
 *  Arten zum aktuellen Kontext gehoeren kann:
 *   - onPage:             page_id = aktuelle Seite
 *   - inChapter:          chapter_id = aktuelles Kapitel UND keine page_id
 *   - inChapterOtherPage: chapter_id = aktuelles Kapitel, aber an eine ANDERE
 *                         Seite gebunden
 *  Der dritte Topf ist Pflicht: ohne ihn faellt jede seitengebundene Szene des
 *  Kapitels aus beiden Listen und das Panel verschweigt sie. Der Aufrufer
 *  entscheidet, ob und wie er sie abgesetzt zeigt.
 *  Sortierung nach sort_order (falls vorhanden), sonst nach id. */
export function selectScenesForView(scenes, pageId, chapterId) {
  if (!Array.isArray(scenes)) return { onPage: [], inChapter: [], inChapterOtherPage: [] };
  const pid = pageId != null ? Number(pageId) : null;
  const cid = chapterId != null ? Number(chapterId) : null;
  // Leerstring zaehlt als ungebunden (Alt-Daten aus Formularen).
  const unbound = (s) => s.page_id == null || s.page_id === '';
  const inChap = (s) => cid != null && Number(s.chapter_id) === cid;
  const onPage = pid != null ? scenes.filter(s => !unbound(s) && Number(s.page_id) === pid) : [];
  const inChapter = scenes.filter(s => inChap(s) && unbound(s));
  const inChapterOtherPage = scenes.filter(s => inChap(s) && !unbound(s) && Number(s.page_id) !== pid);
  const sortFn = (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id - b.id);
  return {
    onPage: [...onPage].sort(sortFn),
    inChapter: [...inChapter].sort(sortFn),
    inChapterOtherPage: [...inChapterOtherPage].sort(sortFn),
  };
}

/** Filtert figurgebundene Ereignisse fuer das Seiten-Panel.
 *  Datenstruktur: `figuren[].lebensereignisse[]` (pro-Figur). Wir flatten
 *  on-the-fly und attachen die zugehoerige Figur als figure-Property.
 *  Sortierung nach `datum_year`/`datum_month`/`datum_day` (falls strukturiert,
 *  ab Migration 156) sonst lexikographisch nach `datum`. */
export function selectEventsForView(figures, pageId, chapterId) {
  if (!Array.isArray(figures)) return { onPage: [], inChapter: [] };
  const pid = pageId != null ? Number(pageId) : null;
  const cid = chapterId != null ? Number(chapterId) : null;
  const onPage = [];
  const inChapter = [];
  for (const fig of figures) {
    const events = Array.isArray(fig?.lebensereignisse) ? fig.lebensereignisse : [];
    for (const ev of events) {
      const evPid = ev.page_id != null ? Number(ev.page_id) : null;
      const evCid = ev.chapter_id != null ? Number(ev.chapter_id) : null;
      const enriched = {
        ...ev,
        figure_id: fig.id,
        figure_name: fig.name,
        figure_label: figurAnzeigeName(fig) || null,
      };
      if (pid != null && evPid === pid) onPage.push(enriched);
      else if (cid != null && evCid === cid && evPid == null) inChapter.push(enriched);
    }
  }
  const sortFn = (a, b) => {
    const ay = a.datum_year ?? 9999, by = b.datum_year ?? 9999;
    if (ay !== by) return ay - by;
    const am = a.datum_month ?? 99, bm = b.datum_month ?? 99;
    if (am !== bm) return am - bm;
    const ad = a.datum_day ?? 99, bd = b.datum_day ?? 99;
    if (ad !== bd) return ad - bd;
    return String(a.datum || '').localeCompare(String(b.datum || ''));
  };
  return { onPage: onPage.sort(sortFn), inChapter: inChapter.sort(sortFn) };
}

// ── CSS Custom Highlight API ────────────────────────────────────────────────
// Zwei Register: 'entity-figure' und 'entity-location'. Pattern wie find.js:
// einmal anlegen, ueber clear() leeren, neue Ranges hinzufuegen.

const HL_FIGURE = 'entity-figure';
const HL_LOCATION = 'entity-location';
let _hlFigure = null;
let _hlLocation = null;
// Edit-Modus: registriert sind nur die Marken im sichtbaren Band (shared/visible-marks.js).
let _band = null;
let _bandRoot = null;

const hlOf = (kind) => (kind === 'figure' ? _hlFigure : kind === 'location' ? _hlLocation : null);

function bandFor(root) {
  if (_bandRoot !== root) {
    _band?.clear();
    _band = createVisibleMarks(root, {
      add: (kind, range) => hlOf(kind)?.add(range),
      remove: (kind, range) => hlOf(kind)?.delete(range),
    });
    _bandRoot = root;
  }
  return _band;
}

function ensureHighlights() {
  if (!highlightRegistry()) return false;
  // Niedrigere Priority als LanguageTool-Highlights (Default 0): bei Overlap
  // setzt der zuletzt registrierte / hoechst priorisierte Highlight die
  // `text-decoration` (stapelt nicht). Entities sind sekundaeres Signal —
  // die wavy Squiggle vom LT-Spellcheck muss sichtbar bleiben.
  if (!_hlFigure) _hlFigure = registerHighlight(HL_FIGURE, { priority: -10 });
  if (!_hlLocation) _hlLocation = registerHighlight(HL_LOCATION, { priority: -10 });
  return true;
}

export function clearHighlights() {
  _band?.clear();
  if (_hlFigure) _hlFigure.clear();
  if (_hlLocation) _hlLocation.clear();
}

/** Sammelt Text-Nodes im root (Editor-Container) und konkateniert sie.
 *  Pendant zu find.js#collectTextNodes — duplizieren wir bewusst, weil
 *  find.js andere Aufrufer/Lifecycle hat. */
// Block-Grenzen fuer den Match-Text: zwischen Text-Nodes verschiedener Bloecke
// (bzw. ueber ein <br>) steht im `full` ein '\n', der keinem Node gehoert.
// Ohne Trenner verschmoelzen "…Lea</p><p>Sie…" zu "LeaSie" und der Name am
// Absatzende verliert seine Wortgrenze.
const BLOCK_SEL = 'p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,pre,figure,figcaption,table,caption,tr,td,th';
const BLOCK_SEP = '\n';

function collectTextNodes(root) {
  const nodes = [];
  if (!root) return { nodes, full: '', starts: [] };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, null);
  const starts = [];
  const parts = [];
  let acc = 0;
  let prevBlock = null;
  let sawBreak = false;
  let n;
  while ((n = walker.nextNode())) {
    if (n.nodeType === 1) {
      if (n.tagName === 'BR') sawBreak = true;
      continue;
    }
    const block = n.parentElement?.closest(BLOCK_SEL) || root;
    if (nodes.length > 0 && (sawBreak || block !== prevBlock)) {
      parts.push(BLOCK_SEP);
      acc += BLOCK_SEP.length;
    }
    sawBreak = false;
    prevBlock = block;
    nodes.push(n);
    starts.push(acc);
    parts.push(n.nodeValue);
    acc += n.nodeValue.length;
  }
  return { nodes, full: parts.join(''), starts };
}

/** Bildet nach `start` sortierte, ueberlappungsfreie Treffer ([start, end) im
 *  Match-Text) auf (Node, Offset) ab. Ein monotoner Zeiger ueber die Text-Nodes
 *  — Aufwand Nodes + Treffer statt Nodes × Treffer (bei einem langen Abschnitt
 *  mit vielen Namen sonst der teuerste Schritt jedes Recomputes). Liefert je
 *  Treffer `{ startNode, startOffset, endNode, endOffset }` oder null, wenn ein
 *  Rand in einem Block-Trenner liegt. Pure (nur `nodeValue` wird gelesen). */
export function locateOffsets(nodes, starts, hits) {
  const out = [];
  const lens = new Array(nodes.length);
  const len = (i) => (lens[i] ??= nodes[i].nodeValue.length);
  let i = 0;
  for (const h of hits) {
    // `>=`: am Ende eines Knotens beginnt kein Treffer, er gehört in den nächsten
    // («Er war <strong>wirklich</strong>»: Start im fetten Wort).
    while (i < nodes.length && h.start >= starts[i] + len(i)) i++;
    if (i >= nodes.length || h.start < starts[i]) { out.push(null); continue; }
    let j = i;
    while (j < nodes.length && h.end > starts[j] + len(j)) j++;
    if (j >= nodes.length || h.end < starts[j]) { out.push(null); continue; }
    out.push({ startNode: nodes[i], startOffset: h.start - starts[i], endNode: nodes[j], endOffset: h.end - starts[j] });
    i = j;
  }
  return out;
}

/** Berechnet Ranges aus dem aktuellen DOM-Stand des Editor-Containers
 *  und schiebt sie in die zwei Highlight-Register. Kein DOM-Eingriff.
 *  `visibleOnly` (Edit-Modus): registriert nur das sichtbare Band.
 *  Liefert die DOM-Ranges + Entity-Metadata zurueck, damit Click-Hit-Tests
 *  direkt gegen die Ranges fahren koennen (kein Wort-Extrakt mehr noetig). */
export function applyHighlights(rootEl, entities, { visibleOnly = false } = {}) {
  if (!ensureHighlights()) return [];
  clearHighlights();
  if (!rootEl) return [];
  const { nodes, full, starts } = collectTextNodes(rootEl);
  if (!full) return [];
  const ranges = buildRanges(full, entities);
  const points = locateOffsets(nodes, starts, ranges);
  const out = [];
  for (let k = 0; k < ranges.length; k++) {
    const r = ranges[k];
    const p = points[k];
    if (!p) continue;
    let range;
    try {
      range = document.createRange();
      range.setStart(p.startNode, p.startOffset);
      range.setEnd(p.endNode, p.endOffset);
    } catch { continue; }
    out.push({ kind: r.kind, id: r.id, name: r.name, range });
  }
  if (visibleOnly) bandFor(rootEl).addAll(out.map(h => [h.kind, h.range]));
  else for (const h of out) hlOf(h.kind)?.add(h.range);
  return out;
}

/** Prueft eine (lebende) Highlight-Range: deckt sie noch genau den Namen als
 *  ganzes Wort ab? Tippt der User am Range-Anfang, bleibt der Start stehen
 *  und das Ende wandert mit — der neue Text laege bis zum Recompute im
 *  Highlight. Nachbarzeichen werden nur im selben Text-Node geprueft. */
function isRangeIntact(h) {
  const r = h?.range;
  if (!r || r.collapsed || !r.startContainer?.isConnected) return false;
  if (r.toString().toLowerCase() !== String(h.name || '').toLowerCase()) return false;
  const sc = r.startContainer, ec = r.endContainer;
  if (sc.nodeType === 3 && isWordChar(sc.nodeValue[r.startOffset - 1])) return false;
  if (ec.nodeType === 3 && isWordChar(ec.nodeValue[r.endOffset])) return false;
  return true;
}

/** Wirft sofort (ohne Debounce) jede Highlight-Range aus den Registern, die
 *  durch eine Eingabe nicht mehr den Namen abdeckt. Der entprellte Recompute
 *  setzt danach den korrekten Stand. Liefert die noch gueltigen Eintraege. */
export function pruneStaleHighlights(highlights) {
  if (!Array.isArray(highlights) || highlights.length === 0) return [];
  const keep = [];
  for (const h of highlights) {
    if (isRangeIntact(h)) { keep.push(h); continue; }
    _band?.remove(h.range);
    hlOf(h.kind)?.delete(h.range);
  }
  return keep;
}

/** Findet den ersten Highlight-Match, dessen Bounding-Rect den Punkt
 *  enthaelt. Iteriert getClientRects() (Highlight kann ueber Zeilen-Umbrueche
 *  mehrere Rects haben). */
export function findHighlightAtPoint(highlights, x, y) {
  if (!Array.isArray(highlights)) return null;
  for (const h of highlights) {
    const rects = h.range?.getClientRects?.();
    if (!rects) continue;
    for (const r of rects) {
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        return { hit: h, rect: r };
      }
    }
  }
  return null;
}

/** Baut die Alias-Liste fuer eine einzelne Figur:
 *   - Vollname (`name`) und Kurzname (`kurzname`)
 *   - Nachname (letzter Namensteil), mehrteiliger Vorname als Wortfolge
 *     («Anna Maria»), dann die uebrigen Namensteile von Voll- und Kurzname
 *  Namensteile, Mindestlaenge, Anreden/Titel/Partikel («Frau», «Dr.», «von») und
 *  Funktionswoerter: eine Regel mit dem Erwaehnungs-Index des Servers,
 *  shared/figure-name-parts.js. Dedupliziert (ohne Gross/Klein). Pure. */
export function buildFigureAliases(figure) {
  const out = [];
  const seen = new Set();
  const push = (s, whole = false) => {
    const v = (s || '').trim();
    if (!(whole ? isWholeName(v) : isNamePart(v))) return;
    const key = v.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(v);
  };
  if (!figure || !figure.name) return out;
  push(figure.name, true);
  // Umschreibung statt Name («Kellnerin im Rumpel»): Rolle, Ort und Teile meinen anderes.
  // Ein Rufname, der ein echter Name ist, nennt sie dagegen.
  if (isDescribedFigure(figure)) {
    if (!isRealRufname(figure.kurzname, figure.namenlos)) return out;
    push(figure.kurzname, true);
    for (const p of figureNameParts(figure.kurzname)) push(p);
    return out;
  }
  push(figure.kurzname, true);
  const parts = figureNameParts(figure.name);
  if (parts.length) push(parts[parts.length - 1]);
  push(figureForenamePhrase(figure.name));
  for (const p of parts) push(p);
  for (const p of figureNameParts(figure.kurzname)) push(p);
  return out;
}

/** Vereint Figuren + Orte zur Entitaeten-Liste, die `buildRanges`
 *  konsumiert. Kollisions-Vorrang via Reihenfolge: Figuren zuerst.
 *  Eingabe: Roh-Arrays aus dem Catalog-Store. Pro Figur werden mehrere
 *  Alias-Eintraege erzeugt — alle mit derselben `id`, damit Click/Hit-Test
 *  immer zur gleichen Stammkarte fuehrt. */
export function toEntitiesList(figuren, orte) {
  const out = [];
  for (const f of (figuren || [])) {
    if (!f?.name) continue;
    for (const alias of buildFigureAliases(f)) {
      out.push({ id: f.id, name: alias, kind: 'figure' });
    }
  }
  for (const o of (orte || [])) {
    if (o?.name) out.push({ id: o.id, name: o.name, kind: 'location' });
  }
  return out;
}
