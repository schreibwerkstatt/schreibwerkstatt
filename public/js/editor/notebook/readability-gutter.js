// Lesbarkeit je Absatz im Notebook-Editor (Edit-Modus): schmaler Ampel-Streifen
// am linken Rand neben jedem schwachen Absatz (gelb = schwer, rot = sehr schwer
// nach LIX), Werte im Tooltip, Klick springt zum nächsten schwachen Absatz.
// Regeln und Schwellen: docs/notebook-editor/schreibhilfen.md#lesbarkeit-je-absatz.
//
// Baut auf den Stilmarkierungen auf (style-marks.js) und hat KEINEN eigenen
// Text-Walker: deren Recompute liefert nach jedem Durchgang die Blöcke des
// Sichtbands samt normalisiertem Text (window-Event 'style-marks:updated'). Dieselbe
// Block-Einteilung wie der Server-Sync (lib/html-text.js#htmlToBlockLines),
// dieselbe Formel (shared/readability.js) — ein Ein-Absatz-Abschnitt zeigt so
// den Wert aus page_stats (tests/unit/readability-paragraph.test.mjs), ausser ein
// Wort läuft über eine Inline-Tag-Grenze (Server: Tag → Leerzeichen).
//
// Read-only-Dekoration wie das Steuerzeichen-Overlay (format-marks.js): eigene
// Schicht (.page-editor-readability-layer) über der Border-Box des Editors,
// nichts im contenteditable — gespeichertes HTML, Undo, LanguageTool und Zähler
// sehen den Streifen nie. Inkrementell: der Wert je Block ist an dessen Text
// gecacht (WeakMap), neu gerechnet wird nur ein geänderter Block.
//
// Aktiv nur wenn editMode && !focusActive && writing-aids.js#sectionStyleMarks().readability
// (Benutzereinstellung, Key im Stilmarkierungs-Pref) und der
// Buchtyp nicht lyrik ist (Verse ohne Satzzeichen ergeben keinen Satzwert).

import { editorHost } from '../shared/editor-host.js';
import { NORMAL_SELECTOR } from '../shared/active-editor.js';
import { textReadability, readabilityLevel } from '../../shared/readability.js';
import { collectStyleRuns } from './style-marks.js';
import { sectionStyleMarks } from '../../writing-aids.js';
import { tRaw } from '../../i18n.js';
import { formatNumber } from '../../utils/format.js';

const LAYER_SEL = '.page-editor-readability-layer';
const NO_READABILITY_BUCHTYPEN = new Set(['lyrik']);

// Wert je Block, an den Text gebunden: ändert sich der Text nicht, wird nicht
// neu gerechnet (Scroll, Resize, Tippen in einem anderen Block).
const _cache = new WeakMap();
// Streifen → sein Absatz (für den Klick-Sprung).
const _stripeBlock = new WeakMap();

function blockReadability(el, text, language) {
  const hit = _cache.get(el);
  if (hit && hit.text === text && hit.language === language) return hit.r;
  const r = textReadability(text, language);
  _cache.set(el, { text, language, r });
  return r;
}

function editorEl() { return document.querySelector(NORMAL_SELECTOR); }

function layerFor(editEl) {
  return editEl?.parentElement?.querySelector(LAYER_SEL) || null;
}

export function readabilityGutterActive(app = editorHost()) {
  if (!app?.editMode || app.focusActive) return false;
  if (!sectionStyleMarks()?.readability) return false;
  const typ = typeof app.currentBuchtyp === 'function' ? app.currentBuchtyp() : null;
  return !NO_READABILITY_BUCHTYPEN.has(typ);
}

function bookLanguage(app) {
  return app?.citationLangForCurrentBook || 'de';
}

function tipText(r, level, app) {
  const loc = app?.$store?.shell?.uiLocale;
  return tRaw(level === 'bad' ? 'readability.tip.bad' : 'readability.tip.warn', {
    lix: formatNumber(r.lix, loc, 1),
    flesch: formatNumber(r.flesch, loc, 1),
    words: formatNumber(r.words, loc, 0),
  });
}

/** Alle schwer lesbaren Absätze des Abschnitts in Leserichtung (nicht nur das
 *  Sichtband): Klick-Sprung und Zähler im «Stil»-Menü. */
function weakParagraphs(editEl, app) {
  const language = bookLanguage(app);
  const runs = collectStyleRuns(Array.from(editEl.children));
  return runs.blocks
    .map(b => ({ el: b.el, text: runs.text.slice(b.start, b.end) }))
    .filter(({ el, text }) => {
      const level = readabilityLevel(blockReadability(el, text, language), language);
      return level === 'warn' || level === 'bad';
    })
    .map(b => b.el);
}

export const readabilityGutterMethods = {
  /** Anzahl schwer lesbarer Absätze im Abschnitt (0, wenn die Ampel aus ist). */
  weakParagraphCount() {
    const app = editorHost();
    const editEl = editorEl();
    return editEl && readabilityGutterActive(app) ? weakParagraphs(editEl, app).length : 0;
  },

  /** «Stil»-Menü: nächster schwer lesbarer Absatz nach dem Caret. */
  jumpToWeakParagraphFromCaret() {
    const node = window.getSelection()?.focusNode;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return this.jumpToNextWeakParagraph(el && editorEl()?.contains(el) ? el : null);
  },

  // Event-Handler (in init() der Notebook-Karte verdrahtet): `detail.blocks` =
  // [{ el, text }] des Sichtbands. Leere Liste = Stilmarkierungen abgeschaltet.
  _onStyleMarksUpdated(e) {
    this._readabilityBlocks = e?.detail?.blocks || [];
    this._renderReadabilityGutter();
  },

  // Scroll im Editor (init() der Notebook-Karte): die Schicht liegt über dem
  // Editor und scrollt nicht mit, darum wandert die Spur im selben Frame nach.
  // Neu gezeichnet wird erst mit dem nächsten Band der Stilmarkierungen.
  _onReadabilityScroll(e) {
    const editEl = e.target;
    if (!editEl?.matches?.(NORMAL_SELECTOR)) return;
    const track = layerFor(editEl)?.firstElementChild;
    if (track) track.style.transform = `translateY(${this._readabilityScrollTop - editEl.scrollTop}px)`;
  },

  // Delegierter Klick (init() der Notebook-Karte): Klick auf einen Streifen
  // springt zum nächsten schwachen Absatz nach dessen Absatz.
  _onReadabilityStripeClick(e) {
    const stripe = e.target?.closest?.('.readability-stripe');
    const from = stripe && _stripeBlock.get(stripe);
    if (!from) return;
    e.preventDefault();
    this.jumpToNextWeakParagraph(from);
  },

  _renderReadabilityGutter() {
    const app = editorHost();
    const editEl = editorEl();
    const layer = layerFor(editEl);
    if (!layer) return;
    const blocks = this._readabilityBlocks || [];
    if (!readabilityGutterActive(app) || !blocks.length) {
      layer.replaceChildren();
      layer.hidden = true;
      return;
    }
    // Schicht exakt über die Border-Box des Editors (offsetParent =
    // .page-editor-wrap), wie das Steuerzeichen-Overlay; overflow:hidden clippt
    // Streifen, die durch den internen Scroll aus dem Fenster laufen.
    layer.style.left = editEl.offsetLeft + 'px';
    layer.style.top = editEl.offsetTop + 'px';
    layer.style.width = editEl.offsetWidth + 'px';
    layer.style.height = editEl.offsetHeight + 'px';
    layer.hidden = false;

    const editRect = editEl.getBoundingClientRect();
    const language = bookLanguage(app);
    const track = document.createElement('div');
    track.className = 'readability-track';
    this._readabilityScrollTop = editEl.scrollTop;
    for (const { el, text } of blocks) {
      if (!el?.isConnected || !editEl.contains(el)) continue;
      const r = blockReadability(el, text, language);
      const level = readabilityLevel(r, language);
      if (level !== 'warn' && level !== 'bad') continue; // nur schwache Absätze
      const rect = el.getBoundingClientRect();
      if (!rect.height) continue;
      const s = document.createElement('span');
      s.className = 'readability-stripe readability-stripe--' + level;
      s.style.top = (rect.top - editRect.top) + 'px';
      s.style.height = rect.height + 'px';
      s.dataset.tip = tipText(r, level, app);
      s.dataset.tipAt = 'pointer'; // Streifen ist absatzhoch: Tooltip zur Maus
      _stripeBlock.set(s, el);
      track.appendChild(s);
    }
    layer.replaceChildren(track);
  },

  /** Caret an den Anfang des nächsten schwachen Absatzes nach `fromEl` (am
   *  Ende von vorn), Absatz ins Bild. Über den ganzen Abschnitt, nicht nur das
   *  Sichtband — darum hier die Block-Einteilung über ALLE Top-Level-Kinder
   *  selbst holen (nur beim Klick, nie im Band-Durchgang der Stilmarkierungen);
   *  der Wert je Block bleibt an dessen Text gecacht.
   *  @returns {Element|null} der angesprungene Absatz. */
  jumpToNextWeakParagraph(fromEl) {
    const app = editorHost();
    const editEl = editorEl();
    if (!editEl || !readabilityGutterActive(app)) return null;
    const weak = weakParagraphs(editEl, app);
    if (!weak.length) return null;
    const next = fromEl
      ? weak.find(el => el !== fromEl && (fromEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))
      : null;
    const target = next || weak[0];
    const range = document.createRange();
    range.setStart(target, 0);
    range.collapse(true);
    editEl.focus({ preventScroll: true });
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    target.scrollIntoView({ block: 'center' });
    return target;
  },
};
