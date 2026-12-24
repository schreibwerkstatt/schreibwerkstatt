// Block-Level-3-Way-Merge für den Stale-Write-Konflikt (Notebook, Bucheditor,
// Outbox, Server-Merge lib/page-merge.js, Mac-Client über das OTA-Bundle).
// Statt Last-Write-Wins werden beide Versionen blockweise (anhand `data-bid`,
// vergeben in lib/html-clean.js#ensureBlockIds) verglichen: nicht-kollidierende
// Block-Edits mergen still. Ändern beide Seiten denselben Block, mergt
// inline-merge.js auf Wort-Ebene (diff3 über Token); nur wenn sich die
// Änderungen dort überlappen, landet der Block als Konflikt in der
// Auflösungs-UI. Loser Inhalt ausserhalb von Blöcken wird als Pseudo-Block
// mitgeführt und geht nie verloren.
//
// `mergeBlockLists` ist die reine, DOM-freie Merge-Logik (Node-testbar). `parseBlocks`
// liefert Block-Arrays via DOMParser (Browser) bzw. Regex-Fallback (Node) — analog
// public/js/page-revision-diff.js.

import { mergeInline } from './inline-merge.js';

const PAIRED_TAGS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'figure', 'table', 'div'];
const _BLOCK_RE = new RegExp(`<(hr)\\b[^>]*\\/?>|<(${PAIRED_TAGS.join('|')})\\b[^>]*>([\\s\\S]*?)<\\/\\2>`, 'gi');
const _BID_RE = /\sdata-bid="([^"]+)"/;

// Vergleichs-Normalform: data-bid raus (ID darf Gleichheit nicht beeinflussen),
// Whitespace zwischen Tags kollabieren, trimmen. Display/Output nutzt das rohe HTML.
function _norm(html) {
  return String(html || '')
    .replace(/\sdata-bid="[^"]*"/gi, '')
    .replace(/>\s+</g, '><')
    .replace(/\s+/g, ' ')
    .trim();
}

// Loser Inhalt auf oberster Ebene (Text, Inline-Elemente ohne data-bid wie
// `<b>`, `<br>`) ist kein Block, darf im Merge aber nicht wegfallen: jeder
// zusammenhängende Lauf wird ein Pseudo-Block (`tag: '#text'`). Sein Schlüssel
// hängt am Inhalt (+ Vorkommen), nicht an der Position — so bleibt derselbe
// Lauf auf allen drei Seiten derselbe Eintrag, ein geänderter Lauf gilt als
// gelöscht + neu (beide Fassungen bleiben, wenn beide Seiten ihn änderten).
// Reiner Whitespace zwischen Blöcken bildet keinen Lauf.
const INLINE_TAGS = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i', 'img', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);

function _hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

function _looseCollector(out) {
  const seen = new Map();
  let run = '';
  return {
    add(html) { run += html; },
    flush() {
      if (!run.trim()) { run = ''; return; }
      const key = _hash(_norm(run));
      const n = seen.get(key) || 0;
      seen.set(key, n + 1);
      out.push({ bid: `__loose_${key}_${n}`, tag: '#text', html: run });
      run = '';
    },
  };
}

const _escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function _parseBlocksDOM(html, Parser) {
  if (!Parser) return null;
  const doc = new Parser().parseFromString(`<div id="r">${String(html || '')}</div>`, 'text/html');
  const root = doc.getElementById('r');
  if (!root) return [];
  const out = [];
  const loose = _looseCollector(out);
  let surrogate = 0;
  for (const node of root.childNodes) {
    if (node.nodeType === 3) { loose.add(_escText(node.nodeValue || '')); continue; }
    if (node.nodeType !== 1) continue; // Kommentare u. ä.
    const tag = node.tagName.toLowerCase();
    const bid = node.getAttribute('data-bid');
    if (!bid && INLINE_TAGS.has(tag)) { loose.add(node.outerHTML); continue; }
    loose.flush();
    out.push({ bid: bid || `__nobid_${surrogate++}`, tag, html: node.outerHTML });
  }
  loose.flush();
  return out;
}

// Regex-Fallback: alles zwischen zwei erkannten Blöcken (und davor/danach) ist
// loser Inhalt — derselbe Pseudo-Block wie im DOM-Pfad.
function _parseBlocksRegex(html) {
  const src = String(html || '');
  const out = [];
  const loose = _looseCollector(out);
  let surrogate = 0;
  let last = 0;
  for (const m of src.matchAll(_BLOCK_RE)) {
    loose.add(src.slice(last, m.index));
    loose.flush();
    const raw = m[0];
    const tag = (m[1] || m[2]).toLowerCase();
    const bidMatch = raw.match(_BID_RE);
    const bid = bidMatch ? bidMatch[1] : `__nobid_${surrogate++}`;
    out.push({ bid, tag, html: raw });
    last = m.index + raw.length;
  }
  loose.add(src.slice(last));
  loose.flush();
  return out;
}

// Top-Level-Blöcke als [{ bid, tag, html }]. Blöcke ohne data-bid (frisch
// getippt, von extern gepastet) bekommen einen Surrogat-Key → zählen als „neu".
// `opts.DOMParser` reicht einen Parser ohne Browser-Global herein (Server:
// linkedom, lib/page-merge.js) — der Regex-Fallback trennt verschachtelte
// Blöcke gleichen Tags (`<div><div>…</div></div>`, Listen in Listen) falsch.
export function parseBlocks(html, opts = {}) {
  const Parser = opts.DOMParser || (typeof DOMParser === 'undefined' ? null : DOMParser);
  return _parseBlocksDOM(html, Parser) ?? _parseBlocksRegex(html);
}

// LCS zweier Bid-Sequenzen (gemeinsame Anker für stabile Merge-Reihenfolge).
function _lcs(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const res = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { res.push(a[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return res;
}

// Merge-Reihenfolge: local als Spine, remote-only-Blöcke an ihrer Position relativ
// zu gemeinsamen Ankern (LCS) zwischengeschoben. Deterministisch.
function _mergeOrder(localOrder, remoteOrder) {
  const anchors = _lcs(localOrder, remoteOrder);
  const out = [];
  let li = 0, ri = 0;
  for (const anchor of [...anchors, null]) {
    while (li < localOrder.length && localOrder[li] !== anchor) out.push(localOrder[li++]);
    while (ri < remoteOrder.length && remoteOrder[ri] !== anchor) out.push(remoteOrder[ri++]);
    if (anchor !== null) { out.push(anchor); li++; ri++; }
  }
  return [...new Set(out)];
}

// Reine 3-Way-Merge-Logik. base/local/remote sind Block-Arrays aus parseBlocks.
// Liefert { merged, conflicts }:
//   merged   — geordnete Entries [{ bid, tag, html, conflict? }]; html ist die
//              provisorische Auswahl (lokal bevorzugt) — die UI ersetzt sie pro
//              Konflikt-Block via decisions.
//   conflicts — [{ bid, tag, local_html, remote_html, base_html }] (null = gelöscht).
export function mergeBlockLists(baseBlocks, localBlocks, remoteBlocks) {
  const toMap = (arr) => new Map(arr.map(b => [b.bid, b]));
  const base = toMap(baseBlocks);
  const local = toMap(localBlocks);
  const remote = toMap(remoteBlocks);

  const order = _mergeOrder(localBlocks.map(b => b.bid), remoteBlocks.map(b => b.bid));
  const merged = [];
  const conflicts = [];

  for (const bid of order) {
    const b = base.get(bid);
    const l = local.get(bid);
    const r = remote.get(bid);
    const bn = b ? _norm(b.html) : null;
    const ln = l ? _norm(l.html) : null;
    const rn = r ? _norm(r.html) : null;

    // Beide gleich (inkl. beide gelöscht) → keine Kollision.
    if (ln === rn) { if (l) merged.push({ bid, tag: l.tag, html: l.html }); continue; }
    // Lokal unverändert ggü. base → remote gewinnt (auch Löschung).
    if (ln === bn) { if (r) merged.push({ bid, tag: r.tag, html: r.html }); continue; }
    // Remote unverändert ggü. base → lokal gewinnt (auch Löschung).
    if (rn === bn) { if (l) merged.push({ bid, tag: l.tag, html: l.html }); continue; }
    // Beide geändert, gleicher Block-Tag → Wort-Ebene (diff3 über Token):
    // disjunkte Stellen mergen still, Überlappung bleibt Konflikt.
    if (b && l && r && b.tag === l.tag && l.tag === r.tag && l.tag !== '#text') {
      const inline = mergeInline(b.html, l.html, r.html);
      if (inline != null) { merged.push({ bid, tag: l.tag, html: inline }); continue; }
    }
    // Sonst → echter Block-Konflikt.
    const tag = (l || r).tag;
    const entry = {
      bid, tag,
      html: l ? l.html : r.html, // provisorisch: lokale Version (least surprise)
      conflict: { local_html: l ? l.html : null, remote_html: r ? r.html : null, base_html: b ? b.html : null },
    };
    merged.push(entry);
    conflicts.push({ bid, tag, ...entry.conflict });
  }

  return { merged, conflicts };
}

// Provisorisches HTML (lokale Auswahl bei Konflikten) — für den Auto-Merge-Pfad.
export function mergedToHtml(merged) {
  return merged.map(e => e.html).filter(Boolean).join('');
}

// Finales HTML nach User-Auflösung. decisions: { [bid]: 'local'|'remote'|'both' }.
// Unbekannte/fehlende Entscheidung → 'local' (Default).
export function buildResolvedHtml(merged, decisions = {}) {
  const parts = [];
  for (const e of merged) {
    if (!e.conflict) { if (e.html) parts.push(e.html); continue; }
    const d = decisions[e.bid] || 'local';
    const { local_html, remote_html } = e.conflict;
    if (d === 'remote') { if (remote_html) parts.push(remote_html); }
    else if (d === 'both') { parts.push([local_html, remote_html].filter(Boolean).join('')); }
    else { if (local_html) parts.push(local_html); }
  }
  return parts.join('');
}

// Komfort-Wrapper: HTML-Strings rein, Merge-Resultat raus. `opts` wie parseBlocks.
export function mergeBlocks(baseHtml, localHtml, remoteHtml, opts = {}) {
  return mergeBlockLists(parseBlocks(baseHtml, opts), parseBlocks(localHtml, opts), parseBlocks(remoteHtml, opts));
}
