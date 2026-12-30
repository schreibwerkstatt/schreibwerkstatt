// Alpine.data('editorToolbarCard') — Sub-Komponente für Bubble-Toolbar
// (Inline-Formate auf Selektion) und Slash-Menü (Block-Transforms).
//
// Eigener State: bubbleShow, bubbleX/Y, bubbleBold/Italic, _bubble* (Ablauf,
//   siehe toolbar/bubble.js), slashShow, slashX/Y/slashMaxH, slashIdx,
//   _slashBlock, _slashConvert, _slashRev (Öffnungs-Zähler; die Caches der
//   Trefferliste liegen nicht-reaktiv in toolbar/slash.js).
// Root behält: editMode, focusActive, _markEditDirty (→ $app / window.__app).
//
// Die Sub installiert globale Listener (selectionchange, scroll) und
// delegierte keydown/input-Listener auf das contenteditable, damit der Root
// keine Toolbar-spezifischen Handler mehr benötigt.

import { toolbarCardMethods } from '../editor/notebook/toolbar.js';
import { BUBBLE_SELECT_KEYS } from '../editor/notebook/toolbar/bubble.js';
import { TODO_LIST_SEL } from '../editor/shared/todo-html.js';
import { toggleTodoBox } from '../editor/notebook/toolbar/todo-toggle.js';
import { invalidateSourceCache } from '../sources/source-cache.js';
import { closestCiteEl } from '../sources/cite-html.js';
import { closestXrefEl } from '../xrefs/xref-html.js';
import { closestTableEl } from '../table/table-html.js';
import { closestDiagramEl } from '../diagram/mermaid-html.js';
import { closestFigureEl } from '../figure/figure-html.js';
import { closestImgPlaceholderEl } from '../figure/img-placeholder-html.js';
import { invalidateXrefTargetCache } from '../editor/notebook/toolbar/xref.js';
import { clearHrSelected } from '../editor/notebook/toolbar/_shared.js';
import { EVT } from '../events.js';
import { actionMenuState } from '../action-menu.js';
import { toSectionState } from '../editor/notebook/toolbar/to-section.js';

export function registerEditorToolbarCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorToolbarCard', () => ({
    ...toSectionState(),
    bubbleShow: false,
    bubbleSingleWord: false,
    bubbleMsgOk: false,
    bubbleMsgUnwrapOk: false,
    bubbleConvertOk: false,
    bubbleX: 0,
    bubbleY: 0,
    // Zustand von Fett/Kursiv an der Markierung (aria-pressed der Knöpfe).
    bubbleBold: false,
    bubbleItalic: false,
    // Die Absatzart setzt das Format schon, der Knopf bewirkte nichts
    // (toolbar/inline-inert.js).
    bubbleBoldInert: false,
    bubbleItalicInert: false,
    bubbleTipSide: 'top',
    // Bubble-Ablauf (editor/notebook/toolbar/bubble.js): angemeldeter Frame,
    // ob die Knopf-Zustände darin neu zu rechnen sind, Anker aus
    // bubble-anchor.js, Maus/Shift-Markieren läuft noch, letzte Zeigerart
    // ('touch' → unter der Markierung), mit Esc ausgeblendete Markierung,
    // Markierung beim Sprung in die Bubble per Alt+F10, Text wird gezogen,
    // Abmelden der Layout-Beobachtung.
    _bubbleRaf: 0,
    _bubbleFlagsDue: false,
    _bubbleAnchor: null,
    _bubblePointerDown: false,
    _bubbleKeySelecting: false,
    _bubbleLastPointer: '',
    _bubbleDismissed: null,
    _bubbleKbRange: null,
    _bubbleDragging: false,
    _bubbleUnwatch: null,
    slashShow: false,
    slashX: 0,
    slashY: 0,
    slashMaxH: 360,
    slashIdx: 0,
    slashQuery: '',
    _slashBlock: null,
    _slashConvert: false,
    // Mehrere markierte Zeilen gemeinsam umwandeln (Bubble-Knopf), sonst null.
    _slashLines: null,
    _slashIme: null,
    // Beim Öffnen hochgezählt: reaktive Abhängigkeit der Trefferliste, deren
    // Caches ausserhalb des States liegen (toolbar/slash.js#slashCache).
    _slashRev: 0,
    // Caret-verankerte Panels (Link, Beleg, Querverweis): `xX`/`xY` sind die
    // fertige linke obere Ecke, `xMaxH` die Höhe, die im sichtbaren Band bleibt
    // (Rechnung in editor/notebook/toolbar/panel-methods.js).
    linkShow: false,
    linkX: 0,
    linkY: 0,
    linkMaxH: 360,
    linkUrl: '',
    linkCanRemove: false,
    linkInvalid: false,
    // Einfüge-Range, bearbeiteter Link (null = neuer), Selektion vor dem Öffnen
    // (für Esc) und Ausgangsadresse (toolbar/link-bar.js).
    _linkRange: null,
    _linkEl: null,
    _linkRestore: null,
    _linkInitial: '',
    // Quellen-Picker (Quellenverzeichnis) — Inline-Insert am Caret, Aufbau wie
    // die Link-Bar. citeSources ist die Quellenliste des Buchs (gecacht im
    // Modul), citeLoc die Stellenangabe („44", „Kap. 3").
    citeShow: false,
    citeX: 0,
    citeY: 0,
    citeMaxH: 360,
    citeQuery: '',
    citeLoc: '',
    // Zitat-Art des Panels: 'quote' | 'block' | 'paraphrase' (siehe
    // editor/notebook/toolbar/cite.js). `citeBlockOk` sperrt 'block', wenn der
    // Caret nicht in einem umhuellbaren Absatz steht.
    citeKind: 'quote',
    citeBlockOk: false,
    citeIdx: 0,
    citeSources: [],
    citeHits: [],
    citeLoading: false,
    citeError: false,
    _citeRange: null,
    // Bearbeiten statt Einfügen: `_citeEditEl` ist der angeklickte Chip (null =
    // Einfügen), `citeEditing` dasselbe als reaktive Flag fürs Template
    // (Panel-Titel + „Beleg entfernen"-Button).
    citeEditing: false,
    _citeEditEl: null,
    // Querverweis-Picker (Kapitel + Abbildungen) — Aufbau wie der Beleg-Picker.
    // `xrefTargets` ist die Zielliste des Buchs (gecacht im Modul), `xrefFmt`
    // die Anzeigeform des Verweises ('label' | 'number' | 'title').
    xrefShow: false,
    xrefX: 0,
    xrefY: 0,
    xrefMaxH: 360,
    xrefQuery: '',
    xrefFmt: 'label',
    xrefIdx: 0,
    xrefTargets: [],
    xrefHits: [],
    xrefLoading: false,
    xrefError: false,
    _xrefRange: null,
    // Bearbeiten statt Einfügen (wie beim Beleg): `_xrefEditEl` ist der
    // angeklickte Verweis, `xrefEditing` die reaktive Flag fürs Template.
    xrefEditing: false,
    _xrefEditEl: null,
    // Diagramm-Dialog (siehe editor/notebook/toolbar/diagram.js). `diagramSource`
    // ist der Quelltext im Textarea, `_diagramEditEl` der angeklickte Block
    // (null = Einfügen), `_diagramBlock` der leere Trigger-Block des Slash-Menüs.
    diagramSource: '',
    diagramError: '',
    diagramEditing: false,
    diagramPreviewing: false,
    _diagramBlock: null,
    _diagramAfter: null,
    _diagramEditEl: null,
    _diagramPreviewTimer: null,
    _diagramPreviewRun: 0,
    // Tabellen-Dialog (siehe editor/notebook/toolbar/table.js).
    // `tableModelState` ist das Gitter-Modell im Dialog (Form: tableModel() aus
    // table/table-html.js), `_tableEditEl` die angeklickte Tabelle (null =
    // Einfügen), `_tableBlock` der leere Trigger-Block des Slash-Menüs.
    // `tableLossyReasons` (Codes aus TABLE_LOSSY_REASONS) warnt vor dem
    // Speichern, wenn das Quell-Markup etwas trug, das der Dialog nicht
    // darstellen kann. `_tableHeaderStash` haelt eine abgeschaltete Kopfzeile
    // bis zum Schliessen, damit Wiedereinschalten ihren Inhalt zurueckbringt.
    // `tableRowIds`/`tableColIds` sind die stabilen `x-for`-Schluessel des
    // Gitters (table-grid.js), parallel zum Modell gefuehrt. `_tableDlgEl` ist
    // der Dialog selbst, beim Oeffnen gemerkt: das Aktionsmenue des Gitters ist
    // teleportiert, und aus seinem Scope liefert `$refs` den Dialog nicht.
    tableModelState: null,
    _tableDlgEl: null,
    tableRowIds: [],
    tableColIds: [],
    tableEditing: false,
    tableLossyReasons: [],
    _tableHeaderStash: null,
    _tableBlock: null,
    _tableAfter: null,
    _tableEditEl: null,
    // Aktionsmenue an Zeilen-/Spaltenkopf des Tabellen-Gitters (action-menu.js);
    // haengt sich im offenen Dialog selbst in dessen Top-Layer.
    ...actionMenuState(),
    // Bild-Dialog (siehe editor/notebook/toolbar/image.js). `imageSrc` ist nur
    // die Vorschau-Quelle im Dialog, `imageAlt`/`imageCredit`/`imageSize`/
    // `imageAlign` die bearbeitbaren Felder, `_imageEl` die angeklickte
    // `<figure>` (oder ein freistehendes `<img>`, dann `imageBare`),
    // `_imageFresh` = eben eingefügt. Eingefügt werden Abbildungen über
    // Slash-Menü, Seiten-Toolbar, Einfügen und Ablegen, nicht hier.
    // Zeilenleiste des Nachrichtenverlaufs (siehe editor/notebook/toolbar/
    // msg-thread.js). `msgBarKind` ist die Art der Caret-Zeile, `_msgLine` die
    // Zeile selbst — Ziel der Leistenknöpfe.
    msgBarShow: false,
    msgBarX: 0,
    msgBarY: 0,
    msgBarKind: 'in',
    _msgLine: null,
    imageSrc: '',
    imageAlt: '',
    imageCredit: '',
    imageSize: 'full',
    imageAlign: 'center',
    imageBare: false,
    _imageEl: null,
    _imageFresh: false,
    // Gemeinsam für die drei Block-Dialoge (panel-methods.js): Caret beim
    // Öffnen, eingefügter Block (Caret danach dahinter), Ausgangsstand für die
    // Verwerfen-Rückfrage (Esc/Klick daneben über x-dialog-dismiss).
    _dialogRange: null,
    _dialogInserted: null,
    _dialogSnapshot: null,
    // Letzte Caret-Range im Notebook-Editor — Einfügeort der Seiten-Toolbar,
    // wenn die Selektion inzwischen ausserhalb liegt.
    _lastEditRange: null,
    _toolbarAbort: null,

    _slashPointer: null,

    init() {
      const abort = new AbortController();
      this._toolbarAbort = abort;
      const signal = abort.signal;

      document.addEventListener('selectionchange', () => {
        this._scheduleBubble();
        this._updateMsgBar();
        this._rememberEditRange();
      }, { signal });
      // Capture-Phase, damit auch Scroll-Events in internen Containern
      // (editor-preview-wrap) mitbekommen werden. Die Bubble auch, wenn sie
      // gerade aus ist: scrollt die Markierung zurück ins Bild, kommt sie wieder.
      window.addEventListener('scroll', (e) => {
        if (window.__app?.editMode) this._scheduleBubble({ flags: false });
        if (this.slashShow) this._updateSlashPosition();
        if (this.msgBarShow) this._updateMsgBar();
        this._repositionCaretPanels(e);
      }, { capture: true, signal });

      // Mobile-Tastatur: sie schrumpft/verschiebt den visualViewport, ohne dass
      // ein window-scroll/resize feuert — Bubble, Slash-Menü und Caret-Panels
      // positionieren sich gegen dieses sichtbare Band und ziehen hier nach.
      const vvSync = () => {
        if (window.__app?.editMode) this._scheduleBubble({ flags: false });
        if (this.slashShow) this._updateSlashPosition();
        this._repositionCaretPanels();
      };
      window.visualViewport?.addEventListener('resize', vvSync, { signal });
      window.visualViewport?.addEventListener('scroll', vvSync, { signal });

      // Bubble erst, wenn die Markierung steht: nicht während die Maus im
      // Editor zieht, nicht während Shift+Pfeil markiert (toolbar/bubble.js).
      // Die Zeigerart merkt sich jede Geste — Touch legt die Bubble unter die
      // Markierung, weil darüber das Systemmenü steht.
      document.addEventListener('pointerdown', (e) => {
        this._bubbleLastPointer = e.pointerType || 'mouse';
        this._bubbleDragging = false;
        if (e.button !== 0 || !e.target?.closest?.('.page-content-view--editing')) return;
        this._bubblePointerDown = true;
        this._hideBubble();
      }, { signal });
      const pointerEnd = () => {
        if (!this._bubblePointerDown) return;
        this._bubblePointerDown = false;
        this._scheduleBubble();
      };
      document.addEventListener('pointerup', pointerEnd, { signal });
      document.addEventListener('pointercancel', pointerEnd, { signal });
      document.addEventListener('keydown', (e) => {
        if (e.shiftKey && BUBBLE_SELECT_KEYS.has(e.key)
            && e.target?.closest?.('.page-content-view--editing')) this._bubbleKeySelecting = true;
      }, { signal });
      const keySelectEnd = () => {
        if (!this._bubbleKeySelecting) return;
        this._bubbleKeySelecting = false;
        this._scheduleBubble();
      };
      document.addEventListener('keyup', (e) => { if (e.key === 'Shift') keySelectEnd(); }, { signal });
      // Losgelassen ausserhalb des Fensters: kein pointerup/keyup mehr.
      window.addEventListener('blur', () => { pointerEnd(); keySelectEnd(); }, { signal });

      // Text ziehen: die Bubble läge über der Zeile darüber und finge den Drop
      // ab. `drop` zusätzlich, weil `dragend` ausbleibt, wenn der Quellknoten
      // beim Verschieben aus dem DOM fällt.
      document.addEventListener('dragstart', () => {
        this._bubbleDragging = true;
        this._hideBubble();
      }, { signal });
      const dragOver = () => {
        if (!this._bubbleDragging) return;
        this._bubbleDragging = false;
        this._scheduleBubble();
      };
      document.addEventListener('dragend', dragOver, { capture: true, signal });
      document.addEventListener('drop', dragOver, { capture: true, signal });
      this.$watch('bubbleShow', () => this._syncBubbleWatch());

      // Edit-Modus verlassen oder Abschnitt gewechselt: kein Panel und keine
      // gesicherte Range überlebt in einen Editor, zu dem sie nicht gehört.
      this.$watch('$app.editMode', (on) => { if (!on) this.closeAllEditorPanels(); });
      this.$watch('$app.currentPage?.id', () => this.closeAllEditorPanels());

      // Tab bei offenem Slash-Menü: der Fokus verlässt den Editor, das Menü
      // gehört zum Caret — also zu. Kein preventDefault, Tab läuft weiter.
      // Im Umwandeln-Modus war «/usr» vielleicht Text: wie Esc bleibt er stehen.
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Tab' && this.slashShow) this._closeSlash({ literal: true });
      }, { signal });

      // Filtern ändert die Menühöhe. Da das Menü mit seiner Oberkante gesetzt
      // wird, muss es nach jedem Query-Wechsel neu gemessen werden — sonst löst
      // es sich beim Schrumpfen vom Trigger-Block.
      this.$watch('slashQuery', () => {
        if (!this.slashShow) return;
        // Neue Trefferliste beginnt oben (Eintrag 0 ist markiert).
        if (this.$refs?.slashMenu) this.$refs.slashMenu.scrollTop = 0;
        this._schedSlashPosition();
      });

      // Quellen-Picker: Trefferliste einmal pro Query neu berechnen statt bei
      // jedem Render dreimal im Template (x-for + zwei Leer-Zustände).
      // Die Liste ändert die Panelhöhe → neu messen.
      this.$watch('citeQuery', () => {
        if (!this.citeShow) return;
        this._recomputeCiteHits();
        this._schedCaretPanelPosition('cite', { opening: true });
      });

      // Querverweis-Picker: dieselbe Begründung wie beim Beleg-Picker.
      this.$watch('xrefQuery', () => {
        if (!this.xrefShow) return;
        this._recomputeXrefHits();
        this._schedCaretPanelPosition('xref', { opening: true });
      });

      // Quellenliste des Quellen-Pickers ist modulweit gecacht (ein Fetch pro
      // Buch). Die Quellen-Karte dispatcht `sources:changed`, wenn sie eine
      // Quelle anlegt/ändert/löscht — sonst zeigt der Picker die alte Liste,
      // bis der User das Buch wechselt.
      window.addEventListener(EVT.SOURCES_CHANGED, (e) => {
        invalidateSourceCache(e?.detail?.bookId ?? null);
      }, { signal });
      window.addEventListener(EVT.BOOK_CHANGED, () => invalidateSourceCache(), { signal });

      // Beleg-Picker aus der Seiten-Toolbar (Root-Scope → Trampoline-Event, wie
      // der Fokus-Modus). Der Einstieg über die Bubble-Toolbar setzt eine
      // Selektion voraus; dieser hier arbeitet am blossen Caret.
      window.addEventListener(EVT.EDITOR_CITE_OPEN, () => this.openCiteInput(), { signal });
      // «Einfügen»-Gruppe der Seiten-Toolbar (Bild, Tabelle, Diagramm,
      // Querverweis, Trennlinie) — derselbe Trampoline-Weg.
      window.addEventListener(EVT.EDITOR_INSERT, (e) => this.insertFromPageToolbar(e?.detail?.kind, e?.detail), { signal });
      // O-Ton aus dem Referenz-Panel: der Markup-Weg liegt hier (cite.js ist
      // die SSoT fuer Quellen-Markup im Editor), der Ausloeser drueben.
      window.addEventListener(EVT.EDITOR_OTON_INSERT, (e) => {
        const ok = this.insertOTonBlock(e.detail || {});
        if (e.detail?.ack) e.detail.ack.ok = ok;
      }, { signal });

      // Zielliste des Querverweis-Pickers ebenso modulweit gecacht: Umbauten im
      // Buchorganizer und neue Abbildungen verschieben die Nummern.
      window.addEventListener(EVT.XREFS_CHANGED, (e) => {
        invalidateXrefTargetCache(e?.detail?.bookId ?? null);
      }, { signal });
      window.addEventListener(EVT.BOOK_CHANGED, () => invalidateXrefTargetCache(), { signal });

      // Delegierter Keydown-Listener auf dem contenteditable — filtert per
      // closest() auf Normal- bzw. Focus-Container, damit wir nur im Edit-
      // Bereich reagieren. Beide Container haben getrennte Klassen
      // (entkoppelt), Selektor matcht beide.
      document.addEventListener('keydown', (e) => {
        const target = e.target;
        if (!target?.closest?.('.page-content-view--editing, .focus-editor__content')) return;
        this._onEditKeydown(e);
      }, { signal });

      // Löschen und Überschreiben, das keydown nicht deuten kann (IME, Android-
      // Tastaturen, Kontextmenü, Ersetzungen) — nur im Notebook-Container, der
      // Fokusmodus bleibt beim Keydown-Weg (toolbar/beforeinput.js).
      document.addEventListener('beforeinput', (e) => {
        if (!e.target?.closest?.('.page-content-view--editing')) return;
        this._onEditBeforeInput(e);
      }, { signal });
      document.addEventListener('compositionstart', (e) => {
        if (!e.target?.closest?.('.page-content-view--editing')) return;
        this._onEditCompositionStart(e);
      }, { signal });
      document.addEventListener('compositionend', (e) => {
        if (!e.target?.closest?.('.page-content-view--editing')) return;
        this._onEditCompositionEnd(e);
      }, { signal });
      // Einfügen (Kontextmenü, Mittelklick) und Ablegen bei offenem Slash-Menü:
      // schliessen wie bei Cmd/Ctrl+V, bevor der Einfüge-Handler am Container den
      // Text in den Trigger-Block setzt. Darum in der Capture-Phase.
      document.addEventListener('paste', () => {
        if (this.slashShow) this._closeSlash({ literal: true });
      }, { capture: true, signal });
      document.addEventListener('drop', () => {
        if (this.slashShow) this._closeSlash({ literal: true, quiet: true });
      }, { capture: true, signal });

      // Checkbox-Toggle in todo-Listen (Notebook + Fokus): contenteditable
      // schluckt den nativen Toggle — Attribut, Undo-Schritt und Dirty-Mark
      // setzt editor/notebook/toolbar/todo-toggle.js.
      document.addEventListener('click', (e) => {
        const t = e.target;
        if (!t || t.tagName !== 'INPUT' || t.type !== 'checkbox') return;
        if (!t.closest(`.page-content-view--editing ${TODO_LIST_SEL}, .focus-editor__content ${TODO_LIST_SEL}`)) return;
        toggleTodoBox(t, window.__app);
      }, { signal });

      // Klick auf einen Quellen-Chip öffnet den Beleg-Picker auf diesem Chip
      // (Quelle wechseln, Stelle korrigieren, Beleg entfernen). Chips sind
      // `contenteditable="false"`, ein Klick würde sonst gar nichts tun — es gäbe
      // keinen Weg, einen gesetzten Beleg zu korrigieren.
      //
      // Nur im Notebook-Edit-Container (`.page-content-view--editing`): Quellen-
      // Handling ist notebook-only, Focus-Editor und Bucheditor stellen Chips nur
      // dar. Der Aufruf läuft bewusst deferred — das `@click.outside` des Panels
      // hängt am selben document-Klick und würde ein direkt geöffnetes Panel
      // sofort wieder schliessen (Chip B anklicken, während Chip A offen ist).
      document.addEventListener('click', (e) => {
        const app = window.__app;
        if (!app?.editMode || app.focusActive) return;
        const editEl = e.target?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        const chip = closestCiteEl(e.target, editEl);
        if (!chip) return;
        // In einer Tabelle gewinnt die Tabelle: ihr Gitter-Dialog bearbeitet
        // die Zelle samt Chip, und ein Picker hinter dem Dialog schriebe
        // direkt in den atomaren Tabellen-DOM.
        if (closestTableEl(chip, editEl)) return;
        setTimeout(() => this.openCiteForChip(chip), 0);
      }, { signal });

      // Klick auf einen Querverweis öffnet den Ziel-Picker auf ihm (Ziel
      // wechseln, Anzeigeform ändern, Verweis entfernen). Begründung,
      // Notebook-only, Tabellen-Vorrang und das Deferred wie beim Beleg-Chip.
      document.addEventListener('click', (e) => {
        const app = window.__app;
        if (!app?.editMode || app.focusActive) return;
        const editEl = e.target?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        const ref = closestXrefEl(e.target, editEl);
        if (!ref || closestTableEl(ref, editEl)) return;
        setTimeout(() => this.openXrefForEl(ref), 0);
      }, { signal });

      // Klick auf einen Diagramm-Block öffnet den Diagramm-Dialog. Der Block ist
      // `contenteditable="false"` (markDiagramsAtomic) — ohne diesen Weg gäbe es
      // keine Möglichkeit, ein gesetztes Diagramm zu ändern oder zu löschen.
      // Nur im Notebook-Edit-Container: Diagramm-Eingabe ist notebook-only,
      // Focus-Editor und Bucheditor stellen Diagramme nur dar.
      document.addEventListener('click', (e) => {
        const app = window.__app;
        if (!app?.editMode || app.focusActive) return;
        const editEl = e.target?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        const pre = closestDiagramEl(e.target, editEl);
        if (!pre) return;
        this.openDiagramForEl(pre);
      }, { signal });

      // Klick auf einen Bildplatzhalter öffnet die Rückfrage zur Beschreibung
      // (leer = entfernen). Atomar wie das Diagramm (markImgPlaceholdersAtomic);
      // Platzhalter sind notebook-only. Deferred wie beim Beleg-Chip, damit der
      // auslösende Klick das Modal nicht gleich wieder trifft.
      document.addEventListener('click', (e) => {
        const app = window.__app;
        if (!app?.editMode || app.focusActive) return;
        const editEl = e.target?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        const ph = closestImgPlaceholderEl(e.target, editEl);
        if (!ph) return;
        setTimeout(() => this.editImgPlaceholder(ph), 0);
      }, { signal });

      // Klick auf eine Tabelle öffnet den Gitter-Dialog — dieselbe Begründung
      // wie beim Diagramm: der Block ist `contenteditable="false"`
      // (markTablesAtomic), ohne diesen Weg gäbe es keine Möglichkeit, eine
      // gesetzte Tabelle zu ändern oder zu löschen. Ebenfalls notebook-only.
      document.addEventListener('click', (e) => {
        const app = window.__app;
        if (!app?.editMode || app.focusActive) return;
        const editEl = e.target?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        const table = closestTableEl(e.target, editEl);
        if (!table) return;
        // Ein Link in einer Zelle ist im atomaren Block klickbar wie in der
        // Leseansicht; im Edit-Modus heisst der Klick aber «Tabelle bearbeiten»,
        // nicht «Seite verlassen».
        e.preventDefault();
        this.openTableForEl(table);
      }, { signal });

      // Klick auf ein Bild öffnet den Bild-Dialog (Ersatztext, Bildnachweis,
      // Abbildung entfernen). `<img>` ist ein void-Element: es hat keinen
      // Caret-Slot, ist nach der harten Regel „Löschen an Blockgrenzen" kein
      // Löschziel für Backspace, und der Ersatztext hat im Satzspiegel
      // überhaupt keine Darstellung — ohne diesen Weg wäre beides unerreichbar.
      // Die `<figcaption>` daneben bleibt frei tippbar, ein Klick auf die
      // Legende öffnet also nichts. Ein Bild ohne `<figure>` (Import) öffnet
      // den Dialog ebenso — Ersatztext, Entfernen, und erst mit Nachweis oder
      // Darstellung wird es zur Abbildung. Ohne Maus: Alt+Enter in der Legende
      // (toolbar/image.js#_kbImageEdit). Ebenfalls notebook-only.
      document.addEventListener('click', (e) => {
        const app = window.__app;
        if (!app?.editMode || app.focusActive) return;
        const editEl = e.target?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        if (e.target?.tagName !== 'IMG') return;
        this.openImageForEl(closestFigureEl(e.target, editEl) || e.target);
      }, { signal });

      // <hr> ist ein void-Element ohne Caret-Slot — per Klick als
      // ".hr-selected" markieren, damit Backspace/Delete (in
      // toolbarCardMethods._onEditKeydown) es entfernen kann. Nur im
      // Notebook-Edit-Container; Klick irgendwo sonst hebt die Markierung auf.
      document.addEventListener('click', (e) => {
        const editEl = e.target?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        const hr = e.target.tagName === 'HR' ? e.target : null;
        hr?.classList.toggle('hr-selected');
        clearHrSelected(editEl, hr);
      }, { signal });
      // Undo/Redo und Übernahmen tauschen die markierte <hr> aus: Modifier mit.
      document.addEventListener('input', (e) => {
        const editEl = e.target?.closest?.('.page-content-view--editing.hr-clicked');
        if (editEl && !editEl.querySelector('hr.hr-selected')) clearHrSelected(editEl);
      }, { signal });

      // Void-<hr> hat keinen Caret-Slot: geht eine Text-Selektion über eine <hr>
      // hinweg, rendert der Browser den Caret schräg zwischen Linie und
      // Folgeabsatz. Solange die Selektion eine <hr> berührt, denselben
      // caret-color-Guard wie beim Klick setzen (siehe page-view.css). Klasse am
      // Edit-Container; kollabierte Selektion wird nicht behandelt (dort greift
      // die hr-selected-Klick-Logik).
      document.addEventListener('selectionchange', () => {
        // Ohne Edit-Session nichts zu tun: der Handler liefe sonst bei JEDER
        // Selektionsänderung der App (Chat, Suche, Findings) mit DOM-Scan mit.
        // Die Klasse wirkt nur im `--editing`-Scope, ein Rest im Lesemodus ist
        // wirkungslos und wird beim nächsten Edit-Selektionswechsel geräumt.
        if (!window.__app?.editMode) return;
        document.querySelectorAll('.page-content-view--editing.hr-in-selection')
          .forEach((el) => el.classList.remove('hr-in-selection'));
        const sel = document.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
        const range = sel.getRangeAt(0);
        const anchor = range.commonAncestorContainer;
        const editEl = (anchor.nodeType === 1 ? anchor : anchor.parentElement)
          ?.closest?.('.page-content-view--editing');
        if (!editEl) return;
        const touchesHr = Array.from(editEl.querySelectorAll('hr'))
          .some((hr) => range.intersectsNode(hr));
        if (touchesHr) editEl.classList.add('hr-in-selection');
      }, { signal });
    },

    destroy() {
      this._toolbarAbort?.abort();
      this._bubbleUnwatch?.();
      this.closeActionMenu?.();
      if (this._bubbleRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._bubbleRaf);
    },

    // Letzte Caret-Range im Notebook-Editor merken (Einfügeort der Seiten-
    // Toolbar). Nur im Edit-Modus und nur, wenn die Selektion im Editor liegt.
    _rememberEditRange() {
      const app = window.__app;
      if (!app?.editMode || app.focusActive) return;
      const sel = document.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      if (!el?.closest?.('.page-content-view--editing')) return;
      this._lastEditRange = range.cloneRange();
    },

    ...toolbarCardMethods,
  }));
}
