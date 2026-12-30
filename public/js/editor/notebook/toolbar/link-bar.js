// editorToolbarCard: Link-Bar (Cmd/Ctrl+Shift+K, Cmd/Ctrl+K auf einer
// Markierung, Bubble-Knopf). `this` = Sub-Komponente (editorToolbarCard).
//
// Teleportiertes Eingabefeld an Selektion/Caret. Die Range wird beim Öffnen
// geklont, weil das Fokussieren des Felds die Editor-Selektion verliert. Sitzt
// der Caret in einem bestehenden <a>, wird dieses bearbeitet (`_linkEl`).
//
//   • Esc: Caret bzw. Markierung wie vor dem Öffnen (`_linkRestore`). Danach und
//     nach Übernehmen/Entfernen ist nie der Linktext markiert — der nächste
//     Buchstabe überschriebe ihn.
//   • Klick daneben übernimmt eine geänderte, gültige Adresse; sonst verwirft er.
//   • Leeres Feld + Enter entfernt einen bestehenden Link.
//   • Beim Übernehmen nachgeprüft: wurde der Absatz ausgetauscht, während die Bar
//     offen war (stiller Merge), wird die Stelle wiedergefunden oder nichts
//     geschrieben (caret-panel.js#refindPanelRange/refindPanelEl).

import { getEditEl, _normalizeLinkUrl, _applyLinkAtRange, caretRangeIn, findAnchor, historyStep } from './_shared.js';
import {
  focusPanelInput, placeCaretAfter, refindPanelEl, refindPanelRange, restoreEditorRange, trackPanelEl, trackPanelRange,
} from './caret-panel.js';
import { isImeComposing } from '../../../utils/keys.js';
import { trimBlockEnd } from './range-end.js';

const rangeAround = (el) => {
  const r = document.createRange();
  r.selectNode(el);
  return r;
};

// Druck auf den Scrollbalken ist kein Klick daneben.
const onScrollbar = (e) => {
  const t = e.target;
  return !!t?.clientWidth && (e.offsetX > t.clientWidth || e.offsetY > t.clientHeight) && t.scrollHeight > t.clientHeight;
};

export const linkBarMethods = {
  openLinkInput() {
    const app = window.__app;
    if (!app?.editMode || app.focusActive) return;
    const editEl = getEditEl();
    if (!editEl) return;
    const live = caretRangeIn(editEl);
    if (!live) return;
    const range = trimBlockEnd(live, editEl).cloneRange();

    const anchor = findAnchor(range.startContainer, editEl)
      || (!range.collapsed ? findAnchor(range.endContainer, editEl) : null);
    this._linkRestore = live.cloneRange();
    this._linkEl = trackPanelEl(anchor, editEl);
    this._linkRange = anchor ? rangeAround(anchor) : trackPanelRange(range, editEl);
    if (anchor) {
      this.linkUrl = anchor.getAttribute('href') || '';
    } else {
      const selText = range.toString().trim();
      this.linkUrl = /^(https?:|mailto:)/i.test(selText) ? selText : '';
    }
    this._linkInitial = this.linkUrl;
    this.linkCanRemove = !!anchor;
    this.linkInvalid = false;

    this.bubbleShow = false;
    this.linkShow = true;
    // Position gegen das sichtbare Band (panel-methods.js): Flip, Klemmen,
    // Nachziehen bei Scroll/Tastatur.
    this._openCaretPanelAt('link');
    this.$nextTick(() => focusPanelInput(() => this.linkShow && this.$refs?.linkInput, { select: true }));
  },

  _commitLink() {
    const editEl = getEditEl();
    const raw = (this.linkUrl || '').trim();
    if (!editEl || !this._linkRange) { this._closeLink(); return; }
    if (!raw) {
      if (this._linkEl) this._removeLink(); else this._closeLink();
      return;
    }
    // Unverändert: nichts umschreiben (auch kein ungewöhnliches Ziel wie `#fn1`).
    if (this._linkEl && raw === (this._linkInitial || '').trim()) { this._closeLink(); return; }
    const url = _normalizeLinkUrl(raw);
    if (!url) {
      this.linkInvalid = true;
      this._schedCaretPanelPosition('link', { opening: true });
      return;
    }

    editEl.focus({ preventScroll: true });
    const el = refindPanelEl(this._linkEl, editEl);
    const range = this._linkEl ? null : refindPanelRange(this._linkRange, editEl);
    if (!el && !range) { this._stalePlaceToast('link'); this._closeLink({ restore: false }); return; }
    historyStep();
    if (el) {
      el.setAttribute('href', url);
      placeCaretAfter(el);
    } else {
      this._insertLink(range, url, editEl);
    }
    // Weder `setAttribute` noch `insertNode` feuern `input`: `_markEditDirty`
    // setzt Dirty, Draft und Autosave selbst.
    window.__app?._markEditDirty?.();
    this._closeLink({ restore: false });
  },

  _insertLink(range, url, editEl) {
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    const wasCaret = range.collapsed;
    _applyLinkAtRange(range, url);
    if (wasCaret || !sel?.rangeCount) return;
    // Caret hinter den Link: die Markierung bliebe sonst stehen.
    const done = sel.getRangeAt(0);
    const link = findAnchor(done.endContainer, editEl);
    if (link) { placeCaretAfter(link); return; }
    const end = done.cloneRange();
    end.collapse(false);
    sel.removeAllRanges();
    sel.addRange(end);
  },

  // Bestehenden Link auflösen: der Inhalt tritt an seine Stelle.
  _removeLink() {
    const editEl = getEditEl();
    if (!editEl || !this._linkEl) { this._closeLink(); return; }
    editEl.focus({ preventScroll: true });
    const el = refindPanelEl(this._linkEl, editEl);
    if (!el) { this._staleTargetToast('link'); this._closeLink({ restore: false }); return; }
    historyStep();
    const last = el.lastChild;
    while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
    if (last) placeCaretAfter(last);
    el.remove();
    window.__app?._markEditDirty?.();
    this._closeLink({ restore: false });
  },

  /** Druck ausserhalb: geänderte, gültige Adresse übernehmen. Auf `mousedown`,
   *  damit der Klick danach den Caret setzt und ein Klick auf «Speichern» den
   *  Link schon mitnimmt. Alles andere schliesst der `click` ohne Änderung. */
  _onLinkOutside(e) {
    if (!this.linkShow || e.button !== 0 || onScrollbar(e)) return;
    const raw = (this.linkUrl || '').trim();
    if (!raw || raw === (this._linkInitial || '').trim() || !_normalizeLinkUrl(raw)) return;
    this._commitLink();
  },

  /** Webadresse im Feld, sonst '' («Link öffnen» nur für http/https). */
  linkOpenUrl() {
    const url = _normalizeLinkUrl(this.linkUrl);
    return /^https?:/i.test(url) ? url : '';
  },

  openLinkTarget() {
    const url = this.linkOpenUrl();
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  },

  // Schliessen. Verworfen (Esc, Klick daneben) → Caret zurück an die beim
  // Öffnen gesicherte Stelle (caret-panel.js#restoreEditorRange).
  // `restore: false`: der Caret steht schon richtig, oder der Edit-Modus ist
  // vorbei (closeAllEditorPanels).
  _closeLink({ restore = true } = {}) {
    const range = this._linkRestore;
    this.linkShow = false;
    this.linkUrl = '';
    this.linkCanRemove = false;
    this.linkInvalid = false;
    this._linkRange = null;
    this._linkRestore = null;
    this._linkEl = null;
    this._linkInitial = '';
    if (restore) restoreEditorRange(range);
  },

  // Bewusst NICHT `onPickerKeydown` aus caret-panel.js: die Link-Bar hat keine
  // Trefferliste, sondern ein freies URL-Feld. Der Picker-Vertrag fängt ↑/↓ ab
  // und nähme dem User damit die Cursor-Navigation in der eigenen Eingabe.
  // Während einer IME-Komposition gehören Enter/Esc der Zeichenwahl. Hängt am
  // Panel: Esc schliesst auch von einem Knopf aus, Enter drückt dort den Knopf.
  _onLinkKeydown(e) {
    if (isImeComposing(e)) return;
    if (e.key === 'Enter' && e.target?.tagName !== 'BUTTON') { e.preventDefault(); this._commitLink(); return; }
    if (e.key === 'Escape') { e.preventDefault(); this._closeLink(); return; }
  },
};
