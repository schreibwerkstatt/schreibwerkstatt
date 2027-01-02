// Geteilter Find-Kern der beiden Editoren mit Text-Suche: Notebook-Editor
// (editor/find.js — ein contenteditable-Root) und Bucheditor
// (cards/book-editor/find.js — N Block-Roots über den ganzen Manuskript-Stream).
// Focus-Editor hat keine Suche.
//
// Enthält ausschliesslich DOM-Mathematik + die Highlight-Registrierung; kein
// Alpine-State, kein `this`. Die Aggregation über mehrere Roots und das
// Ersetzen bleiben beim Konsumenten — der Kern kennt genau einen Root.
//
// Wortgrenze (`wholeWord`): dieselbe Semantik wie die Wortauswahl der Editoren
// (editor/utils.js#isWordChar — Buchstaben/Ziffern inkl. Bindestrich und
// Apostroph) plus `_`. Bewusst EINE Regel für beide Editoren: dasselbe Buch
// wird in beiden gelesen, «Haus» darf in «Haus-Tür» nicht je nach Editor mal
// Ganzwort-Treffer sein und mal nicht.

import { isWordChar } from '../utils.js';
import { highlightRegistry, registerHighlight } from './highlights.js';
import { isImeComposing } from '../../utils/keys.js';
import { scrollMotion } from '../../utils/glide.js';
import { nameFinder } from '../../shared/text-search/words.js';

const isFindWordChar = (ch) => !!ch && (isWordChar(ch) || ch === '_');

// Flache Liste aller Text-Nodes unterhalb von `root`.
export function collectTextNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  return nodes;
}

// Match-Positionen im konkatenierten Text auf (Text-Node, Offset)-Tupel
// zurückmappen. Ein Match darf über mehrere Text-Nodes desselben Absatzes laufen;
// `starts` hat Lücken an den Absatzgrenzen (siehe textRuns).
function mapOffset(nodes, starts, globalStart, length) {
  const globalEnd = globalStart + length;
  let startNode = null, startOffset = 0, endNode = null, endOffset = 0;
  for (let i = 0; i < nodes.length; i++) {
    const s = starts[i];
    const e = s + nodes[i].nodeValue.length;
    if (startNode == null && globalStart >= s && globalStart <= e) {
      startNode = nodes[i];
      startOffset = globalStart - s;
    }
    if (globalEnd >= s && globalEnd <= e) {
      endNode = nodes[i];
      endOffset = globalEnd - s;
      break;
    }
  }
  return { startNode, startOffset, endNode, endOffset };
}

// Elemente, die einen Text NICHT unterbrechen. Alles andere (Absatz, Überschrift,
// Listenpunkt, Zelle, Gedichtzeile, `<br>`, Bild …) ist eine Grenze. Bewusst
// eine Inline-Liste statt einer Blockliste: ein unbekanntes Element trennt —
// lieber einen Treffer über eine exotische Grenze verpassen, als beim Ersetzen
// zwei Absätze zu verschmelzen.
const INLINE_TAGS = new Set([
  'A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS',
  'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP',
  'TIME', 'U', 'VAR',
]);

const isInlineEl = (el) => INLINE_TAGS.has(el.tagName?.toUpperCase());

// Nächster nicht-inline Vorfahr innerhalb von `root` (bzw. `root` selbst).
function boundaryOf(node, root) {
  let cur = node.parentNode;
  while (cur && cur !== root && isInlineEl(cur)) cur = cur.parentNode;
  return cur || root;
}

// Text-Nodes samt konkateniertem Text. Zwischen zwei Nodes, die eine Grenze
// trennt, steht ein `\n` im Gesamttext (ohne Node dahinter): ein Treffer läuft
// so nie über eine Absatzgrenze, und für die Ganzwort-Regel ist das Absatzende
// ein Wortende. Ohne Trenner wäre «…das Haus</h2><p>Der…» der Text «HausDer».
function textRuns(root) {
  const nodes = [];
  const starts = [];
  let full = '';
  let pendingBreak = false;
  let prevBoundary = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
  let n;
  while ((n = walker.nextNode())) {
    if (n.nodeType === 1) {
      if (!isInlineEl(n)) pendingBreak = true;
      continue;
    }
    const boundary = boundaryOf(n, root);
    if (nodes.length && (pendingBreak || boundary !== prevBoundary)) full += '\n';
    pendingBreak = false;
    prevBoundary = boundary;
    nodes.push(n);
    starts.push(full.length);
    full += n.nodeValue;
  }
  return { nodes, starts, full };
}

// Alle Treffer von `term` unterhalb von `root`, in Dokumentreihenfolge.
// Liefert `[{ startNode, startOffset, endNode, endOffset }]` — leeres Array
// bei leerem Term oder fehlendem Root. Treffer bleiben innerhalb eines Absatzes
// (siehe textRuns).
//
// `nameForms` (nur Bucheditor, Ersetzen beim Umbenennen einer Figur): Ganzwort
// plus Genitiv-/Possessivendung («Annas», «Anna’s», «Hans’»). Der Treffer deckt
// die Endung mit ab und trägt sie als `suffix` — das Ersetzen bildet daraus die
// Form des neuen Namens (nameFormReplacement). Dieselbe Endung wie der
// Erwähnungs-Index auf dem Server (lib/figure-name-patterns.js#NAME_AFTER); ß und ss
// gelten wie dort als gleich, `name` trägt die Schreibung im Text.
// `withContext`: jeder Treffer trägt `before`/`text`/`after` aus seinem Absatz
// (für die Vorschau vor dem Ersetzen).
export function collectMatches(root, term, { caseSensitive = false, wholeWord = false, nameForms = false, withContext = false } = {}) {
  if (!root || !term) return [];
  const { nodes, starts, full } = textRuns(root);
  const hay = caseSensitive ? full : full.toLowerCase();
  const needle = caseSensitive ? term : term.toLowerCase();

  const findName = nameForms ? nameFinder(needle) : null;

  const matches = [];
  let from = 0;
  while (from < hay.length) {
    const hit = findName ? findName(hay, from) : { idx: hay.indexOf(needle, from), len: needle.length };
    if (!hit || hit.idx === -1) break;
    const { idx } = hit;
    let { len } = hit;
    let suffix = '';
    if (nameForms) {
      const end = idx + len;
      suffix = full.slice(end).match(NAME_SUFFIX_RE)?.[0] || '';
      // Endung nur, wenn das Wort danach endet; sonst die nackte Form prüfen.
      if (suffix && isFindWordChar(full[end + suffix.length] || '')) suffix = '';
      // Apostroph allein ist nur hinter s/ß/x/z ein Genitiv («Hans’»); sonst
      // schliesst er ein Zitat («‘Komm, Anna’») und gehört nicht zum Namen.
      if (APOSTROPHE_RE.test(suffix) && !/[sßxz]$/i.test(full.slice(idx, end))) suffix = '';
      len += suffix.length;
    }
    if (wholeWord || nameForms) {
      const before = idx > 0 ? hay[idx - 1] : '';
      const after = hay[idx + len] || '';
      // Mit Namensformen begrenzt ein gerades Hochkomma das Wort wie ein
      // Anführungszeichen ('Anna'); als Endung hat es die Suffix-Regel schon.
      const bound = (ch) => isFindWordChar(ch) && !(nameForms && ch === "'");
      if (bound(before) || bound(after)) { from = idx + 1; continue; }
    }
    const m = mapOffset(nodes, starts, idx, len);
    if (nameForms) { m.suffix = suffix; m.name = full.slice(idx, idx + hit.len); }
    if (withContext) Object.assign(m, contextAt(full, idx, len));
    matches.push(m);
    from = idx + Math.max(1, len);
  }
  return matches;
}

// Genitiv-/Possessivendung hinter einem Namen: s, 's/’s, ' bzw. ’ allein.
const NAME_SUFFIX_RE = /^(?:s|['’]s?)/;
const APOSTROPHE_RE = /^['’]$/;

// Umfeld eines Treffers im Gesamttext: bis zur Absatzgrenze (`\n`), höchstens
// CONTEXT_CHARS je Seite, an einer Wortgrenze gekappt.
const CONTEXT_CHARS = 60;
function contextAt(full, idx, len) {
  const paraStart = full.lastIndexOf('\n', idx - 1) + 1;
  let paraEnd = full.indexOf('\n', idx + len);
  if (paraEnd === -1) paraEnd = full.length;
  let a = Math.max(paraStart, idx - CONTEXT_CHARS);
  let b = Math.min(paraEnd, idx + len + CONTEXT_CHARS);
  if (a > paraStart) { const sp = full.indexOf(' ', a); if (sp !== -1 && sp < idx) a = sp + 1; }
  if (b < paraEnd) { const sp = full.lastIndexOf(' ', b); if (sp > idx + len) b = sp; }
  return {
    before: (a > paraStart ? '…' : '') + full.slice(a, idx),
    text: full.slice(idx, idx + len),
    after: full.slice(idx + len, b) + (b < paraEnd ? '…' : ''),
  };
}

// Ersatz für einen Namensform-Treffer: neuer Name in der Form des alten.
// Possessiv mit 's bleibt 's («Anna's» → «Lena's»). Der deutsche Genitiv folgt
// dem NEUEN Namen: auf s/ß/x/z endend mit Apostroph («Hans’»), sonst mit s
// («Lenas») — egal, wie der alte Name ihn bildete. Der Apostroph des Originals
// bleibt (gerade oder typografisch), ohne Vorbild typografisch.
export function nameFormReplacement(suffix, replacement) {
  if (!suffix) return replacement;
  if (/^['’]s$/.test(suffix)) return replacement + suffix;
  if (/[sßxz]$/i.test(replacement)) return replacement + (/^['’]$/.test(suffix) ? suffix : '’');
  return replacement + 's';
}

// Range aus einem Match. Wirft, wenn sich das DOM zwischenzeitlich geändert
// hat — Aufrufer fangen das und rechnen im nächsten Tick neu.
export function rangeOf(m) {
  const r = document.createRange();
  r.setStart(m.startNode, m.startOffset);
  r.setEnd(m.endNode, m.endOffset);
  return r;
}

// Gilt ein gemerkter Treffer noch? Nach der Suche getippter Text verschiebt die
// Offsets, und `rangeOf` zeigte dann auf anderen Text — Ersetzen träfe die
// falsche Stelle. Geteilt von Notebook-Finder (editor/find.js) und Bucheditor
// (cards/book-editor/find.js).
export function matchStillValid(m, term, caseSensitive) {
  if (!m?.startNode?.isConnected || !m?.endNode?.isConnected) return false;
  try {
    const text = rangeOf(m).toString();
    // Namensform-Treffer decken die Endung mit ab (collectMatches#nameForms).
    const want = (m.name ?? String(term)) + (m.suffix || '');
    return caseSensitive ? text === want : text.toLowerCase() === want.toLowerCase();
  } catch {
    return false;
  }
}

// Nächster vertikal scrollbarer Vorfahre; null = das Fenster scrollt.
function scrollContainerOf(node) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  while (el && el !== document.body && el !== document.documentElement) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
    el = el.parentElement;
  }
  return null;
}

// Weg, um den Treffer in die Mitte seines Scroll-Containers zu bringen; 0, wenn
// er schon im Band [Rand, Höhe − Rand] liegt oder keine Lage hat. Rand =
// max(minMargin, Höhe × marginRatio). Bewusst die Range, nicht ihr Absatz:
// `scrollIntoView` auf einem Absatz, der fast so hoch ist wie der sichtbare
// Bereich oder höher, zentriert dessen Mitte — ein Treffer in der ersten Zeile
// landet dann über der Oberkante.
export function revealDelta(range, { minMargin = 120, marginRatio = 0.25 } = {}) {
  const rect = range.getBoundingClientRect();
  if (!rect || (rect.top === 0 && rect.bottom === 0 && rect.width === 0)) return 0;
  const scroller = scrollContainerOf(range.startContainer);
  const box = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const h = box.bottom - box.top;
  const margin = Math.min(h / 2 - rect.height / 2, Math.max(minMargin, h * marginRatio));
  if (rect.top >= box.top + margin && rect.bottom <= box.bottom - margin) return 0;
  return (rect.top + rect.bottom) / 2 - (box.top + box.bottom) / 2;
}

// Scrollt um diesen Weg. Geteilt von Notebook-Finder (editor/find.js; dort
// scrollt das contenteditable selbst) und Bucheditor (cards/book-editor/jump.js;
// dort das Fenster, im Vollbild die Karte).
export function revealRange(range, { behavior = scrollMotion(), ...band } = {}) {
  const top = revealDelta(range, band);
  if (top) (scrollContainerOf(range.startContainer) || window).scrollBy({ top, behavior });
}

// Index des ersten Treffers in `matches[from..to)`, der an oder hinter
// `range` beginnt; -1, wenn keiner. Damit geht es nach einem Ersetzen beim
// nächsten Treffer hinter der Ersetzung weiter — nicht am Anfang, und nicht im
// eingefügten Text, falls er den Suchbegriff selbst enthält. Geteilt von
// Notebook-Finder (editor/find.js) und Bucheditor (cards/book-editor/find.js).
export function firstMatchFrom(matches, range, from = 0, to = matches.length) {
  for (let k = from; k < to; k++) {
    try {
      if (rangeOf(matches[k]).compareBoundaryPoints(Range.START_TO_START, range) >= 0) return k;
    } catch { return k; }
  }
  return -1;
}

// Registriert das Highlight-Paar (alle Treffer / aktueller Treffer) unter zwei
// CSS-Namen und kapselt das Neuzeichnen. Bewusst eine Factory statt Modul-
// Singletons: sonst braucht jeder Konsument seine eigene `_hlAll/_hlCurrent`-
// Kopie und die Namen driften von der Zeichen-Logik weg.
//
// Die Highlights gehören zum Dokument, nicht zum DOM-Baum — sie landen also
// nie im gespeicherten Seiten-HTML. Ohne CSS-Custom-Highlight-API im Browser
// sind `paint`/`clear` No-ops; die Navigation bleibt funktional.
export function createHighlightPair(allName, currentName) {
  let hlAll = null, hlCurrent = null;

  const ensure = () => {
    if (!highlightRegistry()) return false;
    if (!hlAll) hlAll = registerHighlight(allName);
    if (!hlCurrent) hlCurrent = registerHighlight(currentName);
    return true;
  };

  const clear = () => {
    if (hlAll) hlAll.clear();
    if (hlCurrent) hlCurrent.clear();
  };

  // Zeichnet die Trefferliste neu; `currentIndex` bekommt das Current-Highlight.
  const paint = (matches, currentIndex) => {
    if (!ensure()) return;
    clear();
    if (!matches?.length) return;
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      if (!m.startNode || !m.endNode) continue;
      try {
        const r = rangeOf(m);
        if (i === currentIndex) hlCurrent.add(r);
        else hlAll.add(r);
      } catch { /* Match ungültig (DOM-Mutation) – überspringen */ }
    }
  };

  return { paint, clear };
}

// Tastatur der Suchleiste, eine Regel für beide Finder: Esc schliesst, Enter
// springt zum nächsten, Umschalt+Enter zum vorigen Treffer. Während einer
// IME-Komposition bestätigt Enter die Zeichenwahl — dann weder springen noch
// `preventDefault` (das verschluckte die Übernahme).
export function handleFindBarKeydown(event, { next, prev, close }) {
  if (event.key === 'Escape') { event.preventDefault(); close(); return; }
  if (event.key !== 'Enter' || isImeComposing(event)) return;
  event.preventDefault();
  if (event.shiftKey) prev();
  else next();
}

// Ersetzen-Feld: Enter ersetzt den aktuellen Treffer, Cmd/Ctrl+Enter alle.
// IME-Komposition wie oben.
export function handleReplaceKeydown(event, { replace, replaceAll }) {
  if (event.key !== 'Enter' || isImeComposing(event)) return;
  event.preventDefault();
  if (event.metaKey || event.ctrlKey) replaceAll();
  else replace();
}
