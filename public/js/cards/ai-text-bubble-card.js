// Aktionsleiste an markiertem KI-Text ausserhalb des Editors: Bewertungen,
// Prüf-Befunde, Rückblick, Autorenprofil, Katalog-Beschreibungen, Lektorat-Analyse.
// EINE Instanz (partials/ai-text-bubble.html, beim Boot geladen); Kern:
// cards/selection-bubble.js. Chat-Antworten haben ihr eigenes Menü
// (chat/chat-idee-selection.js).
//
// Eine Karte meldet ihren Text mit der Direktive an, mehr braucht es nicht:
//   <div x-ai-text="{ title, kind?, pageId?, chapterId?, bookless? }">
// - title:    Herkunft im Entwurf für den Buch-Chat («Zu dieser Stelle aus …»)
// - kind:     Herkunft der Idee (book/ideen-shared.js#IDEE_SOURCE_KINDS)
// - pageId/chapterId: Anker der Idee, ohne beide das Buch
// - bookless: Text gehört zu keinem Buch — nur Ablage und Suche
// Der Ausdruck wird erst beim Klick bzw. Markieren gelesen, nicht je Render.

import { plainToPassage } from '../ablage/ablage-transfer.js';
import { stashPassage } from '../ablage/ablage-list.js';
import { captureFindingAsIdee } from '../book/idee-capture.js';
import { selectionBubbleMethods, selectionBubbleState } from './selection-bubble.js';

export const AI_TEXT_ATTR = 'data-ai-text';
const DEFAULT_KIND = 'analysis_text';
const CONTROL_SEL = 'button, a, input, select, textarea, label, summary';

const _specs = new WeakMap();   // Element → () => Spec

/** Idee aus der Markierung: Text und Anker, Herkunft aus der Anmeldung. */
export function aiTextFinding(spec, text) {
  return { kind: spec?.kind || DEFAULT_KIND, text, pageId: spec?.pageId ?? null, chapterId: spec?.chapterId ?? null };
}

const elementOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement) || null;

// Viele Zeilen klappen per Klick auf und zu. Endet darauf eine Markierung, ist
// der Klick nicht gemeint — er klappte den markierten Text weg.
function _swallowSelectingClick(host, e) {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || !host.contains(sel.anchorNode)) return;
  const control = e.target.closest?.(CONTROL_SEL);
  if (control && host.contains(control)) return;
  e.stopPropagation();
}

export function registerAiTextBubble() {
  if (typeof window === 'undefined' || !window.Alpine) return;

  window.Alpine.directive('ai-text', (el, { expression }, { evaluate, cleanup }) => {
    el.setAttribute(AI_TEXT_ATTR, '');
    _specs.set(el, () => evaluate(expression) || {});
    const onClick = (e) => _swallowSelectingClick(el, e);
    el.addEventListener('click', onClick, true);
    cleanup(() => { _specs.delete(el); el.removeEventListener('click', onClick, true); });
  });

  window.Alpine.data('aiTextBubbleCard', () => ({
    ...selectionBubbleState(),
    ...selectionBubbleMethods,
    bookless: false,

    init() { this._initBubble(); },
    destroy() { this._destroyBubble(); },

    // Ohne Buch hat keine der Aktionen ein Ziel.
    _bubbleHost() {
      if (!this.$store.nav.selectedBookId) return null;
      const sel = document.getSelection();
      if (!sel?.rangeCount || sel.isCollapsed) return null;
      return elementOf(sel.getRangeAt(0).startContainer)?.closest(`[${AI_TEXT_ATTR}]`) || null;
    },

    _spec() { return _specs.get(this._host)?.() || {}; },

    _beforePlace() { this.bookless = !!this._spec().bookless; },

    bookChat() { return this._draftBookChat('aiTextBubble.bookChatDraft', { title: this._spec().title || '' }); },

    async idee() {
      const text = document.getSelection()?.toString().trim();
      if (!text) return;
      const finding = aiTextFinding(this._spec(), text);
      this._dismissed = this._range()?.cloneRange() || null;
      this.show = false;
      const { ok } = await captureFindingAsIdee(finding);
      // Nicht gespeichert: die Leiste kommt für einen zweiten Versuch wieder.
      if (!ok) { this._dismissed = null; this._schedule(); }
    },

    // Reiner Text: das Markup der Karte (Knöpfe, Plaketten) gehört nicht ins Manuskript.
    stash() { return stashPassage(plainToPassage(document.getSelection()?.toString())); },
  }));
}
