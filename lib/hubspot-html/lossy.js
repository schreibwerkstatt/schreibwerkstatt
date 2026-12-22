'use strict';
// Push-Sperre des HubSpot-Syncs: was der Rundweg HubSpot → App → HubSpot
// verliert (hubspotLossyParts), davon, was ein Push im Entwurf loeschte
// (hubspotLockedParts), der Rand am Ende, den der Push erhaelt
// (hubspotPreservedTail), und die Bildquellen (hubspotImageSrcs). Facade und
// Konvertierung: lib/hubspot-html.js.

const { parseHTML } = require('linkedom');
const { escapeHtml, LINK_OK_RE, HAS_SCHEME_RE, SAFE_ID_RE } = require('./rules');
const { extractCtaBlocks, isCtaOnlyNode, ctaKey, rawOf } = require('./cta');

// ── Push-Sperre ──────────────────────────────────────────────────────────────
// Je Treffer eine ID (Frontend: sync-core.js#lockedPartKey → `sync.locked.*`).
// Allowlist-Denken wie bei WordPress: alles, was _convert entfernt, statt Text
// zu behalten, ist ein Verlust. Unbekannte Container (div/span) sind keiner —
// ihr Text bleibt. Inline-Formatierung (Farbe, Schrift) zaehlt bewusst nicht:
// eingefuegter Text traegt sie in fast jedem Post, die Sperre gaelte sonst
// ueberall, und verloren geht nur Optik, kein Inhalt.
const LOSSY_SEL = [
  ['.hs-cta-wrapper, .hs-cta-img, [class*="hs-cta-"]', 'hs-cta'],
  ['.hs-form, form', 'hs-form'],
  ['.hs-embed-wrapper', 'hs-embed'],
  ['iframe', 'iframe'],
  ['video', 'video'],
  ['audio', 'audio'],
  ['object', 'object'],
  ['embed', 'embed'],
  ['picture', 'picture'],
  ['svg, canvas', 'hs-graphic'],
  ['script, noscript', 'hs-script'],
  ['style', 'hs-style'],
];
// HubL im Text: `{{ cta('…') }}`, `{% form … %}`, `{% module … %}` usw. — der
// Import strich sie (_stripJinjaInText).
const HUBL_RE = /\{\{[^<]*?\}\}|\{%[^<]*?%\}/;
const HUBL_CTA_RE = /\{\{\s*cta\s*\(|\{%\s*cta\b/i;
const HUBL_FORM_RE = /\{%\s*form\b|\{\{\s*form\s*\(/i;

const LOSSY_ANY_SEL = LOSSY_SEL.map(([sel]) => sel).join(', ');
const HUBL_ALL_RE = /\{\{[^<]*?\}\}|\{%[^<]*?%\}|\{#[^<]*?#\}/g;

// Eine woertliche Klammer schreibt der Push als Entity (`&#123;{`). Geparst
// waere sie ein `{` und saehe aus wie HubL — darum vor dem Parsen durch ein
// Zeichen aus der Private Use Area ersetzt und beim Ausgeben zurueck.
const LBRACE_ENTITY_RE = /&#123;|&#x0*7b;|&lbrace;|&lcub;/gi;
const LBRACE_MARK = '\uE000';
function _parseRaw(rawHtml) {
  return parseHTML(`<!doctype html><html><body>${rawHtml.replace(LBRACE_ENTITY_RE, LBRACE_MARK)}</body></html>`).document;
}
const _unmark = (s) => s.replace(/\uE000/g, '&#123;');

// Traegt der Knoten etwas, das die App uebernimmt (Text, Bild, Tabelle,
// Trennlinie)? Unuebernehmbares und HubL zaehlen nicht.
function _isAppContent(node) {
  if (node.nodeType === 3) return !!(node.textContent || '').replace(HUBL_ALL_RE, '').trim();
  if (node.nodeType !== 1) return false;
  if (node.matches(LOSSY_ANY_SEL)) return false;
  if (/^(IMG|HR|TABLE)$/.test(node.tagName)) return true;
  const c = node.cloneNode(true);
  for (const x of Array.from(c.querySelectorAll(LOSSY_ANY_SEL))) x.remove();
  if (c.querySelector('img, hr, table')) return true;
  return !!(c.textContent || '').replace(HUBL_ALL_RE, '').replace(/\u00a0/g, ' ').trim();
}

function _hasLossy(node) {
  if (node.nodeType === 3) return HUBL_RE.test(node.textContent || '');
  if (node.nodeType !== 1) return false;
  return node.matches(LOSSY_ANY_SEL) || !!node.querySelector(LOSSY_ANY_SEL) || HUBL_RE.test(node.textContent || '');
}

/** Knoten des Rands am Ende (oberste Ebene), leer, wenn dort nichts
 *  Unuebernehmbares steht. */
function _tailNodes(body) {
  const nodes = Array.from(body.childNodes);
  let i = nodes.length;
  while (i > 0 && !_isAppContent(nodes[i - 1])) i--;
  const tail = nodes.slice(i);
  return tail.some(_hasLossy) ? tail : [];
}

/** Rand am Ende als woertliches HTML ('' ohne Rand) — der Push haengt ihn an.
 *  `skipKeys`: CTAs, die der Push schon als Platzhalter aus dem Abschnitt
 *  schreibt (lib/hubspot-html/cta.js#ctaKey) — sie stuenden sonst doppelt da. */
function hubspotPreservedTail(rawHtml, { skipKeys = null } = {}) {
  if (typeof rawHtml !== 'string' || !rawHtml.trim()) return '';
  let tail = _tailNodes(_parseRaw(rawHtml).body);
  if (skipKeys?.size) {
    tail = tail.filter(n => !(isCtaOnlyNode(n) && skipKeys.has(ctaKey(rawOf(n)))));
    if (!tail.some(_hasLossy)) return '';
  }
  return _unmark(tail.map((n) => {
    if (n.nodeType === 1) return n.outerHTML;
    if (n.nodeType === 8) return `<!--${n.data}-->`;
    return escapeHtml(n.textContent || '');
  }).join('')).trim();
}

function _lossyIn(document, root) {
  const parts = new Set();
  for (const [sel, id] of LOSSY_SEL) {
    if (root.querySelector(sel)) parts.add(id);
  }
  // Bilder, die _imgTag nicht uebernimmt (kein https, z.B. data:/http:).
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (!/^https:\/\//i.test(String(img.getAttribute('src') || ''))) { parts.add('image-unsupported'); break; }
  }
  // Link auf einen relativen Pfad: bleibt nur Text (Ziel im Blog).
  for (const a of Array.from(root.querySelectorAll('a[href]'))) {
    const href = String(a.getAttribute('href') || '').trim();
    if (href && !LINK_OK_RE.test(href) && !HAS_SCHEME_RE.test(href) && !href.startsWith('#')) { parts.add('link-relative'); break; }
  }
  // Verbundene Zellen: die Tabelle der App kennt sie nicht.
  for (const c of Array.from(root.querySelectorAll('td, th'))) {
    if ((parseInt(c.getAttribute('colspan') || '1', 10) || 1) > 1
      || (parseInt(c.getAttribute('rowspan') || '1', 10) || 1) > 1) { parts.add('table-span'); break; }
  }
  // Meta-Feld (Autor, Datum … als Modul im Text): faellt beim Import weg.
  for (const m of Array.from(root.querySelectorAll('.hs_cos_wrapper_meta_field'))) {
    if ((m.textContent || '').replace(/\u00a0/g, ' ').trim()) { parts.add('hs-module'); break; }
  }
  // Sprungmarke an einer Ueberschrift, die die Allowlist nicht traegt.
  for (const h of Array.from(root.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]'))) {
    const id = String(h.getAttribute('id') || '');
    if (id && !SAFE_ID_RE.test(id)) { parts.add('format:anchor'); break; }
  }
  const walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent || '';
    if (HUBL_CTA_RE.test(t)) parts.add('hs-cta');
    else if (HUBL_FORM_RE.test(t)) parts.add('hs-form');
    else if (HUBL_RE.test(t)) parts.add('hs-module');
  }
  return [...parts];
}

/** IDs der Elemente, die der Rundweg HubSpot → App → HubSpot verliert. */
function hubspotLossyParts(rawHtml) {
  if (typeof rawHtml !== 'string' || !rawHtml.trim()) return [];
  const document = _parseRaw(rawHtml);
  return _lossyIn(document, document.body);
}

/** Wie hubspotLossyParts, aber ohne den Rand am Ende, den der Push erhaelt,
 *  und ohne CTA-Bloecke, die als Platzhalter im Abschnitt reisen
 *  (lib/hubspot-html/cta.js): das, was ein Push im Entwurf tatsaechlich
 *  loeschte (Push-Sperre). Ob der Abschnitt die Platzhalter auch traegt, prueft
 *  der Adapter (hubspotEmbeddableCtaKeys gegen embedCtaKeys). */
function hubspotLockedParts(rawHtml) {
  if (typeof rawHtml !== 'string' || !rawHtml.trim()) return [];
  const document = _parseRaw(rawHtml);
  for (const n of _tailNodes(document.body)) n.remove();
  extractCtaBlocks(document);
  for (const hr of Array.from(document.querySelectorAll('hr[data-sw-cta]'))) hr.remove();
  return _lossyIn(document, document.body);
}

/** Schluessel der CTA-Bloecke ausserhalb des Rands am Ende — die, die ein Push
 *  nur erhaelt, wenn der Abschnitt sie als Platzhalter traegt. */
function hubspotEmbeddableCtaKeys(rawHtml) {
  if (typeof rawHtml !== 'string' || !rawHtml.trim()) return [];
  const document = _parseRaw(rawHtml);
  for (const n of _tailNodes(document.body)) n.remove();
  return extractCtaBlocks(document).map(ctaKey);
}

/** `src` aller Bilder eines HubSpot-Bodys (in Dokument-Reihenfolge). */
function hubspotImageSrcs(rawHtml) {
  if (typeof rawHtml !== 'string' || !rawHtml.trim()) return [];
  const { document } = parseHTML(`<!doctype html><html><body>${rawHtml}</body></html>`);
  return Array.from(document.querySelectorAll('img'))
    .map(img => String(img.getAttribute('src') || '').trim())
    .filter(src => /^https:\/\//i.test(src));
}

module.exports = { hubspotLossyParts, hubspotLockedParts, hubspotPreservedTail, hubspotImageSrcs, hubspotEmbeddableCtaKeys };
