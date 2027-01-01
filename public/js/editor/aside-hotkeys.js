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
import { focusWhenVisible } from '../utils/focus-when-visible.js';
import { moveLayout } from '../app/layout-move.js';

const SLOT_BY_CODE = { Digit1: 'chat', Digit2: 'ideen', Digit9: 'reference', Digit0: 'peek' };

// Eingabefeld der jeweiligen Leiste (partials/chat.html bzw. ideen.html).
const INPUT_SEL = {
  chat: '#partial-chat .chat-input',
  ideen: '#ideen-card .ideen-input',
  kontinuitaet: '#kontinuitaet-aside-card .kont-aside-scroll',
  reference: '#reference-card .tabs-btn[aria-selected="true"]',
  peek: '#section-peek-card .section-peek__body',
};

// Toggle je Leiste (Root-Methoden aus app-view/cards.js bzw. ideen).
const TOGGLE_BY_SLOT = { chat: 'toggleChatCard', ideen: 'toggleIdeenCard', kontinuitaet: 'toggleKontinuitaetAsideCard', reference: 'toggleReferenceCard', peek: 'toggleSectionPeekCard' };

// Leisten ohne Eingabefeld: der Fokus geht in die Liste bzw. auf den Reiter, kein Zitat.
const LIST_SLOTS = new Set(['kontinuitaet', 'reference', 'peek']);

// «Fokus schon in der Leiste», wo das Fokusziel nicht die ganze Leiste umfasst.
const INSIDE_SEL = { reference: '#reference-card', peek: '#section-peek-card' };

// Gemerkte Textstelle, an die Esc zurückführt. Bewusst Modul-Variablen statt
// Alpine-State: eine Range im reaktiven Proxy wäre ein Fremdkörper, und
// niemand rendert sie. `_lastTextSpot` folgt jeder Auswahl im Abschnittstext
// (selectionchange) — so findet auch der Weg über die Palette zurück, bei dem
// die Auswahl beim Öffnen schon ins Suchfeld gewandert ist.
let _returnSpot = null;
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

const _focusInput = (slot) => focusWhenVisible(INPUT_SEL[slot]);

export const asideHotkeyMethods = {
  // Darf die Leiste `slot` gerade per Tastatur/Palette auf? Dieselben
  // Bedingungen wie die Knöpfe in editor-page-actions.html.
  canOpenPageAside(slot) {
    if (!this.showEditorCard || !this.currentPage || this.focusActive) return false;
    if (slot === 'chat') return !!this.canReview?.() && !this.currentPageEmpty;
    if (slot === 'kontinuitaet') return this.$store.kontinuitaet.openCount(this.currentPage.id) > 0;
    if (slot === 'peek') return (this.$store.nav.pages || []).length > 1;
    return slot === 'ideen' || slot === 'reference';
  },

  _asideOpen(slot) {
    if (slot === 'chat') return !!this.showChatCard;
    if (slot === 'kontinuitaet') return !!this.showKontinuitaetAsideCard;
    if (slot === 'reference') return !!this.showReferenceCard;
    if (slot === 'peek') return !!this.showSectionPeekCard;
    return !!this.showIdeenCard && this.ideenScope === 'page';
  },

  focusPageAside(slot) { _focusInput(slot); },

  // Zur vorigen Leiste und wieder zurück; ist keine offen, geht die letzte auf.
  // Ohne Vorgeschichte das häufigste Paar: Abschnitts-Chat und Ideen.
  // Stehen zwei zusammen, springt der Fokus zwischen den beiden.
  async goLastAside() {
    if (this.asideSecond) {
      const inFirst = document.activeElement?.closest?.('.aside-split-aside')
        === document.querySelector(INPUT_SEL[this.asideSlot])?.closest('.aside-split-aside');
      const there = inFirst ? this.asideSecond : this.asideSlot;
      await this.openPageAsideFromKeyboard(there, { fromPalette: true });
      return;
    }
    const slot = [...this.asideRecent, 'chat', 'ideen'].find(s => !this._asideOpen(s) && this.canOpenPageAside(s));
    if (slot) await this.openPageAsideFromKeyboard(slot, { fromPalette: true });
  },

  // Leiste kurz gross und wieder wie vorher, ohne die gewählte Breite anzufassen
  // (`.aside-split--zoom`). Ist keine offen, geht die letzte gleich gross auf.
  async toggleAsideZoom() {
    if (this.editorColumnOpen) moveLayout(() => { this.asideZoom = !this.asideZoom; });
    else {
      await this.goLastAside();
      this.asideZoom = this.editorColumnOpen;
    }
    if (this.asideZoom) trackLayout('zoom', 'notebook');
  },

  handleAsideHotkey(event) {
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return;
    if (event.defaultPrevented) return; // Markierung abgelegt (ablage/stash-hotkey.js)
    if (event.code === 'Digit7' || event.code === 'Period') {
      if (!this.canOpenPageAside('ideen')) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'Digit7') this.goLastAside(); else this.toggleAsideZoom();
      return;
    }
    const slot = SLOT_BY_CODE[event.code];
    if (!slot) return;
    if (!this.canOpenPageAside(slot)) return;
    event.preventDefault();
    this.openPageAsideFromKeyboard(slot);
  },

  // Gemeinsamer Weg für Kürzel und Palette.
  // Aus der Palette (`fromPalette`) wird nie geschlossen — Palette heisst
  // «hingehen» (palette-card.js#activateItem).
  async openPageAsideFromKeyboard(slot, { fromPalette = false } = {}) {
    if (!this.canOpenPageAside(slot)) return;
    const input = document.querySelector(INSIDE_SEL[slot] || INPUT_SEL[slot]);
    const open = this._asideOpen(slot);
    const inside = input && (document.activeElement === input || (LIST_SLOTS.has(slot) && input.contains(document.activeElement)));
    if (!fromPalette && open && inside) {
      await this[TOGGLE_BY_SLOT[slot]]();
      this.returnFromAside();
      return;
    }
    // Zitat nur aus der Auswahl, die JETZT im Text steht; zurück geht es
    // notfalls an die letzte bekannte Stelle (Palette, Fokus in der Leiste).
    const spot = captureTextSpot();
    _returnSpot = spot || _lastTextSpot;
    if (LIST_SLOTS.has(slot)) {
      if (!open) await this[TOGGLE_BY_SLOT[slot]]();
      _focusInput(slot);
      return;
    }
    const selected = spot?.text?.trim() ? spot.text : '';
    const toggle = slot === 'chat' ? () => this.toggleChatCard() : () => this.toggleIdeenCard();
    const key = slot === 'chat' ? CARD_REQUEST.PAGE_CHAT_QUOTE : CARD_REQUEST.IDEEN_QUOTE;
    await openCardWith(key, selected, open ? null : toggle);
    if (!selected) _focusInput(slot);
  },

  // Esc im Eingabefeld von Chat/Ideen: Caret bzw. Markierung an die gemerkte
  // Stelle im Text zurück (auch wenn die Leiste per Maus aufging — dann die
  // letzte Auswahl im Text). Ohne jede Stelle im Bearbeiten-Modus in den Text,
  // sonst nur aus dem Feld heraus. `latest`: nur die letzte Auswahl im Text zählt
  // (Ablage: daneben wird im Text weitergearbeitet, der Absprung ist überholt).
  returnFromAside(event, { latest = false } = {}) {
    if (event?.isComposing) return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    // In der Leseansicht kann der Schreibbereich versteckt im DOM stehen und nimmt keinen Fokus.
    const editEl = this.editMode ? document.querySelector(NORMAL_SELECTOR) : null;
    // Erste noch gültige Stelle: ein gemerkter Rücksprung einer früheren Seite
    // ist abgehängt — dann die letzte Auswahl im aktuellen Text.
    const usable = (s) => s && s.range.startContainer.isConnected && _pageContentHost(s.range.startContainer);
    const spot = [latest ? null : _returnSpot, _lastTextSpot].find(usable) || null;
    if (spot) {
      if (editEl && editEl.contains(spot.range.startContainer)) editEl.focus({ preventScroll: true });
      else document.activeElement?.blur?.();
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(spot.range);
      const el = spot.range.startContainer.nodeType === 1 ? spot.range.startContainer : spot.range.startContainer.parentElement;
      el?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (editEl) editEl.focus();
    else document.activeElement?.blur?.();
  },
};
