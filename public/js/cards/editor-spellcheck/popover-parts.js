// LanguageTool-Inhalte der Befund-Popover — geteilt vom Editor-Popover
// (popover.js, ein Befund an einer Text-Range) und vom Listen-Popover der
// Formularfelder (form-controller.js, alle Befunde eines Feldes). Beide zeigen
// dieselben Knoepfe mit derselben Logik; hier steht sie einmal. Knopf-,
// Schliessen- und Dismiss-Mechanik kommen aus dem Wort-Popover-Kern
// (word-popover/parts.js), die Optik aus components/word-popover.css; die
// `lt-popover__*`-Klassen daneben sind reine Haken (Tests, Clients), ohne Stil.

import { extractMatchedWord, isSpellerRuleId, isSpellingMatch } from './categories.js';
import { button, optText } from '../../word-popover/parts.js';

export const MAX_REPLACEMENTS = 5;

export function replacementList(m, onApply, i18n, emptyTag = 'p') {
  const list = Array.isArray(m.replacements) ? m.replacements.slice(0, MAX_REPLACEMENTS) : [];
  if (list.length === 0) {
    const empty = document.createElement(emptyTag);
    empty.className = 'word-popover__empty';
    empty.textContent = i18n('spellcheck.popover.no_suggestions');
    return empty;
  }
  const wrap = document.createElement('div');
  wrap.className = 'word-popover__choices lt-popover__replacements';
  for (const r of list) {
    const btn = button('word-popover__choice lt-popover__replacement', r.value || '');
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

  const ignoreBtn = button('word-popover__action lt-popover__ignore', i18n('spellcheck.popover.ignore'));
  ignoreBtn.addEventListener('click', () => on.ignore());
  out.push(ignoreBtn);

  const ignoreAllText = word && on.ignoreAll ? optText(i18n, 'spellcheck.popover.ignore_all') : null;
  if (ignoreAllText) {
    const btn = button('word-popover__action lt-popover__ignore-all', ignoreAllText);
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
      out.push(actionButton('word-popover__action lt-popover__dict', bookText,
        () => addWord({ word, bookId, lang }), on.dictAdded));
    }
    out.push(actionButton('word-popover__action lt-popover__dict', globalText,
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
    out.push(actionButton('word-popover__action lt-popover__rule', ruleText,
      () => disableRule({ ruleId, bookId: bookId || 0, label: m.rule?.description || m.shortMessage || '' }),
      () => on.ruleDisabled(ruleId)));
  }

  const urlInfo = Array.isArray(m.rule?.urls) && m.rule.urls[0]?.value;
  if (urlInfo && /^https?:\/\//i.test(urlInfo)) {
    const link = document.createElement('a');
    link.href = urlInfo;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'word-popover__action lt-popover__info';
    link.textContent = i18n('spellcheck.popover.rule_info');
    out.push(link);
  }
  return out;
}
