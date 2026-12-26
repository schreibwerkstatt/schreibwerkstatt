'use strict';

// Server-seitiger HTML-Sanitizer für Page-Writes. Catched Doppel-Abstände
// (`<p></p>`, `<p><br></p>`, `<p>&nbsp;</p>`-Runs, `<br><br>`-Runs) bevor sie in
// der DB landen — verhindert dass spätere Exporte oder Renderer doppelte
// Abstände zeigen. Spiegelung von public/js/utils.js (collapseEmptyBlocks +
// stripTrailingEmptyBlocks) auf linkedom. Idempotent.

const crypto = require('crypto');
const { parseHTML } = require('linkedom');

const _STRUCTURAL_LEAF = 'img,iframe,video,audio,table,figure,hr,object,embed,canvas,svg,input,button';

function _isBlankTrailing(node) {
  if (!node) return false;
  if (node.nodeType === 3) return !node.textContent.replace(/ /g, ' ').trim();
  if (node.nodeType !== 1) return false;
  const tag = node.tagName;
  if (tag !== 'P' && tag !== 'DIV' && tag !== 'BR') return false;
  if (tag === 'BR') return true;
  if ((node.textContent || '').replace(/ /g, ' ').trim()) return false;
  if (node.querySelector(_STRUCTURAL_LEAF)) return false;
  return true;
}

function _parseFragment(html) {
  const wrapped = '<!DOCTYPE html><html><body><div id="r">' + html + '</div></body></html>';
  const { document } = parseHTML(wrapped);
  return document.getElementById('r');
}

function _serialize(root) {
  let out = '';
  for (const child of root.childNodes) {
    out += child.nodeType === 3 ? child.textContent : (child.outerHTML || '');
  }
  return out;
}

// Bare Text-Nodes und Inline-Elemente direkt unter dem Root in <p> verpacken.
// Sonst landen die Roh-Bytes ohne Block-Wrapper in der DB (keine Block-ID,
// kein Absatz-Margin). Pendant zu `normalizeEditorBlocks` in
// public/js/editor/edit.js. Idempotent.
const _ROOT_BLOCK_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'BLOCKQUOTE', 'LI', 'PRE', 'UL', 'OL', 'TABLE',
  'FIGURE', 'HR', 'DIV', 'DL', 'SECTION', 'ARTICLE',
  'ASIDE', 'HEADER', 'FOOTER', 'NAV', 'MAIN', 'FORM',
]);

function wrapOrphanBlocks(html) {
  if (!html) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  const doc = root.ownerDocument;
  let group = [];
  const flushBefore = (target) => {
    if (!group.length) return;
    const hasContent = group.some(n =>
      (n.nodeType === 3 && n.textContent.replace(/ /g, ' ').trim()) ||
      (n.nodeType === 1)
    );
    if (!hasContent) { group = []; return; }
    const p = doc.createElement('p');
    for (const n of group) p.appendChild(n);
    if (target) root.insertBefore(p, target);
    else root.appendChild(p);
    group = [];
  };
  const children = Array.from(root.childNodes);
  for (const child of children) {
    if (child.nodeType === 1 && _ROOT_BLOCK_TAGS.has(child.tagName)) {
      flushBefore(child);
    } else {
      group.push(child);
    }
  }
  flushBefore(null);
  return _serialize(root);
}

function collapseEmptyBlocks(html) {
  if (!html) return html;
  const root = _parseFragment(html);
  if (!root) return html;

  let node = root.firstChild;
  while (node) {
    const next = node.nextSibling;
    if (_isBlankTrailing(node)) {
      let probe = next;
      while (probe) {
        const probeNext = probe.nextSibling;
        if (probe.nodeType === 3 && !probe.textContent.replace(/ /g, ' ').trim()) {
          probe.remove();
          probe = probeNext;
          continue;
        }
        if (_isBlankTrailing(probe)) {
          probe.remove();
          probe = probeNext;
          continue;
        }
        break;
      }
    }
    node = next;
  }

  // Nicht im Code-Block: dort ist eine Leerzeile (`a<br><br>b`) Inhalt.
  root.querySelectorAll('br').forEach(br => {
    if (br.closest('pre')) return;
    let s = br.nextSibling;
    while (s) {
      const sn = s.nextSibling;
      if (s.nodeType === 3 && !s.textContent.replace(/ /g, ' ').trim()) {
        s.remove();
        s = sn;
        continue;
      }
      if (s.nodeType === 1 && s.tagName === 'BR') {
        s.remove();
        s = sn;
        continue;
      }
      break;
    }
  });

  return _serialize(root);
}

// Editor-Cursor-Anker (`&#160;` am Block-Ende) erzeugen Phantom-Revisionen:
// byte-different, aber visuell identisch (NBSP kollabiert in jeder Stats-/
// Diff-Pipeline). Pre-Persist pro Block leading/trailing Whitespace inkl.
// NBSP aus dem ersten/letzten Text-Node strippen — mid-Block-NBSPs bleiben.
const _EDGE_TRIM_BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div,td,th,dd,dt,figcaption';

// Iterativ (Vor-/Rueckwaerts-Tiefensuche ohne Rekursion): eine tief
// verschachtelte Inline-Kette (`<b>` x 10000) sprengte sonst den Call-Stack, und
// ein Sanitizer, der wirft, darf keinen Save-Pfad in den Rohtext kippen lassen.
// `known`: Ergebnis je schon besuchtem Block — ein innerer Block wird dann
// nachgeschlagen statt noch einmal durchlaufen.
function _edgeTextNodeIn(el, first, known) {
  const down = first ? 'firstChild' : 'lastChild';
  const side = first ? 'nextSibling' : 'previousSibling';
  let n = el[down];
  while (n) {
    if (n.nodeType === 3) return n;
    const inner = known.get(n);
    if (inner) return inner;
    if (inner === undefined && n.nodeType === 1 && n[down]) { n = n[down]; continue; }
    while (n && n !== el && !n[side]) n = n.parentNode;
    if (!n || n === el) return null;
    n = n[side];
  }
  return null;
}

function stripBlockEdgeNbsp(html) {
  if (!html) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  // Innerste Bloecke zuerst, jeder Text-Node je Rand einmal: haelt die Laufzeit
  // linear. Das Trimmen aendert keine Struktur, die Reihenfolge ist also egal.
  const blocks = Array.from(root.querySelectorAll(_EDGE_TRIM_BLOCKS)).reverse();
  for (const first of [false, true]) {
    const known = new Map();
    const trimmed = new Set();
    for (const el of blocks) {
      const node = _edgeTextNodeIn(el, first, known);
      known.set(el, node);
      if (!node || trimmed.has(node)) continue;
      trimmed.add(node);
      // trimStart/trimEnd entfernen dieselben Zeichen wie `\s` (auch NBSP).
      node.textContent = first ? node.textContent.trimStart() : node.textContent.trimEnd();
    }
  }
  return _serialize(root);
}

// `<div>` ist im Focus-Editor (public/js/editor/focus/constants.js) nicht in
// BLOCK_TAGS. Folge: die CSS-Dim-Rule (focus-mode.css, `:is(p, h1..h6, …)`)
// dimmt `<div>`-Blöcke nicht, sie bleiben permanent opacity 1 und wirken wie
// dauerhaft hervorgehoben, während rundherum `<p>` faded. Zusätzlich findet
// `findBlockFromNode` keinen Active-Block, der Cursor wirkt „eingefroren".
// Importierte Altseiten enthalten teils flache `<div>`-
// Absätze; hier zu `<p>` normalisieren. `div.poem` und `div.msg-thread`
// (Nachrichtenverlauf, Markup-SSoT public/js/messages/msg-html.js) bleiben —
// dort ist `<div>` strukturell gewollt (siehe lib/pdf-render/html-walker.js).
const _DIV_BLOCK_DESCENDANT_SEL = 'p,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,table,div,figure,hr,section,article,aside,header,footer,nav,main,form';
const _STRUCTURAL_DIV_CLASSES = ['poem', 'msg-thread'];

function _isStructuralDiv(el) {
  const cls = (el.getAttribute('class') || '').split(/\s+/);
  return _STRUCTURAL_DIV_CLASSES.some((c) => cls.includes(c));
}

function flattenDivBlocks(html) {
  if (!html) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  const doc = root.ownerDocument;
  // Gedicht und Nachrichtenverlauf tragen nur <p>-Zeilen: ein inneres <div>
  // mit Blöcken darin (Paste aus einer fremden App, Import, ein Verlauf im
  // Verlauf) wird ausgepackt, seine Zeilen rücken eine Ebene hoch; ein
  // inneres <div> ohne Blöcke wird unten wie überall zur Zeile (<p>). Die
  // parserfreien Lesewege (lib/html-text.js, utils/html-container.js) verlassen
  // sich darauf, dass das erste </div> hinter dem Öffner den Block schliesst.
  // Beide Fragen vorab in je einem Durchgang (linear). Der Umbau aendert die
  // Antworten nicht: das aeusserste Struktur-<div> bleibt, und aus einem inneren
  // Block wird hoechstens ein anderer (<p>).
  const divs = Array.from(root.querySelectorAll('div'));
  const hasBlock = new Set();
  for (const block of root.querySelectorAll(_DIV_BLOCK_DESCENDANT_SEL)) {
    for (let up = block.parentNode; up && up !== root && !hasBlock.has(up); up = up.parentNode) hasBlock.add(up);
  }
  const inStructural = new Set();
  for (const div of divs) {
    if (inStructural.has(div) || !_isStructuralDiv(div)) continue;
    for (const inner of div.querySelectorAll('div')) inStructural.add(inner);
  }
  for (const div of divs) {
    const structural = _isStructuralDiv(div);
    if (inStructural.has(div) && (structural || hasBlock.has(div))) {
      while (div.firstChild) div.parentNode.insertBefore(div.firstChild, div);
      div.remove();
    } else if (!structural && !hasBlock.has(div)) {
      const p = doc.createElement('p');
      for (const attr of Array.from(div.attributes)) p.setAttribute(attr.name, attr.value);
      while (div.firstChild) p.appendChild(div.firstChild);
      div.replaceWith(p);
    }
  }
  return _serialize(root);
}

// Bare http(s)-URLs in Text-Nodes zu `<a>` wrappen. Idempotent (überspringt
// Text in `<a>`, `<pre>`, `<code>`). Trailing-Satzzeichen (. , ; : ! ? ) ] })
// bleiben ausserhalb des Link-Tags. Läuft im Save-Pfad — User-getippte/-
// gepastete URLs werden persistent klickbar.
const _URL_RE = /https?:\/\/[^\s<]+/g;
const _LINKIFY_SKIP_ANCESTOR = new Set(['A', 'PRE', 'CODE']);

function _isInsideSkipAncestor(node) {
  let p = node.parentNode;
  while (p && p.nodeType === 1) {
    if (_LINKIFY_SKIP_ANCESTOR.has(p.tagName)) return true;
    p = p.parentNode;
  }
  return false;
}

function _trimTrailingPunct(url) {
  let cut = 0;
  for (let i = url.length - 1; i >= 0; i--) {
    const c = url[i];
    if (/[.,;:!?)\]}»"']/.test(c)) cut++;
    else break;
  }
  return cut > 0 ? { url: url.slice(0, -cut), tail: url.slice(-cut) } : { url, tail: '' };
}

function linkifyBareUrls(html) {
  if (!html) return html;
  if (!html.includes('http')) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  // Entities (`&amp;` in Query-Strings) zerlegen den Parser-Output in mehrere
  // benachbarte Text-Nodes (`…?a=1` | `&` | `b=2`). Ohne Merge linkt der Walker
  // nur bis zur ersten Entity und lässt den URL-Rest als Klartext stehen.
  root.normalize();
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 0x4); // NodeFilter.SHOW_TEXT = 4
  const candidates = [];
  let cur = walker.nextNode();
  while (cur) {
    if (!_isInsideSkipAncestor(cur) && /https?:\/\//.test(cur.textContent)) {
      candidates.push(cur);
    }
    cur = walker.nextNode();
  }
  for (const textNode of candidates) {
    const text = textNode.textContent;
    const matches = [...text.matchAll(_URL_RE)];
    if (matches.length === 0) continue;
    const frag = doc.createDocumentFragment();
    let last = 0;
    for (const m of matches) {
      const start = m.index;
      const rawMatch = m[0];
      const { url, tail } = _trimTrailingPunct(rawMatch);
      if (!url) continue;
      if (start > last) frag.appendChild(doc.createTextNode(text.slice(last, start)));
      const a = doc.createElement('a');
      a.setAttribute('href', url);
      a.textContent = url;
      frag.appendChild(a);
      if (tail) frag.appendChild(doc.createTextNode(tail));
      last = start + rawMatch.length;
    }
    if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
    textNode.parentNode.replaceChild(frag, textNode);
  }
  return _serialize(root);
}

function stripTrailingEmptyBlocks(html) {
  if (!html) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  let last = root.lastChild;
  while (last && _isBlankTrailing(last)) {
    const prev = last.previousSibling;
    root.removeChild(last);
    last = prev;
  }
  return _serialize(root);
}

/** Block-Elemente eines Baums in Dokumentreihenfolge — dieselbe Menge, die
 *  ensureBlockIds taggt. */
function _bidBlocks(root) {
  const out = [];
  const structural = new Set(Array.from(root.querySelectorAll('div')).filter(_isStructuralDiv));
  for (const el of root.querySelectorAll(`${_BID_BLOCK_SEL},div`)) {
    if (el.tagName.toLowerCase() !== 'div' || structural.has(el)) out.push(el);
  }
  return out;
}

// Wiedererkennung eines Blocks ueber einen Fremd-Round-Trip. Bei der Figur
// zaehlen Alt-Text und Legende, nicht die Bild-URL: die wechselt beim Push
// (data:-URI → Mediathek-Adresse).
function _blockSignature(el) {
  const tag = el.tagName.toLowerCase();
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  if (tag === 'figure') {
    const img = el.querySelector('img');
    const cap = el.querySelector('figcaption');
    return `figure|${norm(img?.getAttribute('alt'))}|${norm(cap?.textContent)}`;
  }
  return `${tag}|${norm(el.textContent)}`;
}

/** Block-IDs eines frueheren Stands auf neues HTML uebertragen, das sie nicht
 *  kennt — der Pull eines Blog-Beitrags bringt Bloecke ohne `data-bid` zurueck
 *  (WordPress kennt das Attribut nicht). Ohne Uebertrag vergaebe ensureBlockIds
 *  bei jedem Pull neue IDs, und alles, was an einer ID haengt, verlöre sein
 *  Ziel: Querverweise auf Abbildungen und Tabellen (`data-xref-id`), Block-Merge.
 *  Zuordnung ueber Tag + Text in Dokumentreihenfolge; ein Block, dessen Text
 *  sich geaendert hat, bekommt bewusst eine neue ID (er ist ein anderer Block).
 *  Bloecke, die schon eine ID tragen, bleiben unberuehrt. */
function carryBlockIds(oldHtml, newHtml) {
  if (!oldHtml || !newHtml) return newHtml;
  const oldRoot = _parseFragment(oldHtml);
  const newRoot = _parseFragment(newHtml);
  if (!oldRoot || !newRoot) return newHtml;
  const bySig = new Map();
  _bidBlocks(oldRoot).forEach((el, i) => {
    const bid = el.getAttribute('data-bid');
    if (!bid) return;
    const sig = _blockSignature(el);
    if (!bySig.has(sig)) bySig.set(sig, []);
    bySig.get(sig).push({ i, bid, used: false });
  });
  const taken = new Set();
  let lastIdx = -1;
  for (const el of _bidBlocks(newRoot)) {
    if (el.getAttribute('data-bid')) continue;
    const cands = bySig.get(_blockSignature(el));
    if (!cands) continue;
    // Bevorzugt der naechste Kandidat NACH dem zuletzt zugeordneten Block —
    // zwei gleiche Absaetze behalten so ihre Reihenfolge.
    const c = cands.find(x => !x.used && x.i > lastIdx) || cands.find(x => !x.used);
    if (!c || taken.has(c.bid)) continue;
    c.used = true;
    taken.add(c.bid);
    lastIdx = c.i;
    el.setAttribute('data-bid', c.bid);
  }
  return _serialize(newRoot);
}

// Stabile Block-IDs (`data-bid`) auf allen Block-Level-Elementen. Basis für
// den Block-Level-Merge (lib/block-merge.js): pro Block eine 8-Byte-Hex-ID, die
// über Saves stabil bleibt, sodass beim Stale-Write-Konflikt blockweise gemerged
// werden kann statt Last-Write-Wins. Idempotent: bestehende `data-bid`s bleiben,
// nur fehlende werden vergeben. Duplikate (Copy-Paste eines Blocks samt ID)
// bekommen ab dem zweiten Vorkommen eine neue ID — sonst kollidieren sie im Merge.
// Tabellen/Figuren zählen als ein Block (innere Zellen nicht mergebar).
const _BID_BLOCK_SEL = 'p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,hr,figure,table';

function _newBid() { return crypto.randomBytes(8).toString('hex'); }

function ensureBlockIds(html) {
  if (!html) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  const seen = new Set();
  for (const el of root.querySelectorAll(_BID_BLOCK_SEL)) {
    let bid = el.getAttribute('data-bid');
    if (!bid || seen.has(bid)) bid = _newBid();
    el.setAttribute('data-bid', bid);
    seen.add(bid);
  }
  // `div.poem`/`div.msg-thread` sind gewollte Blöcke (siehe flattenDivBlocks/
  // pdf-render); der generische `div`-Selektor würde Wrapper-Divs mit-taggen,
  // darum separat.
  for (const div of root.querySelectorAll('div')) {
    if (!_isStructuralDiv(div)) continue;
    let bid = div.getAttribute('data-bid');
    if (!bid || seen.has(bid)) bid = _newBid();
    div.setAttribute('data-bid', bid);
    seen.add(bid);
  }
  return _serialize(root);
}

// Transiente Editor-UI, die als Kind im contenteditable lebt: die
// Wort-Popover (LanguageTool, Stilmarkierung; public/js/word-popover/), das
// LanguageTool-Status-Badge und das Nummern-Badge der Legenden. Speichert ein Client bei offenem Popover, wandert das komplette
// UI-Markup (Buttons, SVG-Icons) als Inhalt in die Revision und kommt beim
// naechsten Laden als Text zurueck. Client-Pendant ist stripLektoratMarks in
// public/js/editor/shared/html-clean.js — hier als Gürtel-und-Hosenträger,
// damit auch ein alter Client nichts einschmuggelt.
//
// `.xref-num` traegt die Vorschau-Nummer der Abbildungslegende bzw. der
// Tabellenbeschriftung („Abb. 3.2: ", public/js/xrefs/caption-preview.js). Sie
// ist ein Render-Artefakt wie der aufgeloeste Verweistext: die Nummer haengt am
// Ausgabeweg, nicht am Manuskript, und lib/xref-render.js setzt sie bei jedem
// Export neu. Persistiert truege die Seite die Zaehlung vom Tag des Hinsehens
// bis in alle Ewigkeit — und im Export stuende sie doppelt.
const _UI_ARTEFACT_SEL = '.word-popover,.lt-popover,.lt-badge,.xref-num';

// `contenteditable` ist reine Editor-Laufzeit und gehoert nie in die Persistenz.
// Der Beleg-Chip (public/js/sources/cite-html.js) bekommt es beim Mount gesetzt,
// damit der Caret ihn ueberspringt; ohne dieses Strippen wanderte das Attribut in
// den gespeicherten Text und von dort in den WordPress-Post.
function stripEditorUiArtefacts(html) {
  if (!html) return html;
  const hasArtefact = html.indexOf('word-popover') !== -1 || html.indexOf('lt-popover') !== -1
    || html.indexOf('lt-badge') !== -1 || html.indexOf('xref-num') !== -1;
  const hasEditableAttr = html.indexOf('contenteditable') !== -1;
  if (!hasArtefact && !hasEditableAttr) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  if (hasArtefact) root.querySelectorAll(_UI_ARTEFACT_SEL).forEach(el => el.remove());
  if (hasEditableAttr) {
    root.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
  }
  return _serialize(root);
}

// Aktive Inhalte aus Page-HTML entfernen: `<script>`-Elemente, Event-Handler-
// Attribute (`onerror`, `onclick`, …) und Script-URLs in Link-/Quell-Attributen.
//
// Why: Seiten-HTML wird an mehreren Stellen unescaped in eine Seite gerendert —
// am kritischsten `content_html` in der öffentlichen SSR-Leseansicht des
// Share-Links ([routes/share/reader.js]). Dass daraus bisher kein Stored XSS
// wird, hängt allein an der CSP ohne `'unsafe-inline'` im `script-src`
// ([lib/csp.js]#buildCspHeader) — eine einzige Direktive als einzige Schicht.
// Der Editor selbst kann nichts davon erzeugen; die Schreibwege sind aber offen
// (`POST /content/…`, Blog-Import, Migration-Bundle, Fassungs-Restore), und HTML
// aus fremder Quelle darf nicht darauf angewiesen sein, dass eine Header-Zeile
// stimmt.
//
// Bewusst KEIN Tag-Allowlist-Sanitizer: `iframe`/`object` (WordPress-Embeds in
// Blog-Büchern), `style`-Blöcke, `data:`-Bild-URIs (Fassungs-Export) und die
// Marker-Spans der Quellen-/Querverweis-SSoT müssen durchgehen. Entfernt wird
// nur, was Skript AUSFÜHRT — nicht, was Inhalt darstellt.
// Der Vorab-Test läuft auf der von Whitespace/Steuerzeichen befreiten Fassung,
// nicht auf dem Rohstring: `java\tscript:` navigiert im Browser, würde aber an
// einem Muster mit `javascript` vorbeilaufen und damit den Fast-Path nehmen.
// Falsch-Positive (Prosa über „JavaScript", ein Attribut wie `data-position=`)
// kosten nur einen Parse in einer Pipeline, die ohnehin mehrfach parst.
// Zeichenreferenzen dekodiert der Browser im Attributwert (`javascript&#58;`,
// `&#106;avascript:`, `java&Tab;script&colon;`) — der Vorab-Test sieht sie also
// dekodiert, sonst nähme genau dieses Markup den Fast-Path ungeparst. Grob
// reicht: der Test muss nur eine Obermenge treffen, das Strippen selbst macht
// der Parser mit vollständiger Dekodierung.
const _ACTIVE_PROBE = /<script|on[a-z]+=|javascript:|vbscript:|data:text\/html/i;
const _PROBE_ENTITIES = { colon: ':', tab: '', newline: '' };

function _decodeForProbe(html) {
  return html
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
    .replace(/&(colon|tab|newline);/gi, (_, n) => _PROBE_ENTITIES[n.toLowerCase()]);
}

function _mayContainActive(html) {
  const ws = /[\u0000-\u0020]+/g;
  const flat = html.replace(ws, '');
  if (_ACTIVE_PROBE.test(flat)) return true;
  return html.includes('&') && _ACTIVE_PROBE.test(_decodeForProbe(html).replace(ws, ''));
}

// Attribute, deren Wert der Browser als URL lädt bzw. navigiert.
const _URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'poster', 'data', 'xlink:href']);

// SVG-Animation setzt Attribute zur Laufzeit: `<animate attributeName="href"
// to="javascript:…">` bzw. `<set>` schreibt die Script-URL erst nach dem
// Sanitizer ans `<a>`. Die Wert-Attribute (`values` ist eine `;`-Liste) werden
// darum wie URL-Attribute geprüft, und ein Animations-Element, das ein
// URL-Attribut als Ziel hat, fällt ganz.
const _ANIM_VALUE_ATTRS = new Set(['to', 'from', 'by', 'values']);
const _ANIM_TAGS = new Set(['ANIMATE', 'SET', 'ANIMATEMOTION', 'ANIMATETRANSFORM', 'ANIMATECOLOR']);

function _isUrlAnimation(el) {
  if (!_ANIM_TAGS.has(String(el.tagName || '').toUpperCase())) return false;
  const target = String(el.getAttribute('attributeName') || el.getAttribute('attributename') || '')
    .replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return _URL_ATTRS.has(target) || target === 'href' || target.endsWith(':href');
}

function _isScriptAnimValue(value) {
  return String(value || '').split(';').some(_isScriptUrl);
}

// Whitespace und Steuerzeichen fallen bei der Scheme-Erkennung des Browsers weg
// (`java\tscript:` navigiert) — für den Vergleich also erst wegräumen. Der Wert
// selbst wird nicht umgeschrieben, nur das Attribut ganz entfernt oder behalten.
function _isScriptUrl(value) {
  const v = String(value || '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return v.startsWith('javascript:') || v.startsWith('vbscript:') || v.startsWith('data:text/html');
}

function stripActiveContent(html) {
  if (!html) return html;
  if (!_mayContainActive(html)) return html; // Fast-Path: der Normalfall parst nicht
  const root = _parseFragment(html);
  if (!root) return html;
  root.querySelectorAll('script').forEach(el => el.remove());
  for (const el of root.querySelectorAll('*')) {
    if (_isUrlAnimation(el)) { el.remove(); continue; }
    for (const attr of Array.from(el.attributes)) {
      const name = String(attr.name || '').toLowerCase();
      if (name.startsWith('on')) { el.removeAttribute(attr.name); continue; }
      if (_URL_ATTRS.has(name) && _isScriptUrl(attr.value)) { el.removeAttribute(attr.name); continue; }
      if (_ANIM_VALUE_ATTRS.has(name) && _isScriptAnimValue(attr.value)) el.removeAttribute(attr.name);
    }
  }
  return _serialize(root);
}

// Defense-in-Depth Sanitizer für Page-HTML auf Schreibvorgängen.
// Reihenfolge: aktive Inhalte zuerst raus (jede folgende Stufe klont Attribute
// zwischen Elementen — flattenDivBlocks trägt sie vom `<div>` ans neue `<p>`;
// ein `onclick` würde also überleben, wenn es erst später fiele), dann
// UI-Artefakte (sonst macht flattenDivBlocks aus dem Popover-<div> Absätze),
// dann orphan Text-/Inline-Runs in <p> verpacken, danach Leer-Blöcke
// kollabieren — sonst sieht collapseEmptyBlocks die Roh-Bytes ohne Block-Struktur.
// Bildunterschrift nur mit Caret-Platzhalter → leer, damit `figcaption:empty`
// (manuscript-content.css) sie in Leseansicht und Share-Reader ausblendet.
// Bewusste KOPIE: public/js/utils/html.js#cleanContentArtefacts (gleiche Regel,
// sonst wiche der gespeicherte Stand vom gesendeten ab).
const _BLANK_FIGCAPTION_RE = /(<figcaption\b[^>]*>)\s*<br\s*\/?>\s*(<\/figcaption>)/gi;
function emptyBlankFigcaptions(html) {
  return html.replace(_BLANK_FIGCAPTION_RE, '$1$2');
}

function cleanPageHtml(html) {
  if (!html || typeof html !== 'string') return html;
  const out = stripTrailingEmptyBlocks(
    stripBlockEdgeNbsp(
      collapseEmptyBlocks(wrapOrphanBlocks(flattenDivBlocks(linkifyBareUrls(stripEmptyInline(emptyBlankFigcaptions(stripEditorUiArtefacts(stripActiveContent(html))))))))
    )
  );
  return out || '<p></p>';
}

// Leere Formatierungs-Hüllen (`<i></i>`, `<b><em> </em></b>`) entfernen: ein
// Schnitt am Rand einer Formatierung (Enter, Split, Merge, Paste) lässt sie im
// Editor zurück, sichtbar sind sie nie. Nur attributlose Formatierungs-Tags —
// `<a>`, Marker-Spans (Beleg, Querverweis) und alles mit Klasse bleibt. Eine
// Hülle, die nur Leerraum trägt, wird ausgepackt (Leerraum bleibt), eine mit
// Element-Kind (`<i><br></i>`) bleibt stehen. Tiefste zuerst, damit eine
// Kette leerer Hüllen in einem Durchgang fällt.
// Bewusste KOPIE: public/js/utils/html.js#cleanContentArtefacts läuft vor jedem
// Save und im Dirty-Vergleich dieselbe Regel — sonst trüge der gespeicherte
// Stand eine andere Tag-Folge als der gesendete, und der Abdruck
// (editor/notebook/sent-saves.js) erkennte den eigenen Save nicht wieder.
const _EMPTY_INLINE_TAGS = 'i,em,b,strong,u,s,mark,small,sub,sup';
const _EMPTY_INLINE_PROBE = /<(i|em|b|strong|u|s|mark|small|sub|sup)>\s*<\//i;
function stripEmptyInline(html) {
  if (!html || !_EMPTY_INLINE_PROBE.test(html)) return html;
  const root = _parseFragment(html);
  if (!root) return html;
  const els = Array.from(root.querySelectorAll(_EMPTY_INLINE_TAGS)).reverse();
  for (const el of els) {
    if (el.attributes.length || el.firstElementChild) continue;
    if ((el.textContent || '').trim()) continue;
    while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
    el.remove();
  }
  return _serialize(root);
}

module.exports = { cleanPageHtml, ensureBlockIds, carryBlockIds, wrapOrphanBlocks, collapseEmptyBlocks, stripTrailingEmptyBlocks, stripBlockEdgeNbsp, flattenDivBlocks, linkifyBareUrls, stripEditorUiArtefacts, stripActiveContent, stripEmptyInline };
