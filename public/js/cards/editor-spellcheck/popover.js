// Der Befund-Popover: Kategorie, Meldung, Ersetzungsvorschlaege, Ignorieren
// (diese Stelle / alle gleichen), „ins Woerterbuch" (Buch / alle Buecher),
// Regel abschalten, Regel-Info. Rahmen, Mount, Position, Schliessen und
// Tastatur-Modus kommen aus dem Wort-Popover-Kern (word-popover/
// word-popover.js), die Knoepfe aus popover-parts.js (geteilt mit dem
// Listen-Popover der Formularfelder).
//
// Der Controller sieht davon nur `open/close/remount/contains/isOpen/el`.
// Die Klasse `lt-popover` am Popover bleibt: der macOS-Client und die
// Editor-Filter (Focus-Cursor, Zeilen-Klick) sprechen sie an
// (contract/editor-surface.json).

import { badgeClassFor, extractMatchedWord } from './categories.js';
import { createWordPopover } from '../../word-popover/word-popover.js';
import { replacementList, actionButtons } from './popover-parts.js';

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
  const wp = createWordPopover({ editorKind, i18n, getScrollEl, className: 'lt-popover' });

  function buildActions(m, handlers) {
    const bookId = getBookId ? getBookId() : null;
    // Jede Aktion schliesst den Popover; der Handler laeuft vorher.
    const then = (fn) => (fn ? (...a) => { fn(...a); wp.close(); } : null);
    return actionButtons(m, {
      i18n, bookId, word: extractMatchedWord(m), lang: getLang(), addWord, disableRule,
    }, {
      ignore: then(handlers.onIgnore),
      ignoreAll: then(handlers.onIgnoreAll),
      dictAdded: then(handlers.onDictAdded),
      ruleDisabled: then(handlers.onRuleDisabled),
    });
  }

  return {
    isOpen: wp.isOpen,
    contains: wp.contains,
    get el() { return wp.el; },
    close: wp.close,
    remount: wp.remount,

    /**
     * @param {{match: object, range: Range}} entry
     * @param {{onApply:(text:string)=>void, onIgnore:()=>void, onIgnoreAll?:()=>void,
     *          onDictAdded:()=>void, onRuleDisabled?:(ruleId:string)=>void}} handlers
     * @param {{keyboard?: boolean}} [opts]
     */
    open(entry, handlers, opts = {}) {
      const m = entry.match;
      wp.open(entry.range, {
        badge: m.rule?.category?.name || m.shortMessage || '',
        title: m.shortMessage,
        message: m.message,
        variant: badgeClassFor(m),
        choices: replacementList(m, (text) => { wp.close(); handlers.onApply(text); }, i18n),
        actions: buildActions(m, handlers),
      }, { keyboard: !!opts.keyboard });
    },
  };
}
