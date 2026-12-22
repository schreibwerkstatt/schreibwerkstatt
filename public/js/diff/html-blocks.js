// Block-HTML → Lesetext für Diff-Ansichten. Eine Extraktion für alle:
// Abschnitts-Historie, Fassungen und Kommentar-Leisten (page-revision-diff.js,
// je Blattblock ein Diff-Eintrag) und Konflikt-Auflösung (conflict-diff.js,
// ein Block als Klartext mit Zeilenumbrüchen).
//
// Pure — Browser-Pfad über DOMParser (dekodiert jede Entity, kennt Nesting),
// Node-Pfad über Regex, damit die Tests ohne DOM laufen.
// Nur Anzeige: übernommen/gespeichert wird immer das rohe HTML.

import { decodeEntities, htmlToPlainText } from '../html-text.js';

// Blöcke: jedes Element aus BLOCK_TAGS mit seinem **eigenen** Text. Container
// (`blockquote > p`, `li > p`, `li > ul > li`, `td > p`) liefern den Text ihrer
// Kind-Blöcke über die Kinder — sonst stünde derselbe Text doppelt im Diff,
// einmal davon ohne Trennzeichen zusammengeklebt (`textContent` eines
// Containers). Was der Container selbst trägt (der Listenpunkt vor seiner
// Unterliste, Text direkt im Zitat), ist ein eigener Block an seiner Stelle;
// ohne ihn fiele eine Änderung dort aus dem Diff.
// `td`/`th`/`caption`/`figcaption`/`dt`/`dd`: Tabellen- und Bildtexte zählen
// wie Absätze (docs/tabellen.md — Zellinhalt ist Text).
const BLOCK_TAGS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre',
  'td', 'th', 'caption', 'figcaption', 'dt', 'dd'];
const BLOCK_SET = new Set(BLOCK_TAGS);
const BLOCK_SEL = BLOCK_TAGS.join(',');
const VOID_TAGS = new Set(['br', 'img', 'hr', 'input', 'wbr', 'col', 'source']);
// Regex-Pfad: Tag- und Text-Token in Dokument-Reihenfolge.
const TOKEN_RE = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;
const ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const IMG_RE = /<img\b[^>]*>/i;
const SKIP_RE = /<(script|style)\b[\s\S]*?<\/\1>/gi;

function _imgName(alt, src) {
  if (alt && alt.trim()) return alt.trim();
  const s = String(src || '');
  if (!s || s.startsWith('data:')) return '';
  const last = s.split(/[?#]/)[0].split('/').filter(Boolean).pop() || '';
  try { return decodeURIComponent(last); } catch { return last; }
}

function _attr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : '';
}

// `<br>` trennt Zeilen: mit `breaks` als Zeilenumbruch, sonst als Leerzeichen —
// nie als nichts, sonst klebten «Zeile eins<br>Zeile zwei» zusammen.
function _squash(s, breaks) {
  if (!breaks) return s.replace(/\s+/g, ' ').trim();
  return s.replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
}

// Kind, dessen Text ein eigener Block liefert: selbst ein Block oder ein
// Wrapper mit Blöcken darin (die Unterliste im Listenpunkt).
function _isBlockChild(n) {
  return BLOCK_SET.has(n.tagName.toLowerCase()) || !!n.querySelector(BLOCK_SEL);
}

// Text eines Elements; `own`: ohne den Text seiner Kind-Blöcke.
function _domText(el, breaks, own = false) {
  let s = '';
  for (const n of el.childNodes) {
    if (n.nodeType === 3) s += n.nodeValue;
    else if (n.nodeType === 1) {
      const tag = n.tagName.toLowerCase();
      if (tag === 'br') s += breaks ? '\n' : ' ';
      else if (tag === 'script' || tag === 'style') continue;
      else if (own && _isBlockChild(n)) s += ' ';
      else s += _domText(n, breaks);
    }
  }
  return s;
}

// Inline-Markup fällt ohne Ersatz-Leerzeichen weg (`<b>ging</b>.` bleibt `ging.`).
function _regexText(inner, breaks) {
  return _squash(decodeEntities(String(inner)
    .replace(SKIP_RE, '')
    .replace(/<br\s*\/?>/gi, breaks ? '\n' : ' ')
    .replace(/<[^>]*>/g, '')), breaks);
}

// ── Markup-Signatur (opts.markup) ───────────────────────────────────────────
// Kanonische Form des Block-Markups, damit der Revisions-Viewer eine reine
// Formatierungs-Änderung (Überschriften-Ebene, Fett, Link-Ziel, Todo-Haken,
// Bild) als solche zeigen kann. Gleich sind Blöcke, die sich nur in Block-IDs
// (`data-bid`), Attribut-/Klassen-Reihenfolge, NBSP und Whitespace
// unterscheiden — dieselbe Toleranz wie der Server-Dedup
// (db/page-revisions.js#canonicalHtml), sonst meldete der Viewer Unterschiede,
// für die es gar keine eigene Revision gäbe.
function _canonOpen(name, attrs) {
  const out = [];
  for (const [rawKey, rawVal] of attrs) {
    const key = rawKey.toLowerCase();
    if (key === 'data-bid') continue;
    let val = rawVal;
    if (key === 'class' && val != null) {
      val = val.split(/\s+/).filter(Boolean).sort().join(' ');
      if (!val) continue;
    }
    out.push(val == null ? key : `${key}="${String(val).replace(/"/g, '&quot;')}"`);
  }
  out.sort();
  return `<${name}${out.length ? ' ' + out.join(' ') : ''}>`;
}

function _regexAttrs(str) {
  const out = [];
  for (const a of String(str || '').matchAll(ATTR_RE)) out.push([a[1], a[2] ?? a[3] ?? a[4] ?? null]);
  return out;
}

function _normMarkup(s) {
  return s.replace(/&nbsp;|&#160;|&#x0*a0;|\u00a0/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*(<[^>]*>)\s*/g, '$1')
    .trim();
}

function _escText(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function _domOpen(el) {
  return _canonOpen(el.tagName.toLowerCase(), [...el.attributes].map(a => [a.name, a.value]));
}

function _domMarkup(el, own) {
  let s = '';
  for (const n of el.childNodes) {
    if (n.nodeType === 3) s += _escText(n.nodeValue);
    else if (n.nodeType === 1) {
      const tag = n.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || (own && _isBlockChild(n))) continue;
      s += _domOpen(n) + (VOID_TAGS.has(tag) ? '' : _domMarkup(n, false) + `</${tag}>`);
    }
  }
  return s;
}

function _regexMarkup(open, buf) {
  const inner = String(buf).replace(/<!--[\s\S]*?-->/g, '').replace(TOKEN_RE, (tok, slash, name, attrs) => {
    if (!name) return tok;
    return slash ? `</${name.toLowerCase()}>` : _canonOpen(name.toLowerCase(), _regexAttrs(attrs));
  });
  return _normMarkup(open + inner);
}

function _parseDOM(html, imageLabel, breaks, markup) {
  if (typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const sel = imageLabel ? `${BLOCK_SEL},img` : BLOCK_SEL;
    const nodes = doc.body ? doc.body.querySelectorAll(sel) : [];
    if (!nodes.length) {
      const text = doc.body ? _squash(_domText(doc.body, breaks), breaks) : '';
      return text ? [{ tag: 'p', text }] : [];
    }
    const out = [];
    for (const el of nodes) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'img') {
        out.push({ tag: 'img', text: imageLabel(_imgName(el.getAttribute('alt'), el.getAttribute('src'))),
          ...(markup ? { markup: _domOpen(el) } : {}) });
        continue;
      }
      const own = !!el.querySelector(BLOCK_SEL);
      const text = _squash(_domText(el, breaks, own), breaks);
      if (text) out.push({ tag, text, ...(markup ? { markup: _normMarkup(_domOpen(el) + _domMarkup(el, own)) } : {}) });
    }
    return out;
  } catch { return null; }
}

// Regex-Pfad (Node, Tests): ein Stapel offener Blöcke. Jeder Block reserviert
// beim Öffnen seinen Platz (Dokument-Reihenfolge: der Container vor seinen
// Kindern) und sammelt nur, was nicht in einem Kind-Block steht. `null`, wenn
// das HTML gar keinen Block hat.
function _parseRegex(html, imageLabel, breaks, markup) {
  const out = [];
  const stack = [];
  let sawBlock = false;
  const close = (f) => {
    const text = _regexText(f.buf, breaks);
    out[f.slot] = text ? { tag: f.tag, text, ...(markup ? { markup: _regexMarkup(f.open, f.buf) } : {}) } : null;
  };
  for (const m of String(html || '').replace(SKIP_RE, '').matchAll(TOKEN_RE)) {
    const [tok, slash, rawName, attrs] = m;
    const name = rawName ? rawName.toLowerCase() : '';
    if (BLOCK_SET.has(name)) {
      sawBlock = true;
      if (!slash) {
        stack.push({ tag: name, buf: '', slot: out.length, open: _canonOpen(name, _regexAttrs(attrs)) });
        out.push(null);
      } else {
        const i = stack.map(f => f.tag).lastIndexOf(name);
        while (i >= 0 && stack.length > i) close(stack.pop());
      }
      continue;
    }
    if (name === 'img' && imageLabel && IMG_RE.test(tok)) {
      out.push({ tag: 'img', text: imageLabel(_imgName(_attr(tok, 'alt'), _attr(tok, 'src'))),
        ...(markup ? { markup: _canonOpen('img', _regexAttrs(attrs)) } : {}) });
    }
    if (stack.length) stack[stack.length - 1].buf += tok;
  }
  while (stack.length) close(stack.pop());
  return sawBlock ? out.filter(Boolean) : null;
}

/**
 * HTML → Blöcke `[{ tag, text }]` in Dokument-Reihenfolge.
 * `opts.imageLabel(name)`: Bilder als eigene Blöcke (Name = alt oder
 * Dateiname), damit ein eingefügtes/gelöschtes Bild im Vergleich erscheint.
 * Ohne die Option fallen Bilder weg (Fassungs- und Kommentar-Diffs).
 * `opts.breaks`: `<br>` als Zeilenumbruch im Text behalten (Konflikt-Ansicht).
 * `opts.markup`: je Block zusätzlich `markup`, die kanonische Markup-Signatur
 * (Formatierungs-Vergleich im Revisions-Viewer).
 */
export function parseBlocks(html, opts = {}) {
  const imageLabel = typeof opts.imageLabel === 'function' ? opts.imageLabel : null;
  const breaks = !!opts.breaks;
  const markup = !!opts.markup;
  const dom = _parseDOM(html, imageLabel, breaks, markup);
  if (dom !== null) return dom;
  const blocks = _parseRegex(html, imageLabel, breaks, markup);
  if (blocks) return blocks;
  const src = String(html || '');
  const text = breaks ? _regexText(src, true) : htmlToPlainText(src);
  return text ? [{ tag: 'p', text }] : [];
}

/**
 * Ein Block (oder Block-Container wie Liste/Tabelle/Zitat) als Klartext: innere
 * Blöcke auf eigenen Zeilen, `<br>` als Zeilenumbruch.
 */
export function blockText(html) {
  if (!html) return '';
  return parseBlocks(html, { breaks: true }).map(b => b.text).join('\n');
}
