// Bausteine des Befund-Popovers — geteilt vom Editor-Popover (popover.js, ein
// Befund an einer Text-Range) und vom Listen-Popover der Formularfelder
// (form-controller.js, alle Befunde eines Feldes). Beide zeigen dieselben
// Knoepfe mit derselben Logik; hier steht sie einmal.
//
// JEDER `mousedown` auf einem Knopf ruft `preventDefault`: die Knoepfe sitzen
// bei Notebook/Focus INNERHALB des contenteditable-Subtrees bzw. neben einem
// fokussierten Formularfeld; ohne das naehme der Klick dem Editor die Selection
// weg, und die Ersetzung liefe ins Leere.

import { extractMatchedWord, isSpellerRuleId, isSpellingMatch } from './categories.js';

export const MAX_REPLACEMENTS = 5;

// Klick auf einen Popover-Knopf darf die Editor-Selection nicht verschieben.
export function keepSelection(el) {
  el.addEventListener('mousedown', (ev) => ev.preventDefault());
  return el;
}

export function button(className, text) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  return keepSelection(btn);
}

// Optionaler Text: liefert die Uebersetzung oder null, wenn der Host den Key
// nicht kennt (macOS-Client mit eigener i18n-Map faellt auf den rohen Key
// zurueck). Knoepfe mit optionalem Text erscheinen dort erst nach einem
// Client-Release, statt mit „spellcheck.popover.…" beschriftet zu sein.
export function optText(i18n, key) {
  const v = i18n(key);
  return v && v !== key ? v : null;
}

// Der Schliessen-Knopf zeigt das Glyph „×", nicht den uebersetzten Text: der
// macOS-Client speist die Popover-Strings aus seiner eigenen Bridge-i18n-Map
// und faellt bei unbekannten Keys auf den rohen Key zurueck. Die Uebersetzung
// traegt darum nur aria-label/Tooltip.
export function closeButton(i18n, onClose) {
  const label = i18n('spellcheck.popover.close');
  const btn = button('lt-popover__close', '×');
  btn.setAttribute('aria-label', label);
  btn.setAttribute('data-tip', label);
  btn.addEventListener('click', () => onClose());
  return btn;
}

export function replacementList(m, onApply, i18n, emptyTag = 'p') {
  const list = Array.isArray(m.replacements) ? m.replacements.slice(0, MAX_REPLACEMENTS) : [];
  if (list.length === 0) {
    const empty = document.createElement(emptyTag);
    empty.className = 'lt-popover__empty';
    empty.textContent = i18n('spellcheck.popover.no_suggestions');
    return empty;
  }
  const wrap = document.createElement('div');
  wrap.className = 'lt-popover__replacements';
  for (const r of list) {
    const btn = button('lt-popover__replacement', r.value || '');
    btn.addEventListener('click', () => onApply(r.value || ''));
    wrap.appendChild(btn);
  }
  return wrap;
}

// Knopf, der eine async Aktion ausloest: waehrend des Requests gesperrt,
// bei Erfolg `onDone`, sonst wieder freigeben.
function actionButton(className, text, run, onDone) {
  const btn = button(className, text);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (await run()) onDone();
      else btn.disabled = false;
    } catch { btn.disabled = false; }
  });
  return btn;
}

/**
 * Aktionsknoepfe zu einem Befund: Ignorieren (diese Stelle / alle gleichen),
 * „ins Woerterbuch" (Buch / alle Buecher), Regel abschalten, Regel-Info.
 *
 * @param {object} m  LanguageTool-Match
 * @param {object} deps  { i18n, bookId, word, lang, addWord, disableRule }
 * @param {object} on    { ignore, ignoreAll?, dictAdded, ruleDisabled? } —
 *                       jeweils nach erfolgreicher Aktion aufgerufen
 * @returns {HTMLElement[]}
 */
export function actionButtons(m, deps, on) {
  const { i18n, bookId, lang, addWord, disableRule } = deps;
  const word = deps.word ?? extractMatchedWord(m);
  const out = [];

  const ignoreBtn = button('lt-popover__ignore', i18n('spellcheck.popover.ignore'));
  ignoreBtn.addEventListener('click', () => on.ignore());
  out.push(ignoreBtn);

  const ignoreAllText = word && on.ignoreAll ? optText(i18n, 'spellcheck.popover.ignore_all') : null;
  if (ignoreAllText) {
    const btn = button('lt-popover__ignore-all', ignoreAllText);
    btn.addEventListener('click', () => on.ignoreAll());
    out.push(btn);
  }

  // „Ins Woerterbuch" nur bei Rechtschreibung und nur mit erkanntem Einzelwort.
  // Mit Buch zwei Varianten: nur dieses Buch (Fantasie-Begriffe) oder alle.
  if (word && isSpellingMatch(m) && addWord) {
    const bookText = bookId ? optText(i18n, 'spellcheck.popover.add_to_dict_book') : null;
    const globalText = bookText
      ? (optText(i18n, 'spellcheck.popover.add_to_dict_global') || i18n('spellcheck.popover.add_to_dict'))
      : i18n('spellcheck.popover.add_to_dict');
    if (bookText) {
      out.push(actionButton('lt-popover__dict', bookText,
        () => addWord({ word, bookId, lang }), on.dictAdded));
    }
    out.push(actionButton('lt-popover__dict', globalText,
      () => addWord({ word, bookId: 0, lang }), on.dictAdded));
  }

  // Regel abschalten: mit Buch nur fuer dieses Buch, sonst ueberall. Ist die
  // Regel die Rechtschreibpruefung selbst, sagt der Knopf das — ein Klick
  // schaltet sonst unbemerkt jede Tippfehler-Markierung ab. Kennt der Host
  // den Speller-Key noch nicht (Client mit eigener i18n), gilt der normale.
  const ruleId = m.rule?.id;
  const scope = bookId ? '_book' : '';
  const ruleText = ruleId && disableRule && on.ruleDisabled
    ? ((isSpellerRuleId(ruleId) && optText(i18n, 'spellcheck.popover.disable_speller' + scope))
      || optText(i18n, 'spellcheck.popover.disable_rule' + scope))
    : null;
  if (ruleText) {
    out.push(actionButton('lt-popover__rule', ruleText,
      () => disableRule({ ruleId, bookId: bookId || 0, label: m.rule?.description || m.shortMessage || '' }),
      () => on.ruleDisabled(ruleId)));
  }

  const urlInfo = Array.isArray(m.rule?.urls) && m.rule.urls[0]?.value;
  if (urlInfo && /^https?:\/\//i.test(urlInfo)) {
    const link = document.createElement('a');
    link.href = urlInfo;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'lt-popover__info';
    link.textContent = i18n('spellcheck.popover.rule_info');
    out.push(link);
  }
  return out;
}

/**
 * Esc und Klick daneben schliessen. Beide Listener haengen am selben Signal
 * und enden mit dem Popover — kein Listener ueberlebt ihn bis zum naechsten
 * Klick irgendwo.
 *
 * Escape: Capture auf document, damit der Handler VOR den Editor-eigenen
 * Escape-Handlern laeuft — der Focus-Editor haengt seinen an `window` in der
 * Bubble-Phase (editor/focus/card.js) und ein umgebender <dialog> schloesse
 * sonst mit. stopPropagation neutralisiert sie fuer genau diesen Tastendruck:
 * erstes Escape schliesst nur den Popover, zweites verhaelt sich wieder normal.
 *
 * @param {{ signal: AbortSignal, isInside: (node) => boolean, onClose: () => void }} o
 */
export function installDismiss({ signal, isInside, onClose }) {
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();
    onClose();
  }, { capture: true, signal });
  // setTimeout: der aktuelle mousedown (der den Popover oeffnete) soll nicht
  // gleich wieder schliessen. Ein inzwischen abgebrochenes Signal macht
  // addEventListener zum No-Op.
  setTimeout(() => {
    document.addEventListener('mousedown', (ev) => {
      if (isInside(ev.target)) return;
      onClose();
    }, { capture: true, signal });
  }, 0);
}
