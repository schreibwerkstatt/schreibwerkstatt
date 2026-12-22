'use strict';
// Inline-Ebene des Walkers: Text und Auszeichnung → Runs, Run-Hilfen (Trimmen,
// Bild-Platzhalter in Blöcke teilen) und die Einteilung «inline oder Block».

// Elemente, die einen eigenen Block bilden. `br` und `img` stehen hier, weil
// `_walkBlock` sie auch einzeln annimmt — im gemischten Inhalt laufen sie aber
// als Inline-Knoten (siehe `_isInlineNode`).
const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'div', 'img', 'hr', 'br', 'figure', 'table']);

// Bekannte Inline-Elemente. Ein Element, das hier nicht steht und Blöcke
// enthält (`<section>`, `<article>`), ist ein Container und wird als Block
// gewalkt — sonst liefen seine Absätze zu einem zusammen.
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'img', 'ins',
  'kbd', 'label', 'mark', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'span', 'strike', 'strong',
  'sub', 'sup', 'time', 'tt', 'u', 'var', 'wbr',
]);

// Elemente ohne druckbaren Text: ihr Inhalt ist CSS/Skript und landete sonst
// über den Text-Fallback als Absatz im Buch.
const SKIP_TAGS = new Set(['style', 'script', 'template', 'noscript']);

// Umbrechbarer Leerraum — wie linebreak.js#BREAKABLE_WS. Bewusst nicht `\s`:
// feste Leerzeichen (U+00A0, U+2007, U+202F, U+FEFF) setzt der Autor, damit
// «S. 12» nicht getrennt wird; sie überleben das Kollabieren.
const WS_RUN_RE = /[ \t\n\r\f\v\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+/g;

// Platzhalter-Run für ein Bild mitten im Inline-Inhalt (`<p><img></p>`,
// `<a><img></a>`). Nur wo der Aufrufer `allowBlocks` setzt; `_runsToBlocks`
// teilt die Runs daran in Absatz – Bild – Absatz.
const BLOCK_RUN = Symbol('block-run');

function _tagOf(node) {
  return node && node.nodeType === 1 && node.tagName ? node.tagName.toLowerCase() : '';
}

function _hasClass(el, cls) {
  const c = el.getAttribute && el.getAttribute('class');
  if (!c) return false;
  return c.split(/\s+/).includes(cls);
}

// `data-bid` eines Ankers, normalisiert wie in public/js/xrefs/xref-anchor.js.
// Kein Anker → null; der Aufrufer laesst das Feld dann weg.
function _anchorBid(el) {
  const raw = el && el.getAttribute ? String(el.getAttribute('data-bid') || '') : '';
  const bid = raw.trim().toLowerCase();
  return /^[0-9a-f]{8,32}$/.test(bid) ? bid : null;
}

/** Stil, den Element `node` (Tag `tag`) seinem Inhalt mitgibt — auf `style`
 *  aufgesetzt. Ein Ort für alle Inline-Auszeichnungen, damit der Inline-Pfad
 *  und der Block-Fallback (ein Inline-Element auf Block-Position) dieselben
 *  Flags vergeben. */
function _inlineStyle(tag, node, style) {
  let s = style;
  if (tag === 'strong' || tag === 'b')   s = { ...s, bold: true };
  if (tag === 'em' || tag === 'i')       s = { ...s, italic: true };
  if (tag === 'u' || tag === 'ins')      s = { ...s, underline: true };
  if (tag === 's' || tag === 'del' || tag === 'strike') s = { ...s, strike: true };
  // Tiefgestellt (H₂O): kleiner, unter die Grundlinie — Satz in linebreak.js.
  if (tag === 'sub')                     s = { ...s, sub: true };
  // Code im Fliesstext: Schriftrolle `code` (fällt ohne eigene Schrift auf die
  // Rolle des Absatzes zurück, fonts.js#_runFontKey).
  if (tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt') s = { ...s, code: true };
  // Hochgestellt: traegt die Notenziffer des Anmerkungsapparats (lib/endnotes.js).
  // Kein eigener Blocktyp — der Marker steht mitten im Satz und muss durch
  // Zeilenumbruch, Blocksatz und Silbentrennung wie jeder andere Run laufen.
  //
  // `data-fn` setzt nur der Fussnotenmodus; damit findet der Renderer vom Marker
  // aus die Note, deren Platz er am Seitenfuss reservieren muss. Ein `<sup>` ohne
  // das Attribut ist blosse Hochstellung aus dem Manuskript (`m<sup>2</sup>`) und
  // bekommt bewusst KEINE Noten-ID.
  if (tag === 'sup') {
    s = { ...s, sup: true };
    const fn = parseInt(node.getAttribute('data-fn'), 10);
    if (Number.isInteger(fn) && fn > 0) s = { ...s, noteId: fn };
  }
  if (tag === 'a') {
    const href = node.getAttribute('href');
    if (href) s = { ...s, underline: true, link: href };
  }
  return s;
}

// Sammelt Text-Runs der Kinder von `parent` rekursiv. <br> emittiert einen
// \n-Run. Verschachtelte Block-Elemente geben ihren Text ab (ohne Blockgrenze).
function _collectChildrenRuns(parent, ctx, out) {
  for (const child of parent.childNodes) _collectInline(child, ctx, out);
}

function _collectInline(node, ctx, out) {
  if (node.nodeType === 3) {
    let text = node.textContent || '';
    if (!ctx.preserveWhitespace) text = text.replace(WS_RUN_RE, ' ');
    if (text === '') return;
    out.push({ ...ctx.style, text });
    return;
  }
  if (node.nodeType !== 1) return;
  const tag = _tagOf(node);
  if (SKIP_TAGS.has(tag)) return;
  // Bild im Inline-Inhalt: als Platzhalter durchreichen, wo der Aufrufer
  // Blöcke annimmt — sonst bliebe vom Bild nichts (es hat keinen Text).
  if (tag === 'img') {
    const src = node.getAttribute('src');
    if (ctx.allowBlocks && src) out.push({ [BLOCK_RUN]: { kind: 'image', src, alt: node.getAttribute('alt') || '' }, text: '' });
    return;
  }
  if (tag === 'br') {
    out.push({ ...ctx.style, text: '\n' });
    return;
  }
  const nextStyle = _inlineStyle(tag, node, ctx.style);
  // Verschachteltes Block-Element innerhalb eines Paragraph/Heading? Inhalt
  // einsammeln statt skippen, sonst geht Text verloren.
  for (const child of node.childNodes) _collectInline(child, { ...ctx, style: nextStyle }, out);
}

/** Enthält `el` ein Block-Element (ausser br/img)? */
function _hasBlockDescendant(el) {
  for (const c of el.children || []) {
    const t = _tagOf(c);
    if (BLOCK_TAGS.has(t) && t !== 'br' && t !== 'img') return true;
    if (!INLINE_TAGS.has(t) && _hasBlockDescendant(c)) return true;
  }
  return false;
}

/** Läuft `node` im gemischten Inhalt als Text (Absatz-Runs) statt als Block?
 *  Textknoten, br, img und Inline-Elemente; ein unbekanntes Element nur, wenn
 *  es keine Blöcke enthält. */
function _isInlineNode(node) {
  if (node.nodeType === 3) return true;
  if (node.nodeType !== 1) return false;
  const tag = _tagOf(node);
  if (tag === 'br' || tag === 'img') return true;
  if (BLOCK_TAGS.has(tag)) return false;
  if (INLINE_TAGS.has(tag)) return true;
  return !_hasBlockDescendant(node);
}

function _trimRuns(runs) {
  // Leere Runs entfernen, gleichzeitig führende/abschließende Whitespace-Runs
  // trimmen.
  const trimmed = runs.filter(r => r.text !== '' && !r[BLOCK_RUN]);
  while (trimmed.length && /^\s*$/.test(trimmed[0].text)) trimmed.shift();
  while (trimmed.length && /^\s*$/.test(trimmed[trimmed.length - 1].text)) trimmed.pop();
  return trimmed;
}

// Inline-Runs mit Bild-Platzhaltern (BLOCK_RUN) → Blöcke in Dokumentreihenfolge:
// Text davor als Absatz, das Bild, Text danach als Absatz. Ohne Platzhalter
// ist es genau ein Absatz (bzw. nichts, wenn nur Leerraum).
function _runsToBlocks(runs, extra = null) {
  const out = [];
  let cur = [];
  let afterBlock = false;
  // Am Bild ist der Absatzrand: Leerzeichen dort («vor <img> nach») trimmen.
  const flush = (beforeBlock) => {
    let t = _trimRuns(cur);
    if (t.length && afterBlock) t[0] = { ...t[0], text: t[0].text.replace(/^ +/, '') };
    if (t.length && beforeBlock) t[t.length - 1] = { ...t[t.length - 1], text: t[t.length - 1].text.replace(/ +$/, '') };
    t = t.filter(r => r.text !== '');
    if (t.length) out.push({ kind: 'paragraph', runs: t, ...(extra || {}) });
    cur = [];
  };
  for (const r of runs) {
    if (r[BLOCK_RUN]) { flush(true); out.push(r[BLOCK_RUN]); afterBlock = true; continue; }
    cur.push(r);
  }
  flush(false);
  return out;
}

// Verszeile: wie _trimRuns, dazu Rand-Leerzeichen INNERHALB des ersten/letzten
// Runs („Apfel <br>"). Am Zeilenrand sind sie bedeutungslos, im Markdown aber
// schädlich — `*Apfel *` ist keine Kursive, der Stern schliesst nach Leerraum nicht.
function _trimVerse(runs) {
  const t = _trimRuns(runs);
  if (!t.length) return t;
  t[0] = { ...t[0], text: t[0].text.replace(/^\s+/, '') };
  const last = t.length - 1;
  t[last] = { ...t[last], text: t[last].text.replace(/\s+$/, '') };
  return t.filter(r => r.text !== '');
}

/** Runs an harten Umbrüchen in Zeilen teilen: ein `\n`-Run (aus `<br>`) und —
 *  mit `splitText` — ein Zeilenumbruch IM Text (Quelltext eines Codeblocks,
 *  loser Text im Gedicht). */
function _splitLines(runs, splitText = false) {
  const lines = [[]];
  for (const r of runs) {
    if (r.text === '\n') { lines.push([]); continue; }
    if (!splitText || r.text.indexOf('\n') < 0) { lines[lines.length - 1].push(r); continue; }
    r.text.split('\n').forEach((piece, i) => {
      if (i > 0) lines.push([]);
      if (piece !== '') lines[lines.length - 1].push({ ...r, text: piece });
    });
  }
  return lines;
}

module.exports = {
  BLOCK_TAGS, INLINE_TAGS, SKIP_TAGS, WS_RUN_RE, BLOCK_RUN,
  _tagOf, _hasClass, _anchorBid, _inlineStyle, _collectChildrenRuns, _collectInline,
  _isInlineNode, _trimRuns, _runsToBlocks, _trimVerse, _splitLines,
};
