// Wort-Popover: der eine Kern fuer jedes Popover an einer markierten Textstelle
// im Editor. Konsumenten: LanguageTool-Befund (cards/editor-spellcheck/
// popover.js, alle drei Editoren) und Live-Stilmarkierung
// (cards/editor-style-marks-card.js, Notebook-Editor). Optik ausschliesslich in
// css/components/word-popover.css; der Konsument liefert Inhalt, Daten und die
// Akzentfarbe als `--word-popover-accent` an seiner eigenen Klasse.
//
// Aufbau: Kopf (Kategorie-Chip, ×, Titel) · Meldung · Wahl-Knoepfe
// (`__choices`, z. B. Ersetzungen, «Entfernen») · Aktionszeile (`__actions`,
// z. B. Ignorieren, Kategorie ausblenden).
//
// Mechanik, die hier und nur hier steht:
//   - Mount ins Scroll-Layer (position.js): scrollt nativ mit dem Wort, im
//     offenen Dialog/Vollbild ins Top-Layer-Element. Beim Notebook/Focus ist
//     der Host das contenteditable selbst; der Popover ist darin eine
//     `contenteditable="false"`-Insel. Alles, was den Editor-Inhalt liest
//     (Save-Filter html-clean, LanguageTool-Textstrom, Stilmarkierungen),
//     ueberspringt `WORD_POPOVER_SEL`.
//   - Schliessen: ×, Esc, Klick daneben (parts.js#installDismiss).
//   - Tastatur-Modus (`open(…, { keyboard: true })`, Alt+Enter im markierten
//     Wort): der Fokus BLEIBT im Editor — ein fokussierter Knopf in der
//     contenteditable-Insel naehme dem Editor Caret und Fokus (Focus-Editor:
//     Spotlight, Cursor-Ausblendung). Stattdessen fuehrt der Popover eine
//     aktive Wahl (`.is-active`, `aria-current`): Pfeile/Tab wechseln,
//     Enter/Leertaste loesen aus, Esc schliesst, jede andere Taste schliesst
//     und geht in den Text.

import { resolvePopoverHost, ensurePositioned, positionPopover } from './position.js';
import { keepSelection, closeButton, installDismiss } from './parts.js';

export const WORD_POPOVER_CLASS = 'word-popover';
export const WORD_POPOVER_SEL = '.' + WORD_POPOVER_CLASS;

const MODIFIER_KEYS = new Set(['Shift', 'Alt', 'Control', 'Meta', 'AltGraph', 'CapsLock']);
const KEYBOARD_ITEMS = '.word-popover__choice, .word-popover__actions button, .word-popover__actions a';

/**
 * Steht der Cursor (kollabiert) in `range`? Der Klick-Ausloeser fragt das im
 * Capture-mousedown, also VOR der nativen Caret-Platzierung: ein zweiter Klick
 * ins selbe markierte Wort steuert eine Stelle darin an und oeffnet nichts.
 */
export function caretInRange(range, root) {
  const sel = root?.ownerDocument?.getSelection?.();
  if (!range || !sel || !sel.rangeCount || !sel.isCollapsed) return false;
  if (!root.contains(sel.anchorNode)) return false;
  try { return range.isPointInRange(sel.anchorNode, sel.anchorOffset); }
  catch { return false; }
}

/**
 * @param {object} deps
 * @param {string} deps.editorKind  'notebook' | 'focus' | 'book' (data-editor)
 * @param {(key: string) => string} deps.i18n
 * @param {() => Element|Window|null} deps.getScrollEl  Scroll-Box zur Host-Wahl
 * @param {string} [deps.className]  Klasse des Konsumenten am Popover (Hook +
 *                                   Akzentfarbe), z. B. 'lt-popover'
 */
export function createWordPopover({ editorKind, i18n, getScrollEl, className = '' }) {
  let el = null;
  let host = null;
  let anchorRange = null;
  let ctrl = null;           // Signal aller Listener dieses Popovers
  let restoreHost = () => {};
  let onClosed = null;
  let items = [];            // Tastatur-Modus: waehlbare Knoepfe in Reihenfolge
  let active = -1;

  function close() {
    if (!el && !ctrl) return;
    if (ctrl) { ctrl.abort(); ctrl = null; }
    if (el && el.parentNode) el.parentNode.removeChild(el);
    restoreHost();
    restoreHost = () => {};
    el = null;
    host = null;
    anchorRange = null;
    items = [];
    active = -1;
    const cb = onClosed;
    onClosed = null;
    if (cb) cb();
  }

  function buildHeader(content) {
    const header = document.createElement('div');
    header.className = 'word-popover__header';
    const badge = document.createElement('span');
    badge.className = 'word-popover__badge';
    badge.textContent = content.badge || '';
    header.appendChild(badge);
    if (content.title && content.title !== badge.textContent) {
      const title = document.createElement('span');
      title.className = 'word-popover__title';
      title.textContent = content.title;
      header.appendChild(title);
    }
    header.appendChild(closeButton(i18n, close));
    return header;
  }

  function mount() {
    if (!el || !anchorRange) return;
    const anchorRect = anchorRange.getBoundingClientRect();
    // Beim Scroller-Host wird der Popover Kind des contenteditable; Editor-
    // Beobachter filtern Mutationen unter WORD_POPOVER_SEL heraus. In einem
    // offenen Dialog/Vollbild wird das Top-Layer-Element Host.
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
    items = Array.from(el.querySelectorAll(KEYBOARD_ITEMS));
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

    // Nur neu positionieren (Resize, gewachsener Inhalt) — ohne Rebuild.
    remount() {
      if (!el || !anchorRange || !host) return;
      positionPopover(el, anchorRange.getBoundingClientRect(), host);
    },

    /**
     * @param {Range} range  markierte Textstelle (Anker)
     * @param {{ badge: string, title?: string, message?: string,
     *           choices?: HTMLElement|null, actions?: HTMLElement[],
     *           variant?: string, label?: string }} content
     *   variant: Klasse des Konsumenten am Popover fuer die Akzentfarbe
     *   label:   aria-label des Dialogs (sonst der Chip-Text)
     * @param {{ keyboard?: boolean, onClose?: () => void }} [opts]
     */
    open(range, content, opts = {}) {
      close();
      anchorRange = range;

      el = document.createElement('div');
      el.className = [WORD_POPOVER_CLASS, className, content.variant].filter(Boolean).join(' ');
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', content.label || content.badge || '');
      el.setAttribute('contenteditable', 'false');
      el.setAttribute('data-editor', editorKind);
      keepSelection(el);

      el.appendChild(buildHeader(content));
      if (content.message) {
        const msg = document.createElement('p');
        msg.className = 'word-popover__message';
        msg.textContent = content.message;
        el.appendChild(msg);
      }
      if (content.choices) el.appendChild(content.choices);
      if (content.actions?.length) {
        const row = document.createElement('div');
        row.className = 'word-popover__actions';
        for (const a of content.actions) row.appendChild(a);
        el.appendChild(row);
      }

      mount();
      ctrl = new AbortController();
      onClosed = opts.onClose || null;
      installDismiss({ signal: ctrl.signal, isInside: (n) => !!el && el.contains(n), onClose: close });
      if (opts.keyboard) installKeyboard();
    },
  };
}
