// Querverweis einfügen (Notebook-Editor). Inline am Caret, nicht als Block.
// Vorbild ist der Beleg-Picker in cite.js: Range sichern → kleines Panel → an
// der gesicherten Range einfügen.
//
// DREI EINSTIEGE: Bubble-Toolbar (markierte Stelle wird ersetzt), «Einfügen»-
// Gruppe der Seiten-Toolbar (am Caret, über panel-methods.js#
// insertFromPageToolbar) und das Slash-Item `querverweis` (Tastatur). Ein
// kollabierter Caret fügt ein, eine Selektion wird ersetzt.
//
// BEARBEITEN: Klick auf einen bestehenden Verweis → `openXrefForEl` (Ziel
// wechseln, Anzeigeform ändern, Verweis entfernen). Pendant zu
// cite.js#openCiteForChip: dasselbe Panel, vorbefüllt mit Ziel und Form, und
// `_commitXref` ersetzt genau diesen Verweis statt einen zweiten einzufügen.
//
// Der eingefügte Verweis trägt seine Nummer als Text (Cache) und
// `data-xref`/`data-xref-id` als Wahrheit — Markup-SSoT ist
// public/js/xrefs/xref-html.js.
//
// DIE NUMMER IM EDITOR IST EINE VORSCHAU. Sie folgt der nested-arabischen
// Vorgabe (1, 1.1, „Abb. 2.1"). Was im fertigen Dokument steht, entscheidet der
// Ausgabeweg: ein PDF-Profil mit römischer Nummerierung schreibt „Kapitel III",
// eines ohne Nummerierung den Kapiteltitel. Das ist kein Fehler, sondern der
// Kern des Features — lib/xref-render.js setzt den Text bei jedem Export neu.
//
// Nur Notebook: Focus-Editor und Bucheditor stellen Verweise dar und zerstören
// sie nicht, bringen aber keinen Einfügepfad mit.

import { getEditEl, historyStep } from './_shared.js';
import {
  capHits, cycleIdx, htmlToElement, insertHtmlAtRange, onPickerKeydown, placeCaretAfter, rangeInEditor,
  restoreEditorRange, trackPanelRange,
} from './caret-panel.js';
import {
  buildXrefHtml, markXrefsAtomic, collectXrefs, XREF_ATTR_KIND, XREF_ATTR_ID,
} from '../../../xrefs/xref-html.js';
import { formatXref } from '../../../xrefs/xref-format.js';
// Ziel-Liste und Vorschau-Nummern teilt sich der Picker mit den
// Legenden-Nummern der Leseansichten (xrefs/caption-preview.js) — ein Cache,
// ein Stand.
import { loadXrefTargets, previewNumbers, invalidateXrefTargetCache } from '../../../xrefs/target-cache.js';
import { trackUsageEvent } from '../../../features-usage.js';

export { invalidateXrefTargetCache };

// Deckel der Trefferliste — wie beim Beleg-Picker: mehr als 40 Zeilen scannt
// niemand, und der Picker soll bei langen Büchern nicht zur Endlosliste werden.
const XREF_MAX_HITS = 40;

export const xrefMethods = {
  // Panel öffnen: Caret-Range sichern, positionieren, Ziele laden.
  async openXrefInput() {
    const app = window.__app;
    if (!app?.editMode || app.focusActive) return;
    const editEl = getEditEl();
    if (!editEl) return;
    // Caret, sonst die zuletzt im Editor gesehene Stelle, sonst das Ende des
    // Inhalts (panel-methods.js#_editRangeForInsert) — wie beim Beleg.
    this._xrefRange = trackPanelRange(this._editRangeForInsert(editEl));
    this._xrefEditEl = null;
    this.xrefEditing = false;
    this._resetXrefFields('label');
    this.bubbleShow = false;
    this.xrefShow = true;
    this._openCaretPanelAt('xref');
    await this._fillXrefTargets();
  },

  // Bestehenden Verweis bearbeiten (Klick-Handler in cards/editor-toolbar-card.js).
  // Die Range umfasst den Verweis selbst — der Commit-Pfad ersetzt genau ihn.
  // Anzeigeform und Ziel kommen aus dem Markup (collectXrefs normalisiert sie
  // wie jeder andere Leser); das aktuelle Ziel steht ohne Suchbegriff vorne.
  async openXrefForEl(el) {
    const app = window.__app;
    if (!app?.editMode || app.focusActive) return;
    const editEl = getEditEl();
    if (!editEl || !el || !editEl.contains(el)) return;
    const cur = collectXrefs(el.parentNode).find(x => x.el === el);
    if (!cur) return;
    const range = (editEl.ownerDocument || document).createRange();
    range.selectNode(el);
    this._xrefRange = range;
    this._xrefEditEl = el;
    this.xrefEditing = true;
    this._resetXrefFields(cur.fmt);
    this.bubbleShow = false;
    this.xrefShow = true;
    this._openCaretPanelAt('xref');
    await this._fillXrefTargets();
  },

  _resetXrefFields(fmt) {
    this.xrefQuery = '';
    this.xrefIdx = 0;
    this.xrefFmt = fmt || 'label';
    this.xrefError = false;
  },

  async _fillXrefTargets() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId) { this.xrefTargets = []; this.xrefHits = []; return; }
    this.xrefLoading = true;
    try {
      const data = await loadXrefTargets(bookId);
      const { chapterLabels, figNums, tblNums, depthById } = previewNumbers(data);
      // Eine flache Liste in Buch-Leserichtung: erst die Kapitel (mit ihrer
      // Hierarchie-Einrückung), dann die Abbildungen, dann die Tabellen. Alle
      // tragen ihre Vorschau-Nummer schon hier, damit der Picker zeigt, was
      // gleich im Text steht.
      this.xrefTargets = [
        ...data.chapters.map(c => ({
          kind: 'chapter',
          target: c.target,
          title: c.title,
          number: chapterLabels.get(String(c.target)) || null,
          depth: depthById.get(String(c.target)) || 1,
        })),
        ...data.figures.map(f => ({
          kind: 'figure',
          target: f.target,
          title: f.title,
          number: figNums.get(f.target) || null,
          depth: 1,
          pageName: f.pageName,
        })),
        ...data.tables.map(t => ({
          kind: 'table',
          target: t.target,
          title: t.title,
          number: tblNums.get(t.target) || null,
          depth: 1,
          pageName: t.pageName,
        })),
      ];
    } catch (_) {
      this.xrefTargets = [];
      this.xrefError = true;
    } finally {
      this.xrefLoading = false;
      this._recomputeXrefHits();
      if (this.xrefShow) this._schedCaretPanelPosition('xref', { opening: true });
    }
    // Fokus ins Suchfeld — erst dann gehört Esc/↑/↓/Enter dem Picker. Ein
    // `$nextTick` allein greift zu früh, wenn die Ziele aus dem Cache kommen:
    // das Panel ist dann noch `display:none` und nimmt keinen Fokus. Darum im
    // nächsten Frame nachfassen, solange das Panel offen ist.
    this.$nextTick(() => {
      const focus = () => { if (this.xrefShow) this.$refs?.xrefFilter?.focus(); };
      focus();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
    });
  },

  // Trefferliste neu berechnen. Ergebnis liegt in `xrefHits` (deklarierter
  // State), nicht als Methode im Template — dieselbe Begründung wie bei
  // `_recomputeCiteHits`: das Panel liest die Liste mehrfach pro Render.
  // Aufrufer: nach dem Laden und der $watch auf `xrefQuery`.
  _recomputeXrefHits() {
    const q = (this.xrefQuery || '').trim().toLowerCase();
    const list = this.xrefTargets || [];
    let hits = q
      ? list.filter(t => `${t.title} ${t.number || ''} ${t.pageName || ''}`.toLowerCase().includes(q))
      : list;
    // Beim Bearbeiten steht das aktuelle Ziel ohne Suchbegriff vorne — sonst
    // läge es in langen Büchern hinter dem Deckel, und Enter (etwa nach einem
    // Wechsel nur der Anzeigeform) träfe ein fremdes Ziel.
    const ed = this._xrefEditEl;
    if (!q && ed) {
      const kind = ed.getAttribute(XREF_ATTR_KIND);
      const id = String(ed.getAttribute(XREF_ATTR_ID) || '').toLowerCase();
      const cur = list.find(t => t.kind === kind && String(t.target).toLowerCase() === id);
      if (cur) hits = [cur, ...hits.filter(t => t !== cur)];
    }
    this.xrefHits = capHits(hits, XREF_MAX_HITS);
    if (this.xrefIdx >= this.xrefHits.length) this.xrefIdx = 0;
  },

  // Vorschautext einer Zeile — genau das, was `_commitXref` einfügen würde.
  xrefPreview(hit) {
    if (!hit) return '';
    const lang = window.__app?.citationLangForCurrentBook || 'de';
    return formatXref({
      kind: hit.kind,
      fmt: this.xrefFmt || 'label',
      entry: { number: hit.number, title: hit.title },
      lang,
    }) || hit.title || '';
  },

  xrefMove(delta) {
    if (!this.xrefHits.length) return;
    this.xrefIdx = cycleIdx(this.xrefIdx, delta, this.xrefHits.length);
  },

  _onXrefKeydown(e) {
    onPickerKeydown(e, {
      onClose: () => this._closeXref(),
      onMove: (d) => this.xrefMove(d),
      onEnter: () => {
        const hit = this.xrefHits[this.xrefIdx];
        if (hit) this._commitXref(hit);
      },
    });
  },

  // Verweis an der gesicherten Range einfügen.
  _commitXref(hit) {
    const editEl = getEditEl();
    let range = this._xrefRange;
    if (!editEl || !range || !hit?.target) { this._closeXref(); return; }
    const edited = this._xrefEditEl;
    // Der angeklickte Verweis ist inzwischen weg (Remote-Update, Undo): nichts
    // irgendwo anders hinschreiben, sondern abbrechen und es sagen (wie beim
    // Beleg-Chip).
    if (edited && !(edited.isConnected && editEl.contains(edited))) {
      window.__app?._showJobToast?.({
        message: window.__app?.t?.('editor.toolbar.xrefStale'), severity: 'warn', jobType: 'xref', bookId: null,
      });
      this._closeXref({ restore: false });
      return;
    }
    // Gesicherte Stelle hängt nicht mehr im Editor (Inhalt ersetzt, während der
    // Picker offen war): neu bestimmen wie beim Öffnen (caret-panel.js#rangeInEditor).
    if (!edited && !rangeInEditor(range, editEl)) range = this._editRangeForInsert(editEl);

    const text = this.xrefPreview(hit);
    const html = buildXrefHtml({
      kind: hit.kind,
      target: hit.target,
      fmt: this.xrefFmt || 'label',
      text,
    });
    if (!html) { this._closeXref(); return; }

    editEl.focus();

    // Bestehenden Verweis am Ort ersetzen statt einen zweiten daneben zu
    // setzen. Neu gebaut (buildXrefHtml), nicht Attribute geflickt: eine
    // Quelle für das Markup, und die Vorgabe-Form trägt kein Attribut.
    if (edited) {
      const fresh = htmlToElement(html, editEl.ownerDocument || document);
      if (!fresh) { this._closeXref(); return; }
      historyStep();
      edited.parentNode.replaceChild(fresh, edited);
      markXrefsAtomic(editEl);
      placeCaretAfter(fresh);
      window.__app?._markEditDirty?.();
      trackUsageEvent('xref.applied', { kind: hit.kind });
      this._closeXref({ restore: false });
      return;
    }

    // `replaceContents`: eine markierte Stelle WIRD hier ersetzt — der Verweis
    // tritt an ihre Stelle im Satz (anders als der Beleg, der sie nachweist).
    // Am kollabierten Caret wird nur eingefügt. Trennzeichen ist ein
    // gewöhnliches Leerzeichen, weil der Verweis Fliesstext ist; Caret dahinter
    // besorgt der Helfer.
    insertHtmlAtRange(range, html, { after: ' ', replaceContents: !range.collapsed });

    // Der frisch eingefügte Verweis ist noch nicht atomar (markXrefsAtomic läuft
    // sonst nur beim Mount). Direkt nachziehen, sonst tippt der User in den
    // Verweis hinein statt dahinter. Idempotent.
    markXrefsAtomic(editEl);

    window.__app?._markEditDirty?.();
    trackUsageEvent('xref.applied', { kind: hit.kind });
    this._closeXref();
  },

  // Verweis entfernen (nur beim Bearbeiten sichtbar). Caret an seine Stelle.
  _removeXref() {
    const editEl = getEditEl();
    const el = this._xrefEditEl;
    if (!editEl || !el || !el.isConnected || !editEl.contains(el)) { this._closeXref(); return; }
    editEl.focus();
    historyStep();
    const doc = editEl.ownerDocument || document;
    const at = doc.createRange();
    at.setStartBefore(el);
    at.collapse(true);
    const sel = doc.getSelection?.();
    if (sel) { sel.removeAllRanges(); sel.addRange(at); }
    el.remove();
    window.__app?._markEditDirty?.();
    this._closeXref({ restore: false });
  },

  // Verworfen → Caret zurück an die gesicherte Stelle; nach dem Einfügen steht
  // er schon hinter dem Verweis. `restore: false`: closeAllEditorPanels und die
  // Commit-Wege, die den Caret selbst setzen.
  _closeXref({ restore = true } = {}) {
    const range = this._xrefRange;
    this.xrefShow = false;
    this.xrefQuery = '';
    this.xrefIdx = 0;
    this.xrefHits = [];
    this.xrefError = false;
    // Verworfen nach Klick auf einen Verweis: die Range umfasst ihn
    // (selectNode). Hinter ihn kollabieren — sonst bliebe er markiert und der
    // nächste Tastendruck überschriebe ihn.
    if (restore && range && this._xrefEditEl && !range.collapsed) range.collapse(false);
    this.xrefEditing = false;
    this._xrefEditEl = null;
    this._xrefRange = null;
    if (restore) restoreEditorRange(range);
  },
};
