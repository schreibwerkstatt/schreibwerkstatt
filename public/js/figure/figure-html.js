// Abbildungs-Block im Seiten-HTML — SSoT fuer Markup, Selektoren, das Auslesen
// und das Zurueckschreiben. Jeder Pfad, der Abbildungen erzeugt, findet oder
// rendert, geht hier durch: das Slash-Menue und der Bild-Dialog im
// Notebook-Editor, der Mount ins contenteditable, die Leseansichten, der
// Share-Reader, die serverseitige Anker-Indexierung und alle Exportwege
// (HTML/EPUB/Markdown/TXT/PDF/DOCX/WP).
//
// Persistiertes Markup:
//
//   <figure data-bid="a1b2c3d4">
//     <img src="/content/page-image/42" alt="Ein Kaefer auf einem Blatt">
//     <figcaption>Der Kaefer</figcaption>
//     <p class="figure-credit">Foto: Keystone</p>
//   </figure>
//
// DREI FELDER MIT DREI AUFGABEN, und darum drei Traeger:
//
//   alt        — Ersatztext fuer alle, die das Bild nicht sehen (Screenreader,
//                EPUB-Accessibility-Metadaten, `<img>`-Fallback). Beschreibt das
//                Bild; steht NIE sichtbar im Satzspiegel.
//   figcaption — die Bildunterschrift. Text des Autors, Teil des Manuskripts,
//                Sprungziel des Querverweises, Eintrag im Abbildungsverzeichnis.
//   .figure-credit — der Bildnachweis („Foto: …", „Quelle: …"). Fachlich eine
//                eigene Angabe: im Journalismus konventionell von der Unterschrift
//                getrennt gesetzt, und im Abbildungsverzeichnis hat er nichts
//                verloren. Als Geschwister-Element der `<figcaption>` faellt er
//                aus `figcaption.textContent` von selbst heraus — die
//                Anker-Lesung (public/js/xrefs/xref-anchor.js) braucht dafuer
//                keine Ausnahme.
//
// DIE NUMMER GEHOERT NICHT IN DIE LEGENDE. In der `<figcaption>` steht der Text
// des Autors, nie „Abb. 3.2:". Die Nummer ist eine Eigenschaft des Ausgabewegs
// und entsteht bei jedem Export neu (lib/xref-render.js) — genau wie bei der
// Tabellenbeschriftung. In den Leseansichten zeigt sie ein Laufzeit-Badge, das
// nie persistiert wird (public/js/xrefs/caption-preview.js).
//
// KEIN MARKER-KLASSENNAME AM `<figure>`: jedes `<figure>` ist eine Abbildung.
// Import-Markup (DOCX/ODT/Blog) bringt `<figure>` ohne Klasse mit, und ein
// Marker haette daraus Buerger zweiter Klasse gemacht. Die Darstellung
// (Grösse, Ausrichtung) ist dagegen eine OPTIONALE Variante: ohne Klasse heisst
// volle Breite, zentriert — genau das, was jedes Import-`<figure>` schon ist.
//
//   <figure class="figure--medium figure--left">   halbe Breite, links, Text fliesst rechts
//
// Grössen (`figure--large|medium|small`) sind Bruchteile der Satzbreite
// (FIGURE_SIZE_FRACTION), damit PDF/DOCX sie in Punkt bzw. Pixel umrechnen
// koennen. Links/rechts gibt es nur unter voller Breite — ein Bild über die
// ganze Breite hat keine Seite, an die es ruecken koennte. HTML-Ausgaben
// (App, Share-Reader, EPUB, HTML-Export, Blog) lassen den Text daneben fliessen;
// PDF und DOCX ruecken das Bild nur an den Rand (kein Umfluss im Satzmodell).
// Die Klassennamen-Kopien der Server-Renderer gated tests/unit/figure-drift.test.mjs.
//
// `<img width height>` traegt die Pixelmasse des hochgeladenen Bilds: der
// Browser reserviert damit den Platz, bevor die Bytes da sind (kein Springen
// der Leseansicht beim Laden). Die Anzeigegroesse bestimmt weiterhin das CSS
// (`max-width: 100%; height: auto`).
//
// Modul ist DOM-agnostisch (Browser-DOM wie linkedom auf dem Server) — darum
// genau eine Implementierung fuer beide Seiten, serverseitig per dynamic
// import() ueber lib/esm-bridge.js geladen (Muster wie table-html.js).

import { escHtml } from '../utils/escape.js';

export const FIGURE_CAPTION_SEL = 'figcaption';

// Der Bildnachweis braucht — anders als das `<figure>` selbst — einen Marker:
// ein `<p>` in einer Abbildung koennte sonst alles sein.
export const FIGURE_CREDIT_CLASS = 'figure-credit';
export const FIGURE_CREDIT_SEL = 'p.figure-credit';

// ── Darstellung: Grösse + Ausrichtung ───────────────────────────────────────

export const FIGURE_CLASS_PREFIX = 'figure--';
/** Reihenfolge = Reihenfolge im Bild-Dialog. `full` ist der Default (keine Klasse). */
export const FIGURE_SIZES = ['full', 'large', 'medium', 'small'];
/** `center` ist der Default (keine Klasse). */
export const FIGURE_ALIGNS = ['center', 'left', 'right'];
/** Anteil an der Satz- bzw. Spaltenbreite. */
export const FIGURE_SIZE_FRACTION = { full: 1, large: 0.75, medium: 0.5, small: 0.33 };

/** Grösse/Ausrichtung auf gueltige Werte ziehen. Volle Breite ist immer zentriert. */
export function normalizeFigureLayout({ size = 'full', align = 'center' } = {}) {
  const s = FIGURE_SIZES.includes(size) ? size : 'full';
  const a = s !== 'full' && FIGURE_ALIGNS.includes(align) ? align : 'center';
  return { size: s, align: a };
}

/** Klassen einer Darstellung (ohne Defaults). */
export function figureLayoutClasses(layout) {
  const { size, align } = normalizeFigureLayout(layout);
  const out = [];
  if (size !== 'full') out.push(FIGURE_CLASS_PREFIX + size);
  if (align !== 'center') out.push(FIGURE_CLASS_PREFIX + align);
  return out;
}

/** Darstellung einer bestehenden Abbildung aus ihren Klassen. */
export function figureLayout(el) {
  const cls = String(el?.getAttribute?.('class') || '').split(/\s+/);
  const pick = (list, dflt) => list.find((v) => v !== dflt && cls.includes(FIGURE_CLASS_PREFIX + v)) || dflt;
  return normalizeFigureLayout({ size: pick(FIGURE_SIZES, 'full'), align: pick(FIGURE_ALIGNS, 'center') });
}

/** Darstellung an `el` setzen; fremde Klassen bleiben. true = geaendert. */
function _applyLayout(el, layout) {
  const own = new Set([...FIGURE_SIZES, ...FIGURE_ALIGNS].map((v) => FIGURE_CLASS_PREFIX + v));
  const before = String(el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
  const next = [...before.filter((c) => !own.has(c)), ...figureLayoutClasses(layout)];
  if (next.join(' ') === before.join(' ')) return false;
  if (next.length) el.setAttribute('class', next.join(' '));
  else el.removeAttribute('class');
  return true;
}

/** Positive ganze Pixelzahl oder null. */
function _px(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Auf eine Zeile normalisierter Klartext. */
function _normText(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** Markup einer Abbildung aus dem Modell.
 *
 *  `src` ist Pflicht — ohne Bild keine Abbildung. Die `<figcaption>` wird immer
 *  angelegt (auch leer): sie ist der Schreibplatz fuer die Unterschrift, und
 *  ohne sie haette der Autor im Editor keinen Caret-Slot dafuer. Der
 *  Bildnachweis entsteht nur, wenn er gefuellt ist — ein leerer Absatz im
 *  Manuskript waere ein Artefakt. `width`/`height` (Pixel) nur, wenn beide
 *  bekannt sind. */
export function buildFigureHtml({
  src, alt = '', caption = '', credit = '', width = null, height = null, size = 'full', align = 'center',
} = {}) {
  const url = String(src || '').trim();
  if (!url) return '';
  const a = _normText(alt);
  const cap = String(caption ?? '');
  const cred = _normText(credit);
  const w = _px(width);
  const h = _px(height);
  const dims = w && h ? ` width="${w}" height="${h}"` : '';
  const cls = figureLayoutClasses({ size, align });
  const parts = [cls.length ? `<figure class="${cls.join(' ')}">` : '<figure>'];
  parts.push(`<img src="${escHtml(url)}" alt="${escHtml(a)}"${dims}>`);
  parts.push(`<figcaption>${cap ? escHtml(cap) : '<br>'}</figcaption>`);
  if (cred) parts.push(`<p class="${FIGURE_CREDIT_CLASS}">${escHtml(cred)}</p>`);
  parts.push('</figure>');
  return parts.join('');
}

/** Ist `el` eine Abbildung? */
export function isFigureEl(el) {
  return !!el && el.nodeType === 1 && el.tagName === 'FIGURE';
}

/** Naechstliegende Abbildung ab `node` aufwaerts, innerhalb von `root`. */
export function closestFigureEl(node, root) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  while (el && el !== root) {
    if (isFigureEl(el)) return el;
    el = el.parentElement;
  }
  return null;
}

/** Modell einer bestehenden Abbildung — die Form, die der Bild-Dialog bearbeitet.
 *
 *  Die Unterschrift kommt bewusst NICHT mit: sie wird im Manuskript direkt
 *  getippt, nicht im Dialog. Wer sie hier mitfuehrte, muesste sie beim
 *  Uebernehmen zurueckschreiben und wuerde dabei Auszeichnung, Quellen-Chips und
 *  Querverweise in der Legende plattdruecken.
 *
 *  Nimmt auch ein freistehendes `<img>` (Blog-/Office-Import ohne `<figure>`):
 *  `bare: true`, ohne Nachweis, volle Breite. Erst `wrapImageInFigure` macht
 *  daraus eine Abbildung. */
export function figureModel(el) {
  if (_isBareImg(el)) {
    return { src: el.getAttribute('src') || '', alt: el.getAttribute('alt') || '', credit: '', size: 'full', align: 'center', bare: true };
  }
  if (!isFigureEl(el)) return null;
  const img = el.querySelector('img');
  const credit = el.querySelector(FIGURE_CREDIT_SEL);
  return {
    src: img?.getAttribute('src') || '',
    alt: img?.getAttribute('alt') || '',
    credit: credit ? _normText(credit.textContent) : '',
    ...figureLayout(el),
    bare: false,
  };
}

function _isBareImg(el) {
  return !!el && el.nodeType === 1 && el.tagName === 'IMG' && !el.closest?.('figure');
}

/** Freistehendes `<img>` in eine Abbildung setzen (in-place) und sie liefern.
 *  Steht das Bild allein in seinem Absatz (so legt html-clean ein Top-Level-
 *  `<img>` ab), ersetzt die Abbildung den Absatz; sonst kommt sie hinter den
 *  Block, in dem das Bild stand. `root` = Grenze, ueber die nicht gesucht wird. */
export function wrapImageInFigure(img, root) {
  if (!_isBareImg(img)) return isFigureEl(img) ? img : null;
  const doc = img.ownerDocument || globalThis.document;
  const fig = doc.createElement('figure');
  const cap = doc.createElement('figcaption');
  cap.appendChild(doc.createElement('br'));
  let block = img.parentElement;
  while (block && block !== root && block.parentElement !== root) block = block.parentElement;
  const host = img.parentElement;
  const alone = host && host !== root && host.tagName === 'P'
    && Array.from(host.childNodes).every((n) => n === img || (n.nodeType === 3 && !n.textContent.trim()) || n.nodeName === 'BR');
  if (alone) {
    host.replaceWith(fig);
  } else if (block && block !== root) {
    block.insertAdjacentElement('afterend', fig);
  } else {
    img.insertAdjacentElement('beforebegin', fig);
  }
  fig.appendChild(img);
  fig.appendChild(cap);
  return fig;
}

/** Ersatztext, Bildnachweis und Darstellung einer bestehenden Abbildung setzen
 *  (in-place). Fehlt `size`/`align` im Patch, bleibt die Darstellung.
 *
 *  Der Bildnachweis steht immer als LETZTES Kind der Abbildung — hinter der
 *  Legende, wie er auch gesetzt wird. Ein leerer Nachweis entfernt das Element,
 *  statt es leer stehen zu lassen. Ein freistehendes `<img>` traegt nur den
 *  Ersatztext (siehe `wrapImageInFigure`).
 *
 *  @returns {boolean} true, wenn sich etwas geaendert hat. */
export function applyFigureMeta(el, { alt = '', credit = '', size, align } = {}) {
  if (_isBareImg(el)) return _setAlt(el, alt);
  if (!isFigureEl(el)) return false;
  const doc = el.ownerDocument || globalThis.document;
  let changed = false;

  const img = el.querySelector('img');
  if (img && _setAlt(img, alt)) changed = true;
  if (size !== undefined || align !== undefined) {
    const cur = figureLayout(el);
    if (_applyLayout(el, { size: size ?? cur.size, align: align ?? cur.align })) changed = true;
  }

  const next = _normText(credit);
  let node = el.querySelector(FIGURE_CREDIT_SEL);
  if (!next) {
    if (node) { node.remove(); changed = true; }
    return changed;
  }
  if (!node) {
    node = doc.createElement('p');
    node.className = FIGURE_CREDIT_CLASS;
    el.appendChild(node);
    changed = true;
  }
  if (_normText(node.textContent) !== next) {
    node.textContent = next;
    changed = true;
  }
  return changed;
}

function _setAlt(img, alt) {
  const next = _normText(alt);
  if ((img.getAttribute('alt') || '') === next) return false;
  img.setAttribute('alt', next);
  return true;
}

// ── Editor-Laufzeit ─────────────────────────────────────────────────────────

/** Bildnachweise im contenteditable atomar machen: der Caret springt darueber,
 *  bearbeitet wird ausschliesslich im Bild-Dialog.
 *
 *  Warum nicht frei tippbar, obwohl die Legende daneben es ist: der Nachweis ist
 *  ein Feld mit fester Rolle, kein Fliesstext. Frei bearbeitbar waere er beim
 *  ersten Backspace an seiner Blockgrenze mit der Legende verschmolzen — und
 *  Chromium baeckt dabei die berechneten CSS-Werte als Inline-`style` ein, was
 *  nach der harten Regel „Styles nur in public/css" nicht in die Persistenz darf
 *  (dieselbe Begruendung wie bei Tabelle und Diagramm).
 *
 *  Die `<figcaption>` bleibt bewusst frei bearbeitbar: sie ist Manuskripttext
 *  und traegt Auszeichnung, Quellen-Chips und Querverweise.
 *
 *  Setzt nur Laufzeit-Attribute; `contenteditable` wird beim Speichern von
 *  lib/html-clean.js gestrippt und ist nie persistiert. */
export function markFiguresAtomic(root) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll(FIGURE_CREDIT_SEL)) {
    el.setAttribute('contenteditable', 'false');
  }
}
