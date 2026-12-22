// Diagramm-Dialog des Notebook-Editors: Quelltext links, Live-Vorschau rechts.
//
// Warum ein Dialog und kein Inline-Block wie Gedicht oder Blockzitat:
// Diagramm-Code ist mehrzeilig und einrueckungsempfindlich. Chromium erzeugt in
// einem `<pre>` im contenteditable pro Enter eine `<div>`-Zeile und baeckt beim
// Verschmelzen von Bloecken berechnete CSS-Werte als Inline-`style` ein (siehe
// harte Regel „Loeschen an Blockgrenzen") — der Code waere nach wenigen
// Handgriffen kaputt. Der persistierte Block ist deshalb atomar
// (`contenteditable="false"`, markDiagramsAtomic) und wird ausschliesslich hier
// bearbeitet.
//
// Der Dialog gehoert zum Karten-Scope (editorToolbarCard), also `x-ref` +
// showModal() statt des `modal()`-Primitivs, und `@close` ist der EINZIGE
// Aufraeumpunkt — ESC, Backdrop und Abbrechen laufen alle durch `dlg.close()`.
// Caret merken/zurueck, Backdrop- und Esc-Rueckfrage: panel-methods.js.

import { getEditEl } from '../../utils.js';
import { replaceBlockOutsideList, ensureSlotAfter, historyStep } from './_shared.js';
import { htmlToElement, liveEditTarget, placeBlockNode } from './caret-panel.js';
import { buildDiagramHtml, diagramCode, DIAGRAM_MAX_CHARS } from '../../../diagram/mermaid-html.js';
import { renderDiagramSvg } from '../../../diagram/mermaid-view.js';

// Vorschau erst, wenn der Nutzer kurz innehaelt. Jeder Tastendruck durch den
// mermaid-Parser zu jagen laesst die Eingabe haken, und ein halbfertiger Graph
// ist ohnehin meistens ungueltig.
const PREVIEW_DEBOUNCE_MS = 450;

// Startvorlagen. Ein leeres Feld vor einer Diagrammsprache ist eine Sackgasse —
// die vier decken ab, was in Sachbuch und Manuskript tatsaechlich vorkommt.
// Bewusst kurz: sie sollen als Beispiel gelesen und ueberschrieben werden.
// Das Geruest ist Mermaid-Syntax; jeder Beispieltext ist ein Platzhalter
// `{name}`, der aus `editor.diagram.tplText.<key>.<name>` in der UI-Sprache
// kommt — eine englische Oberflaeche bekommt kein deutsches Beispiel.
export const DIAGRAM_TEMPLATES = [
  { key: 'flow', code: 'flowchart TD\n  A[{start}] --> B{{decision}}\n  B -->|{yes}| C[{outcomeA}]\n  B -->|{no}| D[{outcomeB}]' },
  { key: 'sequence', code: 'sequenceDiagram\n  {personA}->>{personB}: {question}\n  {personB}-->>{personA}: {answer}' },
  { key: 'timeline', code: 'timeline\n  title {title}\n  1904 : {first}\n  1912 : {second}' },
  { key: 'mindmap', code: 'mindmap\n  root(({topic}))\n    {branchA}\n    {branchB}' },
];

// Vorlage mit den Beispieltexten der UI-Sprache fuellen. `translate(key)` liefert
// den Text; fehlt er, bleibt der Platzhaltername stehen (sichtbar statt leer).
// Die Mermaid-Syntax `{…}` der Raute ist doppelt geschweift im Geruest und
// wird hier zur einfachen Klammer.
export function fillDiagramTemplate(tpl, translate) {
  if (!tpl) return '';
  return tpl.code.replace(/\{\{(\w+)\}\}|\{(\w+)\}/g, (_, rhomb, plain) => {
    const name = rhomb || plain;
    const txt = translate?.(`editor.diagram.tplText.${tpl.key}.${name}`) || name;
    return rhomb ? `{${txt}}` : txt;
  });
}

export const diagramMethods = {
  /** Einfuegen: `block` ist der (leere) Trigger-Block aus dem Slash-Menue, der
   *  beim Bestaetigen ersetzt wird. */
  openDiagramDialog(block, { after = null } = {}) {
    this._diagramBlock = block || null;
    this._diagramAfter = after || null;
    this._diagramEditEl = null;
    this.diagramEditing = false;
    this.diagramSource = '';
    this.diagramError = '';
    this._openDiagramDlg();
  },

  /** Bearbeiten: `el` ist ein bestehender `pre.mermaid`. */
  openDiagramForEl(el) {
    if (!el) return;
    this._diagramBlock = null;
    this._diagramAfter = null;
    this._diagramEditEl = el;
    this.diagramEditing = true;
    this.diagramSource = diagramCode(el);
    this.diagramError = '';
    this._openDiagramDlg();
    this._schedDiagramPreview(0);
  },

  _openDiagramDlg() {
    // Kein Rest des vorigen Dialogs: Vorschau leeren, ein noch laufender Render
    // gehört nicht mehr hierher (Laufnummer weiter).
    this._diagramPreviewRun = (this._diagramPreviewRun || 0) + 1;
    this.$refs?.diagramPreview?.replaceChildren();
    this.diagramPreviewing = false;
    const dlg = this.$refs?.diagramDlg;
    if (!dlg) return;
    this._beginDialog('diagram');
    if (!dlg.open) dlg.showModal();
    // Fokus in den Quelltext, nicht auf den ersten Button — der Nutzer will
    // tippen, nicht klicken.
    queueMicrotask(() => this.$refs?.diagramInput?.focus());
  },

  closeDiagramDialog() {
    this.$refs?.diagramDlg?.close();
  },

  /** Einziger Aufraeumpunkt (siehe Modulkopf). */
  onDiagramDialogClose() {
    if (this._diagramPreviewTimer) {
      clearTimeout(this._diagramPreviewTimer);
      this._diagramPreviewTimer = null;
    }
    // Ein noch laufender Render darf nicht in den nächsten Dialog schreiben.
    this._diagramPreviewRun = (this._diagramPreviewRun || 0) + 1;
    this._diagramBlock = null;
    this._diagramAfter = null;
    this._diagramEditEl = null;
    this.diagramEditing = false;
    this.diagramSource = '';
    this.diagramError = '';
    this.diagramPreviewing = false;
    const host = this.$refs?.diagramPreview;
    if (host) host.replaceChildren();
    this._endDialog();
  },

  diagramApplyTemplate(key) {
    const tpl = DIAGRAM_TEMPLATES.find(t => t.key === key);
    if (!tpl) return;
    const app = window.__app;
    this.diagramSource = fillDiagramTemplate(tpl, (k) => {
      const v = app?.t?.(k);
      return v && v !== k ? v : '';
    });
    this._schedDiagramPreview(0);
    this.$refs?.diagramInput?.focus();
  },

  diagramTemplateList() {
    const app = window.__app;
    return DIAGRAM_TEMPLATES.map(t => ({
      key: t.key,
      label: app?.t?.('editor.diagram.tpl.' + t.key) || t.key,
    }));
  },

  onDiagramInput() {
    this._schedDiagramPreview(PREVIEW_DEBOUNCE_MS);
  },

  _schedDiagramPreview(delay) {
    if (this._diagramPreviewTimer) clearTimeout(this._diagramPreviewTimer);
    this._diagramPreviewTimer = setTimeout(() => {
      this._diagramPreviewTimer = null;
      this._renderDiagramPreview();
    }, delay);
  },

  async _renderDiagramPreview() {
    const host = this.$refs?.diagramPreview;
    if (!host) return;
    const code = (this.diagramSource || '').trim();
    if (!code) {
      host.replaceChildren();
      this.diagramError = '';
      return;
    }
    if (code.length > DIAGRAM_MAX_CHARS) {
      host.replaceChildren();
      this.diagramError = window.__app?.t?.('editor.diagram.tooLong', { max: DIAGRAM_MAX_CHARS }) || '';
      return;
    }
    this.diagramPreviewing = true;
    // Jeder Lauf bekommt eine Nummer — tippt der Nutzer weiter, waehrend ein
    // Render laeuft, darf dessen spaeter eintreffendes Ergebnis die neuere
    // Vorschau nicht ueberschreiben.
    const run = (this._diagramPreviewRun = (this._diagramPreviewRun || 0) + 1);
    try {
      const svg = await this._diagramSvg(code, 'mmd-preview-' + run);
      if (run !== this._diagramPreviewRun) return;
      // mermaid liefert im securityLevel 'strict' bereits bereinigtes SVG.
      host.innerHTML = svg;
      this.diagramError = '';
    } catch (err) {
      if (run !== this._diagramPreviewRun) return;
      host.replaceChildren();
      // Übersetzter Vorspann + die Meldung von mermaid (englisch, nennt Zeile
      // und Zeichen — genau das, was beim Korrigieren hilft). Als textContent,
      // nicht als HTML: sie enthaelt Teile des Quelltexts.
      const head = window.__app?.t?.('editor.diagram.invalid') || '';
      const detail = String(err?.message || '').split('\n')[0];
      this.diagramError = detail ? `${head} ${detail}`.trim() : head;
    } finally {
      if (run === this._diagramPreviewRun) this.diagramPreviewing = false;
    }
  },

  /** Render-Naht (in Unit-Tests ersetzbar). */
  _diagramSvg(code, id) {
    return renderDiagramSvg(code, id);
  },

  /** Quelltext ueber dem Deckel? Sperrt «Uebernehmen» im Dialog. */
  diagramTooLong() {
    return (this.diagramSource || '').trim().length > DIAGRAM_MAX_CHARS;
  },

  /** Uebernehmen. Ein ungueltiges Diagramm wird bewusst NICHT abgelehnt: der
   *  Quelltext ist die Wahrheit, und ein halbfertiger Graph, den man morgen
   *  weiterschreibt, darf im Manuskript stehen. Er zeigt dann eben seinen Code
   *  statt eines Bildes. Verhindert wird nur das Leere und das Uferlose — das
   *  Uferlose meldet sich sofort, nicht erst mit der verzoegerten Vorschau.
   *  Ein bestehendes Diagramm, dessen Quelltext geleert wurde, ist eine
   *  Loesch-Absicht: Rueckfrage wie beim Knopf «Diagramm entfernen». */
  async applyDiagram() {
    const code = (this.diagramSource || '').trim();
    if (!code) {
      if (this._diagramEditEl) await this.removeDiagram();
      else this.closeDiagramDialog();
      return;
    }
    if (this.diagramTooLong()) {
      this.diagramError = window.__app?.t?.('editor.diagram.tooLong', { max: DIAGRAM_MAX_CHARS }) || '';
      return;
    }

    const editEl = getEditEl();
    if (!editEl) { this.closeDiagramDialog(); return; }

    // Bearbeiten: der Block im AKTUELLEN Inhalt (Begruendung wie
    // table.js#applyTable) — sonst Hinweis und nichts schreiben.
    let edited = null;
    if (this._diagramEditEl) {
      edited = liveEditTarget(this._diagramEditEl, editEl);
      if (!edited) { this._staleTargetToast('diagram'); this.closeDiagramDialog(); return; }
    }

    const node = htmlToElement(buildDiagramHtml(code));
    if (!node) { this.closeDiagramDialog(); return; }
    node.setAttribute('contenteditable', 'false');

    // Block-ID mitnehmen wie in table.js#applyTable: ohne sie sähen Block-Merge
    // und Konfliktauflösung «gelöscht + neu» statt «geändert».
    const bid = edited?.getAttribute?.('data-bid');
    if (bid) node.setAttribute('data-bid', bid);
    if (edited) {
      historyStep();
      replaceBlockOutsideList(editEl, edited, node);
    } else {
      placeBlockNode(editEl, node, this._liveInsertTarget({ replace: this._diagramBlock, after: this._diagramAfter }));
    }
    ensureSlotAfter(node);
    // Caret beim Schliessen in den Absatz dahinter (`_endDialog`).
    this._dialogInserted = node;
    window.__app?._markEditDirty?.();
    this.closeDiagramDialog();
  },

  /** Diagramm loeschen (nur im Bearbeiten-Modus sichtbar). Der Block ist atomar,
   *  ohne diesen Weg gaebe es keinen — Backspace davor loescht ihn zwar, setzt
   *  aber voraus, dass man den Caret ueberhaupt dorthin bekommt. Mit
   *  Rueckfrage wie bei der Tabelle; verneint bleibt der Dialog offen. */
  async removeDiagram() {
    const app = window.__app;
    const ok = await app?.appConfirm?.({
      message: app.t('editor.diagram.removeConfirm'),
      confirmLabel: app.t('editor.diagram.remove'),
      danger: true,
    });
    if (!ok) return;
    const el = liveEditTarget(this._diagramEditEl, getEditEl());
    if (el) {
      historyStep();
      el.remove();
      window.__app?._markEditDirty?.();
    } else if (this._diagramEditEl) {
      this._staleTargetToast('diagram');
    }
    this.closeDiagramDialog();
  },
};
