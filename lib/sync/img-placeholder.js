'use strict';
// Bildplatzhalter im Blog-Push (HubSpot + WordPress). Markup-SSoT:
// public/js/figure/img-placeholder-html.js — hier nur, was der Sync damit tut:
//
//   Push:   jeder Platzhalter bekommt vorne ein fettes Label in der Buchsprache
//           («🖼️ Bild einfügen:»), damit er im Entwurf drueben als Arbeitsauftrag
//           auffaellt. Die Klasse bleibt am Absatz (beide Serializer).
//   Zurueck: das Label faellt wieder weg (`stripImgPlaceholderLabels`, aufgerufen
//           von lib/hubspot-html.js und lib/wp-html.js) — sonst stuende es nach
//           „HubSpot übernehmen" bzw. dem Pull im Abschnittstext, und der naechste
//           Push setzte ein zweites davor.
//   Veroeffentlichen: abgewiesen, solange ein Platzhalter im Abschnitt steht
//           (`imgPlaceholderBlocksPublish`) — ein Hinweis an den Autor darf nicht
//           live gehen. Der Entwurfs-Push bleibt erlaubt: dort ist er gewollt.

const { parseHTML } = require('linkedom');
const { tServer } = require('../i18n-server');
const {
  IMG_PLACEHOLDER_SEL, hasImgPlaceholder,
} = require('../../public/js/figure/img-placeholder-html.js');

const LABEL_KEY = 'blog.imgPlaceholder.label';

/** Label vor jeden Platzhalter setzen (Push). `locale` = Buchsprache. */
function labelImgPlaceholders(html, locale) {
  if (!hasImgPlaceholder(html)) return html;
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  const root = document.getElementById('r');
  const label = tServer(LABEL_KEY, locale);
  for (const p of root.querySelectorAll(IMG_PLACEHOLDER_SEL)) {
    const strong = document.createElement('strong');
    strong.textContent = label;
    p.insertBefore(document.createTextNode(' '), p.firstChild);
    p.insertBefore(strong, p.firstChild);
  }
  return root.innerHTML;
}

/** Label wieder entfernen (Zuruecklesen). Arbeitet auf einem geparsten Baum:
 *  ein fuehrendes `<strong>` im Platzhalter ist das Label des Pushs — der
 *  Platzhalter selbst traegt nur Klartext. */
function stripImgPlaceholderLabels(root) {
  if (!root?.querySelectorAll) return;
  for (const p of root.querySelectorAll(IMG_PLACEHOLDER_SEL)) {
    let first = p.firstChild;
    while (first && first.nodeType === 3 && !first.textContent.trim()) first = first.nextSibling;
    if (!first || first.nodeType !== 1 || !/^(STRONG|B)$/.test(first.tagName)) continue;
    const after = first.nextSibling;
    first.remove();
    if (after && after.nodeType === 3) after.textContent = after.textContent.replace(/^\s+/, '');
    // Vorlaufender Leerraum vor dem Label ebenso.
    while (p.firstChild && p.firstChild.nodeType === 3 && !p.firstChild.textContent.trim()) p.firstChild.remove();
  }
}

/** Darf dieser Abschnitt veroeffentlicht werden? Nein, solange ein
 *  Platzhalter drinsteht. `publish`: Push-Modus (truthy = veroeffentlichen
 *  oder planen). */
function imgPlaceholderBlocksPublish({ publish, html }) {
  return !!publish && hasImgPlaceholder(html);
}

module.exports = { labelImgPlaceholders, stripImgPlaceholderLabels, imgPlaceholderBlocksPublish, LABEL_KEY };
