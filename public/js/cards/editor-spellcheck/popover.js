// Der Befund-Popover: Kategorie, Meldung, Ersetzungsvorschlaege, Ignorieren
// (diese Stelle / alle gleichen), „ins Woerterbuch" (Buch / alle Buecher),
// Regel abschalten, Regel-Info. Knoepfe, Schliessen und Dismiss kommen aus
// popover-parts.js (geteilt mit dem Listen-Popover der Formularfelder).
//
// Kapselt die Zustaende, die zusammengehoeren (Element, Host, Anker-Range,
// Listener-Signal, Tastatur-Auswahl) — der Controller sieht davon nur
// `open/close/remount/contains/isOpen/el`.
//
// Tastatur-Modus (`open(…, { keyboard: true })`, ausgeloest per Alt+Enter im
// markierten Wort): der Fokus BLEIBT im Editor — ein fokussierter Knopf in der
// contenteditable-Insel naehme dem Editor Caret und Fokus (Focus-Editor:
// Spotlight, Cursor-Ausblendung). Stattdessen fuehrt der Popover eine aktive
// Wahl (`.is-active`, `aria-current`): Pfeile/Tab wechseln, Enter/Leertaste
// loesen aus, Esc schliesst, jede andere Taste schliesst und geht in den Text.

import { badgeClassFor, extractMatchedWord } from './categories.js';
import { resolvePopoverHost, ensurePositioned, positionPopover } from './position.js';
import {
  keepSelection, closeButton, replacementList, actionButtons, installDismiss,
} from './popover-parts.js';

const MODIFIER_KEYS = new Set(['Shift', 'Alt', 'Control', 'Meta', 'AltGraph', 'CapsLock']);

/**
 * @param {object} deps
 * @param {string} deps.editorKind
 * @param {(key: string) => string} deps.i18n
 * @param {() => Element|Window|null} deps.getScrollEl  Scroll-Box zur Host-Wahl
 * @param {({word, lang}) => Promise<boolean>} deps.addWord
 * @param {() => string} deps.getLang  Buch-Locale ('auto' → '*')
 * @param {() => number|null} [deps.getBookId]  aktives Buch (Buch-Woerterbuch, Regel pro Buch)
 * @param {({ruleId, bookId, label}) => Promise<boolean>} [deps.disableRule]
 */
export function createPopover({ editorKind, i18n, getScrollEl, addWord, getLang, getBookId, disableRule }) {
  let el = null;
  let host = null;
  let anchorRange = null;
  let ctrl = null;           // Signal aller Listener dieses Popovers
  let restoreHost = () => {};
  let items = [];            // Tastatur-Modus: waehlbare Knoepfe in Reihenfolge
  let active = -1;

  function close() {
    if (ctrl) { ctrl.abort(); ctrl = null; }
    if (el && el.parentNode) el.parentNode.removeChild(el);
    restoreHost();
    restoreHost = () => {};
    el = null;
    host = null;
    anchorRange = null;
    items = [];
    active = -1;
  }

  function buildHeader(m) {
    const header = document.createElement('div');
    header.className = 'lt-popover__header';
    const catBadge = document.createElement('span');
    catBadge.className = `lt-popover__badge ${badgeClassFor(m)}`;
    catBadge.textContent = m.rule?.category?.name || m.shortMessage || '';
    header.appendChild(catBadge);
    if (m.shortMessage && m.shortMessage !== catBadge.textContent) {
      const title = document.createElement('span');
      title.className = 'lt-popover__title';
      title.textContent = m.shortMessage;
      header.appendChild(title);
    }
    header.appendChild(closeButton(i18n, close));
    return header;
  }

  function buildFooter(m, handlers) {
    const footer = document.createElement('div');
    footer.className = 'lt-popover__footer';
    const bookId = getBookId ? getBookId() : null;
    // Jede Aktion schliesst den Popover; der Handler laeuft vorher.
    const then = (fn) => (fn ? (...a) => { fn(...a); close(); } : null);
    const buttons = actionButtons(m, {
      i18n, bookId, word: extractMatchedWord(m), lang: getLang(), addWord, disableRule,
    }, {
      ignore: then(handlers.onIgnore),
      ignoreAll: then(handlers.onIgnoreAll),
      dictAdded: then(handlers.onDictAdded),
      ruleDisabled: then(handlers.onRuleDisabled),
    });
    for (const b of buttons) footer.appendChild(b);
    return footer;
  }

  function mount() {
    if (!el || !anchorRange) return;
    const anchorRect = anchorRange.getBoundingClientRect();
    // Host-Wahl + Geometrie in position.js. Beim Scroller-Host wird der Popover
    // Kind des contenteditable; der MutationObserver des Controllers filtert
    // popover-eigene Mutationen heraus (sonst triggert das Anhaengen einen
    // Re-Check, der die Squiggles wegnimmt bevor der User klicken kann). In
    // einem offenen Dialog/Vollbild wird das Top-Layer-Element Host.
    const node = anchorRange.startContainer;
    host = resolvePopoverHost(getScrollEl(), node.nodeType === 1 ? node : node.parentElement);
    restoreHost = ensurePositioned(host);
    host.appendChild(el);
    positionPopover(el, anchorRect, host);
  }

  function setActive(i) {
    if (!items.length) return;
    if (active >= 0) {
      items[active].classList.remove('is-active');
      items[active].removeAttribute('aria-current');
    }
    active = (i + items.length) % items.length;
    items[active].classList.add('is-active');
    items[active].setAttribute('aria-current', 'true');
  }

  // Capture auf document: laeuft vor den Editor-Handlern (Enter teilt sonst
  // den Absatz, Pfeile bewegen den Caret). Esc behandelt installDismiss.
  function installKeyboard() {
    items = Array.from(el.querySelectorAll(
      '.lt-popover__replacement, .lt-popover__footer button, .lt-popover__footer a',
    ));
    setActive(0);
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' || MODIFIER_KEYS.has(ev.key) || ev.isComposing) return;
      const next = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' || (ev.key === 'Tab' && !ev.shiftKey);
      const prev = ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' || (ev.key === 'Tab' && ev.shiftKey);
      if (next || prev) {
        ev.preventDefault();
        ev.stopPropagation();
        setActive(active + (next ? 1 : -1));
        return;
      }
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        ev.stopPropagation();
        items[active]?.click();
        return;
      }
      // Jede andere Taste: Popover zu, die Taste geht normal in den Text.
      close();
    }, { capture: true, signal: ctrl.signal });
  }

  return {
    isOpen: () => !!el,
    contains: (node) => !!el && el.contains(node),
    get el() { return el; },
    close,

    // Nur neu positionieren (Resize) — ohne Rebuild.
    remount() {
      if (!el || !anchorRange || !host) return;
      positionPopover(el, anchorRange.getBoundingClientRect(), host);
    },

    /**
     * @param {{match: object, range: Range}} entry
     * @param {{onApply:(text:string)=>void, onIgnore:()=>void, onIgnoreAll?:()=>void,
     *          onDictAdded:()=>void, onRuleDisabled?:(ruleId:string)=>void}} handlers
     * @param {{keyboard?: boolean}} [opts]
     */
    open(entry, handlers, opts = {}) {
      close();
      const m = entry.match;
      anchorRange = entry.range;

      el = document.createElement('div');
      el.className = 'lt-popover';
      el.setAttribute('role', 'dialog');
      el.setAttribute('contenteditable', 'false');
      el.setAttribute('data-editor', editorKind);
      keepSelection(el);

      el.appendChild(buildHeader(m));
      if (m.message) {
        const msg = document.createElement('p');
        msg.className = 'lt-popover__message';
        msg.textContent = m.message;
        el.appendChild(msg);
      }
      el.appendChild(replacementList(m, (text) => { close(); handlers.onApply(text); }, i18n));
      el.appendChild(buildFooter(m, handlers));

      mount();
      ctrl = new AbortController();
      installDismiss({ signal: ctrl.signal, isInside: (n) => !!el && el.contains(n), onClose: close });
      if (opts.keyboard) installKeyboard();
    },
  };
}
