// Bildplatzhalter im Seiten-HTML — SSoT fuer Markup, Selektoren und das Auslesen.
// Jeder Pfad, der Platzhalter erzeugt, findet oder umsetzt, geht hier durch:
// Einfuegen im Notebook-Editor (Slash-Menue, nur Buchtyp journalismus/blog),
// Mount ins contenteditable, Blog-Push (HubSpot + WordPress) samt Zuruecklesen
// und die Veroeffentlichen-Sperre (lib/sync/img-placeholder.js).
//
// Persistiertes Markup:
//   <p class="img-placeholder">Prozessgrafik Wertstrom (SVG aus Claude)</p>
//
// Zweck: ein Hinweis «hier kommt ein Bild hin», das der Autor erst im Blog
// (HubSpot/WordPress) einsetzt — etwa ein SVG, das die App nicht hochladen
// kann. Der Text ist die Beschreibung des fehlenden Bilds.
//
// Warum `<p>` und kein eigenes Tag: ein Absatz ist ueberall durchgereicht
// (html-clean, Block-IDs, Exporter, beide Blog-Serializer) und faellt ohne
// Sonderbehandlung auf seinen Text zurueck — die richtige Degradation fuer
// einen Hinweis. Kein `<figure>`: eine Figur zaehlte als Abbildung (Nummer,
// Abbildungsverzeichnis) und wuerde vom HubSpot-Import entpackt.
//
// Bewusst NICHT im persistierten Markup: `contenteditable="false"`. Das setzt
// der Notebook-Editor beim Mount (markImgPlaceholdersAtomic), und beide
// Bereinigungsschichten strippen es wieder. Atomar, weil ein Absatz mit
// eigener Optik beim Merge ueber seine Grenze Inline-`style` einbaeckt
// (harte Regel „Loeschen an Blockgrenzen"); bearbeitet wird per Klick.
//
// Modul ist DOM-agnostisch (Browser-DOM wie linkedom auf dem Server); der
// Server laedt es synchron ueber lib/img-placeholder.js.

import { escHtml } from '../utils/escape.js';

export const IMG_PLACEHOLDER_CLASS = 'img-placeholder';
export const IMG_PLACEHOLDER_SEL = `p.${IMG_PLACEHOLDER_CLASS}`;
// Eine Bildbeschreibung, kein Absatz Fliesstext.
export const IMG_PLACEHOLDER_MAX_CHARS = 300;

/** Ist `el` ein Bildplatzhalter? */
export function isImgPlaceholderEl(el) {
  return !!el && el.tagName === 'P' && !!el.classList?.contains?.(IMG_PLACEHOLDER_CLASS);
}

/** Naechster Bildplatzhalter ab `node` aufwaerts (Textknoten erlaubt). */
export function closestImgPlaceholderEl(node, root = null) {
  const el = node && node.nodeType === 3 ? node.parentNode : node;
  const hit = el?.closest?.(IMG_PLACEHOLDER_SEL);
  if (!hit) return null;
  if (root && (hit === root || !root.contains(hit))) return null;
  return hit;
}

/** Beschreibung eines Platzhalters (Klartext, Leerraum zusammengefasst). */
export function imgPlaceholderText(el) {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

/** Beschreibung normalisieren: einzeilig, gedeckelt. */
export function normalizeImgPlaceholderText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, IMG_PLACEHOLDER_MAX_CHARS);
}

/** Markup fuer einen Platzhalter. Einziger Erzeuger — kein Konsument baut den
 *  `<p class="img-placeholder">`-String selbst zusammen. */
export function buildImgPlaceholderHtml(text) {
  return `<p class="${IMG_PLACEHOLDER_CLASS}">${escHtml(normalizeImgPlaceholderText(text))}</p>`;
}

/** Im Editor atomar machen (Laufzeit-Attribut, nie persistiert). */
export function markImgPlaceholdersAtomic(root) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll(IMG_PLACEHOLDER_SEL)) {
    el.setAttribute('contenteditable', 'false');
  }
}

// Klassenliste mit `img-placeholder` an einem `<p>` — fuer den Schnelltest auf
// rohem HTML (Server, ohne zu parsen). Beide Anfuehrungszeichen-Formen.
const HAS_RE = new RegExp(`<p\\b[^>]*\\bclass\\s*=\\s*(["'])(?:(?!\\1).)*\\b${IMG_PLACEHOLDER_CLASS}\\b`, 'i');

/** Traegt das HTML mindestens einen Bildplatzhalter? */
export function hasImgPlaceholder(html) {
  return HAS_RE.test(String(html || ''));
}
