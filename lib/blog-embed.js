'use strict';
// Platzhalter fuer ein Blog-Element, das die App nicht darstellt, aber an
// seiner Stelle im Abschnitt halten muss — heute die HubSpot-CTA mitten im
// Post (lib/hubspot-html/cta.js). Markup-SSoT:
//
//   <hr class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="{{ cta('…') }}">
//
// Warum ein `<hr>`: es uebersteht jeden Reinigungsschritt (lib/html-clean.js
// zaehlt es zu den Struktur-Blaettern), bekommt eine Block-ID, ist in allen
// drei Editoren schon ein unteilbarer Block und traegt keinen Text — LanguageTool,
// Vorlesen, Statistik und die KI-Pfade sehen nichts. `data-embed-raw` ist das
// woertliche Blog-Markup; der Push schreibt es zurueck, die App liest es nie
// als HTML. Das Aussehen im Editor liefert manuscript-content.css (Klassenname
// dort bewusst kopiert, CSS kann diese Konstante nicht lesen).
//
// Ausgabewege (Export, PDF, Share-Reader) haben keinen Blog dahinter: dort
// faellt der Platzhalter weg (stripBlogEmbeds), sonst stuende eine Trennlinie
// im Buch.

const EMBED_CLASS = 'blog-embed';
const EMBED_KIND_ATTR = 'data-embed-kind';
const EMBED_RAW_ATTR = 'data-embed-raw';

// Ende eines Start-Tags ab `from`, Attributwerte in Anfuehrungszeichen
// uebersprungen: ein Browser serialisiert `<`/`>` in Attributen unescapet, und
// der Rohwert einer gerenderten CTA enthaelt Tags.
function _tagEnd(html, from) {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}
const _CLASS_RE = /\bclass\s*=\s*("([^"]*)"|'([^']*)')/i;
const _isEmbedTag = (tag) => {
  const m = _CLASS_RE.exec(tag.replace(/\b(data-embed-raw)\s*=\s*("[^"]*"|'[^']*')/i, ''));
  return !!m && (m[2] ?? m[3] ?? '').split(/\s+/).includes(EMBED_CLASS);
};

/** Platzhalter-Markup fuer ein Blog-Element. `escAttr` escapet den Rohwert. */
function buildBlogEmbedHtml(kind, raw, escAttr) {
  return `<hr class="${EMBED_CLASS}" ${EMBED_KIND_ATTR}="${escAttr(kind)}" ${EMBED_RAW_ATTR}="${escAttr(raw)}">`;
}

/** Ist das Element ein Platzhalter? (DOM-Knoten, linkedom oder Browser) */
function isBlogEmbedEl(el) {
  return !!(el && el.nodeType === 1 && el.tagName === 'HR' && el.classList?.contains(EMBED_CLASS));
}

/** Platzhalter aus einem HTML-String entfernen (Ausgabewege ohne Blog). */
function stripBlogEmbeds(html) {
  if (typeof html !== 'string' || html.indexOf(EMBED_CLASS) === -1) return html;
  let out = '';
  let pos = 0;
  const re = /<hr\b/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const end = _tagEnd(html, m.index + 3);
    if (end === -1) break;
    if (_isEmbedTag(html.slice(m.index, end + 1))) {
      out += html.slice(pos, m.index);
      pos = end + 1;
    }
    re.lastIndex = end + 1;
  }
  return pos ? out + html.slice(pos) : html;
}

/** Wie stripBlogEmbeds, ueber die Seiten-Gruppen eines Export-Bundles. */
function stripBlogEmbedsInGroups(groups) {
  if (!Array.isArray(groups)) return groups;
  return groups.map((g) => {
    const pages = (g.pages || []).map((x) => {
      const html = x?.pd?.html;
      const next = stripBlogEmbeds(html);
      return next === html ? x : { ...x, pd: { ...x.pd, html: next } };
    });
    return { ...g, pages };
  });
}

module.exports = {
  EMBED_CLASS, EMBED_KIND_ATTR, EMBED_RAW_ATTR,
  buildBlogEmbedHtml, isBlogEmbedEl, stripBlogEmbeds, stripBlogEmbedsInGroups,
};
