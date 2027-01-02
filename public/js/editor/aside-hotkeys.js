// Tastaturweg in die Leiste neben dem Notebook-Editor: ⌘/Strg+Shift+1 =
// Abschnitts-Chat, ⌘/Strg+Shift+2 = Ideen zum Abschnitt (3 bis 6 sind auf dem Mac
// Bildschirmfotos, 8 ist die Ablage: ablage/stash-hotkey.js),
// ⌘/Strg+Shift+9 = Referenz-Panel, ⌘/Strg+Shift+0 = «Abschnitt daneben» (Fokus
// auf dem Text, Tasten darin: cards/section-peek-card.js),
// ⌘/Strg+Shift+7 = zur vorigen Leiste und zurück, ⌘/Strg+Shift+Punkt = Leiste kurz gross.
// Im Referenz-Panel geht der Fokus auf den aktiven Reiter
// (←/→ wechselt), eine Markierung bleibt unberührt. Gilt in Lese- und
// Bearbeiten-Ansicht des Notebook-Editors, nicht im Focus-Editor (dort ist die
// Leiste ausgeblendet) und nicht im Bucheditor.
//
// Neben der Kapitelbewertung öffnet ⌘/Strg+Shift+2 die Ideen zum Kapitel.
//
// Ein Druck auf das Kürzel:
//   - Leiste zu            → öffnen, Eingabefeld fokussieren
//   - Leiste offen, Fokus im Text → ins Eingabefeld springen
//   - Fokus schon im Eingabefeld  → Leiste schliessen, zurück in den Text
// Markierter Text wird als Zitat ins Eingabefeld gelegt (nichts wird gesendet
// oder gespeichert). Esc im Eingabefeld führt an die gemerkte Textstelle
// zurück, die Leiste bleibt offen (`returnFromAside`).
//
// ⌘/Strg+Shift+1 öffnet ausserhalb des Notebook-Editors den Chat der jeweiligen
// Karte: chat/chat-open-hotkey.js.
//
// Ausgewertet wird `event.code` (physische Ziffer), nicht `event.key`: Shift+1
// ergibt je nach Layout «!» (US) oder «+» (DE/CH).

import { trackLayout } from '../usage-layout.js';
import { openCardWith, CARD_REQUEST } from '../cards/card-request.js';
import { NORMAL_SELECTOR } from './shared/active-editor.js';
import { passageFromRange } from '../book/idee-passage.js';
import { focusWhenVisible } from '../utils/focus-when-visible.js';
import { changeAsides, moveAsides } from '../app/aside-change.js';
import { atAsideInput, focusAsideInput, focusMainContent, hotkeyBlocked, leaveSplitHandle, takeHotkey } from '../app/pane-focus.js';
import { ASIDE_MODULES, CHAPTER_IDEEN, asideModule } from '../app/aside-modules.js';
import { layoutOf, zoomedIn } from '../app/window-layout.js';

// Textstelle, an die Esc und F6 zurückführen: die letzte Auswahl im Abschnittstext
// (selectionchange). So findet auch der Weg über die Palette zurück, bei dem die
// Auswahl beim Öffnen schon ins Suchfeld gewandert ist, und wer nach dem Kürzel
// woanders weiterschreibt, kommt dorthin zurück. Bewusst Modul-Variable statt
// Alpine-State: eine Range im reaktiven Proxy wäre ein Fremdkörper, und
// niemand rendert sie.
let _lastTextSpot = null;

function _pageContentHost(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  const host = el?.closest?.('.page-content-view');
  if (!host || host.classList.contains('revision-viewer__content')) return null;
  return host;
}

// Aktuelle Auswahl/Caret, sofern sie im Abschnittstext liegt.
export function captureTextSpot() {
  const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
  if (!sel || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!_pageContentHost(range.commonAncestorContainer)) return null;
  return { range: range.cloneRange(), text: sel.toString() };
}

if (typeof document !== 'undefined') {
  document.addEventListener('selectionchange', () => {
    const spot = captureTextSpot();
    if (spot) _lastTextSpot = spot;
  });
}

// Markierung → Zitat fürs Eingabefeld. Whitespace wird zu einer Zeile
// zusammengezogen (Absatzgrenzen kämen sonst als Leerzeilen mit), ein
// angefangener Entwurf bleibt davor stehen. Leere Markierung → unverändert.
export function quoteIntoDraft(existing, selected, quoteFn) {
  const text = String(selected || '').replace(/\s+/g, ' ').trim();
  const draft = String(existing || '');
  if (!text) return draft;
  const quote = quoteFn(text);
  if (!draft.trim()) return quote + '\n';
  return draft.replace(/\s+$/, '') + '\n\n' + quote + '\n';
}

// Eingabefeld befüllen und Caret ans Ende. Von chat-card.js / ideen-card.js
// aufgerufen, sobald die Karte den Wunsch abholt.
export function applyQuoteToInput(component, field, inputEl, selected) {
  if (!selected) return;
  component[field] = quoteIntoDraft(component[field], selected, (s) => window.__app.t('aside.quote', { text: s }));
  requestAnimationFrame(() => {
    if (!inputEl) return;
    inputEl.focus();
    const end = inputEl.value.length;
    try { inputEl.setSelectionRange(end, end); } catch {}
  });
}

const _focusInput = (slot) => focusWhenVisible(asideModule(slot).focus, 2000, { focus: focusAsideInput });

export const asideHotkeyMethods = {
  // Darf die Leiste `slot` gerade per Tastatur/Palette auf? Dieselben
  // Bedingungen wie die Knöpfe in editor-page-actions.html.
  canOpenPageAside(slot) {
    const m = asideModule(slot);
    if (this.focusActive || (m?.view !== 'kapitel' && (!this.showEditorCard || !this.currentPage))) return false;
    return !!m?.canOpen?.(this);
  },

  // Per Tastatur hinkommen (und schliessen) darf man auch zu einer Leiste, die schon
  // steht (auch hinter der Ablage), hier aber nicht neu aufginge: «Kontinuität» ohne Befund,
  // Chat neben leerem Text.
  _canReachAside(slot) {
    return this.canOpenPageAside(slot)
      || (this.showEditorCard && !this.focusActive && (this.asideShown(slot) || this.asideBehindAblage === slot));
  },

  focusPageAside(slot) { _focusInput(slot); },

  // Zur vorigen Leiste und wieder zurück; ist keine offen, geht die letzte auf.
  // Ohne Vorgeschichte das häufigste Paar: Abschnitts-Chat und Ideen.
  // Stehen zwei zusammen (auch Leiste und Ablage), springt der Fokus zwischen den
  // beiden; hat die Ablage eine Leiste verdrängt, kommt die zurück.
  async goLastAside() {
    const behind = this.asideBehindAblage;
    const { stacked, top, bottom } = layoutOf(this);
    if (stacked === 'notebook' && !behind) {
      const there = document.activeElement?.closest?.(asideModule(top).card) ? bottom : top;
      if (there === 'ablage') this.openAblageAnywhere();
      else await this.openPageAsideFromKeyboard(there, { fromPalette: true });
      return;
    }
    const slot = behind || [...this.asideRecent, 'chat', 'ideen'].find(s => !this.asideShown(s) && this.canOpenPageAside(s));
    if (slot) await this.openPageAsideFromKeyboard(slot, { fromPalette: true });
  },

  // Leiste kurz gross und wieder wie vorher, ohne die gewählte Breite anzufassen
  // (`.aside-split--zoom`): die Spalte der offenen Ansicht, auch neben Boards und
  // Kapitelbewertung. Neben dem Notebook-Editor geht ohne Spalte die letzte gleich gross auf.
  async toggleAsideZoom() {
    const side = layoutOf(this).side;
    const was = !!side && zoomedIn(this, side);
    if (side) moveAsides(this, { type: 'zoom' });
    else if (this.showEditorCard) {
      await this.goLastAside();
      changeAsides(this, { type: 'zoom', on: true });
    }
    const view = layoutOf(this).side;
    if (!view || was || !zoomedIn(this, view)) return;
    leaveSplitHandle();
    trackLayout('zoom', view === 'recherche' ? 'research' : view);
  },

  handleAsideHotkey(event) {
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return;
    if (hotkeyBlocked(event)) return; // auch: Markierung abgelegt (ablage/stash-hotkey.js)
    if (event.code === 'Digit7' || event.code === 'Period') {
      // Neben einem Board hört dessen Chat selbst auf «kurz gross» (chat/chat-live.js).
      const kapitel = event.code === 'Period' && this.kapitelAsideOpen;
      if (!kapitel && !this.canOpenPageAside('ideen')) return;
      return takeHotkey(this, event, () => (event.code === 'Digit7' ? this.goLastAside() : this.toggleAsideZoom()));
    }
    const slot = [...ASIDE_MODULES, CHAPTER_IDEEN]
      .find(m => m.code && m.code === event.code && this._canReachAside(m.slot))?.slot;
    if (!slot) return;
    return takeHotkey(this, event, () => this.openPageAsideFromKeyboard(slot));
  },

  // Gemeinsamer Weg für Kürzel und Palette.
  // Aus der Palette (`fromPalette`) wird nie geschlossen — Palette heisst
  // «hingehen» (palette-card.js#activateItem).
  async openPageAsideFromKeyboard(slot, { fromPalette = false } = {}) {
    if (!this._canReachAside(slot)) return;
    const { focus, inside: whole, list } = asideModule(slot);
    const input = document.querySelector(whole || focus);
    const open = this.asideShown(slot);
    const inside = input && (atAsideInput(input) || (list && input.contains(document.activeElement)));
    if (!fromPalette && open && inside) {
      await this.toggleAside(slot);
      this.returnFromAside();
      return;
    }
    // Zitat nur aus der Auswahl, die JETZT im Text steht (der Editor ist offen).
    const spot = this.showEditorCard ? captureTextSpot() : null;
    if (spot) _lastTextSpot = spot; // selectionchange kommt erst nach dem Fokuswechsel
    if (list) {
      if (!open) await this.toggleAside(slot);
      if (open || this._asideOnTop(slot)) this.focusPageAside(slot);
      return;
    }
    const selected = spot?.text?.trim() ? spot.text : '';
    const key = slot === 'chat' ? CARD_REQUEST.PAGE_CHAT_QUOTE : CARD_REQUEST.IDEEN_QUOTE;
    // Die Idee merkt sich zum Zitat auch die Stelle; ihr Anker sind die Block-IDs, die
    // frisch getippte Absätze erst hier bekommen.
    const wish = slot === 'ideen' && selected ? { text: selected, ...this._ideePassageAt(spot.range) } : selected;
    await openCardWith(key, wish, open ? null : () => this.toggleAside(slot));
    if (!selected && (open || this._asideOnTop(slot))) _focusInput(slot);
  },

  // Der Fokus gehört der zuletzt gewählten: eine langsamer ladende kommt unter sie.
  _asideOnTop(slot) { return this.asideSlot === slot; },

  _ideePassageAt(range) {
    try {
      this._ensureLiveBlockIds?.();
      return { passage: passageFromRange(_pageContentHost(range.commonAncestorContainer), range), pageId: this.currentPage.id };
    } catch (e) {
      console.error('[aside-hotkeys] Textstelle nicht bestimmbar', e);
      return { passage: null, pageId: null };
    }
  },

  // Esc im Eingabefeld von Chat/Ideen: Caret bzw. Markierung an die letzte
  // Stelle im Text zurück, egal wie die Leiste aufging. Ohne jede Stelle im
  // Bearbeiten-Modus in den Text, sonst in den Hauptbereich.
  returnFromAside(event) {
    if (event?.isComposing) return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    // In der Leseansicht kann der Schreibbereich versteckt im DOM stehen und nimmt keinen Fokus.
    const editEl = this.editMode ? document.querySelector(NORMAL_SELECTOR) : null;
    // Die Stelle einer früheren Seite ist abgehängt; neben der Kapitelbewertung ist der Text verdeckt.
    const at = this.showEditorCard ? _lastTextSpot?.range.startContainer : null;
    const spot = at?.isConnected && _pageContentHost(at) ? _lastTextSpot : null;
    if (spot) {
      if (editEl && editEl.contains(spot.range.startContainer)) editEl.focus({ preventScroll: true });
      else focusMainContent();
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(spot.range);
      const el = spot.range.startContainer.nodeType === 1 ? spot.range.startContainer : spot.range.startContainer.parentElement;
      el?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (editEl) editEl.focus();
    else focusMainContent();
  },
};
