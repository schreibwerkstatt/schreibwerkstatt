'use strict';
// HubSpot-CTA als Platzhalter im Abschnitt (Markup: lib/blog-embed.js).
//
// Ein Block, der nur eine CTA traegt — HubL `{{ cta('…') }}` in einem Absatz
// oder der gerenderte `.hs-cta-wrapper` —, wird beim Zuruecklesen zu einem
// Platzhalter an derselben Stelle; der Push schreibt sein Rohmarkup woertlich
// zurueck. So sperrt eine CTA mitten im Post den Push nicht mehr. Eine CTA
// mitten in einem Satz (neben Text im selben Absatz) bleibt ein Verlust und
// sperrt weiter (./lossy.js).
//
// Wiedererkennung ueber `ctaKey`: die GUID der CTA (HubL-Argument, Wrapper-ID
// oder `hbspt.cta.load`), sonst das Rohmarkup ohne Leerraum-Unterschiede.

const { parseHTML } = require('linkedom');
const { EMBED_CLASS, EMBED_KIND_ATTR, EMBED_RAW_ATTR } = require('../blog-embed');

const CTA_KIND = 'hs-cta';
const CTA_SEL = '.hs-cta-wrapper, .hs-cta-img, [class*="hs-cta-"]';
// HubL-CTA in einem Textstueck, auch mehrere hintereinander.
const HUBL_CTA_ONLY_RE = /^(?:\s|\u00a0)*(?:(?:\{\{\s*cta\s*\([^<]*?\)\s*\}\}|\{%\s*cta\b[^<]*?%\})(?:\s|\u00a0)*)+$/i;
const HUBL_CTA_ANY_RE = /\{\{\s*cta\s*\(|\{%\s*cta\b/i;
// Eine woertliche Klammer schreibt der Push als Entity (`&#123;{`); geparst
// saehe sie aus wie HubL. Gleicher Kniff wie ./lossy.js.
const LBRACE_ENTITY_RE = /&#123;|&#x0*7b;|&lbrace;|&lcub;/gi;
const LBRACE_MARK = '\uE000';
const parseMarked = (raw) => parseHTML(`<!doctype html><html><body>${String(raw).replace(LBRACE_ENTITY_RE, LBRACE_MARK)}</body></html>`).document;
const unmark = (s) => String(s).replace(/\uE000/g, '&#123;');

/** Traegt der Knoten ausschliesslich eine oder mehrere CTAs (plus Leerraum,
 *  Kommentare, leere Huellen)? */
function isCtaOnlyNode(node) {
  if (!node) return false;
  if (node.nodeType === 3) return HUBL_CTA_ONLY_RE.test(node.textContent || '');
  if (node.nodeType !== 1) return false;
  if (/^(IMG|HR|TABLE|UL|OL|BLOCKQUOTE|PRE|FIGURE|IFRAME|VIDEO|FORM|H[1-6])$/.test(node.tagName)) return false;
  const c = node.cloneNode(true);
  const wrappers = Array.from(c.querySelectorAll(CTA_SEL));
  if (node.matches(CTA_SEL)) return true;
  for (const w of wrappers) w.remove();
  // Der Lade-Aufruf der gerenderten CTA steht oft neben dem Wrapper.
  if (wrappers.length) for (const s of Array.from(c.querySelectorAll('script, noscript'))) s.remove();
  const text = (c.textContent || '').replace(/\u00a0/g, ' ');
  const hasHubl = HUBL_CTA_ANY_RE.test(text);
  if (!wrappers.length && !hasHubl) return false;
  if (c.querySelector('img, hr, table, iframe, video, audio, form, svg, canvas')) return false;
  return hasHubl ? HUBL_CTA_ONLY_RE.test(text) : !text.trim();
}

/** Rohmarkup eines Knotens (Elemente woertlich, Text escapet wie im Post). */
function rawOf(node) {
  if (node.nodeType === 1) return unmark(node.outerHTML);
  return unmark(String(node.textContent || '').trim());
}

/** Wiedererkennungsschluessel einer CTA (aus ihrem Rohmarkup). */
function ctaKey(raw) {
  const s = String(raw || '');
  const m = /cta\s*\(\s*['"]([^'"]+)['"]/i.exec(s)
    || /hs-cta-wrapper-([0-9a-f-]{8,})/i.exec(s)
    || /hbspt\.cta\.load\s*\([^,]*,\s*['"]([^'"]+)['"]/i.exec(s)
    || /hs-cta-([0-9a-f]{8}-[0-9a-f-]{20,})/i.exec(s);
  return m ? `cta:${m[1].toLowerCase()}` : `raw:${s.replace(/\s+/g, ' ').trim()}`;
}

/** Ist ein Rohwert (aus `data-embed-raw`) wirklich nur eine CTA? Der Push
 *  schreibt nur so etwas zurueck — ein Platzhalter mit beliebigem HTML waere
 *  ein Weg, fremdes Markup in den Blog zu schieben. */
function isCtaOnlyHtml(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const { body } = parseMarked(raw);
  const nodes = Array.from(body.childNodes).filter(n => n.nodeType !== 8 && !(n.nodeType === 3 && !(n.textContent || '').trim()));
  return nodes.length > 0 && nodes.every(isCtaOnlyNode);
}

/** CTA-Bloecke im geparsten Body durch Platzhalter-Knoten ersetzen. Gesucht
 *  wird auf oberster Ebene und in entpackten Containern (div/section …), nicht
 *  in Absaetzen, Listen oder Zitaten. Liefert die Rohwerte; der Platzhalter
 *  `<hr data-sw-cta="i">` traegt den Index, die Konvertierung schreibt daraus
 *  das Platzhalter-Markup (lib/hubspot-html.js). */
function extractCtaBlocks(document, root = document.body, raws = []) {
  for (const node of Array.from(root.childNodes)) {
    if (isCtaOnlyNode(node)) {
      const hr = document.createElement('hr');
      hr.setAttribute('data-sw-cta', String(raws.length));
      raws.push(rawOf(node));
      node.replaceWith(hr);
    } else if (node.nodeType === 1 && /^(DIV|SECTION|ARTICLE|SPAN)$/.test(node.tagName) && node.querySelector('p, div, section, article')) {
      extractCtaBlocks(document, node, raws);
    }
  }
  return raws;
}

/** Schluessel der CTA-Platzhalter in App-HTML. */
function embedCtaKeys(appHtml) {
  const keys = new Set();
  if (typeof appHtml !== 'string' || appHtml.indexOf(EMBED_CLASS) === -1) return keys;
  const { document } = parseHTML(`<!doctype html><html><body>${appHtml}</body></html>`);
  for (const hr of Array.from(document.querySelectorAll(`hr.${EMBED_CLASS}[${EMBED_KIND_ATTR}="${CTA_KIND}"]`))) {
    keys.add(ctaKey(hr.getAttribute(EMBED_RAW_ATTR) || ''));
  }
  return keys;
}

module.exports = {
  CTA_KIND, CTA_SEL, isCtaOnlyNode, isCtaOnlyHtml, ctaKey, rawOf, extractCtaBlocks, embedCtaKeys, parseMarked, unmark,
};

/** Schluessel aller CTA-Bloecke eines HubSpot-Bodys (z.B. des Push-Bodys). */
function hubspotCtaKeys(rawHtml) {
  if (typeof rawHtml !== 'string' || !rawHtml.trim()) return new Set();
  return new Set(extractCtaBlocks(parseMarked(rawHtml)).map(ctaKey));
}
module.exports.hubspotCtaKeys = hubspotCtaKeys;
