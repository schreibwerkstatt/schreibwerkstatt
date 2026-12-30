// Quelle einfügen und bearbeiten (Notebook-Editor). Inline am Caret, nicht als
// Block — darum bewusst KEIN Slash-Menü-Eintrag: das Slash-Menü triggert auf
// einem leeren Block und *ersetzt* ihn (siehe slash.js), eine Quellenangabe
// gehört aber mitten in den fertigen Satz. Vorbild ist deshalb der Link-Input in
// bubble.js: Range sichern → kleines Panel → an der gesicherten Range einfügen.
//
// DREI EINSTIEGE, EIN PANEL:
//   • Button in der Seiten-Toolbar (editor-page-toolbar.html) — der Weg für den
//     laufenden Satz, ohne vorher etwas markieren zu müssen. Kommt über
//     EVT.EDITOR_CITE_OPEN, weil der Auslöser im Root-Scope sitzt und der Picker
//     in `editorToolbarCard`.
//   • Button in der Bubble-Toolbar — wenn eine Textstelle markiert ist.
//   • Klick auf einen bestehenden Chip → `openCiteForChip` (Quelle wechseln,
//     Stelle korrigieren, Zitat-Art ändern, Beleg entfernen). Pendant zum
//     Link-Input, der einen bestehenden `<a>` vorbefüllt.
//
// EINE SELEKTION WIRD NIE ERSETZT: der Beleg gehört HINTER die belegte Stelle,
// nicht an ihre Stelle (siehe `_commitCite`). Wer „Kafka schrieb X" markiert und
// belegt, will den Satz behalten.
//
// Der eingefügte Chip trägt seinen Kurzbeleg als Text (Cache) und `data-src`
// als Wahrheit — Markup-SSoT ist public/js/sources/cite-html.js.
//
// DREI ZITAT-ARTEN (`citeKind`), wie sie das wissenschaftliche Schreiben
// unterscheidet. Die Auswahl im Panel ist UI-Zustand; im Markup landen davon nur
// zwei Attribute (siehe Modulkopf von cite-html.js):
//
//   'quote'       Kurzzitat/Belegstelle — Chip am Caret, kein Präfix.
//   'paraphrase'  Chip am Caret mit `data-mode="paraphrase"` → „vgl."/„cf.".
//   'block'       Blockzitat — der umgebende Absatz wird zum `<blockquote>` mit
//                 `data-src`, der Chip landet am Ende des Blocks. Nur dieser
//                 Fall ändert Blockstruktur, und nur er trägt zum Zitat-Anteil
//                 bei (der Fund-Index zählt die Zeichen des Blocks).
//
// Nur Notebook: Focus-Editor und Bucheditor stellen Chips dar und zerstören
// sie nicht, bringen aber keinen Einfügepfad mit.

import { getEditEl, findBlock, historyStep } from './_shared.js';
import {
  appendHtmlInto, blockInsertTarget, capHits, cycleIdx, focusPanelInput, htmlToElement, insertHtmlAtRange,
  NBSP, onPickerKeydown, placeBlockNode, placeCaretAfter, placeCaretInSlotAfter,
  refindPanelEl, refindPanelRange, restoreEditorRange, trackPanelEl, trackPanelRange,
} from './caret-panel.js';
import { trimBlockEnd } from './range-end.js';
import { MSG_THREAD_SEL } from '../../../messages/msg-html.js';
import {
  buildCiteHtml, markCitesAtomic, closestQuoteBlock, setQuoteBlockSource,
  citeModeOf, isCiteEl, isQuoteBlockEl, CITE_ATTR_SRC, CITE_ATTR_LOC,
} from '../../../sources/cite-html.js';
import { formatShort } from '../../../sources/format.js';
// Suchfelder und Anzeigezeile sind SSoT in sources/search.js — hier lagen sie
// als Kopie mit abweichender Feldliste (ohne Verlagsort), sodass dieselbe Suche
// im Picker weniger fand als in der Quellen-Karte.
import { filterSources, sourceLine } from '../../../sources/search.js';
import { loadBookSources } from '../../../sources/source-cache.js';

// Nur ein normaler Absatz lässt sich zu einem Blockzitat umhüllen. Überschrift,
// Listenpunkt, Codeblock und Gedicht (`div.poem`) sind keine Zitatabsätze — dort
// bleibt die Blockzitat-Option gesperrt statt die Struktur zu verbiegen. Darum
// bewusst NICHT `DIV`: der einzige `div`, den der Editor als Block schreibt, ist
// das Gedicht.
const WRAPPABLE_TAGS = new Set(['P']);

// Wrapper, deren Zeilen kein Blockzitat werden dürfen: `findBlock` liefert dort
// das innere `<p>`, ein `<blockquote>` darum stünde IM Gedicht bzw. Verlauf. Ein
// Verlauf trägt nur Zeilen (`MSG_LINE_SEL` griffe nicht mehr), und der
// PDF-Walker liest dort nur `<p>`-Kinder — der Text fiele aus dem PDF.
const NO_QUOTE_WRAP_SEL = `div.poem, ${MSG_THREAD_SEL}`;

/**
 * Wohin ein Blockzitat am Knoten `node` geht: ein bestehendes `<blockquote>`
 * (bekommt nur den Zeiger) oder ein umhüllbarer Absatz — sonst null (Option
 * gesperrt, der Commit fällt aufs Kurzzitat zurück). Einziger Prüfweg für
 * Öffnen, Chip-Bearbeiten und Übernehmen.
 * @returns {{bq: Element|null, block: Element|null}|null}
 */
export function citeBlockTarget(node, editEl) {
  if (!node || !editEl) return null;
  const bq = closestQuoteBlock(node, editEl);
  if (bq) return { bq, block: null };
  const block = findBlock(node, editEl);
  if (!block || !WRAPPABLE_TAGS.has(String(block.tagName || '').toUpperCase())) return null;
  const wrap = block.parentElement?.closest?.(NO_QUOTE_WRAP_SEL);
  if (wrap && wrap !== editEl && editEl.contains(wrap)) return null;
  return { bq: null, block };
}

// Blöcke, hinter die ein Kurzbeleg nicht inline gehört: steht einer davon am
// Ende des Zitats, bekommt der Beleg einen eigenen Absatz.
const NON_INLINE_TAGS = new Set([
  'P', 'UL', 'OL', 'LI', 'DIV', 'PRE', 'BLOCKQUOTE', 'TABLE', 'FIGURE', 'HR',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
]);

const isBlank = (n) => n.nodeType === 3 && !String(n.textContent || '').trim();

/**
 * Wohin der Kurzbeleg am Ende eines Blockzitats kommt: in den letzten Absatz;
 * endet das Zitat mit Fliesstext ohne `<p>`-Hülle („Text<br>mehr"), direkt in
 * den `<blockquote>`; endet es mit einem anderen Block (Liste), in einen neuen
 * Absatz dahinter — nie in ein `<br>` oder eine Liste.
 */
function quoteChipHost(bq) {
  let last = bq.lastChild;
  while (last && isBlank(last)) last = last.previousSibling;
  if (!last || last.nodeType !== 1) return bq;
  const tag = String(last.tagName || '').toUpperCase();
  if (tag === 'P') return last;
  if (!NON_INLINE_TAGS.has(tag)) return bq;
  const p = (bq.ownerDocument || document).createElement('p');
  bq.appendChild(p);
  return p;
}

/** Der Kurzbeleg, mit dem ein Blockzitat endet (nur Leerraum/`<br>` dahinter),
 *  oder null. Steigt in den letzten Absatz ab. */
function trailingQuoteChip(bq) {
  let n = bq.lastChild;
  while (n) {
    if (isBlank(n) || (n.nodeType === 1 && n.tagName === 'BR')) { n = n.previousSibling; continue; }
    if (n.nodeType !== 1) return null;
    if (isCiteEl(n)) return n;
    if (String(n.tagName || '').toUpperCase() === 'P') { n = n.lastChild; continue; }
    return null;
  }
  return null;
}

// Deckel der Trefferliste: mehr als 40 Zeilen scannt niemand, und der Picker
// soll bei dreistelligen Literaturverzeichnissen nicht zur Endlosliste werden.
const CITE_MAX_HITS = 40;

export const citeMethods = {
  // Panel am Caret (oder an der Selektion) öffnen: Range sichern,
  // positionieren, Quellen laden.
  async openCiteInput() {
    const app = window.__app;
    if (!app?.editMode || app.focusActive) return;
    const editEl = getEditEl();
    if (!editEl) return;
    // Der Auslöser kann ein Button in der Seiten-Toolbar sein — dann liegt der
    // Fokus dort und nicht im contenteditable. `_editRangeForInsert`
    // (panel-methods.js) fokussiert, liest den Caret, fällt auf die zuletzt im
    // Editor gesehene Stelle zurück und ohne beides aufs Ende des Inhalts
    // (Edit-Modus gerade betreten, noch nirgends hingeklickt).
    // Endet die Markierung am Anfang des Folgeabsatzes (Dreifachklick), gehört
    // der Beleg trotzdem ans Ende des markierten.
    this._citeRange = trackPanelRange(trimBlockEnd(this._editRangeForInsert(editEl), editEl), editEl);
    this._citeEditEl = null;
    this.citeEditing = false;
    this._resetCiteFields();
    // Blockzitat nur anbieten, wo es strukturell geht: Caret schon in einem
    // <blockquote> (bekommt nur den Zeiger) oder in einem umhüllbaren Absatz.
    this.citeBlockOk = !!citeBlockTarget(this._citeRange?.startContainer, editEl);
    this.bubbleShow = false;
    this.citeShow = true;
    this._openCaretPanelAt('cite');

    await this._fillCiteSources();
    this._focusCiteFilter();
  },

  // Bestehenden Chip bearbeiten (Klick-Handler in cards/editor-toolbar-card.js).
  // Die Range umfasst den Chip selbst — der Commit-Pfad ersetzt genau ihn.
  async openCiteForChip(chip) {
    const app = window.__app;
    if (!app?.editMode || app.focusActive) return;
    const editEl = getEditEl();
    if (!editEl || !chip || !editEl.contains(chip)) return;
    const doc = editEl.ownerDocument || document;

    const range = doc.createRange();
    range.selectNode(chip);
    this._citeRange = range;
    this._citeEditEl = trackPanelEl(chip, editEl);
    this.citeEditing = true;
    this._resetCiteFields();
    this.citeLoc = chip.getAttribute(CITE_ATTR_LOC) || '';

    // Zitat-Art aus dem Markup zurücklesen. Ein Chip in einem Blockzitat, das
    // auf DIESELBE Quelle zeigt, ist der Blockzitat-Fall; zeigt der Absatz
    // woanders hin (oder nirgendwohin), ist der Chip ein eigener Nachweis.
    const bq = closestQuoteBlock(chip, editEl);
    const blockCited = !!bq && isQuoteBlockEl(bq)
      && bq.getAttribute(CITE_ATTR_SRC) === chip.getAttribute(CITE_ATTR_SRC);
    this.citeKind = blockCited ? 'block'
      : (citeModeOf(chip) === 'paraphrase' ? 'paraphrase' : 'quote');
    this.citeBlockOk = !!citeBlockTarget(chip, editEl);

    this.bubbleShow = false;
    this.citeShow = true;
    this._openCaretPanelAt('cite');

    await this._fillCiteSources();
    this._focusCiteFilter();
  },

  // Eingabefelder/Auswahl in den Ausgangszustand. Die Zitat-Art wird bewusst
  // bei jedem Öffnen zurückgesetzt: „vgl." darf nicht aus dem vorigen Beleg
  // hängen bleiben — das Präfix ist eine inhaltliche Aussage.
  _resetCiteFields() {
    this.citeQuery = '';
    this.citeLoc = '';
    this.citeIdx = 0;
    this.citeError = false;
    this.citeKind = 'quote';
  },

  async _fillCiteSources() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId) { this.citeSources = []; this.citeHits = []; return; }
    this.citeLoading = true;
    try {
      this.citeSources = await loadBookSources(bookId);
    } catch (_) {
      this.citeSources = [];
      this.citeError = true;
    } finally {
      this.citeLoading = false;
      this._recomputeCiteHits();
      // Die Trefferliste ändert die Panelhöhe — neu messen.
      if (this.citeShow) this._schedCaretPanelPosition('cite', { opening: true });
    }
  },

  _focusCiteFilter() {
    this.$nextTick(() => focusPanelInput(() => this.citeShow && this.$refs?.citeFilter));
  },

  // Trefferliste neu berechnen. Ergebnis liegt in `citeHits` (deklarierter
  // State), nicht als Methode im Template: das Panel liest die Liste an drei
  // Stellen (x-for + zwei Leer-Zustände), eine Methode würde pro Render dreimal
  // filtern und formatieren. Aufrufer: nach dem Laden der Quellen und der
  // $watch auf `citeQuery` in cards/editor-toolbar-card.js.
  _recomputeCiteHits() {
    const q = (this.citeQuery || '').trim();
    const editId = this._citeEditEl ? Number(this._citeEditEl.getAttribute(CITE_ATTR_SRC)) : null;
    // Der Cache traegt auch Archiviertes (fuer das Popover der Leseansicht);
    // eingefuegt wird es nicht neu. Ausnahme: die Quelle des bearbeiteten Chips.
    const pool = (this.citeSources || []).filter(s => !s.archived || s.id === editId);
    let hits = filterSources(pool, q);
    // Beim Bearbeiten eines Chips steht die aktuell verknüpfte Quelle ohne
    // Suchbegriff vorne — sonst liegt sie bei dreistelligen Bibliotheken hinter
    // dem CITE_MAX_HITS-Deckel und Enter träfe eine fremde Quelle. Mit
    // Suchbegriff gilt die Suche: dann WILL der User wechseln.
    if (!q && editId != null) {
      const cur = hits.find(s => s.id === editId);
      if (cur) hits = [cur, ...hits.filter(s => s !== cur)];
    }
    this.citeHits = capHits(hits, CITE_MAX_HITS).map(s => ({ id: s.id, label: sourceLine(s), src: s }));
    if (this.citeIdx >= this.citeHits.length) this.citeIdx = 0;
  },

  citeMove(delta) {
    if (!this.citeHits.length) return;
    this.citeIdx = cycleIdx(this.citeIdx, delta, this.citeHits.length);
  },

  _onCiteKeydown(e) {
    onPickerKeydown(e, {
      onClose: () => this._closeCite(),
      onMove: (d) => this.citeMove(d),
      onEnter: () => {
        const hit = this.citeHits[this.citeIdx];
        if (hit) this._commitCite(hit.src);
      },
    });
  },

  // Chip an der gesicherten Range einfügen.
  //
  // `num` bleibt null: die Nummer im numerischen Stil kommt aus der
  // Erstzitat-Reihenfolge des Fund-Index, der erst beim Speichern neu gebaut
  // wird. formatShort fällt darum bewusst auf die Autor-Jahr-Form zurück; der
  // Render-Pfad stellt den Text beim Export richtig (der Chip-Text ist
  // Cache, `data-src` ist die Wahrheit).
  //
  // Aus demselben Grund kein `suffix`: der Jahres-Buchstabe („Müller, 2020a")
  // hängt an ALLEN Quellen des Buchs, nicht an der einen hier ausgewählten
  // (public/js/sources/format/sort.js#assignYearSuffixes). Er entsteht im
  // Render-Pfad, wo diese Menge vorliegt.
  _commitCite(source) {
    const editEl = getEditEl();
    let range = this._citeRange;
    if (!editEl || !range || !source?.id) { this._closeCite(); return; }
    // Absatz ausgetauscht, während der Picker offen war (stiller Merge): Chip
    // bzw. Stelle wiederfinden. Der Chip steht nicht mehr da: nichts irgendwo
    // anders hinschreiben, sondern abbrechen und es sagen.
    const chip = refindPanelEl(this._citeEditEl, editEl);
    if (this._citeEditEl && !chip) {
      window.__app?._showJobToast?.({
        message: window.__app?.t?.('editor.toolbar.citeStaleChip'), severity: 'warn', jobType: 'cite', bookId: null,
      });
      this._closeCite({ restore: false });
      return;
    }
    if (!chip) {
      range = refindPanelRange(range, editEl);
      if (!range) { this._stalePlaceToast('cite'); this._closeCite({ restore: false }); return; }
    }
    // Gesperrte Blockzitat-Option (Caret in Liste/Überschrift/Gedicht/Verlauf)
    // fällt auf das Kurzzitat zurück — der Beleg soll nie ganz ausfallen.
    // Nachgeprüft, nicht nur `citeBlockOk` vom Öffnen gelesen.
    let kind = this.citeKind || 'quote';
    if (kind === 'block' && !citeBlockTarget(chip || range.startContainer, editEl)) kind = 'quote';

    const app = window.__app;
    const mode = kind === 'paraphrase' ? 'paraphrase' : 'quote';
    const text = formatShort(source, {
      style: app?.citationStyleForCurrentBook || 'apa7',
      lang: app?.citationLangForCurrentBook || 'de',
      loc: this.citeLoc || '',
      num: null,
      mode,
    });
    const html = buildCiteHtml({ id: source.id, loc: this.citeLoc || '', text, mode });
    if (!html) { this._closeCite(); return; }

    editEl.focus();

    // Bestehenden Chip bearbeiten statt einen zweiten daneben setzen.
    if (chip) {
      historyStep();
      this._commitCiteEdit(editEl, chip, source, kind, html);
      window.__app?._markEditDirty?.();
      this._closeCite();
      return;
    }

    if (kind === 'block') {
      historyStep();
      this._commitCiteAsBlock(editEl, range, source, html);
      window.__app?._markEditDirty?.();
      this._closeCite();
      return;
    }

    // Eine Selektion wird NICHT gelöscht, sondern am Ende verlassen (darum kein
    // `replaceContents`): der Beleg weist die markierte Stelle NACH, er ersetzt
    // sie nicht. Anders als beim Link, wo die Selektion der Linktext ist.
    // Trennzeichen (NBSP, siehe caret-panel.js) und Caret dahinter besorgt der
    // Helfer.
    insertHtmlAtRange(range, html, { after: NBSP });

    // Der eingefügte Chip ist noch nicht atomar (markCitesAtomic läuft sonst nur
    // beim Mount). Direkt hier nachziehen, sonst tippt der User in die frisch
    // eingefügte Quelle hinein statt dahinter. Idempotent — schon markierte
    // Chips bleiben unverändert.
    markCitesAtomic(editEl);

    window.__app?._markEditDirty?.();
    this._closeCite();
  },

  // Blockzitat: den Absatz am Caret zum belegten `<blockquote>` machen und den
  // Kurzbeleg an sein Ende setzen.
  //
  // Umhüllen passiert über DOM-Knoten, NICHT über execCommand('formatBlock'):
  // Chromium bäckt dort die berechneten CSS-Werte der Zitatklasse als
  // Inline-`style` ein (dieselbe Eigenheit wie beim Chip-Insert, siehe unten) —
  // das verstösst gegen „Styles nur in public/css" und ist im Dark-Mode falsch.
  //
  // Der Beleg steht am ENDE des Blocks, nicht am Caret: beim Blockzitat weist der
  // Kurzbeleg das ganze Zitat nach, nicht die Stelle, an der der Cursor gerade
  // stand. Ein bereits belegtes Blockzitat bekommt den neuen Zeiger — ein Absatz
  // ist immer nur aus EINER Quelle wörtlich übernommen.
  _commitCiteAsBlock(editEl, range, source, html) {
    const doc = editEl.ownerDocument || document;
    const target = citeBlockTarget(range.startContainer, editEl);
    if (!target) return;
    let bq = target.bq;

    if (!bq) {
      const block = target.block;
      bq = doc.createElement('blockquote');
      block.parentNode.insertBefore(bq, block);
      bq.appendChild(block);
    }
    // Ein schon belegtes Zitat endet mit dem Kurzbeleg seiner alten Quelle.
    // Der wird ERSETZT, nicht um einen zweiten ergänzt — sonst stünde der
    // Nachweis der alten Quelle unter einem Zitat, das jetzt auf die neue zeigt.
    const oldSrc = bq.getAttribute(CITE_ATTR_SRC);
    setQuoteBlockSource(bq, source.id);
    const stale = oldSrc ? trailingQuoteChip(bq) : null;
    let lastNode;
    if (stale && stale.getAttribute(CITE_ATTR_SRC) === oldSrc) {
      lastNode = htmlToElement(html, doc);
      if (lastNode) stale.parentNode.replaceChild(lastNode, stale);
    } else {
      lastNode = appendHtmlInto(quoteChipHost(bq), html, { before: ' ' });
    }

    markCitesAtomic(editEl);

    if (lastNode) placeCaretAfter(lastNode);
  },

  // Bestehenden Chip auf die neue Auswahl umschreiben. `data-src` ist die
  // Wahrheit, der Text ein Cache — beides wird hier neu gesetzt, statt am alten
  // Knoten Attribute zu flicken (eine Quelle für das Chip-Markup, buildCiteHtml).
  _commitCiteEdit(editEl, chip, source, kind, html) {
    const doc = editEl.ownerDocument || document;
    const oldId = chip.getAttribute(CITE_ATTR_SRC);

    // Zur Blockzitat-Form gewechselt: der Kurzbeleg gehört ans ENDE des Zitats,
    // nicht dorthin, wo der Chip zufällig stand. Also raus damit und denselben
    // Pfad wie beim Einfügen laufen lassen — die Range bleibt beim Entfernen
    // gültig (Browser zieht Live-Ranges mit) und zeigt in den Absatz.
    if (kind === 'block') {
      const range = doc.createRange();
      range.setStartBefore(chip);
      range.collapse(true);
      chip.remove();
      this._commitCiteAsBlock(editEl, range, source, html);
      return;
    }

    const fresh = htmlToElement(html, doc);
    if (!fresh || !chip.parentNode) return;
    chip.parentNode.replaceChild(fresh, chip);

    // Zeigte der umgebende Absatz als Blockzitat auf die ALTE Quelle, folgt sein
    // Zeiger mit: „dieser Absatz ist wörtlich aus Quelle N" und der sichtbare
    // Kurzbeleg darunter dürfen nicht auseinanderlaufen. Zeigt er woanders hin,
    // bleibt er unangetastet — dann sind es zwei getrennte Aussagen.
    const bq = closestQuoteBlock(fresh, editEl);
    if (bq && isQuoteBlockEl(bq) && bq.getAttribute(CITE_ATTR_SRC) === oldId) {
      setQuoteBlockSource(bq, source.id);
    }

    markCitesAtomic(editEl);
    placeCaretAfter(fresh);
  },

  // Beleg entfernen (nur im Bearbeiten-Fall sichtbar).
  _removeCite() {
    const editEl = getEditEl();
    const chip = refindPanelEl(this._citeEditEl, editEl);
    if (!editEl || !chip) { this._closeCite(); return; }
    const doc = editEl.ownerDocument || document;
    const srcId = chip.getAttribute(CITE_ATTR_SRC);
    const bq = closestQuoteBlock(chip, editEl);

    editEl.focus();
    historyStep();
    const sel = doc.getSelection();
    if (sel) {
      const at = doc.createRange();
      at.setStartBefore(chip);
      at.collapse(true);
      sel.removeAllRanges();
      sel.addRange(at);
    }
    chip.remove();

    // Der Zeiger am Blockzitat ist derselbe Nachweis in Blockform: zeigt er auf
    // die entfernte Quelle, geht er mit. Sonst zählte der Absatz weiter als
    // wörtliches Zitat aus einer Quelle, die im Text nicht mehr belegt ist (ein
    // belegtes Blockzitat OHNE Chip ist selbst eine Fundstelle, siehe
    // cite-html.js#citationsFromCites). Das `<blockquote>` selbst bleibt stehen —
    // die Einrückung ist eine Formatierung des Autors, kein Nachweis.
    if (bq && isQuoteBlockEl(bq) && bq.getAttribute(CITE_ATTR_SRC) === srcId) {
      setQuoteBlockSource(bq, null);
    }

    window.__app?._markEditDirty?.();
    this._closeCite();
  },

  /**
   * O-TON EINFÜGEN — ein Redebeitrag aus einem Interview-Transkript wird zum
   * belegten Blockzitat im Artikel.
   *
   * Bewusst KEIN eigener Markup-Weg: es entsteht dasselbe
   * `<blockquote data-src>` + `span.cite`, das auch der Quellen-Picker erzeugt.
   * Dadurch trägt der O-Ton ohne Zutun bis ins Quellenverzeichnis, in den
   * Anmerkungsapparat, in die Zitat-Anteil-Kennzahl und in jeden Exportweg —
   * und die Warnung bei fehlender Zitatautorisierung (`oton_auth`) greift
   * überall dort, wo sie auch für jede andere Quelle greift.
   *
   * Die Stellenangabe ist die ZEITMARKE. Bei einem Gespräch ist sie das, was die
   * Seitenzahl bei einem Buch ist: sie führt zur Stelle in der Aufnahme zurück.
   *
   * Einfügeort ist der zuletzt gesetzte Caret (leerer Absatz → ersetzt, sonst
   * dahinter); ohne Caret hängt der O-Ton ans Ende des Editorfelds. Bewusst
   * kein Abbruch in dem Fall — den Block danach zu verschieben ist ein
   * Handgriff, ihn erneut herauszusuchen nicht.
   *
   * @returns {boolean} ob eingefügt wurde
   */
  insertOTonBlock({ source, text, loc = '' } = {}) {
    const editEl = getEditEl();
    const quote = String(text || '').trim();
    if (!editEl || !source?.id || !quote) return false;

    const app = window.__app;
    const doc = editEl.ownerDocument || document;
    const shortText = formatShort(source, {
      style: app?.citationStyleForCurrentBook || 'apa7',
      lang: app?.citationLangForCurrentBook || 'de',
      loc,
      num: null,
      mode: 'quote',
    });
    const chipHtml = buildCiteHtml({ id: source.id, loc, text: shortText, mode: 'quote' });
    if (!chipHtml) return false;

    // Der Zitattext geht als TEXTKNOTEN in den Absatz, nie als HTML-String:
    // er stammt aus einer Transkription und darf nie als Markup gedeutet werden.
    const bq = doc.createElement('blockquote');
    const p = doc.createElement('p');
    p.appendChild(doc.createTextNode(quote + ' '));
    bq.appendChild(p);
    setQuoteBlockSource(bq, source.id);
    // Kein Caret hier (appendHtmlInto setzt keinen): der Block hängt noch nicht
    // im Dokument, ein Caret zeigte auf einen abgehängten Knoten.
    appendHtmlInto(p, chipHtml);

    // Einfügeort wie bei den Block-Einfügewegen der Seiten-Toolbar: ein leerer
    // Caret-Absatz wird ersetzt, sonst hinter den Top-Level-Block des Carets —
    // nie in eine Liste (Invariante 19). Ohne Caret die zuletzt gesehene Stelle.
    const range = this._editRangeForInsert(editEl);
    placeBlockNode(editEl, bq, blockInsertTarget(editEl, range));

    markCitesAtomic(editEl);
    // Weiterschreiben im Absatz HINTER dem Zitat, nicht im Zitat und nicht
    // irgendwo dazwischen (caret-panel.js#placeCaretInSlotAfter).
    placeCaretInSlotAfter(bq);
    // Ohne das greift der Autosave nicht — der Block wäre beim Verlassen weg.
    window.__app?._markEditDirty?.();
    return true;
  },

  // Verworfen (Esc, Klick daneben) → Caret zurück an die gesicherte Stelle
  // (caret-panel.js#restoreEditorRange). Nach Übernehmen/Entfernen steht er
  // schon im Editor und bleibt dort. `restore: false`: closeAllEditorPanels.
  _closeCite({ restore = true } = {}) {
    const range = this._citeRange;
    this.citeShow = false;
    this.citeQuery = '';
    this.citeLoc = '';
    this.citeIdx = 0;
    this.citeHits = [];
    this.citeError = false;
    this.citeKind = 'quote';
    this.citeBlockOk = false;
    this.citeEditing = false;
    // Verworfen nach Chip-Klick: die Range umfasst den Chip (selectNode). Sie
    // so zurückzusetzen hiesse, den Chip markiert zu lassen — der nächste
    // Tastendruck überschriebe den Beleg. Also hinter den Chip kollabieren.
    if (restore && range && this._citeEditEl && !range.collapsed) range.collapse(false);
    this._citeEditEl = null;
    this._citeRange = null;
    if (restore) restoreEditorRange(range);
  },
};
