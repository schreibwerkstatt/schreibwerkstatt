// Gemeinsame Re-Anchor-Logik für Share-Kommentare (Reader-View + Owner-Vorschau).
// Eine verankerte Anmerkung haftet an einem Block via dessen data-bid +
// markiertem Quote-Text. Der Inhalt ist live (Autor editiert weiter), darum ist
// der Quote der Robustheits-Anker: Block per data-bid finden, Quote darin suchen
// (Offsets nur als Hinweis). Findet sich der Quote nicht, gibt locateRange null
// (Aufrufer markiert den Thread als „Stelle geändert").
//
// SSoT — konsumiert vom Share-Reader (share-reader.js, composer.js, layout.js,
// thread-render.js) und den zwei SPA-Leisten (editor/comment-rail-core.js,
// comment-rail-layout.js, comments-rail.js, book-editor-comments.js).

// Zeichen-Offset eines (Container, Offset)-Punkts relativ zum Block-Textanfang
// (in textContent-Zählung). Über eine Range Blockanfang → Punkt: die zählt
// genau die Textknoten davor, egal ob der Punkt in einem Textknoten, im Block
// selbst oder in einem Inline-Element darin liegt (<em>, <a>, Sprechblase) —
// Letzteres liefert Firefox bei Tastatur-Auswahl und um Bilder/<br> herum.
// Konsument: Composer des Share-Readers (share-reader/composer.js).

import { scrollMotion } from './utils/glide.js';
export function charOffset(block, container, offset) {
  if (container !== block && !block.contains(container)) return textOffsetOf(block, container) + offset;
  const r = document.createRange();
  r.setStart(block, 0);
  r.setEnd(container, offset);
  return r.toString().length;
}

export function textOffsetOf(block, node) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
  let total = 0, n;
  while ((n = walker.nextNode())) {
    if (n === node) return total;
    total += n.nodeValue.length;
  }
  return total;
}

export function rangeFromOffsets(block, start, end) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
  const range = document.createRange();
  let total = 0, n, didStart = false, didEnd = false;
  while ((n = walker.nextNode())) {
    const len = n.nodeValue.length;
    if (!didStart && start <= total + len) { range.setStart(n, start - total); didStart = true; }
    if (!didEnd && end <= total + len) { range.setEnd(n, end - total); didEnd = true; break; }
    total += len;
  }
  return (didStart && didEnd) ? range : null;
}

// Status der gespeicherten Anmerkung gegen den aktuellen (live editierten) Text:
//   'match'   — Block da, Quote unverändert an den gespeicherten Offsets.
//   'moved'   — Block da, Quote wörtlich vorhanden, nur verschoben.
//   'changed' — Block da, Quote nicht mehr auffindbar → Text wurde geändert.
//               currentText = aktueller Block-Text um die alten Offsets (gekappt).
//   'gone'    — kein Block mit dieser data-bid in rootEl (gelöscht / andere Seite).
// Für 'changed' kann der Aufrufer Quote (damals) vs. currentText (jetzt) als
// Inline-Diff zeigen. anchor_quote ist serverseitig gekappt (Kommentar 600,
// Änderungsvorschlag 4000 Zeichen) → der Diff ist quote-scoped, nicht ganzer Block.
export function resolveCurrentQuote(rootEl, anchor) {
  if (!rootEl || !anchor || !anchor.bid) return { status: 'gone', currentText: '' };
  let block;
  try { block = rootEl.querySelector(`[data-bid="${CSS.escape(anchor.bid)}"]`); } catch { block = null; }
  if (!block) return { status: 'gone', currentText: '' };
  const txt = block.textContent || '';
  const q = anchor.quote || '';
  const s = anchor.start, e = anchor.end;
  if (q && Number.isInteger(s) && Number.isInteger(e) && txt.slice(s, e) === q) {
    return { status: 'match', currentText: q };
  }
  if (q && txt.indexOf(q) >= 0) return { status: 'moved', currentText: q };
  let currentText = txt;
  if (Number.isInteger(s) && Number.isInteger(e) && e > s) {
    const pad = Math.max(8, Math.round((e - s) * 0.5));
    currentText = txt.slice(Math.max(0, s - pad), Math.min(txt.length, e + pad));
  }
  return { status: 'changed', currentText };
}

// Vorkommen von `q` in `txt`, das `hint` (alter Start-Offset) am nächsten
// liegt; -1, wenn `q` fehlt. Kommt eine Stelle mehrfach vor (Wiederholung,
// kurzes Zitat), gehört der Kommentar zu der, die seiner Position entspricht —
// nicht zur ersten im Block. Ohne Hinweis: erstes Vorkommen. Pure.
export function nearestIndexOf(txt, q, hint) {
  if (!q) return -1;
  let best = txt.indexOf(q);
  if (best < 0 || !Number.isInteger(hint)) return best;
  let bestDist = Math.abs(best - hint);
  for (let i = txt.indexOf(q, best + 1); i >= 0; i = txt.indexOf(q, i + 1)) {
    const d = Math.abs(i - hint);
    if (d < bestDist) { best = i; bestDist = d; }
    else if (i > hint) break; // weiter rechts wird es nur ferner
  }
  return best;
}

// Live-Range einer gespeicherten Anmerkung in `rootEl` finden (re-anchor by quote).
export function locateRange(rootEl, anchor) {
  if (!rootEl || !anchor || !anchor.bid) return null;
  let block;
  try { block = rootEl.querySelector(`[data-bid="${CSS.escape(anchor.bid)}"]`); } catch { block = null; }
  if (!block) return null;
  const txt = block.textContent;
  let s = anchor.start, e = anchor.end;
  const q = anchor.quote || '';
  if (!(Number.isInteger(s) && Number.isInteger(e) && txt.slice(s, e) === q)) {
    if (!q) return null;
    const idx = nearestIndexOf(txt, q, s);
    if (idx < 0) return null;
    s = idx; e = idx + q.length;
  }
  return rangeFromOffsets(block, s, e);
}

// Längster gemeinsamer Teilstring (zusammenhängend) von a und b. Liefert Länge +
// Startposition in beiden. Space-optimiertes DP (zwei Zeilen). O(|a|·|b|) — die
// Aufrufer begrenzen |b| auf ein Fenster um die alten Offsets. Bei gleich
// langen Treffern gewinnt der, dessen auf a-Start zurückgerechnete Lage in b
// (bPos − aPos) `prefer` am nächsten liegt — sonst der erste.
function longestCommonSubstr(a, b, prefer = null) {
  const n = a.length, m = b.length;
  if (!n || !m) return { len: 0, aPos: 0, bPos: 0 };
  let prev = new Int32Array(m + 1);
  let curr = new Int32Array(m + 1);
  let best = 0, aEnd = 0, bEnd = 0;
  const off = (i, j) => Math.abs((j - i) - prefer); // (bPos − aPos) − prefer
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
        if (curr[j] > best
          || (prefer != null && curr[j] === best && off(i, j) < off(aEnd, bEnd))) {
          best = curr[j]; aEnd = i; bEnd = j;
        }
      } else {
        curr[j] = 0;
      }
    }
    const tmp = prev; prev = curr; curr = tmp; curr.fill(0);
  }
  return { len: best, aPos: aEnd - best, bPos: bEnd - best };
}

// Fuzzy-Anker: der Block (data-bid) existiert noch, aber der Quote ist nicht mehr
// wörtlich da (resolveCurrentQuote → 'changed'). Statt gar nichts zu markieren,
// den längsten überlebenden Quote-Fragment im Block finden und die Spanne um die
// ursprüngliche Quote-Länge nach links/rechts strecken → ungefährer Span. Die
// Suche ist auf ein Fenster um die alten Offsets begrenzt (begrenzt das DP +
// verhindert Treffer an einer zufällig gleichen Stelle weit weg). Gibt
// `{ range, approx: true }` oder null (zu wenig überlebt → Aufrufer markiert stale).
export function locateApprox(rootEl, anchor) {
  if (!rootEl || !anchor || !anchor.bid) return null;
  let block;
  try { block = rootEl.querySelector(`[data-bid="${CSS.escape(anchor.bid)}"]`); } catch { block = null; }
  if (!block) return null;
  const span = approxSpan(block.textContent || '', anchor);
  if (!span) return null;
  const range = rangeFromOffsets(block, span.start, span.end);
  return range ? { range, approx: true } : null;
}

// Ungefähre Spanne { start, end } des geänderten Quotes in `txt` oder null, je
// Anker + Blocktext gemerkt: das DP kostet bei einem 4000-Zeichen-Zitat Hunderte
// Millisekunden, und jede Oberfläche fragt bei jedem Render dieselben Stellen neu
// an. Ein Eintrag gilt nur für genau den Text, mit dem er entstand.
const SPAN_CACHE_MAX = 400;
const _spanCache = new Map(); // Anker → { txt, span }
export function approxSpan(txt, anchor) {
  const key = JSON.stringify([anchor?.bid || '', anchor?.start ?? null, anchor?.end ?? null, anchor?.quote || '']);
  const hit = _spanCache.get(key);
  if (hit && hit.txt === txt) return hit.span;
  const span = computeApproxSpan(txt, anchor);
  _spanCache.delete(key);
  _spanCache.set(key, { txt, span });
  if (_spanCache.size > SPAN_CACHE_MAX) _spanCache.delete(_spanCache.keys().next().value);
  return span;
}

// Offset-Kern von locateApprox, pure (Text statt DOM).
function computeApproxSpan(txt, anchor) {
  const q = anchor?.quote || '';
  if (!q || !txt) return null;

  const s = Number.isInteger(anchor.start) ? anchor.start : 0;
  const e = Number.isInteger(anchor.end) ? anchor.end : txt.length;
  const pad = Math.max(q.length, 40);
  const winStart = Math.max(0, Math.min(s, e) - pad);
  const winEnd = Math.min(txt.length, Math.max(s, e) + pad);
  const win = txt.slice(winStart, winEnd);

  // Kommt der überlebende Kern mehrfach vor, den an der alten Position nehmen.
  const lcs = longestCommonSubstr(q, win, Number.isInteger(anchor.start) ? s - winStart : null);
  // Zu wenig zusammenhängender Text überlebt → kein verlässlicher Span.
  if (lcs.len < Math.max(4, Math.round(q.length * 0.25))) return null;

  // Überlebender Kern in txt; um den ursprünglich davor/danach stehenden
  // Quote-Anteil strecken (1:1-Annahme), auf Fenster + Block clampen.
  const coreStart = winStart + lcs.bPos;
  const coreEnd = coreStart + lcs.len;
  let start = Math.max(winStart, coreStart - lcs.aPos);
  let end = Math.min(winEnd, coreEnd + (q.length - (lcs.aPos + lcs.len)));
  start = Math.max(0, start);
  end = Math.min(txt.length, end);
  if (end <= start) return null;
  return { start, end };
}

// Ausschnitt des aktuellen Block-Texts, der dem geänderten Quote entspricht —
// Gegenstück für den „Stelle geändert"-Diff (damals → jetzt). Ohne Fenster
// verglich der Diff ein kurzes Zitat mit dem ganzen Absatz und bestand fast nur
// aus Einfügungen. Erst die ungefähre Spanne (approxSpan), sonst ein Fenster
// um die alten Offsets in Quote-Länge; beides auf Wortgrenzen erweitert. Am
// Rand abgeschnittener Text bekommt „…". Pure — unit-testbar ohne DOM.
export function quoteWindow(txt, anchor) {
  const text = String(txt || '');
  const q = anchor?.quote || '';
  if (!text) return '';
  if (!q || text.length <= q.length + 40) return text;
  let span = approxSpan(text, anchor);
  if (!span) {
    const s = Number.isInteger(anchor.start) ? Math.min(anchor.start, text.length) : 0;
    span = { start: s, end: Math.min(text.length, s + q.length) };
  }
  let { start, end } = span;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  while (end < text.length && !/\s/.test(text[end])) end++;
  const slice = text.slice(start, end).trim();
  return (start > 0 ? '… ' : '') + slice + (end < text.length ? ' …' : '');
}

// Anker-Objekt aus einer Kommentar-Zeile der API (`anchor_*`-Spalten).
export function anchorFromRow(row) {
  return { bid: row.anchor_bid, quote: row.anchor_quote, start: row.anchor_start, end: row.anchor_end };
}

// Anker-Y einer Kommentar-Karte relativ zur Layer-Oberkante (`layerTop`,
// viewport-px). Erst über die lokalisierte Range (Quote im Block gefunden);
// sonst — „Stelle geändert", Quote weg, Block noch da — über die Block-
// Oberkante; beides weg (Block gelöscht) → null. `skipRange`: Stelle ist
// bekanntermassen geändert, gleich die Block-Oberkante nehmen.
// Geteilt von Share-Reader-Leiste und beiden SPA-Leisten.
export function anchorYOf(rootEl, anchor, layerTop, { skipRange = false } = {}) {
  if (!anchor) return null;
  if (!skipRange) {
    const range = locateRange(rootEl, anchor);
    if (range) { const r = range.getBoundingClientRect(); if (r.height || r.width) return r.top - layerTop; }
  }
  if (anchor.bid) {
    let blk = null;
    try { blk = rootEl.querySelector(`[data-bid="${CSS.escape(String(anchor.bid))}"]`); } catch {}
    if (blk) return blk.getBoundingClientRect().top - layerTop;
  }
  return null;
}

// Fenster weich so scrollen, dass `range` `offset` px unter der Oberkante steht
// (Platz für Kopfleiste). Ohne messbare Höhe (Range kollabiert/abgehängt) nichts.
// Geteilt von Share-Reader (offset 120: schmale Leser-Kopfzeile) und den zwei
// SPA-Leisten (140: App-Kopf + Karten-Kopf).
// `scrollTo(aim)` ersetzt die Bewegung, `aim()` liefert das Ziel (Reader: utils/glide.js).
export function scrollWindowToRange(range, offset, scrollTo = (aim) => window.scrollTo({ top: aim(), behavior: scrollMotion() })) {
  const r = range?.getBoundingClientRect?.();
  if (!r || !r.height) return;
  scrollTo(() => window.scrollY + range.getBoundingClientRect().top - offset);
}
