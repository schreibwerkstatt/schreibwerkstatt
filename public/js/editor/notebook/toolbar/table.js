// Tabellen-Dialog des Notebook-Editors: ein Gitter aus Zellenfeldern plus
// Beschriftung und Spaltenausrichtung.
//
// Warum ein Dialog und keine bearbeitbare Tabelle im Manuskript: Chromium baeckt
// beim Verschmelzen von Zellen die berechneten CSS-Werte als Inline-`style` ein
// (dieselbe Ursache wie bei den Blockgrenzen von figure/blockquote/pre, siehe
// harte Regel „Loeschen an Blockgrenzen"), und `style` darf nach der Regel
// „Styles nur in public/css" nicht in die Persistenz. Dazu kaeme die
// Zell-Selektion, das Loeschen ueber Zellgrenzen und ein eigener Undo-Pfad. Der
// persistierte Block ist deshalb atomar (`contenteditable="false"`,
// markTablesAtomic) und wird ausschliesslich hier bearbeitet.
//
// Der Dialog gehoert zum Karten-Scope (editorToolbarCard), also `x-ref` +
// showModal() statt des `modal()`-Primitivs, und `@close` ist der EINZIGE
// Aufraeumpunkt — ESC, Backdrop und Abbrechen laufen alle durch `dlg.close()`.
// Caret merken/zurueck, Backdrop- und Esc-Rueckfrage: panel-methods.js
// (`_beginDialog`/`_endDialog`, `requestDialogClose`).
//
// EINGABE IST NOTEBOOK-ONLY (wie beim Diagramm). Focus-Editor und Bucheditor
// stellen Tabellen nur dar.

import { getEditEl } from '../../utils.js';
import {
  replaceBlockOutsideList, ensureSlotAfter, caretRangeIn, topLevelBlock,
  caretAtBlockStart, caretAtBlockEnd, historyStep,
} from './_shared.js';
import { htmlToElement, liveEditTarget, placeBlockNode } from './caret-panel.js';
import {
  buildTableHtml, tableModel, emptyTableModel, isTableEl, isBlankCell, trimTableModel,
} from '../../../table/table-html.js';

// Startgroesse einer neuen Tabelle. Drei Spalten, weil zwei nach Liste aussehen
// und vier auf dem Handy nicht mehr lesbar sind; zwei Datenzeilen, damit die
// Kopfzeile als solche erkennbar ist.
const NEW_COLS = 3;
const NEW_ROWS = 2;

const lossyLabel = (r) => window.__app?.t?.('editor.table.lossyReason.' + r) || r;

/** Hinweis nach dem Einfuegen einer Tabelle in den Text, wenn sie vereinfacht
 *  ankam (`onTableLoss` aus utils/html/paste.js). */
export function tableLossToast(reasons) {
  const app = window.__app;
  app?._showJobToast?.({
    message: app.t('editor.table.pasteLost', { reasons: reasons.map(lossyLabel).join(', ') }),
    severity: 'warn', jobType: 'table', bookId: null,
  });
}

export const tableMethods = {
  /** Einfuegen: `block` ist der (leere) Trigger-Block aus dem Slash-Menue, der
   *  beim Bestaetigen ersetzt wird; `after` der Top-Level-Block, hinter dem die
   *  Tabelle landet (Seiten-Toolbar am Caret in einem nicht leeren Absatz). */
  openTableDialog(block, { after = null } = {}) {
    this._tableBlock = block || null;
    this._tableAfter = after || null;
    this._tableEditEl = null;
    this.tableEditing = false;
    this.tableLossyReasons = [];
    this._tableHeaderStash = null;
    this.tableModelState = emptyTableModel(NEW_COLS, NEW_ROWS);
    this._tableResetIds();
    this._openTableDlg();
  },

  /** Bearbeiten: `el` ist eine bestehende `<table>` im Manuskript. */
  openTableForEl(el) {
    if (!el) return;
    this._tableBlock = null;
    this._tableAfter = null;
    this._tableEditEl = el;
    this.tableEditing = true;
    this._tableHeaderStash = null;
    const m = tableModel(el);
    if (!m.header && !m.rows.length) {
      // Kein einziges `<tr>`: nichts zu zeigen, also das Startgitter.
      this.tableModelState = { ...emptyTableModel(NEW_COLS, NEW_ROWS), caption: m.caption };
    } else {
      // Eine Tabelle, die nur aus der Kopfzeile besteht, bekommt eine leere
      // Datenzeile dazu — der Dialog braucht mindestens eine, und ein
      // Startgitter an ihrer Stelle wuerde den Kopf beim Speichern ueberschreiben.
      if (!m.rows.length) m.rows.push(Array.from({ length: m.align.length }, () => this._blankCell()));
      // Eine Tabelle ohne Kopfzeile (Import-Markup) bekommt keine aufgezwungen —
      // sonst wuerde die erste Datenzeile zur Ueberschrift.
      this.tableModelState = m;
    }
    // Verlustbehaftete Faelle VOR dem Speichern ansagen, mit Grund. Der Dialog
    // kann sie nicht darstellen; wer hier uebernimmt, planiert sie. Das soll
    // eine Entscheidung sein, keine Ueberraschung.
    this.tableLossyReasons = m.lossyReasons || [];
    this._tableResetIds();
    this._openTableDlg();
  },

  _openTableDlg() {
    const dlg = this.$refs?.tableDlg;
    if (!dlg) return;
    this._tableDlgEl = dlg;
    this.tableHistoryReset();
    this._beginDialog('table');
    if (!dlg.open) dlg.showModal();
    // Fokus in die erste Zelle: der Inhalt ist das, was man hier tippt; die
    // Beschriftung ist optional und steht ein Tab davor.
    this.tableFocusFirstCell();
  },

  closeTableDialog() {
    this.$refs?.tableDlg?.close();
  },

  /** Einziger Aufraeumpunkt (siehe Modulkopf). */
  onTableDialogClose() {
    this._tableBlock = null;
    this._tableAfter = null;
    this._tableEditEl = null;
    this.tableEditing = false;
    this.tableLossyReasons = [];
    this._tableHeaderStash = null;
    this.tableModelState = emptyTableModel(NEW_COLS, NEW_ROWS);
    this._tableResetIds();
    this.tableHistoryReset();
    this.closeActionMenu?.();
    this._endDialog();
  },

  /** Strg/Cmd+S im Dialog: wie «Speichern»/«Einfuegen» — gleiche Bedingung wie
   *  `:disabled` am Knopf. Ohne den Griff speicherte der globale Kuerzel des
   *  Notebooks den Abschnitt ohne die Aenderung aus dem Dialog. */
  tableSaveShortcut() {
    if (!this.tableEditing && this.tableIsEmpty()) return;
    this.applyTable();
  },

  /** Enter in der Beschriftung: weiter in die erste Zelle. */
  tableCaptionEnter() {
    this.tableFocusFirstCell();
  },

  /** Klartext-Gruende fuer die Verlust-Warnung. */
  tableLossyLabels() {
    return (this.tableLossyReasons || []).map(lossyLabel);
  },

  /** Ist die Tabelle leer? Beschriftung allein zaehlt nicht — eine Beschriftung
   *  ohne Tabelle ist keine Tabelle. */
  tableIsEmpty() {
    const m = this.tableModelState;
    if (!m) return true;
    return [...(m.header || []), ...m.rows.flat()].every(isBlankCell);
  },

  // ── Uebernehmen / Entfernen ───────────────────────────────────────────────

  /** Uebernehmen. Eine leere neue Tabelle wird verworfen statt eingefuegt —
   *  sie waere im Manuskript ein Rahmen ohne Inhalt, und der Weg zurueck
   *  fuehrt wieder durch diesen Dialog. Eine bestehende, deren Zellen alle
   *  geleert wurden, ist eine Loesch-Absicht: Rueckfrage wie beim Knopf
   *  «Tabelle entfernen»; verneint bleibt der Dialog offen. */
  async applyTable() {
    // Nichts geaendert: nichts schreiben. Neu gebaut wuerde eine importierte
    // Tabelle planiert (verbundene Zellen, Zeilenkoepfe, Bilder in Zellen —
    // `tableLossyReasons`), nur weil jemand den Dialog per Klick geoeffnet
    // und mit «Speichern» wieder geschlossen hat. Vor der Leer-Pruefung: eine
    // unberuehrte Tabelle nur aus Bildern ist keine Loesch-Absicht.
    if (this.tableEditing && !this._dialogDirty('table')) { this.closeTableDialog(); return; }
    if (this.tableIsEmpty()) {
      if (this._tableEditEl) await this.removeTable({ messageKey: 'editor.table.emptyRemoveConfirm' });
      else this.closeTableDialog();
      return;
    }
    const editEl = getEditEl();
    if (!editEl) { this.closeTableDialog(); return; }

    // Bearbeiten: die Tabelle im AKTUELLEN Inhalt. Ein stiller Block-Merge
    // (edit/conflict.js) mountet den Inhalt neu, waehrend der Dialog offen ist;
    // ueber `data-bid` wiedergefunden, sonst Hinweis und nichts schreiben —
    // nie eine Kopie mit derselben ID ans Abschnittsende.
    let edited = null;
    if (this._tableEditEl) {
      edited = liveEditTarget(this._tableEditEl, editEl);
      if (!edited) { this._staleTargetToast('table'); this.closeTableDialog(); return; }
    }

    // Leere Kopfzeile und leere Zeilen am Ende speichert der Dialog nicht
    // (trimTableModel) — das Modell im Dialog bleibt dabei unangetastet.
    const node = htmlToElement(buildTableHtml(trimTableModel(this.tableModelState)));
    if (!node) { this.closeTableDialog(); return; }
    node.setAttribute('contenteditable', 'false');
    // Block-ID mitnehmen: an ihr haengen Querverweise (`data-xref="table"`)
    // und der Block-Merge. `buildTableHtml` vergibt bewusst keine — ohne
    // Uebernahme vergaebe ensureBlockIds beim Speichern eine neue, und jeder
    // Verweis auf diese Tabelle liefe ins Leere.
    const bid = edited?.getAttribute?.('data-bid');
    if (bid) node.setAttribute('data-bid', bid);

    if (edited) {
      historyStep();
      replaceBlockOutsideList(editEl, edited, node);
    } else {
      placeBlockNode(editEl, node, this._liveInsertTarget({ replace: this._tableBlock, after: this._tableAfter }));
    }
    ensureSlotAfter(node);
    // Caret beim Schliessen in den Absatz dahinter (`_endDialog`).
    this._dialogInserted = node;
    window.__app?._markEditDirty?.();
    this.closeTableDialog();
  },

  /** Tabelle loeschen (nur im Bearbeiten-Modus sichtbar). Der Block ist atomar,
   *  ohne diesen Weg gaebe es keinen verlaesslichen. Mit Rueckfrage (wie beim
   *  Diagramm): der Knopf steht im selben Fuss wie «Speichern». Undo bleibt
   *  zusaetzlich. Verneint bleibt der Dialog offen. */
  async removeTable({ messageKey = 'editor.table.removeConfirm' } = {}) {
    const app = window.__app;
    const ok = await app?.appConfirm?.({
      message: app.t(messageKey),
      confirmLabel: app.t('editor.table.remove'),
      danger: true,
    });
    if (!ok) return;
    const editEl = getEditEl();
    const el = liveEditTarget(this._tableEditEl, editEl);
    if (el) {
      historyStep();
      el.remove();
      window.__app?._markEditDirty?.();
    } else if (this._tableEditEl) {
      this._staleTargetToast('table');
    }
    this.closeTableDialog();
  },

  // ── Tastatur-Zugang ───────────────────────────────────────────────────────

  /** Alt+Enter neben einer Tabelle oeffnet ihren Dialog. Die Tabelle ist
   *  atomar und nimmt nie den Caret auf; ohne diesen Griff kaeme man nur per
   *  Maus hinein. «Neben» heisst: Caret am Anfang des Absatzes direkt dahinter
   *  oder am Ende des Absatzes direkt davor; ein leerer Absatz zwischen zwei
   *  Tabellen meint die davor. Nur Notebook (Dispatcher prueft focusActive). */
  _kbTableEdit(e) {
    if (e.key !== 'Enter' || !e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return false;
    const editEl = getEditEl();
    const range = editEl ? caretRangeIn(editEl) : null;
    if (!range?.collapsed) return false;
    const block = topLevelBlock(range.startContainer, editEl);
    if (!block || block === editEl || block.parentNode !== editEl) return false;
    const prev = block.previousElementSibling;
    const next = block.nextElementSibling;
    let table = null;
    if (isTableEl(prev) && caretAtBlockStart(range, block)) table = prev;
    else if (isTableEl(next) && caretAtBlockEnd(range, block)) table = next;
    if (!table) return false;
    e.preventDefault();
    this.openTableForEl(table);
    return true;
  },
};
